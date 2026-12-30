package ru.la2speak.mobile

import android.os.PowerManager
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        AppPrefs.setFcmToken(this, token)
        NativeEvents.emit("push-token", org.json.JSONObject().put("token", token))
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Приложение открыто и экран горит: сообщение уже пришло по сокету,
        // системное уведомление только задвоило бы его. В фоне уведомление
        // показываем, даже если WebView остался в памяти.
        val power = getSystemService(PowerManager::class.java)
        if (AppVisibility.webAppForeground && (power?.isInteractive ?: false)) return

        val data = message.data
        val type = data["type"]
        if (type != "dm" && type != "mention" && type != "channel") return
        NotificationHelper.showMessageNotification(
            context = this,
            type = type,
            userId = data["userId"].orEmpty(),
            channelId = data["channelId"].orEmpty(),
            serverId = data["serverId"].orEmpty(),
            title = message.notification?.title ?: "Новое сообщение",
            body = message.notification?.body.orEmpty(),
        )
    }
}
