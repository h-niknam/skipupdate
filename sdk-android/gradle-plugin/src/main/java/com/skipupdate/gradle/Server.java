package com.skipupdate.gradle;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Downloads from the SkipUpdate server what the app's code is made from: GET /v1/config with meta=1 (SPEC section 3),
 * the same request as the CLI's `skipupdate pull`, and images from GET /v1/assets/<id>. Every answer is also kept in a
 * cache folder, so builds work offline and a 304 (nothing changed) costs almost nothing.
 */
final class Server {
    private Server() {
    }

    /** A build stops here: the message says what to do. */
    static final class Problem extends RuntimeException {
        Problem(String message) {
            super(message);
        }
    }

    /** A client key: https://su_test_…@host. */
    static final class Key {
        final String token;
        final String base;

        private Key(String token, String base) {
            this.token = token;
            this.base = base;
        }

        boolean live() {
            return token.startsWith("su_live_");
        }

        String environment() {
            return live() ? "Live" : "Test";
        }

        /** Null when [text] isn't a client key. Like the CLI's parseKey: the user part is the token, the rest the base. */
        static Key parse(String text) {
            try {
                URI uri = new URI(text.trim());
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                String user = uri.getRawUserInfo();
                if (!scheme.equals("https") && !scheme.equals("http") || user == null || uri.getHost() == null) return null;
                int colon = user.indexOf(':');
                String token = URLDecoder.decode(colon < 0 ? user : user.substring(0, colon), StandardCharsets.UTF_8);
                if (!TOKEN.matcher(token).matches()) return null;
                String host = uri.getHost().toLowerCase(Locale.ROOT);
                return new Key(token, scheme + "://" + host + (uri.getPort() < 0 ? "" : ":" + uri.getPort()));
            } catch (Exception e) {
                return null;
            }
        }
    }

    private static final Pattern TOKEN = Pattern.compile("^su_(test|live)_[a-z0-9]+$");
    private static final Pattern ASSET_ID = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$");
    private static final int MAX_BYTES = 20 * 1024 * 1024;

    /** A downloaded payload. [payload] is null when nothing is published to that environment yet. */
    static final class Download {
        final Map<String, Object> payload;
        /** Set when the server couldn't be reached and a saved copy is used: why. */
        final String offlineReason;

        Download(Map<String, Object> payload, String offlineReason) {
            this.payload = payload;
            this.offlineReason = offlineReason;
        }
    }

