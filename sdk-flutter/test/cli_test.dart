// `dart run skipupdate` (bin/skipupdate.dart, lib/src/cli): the Dart copy of the CLI's cli/build.mjs. The file it
// writes must be byte for byte spec/generated/build/su.dart, and it must work like cli/test/build.test.mjs says.
//
// No TestWidgetsFlutterBinding in this file: it would replace dart:io's HttpClient with one that always answers 400.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/src/cli/build.dart';
import 'package:skipupdate/src/cli/code.dart';
import 'package:skipupdate/src/cli/command.dart';
import 'package:skipupdate/src/cli/sha256.dart';

String fixtureText(String name) => File('../spec/fixtures/build/$name.json').readAsStringSync();

/// A fresh copy of `spec/fixtures/build/<name>.json`.
Map<String, Object?> fixture(String name) => jsonDecode(fixtureText(name)) as Map<String, Object?>;

const keys = (test: 'https://su_test_abcdefgh12345678@api.example.com', live: 'https://su_live_abcdefgh12345678@api.example.com');

final golden = File('../spec/generated/build/su.dart').readAsStringSync();

/// What the golden file is made from (cli/test/build.test.mjs).
Build goldenBuild() => combineBuild(
      platforms: ['ios', 'android'],
      testPayloads: [fixture('test'), fixture('test-android')],
      livePayloads: [fixture('live'), fixture('live')],
      newKeys: fixture('su-new-keys'),
    );

/// The image in the build fixtures (HOME_BANNER), light and dark.
const light = '3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png';
const dark = '6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png';

List<int> image(String id) => File('../spec/fixtures/assets/$id').readAsBytesSync();

Matcher problem(Object message) => isA<BuildProblem>().having((problem) => problem.message, 'message', message);

String temporaryFolder() {
  final folder = Directory.systemTemp.createTempSync('skipupdate-cli-');
  addTearDown(() => folder.deleteSync(recursive: true));
  return folder.path;
}

/// A local SkipUpdate server for GET /v1/config: [payload] for each token and platform with an ETag, 304 when
/// unchanged, 404 when [payload] gives null (su_live_none at first), 401 for su_live_nope. GET `/v1/assets/<id>`:
/// [asset], the spec's images at first. [down] drops every connection.
class Server {
  Server._(this._http);

  final HttpServer _http;

  /// Each request: `<token> <platform> <If-None-Match, or ->`.
  final seen = <String>[];

  /// Each request's query and X-SU-SDK header.
  final queries = <Map<String, String>>[];
  final sdks = <String?>[];

  String? Function(String token, String platform) payload = (token, platform) => token == 'su_live_none' ? null : fixtureText('test');
  List<int>? Function(String id) asset = (id) {
    final file = File('../spec/fixtures/assets/$id');
    return file.existsSync() ? file.readAsBytesSync() : null;
  };

  /// The ids of the images asked for.
  final assets = <String>[];
  bool down = false;

  static Future<Server> start() async {
    final server = Server._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));
    server._http.listen(server._handle);
    addTearDown(() => server._http.close(force: true));
    return server;
  }

  String key(String token) => 'http://$token@127.0.0.1:${_http.port}';

  static String etagOf(String body) => '"${sha256Hex(utf8.encode(body)).substring(0, 16)}"';

  Future<void> _handle(HttpRequest request) async {
    if (down) return (await request.response.detachSocket(writeHeaders: false)).destroy();
    if (request.uri.path.startsWith('/v1/assets/')) {
      final id = request.uri.pathSegments.last;
      assets.add(id);
      final bytes = asset(id);
      request.response.statusCode = bytes == null ? 404 : 200;
      if (bytes != null) request.response.add(bytes);
      return request.response.close();
    }
    final token = (request.headers.value('authorization') ?? '').replaceFirst('Bearer ', '');
    final platform = request.uri.queryParameters['platform'] ?? '';
    final ifNoneMatch = request.headers.value('if-none-match');
    seen.add('$token $platform ${ifNoneMatch ?? '-'}');
    queries.add(request.uri.queryParameters);
    sdks.add(request.headers.value('x-su-sdk'));
    final response = request.response;
    final body = token == 'su_live_nope' ? null : payload(token, platform);
    if (token == 'su_live_nope') {
      response.statusCode = 401;
    } else if (body == null) {
      response.statusCode = 404;
    } else {
      response.headers.set('etag', etagOf(body));
      if (ifNoneMatch == etagOf(body)) {
        response.statusCode = 304;
      } else {
        response.headers.contentType = ContentType.json;
        response.write(body);
      }
    }
    await response.close();
  }
}

