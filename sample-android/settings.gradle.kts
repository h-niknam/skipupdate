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

rootProject.name = "skipupdate-sample-android"
include(":app")

// The SDK, built from source in ../sdk-android (a composite build: no publishing needed).
includeBuild("../sdk-android") {
    dependencySubstitution {
        substitute(module("com.skipupdate:skipupdate-android")).using(project(":skipupdate"))
    }
}
