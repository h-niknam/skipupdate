import 'package:shared_preferences/shared_preferences.dart';

/// Where the SDK keeps its few values between launches: the install id, the language choice and the last
/// download (one per client token, so Test and Live never mix). The default is [SUSharedPreferencesStorage].
abstract interface class SUStorage {
  /// The saved text, or null.
  Future<String?> read(String key);

  /// Saves [value]; null removes the key.
  Future<void> write(String key, String? value);
}

/// The default storage: `shared_preferences` (UserDefaults on iOS, SharedPreferences on Android,
/// localStorage on the web).
class SUSharedPreferencesStorage implements SUStorage {
  Future<SharedPreferences>? _preferences;

  Future<SharedPreferences> get _instance => _preferences ??= SharedPreferences.getInstance();

  @override
  Future<String?> read(String key) async => (await _instance).getString(key);

  @override
  Future<void> write(String key, String? value) async {
    final preferences = await _instance;
    if (value == null) {
      await preferences.remove(key);
    } else {
      await preferences.setString(key, value);
    }
  }
}

/// Keeps everything in memory, for tests. Nothing survives a restart of the app.
class SUMemoryStorage implements SUStorage {
  SUMemoryStorage([Map<String, String>? values]) : values = {...?values};

  final Map<String, String> values;

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String? value) async {
    if (value == null) {
      values.remove(key);
    } else {
      values[key] = value;
    }
  }
}
