package com.skipupdate.gradle;

import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.stream.Stream;
import org.gradle.api.DefaultTask;
import org.gradle.api.GradleException;
import org.gradle.api.file.DirectoryProperty;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.provider.Property;
import org.gradle.api.specs.Specs;
import org.gradle.api.tasks.Input;
import org.gradle.api.tasks.Internal;
import org.gradle.api.tasks.Optional;
import org.gradle.api.tasks.OutputDirectory;
import org.gradle.api.tasks.OutputFile;
import org.gradle.api.tasks.TaskAction;
import org.gradle.work.DisableCachingByDefault;

/**
 * One build variant's SkipUpdate files, made fresh on every build from what's published:
 *
 * <ul>
 *   <li>SU.kt: SUString, SUColor, … for every key on Test, so code can use keys as soon as they're on Test.</li>
 *   <li>assets/su-defaults.json and assets/su-assets: the values and images built into the app, for offline and the
 *       first launch. Debug builds get Test's; release builds get Live's, and Test's for keys not on Live yet.</li>
 *   <li>A manifest with the build's key (debug: Test, release: Live), which the SDK starts with by itself.</li>
 * </ul>
 *
 * Keys made by AI tools that aren't published yet come from su-new-keys.json next to build.gradle.kts (the SkipUpdate
 * MCP server writes it), so code can use them before they're on Test.
 */
@DisableCachingByDefault(because = "Downloads from the SkipUpdate server on every build, to get new keys and values")
public abstract class SkipUpdateTask extends DefaultTask {
    /** The SkipUpdate MCP server's list of keys that aren't published yet, in the module's folder. */
    static final String NEW_KEYS_FILE = "su-new-keys.json";

    @Input
    @Optional
    public abstract Property<String> getTestKey();

    @Input
    @Optional
    public abstract Property<String> getLiveKey();

    /** True for builds people get (not debuggable): they start with the Live key and have Live's values built in. */
    @Input
    public abstract Property<Boolean> getReleaseBuild();

    /** An app module (com.android.application): it also gets the defaults, images and the key. A library: only SU.kt. */
    @Input
    public abstract Property<Boolean> getAppModule();

    @Input
    public abstract Property<String> getPackageName();

    @Input
    public abstract Property<Boolean> getAutoStart();

    /** versionName and versionCode, so the built-in values follow version rules. */
    @Input
    public abstract Property<String> getAppVersion();

    @Input
    public abstract Property<String> getAppBuild();

    @Input
    public abstract Property<Boolean> getOffline();

    /** The last downloads, kept for offline builds: .gradle/skipupdate in the project's root folder. */
    @Internal
    public abstract DirectoryProperty getCacheDir();

    /** The module's folder, to find files the CLI made before (they'd clash with these). */
    @Internal
    public abstract DirectoryProperty getModuleDir();

    @OutputDirectory
    public abstract DirectoryProperty getKotlinDir();

    @OutputDirectory
    @Optional
    public abstract DirectoryProperty getAssetsDir();

    @OutputFile
    @Optional
    public abstract RegularFileProperty getManifestFile();

    public SkipUpdateTask() {
        // Never up to date: the point is to pick up new keys. When nothing changed, the files come out the same, so the
        // compile tasks after it stay up to date.
        getOutputs().upToDateWhen(Specs.satisfyNone());
    }

