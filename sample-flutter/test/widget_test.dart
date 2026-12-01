// The Shop screen with its built-in values (no server), and after switching language and appearance.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';
import 'package:shop/main.dart';
import 'package:shop/su.dart';

void main() {
  testWidgets('shows every value from the built-in suDefaults and follows SU.language and SU.appearance', (tester) async {
    // A phone-wide but very tall window, so the whole screen is laid out at once.
    tester.view.physicalSize = const Size(400, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await SU.start('', defaults: suDefaults, storage: SUMemoryStorage(), version: '1.0.0', build: '1');
    await tester.pumpWidget(const SkipUpdateScope(child: ShopApp()));
    await tester.pump();
    for (final text in ['Welcome', 'Hi Sam!', 'Free shipping today', '1 item', 'At most 5 items', 'Checkout', 'help@example.com', '#0A66FF', '16 pt', 'classic', 'Old promo']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.text('fill'), findsNWidgets(2)); // BANNER_WIDTH and BANNER_SCALE
    expect(find.text('New checkout'), findsNothing); // NEW_CHECKOUT is off
    expect(find.bySemanticsLabel('Banner'), findsOneWidget);

    await tester.tap(find.byTooltip('Add one item'));
    await tester.pump();
    expect(find.text('2 items'), findsOneWidget);

    await tester.tap(find.text('Русский'));
    await tester.pumpAndSettle();
    expect(find.text('Добро пожаловать'), findsOneWidget);
    expect(find.text('2 товара'), findsOneWidget);
    expect(find.text('Оформить заказ'), findsOneWidget);

    await tester.tap(find.text('Dark'));
    await tester.pumpAndSettle();
    expect(SU.appearance, SUAppearance.dark);
    expect(find.text('#4C8DFF'), findsOneWidget);
    expect(Theme.of(tester.element(find.byType(ShopPage))).brightness, Brightness.dark);
    SU.language = null;
    SU.appearance = SUAppearance.auto;
  });
}
