// Before SkipUpdate starts: widget tests and previews show a widget without the app's main(), so SkipUpdateScope
// doesn't run. The generated su.dart reads through SU.builtIn(suDefaults), so the built-in values show there.
// Its own file: each test file gets a fresh SDK, so here nothing has started SkipUpdate yet.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';

import 'generated_build/su.dart';
import 'support.dart';

void main() {
  testWidgets('without SkipUpdateScope, widgets show the built-in values', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: Column(children: [
        Text(SUString.HOME_TITLE),
        Text(SUString.WELCOME(name: 'Sam')),
        Text(SUString.CART_COUNT(count: 2)),
        Text(SUString.CHECKOUT_THANKS(name: 'Sam')), // a key from su-new-keys.json
      ]),
    ));
    expect(find.text('Welcome'), findsOneWidget);
    expect(find.text('Hi Sam!'), findsOneWidget);
    expect(find.text('2 items'), findsOneWidget);
    expect(find.text('Thanks, Sam!'), findsOneWidget);
  });

  test('constants, colors and enums too; nothing downloaded', () {
    expect(SUConst.SUPPORT_EMAIL, 'android@example.com'); // tests run as Android: its built-in values
    expect(SUInt.MAX_ITEMS, 5);
    expect(SUColor.PRIMARY.light, const Color(0xFF0A66FF));
    expect(SUEnum.CHECKOUT_STYLE, CheckoutStyle.classic);
    expect(SU.release, 0);
    expect(SU.languages, ['en', 'de', 'ru']);
  });

  test('once SkipUpdate starts, its values win', () async {
    final server = FakeServer(fixture('payload-v2'));
    await SU.start('https://su_test_abcdefgh12345678@api.example.com',
        defaults: const {'keys': <String, Object?>{}}, storage: SUMemoryStorage(), httpClient: server.client);
    await SU.refresh();
    expect(SUString.HOME_TITLE, 'Welcome back');
    expect(SU.release, 2);
  });
}
