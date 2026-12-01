import XCTest
@testable import SkipUpdate

final class TextTests: XCTestCase {
    func testPlaceholders() {
        XCTAssertEqual(Text.format("Hi {name}!", ["name": "Sam"]), "Hi Sam!")
        XCTAssertEqual(Text.format("Привет, {name}!", ["name": "Сэм"]), "Привет, Сэм!")
        XCTAssertEqual(Text.format("{a}{b} and {a}", ["a": "1", "b": "2"]), "12 and 1")
        XCTAssertEqual(Text.format("{_x1} {x_2}", ["_x1": "u", "x_2": "v"]), "u v")
        XCTAssertEqual(Text.format("Hi {name}!", [:]), "Hi {name}!", "a missing argument stays visible")
        XCTAssertEqual(Text.format("{a}", ["a": "{b}", "b": "no"]), "{b}", "values are not expanded again")
        XCTAssertEqual(Text.format("No placeholders", ["a": "1"]), "No placeholders")
    }

    func testEscapedBraces() {
        XCTAssertEqual(Text.format("{{name}}", ["name": "Sam"]), "{name}")
        XCTAssertEqual(Text.format("{{{name}}}", ["name": "Sam"]), "{Sam}")
        XCTAssertEqual(Text.format("a {{ b }} c", [:]), "a { b } c")
        XCTAssertEqual(Text.format("}} {{", [:]), "} {")
        XCTAssertEqual(Text.format("{ name } {1x} {} { }", ["name": "Sam", "1x": "no"]), "{ name } {1x} {} { }", "not placeholders")
        XCTAssertEqual(Text.format("{name", ["name": "Sam"]), "{name")
        XCTAssertEqual(Text.format("lone } brace {", [:]), "lone } brace {")
    }

    func testPluralTable() {
        func check(_ language: String, _ expected: [Int: String], file: StaticString = #filePath, line: UInt = #line) {
            for (count, category) in expected {
                XCTAssertEqual(Text.pluralCategory(language, count), category, "\(language) \(count)", file: file, line: line)
            }
        }
        check("en", [0: "other", 1: "one", 2: "other", 5: "other", 21: "other"])
        check("de", [1: "one", 2: "other"])
        check("ja", [0: "other", 1: "other", 2: "other"])
        check("zh-Hans", [1: "other"])
        check("fr", [0: "one", 1: "one", 2: "other"])
        check("pt-BR", [0: "one", 1: "one", 2: "other"])
        check("ru", [0: "many", 1: "one", 2: "few", 3: "few", 4: "few", 5: "many", 10: "many", 11: "many", 12: "many",
                     14: "many", 21: "one", 22: "few", 25: "many", 101: "one", 111: "many", 112: "many", 122: "few"])
        check("uk", [1: "one", 3: "few", 5: "many", 11: "many"])
        check("be", [21: "one", 24: "few", 27: "many"])
        check("pl", [0: "many", 1: "one", 2: "few", 4: "few", 5: "many", 12: "many", 21: "many", 22: "few", 112: "many"])
        check("cs", [1: "one", 2: "few", 4: "few", 5: "other", 0: "other", 22: "other"])
        check("sk", [1: "one", 3: "few", 7: "other"])
        check("ar", [0: "zero", 1: "one", 2: "two", 3: "few", 10: "few", 11: "many", 99: "many", 100: "other",
                     101: "other", 102: "other", 103: "few", 111: "many", 1000: "other"])
        check("he", [1: "one", 2: "two", 3: "other", 0: "other"])
        check("en", [-1: "one", -2: "other"])
        XCTAssertEqual(Text.pluralCategory("ru", Int.min), "many", "no overflow")
    }

    func testLanguagePick() {
        let available = ["en", "de", "ru"]
        XCTAssertEqual(Text.pickLanguage(preferred: ["de-AT", "en-US"], available: available), "de", "base language")
        XCTAssertEqual(Text.pickLanguage(preferred: ["fr-FR", "ru"], available: available), "ru", "first one the app has")
        XCTAssertEqual(Text.pickLanguage(preferred: ["de_DE"], available: available), "de")
        XCTAssertEqual(Text.pickLanguage(preferred: ["EN"], available: available), "en")
        XCTAssertNil(Text.pickLanguage(preferred: ["fr", "es"], available: available))
        XCTAssertEqual(Text.pickLanguage(preferred: ["pt-BR"], available: ["pt", "pt-BR"]), "pt-BR", "full tag first")
        XCTAssertEqual(Text.pickLanguage(preferred: ["pt-PT"], available: ["pt-BR", "pt"]), "pt")
        XCTAssertEqual(Text.pickLanguage(preferred: ["zh-Hans-CN"], available: ["zh-Hans-CN", "zh"]), "zh-Hans-CN")
    }

    func testTranslationChain() {
        let value = JSONValue.object(["en": .string("E"), "pt": .string("P"), "pt-BR": .string("BR")])
        func text(_ language: String, _ defaultLanguage: String = "en") -> String? {
            Text.translation(value, chain: Text.chain([language, defaultLanguage]))?.value.string
        }
        XCTAssertEqual(text("pt-BR"), "BR")
        XCTAssertEqual(text("pt-PT"), "P", "base language")
        XCTAssertEqual(text("de"), "E", "default language")
        XCTAssertNil(text("de", "fr"))
        XCTAssertEqual(Text.chain(["pt-BR", "en", "en"]), ["pt-BR", "pt", "en"])
    }

    func testPluralTemplate() {
        let forms = JSONValue.object(["one": .string("{count} товар"), "few": .string("{count} товара"), "other": .string("{count} товара")])
        XCTAssertEqual(Text.template(forms, count: 1, language: "ru"), "{count} товар")
        XCTAssertEqual(Text.template(forms, count: 3, language: "ru"), "{count} товара")
        XCTAssertEqual(Text.template(forms, count: 5, language: "ru"), "{count} товара", "no many form: other")
        XCTAssertEqual(Text.template(forms, count: nil, language: "ru"), "{count} товара", "read without a count: other")
        XCTAssertEqual(Text.template(.string("plain"), count: 2, language: "en"), "plain")
        XCTAssertNil(Text.template(.number(1), count: 1, language: "en"))
    }
}
