package com.skipupdate

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ValuesTest {
    @Test
    fun parsesColors() {
        assertEquals(0xFF0A66FF.toInt(), Colors.parse("#0A66FF"))
        assertEquals(0xFF0A66FF.toInt(), Colors.parse("#0a66ff"))
        assertEquals(0x800A66FF.toInt(), Colors.parse("#0A66FF80")) // alpha last, like CSS
        assertEquals(0x00FFFFFF, Colors.parse("#FFFFFF00"))
        assertEquals(0xFF000000.toInt(), Colors.parse("#000000"))
        for (bad in listOf(null, 42, "", "#", "0A66FF", "#FFF", "#0A66F", "#0A66FFF", "#0A66FF8", "#GGGGGG", "#-12345", "#+12345", " #0A66FF")) {
            assertNull("$bad", Colors.parse(bad))
        }
    }

    @Test
    fun picksLightOrDark() {
        val both = mapOf("light" to "#0A66FF", "dark" to "#4C8DFF")
        assertEquals(0xFF0A66FF.toInt(), Colors.pick(both, dark = false))
        assertEquals(0xFF4C8DFF.toInt(), Colors.pick(both, dark = true))
        val lightOnly = mapOf("light" to "#E4572E")
        assertEquals(0xFFE4572E.toInt(), Colors.pick(lightOnly, dark = true)) // missing dark: use light
        assertEquals(0xFFE4572E.toInt(), Colors.pick(mapOf("light" to "#E4572E", "dark" to "oops"), dark = true))
        assertNull(Colors.pick(mapOf("dark" to "#4C8DFF"), dark = false))
        assertNull(Colors.pick("#0A66FF", dark = false))
    }

    @Test
    fun mapsSizes() {
        assertEquals(SUSizeValue.Points(16f), SUSizeValue.parse(16L))
        assertEquals(SUSizeValue.Points(12.5f), SUSizeValue.parse(12.5))
        assertEquals(SUSizeValue.Points(0f), SUSizeValue.parse(0L))
        assertEquals(SUSizeValue.Fill, SUSizeValue.parse("fill"))
        assertEquals(SUSizeValue.Wrap, SUSizeValue.parse("wrap"))
        for (bad in listOf(null, "16", "FILL", "auto", -4L, Double.NaN, true)) assertNull("$bad", SUSizeValue.parse(bad))

        assertEquals(32, SUSizeValue.Points(16f).toPx(2f))
        assertEquals(42, SUSizeValue.Points(16f).toPx(2.625f)) // 42.0
        assertEquals(19, SUSizeValue.Points(12.5f).toPx(1.5f)) // 18.75 rounds to 19
        assertEquals(0, SUSizeValue.Fill.toPx(2f))
        assertEquals(0, SUSizeValue.Wrap.toPx(2f))
        assertEquals(48, SUSizeValue.Points(24f).layoutParam(2f))
        assertEquals(-1, SUSizeValue.Fill.layoutParam(2f)) // MATCH_PARENT
        assertEquals(-2, SUSizeValue.Wrap.layoutParam(2f)) // WRAP_CONTENT
    }

    @Test
    fun mapsScales() {
        assertEquals(SUScaleValue.FIT, SUScaleValue.parse("fit"))
        assertEquals(SUScaleValue.FILL, SUScaleValue.parse("fill"))
        assertEquals(SUScaleValue.STRETCH, SUScaleValue.parse("stretch"))
        assertEquals(SUScaleValue.CENTER, SUScaleValue.parse("center"))
        assertNull(SUScaleValue.parse("cover"))
        assertNull(SUScaleValue.parse(null))
        // ImageView.ScaleType is an Android enum; compare by name so this runs on the plain JVM.
        assertEquals(
            listOf("FIT_CENTER", "CENTER_CROP", "FIT_XY", "CENTER"),
            SUScaleValue.entries.map { it.scaleType.name },
        )
    }

    @Test
    fun buildsImageUrls() {
        val light = "3cd135f2b55b2af7767b469ac1696d918bf92c80552c9fbe2097a66ab1fd2c90.png"
        val dark = "6f4b645a41a1a099fb7f69ea15361b3999ffdfc0e02495c843f2760131a0a5c1.png"
        val image = SUImageValue.parse(mapOf("light" to light, "dark" to dark), "http://localhost:8792")!!
        assertEquals(light, image.lightId)
        assertEquals(dark, image.darkId)
        assertEquals("http://localhost:8792/v1/assets/$light", image.lightUrl)
        assertEquals("http://localhost:8792/v1/assets/$dark", image.darkUrl)
        assertEquals(dark, image.id(dark = true))

        val lightOnly = SUImageValue.parse(mapOf("light" to light), "https://api.example.com")!!
        assertNull(lightOnly.darkId)
        assertEquals("https://api.example.com/v1/assets/$light", lightOnly.darkUrl) // missing dark: use light
        assertEquals(light, lightOnly.id(dark = true))

        val noKey = SUImageValue.parse(mapOf("light" to light), null)!! // bad client key: bundled images only
        assertEquals(light, noKey.lightId)
        assertNull(noKey.lightUrl)

        assertNull(SUImageValue.parse(mapOf("dark" to dark), "http://x"))
        assertNull(SUImageValue.parse(mapOf("light" to "../../secret.png"), "http://x"))
        assertNull(SUImageValue.parse(mapOf("light" to "x.gif"), "http://x"))
        assertNull(SUImageValue.parse(light, "http://x"))
        assertNull(SUImageValue.parse(mapOf("light" to light, "dark" to "../x.png"), "http://x")!!.darkId)

        assertEquals(image, SUImageValue.parse(mapOf("light" to light, "dark" to dark), "http://localhost:8792"))
        assertNull(SUImageValue.NONE.lightUrl)
        assertNull(SUImageValue.NONE.id(dark = false))
    }
}
