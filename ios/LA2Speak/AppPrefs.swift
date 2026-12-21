import Foundation

// Небольшое хранилище настроек оболочки: список серверов, последний сервер,
// токен APNs и отложенный переход к переписке из уведомления.
enum AppPrefs {
    private static let defaults = UserDefaults.standard
    private static let keyServer = "server_url"
    private static let keyServers = "servers"
    private static let keyApns = "apns_token"
    private static let keyPendingDm = "pending_dm"
    private static let keyPendingChannel = "pending_channel"
    private static let keyPendingChannelServer = "pending_channel_server"

    static func server() -> String? {
        defaults.string(forKey: keyServer)
    }

    static func setServer(_ url: String) {
        defaults.set(url, forKey: keyServer)
        rememberServer(url)
    }

    static func servers() -> [String] {
        (defaults.stringArray(forKey: keyServers) ?? []).filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    static func rememberServer(_ url: String) {
        let next = Array(([url] + servers().filter { $0 != url }).prefix(10))
        defaults.set(next, forKey: keyServers)
    }

    static func forgetServer(_ url: String) {
        let next = servers().filter { $0 != url }
        defaults.set(next, forKey: keyServers)
        if server() == url { defaults.removeObject(forKey: keyServer) }
    }

    static func apnsToken() -> String? {
        guard let token = defaults.string(forKey: keyApns), !token.isEmpty else { return nil }
        return token
    }

    static func setApnsToken(_ token: String) {
        defaults.set(token, forKey: keyApns)
    }

    static func setPendingDm(_ userId: String) {
        defaults.set(userId, forKey: keyPendingDm)
    }

    static func takePendingDm() -> String? {
        guard let value = defaults.string(forKey: keyPendingDm), !value.isEmpty else { return nil }
        defaults.removeObject(forKey: keyPendingDm)
        return value
    }

    static func setPendingChannel(_ channelId: String, serverId: String?) {
        defaults.set(channelId, forKey: keyPendingChannel)
        if let serverId = serverId, !serverId.isEmpty {
            defaults.set(serverId, forKey: keyPendingChannelServer)
        } else {
            defaults.removeObject(forKey: keyPendingChannelServer)
        }
    }

    static func takePendingChannel() -> (channelId: String, serverId: String?)? {
        guard let channelId = defaults.string(forKey: keyPendingChannel), !channelId.isEmpty else { return nil }
        let serverId = defaults.string(forKey: keyPendingChannelServer)
        defaults.removeObject(forKey: keyPendingChannel)
        defaults.removeObject(forKey: keyPendingChannelServer)
        return (channelId, serverId?.isEmpty == false ? serverId : nil)
    }
}
