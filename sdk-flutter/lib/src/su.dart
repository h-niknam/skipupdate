// SkipUpdate Flutter SDK (SPEC.md sections 2–8).
//
// The app starts it once: `SkipUpdateScope(start: startSkipUpdate, …)` with the su.dart `dart run skipupdate` makes,
// or `await SU.start(key, defaults: suDefaults)` before runApp. The generated su.dart then reads values through
// SU.string(), SU.color(), … Public APIs never throw: a broken value falls back to the bundled default, then to the
// type's fallback.
import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';

import 'client_key.dart';
import 'image.dart';
import 'storage.dart';
import 'text.dart';
import 'values.dart';

const _sdkVersion = '0.2.0';
const _defaultInterval = Duration(minutes: 5); // between refreshes while the app is in the foreground (SPEC 4)
const _minInterval = Duration(seconds: 30);
const _requestTimeout = Duration(seconds: 30); // one request at a time, so a hung one must not block the next
const _idKey = 'skipupdate.id'; // one install id, shared by Test and Live (SPEC 4)
const _languageKey = 'skipupdate.language';
String _cacheKey(String token) => 'skipupdate.cache.$token'; // per token: Test and Live never mix
const _platforms = {'ios', 'android', 'web'};

/// SkipUpdate: texts, colors, sizes, images, flags and numbers from the SkipUpdate panel.
///
/// ```dart
/// void main() => runApp(const SkipUpdateScope(start: startSkipUpdate, child: ShopApp())); // lib/su.dart starts it
///
/// Text(SUString.HOME_TITLE)
/// ```
abstract final class SU {
  static final _Engine _engine = _Engine();

  /// Starts the SDK: loads the install id, the language choice, the bundled [defaults] and the last download (per
  /// client token), then downloads the published values now, whenever the app comes back to the foreground, and
  /// every [refreshInterval] while it is in the foreground.
  ///
  /// The returned future completes once the values saved on the device are loaded (quickly; it doesn't wait for the
  /// network), so the first frame shows them. Calling it again starts over, like a new launch. Never throws.
  ///
  /// - [defaults]: `suDefaults` from the generated su.dart (a payload, or one payload per platform).
  /// - [version] and [build]: sent to the server for version rules; read from the app (pubspec `version:`) when
  ///   left out.
  /// - [country]: a two-letter ISO 3166-1 code like `DE` (any case). For testing and for apps that know their user's
  ///   country. Without it the server uses the IP address's country.
  /// - [platform]: `ios`, `android` or `web`; the device's by default (other platforms send `web`).
  /// - [storage] and [httpClient]: for tests (the defaults are shared_preferences and an http.Client; see also
  ///   [testStorage]).
  static Future<void> start(
    String clientKey, {
    Map<String, Object?>? defaults,
    String? version,
    String? build,
    String? country,
    String? platform,
    Duration refreshInterval = _defaultInterval,
    String assetsFolder = 'assets/su-assets',
    bool debugLogs = false,
    SUStorage? storage,
    http.Client? httpClient,
  }) {
    try {
      return _engine.start(
        clientKey,
        defaults: defaults,
        version: version,
        build: build,
        country: country,
        platform: platform,
        refreshInterval: refreshInterval,
        assetsFolder: assetsFolder,
        debugLogs: debugLogs,
        storage: storage ?? testStorage,
        httpClient: httpClient ?? testHttpClient,
      );
    } catch (error) {
      _engine.log('start failed: $error');
      return Future.value();
    }
  }

  /// What SUString, SUColor, … in the generated su.dart read through: `final SUValues _su = SU.builtIn(suDefaults);`.
  /// Until [start] runs (in widget tests and previews, where the app's main() and SkipUpdateScope don't), reads use
  /// [defaults], the built-in values, so they aren't empty there. Never throws.
  static SUValues builtIn(Map<String, Object?> defaults) {
    _engine.safe(() => _engine.useBuiltIn(defaults), null);
    return const SUValues._();
  }

