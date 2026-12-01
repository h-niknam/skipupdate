import 'dart:ui' show Brightness;

import 'package:flutter/cupertino.dart' show CupertinoTheme;
import 'package:flutter/painting.dart';
import 'package:flutter/widgets.dart' show BuildContext;

/// Light or dark for colors and images. [auto] follows the system.
enum SUAppearance { auto, light, dark }

/// A color key (SPEC.md section 1): the color for the current appearance, with both variants.
///
/// It is a [Color], so it works anywhere a color does: `Container(color: SUColor.PRIMARY)`. That color follows
/// [SU.appearance] (the system's light or dark mode, unless the app sets it). Apps with their own light/dark switch
/// can use [of] instead, which follows the app's theme.
class SUColorValue extends Color {
  SUColorValue(this.light, this.dark, {required bool isDark}) : super((isDark ? dark : light).toARGB32());

  /// The transparent fallback for a missing color key.
  static final SUColorValue transparent = SUColorValue(const Color(0x00000000), const Color(0x00000000), isDark: false);

  /// The light variant.
  final Color light;

  /// The dark variant (the light one when the key has none).
  final Color dark;

  /// The variant for [brightness].
  Color resolve(Brightness brightness) => brightness == Brightness.dark ? dark : light;

  /// The variant for the app's theme at [context] (Material or Cupertino, else the system's).
  Color of(BuildContext context) => resolve(CupertinoTheme.brightnessOf(context));

  /// Parses `#RRGGBB` or `#RRGGBBAA` (alpha last, like CSS). Null for anything else.
  static Color? parse(Object? hex) {
    if (hex is! String) return null;
    final match = RegExp(r'^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$').firstMatch(hex.trim());
    if (match == null) return null;
    final rgb = int.parse(match.group(1)!, radix: 16);
    final alpha = match.group(2) == null ? 0xFF : int.parse(match.group(2)!, radix: 16);
    return Color((alpha << 24) | rgb);
  }

  @override
  bool operator ==(Object other) => other is SUColorValue && other.light == light && other.dark == dark && super == other;

  @override
  int get hashCode => Object.hash(super.hashCode, light, dark);

  @override
  String toString() => 'SUColorValue(light: ${_hex(light)}, dark: ${_hex(dark)})';

  static String _hex(Color color) {
    final argb = color.toARGB32();
    final rgb = (argb & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase();
    final alpha = argb >>> 24;
    return alpha == 0xFF ? '#$rgb' : '#$rgb${alpha.toRadixString(16).padLeft(2, '0').toUpperCase()}';
  }
}

/// A size key (SPEC.md section 1): logical pixels, [fill] (fill the parent) or [wrap] (fit the content).
///
/// ```dart
/// SizedBox(width: SUSize.BANNER_WIDTH.dimension)          // double.infinity for fill, null for wrap
/// Padding(padding: EdgeInsets.all(SUSize.CARD_PADDING.points ?? 0))
/// ```
sealed class SUSizeValue {
  const SUSizeValue();

  /// A fixed size in logical pixels.
  const factory SUSizeValue.points(double points) = SUPoints;

  /// Fill the parent (`double.infinity`).
  static const SUSizeValue fill = SUFill._();

  /// Fit the content (no fixed size).
  static const SUSizeValue wrap = SUWrap._();

  /// The fixed size in logical pixels; null for [fill] and [wrap].
  double? get points;

  /// For a width or height: the points, `double.infinity` for [fill], null for [wrap].
  double? get dimension;

  bool get isFill => this is SUFill;
  bool get isWrap => this is SUWrap;
}

/// A fixed size in logical pixels.
final class SUPoints extends SUSizeValue {
  const SUPoints(this.value);

  final double value;

  @override
  double get points => value;

  @override
  double get dimension => value;

  @override
  bool operator ==(Object other) => other is SUPoints && other.value == value;

  @override
  int get hashCode => value.hashCode;

  @override
  String toString() => 'SUSizeValue.points($value)';
}

/// Fill the parent.
final class SUFill extends SUSizeValue {
  const SUFill._();

  @override
  double? get points => null;

  @override
  double get dimension => double.infinity;

  @override
  String toString() => 'SUSizeValue.fill';
}

/// Fit the content.
final class SUWrap extends SUSizeValue {
  const SUWrap._();

  @override
  double? get points => null;

  @override
  double? get dimension => null;

  @override
  String toString() => 'SUSizeValue.wrap';
}

/// A scale key (SPEC.md section 1): how an image fits its frame.
enum SUScaleValue {
  fit(BoxFit.contain),
  fill(BoxFit.cover),
  stretch(BoxFit.fill),
  center(BoxFit.none);

  const SUScaleValue(this.boxFit);

  /// For `Image(fit:)`: contain, cover, fill or none.
  final BoxFit boxFit;

  /// The value for a payload's `"fit"`, `"fill"`, `"stretch"` or `"center"`; null for anything else.
  static SUScaleValue? parse(Object? raw) {
    for (final value in values) {
      if (value.name == raw) return value;
    }
    return null;
  }
}
