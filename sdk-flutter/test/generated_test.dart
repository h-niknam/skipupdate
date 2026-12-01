// The CLI's generated spec/generated/su.dart (copied to test/generated unchanged), running on the SDK.
import 'dart:io';
import 'dart:ui' show Color;

import 'package:flutter/painting.dart' show BoxFit;
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';

import 'generated/su.dart';
import 'support.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(reset);

  test('the copy in test/generated is exactly spec/generated/su.dart', () {
    expect(File('test/generated/su.dart').readAsStringSync(), File('../spec/generated/su.dart').readAsStringSync());
  });

  test('every generated constant reads its value through SU (the built-in suDefaults, offline)', () async {
    final server = FakeServer(fixture('payload-v1'))..failures.add('network');
    await startWith(server, defaults: suDefaults);
    expect(SU.release, 0); // only the built-in values
    expect(SUString.HOME_TITLE, 'Welcome');
    expect(SUString.WELCOME(name: 'Sam'), 'Hi Sam!');
    expect(SUString.CART_COUNT(count: 1), '1 item');
    expect(SUString.CART_COUNT(count: 3), '3 items');
    expect(SUString.CHECKOUT_BUTTON, 'Checkout');
    expect(SUString.PROMO_TEXT, 'Free shipping today');
    expect(SUConst.SUPPORT_EMAIL, 'help@example.com');
    // ignore: deprecated_member_use_from_same_package
    expect(SUConst.OLD_PROMO, 'Old promo');
    expect(SUURL.TERMS_URL, Uri.parse('https://example.com/terms'));
    expect(SUBool.NEW_CHECKOUT, isFalse);
    expect(SUInt.MAX_ITEMS, 5);
    expect(SUFloat.PRICE_FACTOR, 1.0);
    expect(SUColor.PRIMARY, isA<Color>());
    expect(SUColor.PRIMARY.toARGB32(), 0xFF0A66FF);
    expect(SUColor.CARD_BACKGROUND.dark, const Color(0xFF1C1F26));
    expect(SUSize.CARD_PADDING.points, 16);
    expect(SUSize.BANNER_WIDTH.dimension, double.infinity);
    expect(SUScale.BANNER_SCALE.boxFit, BoxFit.cover);
    expect(SUEnum.CHECKOUT_STYLE, CheckoutStyle.classic);
    expect(SUImage.HOME_BANNER.lightId, startsWith('3cd135f2'));
  });

  test('published values replace them; an unknown option falls back to the generation-time value', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server, defaults: suDefaults);
    server.payload = fixture('payload-v2');
    await SU.refresh();
    SU.language = 'de';
    expect(SUString.HOME_TITLE, 'Willkommen zurück');
    expect(SUString.PROMO_TEXT, 'Heute versandkostenfrei'); // next_launch: still the launch value
    expect([SUBool.NEW_CHECKOUT, SUInt.MAX_ITEMS, SUFloat.PRICE_FACTOR], [true, 9, 0.8]);
    expect(SUColor.PRIMARY.toARGB32(), 0xFFE4572E);
    expect(SUSize.CARD_PADDING.points, 24);
    expect(SUScale.BANNER_SCALE, SUScaleValue.fit);
    expect(SUEnum.CHECKOUT_STYLE, CheckoutStyle.bold);
    final keys = Map<String, Object?>.of(fixture('payload-v2')['keys'] as Map<String, Object?>);
    keys['CHECKOUT_STYLE'] = {'type': 'enum', 'options': ['classic', 'compact', 'bold', 'neon'], 'value': 'neon'};
    server.payload = {...fixture('payload-v2'), 'release': 3, 'keys': keys};
    await SU.refresh();
    expect(SUEnum.CHECKOUT_STYLE, CheckoutStyle.classic); // this app version doesn't know "neon"
  });
}
