// The Dart parts of the SkipUpdate CLI (cli/skipupdate.mjs), for `dart run skipupdate`: SUString, SUColor, … and the
// built-in values, written exactly like the CLI writes them. Plain Dart: it runs on the Dart VM, without Flutter.
//
// Payloads are JSON as jsonDecode reads it (maps keep their order). Numbers are written the way JavaScript writes
// them (1.0 is "1"), so the files come out byte for byte like the CLI's.

const _groups = [
  ('text', 'SUString'), ('string', 'SUConst'), ('url', 'SUURL'), ('bool', 'SUBool'), ('int', 'SUInt'),
  ('float', 'SUFloat'), ('color', 'SUColor'), ('size', 'SUSize'), ('scale', 'SUScale'), ('enum', 'SUEnum'),
  ('image', 'SUImage'),
];

// ---------- JavaScript's way of writing values ----------

const _maxSafeInteger = 9007199254740992; // 2^53: JavaScript numbers are doubles

/// A number as JavaScript writes it (`String(n)`, JSON.stringify): 1.0 is "1", -0.0 is "0", integers past 2^53 round
/// like doubles. Infinity and NaN, which JSON can't hold, are "null", as JSON.stringify writes them.
String jsNumber(num value) {
  if (value is int && value >= -_maxSafeInteger && value <= _maxSafeInteger) return '$value';
  final number = value.toDouble();
  if (!number.isFinite) return 'null';
  if (number == 0) return '0';
  // Dart writes doubles like JavaScript, except that whole numbers get ".0".
  final text = '$number';
  return text.endsWith('.0') ? text.substring(0, text.length - 2) : text;
}

/// A value as JavaScript's `String(value)` writes it.
String jsString(Object? value) => switch (value) {
      null => 'null',
      String() => value,
      num() => jsNumber(value),
      bool() => '$value',
      List() => value.map((item) => item == null ? '' : jsString(item)).join(','),
      _ => '[object Object]',
    };

/// JavaScript's idea of true: not null, false, 0, NaN or "".
bool truthy(Object? value) => value != null && value != false && value != 0 && value != '' && !(value is double && value.isNaN);

/// Like JavaScript's trim(), which (unlike Dart's) keeps U+0085.
String jsTrim(String text) => text.replaceAll(RegExp(r'^\s+|\s+$'), '');

/// JSON.stringify(value), or JSON.stringify(value, null, 2) when [pretty].
String stringify(Object? value, {bool pretty = false}) {
  final out = StringBuffer();
  void write(Object? value, String indent) {
    final inner = pretty ? '$indent  ' : '';
    final open = pretty ? '\n$inner' : '';
    final comma = pretty ? ',\n$inner' : ',';
    final close = pretty ? '\n$indent' : '';
    switch (value) {
      case null:
        out.write('null');
      case String():
        out.write(_jsonString(value));
      case num():
        out.write(jsNumber(value));
      case bool():
        out.write('$value');
      case List() when value.isEmpty:
        out.write('[]');
      case List():
        out.write('[$open');
        for (var i = 0; i < value.length; i++) {
          if (i > 0) out.write(comma);
          write(value[i], inner);
        }
        out.write('$close]');
      case Map() when value.isEmpty:
        out.write('{}');
      case Map():
        out.write('{$open');
        var first = true;
        value.forEach((name, item) {
          if (!first) out.write(comma);
          first = false;
          out.write('${_jsonString('$name')}:${pretty ? ' ' : ''}');
          write(item, inner);
        });
        out.write('$close}');
      default:
        throw ArgumentError.value(value, 'value', 'not JSON');
    }
  }

  write(value, '');
  return out.toString();
}

