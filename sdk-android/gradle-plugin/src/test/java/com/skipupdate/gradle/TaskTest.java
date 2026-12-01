package com.skipupdate.gradle;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

public class TaskTest {
    private static Map<String, Object> payload(String environment, Map<String, Object> keys) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schema", new Json.Num("1"));
        payload.put("environment", environment);
        payload.put("keys", keys);
        return payload;
    }

    private static Map<String, Object> text(String value) {
        return Map.of("type", "text", "value", Map.of("en", value));
    }

    @Test
    public void releaseBuildsHaveLiveValuesAndTestOnesForNewKeys() {
        Map<String, Object> test = payload("test", Map.of("TITLE", text("Test title"), "NEW", text("New"), "ALSO_NEW", text("Also")));
        Map<String, Object> live = payload("live", Map.of("TITLE", text("Live title"), "OLD", text("Only on Live")));
        List<String> notOnLive = new ArrayList<>();
        Map<String, Object> values = SkipUpdateTask.releaseValues(live, test, notOnLive);
        assertEquals("live", values.get("environment"));
        Map<?, ?> keys = (Map<?, ?>) values.get("keys");
        assertEquals(text("Live title"), keys.get("TITLE"));
        assertEquals(text("New"), keys.get("NEW"));
        assertEquals(text("Only on Live"), keys.get("OLD"));
        assertEquals(List.of("ALSO_NEW", "NEW"), notOnLive);
    }

    @Test
    public void releaseBuildsWithNothingOnLiveHaveTestValues() {
        Map<String, Object> test = payload("test", Map.of("TITLE", text("Test title")));
        assertSame(test, SkipUpdateTask.releaseValues(null, test, new ArrayList<>()));
    }

    @Test
    public void newKeysFromTheMcpServerAreAddedWhenTestDoesNotHaveThem() {
        Map<String, Object> test = payload("test", Map.of("TITLE", text("Test title")));
        Map<String, Object> file = Map.of("keys", Map.of("TITLE", text("Older"), "PAY_BUTTON", text("Pay"), "BACK", text("Back")));
        List<String> added = new ArrayList<>();
        Map<String, Object> values = SkipUpdateTask.withNewKeys(test, file, added);
        assertEquals(List.of("BACK", "PAY_BUTTON"), added);
        assertEquals("test", values.get("environment"));
        Map<?, ?> keys = (Map<?, ?>) values.get("keys");
        assertEquals(text("Test title"), keys.get("TITLE")); // Test wins: it's published
        assertEquals(text("Pay"), keys.get("PAY_BUTTON"));
        assertEquals(text("Test title"), ((Map<?, ?>) test.get("keys")).get("TITLE"));
        assertEquals(1, ((Map<?, ?>) test.get("keys")).size()); // not changed
    }

    @Test
    public void newKeysWhenNothingIsPublished() {
        Map<String, Object> file = Map.of("defaultLanguage", "de", "keys", Map.of("PAY_BUTTON", text("Pay")));
        Map<String, Object> values = SkipUpdateTask.withNewKeys(null, file, new ArrayList<>());
        assertEquals("de", values.get("defaultLanguage"));
        assertEquals(Map.of("PAY_BUTTON", text("Pay")), values.get("keys"));
        assertEquals(null, SkipUpdateTask.withNewKeys(null, Map.of(), new ArrayList<>()));
    }

    @Test
    public void noNewKeysKeepsThePayload() {
        Map<String, Object> test = payload("test", Map.of("TITLE", text("Test title")));
        assertSame(test, SkipUpdateTask.withNewKeys(test, Map.of(), new ArrayList<>()));
        assertSame(test, SkipUpdateTask.withNewKeys(test, Map.of("keys", Map.of("TITLE", text("Older"))), new ArrayList<>()));
        assertSame(test, SkipUpdateTask.withNewKeys(test, Map.of("keys", Map.of("BAD", "not a key")), new ArrayList<>()));
    }

    @Test
    public void imageIdsOfBothModes() {
        Map<String, Object> keys = new LinkedHashMap<>();
        keys.put("BANNER", Map.of("type", "image", "value", Map.of("light", "b.png", "dark", "a.png")));
        keys.put("LOGO", Map.of("type", "image", "value", Map.of("light", "b.png")));
        keys.put("TITLE", text("a.png"));
        assertEquals(List.of("a.png", "b.png"), SkipUpdateTask.imageIds(payload("test", keys)));
    }
}
