// Test helpers: the spec fixtures and a fake SkipUpdate server for package:http.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:skipupdate/skipupdate.dart';

const token = 'su_test_abcdefgh12345678';
const key = 'http://$token@localhost:8793';
const cacheKey = 'skipupdate.cache.$token';

/// A fresh copy of `spec/fixtures/<name>.json`.
Map<String, Object?> fixture(String name) =>
    jsonDecode(File('../spec/fixtures/$name.json').readAsStringSync()) as Map<String, Object?>;

/// A fake server: serves [payload] with an ETag, 304 when If-None-Match matches, and the fixture images.
/// Add to [failures] to break the next config requests: a status code, 'network', 'garbage' or 'hang'.
class FakeServer {
  FakeServer(this.payload);

  Map<String, Object?> payload;
  final List<http.Request> requests = [];
  final List<Object> failures = [];

  String get etag => '"${jsonEncode(payload).hashCode.toRadixString(16)}"';

  List<http.Request> get configRequests => requests.where((r) => r.url.path == '/v1/config').toList();

  late final http.Client client = MockClient(handle);

  /// Answers one request, like the server would.
  Future<http.Response> handle(http.Request request) async {
    requests.add(request);
    if (request.url.path.startsWith('/v1/assets/')) {
      final file = File('../spec/fixtures/assets/${request.url.pathSegments.last}');
      return file.existsSync() ? http.Response.bytes(file.readAsBytesSync(), 200) : http.Response('', 404);
    }
    final failure = failures.isEmpty ? null : failures.removeAt(0);
    if (failure == 'network') throw http.ClientException('Connection refused');
    if (failure == 'garbage') return http.Response('<html>oops</html>', 200);
    if (failure == 'hang') return Future.delayed(const Duration(days: 1), () => http.Response('', 500));
    if (failure is int) return http.Response('{"error":"simulated"}', failure);
    if (request.headers['If-None-Match'] == etag) return http.Response('', 304, headers: {'etag': etag});
    return http.Response.bytes(utf8.encode(jsonEncode(payload)), 200, headers: {'etag': etag, 'content-type': 'application/json'});
  }
}

/// The device's languages and light/dark, as the SDK sees them.
void device({List<String> languages = const ['en-US'], Brightness brightness = Brightness.light}) {
  final dispatcher = TestWidgetsFlutterBinding.instance.platformDispatcher;
  dispatcher.localesTestValue = [for (final tag in languages) _locale(tag)];
  dispatcher.platformBrightnessTestValue = brightness;
}

Locale _locale(String tag) {
  final parts = tag.split('-');
  return parts.length > 1 ? Locale(parts[0], parts[1]) : Locale(parts[0]);
}

/// The app's cache folder for path_provider, as a temporary folder (images are cached in it).
final Directory cacheFolder = Directory.systemTemp.createTempSync('skipupdate-test-');

/// A clean SDK: no language choice, auto appearance, English light device. Plugins answer like on a phone:
/// package_info_plus with version 1.0.0 (3), path_provider with [cacheFolder].
void reset() {
  TestWidgetsFlutterBinding.ensureInitialized();
  PackageInfo.setMockInitialValues(appName: 'Shop', packageName: 'shop', version: '1.0.0', buildNumber: '3', buildSignature: '');
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
    const MethodChannel('plugins.flutter.io/path_provider'),
    (call) async => cacheFolder.path,
  );
  SU.language = null;
  SU.appearance = SUAppearance.auto;
  device();
}

/// Starts the SDK against [server] with a fresh memory storage (or [storage]) and waits for the first download.
Future<SUMemoryStorage> startWith(
  FakeServer server, {
  Map<String, Object?>? defaults,
  SUMemoryStorage? storage,
  String clientKey = key,
  String? version = '1.0.0',
  String? build = '7',
  String? country,
  bool debugLogs = false,
  Duration refreshInterval = const Duration(minutes: 5),
}) async {
  final memory = storage ?? SUMemoryStorage();
  await SU.start(
    clientKey,
    defaults: defaults ?? fixture('defaults'),
    version: version,
    build: build,
    country: country,
    debugLogs: debugLogs,
    refreshInterval: refreshInterval,
    storage: memory,
    httpClient: server.client,
  );
  await SU.refresh();
  return memory;
}
