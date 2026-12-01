import Foundation
import notify

/// Hooks for automated runs, because `simctl` cannot tap (and opening a custom URL asks for confirmation):
///
///     xcrun simctl spawn <udid> notifyutil -p com.skipupdate.sample.refresh
///     xcrun simctl spawn <udid> notifyutil -p com.skipupdate.sample.language.de
///     xcrun simctl spawn <udid> notifyutil -p com.skipupdate.sample.count.3
///
/// Each one posts `TestHooks.command` ("refresh", "language/de", "count/3") on the main queue, and the screen
/// runs the same action as its buttons.
enum TestHooks {
    static let command = Notification.Name("ShopTestHookCommand")
    private static let prefix = "com.skipupdate.sample."

    static func install() {
        let commands = ["refresh"] + ["en", "de", "ru"].map { "language/\($0)" } + (0...9).map { "count/\($0)" }
        for command in commands {
            var token: Int32 = 0
            notify_register_dispatch(prefix + command.replacingOccurrences(of: "/", with: "."), &token, .main) { _ in
                NotificationCenter.default.post(name: TestHooks.command, object: command)
            }
        }
    }
}
