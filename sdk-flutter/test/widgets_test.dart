import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:skipupdate/skipupdate.dart';

import 'generated/su.dart';
import 'support.dart';

class Title extends StatelessWidget {
  const Title({super.key});

  static int builds = 0;

  @override
  Widget build(BuildContext context) {
    builds++;
    return Text(SUString.HOME_TITLE, textDirection: TextDirection.ltr);
  }
}

class Counter extends StatefulWidget {
  const Counter({super.key});

  @override
  State<Counter> createState() => CounterState();
}

class CounterState extends State<Counter> {
  int count = 2;

  @override
  Widget build(BuildContext context) => Text(SUString.CART_COUNT(count: count), textDirection: TextDirection.ltr);
}

void main() {
  setUp(reset);

  testWidgets('SkipUpdateScope rebuilds const widgets on every change and keeps their state', (tester) async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, defaults: suDefaults, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
    await tester.pumpWidget(const SkipUpdateScope(child: Column(children: [Title(), Counter()])));
    await tester.pump();
    expect(find.text('Welcome'), findsOneWidget);
    expect(find.text('2 items'), findsOneWidget);
    tester.state<CounterState>(find.byType(Counter)).count = 3; // state the rebuild must keep

    SU.language = 'de';
    await tester.pump();
    expect(find.text('Willkommen'), findsOneWidget);
    expect(find.text('3 Artikel'), findsOneWidget);

    server.payload = fixture('payload-v2');
    await SU.refresh();
    await tester.pump();
    expect(find.text('Willkommen zurück'), findsOneWidget);

    final before = Title.builds;
    await SU.refresh(); // 304: nothing changed, nothing rebuilds
    await tester.pump();
    expect(Title.builds, before);

    await tester.pumpWidget(const SizedBox()); // removed: it stops listening
    SU.language = 'ru';
    await tester.pump();
    await SU.start('');
  });

  testWidgets('ListenableBuilder on SU.changes works too', (tester) async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, defaults: suDefaults, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
    await tester.pumpWidget(ListenableBuilder(
      listenable: SU.changes,
      builder: (context, _) => Text(SUString.WELCOME(name: 'Sam'), textDirection: TextDirection.ltr),
    ));
    SU.language = 'ru';
    await tester.pump();
    expect(find.text('Привет, Sam!'), findsOneWidget);
    await SU.start('');
  });

  testWidgets('colors and images: of(context) follows the app theme, the rest SU.appearance', (tester) async {
    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, defaults: suDefaults, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
    late Color themed;
    late ImageProvider? themedImage;
    await tester.pumpWidget(MaterialApp(
      theme: ThemeData(brightness: Brightness.dark),
      home: Builder(builder: (context) {
        themed = SUColor.PRIMARY.of(context);
        themedImage = SUImage.HOME_BANNER.of(context);
        return Container(color: SUColor.PRIMARY); // an SUColorValue is a Color
      }),
    ));
    expect(themed, const Color(0xFF4C8DFF)); // the app is dark, the device light
    expect((themedImage as SUImageProvider).id, startsWith('6f4b645a'));
    expect(tester.widget<Container>(find.byType(Container)).color!.toARGB32(), 0xFF0A66FF);
    await tester.pumpWidget(CupertinoApp(
      theme: const CupertinoThemeData(brightness: Brightness.dark),
      home: Builder(builder: (context) {
        themed = SUColor.PRIMARY.of(context);
        return const SizedBox();
      }),
    ));
    expect(themed, const Color(0xFF4C8DFF));
    await SU.start('');
  });

  testWidgets('SUImageView: nothing (or the placeholder) without an image; an Image for the current appearance', (tester) async {
    await SU.start('', defaults: {'keys': {}});
    await tester.pumpWidget(Directionality(textDirection: TextDirection.ltr, child: SUImageView(SUImage.HOME_BANNER, placeholder: const Text('none'))));
    expect(find.text('none'), findsOneWidget);

    final server = FakeServer(fixture('payload-v1'));
    await SU.start(key, defaults: suDefaults, storage: SUMemoryStorage(), httpClient: server.client, version: '1', build: '1');
    SU.appearance = SUAppearance.dark;
    await tester.pumpWidget(SUImageView(SUImage.HOME_BANNER, fit: BoxFit.cover, width: 100));
    final image = tester.widget<Image>(find.byType(Image));
    expect((image.image as SUImageProvider).id, startsWith('6f4b645a'));
    expect([image.fit, image.width, image.gaplessPlayback], [BoxFit.cover, 100, true]);
    await tester.pumpWidget(const SizedBox());
    await SU.start('');
  });

  test('image bytes: downloaded from {base}/v1/assets/<id> once, then from the disk cache; none without either', () async {
    final server = FakeServer(fixture('payload-v1'));
    await startWith(server);
    final id = SU.image('HOME_BANNER').darkId!;
    final Uint8List? bytes = await SUImageProvider(id, base: 'http://localhost:8793').bytes();
    expect(bytes!.sublist(1, 4), 'PNG'.codeUnits);
    expect(server.requests.last.url.path, '/v1/assets/$id');
    // The cache file is written in the background (a real disk write with flush, slow on CI machines): wait for it,
    // up to 5 seconds. It appears complete, since it's written under a temporary name and then renamed.
    final cached = File('${cacheFolder.path}/skipupdate-assets/$id');
    for (var tries = 0; tries < 250 && !cached.existsSync(); tries++) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
    }
    expect(cached.readAsBytesSync(), bytes);
    final downloads = server.requests.length;
    expect(await SUImageProvider(id).bytes(), bytes); // no server needed now
    expect(server.requests.length, downloads);
    expect(await const SUImageProvider('nope.png', base: 'http://localhost:8793').bytes(), isNull); // 404
    expect(await SUImageProvider('${'0' * 64}.png').bytes(), isNull); // not bundled, cached or downloadable
    expect(Directory('${cacheFolder.path}/skipupdate-assets').listSync().map((f) => f.path.split('/').last), [id]);
  });
}
