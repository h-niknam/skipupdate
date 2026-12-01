import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:skipupdate/skipupdate.dart';
import 'package:skipupdate/src/text.dart';

import 'support.dart';

class FailingStorage implements SUStorage {
  @override
  Future<String?> read(String key) => Future.error(StateError('blocked'));

  @override
  Future<void> write(String key, String? value) => Future.error(StateError('blocked'));
}

Map<String, Object?> payloadWith(Map<String, Object?> keys, {int release = 3, Map<String, Object?>? base}) {
  final payload = base ?? fixture('payload-v1');
  return {...payload, 'release': release, 'keys': {...payload['keys'] as Map<String, Object?>, ...keys}};
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(reset);

  test('client key: token, base URL and environment; bad keys give null', () {
    final test = SUClientKey.parse('http://su_test_abc123@localhost:8788')!;
    expect([test.token, test.base, test.environment], ['su_test_abc123', 'http://localhost:8788', 'test']);
    final live = SUClientKey.parse(' https://su_live_k2j4h5@api.example.com ')!;
    expect([live.base, live.environment], ['https://api.example.com', 'live']);
    for (final bad in ['', 'https://example.com', 'https://su_prod_abc@x.com', 'ftp://su_test_abc@x.com', 'su_test_abc', 'http://su_test_ABC@x.com']) {
      expect(SUClientKey.parse(bad), isNull, reason: bad);
    }
  });

  test('a bad key never requests and serves the bundled defaults', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server, clientKey: 'not a key');
    expect(server.requests, isEmpty);
    expect(SU.string('HOME_TITLE'), 'Welcome (bundled)');
    expect(SU.release, 0);
    expect(SU.environment, 'test'); // from the defaults
    expect(SU.installId, isNotEmpty);
  });

  test('start() requests /v1/config with token, SDK header, platform, version, build and install id', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    final request = server.configRequests.single;
    expect(request.url.toString(), startsWith('http://localhost:8793/v1/config?'));
    expect(request.headers['Authorization'], 'Bearer $token');
    expect(request.headers['X-SU-SDK'], 'flutter/0.1.1');
    expect(request.headers.containsKey('If-None-Match'), isFalse);
    expect(request.url.queryParameters, {'platform': 'android', 'version': '1.0.0', 'build': '7', 'id': SU.installId});
    expect([SU.release, SU.environment, SU.string('HOME_TITLE')], [1, 'test', 'Welcome']);
  });

  test('start() completes with the saved values loaded, before the network answers', () async {
    final storage = SUMemoryStorage({cacheKey: jsonEncode({'etag': '"x"', 'payload': fixture('payload-v2')})});
    final server = FakeServer(fixture('payload-v1'));
    final gate = Completer<void>();
    final slow = MockClient((request) async {
      await gate.future;
      return server.handle(request);
    });
    await SU.start(key, defaults: fixture('defaults'), storage: storage, httpClient: slow, version: '1', build: '1');
    expect(SU.string('HOME_TITLE'), 'Welcome back'); // the saved release 2, while the request still waits
    expect(SU.release, 2);
    gate.complete();
    await SU.refresh();
    expect(SU.release, 1);
  });

  test('version and build: read from the app when not given; options win', () async {
    PackageInfo.setMockInitialValues(appName: 'Shop', packageName: 'shop', version: '2.4.1', buildNumber: '42', buildSignature: '');
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server, version: null, build: null);
    expect(server.configRequests.last.url.queryParameters['version'], '2.4.1');
    expect(server.configRequests.last.url.queryParameters['build'], '42');
    await startWith(server, version: '9.9', build: null);
    expect(server.configRequests.last.url.queryParameters['version'], '9.9');
    expect(server.configRequests.last.url.queryParameters['build'], '42');
  });

  test('install id: a lower-case UUID v4, made on the first start, saved as skipupdate.id and reused', () async {
    final server = FakeServer(fixture('payload-v1'));
    final storage = await startWith(server);
    final id = SU.installId;
    expect(id, matches(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
    expect(storage.values['skipupdate.id'], id);
    await startWith(server, storage: storage);
    expect(SU.installId, id);
    expect(server.configRequests.map((r) => r.url.queryParameters['id']).toSet(), {id});
  });

  test('install id: when storage fails, one id is kept in memory for this run', () async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, defaults: fixture('defaults'), storage: FailingStorage(), httpClient: server.client, version: '1', build: '1');
    await SU.refresh();
    final id = SU.installId;
    expect(id, hasLength(36));
    await SU.start(key, defaults: fixture('defaults'), storage: FailingStorage(), httpClient: server.client, version: '1', build: '1');
    expect(SU.installId, id);
    expect(SU.string('HOME_TITLE'), 'Welcome (bundled)'); // nothing saved: the defaults, until the download
    await SU.refresh();
    expect(SU.string('HOME_TITLE'), 'Welcome');
  });

  test('country: two letters in any case are sent upper case; anything else is not sent', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server, country: 'de');
    expect(server.configRequests.last.url.queryParameters['country'], 'DE');
    await startWith(server, country: 'Germany');
    expect(server.configRequests.last.url.queryParameters.containsKey('country'), isFalse);
    await startWith(server);
    expect(server.configRequests.last.url.queryParameters.containsKey('country'), isFalse);
  });

  test('platform: the device (android in tests, ios on iOS); the option picks another; unknown ones are ignored', () async {
    final server = FakeServer(fixture('payload-v1'));
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      await startWith(server);
      expect(server.configRequests.last.url.queryParameters['platform'], 'ios');
      debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
      await startWith(server);
      expect(server.configRequests.last.url.queryParameters['platform'], 'web');
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
    for (final (option, sent) in [('web', 'web'), ('ios', 'ios'), ('windows', 'android')]) {
      await SU.start(key, platform: option, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
      await SU.refresh();
      expect(server.configRequests.last.url.queryParameters['platform'], sent, reason: option);
    }
  });

  test('lookup: active payload → bundled defaults → the type fallback', () async {
    final published = fixture('payload-v1');
    (published['keys'] as Map).remove('SUPPORT_EMAIL');
    final defaults = fixture('defaults');
    (defaults['keys'] as Map).remove('MAX_ITEMS');
    final server = FakeServer(published);
    await startWith(server, defaults: defaults);
    expect(SU.string('HOME_TITLE'), 'Welcome'); // published
    expect(SU.constant('SUPPORT_EMAIL'), 'help@example.com'); // only in the defaults
    expect(SU.integer('MAX_ITEMS'), 5); // only published
    expect(SU.string('NOPE'), '');
    expect(SU.integer('NOPE'), 0);
    expect(SU.boolean('NOPE'), isFalse);
    expect(SU.float('NOPE'), 0);
    expect(SU.url('NOPE'), isNull);
    expect(SU.color('NOPE').toARGB32(), 0);
    expect(SU.size('NOPE'), SUSizeValue.wrap);
    expect(SU.scale('NOPE'), SUScaleValue.fit);
    expect(SU.enumValue('NOPE'), '');
    expect(SU.image('NOPE').isEmpty, isTrue);
  });

  test('a wrong type or a value the SDK can\'t use counts as missing: next the defaults, then the fallback', () async {
    final server = FakeServer(payloadWith({
      'MAX_ITEMS': {'type': 'string', 'value': '7'}, // wrong type
      'PRIMARY': {'type': 'color', 'value': {'light': 'blue'}}, // bad color
      'CARD_PADDING': {'type': 'size', 'value': -4}, // negative size
      'CHECKOUT_STYLE': {'type': 'enum', 'options': ['classic', 'bold'], 'value': 'neon'}, // not an option
      'BANNER_SCALE': {'type': 'scale', 'value': 'zoom'},
      'OPEN_CHOICE': {'type': 'enum', 'value': 'anything'}, // no options listed: nothing to check against
      'EMPTY_CHOICE': {'type': 'enum', 'options': <String>[], 'value': 'anything'},
    }));
    await startWith(server);
    expect(SU.integer('MAX_ITEMS'), 5);
    expect(SU.color('PRIMARY').light, const Color(0xFF666666)); // the bundled default
    expect(SU.size('CARD_PADDING'), const SUSizeValue.points(16));
    expect(SU.enumValue('CHECKOUT_STYLE'), 'classic');
    expect([SU.enumValue('OPEN_CHOICE'), SU.enumValue('EMPTY_CHOICE')], ['anything', 'anything']);
    expect(SU.scale('BANNER_SCALE'), SUScaleValue.fill);
    expect(SU.constant('MAX_ITEMS'), '7'); // each layer counts by its own type: the published one is a string
  });

  test('language: the first device language available (full tag, then base), else defaultLanguage', () async {
    final server = FakeServer(fixture('payload-v1'));
    device(languages: ['fr-FR', 'de-AT', 'en-US']);
    await startWith(server);
    expect(SU.language, 'de');
    expect(SU.string('HOME_TITLE'), 'Willkommen');
    device(languages: ['pt-BR']);
    expect(SU.language, 'en');
    expect(SU.languages, ['en', 'de', 'ru']);
  });

  test('SU.language overrides the device, is saved for the next launch and notifies listeners', () async {
    final server = FakeServer(fixture('payload-v1'));
    final storage = await startWith(server);
    var calls = 0;
    void listener() => calls++;
    SU.addListener(listener);
    SU.language = 'ru';
    expect([SU.language, SU.string('HOME_TITLE'), calls], ['ru', 'Добро пожаловать', 1]);
    SU.language = 'ru'; // unchanged: no notification
    expect(calls, 1);
    await pumpEventQueue();
    expect(storage.values['skipupdate.language'], 'ru');
    SU.removeListener(listener);
    SU.language = null; // follows the device again, but the next launch reads the saved choice
    storage.values['skipupdate.language'] = 'de';
    await startWith(server, storage: storage);
    expect(SU.language, 'de');
    SU.language = null;
    await pumpEventQueue();
    expect(storage.values.containsKey('skipupdate.language'), isFalse);
  });

  test('text lookup: current language → its base language → defaultLanguage → empty', () async {
    final server = FakeServer(payloadWith({
      'ONLY_EN': {'type': 'text', 'value': {'en': 'English'}},
      'REGIONAL': {'type': 'text', 'value': {'de': 'Deutsch'}},
      'NONE': {'type': 'text', 'value': {'fr': 'Français'}},
    }, base: {...fixture('payload-v1'), 'languages': ['en', 'de', 'de-AT']}));
    device(languages: ['de-AT']);
    await startWith(server);
    expect(SU.language, 'de-AT');
    expect(SU.string('REGIONAL'), 'Deutsch'); // de-AT → de
    expect(SU.string('ONLY_EN'), 'English'); // → defaultLanguage
    expect(SU.string('NONE'), '');
  });

  test('placeholders: {name} is filled, {{ and }} are literal braces, unknown ones stay as written', () {
    expect(formatText('Hi {name}!', {'name': 'Sam'}), 'Hi Sam!');
    expect(formatText('{{name}} is {name}', {'name': 'x'}), '{name} is x');
    expect(formatText('Hi {name}, {city}', {'name': 'Sam'}), 'Hi Sam, {city}');
    expect(formatText('{1x} {_ok}', {'_ok': 1}), '{1x} 1');
    expect(formatText('no braces', null), 'no braces');
  });

  test('plurals: the table of SPEC section 7, other when a form is missing', () async {
    String categories(String language, List<int> counts) => counts.map((n) => pluralCategory(language, n)).join(' ');
    expect(categories('en', [0, 1, 2]), 'other one other');
    expect(categories('ru', [1, 2, 5, 11, 21, 22, 25, 112]), 'one few many many one few many many');
    expect(categories('pl', [1, 2, 5, 22, 25]), 'one few many few many');
    expect(categories('cs', [1, 3, 5]), 'one few other');
    expect(categories('ar', [0, 1, 2, 3, 11, 100]), 'zero one two few many other');
    expect(categories('fr-CA', [0, 1, 2]), 'one one other');
    expect(categories('ja', [1]), 'other');
    expect(categories('he', [1, 2, 3]), 'one two other');

    final server = FakeServer(fixture('payload-v1'));
    device(languages: ['ru']);
    await startWith(server);
    expect([1, 2, 5, 21].map((n) => SU.plural('CART_COUNT', n)), ['1 товар', '2 товара', '5 товаров', '21 товар']);
    SU.language = 'en';
    expect(SU.plural('CART_COUNT', 1), '1 item');
    expect(SU.string('CART_COUNT'), '{count} items'); // string() on a plural key: "other", nothing filled
    expect(SU.plural('WELCOME', 2, {'name': 'Sam'}), 'Hi Sam!'); // plural() on a plain text
  });

  test('next_launch: instant keys change right away, next_launch keys at the next start from the saved values', () async {
    final server = FakeServer(fixture('payload-v1'));
    final storage = await startWith(server);
    expect(SU.string('PROMO_TEXT'), 'Free shipping today');
    server.payload = fixture('payload-v2');
    await SU.refresh();
    expect(SU.string('HOME_TITLE'), 'Welcome back'); // instant
    expect(SU.string('PROMO_TEXT'), 'Free shipping today'); // next_launch: still the launch value
    expect(SU.release, 2);
    server.failures.add('network');
    await startWith(server, storage: storage); // the next launch, offline
    expect(SU.string('PROMO_TEXT'), 'Sale ends Sunday');
  });

  test('new keys are added right away even when next_launch; keys dropped by a download stay until the next launch', () async {
    final server = FakeServer(fixture('payload-v1'));
    final storage = await startWith(server);
    server.payload = payloadWith({'FRESH': {'type': 'text', 'apply': 'next_launch', 'value': {'en': 'New'}}});
    (server.payload['keys'] as Map).remove('TERMS_URL');
    await SU.refresh();
    expect(SU.string('FRESH'), 'New');
    expect(SU.url('TERMS_URL'), Uri.parse('https://example.com/terms'));
    server.failures.add('network');
    await startWith(server, storage: storage, defaults: {'keys': <String, Object?>{}});
    expect(SU.url('TERMS_URL'), isNull);
  });

  test('ETag: saved with the payload and sent as If-None-Match; 304 changes nothing and doesn\'t notify', () async {
    final server = FakeServer(fixture('payload-v1'));
    final storage = await startWith(server);
    final saved = jsonDecode(storage.values[cacheKey]!) as Map;
    expect(saved['etag'], server.etag);
    expect((saved['payload'] as Map)['release'], 1);
    var calls = 0;
    SU.addListener(() => calls++);
    await startWith(server, storage: storage); // the cache is in use: the request is conditional
    expect(server.configRequests.last.headers['If-None-Match'], server.etag);
    expect(calls, 0);
    expect(SU.release, 1);
  });

  test('failures (5xx, 401, network, bad JSON, not a payload) keep the values; the next trigger tries again', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    server.payload = fixture('payload-v2');
    for (final failure in <Object>[500, 401, 'network', 'garbage']) {
      server.failures.add(failure);
      await SU.refresh();
      expect(SU.release, 1, reason: '$failure');
    }
    await SU.refresh();
    expect(SU.release, 2);
    server.payload = {'not': 'a payload'};
    await SU.refresh();
    expect(SU.release, 2);
  });

  test('a failed first launch keeps the bundled defaults', () async {
    final server = FakeServer(fixture('payload-v1'))..failures.add(503);
    await startWith(server);
    expect([SU.release, SU.string('HOME_TITLE')], [0, 'Welcome (bundled)']);
  });

  test('never more than one request at a time: refresh() joins the running request', () async {
    final server = FakeServer(fixture('payload-v1'));
    final gate = Completer<void>();
    var calls = 0;
    final slow = MockClient((request) async {
      calls++;
      await gate.future;
      return server.handle(request);
    });
    await SU.start(key, storage: SUMemoryStorage(), httpClient: slow, version: '1', build: '1');
    final first = SU.refresh();
    final second = SU.refresh();
    await pumpEventQueue();
    expect(calls, 1);
    gate.complete();
    await Future.wait([first, second]);
    expect(SU.release, 1);
    await SU.refresh();
    expect(calls, 2);
  });

  test('colors: #RRGGBB, #RRGGBBAA (alpha last), missing dark uses light, SU.appearance and the device decide', () async {
    final server = FakeServer(payloadWith({'GLASS': {'type': 'color', 'value': {'light': '#11223380'}}}));
    await startWith(server);
    final primary = SU.color('PRIMARY');
    expect([primary.light, primary.dark], [const Color(0xFF0A66FF), const Color(0xFF4C8DFF)]);
    expect(primary.toARGB32(), 0xFF0A66FF); // a Color for the current appearance
    expect(SU.color('GLASS').toARGB32(), 0x80112233);
    expect(SU.color('GLASS').dark, SU.color('GLASS').light);
    device(brightness: Brightness.dark);
    expect([SU.isDark, SU.color('PRIMARY').toARGB32()], [true, 0xFF4C8DFF]);
    SU.appearance = SUAppearance.light;
    expect([SU.isDark, SU.color('PRIMARY').toARGB32()], [false, 0xFF0A66FF]);
    SU.appearance = SUAppearance.dark;
    device(brightness: Brightness.light);
    expect(SU.color('PRIMARY').toARGB32(), 0xFF4C8DFF);
    expect(SU.color('PRIMARY').resolve(Brightness.light), const Color(0xFF0A66FF));
  });

  test('sizes, scales, enums, numbers and URLs', () async {
    final server = FakeServer(payloadWith({'HALF': {'type': 'float', 'value': 0.5}, 'WHOLE': {'type': 'int', 'value': 7.9}}));
    await startWith(server);
    expect(SU.size('CARD_PADDING'), const SUSizeValue.points(16));
    expect([SU.size('CARD_PADDING').points, SU.size('CARD_PADDING').dimension], [16, 16]);
    expect([SU.size('BANNER_WIDTH').points, SU.size('BANNER_WIDTH').dimension, SU.size('BANNER_WIDTH').isFill], [null, double.infinity, true]);
    expect(SU.scale('BANNER_SCALE').boxFit, BoxFit.cover);
    expect(SUScaleValue.values.map((s) => s.boxFit), [BoxFit.contain, BoxFit.cover, BoxFit.fill, BoxFit.none]);
    expect(SU.enumValue('CHECKOUT_STYLE'), 'classic');
    expect([SU.float('HALF'), SU.float('PRICE_FACTOR'), SU.integer('WHOLE')], [0.5, 1.0, 7]);
    expect(SU.url('TERMS_URL'), Uri.parse('https://example.com/terms'));
    expect(SU.boolean('NEW_CHECKOUT'), isFalse);
  });

  test('images: {base}/v1/assets/<id> for the current appearance, light when there is no dark', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    final banner = SU.image('HOME_BANNER');
    expect(banner.lightUrl, 'http://localhost:8793/v1/assets/3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png');
    expect(banner.darkUrl, contains('6f4b645a'));
    expect(banner.url, banner.lightUrl);
    SU.appearance = SUAppearance.dark;
    expect(SU.image('HOME_BANNER').url, banner.darkUrl);
    server.payload = fixture('payload-v2');
    await SU.refresh();
    expect(SU.image('HOME_BANNER').url, contains('c04965ce')); // no dark: light in dark mode too
    expect(SU.image('HOME_BANNER').provider, isA<SUImageProvider>());
  });

  test('listeners: called when a download changes values, the language or the appearance; not for nothing new', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    var calls = 0;
    void listener() => calls++;
    SU.addListener(listener);
    await SU.refresh(); // 304
    server.payload = {...fixture('payload-v1'), 'publishedAt': '2027-01-01T00:00:00Z'}; // new ETag, same values
    await SU.refresh();
    expect(calls, 0);
    server.payload = fixture('payload-v2');
    await SU.refresh();
    expect(calls, 1);
    SU.appearance = SUAppearance.dark;
    SU.appearance = SUAppearance.dark;
    SU.language = 'de';
    expect(calls, 3);
    SU.removeListener(listener);
    SU.language = 'ru';
    expect(calls, 3);
  });

  test('a throwing listener doesn\'t stop the others', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    final reported = <FlutterErrorDetails>[];
    final previous = FlutterError.onError;
    FlutterError.onError = reported.add;
    var called = false;
    void broken() => throw StateError('broken listener');
    void fine() => called = true;
    SU.addListener(broken);
    SU.addListener(fine);
    try {
      SU.language = 'de';
    } finally {
      FlutterError.onError = previous;
      SU.removeListener(broken);
      SU.removeListener(fine);
    }
    expect(called, isTrue);
    expect(reported, hasLength(1));
  });

  test('defaults per platform: the payload for this platform is used, else any', () async {
    final server = FakeServer(fixture('payload-v1'))..failures.add('network');
    final ios = fixture('defaults');
    final android = payloadWith({'SUPPORT_EMAIL': {'type': 'string', 'value': 'android@example.com'}}, base: fixture('defaults'), release: 0);
    await startWith(server, defaults: {'ios': ios, 'android': android});
    expect(SU.constant('SUPPORT_EMAIL'), 'android@example.com');
    server.failures.add('network');
    await SU.start(key, defaults: {'ios': ios, 'android': android}, platform: 'ios', storage: SUMemoryStorage(), httpClient: server.client);
    expect(SU.constant('SUPPORT_EMAIL'), 'help@example.com');
    await SU.start('bad', defaults: {'web': android});
    expect(SU.constant('SUPPORT_EMAIL'), 'android@example.com');
  });

  test('junk never throws', () async {
    await SU.start('http://su_test_abcdefgh12345678@localhost:8793', defaults: {'keys': 'nope'}, storage: SUMemoryStorage({cacheKey: '{not json'}), httpClient: FakeServer({}).client);
    await SU.refresh();
    expect(SU.string('X'), '');
    expect(SU.languages, isEmpty);
    expect(SU.language, '');
    await SU.start('', defaults: {'keys': {'X': 'not a key', 'Y': {'type': 'text', 'value': {'en': 42}}}});
    expect([SU.string('X'), SU.string('Y'), SU.release], ['', '', 0]);
  });

  testWidgets('foreground: coming back fetches right away, the interval runs only in the foreground (minimum 30 s)', (tester) async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1', refreshInterval: const Duration(seconds: 5));
    await tester.pump();
    expect(server.configRequests, hasLength(1));
    await tester.pump(const Duration(seconds: 29));
    expect(server.configRequests, hasLength(1)); // 5 s is raised to 30 s
    await tester.pump(const Duration(seconds: 2));
    expect(server.configRequests, hasLength(2));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump(const Duration(minutes: 10));
    expect(server.configRequests, hasLength(2)); // in the background: no timer
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(server.configRequests, hasLength(3)); // back: right away
    await tester.pump(const Duration(seconds: 31));
    expect(server.configRequests, hasLength(4));
    await SU.start(''); // stops the timer before the test ends
  });

  testWidgets('the device switching to dark notifies listeners (auto appearance only)', (tester) async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
    await tester.pump();
    var calls = 0;
    void listener() => calls++;
    SU.addListener(listener);
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
    expect(calls, 1);
    SU.appearance = SUAppearance.light;
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.light;
    expect(calls, 2); // the appearance change, not the device
    tester.platformDispatcher.localesTestValue = const [Locale('de')];
    expect(calls, 3);
    expect(SU.language, 'de');
    SU.removeListener(listener);
    tester.platformDispatcher.clearAllTestValues();
    await SU.start('');
  });
}