/// A JSON string like JSON.stringify writes it: control characters and lone surrogates escaped, the rest as is.
String _jsonString(String text) {
  final out = StringBuffer('"');
  for (var i = 0; i < text.length; i++) {
    final unit = text.codeUnitAt(i);
    final lone = (unit & 0xFC00) == 0xD800
        ? i + 1 >= text.length || (text.codeUnitAt(i + 1) & 0xFC00) != 0xDC00
        : (unit & 0xFC00) == 0xDC00 && (i == 0 || (text.codeUnitAt(i - 1) & 0xFC00) != 0xD800);
    out.write(switch (unit) {
      0x22 => r'\"',
      0x5C => r'\\',
      0x08 => r'\b',
      0x0C => r'\f',
      0x0A => r'\n',
      0x0D => r'\r',
      0x09 => r'\t',
      _ when unit < 0x20 || lone => '\\u${unit.toRadixString(16).padLeft(4, '0')}',
      _ => text[i],
    });
  }
  out.write('"');
  return out.toString();
}

// ---------- helpers shared by all languages ----------

/// The entries of a JSON object, or of an array by index (JavaScript's Object.entries).
Iterable<(String, Object?)> _entries(Object? value) sync* {
  if (value is Map) {
    for (final MapEntry(:key, :value) in value.entries) {
      yield ('$key', value);
    }
  } else if (value is List) {
    for (var i = 0; i < value.length; i++) {
      yield ('$i', value[i]);
    }
  }
}

/// Placeholders in order of first appearance, default language first. `count` is left out for plural keys.
List<String> placeholders(Map<String, Object?> key, Object? defaultLanguage) {
  final texts = <String>[];
  void add(Object? value) {
    if (value is String) {
      texts.add(value);
    } else {
      for (final (_, form) in _entries(value)) {
        if (form is String) texts.add(form);
      }
    }
  }

  final value = key['value'];
  if (value is Map && defaultLanguage is String) add(value[defaultLanguage]);
  for (final (language, text) in _entries(value)) {
    if (language != defaultLanguage) add(text);
  }
  final names = <String>[];
  for (final text in texts) {
    for (final match in RegExp(r'\{([A-Za-z_][A-Za-z0-9_]*)\}').allMatches(text.replaceAll(RegExp(r'\{\{|\}\}'), ''))) {
      final name = match[1]!;
      if (truthy(key['plural']) && name == 'count') continue;
      if (!names.contains(name)) names.add(name);
    }
  }
  return names;
}

String pascalCase(String keyName) => keyName
    .toLowerCase()
    .split('_')
    .where((part) => part.isNotEmpty)
    .map((part) => part[0].toUpperCase() + part.substring(1))
    .join();

String _camelCase(String option) {
  final parts = option.split('_').where((part) => part.isNotEmpty).toList();
  return [for (var i = 0; i < parts.length; i++) i == 0 ? parts[i] : parts[i][0].toUpperCase() + parts[i].substring(1)]
      .join();
}

String oneLine(Object? text) => jsTrim(jsString(text ?? '').replaceAll(RegExp(r'\s+'), ' '));

/// The keys of a payload sorted by name, each with its `name` first (JavaScript's `{ name, ...key }`).
List<Map<String, Object?>> sortedKeys(Map<String, Object?> payload) {
  final keys = payload['keys'];
  if (keys is! Map) return const [];
  final names = [for (final name in keys.keys) '$name']..sort();
  return [
    for (final name in names) {'name': name, ...?(keys[name] is Map ? Map<String, Object?>.from(keys[name] as Map) : null)},
  ];
}

/// The built-in values: the payload without CLI-only metadata, keys sorted (the CLI's defaults file, read back).
Map<String, Object?> defaultsOf(Map<String, Object?> payload) {
  final keys = <String, Object?>{};
  for (final key in sortedKeys(payload)) {
    keys[jsString(key['name'])] = {...key}
      ..remove('name')
      ..remove('description')
      ..remove('tags');
  }
  return {...payload, 'keys': keys};
}

