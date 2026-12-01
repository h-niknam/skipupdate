# Releasing

Every package has the same version and goes out together when a `v…` tag is pushed
(`.github/workflows/release.yml`). Self-hosted servers use the same packages: the key carries the server's address.

| Package | Registry | Name |
|---|---|---|
| Web SDK and the CLI | npm | `skipupdate` |
| React Native SDK | npm | `skipupdate-react-native` |
| Flutter SDK | pub.dev | `skipupdate` |
| Android SDK | Maven Central | `com.skipupdate:skipupdate-android` |
| Android Gradle plugin, `id("com.skipupdate")` | Maven Central | `com.skipupdate:skipupdate-gradle-plugin` and its marker `com.skipupdate:com.skipupdate.gradle.plugin` |
| iOS SDK | Swift Package Manager | this repository and its tags |

## Once

For `h-niknam/skipupdate` all of this is done (December 2026): npm and pub.dev trust `release.yml`, and the four
GitHub secrets are set. Only the Maven Central token needs care: it expires, so before then make a new one (step 3)
and replace the two `MAVEN_CENTRAL_…` secrets.

1. **npm.** An account on npmjs.com with two-factor sign-in. The first release goes from your computer, because a
   trusted publisher can only be set up for a package that exists:

   ```bash
   npm login
   cd sdk-web && npm publish --access public
   cd ../sdk-react-native && npm publish --access public
   ```

   Then on npmjs.com, for each of the two packages: Settings → Trusted publishing → GitHub Actions, with
   user `h-niknam`, repository `skipupdate` and workflow `release.yml`. No token to keep. Or from the terminal, which
   needs npm 12 (npm 11 sends no permission, and the registry answers 400):

   ```bash
   npx npm@12 trust github skipupdate --file release.yml --repository h-niknam/skipupdate --allow-publish
   npx npm@12 trust github skipupdate-react-native --file release.yml --repository h-niknam/skipupdate --allow-publish
   ```
2. **pub.dev.** Sign in with a Google account. First release from your computer: `cd sdk-flutter && flutter pub publish`.
   Then on pub.dev: the package's Admin tab → Automated publishing → Enable publishing from GitHub Actions, with
   repository `h-niknam/skipupdate` and tag pattern `v{{version}}`.
3. **Maven Central.** Sign in at central.sonatype.com with GitHub. Add the namespace `com.skipupdate` and prove it
   with the TXT record the portal shows, in Cloudflare's DNS for skipupdate.com. Then make a user token at
   https://central.sonatype.com/usertoken (Generate User Token, with the longest expiration). It's shown only once.
4. **A signing key** (Maven Central wants every file signed):

   ```bash
   gpg --quick-gen-key "SkipUpdate <you@example.com>" ed25519 sign 0
   gpg --keyserver keys.openpgp.org --send-keys <key id>
   gpg --armor --export-secret-keys <key id>        # this is the SIGNING_KEY secret
   ```

5. **GitHub secrets** (repository → Settings → Secrets and variables → Actions): `SIGNING_KEY`, `SIGNING_PASSWORD`
   (the key's passphrase), `MAVEN_CENTRAL_USERNAME` and `MAVEN_CENTRAL_PASSWORD` (the user token's two parts).

## Each release

```bash
node scripts/version.mjs 0.2.0      # sets 0.2.0 in every package and SDK
# in CHANGELOG.md: a "## 0.2.0" section with what changed (and a line in sdk-flutter/CHANGELOG.md, which pub.dev shows)
git commit -am "0.2.0"
git tag v0.2.0
git push origin main v0.2.0
```

The workflow checks that every version matches the tag, runs each SDK's tests, publishes to npm, pub.dev and Maven
Central (skipping what's already there), and makes the GitHub release from CHANGELOG.md. Swift Package Manager
reads the tag by itself. Maven Central takes up to half an hour before new versions can be downloaded.
