package ru.la2speak.mobile

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

// Приём уведомлений без Firebase: foreground-служба держит защищённый поток
// событий сервера (SSE) и показывает системные уведомления, когда экран
// приложения не активен. Работает и после закрытия WebView.
class NotifyService : Service() {
    @Volatile
    private var worker: Thread? = null

    @Volatile
    private var connection: HttpURLConnection? = null

    @Volatile
    private var generation = 0

    @Volatile
    private var stopping = false

    private var inForeground = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        NotificationHelper.ensureChannels(this)
        acquireLocks()
    }

    // Без удержания процессора и Wi-Fi телефон засыпает в фоне, поток SSE
    // перестаёт читаться и сообщения приходят только после открытия приложения.
    private fun acquireLocks() {
        val power = getSystemService(PowerManager::class.java)
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "la2speak:notify").apply {
            setReferenceCounted(false)
            acquire()
        }
        val wifi = applicationContext.getSystemService(WifiManager::class.java)
        @Suppress("DEPRECATION")
        val wifiMode = WifiManager.WIFI_MODE_FULL_HIGH_PERF
        wifiLock = wifi?.createWifiLock(wifiMode, "la2speak:notify")?.apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseLocks() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        wifiLock?.let { if (it.isHeld) it.release() }
        wifiLock = null
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (AppPrefs.notifyToken(this).isNullOrBlank() ||
            AppPrefs.notifyServer(this).isNullOrBlank()
        ) {
            stopSelf()
            return START_NOT_STICKY
        }
        startForegroundCompat()
        startWorker()
        return START_STICKY
    }

    private fun startForegroundCompat() {
        val notification = NotificationHelper.notifyServiceNotification(this)
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(
                    NotificationHelper.NOTIFY_SERVICE_NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
                )
            } else {
                startForeground(NotificationHelper.NOTIFY_SERVICE_NOTIFICATION_ID, notification)
            }
            inForeground = true
        } catch (_: Exception) {
            // Система может запретить foreground-запуск в фоне; поток тогда
            // не держим, но служба не должна падать.
            stopSelf()
        }
    }

    private fun startWorker() {
        generation += 1
        val current = generation
        connection?.disconnect()
        connection = null
        worker?.interrupt()
        worker = null
        val thread = Thread { runWorker(current) }
        thread.isDaemon = true
        thread.name = "la2speak-notify"
        worker = thread
        thread.start()
    }

    private fun runWorker(owner: Int) {
        var backoffMs = 2_000L
        while (!stopping && owner == generation) {
            val token = AppPrefs.notifyToken(this) ?: break
            val base = AppPrefs.notifyServer(this)?.let { ServerUrl.normalize(it) } ?: break
            var opened = false
            try {
                val conn = URL("$base/api/notify/stream").openConnection() as HttpURLConnection
                connection = conn
                conn.requestMethod = "GET"
                conn.connectTimeout = 15_000
                conn.readTimeout = 45_000
                conn.useCaches = false
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Accept", "text/event-stream")
                conn.setRequestProperty("Cache-Control", "no-cache")
                conn.setRequestProperty("Connection", "keep-alive")
                val code = conn.responseCode
                if (code == 401 || code == 403 || code == 404) {
                    conn.disconnect()
                    if (owner == generation) stopSelf()
                    return
                }
                if (code != 200) throw IOException("HTTP $code")
                opened = true
                backoffMs = 2_000L
                readStream(conn, owner)
            } catch (_: InterruptedException) {
                return
            } catch (_: Exception) {
                if (owner != generation || stopping) return
            } finally {
                connection?.disconnect()
                connection = null
            }
            if (owner != generation || stopping) return
            if (opened) backoffMs = 2_000L
            try {
                Thread.sleep(backoffMs)
            } catch (_: InterruptedException) {
                return
            }
            backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
        }
    }

    private fun readStream(conn: HttpURLConnection, owner: Int) {
        BufferedReader(InputStreamReader(conn.inputStream, StandardCharsets.UTF_8)).use { reader ->
            var event = ""
            val data = StringBuilder()
            while (owner == generation && !stopping) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) {
                    if (data.isNotEmpty()) {
                        val payload = data.toString()
                        if (event == "notify" || event.isEmpty()) handleEvent(payload)
                        data.setLength(0)
                    }
                    event = ""
                    continue
                }
                if (line.startsWith(":")) continue
                val colon = line.indexOf(':')
                val field = if (colon == -1) line else line.substring(0, colon)
                var value = if (colon == -1) "" else line.substring(colon + 1)
                if (value.startsWith(" ")) value = value.substring(1)
                when (field) {
                    "event" -> event = value
                    "data" -> {
                        if (data.isNotEmpty()) data.append('\n')
                        data.append(value)
                    }
                }
            }
        }
    }

    private fun handleEvent(payload: String) {
        val event = try {
            JSONObject(payload)
        } catch (_: Exception) {
            return
        }
        val type = event.optString("type")
        if (type != "dm" && type != "mention" && type != "channel") return
        val power = getSystemService(PowerManager::class.java)
        if (AppVisibility.webAppForeground && (power?.isInteractive ?: false)) return
        NotificationHelper.showMessageNotification(
            context = this,
            type = type,
            userId = event.optString("userId"),
            channelId = event.optString("channelId"),
            serverId = event.optString("serverId"),
            title = event.optString("title").ifBlank { "Новое сообщение" },
            body = event.optString("body"),
        )
    }

    override fun onDestroy() {
        stopping = true
        generation += 1
        connection?.disconnect()
        connection = null
        worker?.interrupt()
        worker = null
        releaseLocks()
        if (inForeground) stopForeground(STOP_FOREGROUND_REMOVE)
        inForeground = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_STOP = "ru.la2speak.mobile.NOTIFY_STOP"

        fun start(context: Context) {
            try {
                ContextCompat.startForegroundService(
                    context,
                    Intent(context, NotifyService::class.java),
                )
            } catch (_: Exception) {
                // Android может запретить запуск фоновой службы из фона.
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, NotifyService::class.java))
            } catch (_: Exception) {
                /* служба уже остановлена */
            }
        }
    }
}
