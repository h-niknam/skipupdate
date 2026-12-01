import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/cupertino.dart' show CupertinoTheme;
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter/widgets.dart';

import 'image_files_io.dart' if (dart.library.js_interop) 'image_files_web.dart';
import 'su.dart';

/// An image key (SPEC.md section 1): asset ids for light and dark.
///
/// ```dart
/// SUImageView(SUImage.HOME_BANNER, fit: SUScale.BANNER_SCALE.boxFit)
/// Image(image: SUImage.HOME_BANNER.provider ?? const AssetImage('assets/banner.png'))
/// ```
///
/// Images load from the app's bundled `su-assets` folder first (the CLI's `--assets`, declared under
/// `flutter: assets:`), then from the disk cache, then from `{server}/v1/assets/<id>`. Assets never change, so a
/// downloaded image is kept on disk for good.
@immutable
class SUImageValue {
  const SUImageValue({this.lightId, this.darkId, this.base});

  /// No image (the fallback for a missing image key).
  static const SUImageValue none = SUImageValue();

  /// The light asset id, like `3cd1….png`.
  final String? lightId;

  /// The dark asset id; null when the light image is used in dark mode too.
  final String? darkId;

  /// The server (scheme, host and port), or null without a valid client key.
  final String? base;

  bool get isEmpty => lightId == null;

  /// The asset id for [brightness].
  String? idFor(Brightness brightness) => brightness == Brightness.dark ? (darkId ?? lightId) : lightId;

  /// The download URL for [brightness]: `{server}/v1/assets/<id>`.
  String? urlFor(Brightness brightness) {
    final id = idFor(brightness);
    return id == null || base == null ? null : '$base/v1/assets/${Uri.encodeComponent(id)}';
  }

  String? get lightUrl => urlFor(Brightness.light);
  String? get darkUrl => urlFor(Brightness.dark);

  /// The URL for the current appearance ([SU.appearance]).
  String? get url => urlFor(_current);

  /// An [ImageProvider] for [brightness], or null when there is no image.
  ImageProvider? providerFor(Brightness brightness) {
    final id = idFor(brightness);
    return id == null ? null : SUImageProvider(id, base: base);
  }

  /// An [ImageProvider] for the current appearance ([SU.appearance]), or null when there is no image.
  ImageProvider? get provider => providerFor(_current);

  /// An [ImageProvider] for the app's theme at [context], or null when there is no image.
  ImageProvider? of(BuildContext context) => providerFor(CupertinoTheme.brightnessOf(context));

  static Brightness get _current => SU.isDark ? Brightness.dark : Brightness.light;

  @override
  bool operator ==(Object other) => other is SUImageValue && other.lightId == lightId && other.darkId == darkId && other.base == base;

  @override
  int get hashCode => Object.hash(lightId, darkId, base);

  @override
  String toString() => 'SUImageValue(light: $lightId, dark: $darkId)';
}

/// Shows an image key for the current appearance ([SU.appearance]). Shows [placeholder] (or nothing) while there
/// is no image or it can't be loaded.
class SUImageView extends StatelessWidget {
  const SUImageView(
    this.image, {
    super.key,
    this.fit,
    this.width,
    this.height,
    this.alignment = Alignment.center,
    this.placeholder,
    this.semanticLabel,
  });

  final SUImageValue image;
  final BoxFit? fit;
  final double? width;
  final double? height;
  final AlignmentGeometry alignment;
  final Widget? placeholder;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    final provider = image.provider;
    final empty = placeholder ?? const SizedBox.shrink();
    if (provider == null) return empty;
    return Image(
      image: provider,
      fit: fit,
      width: width,
      height: height,
      alignment: alignment,
      semanticLabel: semanticLabel,
      excludeFromSemantics: semanticLabel == null,
      gaplessPlayback: true, // switching light/dark keeps the old picture until the new one is ready
      errorBuilder: (_, __, ___) => empty,
    );
  }
}

/// Loads one SkipUpdate asset: bundled `su-assets/<id>`, then the disk cache, then the server.
@immutable
class SUImageProvider extends ImageProvider<SUImageProvider> {
  const SUImageProvider(this.id, {this.base, this.scale = 1.0});

  final String id;
  final String? base;
  final double scale;

  @override
  Future<SUImageProvider> obtainKey(ImageConfiguration configuration) => SynchronousFuture<SUImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(SUImageProvider key, ImageDecoderCallback decode) {
    return MultiFrameImageStreamCompleter(
      codec: _decode(key, decode),
      scale: key.scale,
      debugLabel: 'SkipUpdate ${key.id}',
      informationCollector: () => [DiagnosticsProperty<ImageProvider>('Image provider', this)],
    );
  }

  /// The image's bytes: bundled, from the disk cache or downloaded; null when none of them has it.
  Future<Uint8List?> bytes() => SUImages.bytes(id, base);

  static Future<ui.Codec> _decode(SUImageProvider key, ImageDecoderCallback decode) async {
    final bytes = await key.bytes();
    if (bytes == null) throw StateError("SkipUpdate image ${key.id} isn't bundled and couldn't be downloaded.");
    return decode(await ui.ImmutableBuffer.fromUint8List(bytes));
  }

  @override
  bool operator ==(Object other) => other is SUImageProvider && other.id == id && other.base == base && other.scale == scale;

  @override
  int get hashCode => Object.hash(id, base, scale);

  @override
  String toString() => 'SUImageProvider($id)';
}

/// Where images come from. [SU.start] sets these.
abstract final class SUImages {
  /// The bundled images' folder (SPEC.md section 6), declared under `flutter: assets:` in pubspec.yaml.
  static String assetsFolder = 'assets/su-assets';

  static final _notBundled = <String>{};
  static final _safeId = RegExp(r'^[0-9a-f]{64}\.(png|jpg|webp)$');

  /// The image's bytes, or null when it isn't bundled, cached or downloadable.
  static Future<Uint8List?> bytes(String id, String? base) async {
    final bundled = '$assetsFolder/$id';
    if (!_notBundled.contains(bundled)) {
      try {
        final data = await rootBundle.load(bundled);
        return data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes);
      } catch (_) {
        _notBundled.add(bundled);
      }
    }
    // Only ids shaped like content hashes go to disk, so an id can never point outside the cache folder.
    final cacheable = _safeId.hasMatch(id);
    if (cacheable) {
      final cached = await readCachedImage(id);
      if (cached != null) return cached;
    }
    if (base == null) return null;
    try {
      final response = await downloadClient().get(Uri.parse('$base/v1/assets/${Uri.encodeComponent(id)}')).timeout(const Duration(seconds: 30));
      if (response.statusCode != 200 || response.bodyBytes.isEmpty) return null;
      if (cacheable) unawaited(writeCachedImage(id, response.bodyBytes));
      return response.bodyBytes;
    } catch (_) {
      return null;
    }
  }
}
