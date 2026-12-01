import SwiftUI
import SkipUpdate

/// The Shop sample: every SkipUpdate key of the fixtures on one screen.
///
/// Launch arguments (they land in UserDefaults): `-suKey <client key>`, `-suVersion` / `-suBuild` to send
/// another app version and build to the server, and `-suCountry DE` to send a country instead of the one of the
/// IP address (for testing overrides).
@main
struct ShopApp: App {
    init() {
        let arguments = UserDefaults.standard
        SU.start(arguments.string(forKey: "suKey") ?? "http://su_test_abcdefgh12345678@localhost:8791",
                 options: SUOptions(version: arguments.string(forKey: "suVersion"),
                                    build: arguments.string(forKey: "suBuild"),
                                    country: arguments.string(forKey: "suCountry"),
                                    debugLogs: true))
        TestHooks.install()
    }

    var body: some Scene {
        WindowGroup {
            ShopView()
        }
    }
}
