import UIKit
import UserNotifications

final class PushController: NSObject, UNUserNotificationCenterDelegate {
    static let shared = PushController()

    private let center = UNUserNotificationCenter.current()
    private let voiceNotificationId = "la2speak-voice"
    private let voiceCategoryId = "la2speak-voice-category"
    private let toggleMicAction = "la2speak-voice-toggle"
    private let leaveVoiceAction = "la2speak-voice-leave"

    private override init() {
        super.init()
    }

    func install() {
        center.delegate = self
        registerVoiceCategory(muted: false)
        registerRemoteNotifications()
    }

    func requestAuthorization() {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            guard granted else { return }
            DispatchQueue.main.async {
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    func registerRemoteNotifications() {
        let register = { UIApplication.shared.registerForRemoteNotifications() }
        if Thread.isMainThread { register() } else { DispatchQueue.main.async(execute: register) }
    }

    func sendTokenOrRegister() {
        if let token = AppPrefs.apnsToken() {
            NativeEvents.shared.emit("push-token", ["token": token, "platform": "ios"])
        } else {
            registerRemoteNotifications()
        }
    }

    func didRegister(deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        guard !token.isEmpty else { return }
        AppPrefs.setApnsToken(token)
        NativeEvents.shared.emit("push-token", ["token": token, "platform": "ios"])
    }

    func didFailToRegister(_ error: Error) {
        // На симуляторе и без профиля подписи APNs недоступен: приложение
        // продолжает работать без push-уведомлений.
    }

    private func registerVoiceCategory(muted: Bool) {
        let toggle = UNNotificationAction(
            identifier: toggleMicAction,
            title: muted ? "Включить микрофон" : "Выключить микрофон",
            options: []
        )
        let leave = UNNotificationAction(
            identifier: leaveVoiceAction,
            title: "Выйти из канала",
            options: [.destructive]
        )
        let category = UNNotificationCategory(
            identifier: voiceCategoryId,
            actions: [toggle, leave],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
    }

    func showVoiceNotification(_ state: VoiceCallState) {
        registerVoiceCategory(muted: state.muted)
        let content = UNMutableNotificationContent()
        content.title = state.channelName.isEmpty ? "LA2Speak" : "LA2Speak · \(state.channelName)"
        if state.muted {
            content.body = "Микрофон выключен"
        } else if state.broadcasting {
            content.body = "Вещание · микрофон включён"
        } else if state.micOn {
            content.body = "Микрофон включён"
        } else {
            content.body = "Микрофон выключен"
        }
        content.sound = nil
        content.categoryIdentifier = voiceCategoryId
        content.userInfo = ["voice": true]
        let request = UNNotificationRequest(
            identifier: voiceNotificationId,
            content: content,
            trigger: nil
        )
        center.removeDeliveredNotifications(withIdentifiers: [voiceNotificationId])
        center.add(request, withCompletionHandler: nil)
    }

    func clearVoiceNotification() {
        center.removePendingNotificationRequests(withIdentifiers: [voiceNotificationId])
        center.removeDeliveredNotifications(withIdentifiers: [voiceNotificationId])
    }

    // MARK: - UNUserNotificationCenterDelegate

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let isVoice = (notification.request.content.userInfo["voice"] as? Bool) == true
        // Голосовое уведомление нужно на экране блокировки, а не баннером
        // поверх открытого приложения; в фоне оно показывается заново.
        if isVoice {
            completionHandler([])
            return
        }
        // Открытая страница уже получила сообщение по сокету.
        if NativeEvents.shared.isAttached {
            completionHandler([])
            return
        }
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let isVoice = (userInfo["voice"] as? Bool) == true
        switch response.actionIdentifier {
        case toggleMicAction:
            NativeEvents.shared.emit("mic-toggle")
        case leaveVoiceAction:
            NativeEvents.shared.emit("voice-leave")
        case UNNotificationDefaultActionIdentifier:
            if isVoice {
                AppRouter.shared.openSavedServerIfNeeded()
            } else if let route = PushRoute.from(userInfo: userInfo) {
                AppRouter.shared.route(route)
            }
        default:
            break
        }
        completionHandler()
    }
}
