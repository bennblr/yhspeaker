package ru.la2speak.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

object NotificationHelper {
    const val CHANNEL_VOICE = "voice"
    const val CHANNEL_DM = "dm"
    const val CHANNEL_MESSAGES = "messages"
    const val CHANNEL_SERVICE = "notify_service"
    const val VOICE_NOTIFICATION_ID = 4101
    const val NOTIFY_SERVICE_NOTIFICATION_ID = 4201

    private fun pendingFlags(): Int =
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    fun ensureChannels(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val voice = NotificationChannel(
            CHANNEL_VOICE,
            "Голосовой канал",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Текущий звонок и управление микрофоном"
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }
        val dm = NotificationChannel(
            CHANNEL_DM,
            "Личные сообщения",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Сообщения в личных чатах"
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
        val messages = NotificationChannel(
            CHANNEL_MESSAGES,
            "Сообщения каналов",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Упоминания и новые сообщения в каналах"
            enableVibration(true)
            lockscreenVisibility = Notification.VISIBILITY_PRIVATE
        }
        val service = NotificationChannel(
            CHANNEL_SERVICE,
            "Фоновые уведомления",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Постоянное уведомление о приёме сообщений в фоне"
            setShowBadge(false)
            setSound(null, null)
            enableVibration(false)
            lockscreenVisibility = Notification.VISIBILITY_SECRET
        }
        manager.createNotificationChannels(listOf(voice, dm, messages, service))
    }

    fun notifyServiceNotification(context: Context): Notification {
        val open = Intent(context, WebAppActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val contentIntent = PendingIntent.getActivity(context, 3, open, pendingFlags())
        return NotificationCompat.Builder(context, CHANNEL_SERVICE)
            .setSmallIcon(R.drawable.ic_stat_la2speak)
            .setContentTitle("LA2Speak")
            .setContentText("Уведомления о новых сообщениях включены")
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_SECRET)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    // Уведомление foreground-службы видно и на заблокированном экране: по нему
    // можно выключить микрофон или выйти из канала, не разблокируя телефон.
    fun voiceNotification(
        context: Context,
        channelName: String,
        micOn: Boolean,
        muted: Boolean,
        broadcasting: Boolean,
    ): Notification {
        val open = Intent(context, WebAppActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val contentIntent = PendingIntent.getActivity(context, 0, open, pendingFlags())

        val toggleIntent = PendingIntent.getService(
            context,
            1,
            Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_TOGGLE_MIC),
            pendingFlags(),
        )
        val leaveIntent = PendingIntent.getService(
            context,
            2,
            Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_LEAVE),
            pendingFlags(),
        )

        val title = if (channelName.isBlank()) "LA2Speak" else "LA2Speak · $channelName"
        val state = when {
            muted -> "Микрофон выключен"
            broadcasting -> "Вещание · микрофон включён"
            micOn -> "Микрофон включён"
            else -> "Микрофон выключен"
        }

        return NotificationCompat.Builder(context, CHANNEL_VOICE)
            .setSmallIcon(R.drawable.ic_stat_la2speak)
            .setContentTitle(title)
            .setContentText(state)
            .setContentIntent(contentIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(
                0,
                if (muted) "Включить микрофон" else "Выключить микрофон",
                toggleIntent,
            )
            .addAction(0, "Выйти из канала", leaveIntent)
            .build()
    }

    fun showMessageNotification(
        context: Context,
        type: String,
        userId: String,
        channelId: String,
        serverId: String,
        title: String,
        body: String,
    ) {
        ensureChannels(context)
        val isDm = type == "dm"
        val intent = Intent(context, PushRouterActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        if (isDm) {
            intent
                .setAction(PushRouterActivity.ACTION_OPEN_DM)
                .putExtra(EXTRA_DM, userId)
        } else {
            intent
                .setAction(PushRouterActivity.ACTION_OPEN_CHANNEL)
                .putExtra(EXTRA_CHANNEL, channelId)
            if (serverId.isNotEmpty()) intent.putExtra(EXTRA_SERVER_ID, serverId)
        }
        val key = if (isDm) userId else channelId
        val requestCode = if (isDm) {
            100 + (userId.hashCode() and 0x7fff)
        } else {
            200 + (channelId.hashCode() and 0x7fff)
        }
        val pending = PendingIntent.getActivity(context, requestCode, intent, pendingFlags())

        val fallbackTitle = if (isDm) "Новое сообщение" else "Сообщение в канале"
        val notification = NotificationCompat.Builder(
            context,
            if (isDm) CHANNEL_DM else CHANNEL_MESSAGES,
        )
            .setSmallIcon(R.drawable.ic_stat_la2speak)
            .setContentTitle(title.ifBlank { fallbackTitle })
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .build()

        val base = if (isDm) 1000 else 2000
        val id = base + (key.ifEmpty { title }.hashCode() and 0x7fff)
        context.getSystemService(NotificationManager::class.java).notify(id, notification)
    }

    fun supportsNotificationPermission(): Boolean = Build.VERSION.SDK_INT >= 33
}
