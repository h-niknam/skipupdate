import Foundation
import Combine
#if canImport(UIKit)
import UIKit
#endif

/// Settings for `SU.start(_:options:)`.
public struct SUOptions: Sendable {
    /// Seconds between refreshes while the app is in the foreground. Minimum 30.
    public var refreshInterval: TimeInterval
    /// Sent to the server instead of `CFBundleShortVersionString` (for testing).
    public var version: String?
    /// Sent to the server instead of `CFBundleVersion` (for testing).
    public var build: String?
    /// A two-letter ISO 3166-1 country code like `"DE"` (any case). The server then uses it instead of the country
    /// of the IP address: for testing, or for apps that know their user's country. Anything else is not sent.
    public var country: String?
    /// The bundled defaults. Default: `su-defaults.json` in the main bundle.
    public var defaultsURL: URL?
    /// Prints what the SDK does and which keys fall back. Off by default.
    public var debugLogs: Bool
    /// The built-in values as JSON text, in the defaults file's format: used instead of `defaultsURL` and
    /// su-defaults.json. SU.swift from the SkipUpdate Xcode plugin passes them.
    public var defaultsJSON: String?

    public init(refreshInterval: TimeInterval = 300, version: String? = nil, build: String? = nil,
                country: String? = nil, defaultsURL: URL? = nil, debugLogs: Bool = false, defaultsJSON: String? = nil) {
        self.refreshInterval = refreshInterval
        self.version = version
        self.build = build
        self.country = country
        self.defaultsURL = defaultsURL
        self.debugLogs = debugLogs
        self.defaultsJSON = defaultsJSON
    }
}

/// SkipUpdate: texts, colors, sizes, images, flags and numbers from the SkipUpdate panel, changed without
/// an app update. Apps read them through the generated constants (`SUString.HOME_TITLE`, `SUColor.PRIMARY`, …),
/// which call the methods below.
///
/// Thread-safe: values can be read from any thread. Changes are announced on the main thread, through the
/// Observation framework (SwiftUI on iOS 17 and later redraws views that read values by itself), `objectWillChange`
/// (`@ObservedObject` on iOS 15 and 16) and `SU.didChangeNotification`. Nothing here throws or crashes: a missing
/// value falls back to the bundled defaults, then to the type's fallback (`""`, `false`, `0`, …).
public final class SU: ObservableObject, @unchecked Sendable {
    public static let shared = SU()

    /// Posted on the main thread when values, the release or the language change.
    public static let didChangeNotification = Notification.Name("SUDidChangeNotification")

    public static let sdkVersion = "0.2.0"

