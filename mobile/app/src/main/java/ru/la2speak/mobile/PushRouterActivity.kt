package ru.la2speak.mobile

import android.content.Intent
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity

// Невидимая переадресация: уведомление ведёт в конкретную переписку, а не
// просто открывает приложение.
class PushRouterActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Своё уведомление кладёт EXTRA_*, а FCM из серверного payload
        // открывает активность с data-полями «userId» и «channelId».
        val dm = intent.getStringExtra(EXTRA_DM) ?: intent.getStringExtra("userId")
        val channel = intent.getStringExtra(EXTRA_CHANNEL) ?: intent.getStringExtra("channelId")
        val serverId = intent.getStringExtra(EXTRA_SERVER_ID) ?: intent.getStringExtra("serverId")
        val server = AppPrefs.server(this)

        if (server != null) {
            val target = Intent(this, WebAppActivity::class.java).putExtra(EXTRA_SERVER, server)
            if (!dm.isNullOrEmpty()) target.putExtra(EXTRA_DM, dm)
            if (!channel.isNullOrEmpty()) {
                target.putExtra(EXTRA_CHANNEL, channel)
                if (!serverId.isNullOrEmpty()) target.putExtra(EXTRA_SERVER_ID, serverId)
            }
            startActivity(target)
        } else {
            if (!dm.isNullOrEmpty()) AppPrefs.setPendingDm(this, dm)
            if (!channel.isNullOrEmpty()) AppPrefs.setPendingChannel(this, channel, serverId)
            startActivity(Intent(this, MainActivity::class.java))
        }
        finish()
    }

    companion object {
        const val ACTION_OPEN_DM = "ru.la2speak.mobile.OPEN_DM"
        const val ACTION_OPEN_CHANNEL = "ru.la2speak.mobile.OPEN_CHANNEL"
    }
}