    @TaskAction
    public void run() {
        try {
            make();
        } catch (Server.Problem problem) {
            throw new GradleException("SkipUpdate: " + problem.getMessage().replaceFirst("^SkipUpdate ", ""));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private void make() throws IOException {
        boolean app = getAppModule().get();
        boolean release = app && getReleaseBuild().get();
        boolean offline = getOffline().get();
        Path cache = getCacheDir().get().getAsFile().toPath();
        String packageName = getPackageName().get();
        rejectCliFiles(packageName, app);

        Server.Key testKey = key(getTestKey().getOrNull(), "testKey", false);
        Server.Key liveKey = release ? key(getLiveKey().getOrNull(), "liveKey", true) : null;
        String version = safe(getAppVersion().get(), "0.0.0");
        String build = safe(getAppBuild().get(), "0");

        Server.Download test = Server.payload(testKey, version, build, cache, offline);
        note(test, "Test");
        Map<String, Object> newKeys = newKeys();
        Map<String, Object> code = withNewKeys(test.payload, newKeys, new ArrayList<>());
        if (code == null) {
            getLogger().warn("SkipUpdate: nothing is published to Test yet, so SUString and the others have no keys. "
                + "In the SkipUpdate panel, add a key, press Publish and pick Test, then build again.");
            code = new LinkedHashMap<>(Map.of("schema", new Json.Num("1"), "keys", new LinkedHashMap<>()));
        }
        Map<String, byte[]> kotlin = new LinkedHashMap<>();
        kotlin.put(packageName.replace('.', '/') + "/SU.kt", KotlinCode.generate(code, packageName, KotlinCode.HEADER).getBytes(StandardCharsets.UTF_8));
        if (!app) {
            sync(getKotlinDir().get().getAsFile().toPath(), kotlin);
            return;
        }

        // The values built into the app.
        Map<String, Object> builtIn = test.payload;
        Server.Key imagesFrom = testKey;
        if (release) {
            Server.Download live = Server.payload(liveKey, version, build, cache, offline);
            note(live, "Live");
            List<String> notOnLive = new ArrayList<>();
            builtIn = releaseValues(live.payload, test.payload, notOnLive);
            imagesFrom = liveKey;
            if (live.payload == null && test.payload != null) {
                getLogger().warn("SkipUpdate: nothing is published to Live yet, so this release build has Test's values built in. "
                    + "Publish to Live before you ship it.");
            } else if (!notOnLive.isEmpty()) {
                getLogger().warn("SkipUpdate: " + String.join(", ", notOnLive) + (notOnLive.size() == 1 ? " isn't" : " aren't")
                    + " on Live yet, so this release build has the Test value built in. Publish to Live before you ship it.");
            }
        }
        List<String> unpublished = new ArrayList<>();
        builtIn = withNewKeys(builtIn, newKeys, unpublished);
        if (release && !unpublished.isEmpty()) {
            boolean one = unpublished.size() == 1;
            getLogger().warn("SkipUpdate: " + String.join(", ", unpublished) + (one ? " isn't" : " aren't") + " published yet (from "
                + NEW_KEYS_FILE + "), so this release build has " + (one ? "its" : "their") + " current value built in. Publish "
                + (one ? "it" : "them") + " to Test and Live before you ship it.");
        }
        // Debug builds also get the values as code, for Android Studio's previews and JVM tests (KotlinCode.builtInFile).
        if (!release && builtIn != null) {
            kotlin.put(KotlinCode.BUILT_IN_FILE, KotlinCode.builtInFile(builtIn).getBytes(StandardCharsets.UTF_8));
        }
        sync(getKotlinDir().get().getAsFile().toPath(), kotlin);
        Map<String, byte[]> assets = new LinkedHashMap<>();
        if (builtIn != null) {
            assets.put("su-defaults.json", KotlinCode.defaultsFile(builtIn).getBytes(StandardCharsets.UTF_8));
            List<String> missing = new ArrayList<>();
            for (String id : imageIds(builtIn)) {
                byte[] image = Server.asset(imagesFrom.base, id, cache, offline);
                if (image == null) missing.add(id);
                else assets.put("su-assets/" + id, image);
            }
            if (!missing.isEmpty()) {
                getLogger().warn("SkipUpdate: couldn't download " + missing.size() + (missing.size() == 1 ? " image" : " images")
                    + ", so the app loads " + (missing.size() == 1 ? "it" : "them") + " from the server when it shows " + (missing.size() == 1 ? "it." : "them."));
            }
        }
        sync(getAssetsDir().get().getAsFile().toPath(), assets);
        writeManifest(release ? liveKey : testKey, release ? getLiveKey().get() : getTestKey().get());
    }

    private Server.Key key(String text, String name, boolean live) {
        String where = " Copy it from the SkipUpdate panel (Settings → Keys for your apps) into app/build.gradle.kts:\n"
            + "    skipupdate {\n        testKey = \"https://su_test_…\"\n        liveKey = \"https://su_live_…\"\n    }";
        if (text == null || text.isBlank()) {
            throw new Server.Problem((live ? "release builds need your liveKey." : "add your testKey.") + where);
        }
        Server.Key key = Server.Key.parse(text);
        if (key == null) throw new Server.Problem(name + " isn't a SkipUpdate key: they look like https://su_test_…@skipupdate.com." + where);
        if (key.live() != live) {
            throw new Server.Problem(name + " is your " + key.environment() + " key. Put the " + (live ? "Live" : "Test")
                + " key there (they're the other way round)." + where);
        }
        return key;
    }

    private void note(Server.Download download, String environment) {
        if (download.offlineReason != null) {
            getLogger().warn("SkipUpdate: " + download.offlineReason + ", so this build uses your " + environment + " keys from the last download.");
        }
    }

    /**
     * What a release build has built in: Live's values, and Test's for keys that aren't on Live yet (their names go
     * into [notOnLive]), since the code uses every key on Test. Test's alone when nothing is on Live.
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> releaseValues(Map<String, Object> live, Map<String, Object> test, List<String> notOnLive) {
        if (live == null) return test;
        if (test == null) return live;
        Map<String, Object> keys = new LinkedHashMap<>((Map<String, Object>) live.get("keys"));
        for (Map.Entry<String, Object> key : ((Map<String, Object>) test.get("keys")).entrySet()) {
            if (keys.containsKey(key.getKey())) continue;
            keys.put(key.getKey(), key.getValue());
            notOnLive.add(key.getKey());
        }
        notOnLive.sort(null);
        Map<String, Object> values = new LinkedHashMap<>(live);
        values.put("keys", keys);
        return values;
    }

    /** su-new-keys.json from the module's folder, or an empty map: no file, or not one the MCP server wrote. */
    @SuppressWarnings("unchecked")
    private Map<String, Object> newKeys() throws IOException {
        File module = getModuleDir().get().getAsFile();
        Path file = module.toPath().resolve(NEW_KEYS_FILE);
        if (!Files.isRegularFile(file)) return Map.of();
        try {
            Object parsed = Json.parse(Files.readString(file, StandardCharsets.UTF_8));
            if (parsed instanceof Map && ((Map<String, Object>) parsed).get("keys") instanceof Map) return (Map<String, Object>) parsed;
        } catch (IllegalArgumentException e) {
            // Said below.
        }
        getLogger().warn("SkipUpdate: " + module.getName() + "/" + NEW_KEYS_FILE + " isn't what the SkipUpdate MCP server writes, so this "
            + "build skips it. Ask your AI tool to call generate_code, or delete the file.");
        return Map.of();
    }

    /**
     * [payload] plus the keys from su-new-keys.json it doesn't have (their names, sorted, go into [added]): the code
     * and the built-in values have keys made by AI tools before they're published. Just those keys when [payload] is
     * null, and [payload] itself when nothing is added.
     */
    @SuppressWarnings("unchecked")
    static Map<String, Object> withNewKeys(Map<String, Object> payload, Map<String, Object> newKeys, List<String> added) {
        Object extra = newKeys.get("keys");
        if (!(extra instanceof Map)) return payload;
        Map<String, Object> keys = new LinkedHashMap<>(payload != null ? (Map<String, Object>) payload.get("keys") : Map.of());
        for (Map.Entry<String, Object> key : ((Map<String, Object>) extra).entrySet()) {
            if (keys.containsKey(key.getKey()) || !(key.getValue() instanceof Map)) continue;
            keys.put(key.getKey(), key.getValue());
            added.add(key.getKey());
        }
        if (added.isEmpty()) return payload;
        added.sort(null);
        Map<String, Object> result = new LinkedHashMap<>();
        if (payload != null) {
            result.putAll(payload);
        } else {
            result.put("schema", new Json.Num("1"));
            if (newKeys.get("defaultLanguage") instanceof String) result.put("defaultLanguage", newKeys.get("defaultLanguage"));
        }
        result.put("keys", keys);
        return result;
    }

    /** The asset ids of every image key (light and dark), sorted. */
    @SuppressWarnings("unchecked")
    static List<String> imageIds(Map<String, Object> payload) {
        TreeSet<String> ids = new TreeSet<>();
        for (Object key : ((Map<String, Object>) payload.get("keys")).values()) {
            if (!(key instanceof Map) || !"image".equals(((Map<String, Object>) key).get("type"))) continue;
            Object value = ((Map<String, Object>) key).get("value");
            if (!(value instanceof Map)) continue;
            for (String mode : List.of("light", "dark")) {
                Object id = ((Map<String, Object>) value).get(mode);
                if (id instanceof String && !((String) id).isEmpty()) ids.add((String) id);
            }
        }
        return new ArrayList<>(ids);
    }

    private void writeManifest(Server.Key key, String clientKey) throws IOException {
        StringBuilder xml = new StringBuilder()
            .append("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n")
            .append("<!-- Generated by the SkipUpdate Gradle plugin: this build's key (").append(key.environment())
            .append("). The SkipUpdate SDK starts with it. -->\n")
            .append("<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\">\n")
            .append("    <application>\n")
            .append("        <meta-data android:name=\"com.skipupdate.key\" android:value=\"").append(attribute(clientKey.trim())).append("\" />\n");
        if (!getAutoStart().get()) xml.append("        <meta-data android:name=\"com.skipupdate.auto_start\" android:value=\"false\" />\n");
        xml.append("    </application>\n</manifest>\n");
        Path file = getManifestFile().get().getAsFile().toPath();
        Files.createDirectories(file.getParent());
        writeIfChanged(file, xml.toString().getBytes(StandardCharsets.UTF_8));
    }

    /**
     * SU.kt from `npx skipupdate pull` (or an AI tool) in the module's sources would be a second SUString: the build
     * would fail with "Redeclaration". Say which file to delete instead.
     */
    private void rejectCliFiles(String packageName, boolean app) throws IOException {
        File module = getModuleDir().get().getAsFile();
        List<String> candidates = new ArrayList<>();
        for (String folder : List.of("src/main/java/", "src/main/kotlin/")) candidates.add(folder + packageName.replace('.', '/') + "/SU.kt");
        if (app) candidates.addAll(List.of("src/main/assets/su-defaults.json", "src/main/assets/su-assets"));
        List<String> found = new ArrayList<>();
        for (String path : candidates) {
            File file = new File(module, path);
            boolean clash = path.endsWith(".kt")
                ? file.isFile() && Files.readString(file.toPath()).startsWith("// Generated by SkipUpdate.")
                : file.exists();
            if (clash) found.add(module.getName() + "/" + path);
        }
        if (!found.isEmpty()) {
            throw new Server.Problem("delete " + String.join(" and ", found) + ". The SkipUpdate plugin makes "
                + (found.size() == 1 ? "it" : "them") + " by itself now, on every build, and two copies would clash.");
        }
    }

    /** Server values for version and build must look like 1.2.3 (SPEC section 3); anything else is sent as [fallback]. */
    private static String safe(String value, String fallback) {
        return value != null && value.matches("[0-9A-Za-z.+-]{1,40}") ? value : fallback;
    }

    private static String attribute(String text) {
        return text.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;");
    }

    /** Makes [folder] hold exactly [files] (path → bytes): writes what changed, removes what an earlier build left. */
    private static void sync(Path folder, Map<String, byte[]> files) throws IOException {
        Files.createDirectories(folder);
        java.util.Set<Path> wanted = new java.util.HashSet<>();
        for (Map.Entry<String, byte[]> file : files.entrySet()) {
            Path path = folder.resolve(file.getKey());
            wanted.add(path);
            Files.createDirectories(path.getParent());
            writeIfChanged(path, file.getValue());
        }
        try (Stream<Path> found = Files.walk(folder)) {
            for (Path path : (Iterable<Path>) found.sorted(Comparator.reverseOrder())::iterator) {
                if (path.equals(folder) || wanted.contains(path)) continue;
                if (Files.isDirectory(path)) {
                    try (Stream<Path> inside = Files.list(path)) {
                        if (inside.findAny().isEmpty()) Files.delete(path);
                    }
                } else {
                    Files.delete(path);
                }
            }
        }
    }

    /** Unchanged files keep their date, so nothing after this has to look again. */
    private static void writeIfChanged(Path file, byte[] bytes) throws IOException {
        if (Files.isRegularFile(file) && java.util.Arrays.equals(Files.readAllBytes(file), bytes)) return;
        Files.write(file, bytes);
    }

}
