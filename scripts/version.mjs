#!/usr/bin/env node
// One version for every package: npm (skipupdate, skipupdate-react-native), pub.dev (skipupdate), Maven Central
// (com.skipupdate:skipupdate-android, and the Gradle plugin, which adds the SDK of its own version) and the Swift package
// (the git tag), plus what each SDK sends as X-SU-SDK.
//   node scripts/version.mjs 0.2.0           sets it everywhere (then add it to CHANGELOG.md and tag v0.2.0)
//   node scripts/version.mjs --check 0.2.0   fails if any file says something else (the release workflow runs it)
import { readFileSync, writeFileSync } from "node:fs";

// Each pattern has the version as group 1 and must match at least once, so this list can't fall behind the code.
const PLACES = [
  ["sdk-web/package.json", /^ {2}"version": "([^"]+)"/m],
  ["sdk-react-native/package.json", /^ {2}"version": "([^"]+)"/m],
  ["cli/package.json", /^ {2}"version": "([^"]+)"/m],
  ["sdk-flutter/pubspec.yaml", /^version: (\S+)$/m],
  ["sdk-android/skipupdate/build.gradle.kts", /^version = "([^"]+)"$/m],
  ["sdk-android/gradle-plugin/build.gradle.kts", /^version = "([^"]+)"$/m],
  // The Gradle plugin's version: the SDK version it adds, and its X-SU-SDK (gradle/…)
  ["sdk-android/gradle-plugin/src/main/java/com/skipupdate/gradle/SkipUpdatePlugin.java", /VERSION = "([^"]+)"/],
  ["sdk-web/src/skipupdate.ts", /SDK_VERSION = "([^"]+)"/],
  ["sdk-react-native/src/core.ts", /SDK_VERSION = "([^"]+)"/],
  ["sdk-flutter/lib/src/su.dart", /_sdkVersion = '([^']+)'/],
  // `dart run skipupdate`'s X-SU-SDK (dart/…); the Vite and Metro plugins send cli/skipupdate.mjs's VERSION
  ["sdk-flutter/lib/src/cli/build.dart", /^const sdkVersion = '([^']+)'/m],
  ["sdk-ios/Sources/SkipUpdatePluginCore/Server.swift", /let sdkVersion = "([^"]+)"/],
  ["sdk-ios/Sources/SkipUpdate/SU.swift", /sdkVersion = "([^"]+)"/],
  ["sdk-android/skipupdate/src/main/kotlin/com/skipupdate/Engine.kt", /SDK_VERSION = "([^"]+)"/],
  ["cli/skipupdate.mjs", /export const VERSION = "([^"]+)"/],
  // Tests of the X-SU-SDK header
  ["sdk-web/test/sdk.test.mjs", /"web\/([^"]+)"/],
  ["sdk-web/test/mock-server.test.mjs", /"web\/([^"]+)"/],
  ["sdk-react-native/test/core.test.mjs", /"react-native\/([^"]+)"/],
  ["sdk-flutter/test/su_test.dart", /'flutter\/([^']+)'/],
  ["sdk-ios/Tests/SkipUpdateTests/NetworkTests.swift", /"ios\/([^"]+)"/],
  ["cli/test/cli.test.mjs", /"cli\/([^"]+)"/],
  ["sdk-web/test/vite.test.mjs", / vite\/(\d[^"]*)"/],
  ["sdk-react-native/test/metro.test.mjs", / metro\/(\d[^"]*)"/],
  // Install lines
  ["README.md", /id\("com\.skipupdate"\) version "([^"]+)"/],
  ["DETAILS.md", /skipupdate-android:(\d[^"]*)"/],
  ["DETAILS.md", /id\("com\.skipupdate"\) version "([^"]+)"/],
  ["sdk-android/README.md", /skipupdate-android:(\d[^"]*)"/],
  ["sdk-android/README.md", /id\("com\.skipupdate"\) version "([^"]+)"/],
  ["sample-android/app/build.gradle.kts", /skipupdate-android:(\d[^"]*)"/],
  ["panel/guide.js", /id\("com\.skipupdate"\) version "([^"]+)"/],
  // Lock files: the package's own version, and the samples' copy of the SDK they use from this repository
  ["sdk-web/package-lock.json", /^ {2}"version": "([^"]+)"/m],
  ["sdk-web/package-lock.json", /^ {4}"": \{\n {6}"name": "skipupdate",\n {6}"version": "([^"]+)"/m],
  ["sdk-react-native/package-lock.json", /^ {2}"version": "([^"]+)"/m],
  ["sdk-react-native/package-lock.json", /^ {4}"": \{\n {6}"name": "skipupdate-react-native",\n {6}"version": "([^"]+)"/m],
  ["sample-react-native/package-lock.json", /"\.\.\/sdk-react-native": \{\n {6}"name": "skipupdate-react-native",\n {6}"version": "([^"]+)"/],
  ["sample-flutter/pubspec.lock", /path: "\.\.\/sdk-flutter"\n {6}relative: true\n {4}source: path\n {4}version: "([^"]+)"/],
];

const check = process.argv[2] === "--check";
const version = process.argv[check ? 3 : 2] ?? "";
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) {
  console.error("Usage: node scripts/version.mjs [--check] <version>, like 0.2.0");
  process.exit(1);
}

const root = new URL("../", import.meta.url);
let problems = 0;
for (const [file, pattern] of PLACES) {
  const url = new URL(file, root);
  const text = readFileSync(url, "utf8");
  const all = new RegExp(pattern.source, `${pattern.flags}g`);
  const found = [...text.matchAll(all)].map((match) => match[1]);
  if (found.length === 0) {
    console.error(`✘ ${file}: no version where this script looks. Update PLACES in scripts/version.mjs.`);
    problems++;
  } else if (check) {
    const off = found.filter((value) => value !== version);
    if (off.length) {
      console.error(`✘ ${file}: ${off.join(", ")} (the tag says ${version})`);
      problems++;
    }
  } else {
    writeFileSync(url, text.replace(all, (match, old) => match.replace(old, version)));
  }
}
if (problems) process.exit(1);
console.log(check ? `✓ Every package is at ${version}.` : `✓ ${version} in ${PLACES.length} files. Add it to CHANGELOG.md, commit, then tag v${version}.`);
