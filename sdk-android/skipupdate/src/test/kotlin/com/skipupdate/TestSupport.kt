package com.skipupdate

/** Fixture files from spec/fixtures (copied to src/test/resources/fixtures). */
object Fixtures {
    fun text(name: String): String =
        Fixtures::class.java.getResourceAsStream("/fixtures/$name.json")!!.use { it.readBytes().toString(Charsets.UTF_8) }

    internal fun payload(name: String): Payload = Payload.parse(text(name))!!
}

internal class MemoryStorage : Storage {
    val files = HashMap<String, ByteArray>()
    var failWrites = false

    override fun read(name: String): ByteArray? = files[name]

    override fun write(name: String, data: ByteArray) {
        if (failWrites) throw java.io.IOException("disk full")
        files[name] = data
    }

    override fun delete(name: String) {
        files.remove(name)
    }

    fun text(name: String): String? = files[name]?.toString(Charsets.UTF_8)
}

internal class MemoryPrefs : Prefs {
    val values = HashMap<String, String>()
    var failReads = false
    var failWrites = false

    override fun read(name: String): String? {
        if (failReads) throw IllegalStateException("storage locked")
        return values[name]
    }

    override fun write(name: String, value: String) {
        if (failWrites) throw java.io.IOException("disk full")
        values[name] = value
    }
}

/** A fake server: answers from a queue (or with [respond]) and records every request. */
internal class FakeHttp : Http {
    class Request(val url: String, val headers: Map<String, String>)

    val requests = ArrayList<Request>()
    val queue = ArrayDeque<() -> HttpResponse>()

    override fun get(url: String, headers: Map<String, String>): HttpResponse {
        requests.add(Request(url, headers))
        return queue.removeFirst()()
    }

    fun ok(body: String, etag: String?) = queue.addLast { HttpResponse(200, body.toByteArray(Charsets.UTF_8), etag) }

    fun status(status: Int) = queue.addLast { HttpResponse(status) }

    fun fail(error: Exception) = queue.addLast { throw error }
}

internal const val TEST_KEY = "http://su_test_abcdefgh12345678@localhost:8792"
internal const val TEST_INSTALL_ID = "3f0c8a3e-5b1d-4c2a-9e7f-0a1b2c3d4e5f"

internal fun engine(
    storage: Storage = MemoryStorage(),
    http: Http = FakeHttp(),
    defaults: Payload? = Fixtures.payload("defaults"),
    key: String = TEST_KEY,
    installId: String = TEST_INSTALL_ID,
    country: String? = null,
    deviceLanguages: List<String> = listOf("en-US"),
    log: (String) -> Unit = {},
) = Engine(
    key = ClientKey.parse(key),
    defaults = defaults,
    storage = storage,
    http = http,
    version = "1.0",
    build = "1",
    installId = installId,
    country = country,
    deviceLanguages = { deviceLanguages },
    log = log,
)