/// One defaults payload, or one per platform when they differ (Flutter picks its own at start).
Map<String, Object?> platformDefaults(List<(String, Map<String, Object?>)> fetched) {
  final files = [for (final (platform, payload) in fetched) (platform, defaultsOf(payload))];
  final first = stringify(files.first.$2);
  return files.every((file) => stringify(file.$2) == first) ? files.first.$2 : {for (final (platform, file) in files) platform: file};
}

// ---------- Dart (Flutter) ----------

// Reserved words, built-in identifiers and async words: not usable as parameter or enum value names.
const _dartWords = {
  'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends', 'extension', 'external',
  'factory', 'false', 'final', 'finally', 'for', 'Function', 'get', 'hide', 'if', 'implements', 'import', 'in',
  'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'of', 'on', 'operator', 'part', 'required', 'rethrow',
  'return', 'sealed', 'set', 'show', 'static', 'super', 'switch', 'sync', 'this', 'throw', 'true', 'try', 'type',
  'typedef', 'var', 'void', 'when', 'while', 'with', 'yield',
};

// Members every Dart enum has, plus the generated `raw`.
const _dartEnumMembers = {'values', 'index', 'name', 'raw', 'hashCode', 'runtimeType', 'toString', 'noSuchMethod'};

// Type names an enum's name must not take: dart:core, the SDK's exports and the generated classes.
final _dartTypes = {
  'Object', 'String', 'Map', 'List', 'Set', 'Iterable', 'Iterator', 'Future', 'Stream', 'Function', 'Type', 'Enum',
  'Record', 'Null', 'Never', 'Duration', 'DateTime', 'Uri', 'Error', 'Exception', 'Symbol', 'Pattern', 'RegExp',
  'Match', 'Comparable', 'Sink', 'Runes', 'BigInt', 'Invocation', 'Expando', 'StackTrace', 'StringBuffer', 'Finalizer',
  'WeakReference', 'SU', 'SUAppearance', 'SUClientKey', 'SUColorValue', 'SUFill', 'SUImageProvider', 'SUImageValue',
  'SUImageView', 'SUMemoryStorage', 'SUPoints', 'SUScaleValue', 'SUSharedPreferencesStorage', 'SUSizeValue',
  'SUStorage', 'SUWrap', 'SkipUpdateScope', for (final (_, object) in _groups) object,
};

String _dartName(String name) => _dartWords.contains(name) ? '${name}_' : name;

String _dartEnumType(String keyName) {
  final name = pascalCase(keyName);
  return _dartTypes.contains(name) ? '${name}Value' : name;
}

String _dartOption(String option) {
  final name = _camelCase(option);
  return _dartWords.contains(name) || _dartEnumMembers.contains(name) ? '${name}_' : name;
}

