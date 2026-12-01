package com.skipupdate.gradle;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

/** Against a real local server, like the SDKs' mock-server tests. */
public class ServerTest {
    private HttpServer server;
    private Path cache;
    private final AtomicInteger status = new AtomicInteger(200);
    private final List<String> requests = new ArrayList<>();
    private volatile String body = "{\"schema\": 1, \"app\": \"Shop\", \"keys\": {\"HOME_TITLE\": {\"type\": \"text\", \"value\": {\"en\": \"Hi\"}}}}";

    @Before
    public void start() throws IOException {
        cache = Files.createTempDirectory("skipupdate-cache");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/config", exchange -> {
            synchronized (requests) {
                requests.add(exchange.getRequestURI() + " auth=" + exchange.getRequestHeaders().getFirst("Authorization")
                    + " sdk=" + exchange.getRequestHeaders().getFirst("X-SU-SDK") + " etag=" + exchange.getRequestHeaders().getFirst("If-None-Match"));
            }
            int code = status.get();
            // A Wi-Fi sign-in page answers 200 with its own page, whatever was asked.
            if (code == 200 && body.startsWith("{") && "\"v1\"".equals(exchange.getRequestHeaders().getFirst("If-None-Match"))) code = 304;
            byte[] bytes = code == 200 ? body.getBytes(StandardCharsets.UTF_8) : new byte[0];
            if (code == 200) exchange.getResponseHeaders().add("ETag", "\"v1\"");
            exchange.sendResponseHeaders(code, code == 304 || bytes.length == 0 ? -1 : bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.createContext("/v1/assets/", exchange -> {
            boolean known = exchange.getRequestURI().getPath().endsWith("/abc.png");
            byte[] bytes = known ? new byte[] {1, 2, 3} : new byte[0];
            exchange.sendResponseHeaders(known ? 200 : 404, known ? bytes.length : -1);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
    }

    @After
    public void stop() {
        server.stop(0);
    }

    private Server.Key key(String token) {
        return Server.Key.parse("http://" + token + "@127.0.0.1:" + server.getAddress().getPort());
    }

    @Test
    public void keys() {
        Server.Key key = Server.Key.parse("https://su_live_k2j4h5@API.Example.com");
        assertEquals("su_live_k2j4h5", key.token);
        assertEquals("https://api.example.com", key.base);
        assertTrue(key.live());
        assertEquals("http://localhost:8788", Server.Key.parse("http://su_test_abc@localhost:8788").base);
        for (String bad : new String[] {"YOUR_TEST_KEY", "https://skipupdate.com", "https://su_prod_x@skipupdate.com",
            "ftp://su_test_x@host", "https://su_test_X@host"}) {
            assertNull(bad, Server.Key.parse(bad));
        }
    }

    @Test
    public void downloadsLikeTheCliThenUsesTheEtag() {
        Server.Download first = Server.payload(key("su_test_abc"), "1.2.0", "7", cache, false);
        assertNull(first.offlineReason);
        assertEquals("Shop", first.payload.get("app"));
        Server.Download second = Server.payload(key("su_test_abc"), "1.2.0", "7", cache, false);
        assertEquals("Shop", second.payload.get("app"));
        assertEquals("/v1/config?platform=android&version=1.2.0&build=7&meta=1 auth=Bearer su_test_abc sdk=gradle/"
            + SkipUpdatePlugin.VERSION + " etag=null", requests.get(0));
        assertTrue(requests.get(1), requests.get(1).endsWith("etag=\"v1\""));
    }

    @Test
    public void nothingPublishedIsNotAnError() {
        status.set(404);
        assertNull(Server.payload(key("su_test_abc"), "1.0", "1", cache, false).payload);
    }

    @Test
    public void anUnknownKeySaysWhatToDo() {
        status.set(401);
        Server.Problem problem = assertThrows(Server.Problem.class, () -> Server.payload(key("su_live_abc"), "1.0", "1", cache, false));
        assertTrue(problem.getMessage(), problem.getMessage().contains("liveKey"));
    }

    @Test
    public void offlineAndBrokenAnswersUseTheSavedCopy() {
        Server.payload(key("su_test_abc"), "1.0", "1", cache, false);
        Server.Download offline = Server.payload(key("su_test_abc"), "1.0", "1", cache, true);
        assertEquals("Shop", offline.payload.get("app"));
        assertNotNull(offline.offlineReason);

        status.set(503);
        Server.Download down = Server.payload(key("su_test_abc"), "1.0", "1", cache, false);
        assertEquals("Shop", down.payload.get("app"));
        assertTrue(down.offlineReason, down.offlineReason.contains("503"));

        // A Wi-Fi sign-in page instead of the server's answer: the saved copy, or a clear error without one.
        status.set(200);
        body = "<html>Sign in to the Wi-Fi</html>";
        Server.Download portal = Server.payload(key("su_test_abc"), "2.0", "1", cache, false);
        assertEquals("Shop", portal.payload.get("app"));
        assertTrue(portal.offlineReason, portal.offlineReason.contains("SkipUpdate values"));
        assertThrows(Server.Problem.class, () -> Server.payload(key("su_test_other"), "1.0", "1", cache, false));
    }

    @Test
    public void noSavedCopyMeansAClearError() {
        server.stop(0);
        Server.Problem problem = assertThrows(Server.Problem.class, () -> Server.payload(key("su_test_abc"), "1.0", "1", cache, false));
        assertTrue(problem.getMessage(), problem.getMessage().contains("no saved copy"));
        assertThrows(Server.Problem.class, () -> Server.payload(key("su_test_abc"), "1.0", "1", cache, true));
    }

    @Test
    public void imagesAreCachedAndIdsChecked() {
        String base = key("su_test_abc").base;
        assertArrayEquals(new byte[] {1, 2, 3}, Server.asset(base, "abc.png", cache, false));
        server.stop(0);
        assertArrayEquals(new byte[] {1, 2, 3}, Server.asset(base, "abc.png", cache, true));
        assertNull(Server.asset(base, "missing.png", cache, true));
        assertNull(Server.asset(base, "../../etc/passwd", cache, false));
    }
}
