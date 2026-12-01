// SkipUpdateScope's start: called once, and the first frame waits for it (2 seconds at most). Each test starts with
// no frame sent yet (flutter_test resets it), like an app's launch.
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';

import 'support.dart';

/// A top-level function, so a SkipUpdateScope with it can be const (like `start: startSkipUpdate`).
Future<void> startNothing() async {}

const text = Text('home', textDirection: TextDirection.ltr);

void main() {
  setUp(reset);

  testWidgets('start is called once, when the scope is first built: not again when it rebuilds', (tester) async {
    final starts = <String>[];
    await tester.pumpWidget(SkipUpdateScope(start: () async => starts.add('first'), child: text));
    await tester.pumpWidget(SkipUpdateScope(start: () async => starts.add('second'), child: const SizedBox(child: text)));
    SU.language = 'de'; // every change rebuilds the whole app
    await tester.pump();
    await tester.pumpWidget(const SkipUpdateScope(start: startNothing, child: text));
    expect(find.text('home'), findsOneWidget);
    expect(starts, ['first']);
  });

  testWidgets('the first frame waits for start, and is sent once it completes', (tester) async {
    final started = Completer<void>();
    await tester.pumpWidget(SkipUpdateScope(start: () => started.future, child: text));
    expect(find.text('home'), findsOneWidget, reason: 'built, just not on screen yet');
    expect(tester.binding.sendFramesToEngine, isFalse);
    await tester.pump(const Duration(seconds: 1));
    expect(tester.binding.sendFramesToEngine, isFalse);
    started.complete();
    await tester.pump();
    expect(tester.binding.sendFramesToEngine, isTrue);
    // No timer left: flutter_test fails a test that ends with one pending.
  });

  testWidgets('the first frame waits 2 seconds at most; start completing later changes nothing', (tester) async {
    final started = Completer<void>();
    await tester.pumpWidget(SkipUpdateScope(start: () => started.future, child: text));
    await tester.pump(const Duration(milliseconds: 1999));
    expect(tester.binding.sendFramesToEngine, isFalse);
    await tester.pump(const Duration(milliseconds: 1));
    expect(tester.binding.sendFramesToEngine, isTrue);
    started.complete(); // releasing twice would fail an assert in the binding
    await tester.pump();
    expect(tester.binding.sendFramesToEngine, isTrue);
  });

  testWidgets('the hold ends even when the scope is gone before start completes', (tester) async {
    final started = Completer<void>();
    await tester.pumpWidget(SkipUpdateScope(start: () => started.future, child: text));
    await tester.pumpWidget(text);
    expect(tester.binding.sendFramesToEngine, isFalse);
    started.complete();
    await tester.pump();
    expect(tester.binding.sendFramesToEngine, isTrue);
  });

  testWidgets('a start that fails is reported, and the app shows', (tester) async {
    await tester.pumpWidget(SkipUpdateScope(start: () => Future.error(StateError('async')), child: text));
    await tester.pump();
    expect(tester.takeException(), isA<StateError>().having((error) => error.message, 'message', 'async'));
    expect(tester.binding.sendFramesToEngine, isTrue);

    tester.binding.resetFirstFrameSent();
    await tester.pumpWidget(SkipUpdateScope(key: UniqueKey(), start: () => throw StateError('sync'), child: text));
    expect(tester.takeException(), isA<StateError>().having((error) => error.message, 'message', 'sync'));
    expect(tester.binding.sendFramesToEngine, isTrue, reason: 'nothing to wait for');
  });

  testWidgets('a start that completes at once (a SynchronousFuture) holds nothing', (tester) async {
    var starts = 0;
    Future<void> start() {
      starts++;
      return SynchronousFuture<void>(null);
    }

    await tester.pumpWidget(SkipUpdateScope(start: start, child: text));
    expect([starts, tester.binding.sendFramesToEngine], [1, true]);
  });
}