  /// For tests of code that calls [start] without a storage or http client, like `startSkipUpdate()` in the lib/su.dart
  /// that `dart run skipupdate` makes: [start] uses this storage then, so no plugin is needed. Null: shared_preferences.
  @visibleForTesting
  static SUStorage? testStorage;

  /// For tests, like [testStorage]: the http client [start] uses when it isn't given one, like a `MockClient` from
  /// `package:http/testing.dart`, so no server is needed. Null: a real one.
  @visibleForTesting
  static http.Client? testHttpClient;

  /// Downloads the published values now (pull to refresh, tests). Joins a download that is running.
  /// Completes after the download; never throws.
  static Future<void> refresh() => _engine.refresh();

  /// A translated text, with `{placeholders}` filled from [args].
  static String string(String key, [Map<String, Object?>? args]) => _engine.text(key, null, args);

  /// A plural text for [count] (`{count}` is filled in), with the plural rules of the text's language.
  static String plural(String key, int count, [Map<String, Object?>? args]) => _engine.text(key, count, args);

  /// A constant text (type `string`).
  static String constant(String key) => _engine.read(key, 'string', (k) => k['value'] is String ? k['value'] as String : null, '');

  /// A URL; null when it's missing or not a URL.
  static Uri? url(String key) => _engine.read<Uri?>(key, 'url', (k) {
        final value = k['value'];
        return value is String ? Uri.tryParse(value) : null;
      }, null);

  /// A feature flag.
  static bool boolean(String key) => _engine.read(key, 'bool', (k) => k['value'] is bool ? k['value'] as bool : null, false);

  /// A whole number.
  static int integer(String key) => _engine.read(key, 'int', (k) {
        final value = k['value'];
        return value is num && value.isFinite ? value.truncate() : null;
      }, 0);

  /// A decimal number.
  static double float(String key) => _engine.read(key, 'float', (k) {
        final value = k['value'];
        return value is num && value.isFinite ? value.toDouble() : null;
      }, 0);

  /// A color for the current appearance ([appearance]), with both variants. Missing dark uses light.
  static SUColorValue color(String key) => _engine.read(key, 'color', (k) {
        final value = k['value'];
        if (value is! Map) return null;
        final light = SUColorValue.parse(value['light']);
        if (light == null) return null;
        return SUColorValue(light, SUColorValue.parse(value['dark']) ?? light, isDark: isDark);
      }, SUColorValue.transparent);

  /// A size: logical pixels, fill or wrap.
  static SUSizeValue size(String key) => _engine.read(key, 'size', (k) {
        final value = k['value'];
        if (value is num && value.isFinite && value >= 0) return SUSizeValue.points(value.toDouble());
        if (value == 'fill') return SUSizeValue.fill;
        if (value == 'wrap') return SUSizeValue.wrap;
        return null;
      }, SUSizeValue.wrap);

  /// How an image fits its frame.
  static SUScaleValue scale(String key) => _engine.read(key, 'scale', (k) => SUScaleValue.parse(k['value']), SUScaleValue.fit);

  /// The raw option of a choice key. The generated enum falls back when it doesn't know the option.
  static String enumValue(String key) => _engine.read(key, 'enum', (k) {
        final value = k['value'];
        final options = k['options'];
        // An option the key's own options don't list counts as missing (SPEC 8). Without options there's nothing to check.
        return value is String && (options is! List || options.isEmpty || options.contains(value)) ? value : null;
      }, '');

  /// An image: asset ids for light and dark, and how to load them.
  static SUImageValue image(String key) => _engine.read(key, 'image', (k) {
        final value = k['value'];
        if (value is! Map) return null;
        final light = value['light'];
        final dark = value['dark'];
        if (light is! String || light.isEmpty) return null;
        return SUImageValue(lightId: light, darkId: dark is String && dark.isNotEmpty ? dark : null, base: _engine.client?.base);
      }, SUImageValue.none);