    /**
     * The payload for [key], from the server or, offline, from the cache. A saved copy has the server's ETag on its
     * first line, then the payload, in one file, so two builds writing at once can't mix them up.
     */
    static Download payload(Key key, String version, String build, Path cache, boolean offline) {
        Path saved = cache.resolve(hash(key.base + " " + key.token + " android") + ".json");
        String[] copy = readSaved(saved);
        Map<String, Object> copied = copy == null ? null : parsePayload(copy[1]);
        if (copied == null) copy = null; // unreadable: as if there were none
        if (offline) {
            if (copied == null) throw new Problem("Gradle runs offline, and there's no saved copy of your " + key.environment()
                + " keys yet. Build once with internet.");
            return new Download(copied, "Gradle runs offline");
        }
        String url = key.base + "/v1/config?platform=android&version=" + encode(version) + "&build=" + encode(build) + "&meta=1";
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) URI.create(url).toURL().openConnection();
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(20_000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + key.token);
            connection.setRequestProperty("X-SU-SDK", "gradle/" + SkipUpdatePlugin.VERSION);
            if (copy != null && !copy[0].isEmpty()) connection.setRequestProperty("If-None-Match", copy[0]);
            int status = connection.getResponseCode();
            if (status == 304 && copied != null) return new Download(copied, null);
            if (status == 404) return new Download(null, null);
            if (status == 401) {
                throw new Problem("The server doesn't know your " + key.environment().toLowerCase(Locale.ROOT)
                    + "Key. Copy it again from the SkipUpdate panel: Settings → Keys for your apps.");
            }
            if (status != 200) throw new IOException("the server answered " + status);
            String body;
            try (InputStream in = connection.getInputStream()) {
                body = new String(readAll(in), StandardCharsets.UTF_8);
            }
            Map<String, Object> payload = parsePayload(body);
            if (payload == null) throw new IOException("the answer wasn't SkipUpdate values: is the key's address right?");
            String etag = connection.getHeaderField("ETag");
            writeAtomically(saved, ((etag == null ? "" : etag.replace("\n", "")) + "\n" + body).getBytes(StandardCharsets.UTF_8));
            return new Download(payload, null);
        } catch (Problem problem) {
            throw problem;
        } catch (Exception e) {
            String reason = "couldn't reach " + key.base + " (" + describe(e) + ")";
            if (copied == null) {
                throw new Problem("SkipUpdate " + reason + ", and there's no saved copy of your " + key.environment()
                    + " keys yet. Check your internet connection, then build again.");
            }
            return new Download(copied, reason);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /**
     * An image for the app's assets: from the cache, else downloaded (images never change: the id is their hash).
     * Null when it can't be had now: the SDK then loads it from the server when the app shows it.
     */
    static byte[] asset(String base, String id, Path cache, boolean offline) {
        if (!ASSET_ID.matcher(id).matches()) return null;
        Path saved = cache.resolve("assets").resolve(id);
        try {
            if (Files.isRegularFile(saved)) return Files.readAllBytes(saved);
            if (offline) return null;
            HttpURLConnection connection = (HttpURLConnection) URI.create(base + "/v1/assets/" + encode(id)).toURL().openConnection();
            try {
                connection.setConnectTimeout(8_000);
                connection.setReadTimeout(30_000);
                if (connection.getResponseCode() != 200) return null;
                byte[] bytes;
                try (InputStream in = connection.getInputStream()) {
                    bytes = readAll(in);
                }
                writeAtomically(saved, bytes);
                return bytes;
            } finally {
                connection.disconnect();
            }
        } catch (Exception e) {
            return null;
        }
    }

    /** The payload, or null when [text] isn't one (like a Wi-Fi sign-in page instead of the server's answer). */
    @SuppressWarnings("unchecked")
    static Map<String, Object> parsePayload(String text) {
        Object payload;
        try {
            payload = Json.parse(text);
        } catch (IllegalArgumentException e) {
            return null;
        }
        if (!(payload instanceof Map)) return null;
        Map<String, Object> map = (Map<String, Object>) payload;
        return new Json.Num("1").equals(map.get("schema")) && map.get("keys") instanceof Map ? map : null;
    }

    /** [etag, payload], or null. */
    private static String[] readSaved(Path file) {
        try {
            if (!Files.isRegularFile(file)) return null;
            String text = Files.readString(file);
            int newline = text.indexOf('\n');
            return newline < 0 ? null : new String[] {text.substring(0, newline), text.substring(newline + 1)};
        } catch (IOException e) {
            return null;
        }
    }

    static void writeAtomically(Path file, byte[] bytes) throws IOException {
        Files.createDirectories(file.getParent());
        Path temp = Files.createTempFile(file.getParent(), file.getFileName().toString(), ".tmp");
        try {
            Files.write(temp, bytes);
            try {
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException e) {
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int n;
        while ((n = in.read(buffer)) >= 0) {
            out.write(buffer, 0, n);
            if (out.size() > MAX_BYTES) throw new IOException("the answer is too large");
        }
        return out.toByteArray();
    }

    private static String describe(Exception e) {
        String message = e.getMessage();
        return e instanceof java.net.UnknownHostException ? "no internet, or an unknown host"
            : e instanceof java.net.SocketTimeoutException ? "timed out"
            : message == null || message.isBlank() ? e.getClass().getSimpleName() : message;
    }

    private static String encode(String text) {
        return URLEncoder.encode(text, StandardCharsets.UTF_8);
    }

    private static String hash(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 10; i++) hex.append(String.format("%02x", digest[i]));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
