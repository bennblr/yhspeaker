package ru.la2speak.mobile

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class PushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        AppPrefs.setFcmToken(this, token)
        NativeEvents.emit("push-token", org.json.JSONObject().put("token", token))
    }

    override fun onMessageReceived(message: RemoteMessage) {
        // Приложение открыто: сообщение уже пришло по сокету, системное
        // уведомление только задвоило бы его.
        if (NativeEvents.isAttached()) return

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
