// The disk cache for downloaded images on iOS, Android and desktop. Asset ids are content hashes, so a cached file
// never goes stale.
import 'dart:io';
import 'dart:typed_data';

import 'package:path_provider/path_provider.dart';

Directory? _folder;
bool _noFolder = false;

/// The cache folder. Only a found folder (or none at all) is remembered, never a lookup that is still running.
Future<Directory?> _cacheFolder() async {
  if (_folder != null || _noFolder) return _folder;
  try {
    final folder = Directory('${(await getApplicationCacheDirectory()).path}/skipupdate-assets');
    await folder.create(recursive: true);
    return _folder = folder;
  } catch (_) {
    _noFolder = true; // no path_provider (tests) or no disk: images are only kept in memory
    return null;
  }
}

/// The cached file of an image, or null.
Future<Uint8List?> readCachedImage(String id) async {
  try {
    final folder = await _cacheFolder();
    if (folder == null) return null;
    final file = File('${folder.path}/$id');
    return await file.exists() ? await file.readAsBytes() : null;
  } catch (_) {
    return null;
  }
}

/// Saves a downloaded image. Written to a temporary name first, so a crash never leaves half a file.
Future<void> writeCachedImage(String id, Uint8List bytes) async {
  try {
    final folder = await _cacheFolder();
    if (folder == null) return;
    final temporary = File('${folder.path}/$id.part');
    await temporary.writeAsBytes(bytes, flush: true);
    await temporary.rename('${folder.path}/$id');
  } catch (_) {}
}