  /// The language texts are shown in. Setting it saves the choice for the next launch and notifies listeners;
  /// null follows the device again.
  static String get language => _engine.safe(() => _engine.currentLanguage(), '');
  static set language(String? value) => _engine.setLanguage(value);

  /// The languages of the current values.
  static List<String> get languages => _engine.safe(() => _engine.availableLanguages(), const []);

  /// The release in use; 0 while only the bundled defaults are in use.
  static int get release => _engine.safe(() {
        final release = _engine.active?['release'];
        return release is num ? release.toInt() : 0;
      }, 0);

  /// `test` or `live`: from the downloaded values, else from the client key, else from the defaults.
  static String get environment => _engine.safe(() {
        final environment = _engine.active?['environment'];
        if (environment is String) return environment;
        final fromDefaults = _engine.defaults['environment'];
        return _engine.client?.environment ?? (fromDefaults is String ? fromDefaults : '');
      }, '');

  /// This install's id, sent with every config request so the server can place it in rollouts: a random UUID v4,
  /// saved on the device and the same for Test and Live. Empty until `await SU.start()` completes.
  static String get installId => _engine.installId;

  /// [SUAppearance.auto] follows the system; light and dark override it for colors and images.
  static SUAppearance get appearance => _engine.appearance;
  static set appearance(SUAppearance value) => _engine.setAppearance(value);

  /// Whether colors and images use their dark variant now.
  static bool get isDark => _engine.isDark();

  /// Notifies after values may have changed (download, language, appearance, the device's language).
  ///
  /// ```dart
  /// ListenableBuilder(listenable: SU.changes, builder: (context, _) => Text(SUString.HOME_TITLE))
  /// ```
  /// [SkipUpdateScope] at the top of the app rebuilds every widget instead.
  static Listenable get changes => _engine;

  static void addListener(VoidCallback listener) => _engine.addListener(listener);
  static void removeListener(VoidCallback listener) => _engine.removeListener(listener);
}

/// What SUString, SUColor, … in the generated su.dart read through ([SU.builtIn]): the same as SU.string(),
/// SU.color(), …, with the built-in values before SkipUpdate starts.
final class SUValues {
  const SUValues._();

  String string(String key, [Map<String, Object?>? args]) => SU.string(key, args);
  String plural(String key, int count, [Map<String, Object?>? args]) => SU.plural(key, count, args);
  String constant(String key) => SU.constant(key);
  Uri? url(String key) => SU.url(key);
  bool boolean(String key) => SU.boolean(key);
  int integer(String key) => SU.integer(key);
  double float(String key) => SU.float(key);
  SUColorValue color(String key) => SU.color(key);
  SUSizeValue size(String key) => SU.size(key);
  SUScaleValue scale(String key) => SU.scale(key);
  String enumValue(String key) => SU.enumValue(key);
  SUImageValue image(String key) => SU.image(key);
}

http.Client? _sharedClient;

/// The http client for downloads: the one given to [SU.start], else a shared one. Not exported.
http.Client downloadClient() => SU._engine.httpClient ?? (_sharedClient ??= http.Client());

class _Settings {
  const _Settings({
    this.version = '0.0.0',
    this.build = '0',
    this.country = '',
    this.platform = 'web',
    this.interval = _defaultInterval,
    this.debug = false,
  });

  final String version;
  final String build;
  final String country; // "" = not sent
  final String platform;
  final Duration interval;
  final bool debug;
}

class _Engine extends ChangeNotifier with WidgetsBindingObserver {
  int _session = 0; // bumped by every start(), so answers that belong to an older start() are dropped
  SUClientKey? client;
  _Settings settings = const _Settings();
  Map<Object?, Object?> defaults = const {'keys': <String, Object?>{}};
  Map<Object?, Object?>? active; // the cached or downloaded payload in use; null while only defaults exist
  String? _etag;
  Future<void>? _inFlight;
  Future<void>? _starting; // the local load and first download of the latest start()
  bool _ready = false; // the latest start() has loaded what's saved on the device
  Timer? _timer;
  bool _observing = false;
  bool _foreground = true;
  SUAppearance appearance = SUAppearance.auto;
  String? _languageOverride;
  String installId = '';
  SUStorage _storage = SUSharedPreferencesStorage();
  http.Client? httpClient;
  final Set<String> _warned = {};

