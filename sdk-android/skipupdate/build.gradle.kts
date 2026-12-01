import org.jetbrains.kotlin.gradle.dsl.KotlinVersion

plugins {
    id("com.android.library")
    `maven-publish`
    signing
}

// Published as com.skipupdate:skipupdate-android on Maven Central (.github/workflows/release.yml). Other ways in:
// `includeBuild("../sdk-android")` (see sample-android), or `./gradlew :skipupdate:publishToMavenLocal` for ~/.m2.
group = "com.skipupdate"
version = "0.1.1"

android {
    namespace = "com.skipupdate"
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
        }
    }
}

// Apps on an older Kotlin can use the library too: a Kotlin compiler reads metadata at most one version newer than
// itself, so the library is written as Kotlin 2.1 (apps on Kotlin 2.0 and later).
kotlin {
    // And it asks for Kotlin 2.1's stdlib, not this plugin's own version: with stdlib 2.4, a new Android Studio project
    // (Kotlin 2.2) failed with "Module was compiled with an incompatible version of Kotlin".
    coreLibrariesVersion = "2.1.21"
    compilerOptions {
        languageVersion.set(KotlinVersion.KOTLIN_2_1)
        apiVersion.set(KotlinVersion.KOTLIN_2_1)
    }
}

// No runtime dependencies on purpose: Android framework + Kotlin stdlib only.
dependencies {
    testImplementation("junit:junit:4.13.2")
}

// Maven Central wants a -javadoc.jar. The API is documented in the README and in the KDoc of the sources jar, so this
// one holds the README (Sonatype accepts that), which keeps Dokka and its downloads out of the build.
val javadocJar by tasks.registering(Jar::class) {
    archiveClassifier.set("javadoc")
    from(file("../README.md"))
}

afterEvaluate {
    publishing {
        publications {
            register<MavenPublication>("release") {
                artifactId = "skipupdate-android"
                from(components["release"])
                artifact(javadocJar)
                pom {
                    name.set("SkipUpdate for Android")
                    description.set(
                        "Change texts, colors, sizes, images, flags and numbers in your app without an app update. " +
                            "Works with skipupdate.com and with your own SkipUpdate server.",
                    )
                    url.set("https://github.com/h-niknam/skipupdate")
                    licenses {
                        license {
                            name.set("MIT License")
                            url.set("https://opensource.org/licenses/MIT")
                        }
                    }
                    developers {
                        developer {
                            id.set("h-niknam")
                            name.set("The SkipUpdate authors")
                            url.set("https://github.com/h-niknam")
                        }
                    }
                    scm {
                        url.set("https://github.com/h-niknam/skipupdate")
                        connection.set("scm:git:https://github.com/h-niknam/skipupdate.git")
                        developerConnection.set("scm:git:ssh://git@github.com/h-niknam/skipupdate.git")
                    }
                }
            }
        }
        repositories {
            // A plain folder: the release workflow zips it and uploads it to the Maven Central Portal.
            maven {
                name = "bundle"
                url = uri(layout.buildDirectory.dir("central-bundle"))
            }
        }
    }

    // Maven Central needs every file signed. The key comes from the environment (GitHub secrets), so builds on
    // other computers stay unsigned and need no key.
    val signingKey = providers.environmentVariable("SIGNING_KEY").orNull
    if (signingKey != null) {
        signing {
            useInMemoryPgpKeys(signingKey, providers.environmentVariable("SIGNING_PASSWORD").orNull)
            sign(publishing.publications["release"])
        }
    }
}
