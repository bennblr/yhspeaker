import UIKit
import UniformTypeIdentifiers
import WebKit

final class DocumentPickerDelegate: NSObject, UIDocumentPickerDelegate {
    private let completion: ([URL]?) -> Void

    init(completion: @escaping ([URL]?) -> Void) {
        self.completion = completion
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        completion(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        completion(nil)
    }
}

// WKUserContentController удерживает обработчик сообщений, поэтому регистрируем
// слабую обёртку, иначе контроллер WebView никогда не освободится.
final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var target: WKScriptMessageHandler?

    init(_ target: WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class WebAppViewController: UIViewController, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, UIGestureRecognizerDelegate {
    private static let bridgeName = "la2speak"
    private static let bootstrapJS = """
    (function(){
      window.__la2speakNativeQueue = window.__la2speakNativeQueue || [];
      window.__la2speakNative = window.__la2speakNative || function(e){ window.__la2speakNativeQueue.push(e); };
      window.La2speakPlatform = 'ios';
      if (!window.La2speakAndroid) {
        window.La2speakAndroid = {
          postMessage: function(json) {
            try { window.webkit.messageHandlers.la2speak.postMessage(String(json)); } catch (e) {}
          }
        };
      }
      if (document.documentElement) {
        document.documentElement.classList.add('la2speak-mobile-app');
      }
    })();
    """

    private let serverUrl: String
    private var webView: WKWebView!
    private var pageReady = false
    private var pendingDm: String?
    private var pendingChannelId: String?
    private var pendingChannelServerId: String?
    private var pickerDelegate: DocumentPickerDelegate?
    private var pickerCompletion: (([URL]?) -> Void)?

    init(serverUrl: String, initialRoute: PushRoute? = nil) {
        self.serverUrl = serverUrl
        super.init(nibName: nil, bundle: nil)
        if let userId = AppPrefs.takePendingDm() {
            pendingDm = userId
        }
        if let pending = AppPrefs.takePendingChannel() {
            pendingChannelId = pending.channelId
            pendingChannelServerId = pending.serverId
        }
        if let route = initialRoute {
            if let userId = route.userId, !userId.isEmpty { pendingDm = userId }
            if let channelId = route.channelId, !channelId.isEmpty {
                pendingChannelId = channelId
                pendingChannelServerId = route.serverId
            }
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        if let userId = pendingDm { AppPrefs.setPendingDm(userId) }
        if let channelId = pendingChannelId {
            AppPrefs.setPendingChannel(channelId, serverId: pendingChannelServerId)
        }
        if webView != nil {
            NativeEvents.shared.detach(webView)
            webView.configuration.userContentController.removeScriptMessageHandler(forName: Self.bridgeName)
            VoiceSession.shared.stop()
        }
        NotificationCenter.default.removeObserver(self)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        AppPrefs.setServer(serverUrl)
        view.backgroundColor = Palette.bg
        buildWebView()
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
        if let url = URL(string: serverUrl) {
            webView.load(URLRequest(url: url))
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: false)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        navigationController?.interactivePopGestureRecognizer?.delegate = self
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    private func buildWebView() {
        let controller = WKUserContentController()
        controller.add(WeakScriptMessageHandler(self), name: Self.bridgeName)
        let script = WKUserScript(
            source: Self.bootstrapJS,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        controller.addUserScript(script)
        let endScript = WKUserScript(
            source: Self.bootstrapJS,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        )
        controller.addUserScript(endScript)

        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.userContentController = controller
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.applicationNameForUserAgent = "LA2SpeakIOS"

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.isOpaque = false
        webView.backgroundColor = Palette.bg
        webView.scrollView.backgroundColor = Palette.bg
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.navigationDelegate = self
        webView.uiDelegate = self
        self.webView = webView
        view.addSubview(webView)

        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
        ])
        NativeEvents.shared.attach(webView)
    }

    func deliver(route: PushRoute) {
        if let userId = route.userId, !userId.isEmpty {
            pendingDm = userId
        }
        if let channelId = route.channelId, !channelId.isEmpty {
            pendingChannelId = channelId
            pendingChannelServerId = route.serverId
        }
        deliverPendingRoutes()
    }

    @objc private func handleDidBecomeActive() {
        guard pageReady else { return }
        NativeEvents.shared.emit("resume")
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == Self.bridgeName else { return }
        let handle = { [weak self] in
            guard let self = self else { return }
            if let json = message.body as? String {
                self.handleBridgeCommand(json)
            }
        }
        if Thread.isMainThread {
            handle()
        } else {
            DispatchQueue.main.async(execute: handle)
        }
    }

    private func handleBridgeCommand(_ json: String) {
        guard let data = json.data(using: .utf8),
              let command = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = command["type"] as? String
        else { return }

        switch type {
        case "ready":
            pageReady = true
            NativeEvents.shared.setReady(true)
            deliverPendingRoutes()
            PushController.shared.sendTokenOrRegister()
        case "call-state":
            guard let state = VoiceCallState.parse(command["state"]) else { return }
            if state.inCall {
                VoiceSession.shared.start(state)
            } else {
                VoiceSession.shared.stop()
            }
        case "request-notifications":
            PushController.shared.requestAuthorization()
        case "request-battery-optimization":
            showBackgroundHelp()
        case "request-push-token":
            PushController.shared.sendTokenOrRegister()
        case "open-url":
            if let value = command["url"] as? String { openExternal(value) }
        default:
            break
        }
    }

    private func deliverPendingRoutes() {
        guard pageReady else { return }
        if let userId = pendingDm {
            pendingDm = nil
            NativeEvents.shared.emit("open-dm", ["userId": userId])
        }
        if let channelId = pendingChannelId {
            pendingChannelId = nil
            var payload: [String: Any] = ["channelId": channelId]
            if let serverId = pendingChannelServerId {
                payload["serverId"] = serverId
            }
            pendingChannelServerId = nil
            NativeEvents.shared.emit("open-channel", payload)
        }
    }

    private func showBackgroundHelp() {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "Работа в фоне",
            message: "Разрешите уведомления и фоновую работу в настройках iOS, чтобы голосовой канал не обрывался при заблокированном экране.",
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Отмена", style: .cancel))
        alert.addAction(UIAlertAction(title: "Открыть настройки", style: .default) { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
        })
        present(alert, animated: true)
    }

    private func openExternal(_ value: String) {
        guard let url = URL(string: value),
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tg"
        else { return }
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    // MARK: - Navigation

    private func isSameServer(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(),
              let host = url.host?.lowercased(),
              let server = URLComponents(string: serverUrl),
              let serverScheme = server.scheme?.lowercased(),
              let serverHost = server.host?.lowercased()
        else { return false }
        guard scheme == serverScheme, scheme == "http" || scheme == "https", host == serverHost else {
            return false
        }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        let serverPort = server.port ?? (serverScheme == "https" ? 443 : 80)
        return port == serverPort
    }

    private func sameOrigin(_ origin: WKSecurityOrigin) -> Bool {
        guard let server = URLComponents(string: serverUrl),
              let scheme = server.scheme?.lowercased(),
              let host = server.host?.lowercased()
        else { return false }
        let port = server.port ?? (scheme == "https" ? 443 : 80)
        return origin.`protocol`.lowercased() == scheme
            && origin.host.lowercased() == host
            && origin.port == port
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.absoluteString == "about:blank" {
            decisionHandler(.allow)
            return
        }
        let sameServer = isSameServer(url)
        if navigationAction.targetFrame == nil {
            if sameServer {
                webView.load(URLRequest(url: url))
            } else {
                openExternal(url.absoluteString)
            }
            decisionHandler(.cancel)
            return
        }
        if sameServer {
            decisionHandler(.allow)
            return
        }
        openExternal(url.absoluteString)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageReady = false
        NativeEvents.shared.setReady(false)
        webView.evaluateJavaScript(Self.bootstrapJS, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.evaluateJavaScript(Self.bootstrapJS, completionHandler: nil)
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        if type == .microphone && sameOrigin(origin) {
            decisionHandler(.grant)
        } else {
            decisionHandler(.deny)
        }
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        pickerCompletion?(nil)
        pickerCompletion = completionHandler
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        let delegate = DocumentPickerDelegate { [weak self] urls in
            guard let self = self else { return }
            let finish = self.pickerCompletion
            self.pickerCompletion = nil
            self.pickerDelegate = nil
            finish?(urls)
        }
        pickerDelegate = delegate
        picker.delegate = delegate
        present(picker, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        guard presentedViewController == nil else {
            completionHandler()
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "ОК", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        guard presentedViewController == nil else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Отмена", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "ОК", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        guard presentedViewController == nil else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: "Отмена", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "ОК", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        present(alert, animated: true)
    }

    // MARK: - UIGestureRecognizerDelegate

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        (navigationController?.viewControllers.count ?? 0) > 1
    }
}
