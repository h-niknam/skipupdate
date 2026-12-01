pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "skipupdate-android"
include(":skipupdate")
// The Gradle plugin, id("com.skipupdate"): adds the SDK and makes the code on every build.
include(":gradle-plugin")