void main() {
  test('the build file is byte for byte the CLI\'s: spec/generated/build/su.dart', () {
    expect(dartFile(goldenBuild(), keys: keys), golden);
  });

  test('combining: code from Test plus new keys; release values from Live, Test for keys not on Live, new keys', () {
    final build = combineBuild(platforms: ['ios'], testPayloads: [fixture('test')], livePayloads: [fixture('live')], newKeys: fixture('su-new-keys'));
    Map<String, Object?> key(Map<String, Object?> payload, String name) => (payload['keys'] as Map)[name] as Map<String, Object?>;
    expect(key(build.code, 'CHECKOUT_THANKS'), isNotNull, reason: 'new key in the code');
    expect(key(build.code, 'HOME_TITLE')['value'], containsPair('en', 'Welcome'), reason: "Test's key wins over the new-keys file");
    expect(key(build.test, 'HOME_TITLE')['value'], containsPair('en', 'Welcome'));
    expect(key(build.live, 'HOME_TITLE')['value'], containsPair('en', 'Welcome back'));
    expect(build.live['release'], 4);
    expect(key(build.live, 'NEW_CHECKOUT'), isNotNull, reason: "not on Live: Test's value");
    expect(key(build.test, 'HOME_TITLE').containsKey('description'), isFalse, reason: 'no CLI-only metadata in built-in values');
    expect(build.warnings, isEmpty);
    expect(build.releaseWarnings, [
      "NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.",
      "CHECKOUT_THANKS isn't published yet (from su-new-keys.json), so release builds have its current value built in. Publish it to Test and Live before you ship.",
    ]);
  });

  test('combining: nothing on Live, nothing on Test, no live key', () {
    final noLive = combineBuild(platforms: ['web'], testPayloads: [fixture('test')], livePayloads: [null]);
    expect(noLive.live['environment'], 'test');
    expect(noLive.releaseWarnings.single, startsWith('Nothing is published to Live yet'));
    final noKey = combineBuild(platforms: ['web'], testPayloads: [fixture('test')], livePayloads: null);
    expect(noKey.releaseWarnings, isEmpty);
    final empty = combineBuild(platforms: ['web'], testPayloads: [null], livePayloads: [null]);
    expect(empty.code, {'schema': 1, 'keys': <String, Object?>{}});
    expect(empty.warnings.single, startsWith('Nothing is published to Test yet'));
    final onlyNew = withNewKeys(null, fixture('su-new-keys'))!;
    expect((onlyNew['keys'] as Map).keys, ['CHECKOUT_THANKS', 'HOME_TITLE']);
    expect(onlyNew['defaultLanguage'], 'en');
  });

  test('combining: values that only differ like 1 and 1.0 are one set, as in JavaScript; real differences split', () {
    final android = fixture('test');
    (((android['keys'] as Map)['PRICE_FACTOR']) as Map)['value'] = 1; // 1.0 in test.json
    final same = combineBuild(platforms: ['ios', 'android'], testPayloads: [fixture('test'), android], livePayloads: null);
    expect(same.test['keys'], isNotNull, reason: 'one set of values');
    final split = combineBuild(platforms: ['ios', 'android'], testPayloads: [fixture('test'), fixture('test-android')], livePayloads: null);
    expect(split.test.keys, ['ios', 'android']);
  });

  test('keys: checked, swapped ones explained, a missing live key is a warning unless release builds need it', () {
    final key = readKey(' https://su_live_abc@API.Example.com:8443/ ')!;
    expect([key.token, key.base, key.live, key.environment], ['su_live_abc', 'https://api.example.com:8443', true, 'Live']);
    expect(readKey('ftp://su_test_a@x'), isNull);
    expect(readKey('https://nope@x'), isNull);
    const where = 'Put them in skipupdate.json.';
    expect(() => checkKeys(testKey: keys.live, liveKey: keys.test, where: where), throwsA(problem(contains('testKey is your Live key'))));
    expect(() => checkKeys(testKey: '', liveKey: null, where: where), throwsA(problem('Add your testKey. Put them in skipupdate.json.')));
    expect(() => checkKeys(testKey: keys.test, liveKey: null, where: where, needLive: true), throwsA(problem(contains('Release builds need your liveKey'))));
    final warnings = <String>[];
    expect(checkKeys(testKey: ' ${keys.test} ', liveKey: null, where: where, warnings: warnings).test.text, keys.test);
    expect(warnings.single, contains('no liveKey yet'));
  });

  test('downloads: ETag and 304, a saved copy when the server is down, 404 is nothing published, 401 explained', () async {
    final server = await Server.start();
    BuildKey key(String token) => readKey(server.key(token))!;
    final cacheDir = temporaryFolder();
    Future<Build> load({BuildKey? live, String? cache, bool offline = false}) =>
        loadBuild(test: key('su_test_abc'), live: live, platforms: ['web'], cacheDir: cache ?? cacheDir, offline: offline);

    final first = await load(live: key('su_live_none'));
    expect(first.code['app'], 'Shop');
    expect(first.releaseWarnings.first, startsWith('Nothing is published to Live yet'));
    await load(live: key('su_live_none'));
    final etag = Server.etagOf(fixtureText('test'));
    expect(server.seen.take(4).toList()..sort(), ['su_live_none web -', 'su_live_none web -', 'su_test_abc web $etag', 'su_test_abc web -']);
    expect(server.queries.first, {'platform': 'web', 'version': '0.0.0', 'build': '0', 'meta': '1'});
    expect(server.sdks.first, 'build/$sdkVersion');

    server.down = true;
    final offline = await load();
    expect(offline.code['app'], 'Shop');
    expect(offline.warnings.first, matches(RegExp(r"^Couldn't reach http://127\.0\.0\.1:\d+ \(.+\), so this uses your Test keys from the last download\.$")));
    await expectLater(load(cache: temporaryFolder()), throwsA(problem(contains('no saved copy of your Test keys yet'))));
    server.down = false;
    await expectLater(load(live: key('su_live_nope')), throwsA(problem(contains("doesn't know your liveKey"))));
    final saved = await load(offline: true);
    expect(saved.code['app'], 'Shop');
    expect(saved.warnings.first, startsWith('This runs offline'));
    // The saved copy: the ETag line, then the payload, in a file named like the CLI names it.
    final file = File('$cacheDir/${sha256Hex(utf8.encode('${key('su_test_abc').base} su_test_abc web')).substring(0, 20)}.json');
    expect(file.readAsStringSync(), '$etag\n${fixtureText('test')}');
  });

  test("downloads: a server that doesn't answer in time, or nothing at that address", () async {
    final silent = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    silent.listen((_) {}); // never answers
    addTearDown(() => silent.close(force: true));
    final key = readKey('http://su_test_abc@127.0.0.1:${silent.port}')!;
    await expectLater(
      loadPayload(key, platform: 'ios', cacheDir: temporaryFolder(), timeout: const Duration(milliseconds: 200)),
      throwsA(problem(matches(RegExp(r"^Couldn't reach http://127\.0\.0\.1:\d+ \(timed out\), and there's no saved copy of your Test keys yet\. ")))),
    );
    final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    final port = socket.port;
    await socket.close();
    await expectLater(
      loadPayload(readKey('http://su_test_abc@127.0.0.1:$port')!, platform: 'ios', cacheDir: temporaryFolder()),
      throwsA(problem(contains('(nothing answers there)'))),
    );
  });

  test('numbers and texts are written like JavaScript writes them', () {
    final numbers = jsonDecode('[1.0, -0.0, -0, 0, 1e21, 1e20, 1e-7, 0.000001, 2.50, 9007199254740993, 12345678901234567890, 5e0]') as List;
    expect(numbers.map((n) => jsNumber(n as num)), ['1', '0', '0', '0', '1e+21', '100000000000000000000', '1e-7', '0.000001', '2.5', '9007199254740992', '12345678901234567000', '5']);
    expect(jsNumber(double.infinity), 'null');
    expect(dartString("it's \$5 \\ \n\r\t\u0000\u001b\u007f  😀"), r"'it\'s \$5 \\ \n\r\t\u{0}\u{1b}\u{7f}\u{2028} 😀'");
    expect(oneLine('  a\n\tb c\u0085 '), 'a b c\u0085', reason: "JavaScript's \\s and trim() keep U+0085");
    final value = jsonDecode(r'{"a": "q\"\\\b\f\n\r\t\u0001\ud800x", "b": [], "c": {}, "d": [1, {"e": null, "f": true}], "g": 1.50}');
    expect(stringify(value, pretty: true),
        '{\n  "a": "q\\"\\\\\\b\\f\\n\\r\\t\\u0001\\ud800x",\n  "b": [],\n  "c": {},\n  "d": [\n    1,\n    {\n      "e": null,\n      "f": true\n    }\n  ],\n  "g": 1.5\n}');
    expect(stringify(jsonDecode('{"a": [1.0, "x"], "b": {"c": false}}')), '{"a":[1,"x"],"b":{"c":false}}');
  });

  test('images: the ids of every image key, light and dark, in one payload or one per platform', () {
    expect(imageIds([fixture('test'), fixture('live')]), [light, dark]);
    expect(
      imageIds([
        {
          'keys': {
            'A': {'type': 'image', 'value': {'light': 'b.png', 'dark': 'a.png'}},
            'B': {'type': 'image', 'value': {'light': 'b.png'}},
            'C': {'type': 'color', 'value': {'light': '#FFFFFF'}},
          },
        },
        {
          'ios': {
            'keys': {
              'D': {'type': 'image', 'value': {'light': '', 'dark': 'c.png'}},
            },
          },
          'android': {'schema': 1},
        },
      ]),
      ['a.png', 'b.png', 'c.png'],
    );
  });

  test("images: downloaded once, then the saved copy; null when there's none", () async {
    final server = await Server.start();
    final base = readKey(server.key('su_test_abc'))!.base;
    final cacheDir = temporaryFolder();
    expect(await loadAsset(base, light, cacheDir: cacheDir), image(light));
    expect(await loadAsset(base, light, cacheDir: cacheDir, offline: true), image(light));
    expect(File('$cacheDir/assets/$light').readAsBytesSync(), image(light));
    expect(await loadAsset(base, 'nope.png', cacheDir: cacheDir), isNull, reason: '404');
    expect(await loadAsset(base, dark, cacheDir: cacheDir, offline: true), isNull);
    expect(await loadAsset(base, '../nope.png', cacheDir: cacheDir), isNull, reason: 'not an asset id');
    expect(server.assets, [light, 'nope.png']);
  });

  test('images: whether pubspec.yaml lists the folder under flutter: assets:', () {
    bool lists(String pubspec) => listsAssets(pubspec, 'assets/su-assets');
    expect(lists('flutter:\n  assets:\n    - assets/su-assets/\n'), isTrue);
    expect(lists('flutter:\n  uses-material-design: true\n  assets:\n  - "assets/su-assets/" # images\n  fonts: []\n'), isTrue);
    expect(lists('flutter:\r\n  assets:\r\n    - ./assets/su-assets/\r\n'), isTrue);
    expect(lists("flutter:\n  assets:\n    - path: 'assets/su-assets/'\n      flavors:\n        - free\n"), isTrue);
    expect(lists('flutter:\n  assets: [assets/fonts/, assets/su-assets/]\n'), isTrue);
    expect(lists('flutter:\n  assets:\n    - assets/su-assets/\nflutter_launcher_icons:\n  image_path: x.png\n'), isTrue);
    expect(lists('flutter:\n  assets:\n    - assets/\n    - assets/su-assets\n'), isFalse, reason: 'a folder ends with /; assets/ has no subfolders');
    expect(lists('flutter:\n  assets:\n    # - assets/su-assets/\n'), isFalse);
    expect(lists('flutter:\n  deferred-components:\n    - name: extra\n      assets:\n        - assets/su-assets/\n'), isFalse);
    expect(lists('flutter:\n  fonts:\n    - family: X\n      fonts:\n        - asset: assets/su-assets/\n'), isFalse);
    expect(lists('dependencies:\n  flutter:\n    sdk: flutter\nassets:\n  - assets/su-assets/\n'), isFalse);
  });

  test('SHA-256, for the names of the saved copies (the same as the CLI\'s)', () {
    expect(sha256Hex(utf8.encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex([]), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(utf8.encode('x' * 1000)), '44f8354494a5ba03ba1792a8d3e9c534c47a9181980fde7a3f44b06ef2ae7c7f');
    expect(sha256Hex(utf8.encode('https://api.example.com su_test_abcdefgh12345678 ios')).substring(0, 20), 'f321356461679130bfb7');
  });

  group('dart run skipupdate', () {
    late Server server;
    late String app;
    late String testKey;
    late String liveKey;
    final out = StringBuffer();
    final err = StringBuffer();

    setUp(() async {
      server = await Server.start();
      server.payload = (token, platform) => fixtureText(token.startsWith('su_live_') ? 'live' : platform == 'android' ? 'test-android' : 'test');
      testKey = server.key('su_test_abcdefgh12345678');
      liveKey = server.key('su_live_abcdefgh12345678');
      app = temporaryFolder();
      File('$app/pubspec.yaml').writeAsStringSync('name: shop\nversion: "2.1.0+7" # sent to the server\n\nenvironment:\n  sdk: ^3.6.0\n');
      out.clear();
      err.clear();
    });

    Future<int> run(List<String> args, {String? dir}) => runSkipUpdate(args, dir: dir ?? app, out: out, err: err);
    String read(String path) => File('$app/$path').readAsStringSync();

    test('the first run saves the keys in skipupdate.json, keeping what was there, and writes lib/su.dart', () async {
      // What the SkipUpdate MCP server writes there.
      File('$app/skipupdate.json').writeAsStringSync('{"\$comment": "Used by `skipupdate mcp`.", "app": "app_1", "platform": "flutter", "dart": "lib/su.dart"}');
      File('$app/su-new-keys.json').writeAsStringSync(fixtureText('su-new-keys'));
      expect(await run(['--test-key', testKey, '--live-key=$liveKey']), 0, reason: '$err');
      expect(read('skipupdate.json'), '{\n  "\$comment": "Used by `skipupdate mcp`.",\n  "app": "app_1",\n  "platform": "flutter",\n  "dart": "lib/su.dart",\n'
          '  "testKey": "$testKey",\n  "liveKey": "$liveKey"\n}\n');
      expect(read('lib/su.dart'), golden.replaceAll(keys.test, testKey).replaceAll(keys.live, liveKey));
      expect('$out', 'SkipUpdate: saved your keys in skipupdate.json. Next time, just run: dart run skipupdate\n'
          "SkipUpdate: NEW_CHECKOUT, PROMO_TEXT aren't on Live yet, so release builds have the Test value built in. Publish to Live before you ship.\n"
          "SkipUpdate: CHECKOUT_THANKS isn't published yet (from su-new-keys.json), so release builds have its current value built in. Publish it to Test and Live before you ship.\n"
          "SkipUpdate: Images aren't built in: add assets/su-assets/ under flutter: assets: in pubspec.yaml, and they show offline too.\n"
          'SkipUpdate: wrote lib/su.dart (19 keys from Shop, Test release 1)\n');
      expect([server.assets, Directory('$app/assets').existsSync()], [isEmpty, false], reason: 'no folder for images');
      expect(server.seen.toList()..sort(), [
        'su_live_abcdefgh12345678 android -',
        'su_live_abcdefgh12345678 ios -',
        'su_test_abcdefgh12345678 android -',
        'su_test_abcdefgh12345678 ios -',
      ]);
      expect(server.queries.map((query) => '${query['version']} ${query['build']} ${query['meta']}').toSet(), {'2.1.0 7 1'});
      expect(server.sdks.toSet(), {'dart/$sdkVersion'});

      // Later: just `dart run skipupdate`. Nothing changed on the server (304), so nothing is written.
      final config = read('skipupdate.json');
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect('$out', endsWith('SkipUpdate: lib/su.dart is up to date (19 keys from Shop, Test release 1)\n'));
      expect(server.seen.skip(4).where((request) => request.endsWith(' -')), isEmpty, reason: 'every request had an ETag');
      expect(read('skipupdate.json'), config);

      // Offline (or the server down): the saved copies.
      out.clear();
      expect(await run(['--offline']), 0, reason: '$err');
      expect('$out', contains('SkipUpdate: This runs offline, so this uses your Test keys from the last download.\n'));
      expect('$out', contains('SkipUpdate: This runs offline, so this uses your Live keys from the last download.\n'));
      expect(server.seen, hasLength(8));
      server.down = true;
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect('$out', contains(RegExp(r"SkipUpdate: Couldn't reach http://127\.0\.0\.1:\d+ \(.+\), so this uses your Live keys")));
      expect('$out', endsWith('SkipUpdate: lib/su.dart is up to date (19 keys from Shop, Test release 1)\n'));
    });

    test('without a live key: a warning, and release builds have Test\'s values; skipupdate.json says where and which version', () async {
      File('$app/skipupdate.json').writeAsStringSync(jsonEncode({'testKey': testKey, 'dart': 'lib/config/su.dart', 'version': '9.9', 'build': 12}));
      expect(await run([]), 0, reason: '$err');
      final file = read('lib/config/su.dart');
      expect(file, contains("SU.start(kDebugMode ? '$testKey' : '', defaults: suDefaults);"));
      expect('$out', startsWith("SkipUpdate: There's no liveKey yet, so release builds can't get new values"));
      expect('$out', endsWith('SkipUpdate: wrote lib/config/su.dart (18 keys from Shop, Test release 1)\n'));
      expect(server.queries.map((query) => '${query['version']} ${query['build']}').toSet(), {'9.9 12'});
    });

    test('nothing published on Test yet: a file without keys, and a warning', () async {
      server.payload = (token, platform) => null;
      expect(await run(['--test-key', testKey]), 0, reason: '$err');
      expect(read('lib/su.dart'), contains('abstract final class SUString {}'));
      expect('$out', contains('SkipUpdate: Nothing is published to Test yet'));
      expect('$out', endsWith('SkipUpdate: wrote lib/su.dart (0 keys)\n'));
    });

    test('problems: the message, exit code 1, and nothing saved', () async {
      Future<String> fails(List<String> args, {String? dir}) async {
        err.clear();
        expect(await run(args, dir: dir), 1, reason: '$out');
        return '$err';
      }

      const where = 'Run: dart run skipupdate --test-key "https://su_test_…" --live-key "https://su_live_…" '
          '(from the SkipUpdate panel: Settings → Keys for your apps).';
      expect(await fails([], dir: temporaryFolder()),
          "SkipUpdate: There's no pubspec.yaml here. Run this in your Flutter app's folder, the one with pubspec.yaml.\n");
      expect(await fails([]), 'SkipUpdate: Add your testKey. $where\n');
      expect(await fails(['--test-key', liveKey, '--live-key', testKey]),
          "SkipUpdate: testKey is your Live key. Put the Test key there (they're the other way round). $where\n");
      expect(await fails(['--test-key', 'https://su_test_abc']), contains("testKey isn't a SkipUpdate key"));
      expect(await fails(['--test-key']), 'SkipUpdate: --test-key needs a key after it, like --test-key "https://su_test_…".\n');
      expect(await fails(['--nope']), "SkipUpdate: There's no option --nope. Run: dart run skipupdate --help\n");
      expect(await fails(['--test-key', server.key('su_test_nope'), '--live-key', server.key('su_live_nope')]),
          "SkipUpdate: The server doesn't know your liveKey. Copy it again from the SkipUpdate panel: Settings → Keys for your apps.\n");
      expect(File('$app/skipupdate.json').existsSync(), isFalse, reason: 'keys are saved when the run works');
      File('$app/skipupdate.json').writeAsStringSync('{"testKey": ');
      expect(await fails([]), startsWith("SkipUpdate: skipupdate.json isn't valid JSON. Fix it, or delete it and run:"));
      expect(File('$app/lib/su.dart').existsSync(), isFalse);
    });

    test("a lib/su.dart of yours isn't written over; with no saved copy, the file made earlier stays", () async {
      File('$app/lib/su.dart')
        ..createSync(recursive: true)
        ..writeAsStringSync('// My own su.dart\n');
      expect(await run(['--test-key', testKey]), 1);
      expect('$err', 'SkipUpdate: lib/su.dart is your own file, so SkipUpdate doesn\'t write over it. Delete it, or pick another file: '
          '"dart": "lib/skipupdate.dart" in skipupdate.json.\n');
      expect([server.seen, File('$app/skipupdate.json').existsSync()], [isEmpty, false]);

      // One SkipUpdate made (this one by the old CLI) is written over.
      File('$app/lib/su.dart').writeAsStringSync('// Generated by SkipUpdate. Do not edit: run the SkipUpdate CLI again to update.\n');
      expect(await run(['--test-key', testKey, '--live-key', liveKey]), 0, reason: '$err');
      final made = read('lib/su.dart');
      expect(made, startsWith("// Generated by SkipUpdate. Don't edit it: run `dart run skipupdate` to update it.\n"));

      // No saved copies (like after flutter clean) and offline, or the server down: it stays.
      Directory('$app/.dart_tool').deleteSync(recursive: true);
      out.clear();
      expect(await run(['--offline']), 0, reason: '$err');
      expect('$out', 'SkipUpdate: This runs offline, so lib/su.dart stays as it is.\n');
      server.down = true;
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect('$out', matches(RegExp(r"^SkipUpdate: Couldn't reach http://127\.0\.0\.1:\d+ \(.+\), so lib/su\.dart stays as it is\.\n$")));
      expect(read('lib/su.dart'), made);

      // Without the file, that's a problem.
      File('$app/lib/su.dart').deleteSync();
      err.clear();
      expect(await run([]), 1);
      expect('$err', contains("and there's no saved copy of your"));
    });

    test('images: built into assets/su-assets when pubspec.yaml lists it, downloaded once; other files there stay', () async {
      File('$app/pubspec.yaml').writeAsStringSync('name: shop\nversion: 2.1.0+7\n\nflutter:\n  uses-material-design: true\n'
          '  assets:\n    - assets/su-assets/ # SkipUpdate builds its images in here\n    - assets/fonts/\n');
      File('$app/su-new-keys.json').writeAsStringSync(fixtureText('su-new-keys'));
      final mine = File('$app/assets/su-assets/mine.png')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1, 2, 3]);
      String folder(String id) => '$app/assets/su-assets/$id';

      expect(await run(['--test-key', testKey, '--live-key', liveKey]), 0, reason: '$err');
      expect([File(folder(light)).readAsBytesSync(), File(folder(dark)).readAsBytesSync()], [image(light), image(dark)]);
      expect(server.assets, [light, dark], reason: "once each, from Test's server");
      expect(File('$app/.dart_tool/skipupdate/assets/$dark').readAsBytesSync(), image(dark), reason: 'the saved copy');
      expect(mine.readAsBytesSync(), [1, 2, 3]);
      expect(read('lib/su.dart'), golden.replaceAll(keys.test, testKey).replaceAll(keys.live, liveKey), reason: 'images change nothing in it');
      expect('$out', isNot(contains("Images aren't built in")));
      expect('$out', endsWith('SkipUpdate: wrote 2 images to assets/su-assets\nSkipUpdate: wrote lib/su.dart (19 keys from Shop, Test release 1)\n'));

      // Again: the saved copies, and nothing to write.
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect([server.assets.length, '$out'.contains(' images to ')], [2, false]);

      // A changed file is put right, even offline.
      File(folder(dark)).writeAsBytesSync([0]);
      out.clear();
      expect(await run(['--offline']), 0, reason: '$err');
      expect(File(folder(dark)).readAsBytesSync(), image(dark));
      expect('$out', contains('SkipUpdate: wrote 1 image to assets/su-assets\n'));

      // An image that can't be had is a warning, and the run goes on.
      File('$app/.dart_tool/skipupdate/assets/$dark').deleteSync();
      File(folder(dark)).deleteSync();
      server.asset = (id) => null;
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect(server.assets.skip(2), [dark, dark], reason: "Test's server, then Live's");
      expect('$out', contains("SkipUpdate: Couldn't download the image $dark, so it isn't built in. It shows once the app downloads it.\n"));
      expect(File(folder(light)).existsSync(), isTrue);
    });

    test('images: skipupdate.json\'s "assets" says where they go; pubspec.yaml has to list that folder too', () async {
      File('$app/skipupdate.json').writeAsStringSync(jsonEncode({'testKey': testKey, 'liveKey': liveKey, 'assets': './assets/images/'}));
      expect(await run([]), 0, reason: '$err');
      expect(File('$app/assets/images/$light').readAsBytesSync(), image(light));
      expect('$out', contains("SkipUpdate: Images aren't built in: add assets/images/ under flutter: assets: in pubspec.yaml, and they show offline too.\n"));
      expect('$out', contains('SkipUpdate: wrote 2 images to assets/images\n'));

      File('$app/pubspec.yaml').writeAsStringSync('name: shop\nflutter:\n  assets: [assets/images/, assets/fonts/]\n');
      out.clear();
      expect(await run([]), 0, reason: '$err');
      expect('$out', isNot(contains("Images aren't built in")));
      expect(File('$app/pubspec.yaml').readAsStringSync(), 'name: shop\nflutter:\n  assets: [assets/images/, assets/fonts/]\n', reason: 'never edited');
    });

    test('--help', () async {
      expect(await run(['--help']), 0);
      expect('$out', contains('dart run skipupdate --test-key "https://su_test_…" --live-key "https://su_live_…"'));
    });
  });

  test('dart run skipupdate needs no Flutter: nothing it imports uses package:flutter or dart:ui', () {
    final seen = <String>{};
    final found = <String>[];
    void visit(File file) {
      if (!seen.add(file.absolute.path)) return;
      final imports = RegExp(r'''^\s*(?:import|export|part)\s+['"]([^'"]+)['"]''', multiLine: true);
      for (final match in imports.allMatches(file.readAsStringSync())) {
        final uri = match[1]!;
        if (uri.startsWith('package:skipupdate/')) {
          visit(File('lib/${uri.substring('package:skipupdate/'.length)}'));
        } else if (uri.startsWith('dart:')) {
          if (uri.startsWith('dart:ui')) found.add('${file.path}: $uri');
        } else if (uri.contains(':')) {
          found.add('${file.path}: $uri'); // another package: it could use Flutter
        } else {
          visit(File.fromUri(file.absolute.uri.resolve(uri)));
        }
      }
    }

    visit(File('bin/skipupdate.dart'));
    expect(seen.length, greaterThan(3));
    expect(found, isEmpty);
  });

  test('the version sent as X-SU-SDK is the package\'s, like the SDK\'s (scripts/version.mjs sets all three)', () {
    final pubspec = RegExp(r'^version: (\S+)$', multiLine: true).firstMatch(File('pubspec.yaml').readAsStringSync())![1];
    final sdk = RegExp(r"_sdkVersion = '([^']+)'").firstMatch(File('lib/src/su.dart').readAsStringSync())![1];
    expect([sdkVersion, sdk], [pubspec, pubspec]);
  });
}
