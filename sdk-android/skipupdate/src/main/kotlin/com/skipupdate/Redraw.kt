package com.skipupdate

import androidx.compose.runtime.mutableIntStateOf

/**
 * Jetpack Compose redraws by itself: reading a value (`SUString.HOME_TITLE`, `SU.color(…)`, …) also reads a Compose
 * state, and new values change it, so whatever showed the old values draws again. No helper needed in the app.
 *
 * Only in apps that have Compose: the SDK doesn't depend on it (compileOnly). Without it, making [ComposeState]
 * fails with a NoClassDefFoundError, and this does nothing. A class reference, not Class.forName("…"), so R8's
 * renaming in release builds can't break it.
 */
internal object Redraw {
    private val compose: ComposeState? = try {
        ComposeState()
    } catch (_: Throwable) {
        null
    }

    fun read() {
        compose?.read()
    }

    /** Values changed. Main thread. */
    fun changed() {
        compose?.changed()
    }
}

private class ComposeState {
    private val version = mutableIntStateOf(0)

    fun read() {
        version.intValue
    }

    fun changed() {
        version.intValue += 1
    }
}
