package com.skipupdate.gradle;

import org.gradle.api.provider.Property;

/**
 * The settings in app/build.gradle.kts:
 *
 * <pre>
 * skipupdate {
 *     testKey = "https://su_test_…@skipupdate.com"   // debug builds, and the code is made from what's on Test
 *     liveKey = "https://su_live_…@skipupdate.com"   // release builds
 * }
 * </pre>
 *
 * Both keys are in the SkipUpdate panel, under Settings → Keys for your apps. They're public (they ship inside the
 * app) and read-only, so they can be committed.
 */
public abstract class SkipUpdateExtension {
    /** The Test key: debug builds use it, and SUString and the others are made from the keys on Test. */
    public abstract Property<String> getTestKey();

    /** The Live key: release builds use it, with Live's values built in. */
    public abstract Property<String> getLiveKey();

    /** The package of SUString and the others. Default: the module's namespace, like your MainActivity. */
    public abstract Property<String> getPackageName();

    /**
     * Whether SkipUpdate starts by itself when the app starts. Default true. Set false to start it yourself, later
     * (after a consent screen, say), with {@code SU.start(context)}.
     */
    public abstract Property<Boolean> getAutoStart();
}
