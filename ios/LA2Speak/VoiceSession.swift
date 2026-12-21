import AVFoundation
import UIKit

struct VoiceCallState {
    var inCall: Bool
    var micOn: Bool
    var muted: Bool
    var broadcasting: Bool
    var channelName: String

    static func parse(_ value: Any?) -> VoiceCallState? {
        guard let raw = value as? [String: Any] else { return nil }
        return VoiceCallState(
            inCall: raw["inCall"] as? Bool ?? false,
            micOn: raw["on"] as? Bool ?? false,
            muted: raw["muted"] as? Bool ?? false,
            broadcasting: raw["broadcasting"] as? Bool ?? false,
            channelName: raw["channelName"] as? String ?? ""
        )
    }
}

// Пока пользователь в голосовом канале, приложение держит активную
// AVAudioSession категории playAndRecord и фоновый режим audio. Вместе с
// локальным уведомлением это не даёт iOS усыпить WebRTC при погашенном экране.
final class VoiceSession: NSObject {
    static let shared = VoiceSession()

    private var state: VoiceCallState?
    private var active = false

    private override init() {
        super.init()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance()
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleDidEnterBackground),
            name: UIApplication.didEnterBackgroundNotification,
            object: nil
        )
    }

    func start(_ state: VoiceCallState) {
        guard state.inCall else {
            stop()
            return
        }
        self.state = state
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playAndRecord,
                mode: .voiceChat,
                options: [.allowBluetooth, .defaultToSpeaker]
            )
            try session.setActive(true)
        } catch {
            // Если аудиосессию не удалось активировать, интерфейс всё равно
            // должен знать, что звонок идёт.
        }
        active = true
        PushController.shared.showVoiceNotification(state)
    }

    func stop() {
        guard active || state != nil else { return }
        active = false
        state = nil
        PushController.shared.clearVoiceNotification()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    @objc private func handleDidEnterBackground() {
        guard active, let state = state else { return }
        PushController.shared.showVoiceNotification(state)
    }

    @objc private func handleInterruption(_ note: Notification) {
        guard active,
              let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
              let type = AVAudioSession.InterruptionType(rawValue: raw)
        else { return }
        if type == .ended {
            try? AVAudioSession.sharedInstance().setActive(true)
        }
    }
}
