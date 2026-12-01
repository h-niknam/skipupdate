# Changelog

All packages share one version: `skipupdate` (web and the CLI) and `skipupdate-react-native` on npm, `skipupdate` on
pub.dev, `com.skipupdate:skipupdate-android` on Maven Central, and the SkipUpdate Swift package (this repository's
tags).

## 0.1.1

- Android: the package now asks for Kotlin's 2.1 standard library instead of 2.4, so it builds in apps on Kotlin 2.0
  to 2.3, like a new Android Studio project. In those apps, 0.1.0 failed with "Module was compiled with an
  incompatible version of Kotlin".
- Panel: the Guide has a new chapter, "Connect your app": the setup for each platform, step by step, with the app's
  own keys already in the code.
- The other packages have no changes besides the version number.

## 0.1.0

First release: the panel and server (Cloudflare Workers, D1, R2), SDKs for iOS, Android, Flutter, React Native and
the web, the CLI (`skipupdate pull`) and the MCP server for AI coding tools (`skipupdate connect`).
