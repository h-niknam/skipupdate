// On the web the browser caches images: assets are served with "Cache-Control: immutable".
import 'dart:typed_data';

Future<Uint8List?> readCachedImage(String id) async => null;

Future<void> writeCachedImage(String id, Uint8List bytes) async {}
