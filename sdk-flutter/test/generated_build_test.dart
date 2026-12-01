// The lib/su.dart `dart run skipupdate` makes (spec/generated/build/su.dart, copied to test/generated_build unchanged),
// running on the SDK. Tests are debug builds (kDebugMode), so it starts with the Test key and Test's values.
// Not in the same library as test/generated/su.dart: both have SUString and the others.
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';

import 'generated_build/su.dart';
import 'support.dart';

class Home extends StatelessWidget {
  const Home({super.key});

  @override
  Widget build(BuildContext context) => Column(children: [
        Text(SUString.HOME_TITLE),
        Text(SUConst.SUPPORT_EMAIL),
        Text(SUString.CHECKOUT_THANKS(name: 'Sam')), // a key from su-new-keys.json
      ]);
}

void main() {
  setUp(reset);
  tearDown(() {
    SU.testStorage = null;
    SU.testHttpClient = null;
  });

  test('the copy in test/generated_build is exactly spec/generated/build/su.dart', () {
    expect(File('test/generated_build/su.dart').readAsStringSync(), File('../spec/generated/build/su.dart').readAsStringSync());
  });

  testWidgets('SkipUpdateScope(start: startSkipUpdate, …) starts with the Test key and shows the values built in', (tester) async {
    // No plugins and no network: a memory storage and a server that can't be reached.
    final server = FakeServer(fixture('payload-v1'))..failures.addAll(['network', 'network']);
    SU.testStorage = SUMemoryStorage();
    SU.testHttpClient = server.client;

    await tester.pumpWidget(const Directionality(
      textDirection: TextDirection.ltr,
      child: SkipUpdateScope(start: startSkipUpdate, child: Home()),
    ));
    await tester.pump();
    expect(find.text('Welcome'), findsOneWidget); // Live's is "Welcome back"
    expect(find.text('android@example.com'), findsOneWidget, reason: "Test's Android values (tests run as Android)");
    expect(find.text('Thanks, Sam!'), findsOneWidget);
    expect(SU.release, 0, reason: 'only the built-in values');

    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await startSkipUpdate(); // like a launch on an iPhone
    await tester.pump();
    debugDefaultTargetPlatformOverride = null;
    expect(find.text('help@example.com'), findsOneWidget);

    expect(server.configRequests.map((request) => '${request.url.host} ${request.headers['Authorization']}'),
        ['api.example.com Bearer su_test_abcdefgh12345678', 'api.example.com Bearer su_test_abcdefgh12345678']);
    await SU.start('');
  });
}