/// A single-quoted Dart string. `$` is escaped, so nothing is interpolated.
String dartString(Object? text) {
  final escaped = jsString(text)
      .replaceAll(r'\', r'\\')
      .replaceAll("'", r"\'")
      .replaceAll(r'$', r'\$')
      .replaceAll('\n', r'\n')
      .replaceAll('\r', r'\r')
      .replaceAll('\t', r'\t')
      .replaceAllMapped(RegExp(r'[\u0000-\u001f\u007f  ]'), (c) => '\\u{${c[0]!.codeUnitAt(0).toRadixString(16)}}');
  return "'$escaped'";
}

/// A JSON value as a Dart literal, laid out like JSON.stringify(value, null, 2), with trailing commas.
String dartLiteral(Object? value, [String indent = '']) {
  final inner = '$indent  ';
  return switch (value) {
    null => 'null',
    String() => dartString(value),
    num() => jsNumber(value),
    bool() => '$value',
    List() when value.isEmpty => '[]',
    List() => '[\n${value.map((item) => '$inner${dartLiteral(item, inner)},').join('\n')}\n$indent]',
    Map() when value.isEmpty => '{}',
    Map() => '{\n${value.entries.map((e) => '$inner${dartString(e.key)}: ${dartLiteral(e.value, inner)},').join('\n')}\n$indent}',
    _ => throw ArgumentError.value(value, 'value', 'not JSON'),
  };
}

/// What SUString, SUColor, … read through in su.dart: before SkipUpdate starts, the built-in values.
const dartReads = [
  '/// What SUString, SUColor, … read through. Before SkipUpdate starts (in widget tests and previews, where your app',
  "/// doesn't run), they read the values above.",
  'final SUValues _su = SU.builtIn(suDefaults);',
  '',
];

String _dartMember(Map<String, Object?> key, Map<String, Object?> payload) {
  final lines = <String>[];
  final name = jsString(key['name']);
  if (truthy(key['description'])) lines.add('  /// ${oneLine(key['description'])}');
  if (truthy(key['deprecated'])) {
    lines.add('  @Deprecated(${dartString(oneLine('Deprecated in SkipUpdate. ${jsString(key['description'] ?? '')}'))})');
  }
  final k = dartString(key['name']);
  void getter(String type, String call) => lines.add('  static $type get $name => _su.$call($k);');
  switch (key['type']) {
    case 'text':
      final names = placeholders(key, payload['defaultLanguage']);
      final params = names.map((n) => 'required String ${_dartName(n)}');
      final args = names.isNotEmpty ? ', {${names.map((n) => '${dartString(n)}: ${_dartName(n)}').join(', ')}}' : '';
      if (truthy(key['plural'])) {
        lines.add('  static String $name({${['required int count', ...params].join(', ')}}) => _su.plural($k, count$args);');
      } else if (names.isNotEmpty) {
        lines.add('  static String $name({${params.join(', ')}}) => _su.string($k$args);');
      } else {
        getter('String', 'string');
      }
    case 'string':
      getter('String', 'constant');
    case 'url':
      getter('Uri?', 'url');
    case 'bool':
      getter('bool', 'boolean');
    case 'int':
      getter('int', 'integer');
    case 'float':
      getter('double', 'float');
    case 'color':
      getter('SUColorValue', 'color');
    case 'size':
      getter('SUSizeValue', 'size');
    case 'scale':
      getter('SUScaleValue', 'scale');
    case 'image':
      getter('SUImageValue', 'image');
    case 'enum':
      final typeName = _dartEnumType(name);
      final fallback = _dartOption(jsString(key['value'] ?? _firstOption(key) ?? ''));
      lines.add('  static $typeName get $name {');
      lines.add('    final raw = _su.enumValue($k);');
      lines.add('    return $typeName.values.firstWhere((option) => option.raw == raw, orElse: () => $typeName.$fallback);');
      lines.add('  }');
  }
  return lines.join('\n');
}

List<Object?> _options(Map<String, Object?> key) => key['options'] is List ? key['options'] as List<Object?> : const [];

Object? _firstOption(Map<String, Object?> key) => _options(key).firstOrNull;

/// The option enums and SUString, SUColor, … for Dart: lines, each ending with "\n" when joined.
List<String> dartTypes(Map<String, Object?> payload) {
  final keys = sortedKeys(payload);
  final out = <String>[];
  for (final (type, object) in _groups) {
    final group = keys.where((key) => key['type'] == type).toList();
    if (type == 'enum') {
      for (final key in group) {
        final name = jsString(key['name']);
        final typeName = _dartEnumType(name);
        final options = _options(key);
        final values = [
          for (var i = 0; i < options.length; i++)
            '  ${_dartOption(jsString(options[i]))}(${dartString(options[i])})${i == options.length - 1 ? ';' : ','}',
        ];
        out.add('/// The options of SUEnum.$name.');
        out.addAll(['enum $typeName {', ...values, '', '  const $typeName(this.raw);', '', '  /// The option as SkipUpdate writes it.']);
        out.addAll(['  final String raw;', '}', '']);
      }
    }
    final members = group.map((key) => _dartMember(key, payload)).toList();
    out.addAll(['abstract final class $object {${members.isNotEmpty ? '\n${members.join('\n\n')}\n' : ''}}', '']);
  }
  return out;
}