  // ---------- logging ----------

  void log(String message) {
    if (settings.debug) debugPrint('[SkipUpdate] $message');
  }

  /// One warning per key, and only with debugLogs (SPEC 8).
  void _warnOnce(String name, String message) {
    if (!settings.debug || !_warned.add(name)) return;
    log(message);
  }

  T safe<T>(T Function() body, T fallback) {
    try {
      return body();
    } catch (_) {
      return fallback;
    }
  }

  // ---------- start ----------

  /// Before the first start(): the built-in values (SU.builtIn), so reads in widget tests and previews aren't empty.
  void useBuiltIn(Map<String, Object?> builtIn) {
    if (_session != 0) return;
    defaults = _pickDefaults(builtIn, _devicePlatform()) ?? defaults;
  }

  Future<void> start(
    String clientKey, {
    required Map<String, Object?>? defaults,
    required String? version,
    required String? build,
    required String? country,
    required String? platform,
    required Duration refreshInterval,
    required String assetsFolder,
    required bool debugLogs,
    required SUStorage? storage,
    required http.Client? httpClient,
  }) {
    final before = _snapshot();
    _stopTriggers();
    final mine = ++_session;
    _inFlight = null;
    _ready = false;
    _warned.clear();
    final countryCode = country != null && RegExp(r'^[A-Za-z]{2}$').hasMatch(country) ? country.toUpperCase() : '';
    final wantedPlatform = platform != null && _platforms.contains(platform) ? platform : _devicePlatform();
    settings = _Settings(
      version: _optionText(version) ?? '0.0.0',
      build: _optionText(build) ?? '0',
      country: countryCode,
      platform: wantedPlatform,
      interval: refreshInterval < _minInterval ? _minInterval : refreshInterval,
      debug: debugLogs,
    );
    if (country != null && countryCode.isEmpty) log('country must be two letters, like "DE"; no country is sent.');
    if (platform != null && platform != wantedPlatform) log('platform must be ios, android or web; sending $wantedPlatform.');
    this.defaults = _pickDefaults(defaults, wantedPlatform) ?? const {'keys': <String, Object?>{}};
    final previousToken = client?.token;
    final otherStorage = storage != null && !identical(storage, _storage);
    client = SUClientKey.parse(clientKey);
    _storage = storage ?? _storage;
    this.httpClient = httpClient;
    SUImages.assetsFolder = assetsFolder;
    // What's saved on the device for this key is loaded next. Another key's values go now (until then the bundled
    // defaults are in use); the same key keeps its values meanwhile, so a restart doesn't flash the defaults.
    if (client?.token != previousToken || otherStorage) {
      active = null;
      _etag = null;
    }
    if (client == null) {
      // Shown even without debugLogs: with a bad key the app silently never gets updates.
      debugPrint("[SkipUpdate] The client key isn't valid (expected https://su_live_…@your-server). Using the bundled defaults only.");
    }
    if (_snapshot() != before) notifyListeners();

    final loaded = _loadSaved(mine, before: _snapshot(), version: _optionText(version), build: _optionText(build));
    _starting = loaded.then((_) {
      if (mine != _session || client == null) return null;
      _startTriggers();
      return refresh();
    });
    return loaded;
  }

