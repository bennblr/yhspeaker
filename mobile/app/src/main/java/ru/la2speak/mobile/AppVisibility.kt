package ru.la2speak.mobile

// WebView и фоновая служба уведомлений работают в одном процессе: служба
// смотрит на этот флаг, чтобы не показывать системное уведомление поверх
// открытого чата.
object AppVisibility {
    @Volatile
    var webAppForeground: Boolean = false
}
