package ru.la2speak.mobile

import android.content.Context
import org.json.JSONArray

// Небольшое хранилище настроек оболочки: список серверов, последний сервер,
// токен FCM и отложенный переход к переписке из уведомления.
object AppPrefs {
    private const val FILE = "la2speak"
    private const val KEY_SERVER = "server_url"
    private const val KEY_SERVERS = "servers"
    private const val KEY_FCM = "fcm_token"
    private const val KEY_NOTIFY_TOKEN = "notify_token"
    private const val KEY_NOTIFY_SERVER = "notify_server"
    private const val KEY_NOTIFY_FCM = "notify_fcm"
    private const val KEY_PENDING_DM = "pending_dm"
    private const val KEY_PENDING_CHANNEL = "pending_channel"
    private const val KEY_PENDING_CHANNEL_SERVER = "pending_channel_server"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun server(context: Context): String? = prefs(context).getString(KEY_SERVER, null)

    fun setServer(context: Context, url: String) {
        prefs(context).edit().putString(KEY_SERVER, url).apply()
        rememberServer(context, url)
    }

    fun servers(context: Context): List<String> {
        val raw = prefs(context).getString(KEY_SERVERS, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            val result = mutableListOf<String>()
            for (index in 0 until array.length()) {
                val value = array.optString(index, "")
                if (value.isNotBlank()) result.add(value)
            }
            result
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun rememberServer(context: Context, url: String) {
        val next = (listOf(url) + servers(context).filterNot { it == url }).take(10)
        val array = JSONArray()
        next.forEach { array.put(it) }
        prefs(context).edit().putString(KEY_SERVERS, array.toString()).apply()
    }

    fun forgetServer(context: Context, url: String) {
        val array = JSONArray()
        servers(context).filterNot { it == url }.forEach { array.put(it) }
        val editor = prefs(context).edit().putString(KEY_SERVERS, array.toString())
        if (server(context) == url) editor.remove(KEY_SERVER)
        editor.apply()
    }

    fun fcmToken(context: Context): String? =
        prefs(context).getString(KEY_FCM, null)?.takeIf { it.isNotBlank() }

    fun setFcmToken(context: Context, token: String) {
        prefs(context).edit().putString(KEY_FCM, token).apply()
    }

    fun notifyToken(context: Context): String? =
        prefs(context).getString(KEY_NOTIFY_TOKEN, null)?.takeIf { it.isNotBlank() }

    fun notifyServer(context: Context): String? =
        prefs(context).getString(KEY_NOTIFY_SERVER, null)?.takeIf { it.isNotBlank() }

    fun notifyUsesFcm(context: Context): Boolean =
        prefs(context).getBoolean(KEY_NOTIFY_FCM, false)

    fun setNotifyAuth(
        context: Context,
        token: String?,
        serverUrl: String? = null,
        fcm: Boolean? = null,
    ) {
        val editor = prefs(context).edit()
        if (token.isNullOrBlank()) {
            editor
                .remove(KEY_NOTIFY_TOKEN)
                .remove(KEY_NOTIFY_SERVER)
                .remove(KEY_NOTIFY_FCM)
        } else {
            editor.putString(KEY_NOTIFY_TOKEN, token)
            if (!serverUrl.isNullOrBlank()) editor.putString(KEY_NOTIFY_SERVER, serverUrl)
            if (fcm != null) editor.putBoolean(KEY_NOTIFY_FCM, fcm)
        }
        editor.apply()
    }

    fun setPendingDm(context: Context, userId: String) {
        prefs(context).edit().putString(KEY_PENDING_DM, userId).apply()
    }

    fun takePendingDm(context: Context): String? {
        val value = prefs(context).getString(KEY_PENDING_DM, null)?.takeIf { it.isNotBlank() }
            ?: return null
        prefs(context).edit().remove(KEY_PENDING_DM).apply()
        return value
    }

    fun setPendingChannel(context: Context, channelId: String, serverId: String?) {
        prefs(context).edit()
            .putString(KEY_PENDING_CHANNEL, channelId)
            .putString(KEY_PENDING_CHANNEL_SERVER, serverId)
            .apply()
    }

    fun takePendingChannel(context: Context): Pair<String, String?>? {
        val prefs = prefs(context)
        val channelId = prefs.getString(KEY_PENDING_CHANNEL, null)?.takeIf { it.isNotBlank() }
            ?: return null
        val serverId = prefs.getString(KEY_PENDING_CHANNEL_SERVER, null)?.takeIf { it.isNotBlank() }
        prefs.edit()
            .remove(KEY_PENDING_CHANNEL)
            .remove(KEY_PENDING_CHANNEL_SERVER)
            .apply()
        return channelId to serverId
    }
}
