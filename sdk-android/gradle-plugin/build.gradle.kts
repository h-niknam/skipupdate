plugins {
    `java-gradle-plugin`
    `maven-publish`
    signing
}

// The SkipUpdate Gradle plugin, id("com.skipupdate"). Published on Maven Central with the SDK (same version, same
// bundle: .github/workflows/release.yml): com.skipupdate:skipupdate-gradle-plugin, and the plugin marker
// com.skipupdate:com.skipupdate.gradle.plugin that `plugins { id("com.skipupdate") version "…" }` looks up. New
// Android Studio projects have mavenCentral() in pluginManagement, so no Gradle Plugin Portal is needed.
group = "com.skipupdate"
version = "0.2.0"

java {
    withSourcesJar()
    withJavadocJar()
}

// Java 17, which the Android Gradle plugin needs too. Java rather than Kotlin, so it works with any Kotlin version.
tasks.withType<JavaCompile>().configureEach {
    options.release.set(17)
    options.compilerArgs.addAll(listOf("-Xlint:all", "-Xlint:-serial", "-Xlint:-processing", "-Werror"))
    // Java 21 added the this-escape warning (and the flag); Java 17, which CI and releases use, rejects the flag.
    if (JavaVersion.current() >= JavaVersion.VERSION_21) options.compilerArgs.add("-Xlint:-this-escape")
}

tasks.javadoc {
    (options as StandardJavadocDocletOptions).addStringOption("Xdoclint:none", "-quiet")
}

dependencies {
    // Only the public API, and only to compile: apps bring their own Android Gradle plugin. The oldest version it
    // supports, so nothing newer creeps in.
    compileOnly("com.android.tools.build:gradle-api:8.6.1")
    testImplementation("junit:junit:4.13.2")
}

// The golden files the CLI's tests use too: the plugin must make the same SU.kt.
tasks.test {
    systemProperty("skipupdate.spec", rootProject.layout.projectDirectory.dir("../spec").asFile.absolutePath)
}

gradlePlugin {
    plugins {
        register("skipupdate") {
            id = "com.skipupdate"
            implementationClass = "com.skipupdate.gradle.SkipUpdatePlugin"
            displayName = "SkipUpdate"
            description = "Adds SkipUpdate to an Android app: the SDK, typed SUString, SUColor, … made on every build, " +
                "the values built in, and the right key for debug and release builds."
        }
    }
}

publishing {
    publications.withType<MavenPublication>().configureEach {
        pom {
            name.set("SkipUpdate Gradle plugin")
            description.set(
                "Adds SkipUpdate to an Android app in one step: change texts, colors, sizes, images, flags and numbers " +
                    "without an app update. Works with skipupdate.com and with your own SkipUpdate server.",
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
    publications.withType<MavenPublication>().matching { it.name == "pluginMaven" }.configureEach {
        artifactId = "skipupdate-gradle-plugin"
    }
    repositories {
        // The same folder as the SDK's: the release workflow zips it and uploads it to the Maven Central Portal.
        maven {
            name = "bundle"
            url = uri(rootProject.layout.buildDirectory.dir("central-bundle"))
        }
    }
}

// Maven Central needs every file signed. The key comes from the environment (GitHub secrets), so builds on other
// computers stay unsigned and need no key.
val signingKey = providers.environmentVariable("SIGNING_KEY").orNull
if (signingKey != null) {
    signing {
        useInMemoryPgpKeys(signingKey, providers.environmentVariable("SIGNING_PASSWORD").orNull)
        sign(publishing.publications)
    }
}