  /// Loads the install id, the language choice, the app version and the cached payload.
  Future<void> _loadSaved(int mine, {required String before, required String? version, required String? build}) async {
    final id = await _loadInstallId();
    String? language;
    try {
      language = await _storage.read(_languageKey);
    } catch (_) {}
    final cached = client == null ? null : await _readCache(client!.token);
    PackageInfo? info;
    if (version == null || build == null) {
      try {
        info = await PackageInfo.fromPlatform().timeout(const Duration(seconds: 2));
      } catch (_) {} // no plugin (tests) or no version.json (web): the defaults stay
    }
    if (mine != _session) return; // a newer start() took over
    installId = id;
    if (language != null && language.isNotEmpty) _languageOverride = language;
    active = cached?.payload;
    _etag = cached?.etag;
    if (info != null) {
      settings = _Settings(
        version: version ?? _optionText(info.version) ?? '0.0.0',
        build: build ?? _optionText(info.buildNumber) ?? '0',
        country: settings.country,
        platform: settings.platform,
        interval: settings.interval,
        debug: settings.debug,
      );
    }
    _ready = true;
    log('started: ${settings.platform} ${settings.version} (${settings.build}), ${cached == null ? 'no saved values' : 'saved release ${cached.payload['release']}'}');
    if (_snapshot() != before) notifyListeners();
  }

  /// The saved install id, or a new one (saved for next time). When storage fails, the id made in this run stays
  /// in memory and is reused.
  Future<String> _loadInstallId() async {
    try {
      final saved = await _storage.read(_idKey);
      if (saved != null && _uuidV4.hasMatch(saved)) return saved;
    } catch (_) {}
    final id = installId.isNotEmpty ? installId : _newInstallId();
    try {
      await _storage.write(_idKey, id);
    } catch (_) {
      log("couldn't save the install id; keeping it in memory for this run");
    }
    return id;
  }

  Future<({Map<Object?, Object?> payload, String? etag})?> _readCache(String token) async {
    try {
      final text = await _storage.read(_cacheKey(token));
      if (text == null) return null;
      final saved = jsonDecode(text);
      if (saved is! Map) return null;
      final payload = _asPayload(saved['payload']);
      final etag = saved['etag'];
      return payload == null ? null : (payload: payload, etag: etag is String ? etag : null);
    } catch (_) {
      return null;
    }
  }

  // ---------- network (SPEC 3 and 4) ----------

  Future<void> refresh() {
    if (!_ready) return _starting ?? Future.value(); // start() downloads as soon as the saved values are loaded
    final current = client;
    if (_inFlight == null && current != null) {
      final mine = _session;
      _inFlight = _download(mine, current).catchError((Object error) {
        log("couldn't download the values; keeping the current ones ($error)");
      }).whenComplete(() {
        if (mine == _session) _inFlight = null;
      });
    }
    return _inFlight ?? Future.value();
  }

  Future<void> _download(int mine, SUClientKey key) async {
    final query = {
      'platform': settings.platform,
      'version': settings.version,
      'build': settings.build,
      'id': installId,
      if (settings.country.isNotEmpty) 'country': settings.country, // without it, the server uses the IP address
    };
    final headers = {
      'Authorization': 'Bearer ${key.token}',
      'X-SU-SDK': 'flutter/$_sdkVersion',
      if (active != null && _etag != null) 'If-None-Match': _etag!,
    };
    final uri = Uri.parse('${key.base}/v1/config').replace(queryParameters: query);
    final response = await downloadClient().get(uri, headers: headers).timeout(_requestTimeout);
    if (mine != _session) return;
    if (response.statusCode == 304) return log('no changes (304)');
    if (response.statusCode != 200) return log('the server answered ${response.statusCode}; keeping the current values');
    final payload = _asPayload(jsonDecode(utf8.decode(response.bodyBytes)));
    if (payload == null) return log("the answer isn't a SkipUpdate payload; keeping the current values");
    final etag = response.headers['etag'];
    try {
      await _storage.write(_cacheKey(key.token), jsonEncode({'etag': etag, 'payload': payload}));
    } catch (error) {
      log("couldn't save the values; keeping them in memory only ($error)");
    }
    if (mine != _session) return;
    _etag = etag;
    log('downloaded release ${payload['release']}');
    _applyDownload(payload);
  }

