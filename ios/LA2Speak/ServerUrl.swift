import Foundation

enum ServerUrl {
    private static let schemePattern = try! NSRegularExpression(pattern: "^[a-zA-Z][a-zA-Z0-9+.-]*://")

    // Приводим ввод к источнику (scheme://host:port): веб-клиент привязан
    // к своему origin, путь и query ему не нужны.
    static func normalize(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let range = NSRange(location: 0, length: (trimmed as NSString).length)
        let hasScheme = schemePattern.firstMatch(in: trimmed, range: range) != nil
        let withScheme = hasScheme ? trimmed : "https://\(trimmed)"
        guard let components = URLComponents(string: withScheme),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host?.lowercased(),
              !host.isEmpty
        else { return nil }
        if !host.contains(".") && host != "localhost" { return nil }
        let port = components.port.map { ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(port)"
    }

    static func host(_ value: String) -> String {
        guard let components = URLComponents(string: value),
              let host = components.host,
              !host.isEmpty
        else { return value }
        if let port = components.port { return "\(host):\(port)" }
        return host
    }
}
