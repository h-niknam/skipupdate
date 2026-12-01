import Foundation

/// The one string an app is configured with: `https://su_live_…@api.example.com` (SPEC.md section 2).
struct ClientKey: Equatable, Sendable {
    /// `su_test_…` or `su_live_…`. Public and read-only, so it may be used as a folder name.
    let token: String
    /// Scheme, host and port, no path: `http://localhost:8788`.
    let base: URL
    /// "test" or "live", from the token prefix.
    let environment: String

    init?(_ text: String) {
        guard var parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = parts.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parts.host, !host.isEmpty,
              let token = parts.user, parts.password == nil,
              parts.path.isEmpty || parts.path == "/", parts.query == nil, parts.fragment == nil,
              let environment = ClientKey.environment(of: token)
        else { return nil }
        parts.scheme = scheme
        parts.user = nil
        parts.path = ""
        guard let base = parts.url else { return nil }
        self.token = token
        self.base = base
        self.environment = environment
    }

    /// "test" or "live" for `su_test_<letters/digits>` and `su_live_<letters/digits>`, else nil.
    static func environment(of token: String) -> String? {
        for environment in ["test", "live"] {
            let prefix = "su_\(environment)_"
            let rest = token.dropFirst(prefix.count)
            if token.hasPrefix(prefix), !rest.isEmpty, rest.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) }) {
                return environment
            }
        }
        return nil
    }
}