    /// What the SDK reads from the outside world; tests replace it.
    struct Dependencies {
        var session = SU.makeSession()
        /// Payload cache root: `Application Support/SkipUpdate`, then one folder per token.
        var storage = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory).appendingPathComponent("SkipUpdate", isDirectory: true)
        /// Where the language choice and the install id are saved.
        var settings = UserDefaults.standard
        var preferredLanguages: () -> [String] = { Locale.preferredLanguages }
        var bundledDefaults = Bundle.main.url(forResource: "su-defaults", withExtension: "json")
        var appVersion: () -> (version: String, build: String) = {
            let info = Bundle.main.infoDictionary ?? [:]
            return (info["CFBundleShortVersionString"] as? String ?? "0.0.0", info["CFBundleVersion"] as? String ?? "0")
        }
        var log: (String) -> Void = { print("SkipUpdate: \($0)") }
    }

    /// Everything reads depend on. Compared before and after a change, so observers only hear about real changes.
    struct State: Equatable {
        var key: ClientKey?
        var defaults = Payload()
        /// The cached payload at start (or the defaults), plus what downloads changed since (SPEC.md section 5).
        var active = Payload()
        /// True once `active` came from the server (cached or downloaded): `release` is then real.
        var remote = false
        var languageOverride: String?
        var language = ""
    }

    static let languageSetting = "SkipUpdate.language"
    /// One install id per app install, shared by Test and Live (SPEC.md section 4).
    static let installIDSetting = "skipupdate.id"

    var deps: Dependencies
    private let lock = NSLock()
    /// Records reads and announces changes for SwiftUI on iOS 17 and later (Redraw.swift); nil before.
    private let tracker = Redraw.makeTracker()
    // Guarded by `lock`:
    private var state = State()
    private var options = SUOptions()
    private var id = "" // the install id; set by start()
    private var preferred: [String] = []
    private var etag: String?
    private var generation = 0
    private var fetchTask: Task<Void, Never>?
    private var fetchAgain = false
    private var lastRequest: Date?
    private var timer: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private var warned = Set<String>()

    init(deps: Dependencies = Dependencies()) {
        self.deps = deps
        // Reads work before start(): the bundled defaults are loaded right away.
        let defaults = Self.loadDefaults(deps.bundledDefaults) ?? Payload()
        preferred = deps.preferredLanguages()
        state.defaults = defaults
        state.active = defaults
        state.languageOverride = deps.settings.string(forKey: Self.languageSetting)
        state.language = Self.resolveLanguage(state, preferred: preferred)
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
        timer?.cancel()
        fetchTask?.cancel()
    }

    // MARK: - Start and refresh

    /// Starts SkipUpdate with the client key from the panel (`https://su_live_…@api.example.com`).
    /// Loads the bundled defaults and the last downloaded values, then fetches new ones in the background,
    /// whenever the app comes to the foreground and every `refreshInterval` while it is there.
    /// A bad key logs one warning and only the defaults are used. Calling it again starts over.
    /// Values read right after it are the new ones; observers hear about them a moment later, on the main thread
    /// (SU.swift calls it on the first read, maybe while SwiftUI draws a view).
    public func start(_ clientKey: String, options: SUOptions = SUOptions()) {
        let key = ClientKey(clientKey)
        let defaults = Self.loadDefaults(options, bundled: deps.bundledDefaults)
        let cached = key.map { PayloadCache(root: deps.storage, token: $0.token) }?.load()
        let preferred = deps.preferredLanguages()
        let override = deps.settings.string(forKey: Self.languageSetting)
        lock.locked {
            generation += 1
            fetchTask?.cancel()
            fetchTask = nil
            fetchAgain = false
            self.options = options
            self.preferred = preferred
            etag = cached?.etag
            warned = []
            // Read or made with the lock held, so two start() calls at once can't make two ids.
            id = Self.installID(in: deps.settings)
        }
        mutate(later: true) { state in
            state.key = key
            state.defaults = defaults ?? Payload()
            state.active = cached?.payload ?? state.defaults
            state.remote = cached != nil
            state.languageOverride = override
            state.language = Self.resolveLanguage(state, preferred: preferred)
        }
        if defaults == nil {
            log(options.defaultsJSON == nil
                ? "no bundled defaults (su-defaults.json); missing keys use the type fallbacks"
                : "SUOptions.defaultsJSON isn't SkipUpdate values; missing keys use the type fallbacks")
        }
        if let country = options.country, Self.countryCode(country) == nil {
            log("SUOptions.country \"\(country)\" is not a two-letter code like \"DE\"; no country is sent")
        }
        guard key != nil else {
            // Always printed (SPEC section 4): otherwise a typo in the key silently means the app never updates.
            deps.log("bad client key, expected https://su_live_…@host or http://su_test_…@host:port; using the bundled defaults only")
            stopTimer()
            return
        }
        log(cached.map { "started with cached release \($0.payload.release)" } ?? "started without cached values")
        observeAppState()
        startTimer()
        fetch(coalesce: true, reason: "start")
    }

    /// Fetches new values now (pull to refresh, tests). Await the returned task to know when it is done.
    @discardableResult
    public func refresh() -> Task<Void, Never> {
        guard lock.locked({ state.key != nil }) else { return Task {} }
        return fetch(coalesce: true, reason: "refresh")
    }

    // MARK: - App fields

    /// The language texts are shown in: the saved choice, else the first device language the app has,
    /// else the default language. Setting it saves the choice for the next launches and notifies observers.
    /// Set "" to go back to the device language.
    public var language: String {
        get { read { $0.language } }
        set {
            let choice = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            deps.settings.set(choice.isEmpty ? nil : choice, forKey: Self.languageSetting)
            let preferred = lock.locked { self.preferred }
            mutate { state in
                state.languageOverride = choice.isEmpty ? nil : choice
                state.language = Self.resolveLanguage(state, preferred: preferred)
            }
        }
    }

    /// The languages the app has texts in.
    public var languages: [String] { read { $0.active.languages } }

    /// The published release in use; 0 while only the bundled defaults are known.
    public var release: Int { read { $0.remote ? $0.active.release : 0 } }

    /// "test" or "live".
    public var environment: String {
        read { $0.remote ? $0.active.environment : $0.key?.environment ?? $0.defaults.environment }
    }

    /// This app install's id: a random lower-case UUID, made on the first start() and saved for the next launches.
    /// Sent with every request, only so the server can place the install in percentage rollouts. Not tied to the
    /// device or the user: reinstalling the app gives a new one. Empty before start().
    public var installID: String { lock.locked { id } }

    // MARK: - Reading values (called by the generated code)

    /// A translated text, with `{placeholders}` filled from `args`.
    public func string(_ key: String, args: [String: String] = [:]) -> String {
        Text.format(text(key, count: nil) ?? "", args)
    }

    /// A plural text: the form for `count` in the current language, with `{count}` and `args` filled in.
    public func plural(_ key: String, count: Int, args: [String: String] = [:]) -> String {
        var args = args
        if args["count"] == nil { args["count"] = String(count) }
        return Text.format(text(key, count: count) ?? "", args)
    }

    /// A constant (untranslated) text.
    public func constant(_ key: String) -> String { lookup(key, "string") { $0.string } ?? "" }

    public func url(_ key: String) -> URL? { lookup(key, "url") { $0.string.flatMap { URL(string: $0) } } }

    public func bool(_ key: String) -> Bool { lookup(key, "bool") { $0.bool } ?? false }

    public func int(_ key: String) -> Int { lookup(key, "int") { $0.number.flatMap { Int(exactly: $0) } } ?? 0 }

    public func float(_ key: String) -> Double { lookup(key, "float") { $0.number } ?? 0 }

    public func color(_ key: String) -> SUColorValue { lookup(key, "color") { SUColorValue($0) } ?? .transparent }

    public func size(_ key: String) -> SUSizeValue { lookup(key, "size") { SUSizeValue($0) } ?? .wrap }

    public func scale(_ key: String) -> SUScaleValue { lookup(key, "scale") { $0.string.flatMap(SUScaleValue.init) } ?? .fit }

    /// The raw option; the generated enum maps unknown options to its own fallback. An option the key's own
    /// options don't list counts as missing (SPEC.md section 8); a key without options has nothing to check.
    public func enumValue(_ key: String) -> String {
        lookupEntry(key, "enum") { entry in
            guard let value = entry.value.string else { return nil }
            guard let options = entry.options, !options.isEmpty else { return value }
            return options.contains(value) ? value : nil
        } ?? ""
    }

    public func image(_ key: String) -> SUImageValue {
        let base = read { $0.key?.base }
        return lookup(key, "image") { SUImageValue($0, base: base) } ?? .none
    }

    // MARK: - Lookup

    /// Every read of the state goes through here, so SwiftUI on iOS 17 and later knows which views to redraw.
    private func read<T>(_ body: (State) -> T) -> T {
        tracker?.read()
        return lock.locked { body(state) }
    }

    /// Active payload, then defaults (SPEC.md section 8). A value of another type, or one that can't be
    /// converted, is skipped like a missing one.
    private func lookup<T>(_ key: String, _ type: String, _ convert: (JSONValue) -> T?) -> T? {
        lookupEntry(key, type) { convert($0.value) }
    }

    /// Like `lookup`, for checks that need more of the key than its value (a choice's options).
    private func lookupEntry<T>(_ key: String, _ type: String, _ convert: (Entry) -> T?) -> T? {
        let entries = read { [$0.active.keys[key], $0.defaults.keys[key]] }
        for case let entry? in entries where entry.type == type {
            if let value = convert(entry) { return value }
        }
        warnOnce(key, type)
        return nil
    }

    /// A text template: the first of active payload and defaults that has the key, in language → base language →
    /// default language order.
    private func text(_ key: String, count: Int?) -> String? {
        let state = read { $0 }
        let chain = Text.chain([state.language, state.active.defaultLanguage, state.defaults.defaultLanguage])
        for case let entry? in [state.active.keys[key], state.defaults.keys[key]] where entry.type == "text" {
            if let found = Text.translation(entry.value, chain: chain),
               let template = Text.template(found.value, count: count, language: found.language) {
                return template
            }
        }
        warnOnce(key, "text")
        return nil
    }

    private func warnOnce(_ key: String, _ type: String) {
        let first = lock.locked { options.debugLogs && warned.insert(key).inserted }
        if first { deps.log("\(key): no \(type) value in the downloaded values or the defaults; using the fallback") }
    }

    private func log(_ message: @autoclosure () -> String) {
        if lock.locked({ options.debugLogs }) { deps.log(message()) }
    }

    // MARK: - State changes

    /// Changes the state, then tells observers if anything changed. On the main thread SwiftUI gets
    /// `objectWillChange` (and the Observation framework its will-change) before the change, as it expects; from other
    /// threads, or with `later`, observers hear right after, on the main thread. `later` is for start(): SU.swift
    /// calls it on the first read, which can be inside a view's body, where SwiftUI must not hear about changes, or
    /// inside an observer that reads values, which would then start SkipUpdate again from within its own start.
    private func mutate(later: Bool = false, _ change: (inout State) -> Void) {
        let (old, new) = lock.locked { () -> (State, State) in
            var new = state
            change(&new)
            return (state, new)
        }
        guard old != new else { return }
        if Thread.isMainThread && !later {
            objectWillChange.send()
            if let tracker {
                tracker.change { lock.locked { state = new } }
            } else {
                lock.locked { state = new }
            }
            NotificationCenter.default.post(name: Self.didChangeNotification, object: self)
        } else {
            lock.locked { state = new }
            DispatchQueue.main.async {
                self.objectWillChange.send()
                self.tracker?.change {}
                NotificationCenter.default.post(name: Self.didChangeNotification, object: self)
            }
        }
    }

    /// A download arrived (SPEC.md section 5): instant keys and new keys change now; `next_launch` keys keep
    /// their launch value (the saved payload has the new one for the next start()). App fields change now.
    func apply(_ payload: Payload) {
        let preferred = lock.locked { self.preferred }
        mutate { state in
            for (name, entry) in payload.keys {
                let known = state.active.keys[name] != nil || state.defaults.keys[name] != nil
                if entry.nextLaunch && known { continue }
                state.active.keys[name] = entry
            }
            state.active.release = payload.release
            state.active.environment = payload.environment
            state.active.languages = payload.languages
            state.active.defaultLanguage = payload.defaultLanguage
            state.remote = true
            state.language = Self.resolveLanguage(state, preferred: preferred)
        }
    }

    static func resolveLanguage(_ state: State, preferred: [String]) -> String {
        let available = state.active.languages
        let wanted = (state.languageOverride.map { [$0] } ?? []) + preferred
        if let language = Text.pickLanguage(preferred: wanted, available: available) { return language }
        if !state.active.defaultLanguage.isEmpty { return state.active.defaultLanguage }
        return available.first ?? state.languageOverride ?? ""
    }

    static func loadDefaults(_ url: URL?) -> Payload? {
        url.flatMap { try? Data(contentsOf: $0) }.flatMap { Payload(data: $0) }
    }

    /// The built-in values start() uses: `defaultsJSON`, else the file at `defaultsURL`, else su-defaults.json.
    static func loadDefaults(_ options: SUOptions, bundled: URL?) -> Payload? {
        if let json = options.defaultsJSON { return Payload(data: Data(json.utf8)) }
        return loadDefaults(options.defaultsURL ?? bundled)
    }

    /// The saved install id, or a new random one (a lower-case UUID v4) that is saved for the next launches
    /// (SPEC.md section 4). A saved value that is not a UUID is replaced.
    static func installID(in settings: UserDefaults) -> String {
        if let saved = settings.string(forKey: installIDSetting), let uuid = UUID(uuidString: saved) {
            return uuid.uuidString.lowercased()
        }
        let id = UUID().uuidString.lowercased()
        settings.set(id, forKey: installIDSetting)
        return id
    }

    /// The country to send: exactly two letters A–Z, upper-cased. Nil for anything else (SPEC.md section 4).
    static func countryCode(_ country: String) -> String? {
        guard country.count == 2, country.allSatisfy({ $0.isASCII && $0.isLetter }) else { return nil }
        return country.uppercased()
    }

    // MARK: - Fetching

    /// Starts a fetch unless one is running: never more than one request at a time. With `coalesce`, a running
    /// fetch is followed by one more, so a refresh() always sees the server's latest values.
    @discardableResult
    private func fetch(coalesce: Bool, reason: String) -> Task<Void, Never> {
        let (task, note): (Task<Void, Never>, String) = lock.locked {
            if let running = fetchTask {
                if coalesce { fetchAgain = true }
                return (running, coalesce ? "after the running request" : "a request is running, skipped")
            }
            let generation = self.generation
            let task = Task.detached(priority: .utility) { [weak self] () -> Void in await self?.fetchLoop(generation: generation) }
            fetchTask = task
            return (task, "fetching")
        }
        log("\(reason): \(note)")
        return task
    }

    private func fetchLoop(generation: Int) async {
        while true {
            lock.locked { fetchAgain = false }
            await fetchOnce(generation: generation)
            let again: Bool = lock.locked {
                guard self.generation == generation else { return false }
                if fetchAgain && !Task.isCancelled { return true }
                fetchTask = nil
                return false
            }
            if !again { return }
        }
    }

    private func fetchOnce(generation: Int) async {
        guard let (request, token) = lock.locked({ () -> (URLRequest, token: String)? in
            lastRequest = Date()
            return makeRequest()
        }) else { return }
        do {
            let (data, response) = try await deps.session.data(for: request)
            let http = response as? HTTPURLResponse
            switch http?.statusCode ?? 0 {
            case 200:
                guard let payload = Payload(data: data) else { return log("config: the response is not a payload; keeping the current values") }
                let etag = http?.value(forHTTPHeaderField: "ETag")
                guard lock.locked({ self.generation == generation }) else { return }
                PayloadCache(root: deps.storage, token: token).save(data, etag: etag)
                lock.locked { self.etag = etag }
                await MainActor.run {
                    guard lock.locked({ self.generation == generation }) else { return }
                    apply(payload)
                }
                log("config: release \(payload.release)")
            case 304:
                log("config: not modified")
            case let status:
                log("config: HTTP \(status); keeping the current values")
            }
        } catch {
            log("config: request failed (\(error.localizedDescription)); keeping the current values")
        }
    }

    /// `GET {base}/v1/config?platform=ios&version=…&build=…&id=…[&country=…]` (SPEC.md section 3).
    /// Call with the lock held.
    private func makeRequest() -> (URLRequest, token: String)? {
        guard let key = state.key else { return nil }
        let app = deps.appVersion()
        guard var parts = URLComponents(url: key.base.appendingPathComponent("v1/config"), resolvingAgainstBaseURL: false) else { return nil }
        var query = [
            URLQueryItem(name: "platform", value: "ios"),
            URLQueryItem(name: "version", value: options.version ?? app.version),
            URLQueryItem(name: "build", value: options.build ?? app.build),
            URLQueryItem(name: "id", value: id),
        ]
        // Only a valid country: without one, the server uses the country of the IP address.
        if let country = options.country.flatMap(Self.countryCode) { query.append(URLQueryItem(name: "country", value: country)) }
        parts.queryItems = query
        // "+" is legal in a query, but servers read it as a space.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = parts.url else { return nil }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("Bearer \(key.token)", forHTTPHeaderField: "Authorization")
        request.setValue("ios/\(Self.sdkVersion)", forHTTPHeaderField: "X-SU-SDK")
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        return (request, key.token)
    }

    /// No URL cache: ETags are handled here, so URLSession must not answer from its own cache.
    static func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 30
        return URLSession(configuration: configuration)
    }

    // MARK: - Triggers

    /// A foreground fetch is skipped when the last request is more recent than this.
    static let foregroundPause: TimeInterval = 10

    /// When the last config request was sent.
    var lastRequestDate: Date? {
        get { lock.locked { lastRequest } }
        set { lock.locked { lastRequest = newValue } }
    }

    var refreshInterval: TimeInterval {
        let interval = lock.locked { options.refreshInterval }
        return max(30, interval.isFinite ? interval : 300)
    }

    private func startTimer() {
        let interval = refreshInterval
        let task = Task.detached(priority: .utility) { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(interval * 1_000_000_000))
                guard !Task.isCancelled, let self else { return }
                self.fetch(coalesce: false, reason: "interval")
            }
        }
        lock.locked {
            timer?.cancel()
            timer = task
        }
    }

    private func stopTimer() {
        lock.locked {
            timer?.cancel()
            timer = nil
        }
    }

    /// Fetch when the app comes to the foreground; the interval timer only runs while it is there.
    private func observeAppState() {
        #if canImport(UIKit) && !os(watchOS)
        guard lock.locked({ observers.isEmpty }) else { return }
        let center = NotificationCenter.default
        let foreground = center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: nil) { [weak self] _ in
            guard let self, self.lock.locked({ self.state.key != nil }) else { return }
            self.startTimer()
            // Scene-based apps get this right after launch too, just after start() fetched: skip a request that recent.
            if let last = self.lock.locked({ self.lastRequest }), Date().timeIntervalSince(last) < Self.foregroundPause {
                return self.log("foreground: fetched less than \(Int(Self.foregroundPause)) s ago, skipped")
            }
            self.fetch(coalesce: false, reason: "foreground")
        }
        let background = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in
            self?.stopTimer()
        }
        lock.locked { observers = [foreground, background] }
        #endif
    }
}

// MARK: - Shortcuts

public extension SU {
    /// `SU.shared.start(_:options:)`.
    static func start(_ clientKey: String, options: SUOptions = SUOptions()) {
        shared.start(clientKey, options: options)
    }

    /// `SU.shared.refresh()`.
    @discardableResult
    static func refresh() -> Task<Void, Never> { shared.refresh() }

    /// `SU.shared.language`.
    static var language: String {
        get { shared.language }
        set { shared.language = newValue }
    }
}

extension NSLock {
    /// Like `withLock`, which needs iOS 16 / macOS 13.
    func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock()
        defer { unlock() }
        return try body()
    }
}
