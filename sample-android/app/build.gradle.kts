plugins {
    id("com.android.application")
}

android {
    namespace = "com.skipupdate.sample"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.skipupdate.sample"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // Substituted with ../sdk-android's :skipupdate project (see settings.gradle.kts).
    implementation("com.skipupdate:skipupdate-android:0.1.0")
}
