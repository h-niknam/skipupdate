// Languages, placeholders and plurals (SPEC.md sections 1 and 7).

/// "pt-BR" → "pt".
String baseLanguage(String tag) => tag.replaceAll('_', '-').split('-').first;

/// The first wanted tag that is available: the full tag (`pt-BR`) first, then its base language (`pt`).
/// Returns the available list's spelling.
String? matchLanguage(Iterable<String> wanted, List<String> available) {
  String? find(String tag) {
    final lower = tag.toLowerCase();
    for (final candidate in available) {
      if (candidate.toLowerCase() == lower) return candidate;
    }
    return null;
  }

  for (final tag in wanted) {
    final normalized = tag.replaceAll('_', '-');
    final found = find(normalized) ?? find(baseLanguage(normalized));
    if (found != null) return found;
  }
  return null;
}

final _placeholder = RegExp(r'\{\{|\}\}|\{([A-Za-z_][A-Za-z0-9_]*)\}');

/// Fills `{name}` placeholders from [args]. `{{` and `}}` are a literal `{` and `}`.
/// Placeholders without a value stay as written, so a missing argument is visible.
String formatText(String text, Map<String, Object?>? args) {
  if (!text.contains('{') && !text.contains('}')) return text;
  return text.replaceAllMapped(_placeholder, (match) {
    final name = match.group(1);
    if (name == null) return match.group(0)!.substring(0, 1); // "{{" → "{", "}}" → "}"
    final value = args?[name];
    return value == null ? match.group(0)! : '$value';
  });
}

/// The CLDR plural category for a whole number: the table in SPEC.md section 7 (the same as the iOS SDK).
String pluralCategory(String language, int count) {
  final n = count.abs();
  final n10 = n % 10;
  final n100 = n % 100;
  switch (baseLanguage(language).toLowerCase()) {
    case 'ja' || 'zh' || 'ko' || 'th' || 'vi' || 'id' || 'ms':
      return 'other';
    case 'fr' || 'pt' || 'fa' || 'hi':
      return n <= 1 ? 'one' : 'other';
    case 'ru' || 'uk' || 'be':
      if (n10 == 1 && n100 != 11) return 'one';
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'few';
      return 'many';
    case 'pl':
      if (n == 1) return 'one';
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return 'few';
      return 'many';
    case 'cs' || 'sk':
      return n == 1 ? 'one' : (n >= 2 && n <= 4) ? 'few' : 'other';
    case 'ar':
      if (n == 0) return 'zero';
      if (n == 1) return 'one';
      if (n == 2) return 'two';
      if (n100 >= 3 && n100 <= 10) return 'few';
      if (n100 >= 11 && n100 <= 99) return 'many';
      return 'other';
    case 'he':
      return n == 1 ? 'one' : n == 2 ? 'two' : 'other';
    default:
      return n == 1 ? 'one' : 'other';
  }
}
