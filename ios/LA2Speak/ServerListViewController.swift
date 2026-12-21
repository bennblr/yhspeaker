import UIKit

final class ServerListViewController: UIViewController, UITextFieldDelegate {
    private let scrollView = UIScrollView()
    private let stack = UIStackView()
    private let serverList = UIStackView()
    private let serverInput = UITextField()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Palette.bg
        buildLayout()
        renderServers()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setNavigationBarHidden(true, animated: false)
        renderServers()
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    private func buildLayout() {
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        scrollView.alwaysBounceVertical = true
        scrollView.keyboardDismissMode = .interactive
        scrollView.showsVerticalScrollIndicator = false
        view.addSubview(scrollView)

        stack.axis = .vertical
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false
        scrollView.addSubview(stack)

        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),

            stack.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 32),
            stack.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -32),
            stack.leadingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: scrollView.frameLayoutGuide.trailingAnchor, constant: -24),
        ])

        let title = UILabel()
        title.text = "LA2Speak"
        title.textColor = Palette.text
        title.font = .systemFont(ofSize: 30, weight: .bold)
        stack.addArrangedSubview(title)

        let subtitle = UILabel()
        subtitle.text = "Выберите сохранённый сервер или введите адрес своего."
        subtitle.textColor = Palette.muted
        subtitle.font = .systemFont(ofSize: 14)
        subtitle.numberOfLines = 0
        stack.setCustomSpacing(8, after: title)
        stack.addArrangedSubview(subtitle)

        let section = UILabel()
        section.text = "Серверы"
        section.textColor = Palette.text
        section.font = .systemFont(ofSize: 13, weight: .bold)
        stack.setCustomSpacing(24, after: subtitle)
        stack.addArrangedSubview(section)

        serverList.axis = .vertical
        serverList.spacing = 6
        stack.setCustomSpacing(8, after: section)
        stack.addArrangedSubview(serverList)

        serverInput.backgroundColor = Palette.surface
        serverInput.layer.cornerRadius = 10
        serverInput.textColor = Palette.text
        serverInput.tintColor = Palette.accent
        serverInput.font = .systemFont(ofSize: 15)
        serverInput.attributedPlaceholder = NSAttributedString(
            string: "https://ваш-сервер.com",
            attributes: [.foregroundColor: Palette.muted]
        )
        serverInput.keyboardType = .URL
        serverInput.autocapitalizationType = .none
        serverInput.autocorrectionType = .no
        serverInput.spellCheckingType = .no
        serverInput.returnKeyType = .go
        serverInput.clearButtonMode = .whileEditing
        serverInput.delegate = self
        serverInput.heightAnchor.constraint(equalToConstant: 48).isActive = true
        let inputPadding = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 48))
        serverInput.leftView = inputPadding
        serverInput.leftViewMode = .always
        stack.setCustomSpacing(20, after: serverList)
        stack.addArrangedSubview(serverInput)

        let connect = UIButton(type: .system)
        var connectConfig = UIButton.Configuration.filled()
        connectConfig.title = "Подключиться"
        connectConfig.baseBackgroundColor = Palette.accent
        connectConfig.baseForegroundColor = .white
        connectConfig.cornerStyle = .medium
        connectConfig.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.font = .systemFont(ofSize: 16, weight: .semibold)
            return outgoing
        }
        connect.configuration = connectConfig
        connect.heightAnchor.constraint(equalToConstant: 52).isActive = true
        connect.addAction(UIAction { [weak self] _ in self?.connect() }, for: .touchUpInside)
        stack.setCustomSpacing(12, after: serverInput)
        stack.addArrangedSubview(connect)

        let backgroundButton = UIButton(type: .system)
        var backgroundConfig = UIButton.Configuration.plain()
        backgroundConfig.title = "Работа в фоне"
        backgroundConfig.baseForegroundColor = Palette.accent
        backgroundConfig.contentInsets = NSDirectionalEdgeInsets(top: 10, leading: 0, bottom: 10, trailing: 0)
        backgroundConfig.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var outgoing = incoming
            outgoing.font = .systemFont(ofSize: 14, weight: .medium)
            return outgoing
        }
        backgroundButton.configuration = backgroundConfig
        backgroundButton.contentHorizontalAlignment = .leading
        backgroundButton.addAction(UIAction { [weak self] _ in self?.openSettings() }, for: .touchUpInside)
        stack.setCustomSpacing(24, after: connect)
        stack.addArrangedSubview(backgroundButton)

        let backgroundHint = UILabel()
        backgroundHint.text = "Разрешите уведомления и фоновую работу в настройках iOS, чтобы голосовой канал не обрывался при заблокированном экране."
        backgroundHint.textColor = Palette.muted
        backgroundHint.font = .systemFont(ofSize: 12)
        backgroundHint.numberOfLines = 0
        stack.setCustomSpacing(4, after: backgroundButton)
        stack.addArrangedSubview(backgroundHint)
    }

    private func renderServers() {
        serverList.arrangedSubviews.forEach {
            serverList.removeArrangedSubview($0)
            $0.removeFromSuperview()
        }

        let servers = AppPrefs.servers()
        if servers.isEmpty {
            let empty = UILabel()
            empty.text = "Сохранённых серверов пока нет."
            empty.textColor = Palette.muted
            empty.font = .systemFont(ofSize: 13)
            serverList.addArrangedSubview(empty)
            return
        }

        for (index, url) in servers.enumerated() {
            let row = UIButton(type: .system)
            var config = UIButton.Configuration.filled()
            config.title = ServerUrl.host(url)
            config.baseBackgroundColor = Palette.surface
            config.baseForegroundColor = Palette.text
            config.cornerStyle = .medium
            config.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14)
            config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
                var outgoing = incoming
                outgoing.font = .systemFont(ofSize: 16)
                return outgoing
            }
            row.configuration = config
            row.contentHorizontalAlignment = .leading
            row.tag = index
            row.addAction(UIAction { [weak self] _ in self?.openServer(url) }, for: .touchUpInside)
            let longPress = UILongPressGestureRecognizer(
                target: self,
                action: #selector(handleLongPress(_:))
            )
            row.addGestureRecognizer(longPress)
            serverList.addArrangedSubview(row)
        }

        let hint = UILabel()
        hint.text = "Долгое нажатие на сервер — удалить."
        hint.textColor = Palette.muted
        hint.font = .systemFont(ofSize: 11)
        serverList.setCustomSpacing(2, after: serverList.arrangedSubviews[serverList.arrangedSubviews.count - 1])
        serverList.addArrangedSubview(hint)
    }

    @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
        guard recognizer.state == .began, let view = recognizer.view else { return }
        let servers = AppPrefs.servers()
        guard view.tag >= 0, view.tag < servers.count else { return }
        confirmRemove(servers[view.tag])
    }

    private func connect() {
        guard let url = ServerUrl.normalize(serverInput.text ?? "") else {
            let alert = UIAlertController(
                title: "Неверный адрес",
                message: "Введите адрес сервера, например la2speak.com",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "Понятно", style: .default))
            present(alert, animated: true)
            return
        }
        serverInput.text = ""
        serverInput.resignFirstResponder()
        openServer(url)
    }

    private func openServer(_ url: String) {
        AppPrefs.setServer(url)
        renderServers()
        navigationController?.pushViewController(WebAppViewController(serverUrl: url), animated: true)
    }

    private func confirmRemove(_ url: String) {
        let alert = UIAlertController(
            title: "Удалить сервер?",
            message: ServerUrl.host(url),
            preferredStyle: .alert
        )
        alert.addAction(UIAlertAction(title: "Отмена", style: .cancel))
        alert.addAction(UIAlertAction(title: "Удалить", style: .destructive) { [weak self] _ in
            AppPrefs.forgetServer(url)
            self?.renderServers()
        })
        present(alert, animated: true)
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        connect()
        return true
    }
}
