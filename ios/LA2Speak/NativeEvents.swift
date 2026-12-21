import Foundation
import UIKit
import WebKit

// Мост «нативное приложение → веб-клиент». События складываются в очередь,
// пока страница не прислала ready, затем доставляются в window.__la2speakNative.
final class NativeEvents {
    static let shared = NativeEvents()

    private weak var webView: WKWebView?
    private var ready = false
    private var queue: [[String: Any]] = []

    private init() {}

    var isAttached: Bool { webView != nil }
    var isReady: Bool { webView != nil && ready }

    func attach(_ webView: WKWebView) {
        self.webView = webView
        ready = false
        queue.removeAll()
    }

    func detach(_ webView: WKWebView) {
        if self.webView === webView {
            self.webView = nil
            ready = false
            queue.removeAll()
        }
    }

    func setReady(_ value: Bool) {
        ready = value
        if value { flush() }
    }

    func emit(_ type: String, _ payload: [String: Any] = [:]) {
        var event = payload
        event["type"] = type
        if Thread.isMainThread {
            emitOnMain(event)
        } else {
            DispatchQueue.main.async { [weak self] in self?.emitOnMain(event) }
        }
    }

    private func emitOnMain(_ event: [String: Any]) {
        if let webView = webView, ready {
            deliver(event, to: webView)
        } else {
            queue.append(event)
            if queue.count > 50 { queue.removeFirst(queue.count - 50) }
        }
    }

    private func flush() {
        guard let webView = webView, ready else { return }
        let events = queue
        queue.removeAll()
        for event in events { deliver(event, to: webView) }
    }

    private func deliver(_ event: [String: Any], to webView: WKWebView) {
        guard JSONSerialization.isValidJSONObject(event),
              let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8)
        else { return }
        let script = "window.__la2speakNative && window.__la2speakNative(\(json));"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }
}

struct PushRoute {
    var userId: String?
    var channelId: String?
    var serverId: String?

    static func from(userInfo: [AnyHashable: Any]) -> PushRoute? {
        let type = userInfo["type"] as? String
        let rawUserId = userInfo["userId"] as? String
        let rawChannelId = userInfo["channelId"] as? String
        let userId = (type == "dm" || type == nil) ? rawUserId : nil
        let channelId = (type == "dm") ? nil : rawChannelId
        let serverId = userInfo["serverId"] as? String
        if (userId ?? "").isEmpty && (channelId ?? "").isEmpty { return nil }
        return PushRoute(
            userId: (userId ?? "").isEmpty ? nil : userId,
            channelId: (channelId ?? "").isEmpty ? nil : channelId,
            serverId: (serverId ?? "").isEmpty ? nil : serverId
        )
    }
}

final class AppRouter {
    static let shared = AppRouter()

    weak var navigationController: UINavigationController?

    private init() {}

    func route(_ route: PushRoute) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if let web = self.currentWebApp() {
                web.deliver(route: route)
                return
            }
            if let server = AppPrefs.server(), let url = ServerUrl.normalize(server) {
                let controller = WebAppViewController(serverUrl: url, initialRoute: route)
                self.navigationController?.pushViewController(controller, animated: true)
                return
            }
            if let userId = route.userId { AppPrefs.setPendingDm(userId) }
            if let channelId = route.channelId {
                AppPrefs.setPendingChannel(channelId, serverId: route.serverId)
            }
            if let nav = self.navigationController, !(nav.topViewController is ServerListViewController) {
                nav.popToRootViewController(animated: true)
            }
        }
    }

    func openSavedServerIfNeeded() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, self.currentWebApp() == nil else { return }
            guard let server = AppPrefs.server(), let url = ServerUrl.normalize(server) else { return }
            let controller = WebAppViewController(serverUrl: url)
            self.navigationController?.pushViewController(controller, animated: true)
        }
    }

    private func currentWebApp() -> WebAppViewController? {
        guard let nav = navigationController else { return nil }
        if let web = nav.topViewController as? WebAppViewController { return web }
        if let web = nav.topViewController?.presentedViewController as? WebAppViewController { return web }
        return nil
    }
}
