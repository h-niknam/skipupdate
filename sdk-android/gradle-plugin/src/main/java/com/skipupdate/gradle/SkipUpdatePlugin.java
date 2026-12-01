package com.skipupdate.gradle;

import com.android.build.api.AndroidPluginVersion;
import com.android.build.api.variant.AndroidComponentsExtension;
import com.android.build.api.variant.ApplicationVariant;
import com.android.build.api.variant.SourceDirectories;
import com.android.build.api.variant.Sources;
import com.android.build.api.variant.Variant;
import com.android.build.api.variant.VariantOutput;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import org.gradle.api.Action;
import org.gradle.api.GradleException;
import org.gradle.api.Plugin;
import org.gradle.api.Project;
import org.gradle.api.tasks.TaskProvider;

/**
 * The SkipUpdate Gradle plugin, {@code id("com.skipupdate")}. In an Android app module it:
 *
 * <ul>
 *   <li>adds the SkipUpdate SDK (com.skipupdate:skipupdate-android, this plugin's version),</li>
 *   <li>makes SUString, SUColor, … on every build, from the keys on Test (no CLI, no Node.js),</li>
 *   <li>builds in the values and images: Test's in debug builds, Live's in release builds,</li>
 *   <li>and puts the build's key in the manifest, so the SDK starts by itself: debug builds use the Test key,
 *       release builds the Live key.</li>
 * </ul>
 *
 * Written in Java against the Android Gradle plugin's public API (8.6 and newer), so it works with any Kotlin version.
 */
public final class SkipUpdatePlugin implements Plugin<Project> {
    /** This plugin's version, and the SDK version it adds (scripts/version.mjs sets it). */
    public static final String VERSION = "0.2.0";

    @Override
    public void apply(Project project) {
        SkipUpdateExtension extension = project.getExtensions().create("skipupdate", SkipUpdateExtension.class);
        extension.getAutoStart().convention(true);
        AtomicBoolean android = new AtomicBoolean();
        project.getPluginManager().withPlugin("com.android.application", plugin -> {
            android.set(true);
            configure(project, extension, true);
        });
        project.getPluginManager().withPlugin("com.android.library", plugin -> {
            android.set(true);
            configure(project, extension, false);
        });
        project.afterEvaluate(p -> {
            if (!android.get()) {
                throw new GradleException("SkipUpdate: put id(\"com.skipupdate\") in your app module's build file (app/build.gradle.kts), "
                    + "the one with com.android.application.");
            }
        });
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static void configure(Project project, SkipUpdateExtension extension, boolean app) {
        AndroidComponentsExtension components = project.getExtensions().getByType(AndroidComponentsExtension.class);
        // Older ones lack parts of the API this uses: say so, rather than fail later with a NoSuchMethodError.
        AndroidPluginVersion agp = components.getPluginVersion();
        if (agp.compareTo(new AndroidPluginVersion(8, 6)) < 0) {
            throw new GradleException("SkipUpdate needs the Android Gradle plugin 8.6 or newer, and this project has "
                + agp.getMajor() + "." + agp.getMinor() + "." + agp.getMicro() + ". Update it in Android Studio: Tools → AGP Upgrade Assistant.");
        }
        project.getDependencies().add("implementation", "com.skipupdate:skipupdate-android:" + VERSION);
        components.onVariants(components.selector().all(), (Action<Variant>) variant -> register(project, extension, app, variant));
    }

    private static void register(Project project, SkipUpdateExtension extension, boolean app, Variant variant) {
        String name = variant.getName();
        boolean offline = project.getGradle().getStartParameter().isOffline();
        TaskProvider<SkipUpdateTask> task = project.getTasks().register("skipupdate" + capitalized(name), SkipUpdateTask.class, t -> {
            t.setGroup("skipupdate");
            t.setDescription("Makes SUString, SUColor, … and the built-in values for the " + name + " build, from your SkipUpdate keys.");
            t.getTestKey().set(extension.getTestKey());
            t.getLiveKey().set(extension.getLiveKey());
            t.getReleaseBuild().set(!variant.getDebuggable());
            t.getAppModule().set(app);
            t.getPackageName().set(extension.getPackageName().orElse(variant.getNamespace()));
            t.getAutoStart().set(extension.getAutoStart());
            t.getOffline().set(offline);
            t.getCacheDir().set(project.getRootProject().getLayout().getProjectDirectory().dir(".gradle/skipupdate"));
            t.getModuleDir().set(project.getLayout().getProjectDirectory());
            t.getAppVersion().set("0.0.0");
            t.getAppBuild().set("0");
            if (variant instanceof ApplicationVariant) {
                List<VariantOutput> outputs = ((ApplicationVariant) variant).getOutputs();
                if (!outputs.isEmpty()) {
                    t.getAppVersion().set(outputs.get(0).getVersionName().orElse("0.0.0"));
                    t.getAppBuild().set(outputs.get(0).getVersionCode().map(String::valueOf).orElse("0"));
                }
            }
        });
        // The Android Gradle plugin picks the folders (under build/generated) and runs the task before it needs them.
        Sources sources = variant.getSources();
        SourceDirectories.Flat kotlin = sources.getKotlin() != null ? sources.getKotlin() : sources.getJava();
        if (kotlin == null) throw new GradleException("SkipUpdate: this module has no Kotlin or Java sources.");
        kotlin.addGeneratedSourceDirectory(task, SkipUpdateTask::getKotlinDir);
        if (!app) return;
        if (sources.getAssets() != null) sources.getAssets().addGeneratedSourceDirectory(task, SkipUpdateTask::getAssetsDir);
        if (sources.getManifests() != null) sources.getManifests().addGeneratedManifestFile(task, SkipUpdateTask::getManifestFile);
    }

    private static String capitalized(String name) {
        return name.isEmpty() ? name : name.substring(0, 1).toUpperCase(Locale.ROOT) + name.substring(1);
    }
}