  // ---------- applying downloads (SPEC 5) ----------

  void _applyDownload(Map<Object?, Object?> payload) {
    final before = _snapshot();
    final previous = _keysOf(active);
    // Start from what is in use, so keys missing from the download stay until the next launch.
    final keys = <Object?, Object?>{...previous};
    _keysOf(payload).forEach((name, key) {
      final known = previous.containsKey(name) || _keysOf(defaults).containsKey(name);
      // A known next_launch key keeps the value it had at launch (in `previous`, or the defaults when absent).
      // Its new value is in the cache and becomes active at the next start(). New keys are added right away.
      if (known && key is Map && key['apply'] == 'next_launch') return;
      keys[name] = key;
    });
    active = {...payload, 'keys': keys}; // app fields (release, languages, …) update right away
    if (_snapshot() != before) notifyListeners();
  }

  /// Everything a listener can read, as one string, to tell whether anything changed.
  String _snapshot() {
    try {
      final names = {..._keysOf(active).keys, ..._keysOf(defaults).keys}.whereType<String>().toList()..sort();
      final values = {for (final name in names) name: _keysOf(active)[name] ?? _keysOf(defaults)[name]};
      return jsonEncode([values, active?['release'], active?['environment'], availableLanguages(), defaultLanguage(), currentLanguage()]);
    } catch (_) {
      return '${DateTime.now().microsecondsSinceEpoch}'; // can't tell: treat it as a change
    }
  }

  // ---------- refresh triggers (SPEC 4) ----------

  void _startTriggers() {
    try {
      final binding = WidgetsBinding.instance;
      if (!_observing) {
        binding.addObserver(this);
        _observing = true;
      }
      final state = binding.lifecycleState;
      _foreground = state == null || state == AppLifecycleState.resumed || state == AppLifecycleState.inactive;
    } catch (_) {
      _foreground = true; // no binding: refresh on the timer only
    }
    if (_foreground) _startTimer();
  }

  void _stopTriggers() {
    _timer?.cancel();
    _timer = null;
  }

