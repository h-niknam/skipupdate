package com.skipupdate.gradle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import java.io.IOException;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class JsonTest {
    @Test
    public void writesLikeJsonStringify() throws IOException {
        // spec/generated/su-defaults.json is JSON.stringify(…, null, 2) output: parsing and writing it changes nothing.
        String text = Files.readString(KotlinCodeTest.spec("generated/su-defaults.json"));
        assertEquals(text, Json.write(Json.parse(text)) + "\n");
    }

    @Test
    public void numbersLikeJavaScript() {
        // Each pair: JSON text, then what JSON.stringify(JSON.parse(text)) writes.
        String[][] cases = {{"1", "1"}, {"1.0", "1"}, {"-2.50", "-2.5"}, {"0.1", "0.1"}, {"1e21", "1e+21"}, {"1e20", "100000000000000000000"},
            {"123456789012345678901", "123456789012345680000"}, {"0.000001", "0.000001"}, {"1e-7", "1e-7"}, {"1.5e-7", "1.5e-7"},
            {"-0", "0"}, {"0.30000000000000004", "0.30000000000000004"}, {"16", "16"}, {"1E3", "1000"}, {"2.5E+25", "2.5e+25"}};
        for (String[] c : cases) assertEquals(c[0], c[1], Json.write(Json.parse(c[0])));
        assertEquals(new Json.Num("1"), new Json.Num("1.00"));
    }

    @Test
    public void stringsEscapeLikeJavaScript() {
        assertEquals("\"a\\\"b\\\\c\\n\\u0001\\u001f é \u2028 \\ud800\"", Json.quote("a\"b\\c\n\u0001\u001f é \u2028 \ud800"));
        assertEquals("\"\ud83d\ude00\"", Json.quote("\ud83d\ude00"));
        assertEquals("x\u00e9\ud83d\ude00/", Json.parse("\"x\\u00e9\\ud83d\\ude00\\/\""));
    }

    @Test
    public void emptyThingsAndOrder() {
        Object value = Json.parse("{\"b\": {}, \"a\": [], \"c\": null, \"d\": true}");
        assertEquals(List.of("b", "a", "c", "d"), List.copyOf(((Map<?, ?>) value).keySet()));
        assertEquals("{\n  \"b\": {},\n  \"a\": [],\n  \"c\": null,\n  \"d\": true\n}", Json.write(value));
    }

    @Test
    public void rejectsWhatIsNotJson() {
        for (String bad : List.of("", "<html>", "{\"a\": 1,}", "[1 2]", "\"open", "{\"a\": 01}", "nul", "1 2")) {
            assertThrows(bad, IllegalArgumentException.class, () -> Json.parse(bad));
        }
    }
}
