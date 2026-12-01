// Plural categories (SPEC.md section 7). Hermes, React Native's JavaScript engine, has no Intl.PluralRules, so the
// SDK uses the table of section 7 (the iOS SDK's) unless the engine has it (JSC, the web, or a polyfill).

const rulesByLanguage = new Map<string, { select(count: number): string } | null>();

const baseLanguage = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();

/** The CLDR category for a whole number, from the table in SPEC.md section 7. Fractions are "other". */
export function tableCategory(language: string, count: number): string {
  const n = Math.abs(count);
  if (!Number.isInteger(n)) return "other";
  const n10 = n % 10;
  const n100 = n % 100;
  switch (baseLanguage(language)) {
    case "ja": case "zh": case "ko": case "th": case "vi": case "id": case "ms":
      return "other";
    case "fr": case "pt": case "fa": case "hi":
      return n <= 1 ? "one" : "other";
    case "ru": case "uk": case "be":
      if (n10 === 1 && n100 !== 11) return "one";
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "few";
      return "many";
    case "pl":
      if (n === 1) return "one";
      if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return "few";
      return "many";
    case "cs": case "sk":
      return n === 1 ? "one" : n >= 2 && n <= 4 ? "few" : "other";
    case "ar":
      if (n === 0) return "zero";
      if (n === 1) return "one";
      if (n === 2) return "two";
      if (n100 >= 3 && n100 <= 10) return "few";
      if (n100 >= 11 && n100 <= 99) return "many";
      return "other";
    case "he":
      return n === 1 ? "one" : n === 2 ? "two" : "other";
    default:
      return n === 1 ? "one" : "other";
  }
}

/** Intl.PluralRules when the engine has it, else the table. */
export function pluralCategory(language: string, count: number): string {
  if (!rulesByLanguage.has(language)) {
    let made: { select(count: number): string } | null = null;
    try {
      const PluralRules = (globalThis as any).Intl?.PluralRules;
      if (typeof PluralRules === "function") made = new PluralRules(language);
    } catch {} // a tag it doesn't know
    rulesByLanguage.set(language, made);
  }
  const rules = rulesByLanguage.get(language);
  try {
    if (rules) return rules.select(count);
  } catch {}
  return tableCategory(language, count);
}

/** For tests: forget the cached Intl.PluralRules, so a test can take Intl away. */
export function resetPluralRules(): void {
  rulesByLanguage.clear();
}
