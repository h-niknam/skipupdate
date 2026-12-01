// The Shop screen with its built-in values (no server), and after typing a name, switching language and appearance.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';
import 'package:shop/main.dart';
import 'package:shop/su.dart';

void main() {
  testWidgets('shows the built-in values and follows the name, SU.language and SU.appearance', (tester) async {
    // A phone-wide but tall window, so the whole screen is laid out at once.
    tester.view.physicalSize = const Size(400, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await SU.start('', defaults: suDefaults, storage: SUMemoryStorage(), version: '1.0.0', build: '1');
    await tester.pumpWidget(const SkipUpdateScope(child: ShopApp()));
    await tester.pump();
    for (final text in ['Welcome', 'Hi Sam!', '3 items', '\$30.00', 'Checkout', 'help@example.com', 'example.com/terms']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.byIcon(Icons.bolt), findsNothing); // NEW_CHECKOUT is off
    expect(find.bySemanticsLabel('Banner'), findsOneWidget);

    await tester.enterText(find.byType(TextField), 'Ada');
    await tester.pump();
    expect(find.text('Hi Ada!'), findsOneWidget);

    await tester.tap(find.byTooltip('Add one'));
    await tester.pump();
    expect(find.text('4 items'), findsOneWidget);

    await tester.tap(find.text('RU'));
    await tester.pumpAndSettle();
    expect(find.text('Добро пожаловать'), findsOneWidget);
    expect(find.text('Привет, Ada!'), findsOneWidget);
    expect(find.text('4 товара'), findsOneWidget);
    expect(find.text('Оформить заказ'), findsOneWidget);

    SU.appearance = SUAppearance.dark;
    await tester.pumpAndSettle();
    expect(Theme.of(tester.element(find.byType(ShopPage))).brightness, Brightness.dark);
    SU.language = null;
    SU.appearance = SUAppearance.auto;
  });
}