  void _startTimer() {
    _timer?.cancel();
    _timer = Timer.periodic(settings.interval, (_) {
      if (_foreground) unawaited(refresh());
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (client == null || !_ready) return;
    if (state == AppLifecycleState.resumed) {
      // Coming back to the foreground fetches right away; the interval only runs while in the foreground.
      if (_foreground) return;
      _foreground = true;
      unawaited(refresh());
      _startTimer();
    } else if (state == AppLifecycleState.hidden || state == AppLifecycleState.paused || state == AppLifecycleState.detached) {
      _foreground = false;
      _stopTriggers();
    }
  }

  @override
  void didChangePlatformBrightness() {
    if (appearance == SUAppearance.auto) notifyListeners();
  }

  @override
  void didChangeLocales(List<Locale>? locales) {
    if (_languageOverride == null) notifyListeners();
  }

  // ---------- language and appearance (SPEC 7) ----------

  List<String> _deviceLanguages() {
    try {
      return WidgetsBinding.instance.platformDispatcher.locales.map((locale) => locale.toLanguageTag()).toList();
    } catch (_) {
      return const [];
    }
  }

  List<String> availableLanguages() {
    final tags = active?['languages'] ?? defaults['languages'];
    return tags is List ? tags.whereType<String>().toList() : const [];
  }

  String defaultLanguage() {
    final tag = active?['defaultLanguage'] ?? defaults['defaultLanguage'];
    if (tag is String) return tag;
    final available = availableLanguages();
    return available.isEmpty ? '' : available.first;
  }

  String currentLanguage() {
    final wanted = [if (_languageOverride != null) _languageOverride!, ..._deviceLanguages()];
    return matchLanguage(wanted, availableLanguages()) ?? defaultLanguage();
  }

  void setLanguage(String? value) {
    try {
      final next = value != null && value.trim().isNotEmpty ? value.trim() : null;
      if (next == _languageOverride) return;
      _languageOverride = next;
      unawaited(_storage.write(_languageKey, next).catchError((Object _) {}));
      notifyListeners();
    } catch (error) {
      log("couldn't set the language ($error)");
    }
  }

  bool isDark() {
    if (appearance != SUAppearance.auto) return appearance == SUAppearance.dark;
    try {
      return WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
    } catch (_) {
      return false;
    }
  }

  void setAppearance(SUAppearance value) {
    if (value == appearance) return;
    appearance = value;
    notifyListeners();
  }

  // ---------- reading values (SPEC 8) ----------

  /// Looks a key up in the active payload, then in the bundled defaults. A layer only counts when its type matches
  /// and [convert] accepts its value; otherwise the next layer is tried, and finally [fallback].
  T read<T>(String name, String type, T? Function(Map<Object?, Object?> key) convert, T fallback) {
    var problem = '';
    try {
      for (final payload in [active, defaults]) {
        final key = _keysOf(payload)[name];
        if (key is! Map) continue;
        final value = key['type'] == type ? convert(key) : null;
        if (value != null) {
          if (problem.isNotEmpty) _warnOnce(name, '$name $problem in the downloaded values; using the bundled default.');
          return value;
        }
        problem = key['type'] == type ? 'has an invalid value' : 'is a ${key['type']} key, not $type';
      }
    } catch (_) {
      problem = "couldn't be read";
    }
    _warnOnce(name, '$name ${problem.isEmpty ? 'is missing' : problem}; using the $type fallback.');
    return fallback;
  }

  /// A text key; [count] is null for string() and a number for plural().
  String text(String name, int? count, Map<String, Object?>? args) {
    return read(name, 'text', (key) {
      final translations = key['value'];
      if (translations is! Map) return null;
      bool has(String tag) => translations[tag] is String || translations[tag] is Map;
      // Current language → its base language → defaultLanguage → "" (SPEC 7).
      final current = currentLanguage();
      final language = [current, baseLanguage(current), defaultLanguage()].where(has).firstOrNull;
      if (language == null) return '';
      var form = translations[language];
      if (form is Map) {
        // Plural forms: the category of the text's own language, else "other". string() on a plural key shows "other".
        final category = count == null ? 'other' : pluralCategory(language, count);
        form = form[category] is String ? form[category] : form['other'];
      }
      if (form is! String) return '';
      return formatText(form, count == null ? args : {...?args, 'count': '$count'});
    }, '');
  }
}

// ---------- helpers ----------

final _uuidV4 = RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');

/// A random UUID v4 in lower case.
String _newInstallId() {
  Random random;
  try {
    random = Random.secure();
  } catch (_) {
    random = Random(); // the id only splits installs into rollouts
  }
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx (RFC 4122)
  final hex = bytes.map((byte) => byte.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

String _devicePlatform() {
  if (kIsWeb) return 'web';
  return switch (defaultTargetPlatform) {
    TargetPlatform.iOS => 'ios',
    TargetPlatform.android => 'android',
    _ => 'web', // desktop: the server knows ios, android and web; pass platform: to pick another
  };
}

String? _optionText(String? value) => value != null && value.trim().isNotEmpty ? value.trim() : null;

Map<Object?, Object?>? _asPayload(Object? value) => value is Map && value['keys'] is Map ? value : null;

Map<Object?, Object?> _keysOf(Map<Object?, Object?>? payload) {
  final keys = payload?['keys'];
  return keys is Map ? keys : const {};
}

/// The defaults are one payload, or one payload per platform (`{'ios': …, 'android': …}`) when the CLI found values
/// that differ by platform.
Map<Object?, Object?>? _pickDefaults(Map<String, Object?>? defaults, String platform) {
  final payload = _asPayload(defaults);
  if (payload != null) return payload;
  if (defaults == null) return null;
  return _asPayload(defaults[platform]) ?? defaults.values.map(_asPayload).nonNulls.firstOrNull;
}
