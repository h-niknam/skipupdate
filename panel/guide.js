// The guide: short chapters in plain English, with pictures. Screenshots live in /guide/ (made by tools/guide-screenshots.mjs).
import { get } from "./api.js";
import { TYPE_INFO, TYPE_ORDER, copyText, h, icon, pref, setPref, typeIcon } from "./dom.js";

// Each picture has a dark twin, <name>-dark.webp; style.css shows the one for the theme. Without a dark twin, the light
// picture shows in both themes.
const shot = (file, caption) => {
  const light = h("img", { class: "shot-light", src: `/guide/${file}`, alt: caption, loading: "lazy", onerror: (e) => e.currentTarget.closest("figure")?.remove() });
  const dark = h("img", {
    class: "shot-dark", src: `/guide/${file.replace(/\.webp$/, "-dark.webp")}`, alt: caption, loading: "lazy",
    onerror: (e) => { e.currentTarget.remove(); light.classList.remove("shot-light"); },
  });
  return h("figure", { class: "shot" }, light, dark, h("figcaption", {}, caption));
};
const tip = (text, kind = "") => h("div", { class: `tip ${kind}` }, icon(kind === "warn" ? "warn" : "bulb", 18), h("p", {}, text));
const steps = (...items) => h("ol", { class: "steps" }, items.map(([title, ...body]) => h("li", {}, h("strong", {}, title), ...body.map((b) => (typeof b === "string" ? h("p", {}, b) : b)))));
const flow = (...items) => h("div", { class: "flow" }, items.flatMap((item, i) => [
  i ? h("span", { class: "flow-arrow" }, icon("arrow", 18)) : null,
  h("div", { class: "flow-step", dataset: { tone: item.tone ?? "" } }, h("strong", {}, item.icon ? icon(item.icon, 15) : null, item.title), h("span", { class: "muted small" }, item.text)),
]));
const example = (...pairs) => h("dl", { class: "example" }, pairs.flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, b)]));
const p = (...content) => h("p", {}, ...content);
const kbd = (text) => h("span", { class: "kbd" }, text);

const CHAPTERS = [
  {
    id: "start", icon: "sparkle", title: "SkipUpdate in 2 minutes",
    lead: "Change the texts, colors, pictures and settings of your app, without making a new app version.",
    body: () => [
      flow(
        { icon: "edit", title: "1. Change", text: "You change a value here, in the panel.", tone: "accent" },
        { icon: "rocket", title: "2. Publish", text: "You press Publish. Now it's real." },
        { icon: "phone", title: "3. Apps check", text: "Apps ask for new values when they start, and every few minutes." },
        { icon: "check", title: "4. Done", text: "People see the new value. No store update.", tone: "live" }),
      h("h2", {}, "What can I change?"),
      p("Everything your developers turned into a key. Each key has a type. The color and the icon tell you the type at a glance:"),
      h("table", { class: "guide-table" }, h("thead", {}, h("tr", {}, h("th", {}, "Type"), h("th", {}, "For"), h("th", {}, "Example"))),
        h("tbody", {}, TYPE_ORDER.map((t) => h("tr", {}, h("td", {}, h("span", { class: "inline" }, typeIcon(t, 13), h("strong", {}, TYPE_INFO[t].label))), h("td", {}, TYPE_INFO[t].hint), h("td", { class: "mono" }, TYPE_INFO[t].example))))),
      tip("Saving is not publishing. Nothing reaches people until you press Publish. So you can change things calmly, and check them first."),
    ],
  },
  {
    id: "connect", icon: "code", title: "Connect your app",
    lead: "Put SkipUpdate in your app's code. You do it once, and it takes about 10 minutes. This chapter is for the person who builds the app.",
    body: () => connectBody(),
  },
  {
    id: "first-change", icon: "edit", title: "Your first change",
    lead: "Let's change a text and send it to the app. It takes about a minute.",
    body: () => [
      steps(
        ["Open your app.", "On the Apps page, click your app. You see all its keys.", shot("apps.webp", "The Apps page. Test and Live show which release each one has.")],
        ["Find the key.", "Type in the search box, for example title. Or use the filters next to it.", shot("keys.webp", "All keys of the app. The colored icon shows the type; tags show what they belong to.")],
        ["Click it and change the value.", "The window shows the value, who gets what, and what Test and Live have now.", shot("editor.webp", "A key, opened. “Who gets what” and “Now, Test and Live” sit at the top.")],
        ["Press Save.", "Saved, but not live yet. The Status column says “Not published” until you publish."],
        ["Press Publish and pick Test.", "The window lists every change, before and after, so you know exactly what goes out.", shot("publish.webp", "Publishing: pick Test or Live, check the list of changes, press the button.")],
        ["Check it on a test phone.", "Open the test version of the app. It gets the new value when it starts, when you come back to it, or within 5 minutes."],
        ["All good? Publish to Live.", "Press Publish again and pick Live. Now everyone gets it."]),
      tip("Made a mistake? No stress: see “Releases and undo”. Going back takes one click."),
    ],
  },
  {
    id: "test-live", icon: "layers", title: "Test and Live",
    lead: "Every app has two channels. Test is for you. Live is for everyone.",
    body: () => [
      flow(
        { icon: "edit", title: "Your changes", text: "Saved here, not sent yet.", tone: "accent" },
        { icon: "phone", title: "Test", text: "Your test builds and QA phones get it.", tone: "test" },
        { icon: "users", title: "Live", text: "Everyone who has the app gets it.", tone: "live" }),
      p("Your developers put the ", h("strong", {}, "Test key"), " in test builds and the ", h("strong", {}, "Live key"), " in the store version. You find both keys in Settings."),
      steps(
        ["Publish to Test first.", "Check the change on a test phone."],
        ["Then publish to Live.", "Live gets exactly the same release you checked. Same number, same values."]),
      tip("The Publish window warns you when something isn't on Test yet. That's your reminder to check it first."),
    ],
  },
  {
    id: "releases", icon: "undo", title: "Releases and undo",
    lead: "Every publish makes a numbered release: #1, #2, #3… A release never changes, so you can always go back.",
    body: () => [
      shot("releases.webp", "The Releases page: what Test and Live use now, every release, and who did what."),
      h("h2", {}, "Undo a mistake"),
      steps(
        ["Open the Releases tab.", "You see every release, newest on top."],
        ["Find the last good one.", "The note and the time help you find it."],
        ["Press “Use on Live”.", "Apps switch back on their next check. That's it."]),
      tip("Write a short note when you publish, like “Spring sale texts”. Later you'll find the right release in seconds."),
      h("h2", {}, "Move everything to another server"),
      steps(
        ["Export everything.", "Your name (top right) → Export everything. One file with every app: keys, rules, tags and images."],
        ["Import it there.", "On the other SkipUpdate server: Apps → Import apps, and pick the file. The apps get new Test and Live keys."],
        ["Publish.", "Everything arrives as unpublished changes, so you decide when apps get it."]),
    ],
  },
  {
    id: "rules", icon: "users", title: "Different values for different people",
    lead: "A rule gives some people another value. Everyone else keeps the normal value.",
    body: () => [
      h("h2", {}, "Examples"),
      example(
        ["Only iPhone users get a new button text", "Platforms: iOS"],
        ["Only app version 2.0 and newer get the new checkout", "App version: 2.0 to (empty)"],
        ["A sale banner only in Germany and Austria", "Countries: Germany, Austria"],
        ["Try a new checkout with 10% of users first", "Users: Only some, 10%"],
        ["Old builds get a safe value", "Build: (empty) to 41"]),
      h("h2", {}, "Add a rule"),
      steps(
        ["Open a key and press “Add a rule”.", "A new rule opens at the top."],
        ["Choose who gets it.", "Pick platforms, versions, builds, countries, or a share of users. Leave a field empty for “all”.", shot("rule.webp", "A rule: Germany and Austria, for 50% of users.")],
        ["Set what they get.", "Then Save and Publish, like any change."]),
      h("h2", {}, "Which rule wins?"),
      p("The most specific rule wins: a rule with more conditions beats a rule with fewer. If two are equal, the newest wins. The rules are listed in this order, so rule 1 is checked first."),
      p("The key list shows each key's rules right under it, in the same order: who gets it, and what they get under the key's value. Click a rule to open it."),
      p("Not sure? Use ", h("strong", {}, "Check a phone"), " under “Who gets what”: pick a platform, version and country, and the panel shows which row that phone gets."),
      h("h2", {}, "Compare apps side by side"),
      p("Press ", h("strong", {}, "View as app"), " above the key list to see every key the way certain apps get it. Each box (platform, version, build, country, share of users, values, language, light or dark) opens a list with check boxes, and the long ones have a search box. With one app, the rule it gets is highlighted under each key."),
      p("Check two or more of anything, like Germany and France, version 1.0 and 2.4, or Your changes and Live. The list turns into a table with a column for each app, and values that differ are highlighted. “Only differences” hides the keys that are the same everywhere."),
      shot("compare.webp", "Your changes next to Live: only the keys that differ, in English and German."),
      h("h2", {}, "Roll out slowly, step by step"),
      steps(
        ["Start small.", "Make a rule for 5% of users and publish."],
        ["Watch.", "Look at your reviews, crash reports and numbers for a day."],
        ["Grow it.", "Change the same rule to 20%, then 50%. The people who already have it keep it."],
        ["Finish.", "When everyone should have it, set it as the normal value and remove the rule."]),
      tip("The country comes from the phone's internet address. People who travel get the country they're in."),
    ],
  },
  {
    id: "timing", icon: "clock", title: "Right away or on the next launch",
    lead: "You decide when apps start using a new value: right away, or the next time the app starts.",
    body: () => [
      h("table", { class: "guide-table" }, h("thead", {}, h("tr", {}, h("th", {}, "Setting"), h("th", {}, "What happens"), h("th", {}, "Good for"))),
        h("tbody", {},
          h("tr", {}, h("td", {}, h("strong", {}, "Right away")), h("td", {}, "The screen changes as soon as the app gets the value."), h("td", {}, "Most things: texts, colors, numbers, flags.")),
          h("tr", {}, h("td", {}, h("strong", {}, "On the next launch")), h("td", {}, "The app keeps the old value until it starts again."), h("td", {}, "Things that shouldn't jump while someone reads them, like a promo text.")))),
      example(["You publish", "PROMO_TEXT: “Sale ends Sunday” (set to the next launch)"], ["Someone has the app open", "They still see “Free shipping today”"], ["They open the app tomorrow", "Now they see “Sale ends Sunday”"]),
      p("Apps check for new values when they start, when they come back to the front, and every 5 minutes while they're open."),
    ],
  },
  {
    id: "texts", icon: "text", title: "Texts and languages",
    lead: "Every text has one box per language. The main language is a must; other languages fall back to it.",
    body: () => [
      h("h2", {}, "Fill-ins: {name}"),
      p("Write ", h("span", { class: "mono" }, "{name}"), " where the app puts in a value. “Hi {name}!” becomes “Hi Sam!”. Keep the same {words} in every language."),
      h("h2", {}, "Plurals: 1 item, 3 items"),
      p("Turn on “Plural” when the key is made. Then each language gets a box per form: “one” for 1, “other” for everything else. Some languages, like Russian, have more forms. The panel shows the right ones."),
      tip("The Translations tab shows how much is translated and lets you translate in place. See the next chapter."),
    ],
  },
  {
    id: "translations", icon: "globe", title: "Translations",
    lead: "See what's done and what's left in every language, and translate like in a spreadsheet.",
    body: () => [
      shot("translations.webp", "The Translations tab: one card per language, progress by tag, and every text side by side."),
      h("h2", {}, "Translate in place"),
      steps(
        ["See what's left.", "Each language has a card: how much is done, how many texts are missing, and how many words are left."],
        ["Press “Show missing”.", "Now the table shows only the texts that language still needs."],
        ["Click a text and type.", "Enter saves and jumps to the next row. Tab goes to the next language. Esc cancels."],
        ["Watch for the orange warning.", "It means a translation lost or added a fill-in, like {name}. “Problems” shows all of them."]),
      h("h2", {}, "Work with a translator"),
      steps(
        ["Press “Send to a translator” on a language.", "You get an Excel file with only the missing texts, and the main language next to them."],
        ["The translator fills in the column.", "In Excel, Numbers or Google Sheets. No special tool needed."],
        ["Press Import and drop the file.", "You see every change first: new texts, changed texts, and anything skipped. Nothing changes until you press Import."]),
      h("table", { class: "guide-table" }, h("thead", {}, h("tr", {}, h("th", {}, "Format"), h("th", {}, "Good for"))),
        h("tbody", {}, [
          ["Excel, CSV", "Translators and spreadsheets. All languages in one table."],
          ["JSON", "Web apps and scripts."],
          ["iOS: String Catalog, .strings, .stringsdict", "Xcode projects."],
          ["Android strings.xml", "Android Studio projects."],
          ["XLIFF", "Translation agencies and their tools."],
          ["Flutter ARB", "Flutter apps."],
        ].map(([format, use]) => h("tr", {}, h("td", {}, h("strong", {}, format)), h("td", {}, use))))),
      tip("One-language formats can download every language at once, as a .zip with the folders your project expects (like values-de or de.lproj)."),
    ],
  },
  {
    id: "find", icon: "search", title: "Find things fast",
    lead: "Search, filters, tags and views help you find any key in seconds, even in big apps.",
    body: () => [
      shot("filters.webp", "Filters: check what you want to see. Inside one menu any checked item counts."),
      h("ul", {},
        h("li", {}, h("strong", {}, "Search: "), "names, values and tags. Press ", kbd("/"), " to jump to the search box."),
        h("li", {}, h("strong", {}, "Type, Tags, Version, Status: "), "check boxes to narrow the list. The chips under the bar show what's on; press × to remove one."),
        h("li", {}, h("strong", {}, "Version: "), "shows keys that have a rule for an app version, like 2.1."),
        h("li", {}, h("strong", {}, "Tags: "), "when you edit a key, type in the Tags box. Pick a tag, or press Enter to make a new one. Click the small color button on a tag to change its color."),
        h("li", {}, h("strong", {}, "Rows or grid: "), "the two buttons at the top right."),
        h("li", {}, h("strong", {}, "Column widths: "), "drag the edge between two column titles to make Key, Tags or Status wider or narrower. Double-click an edge to reset it. The panel remembers your widths."),
        h("li", {}, h("strong", {}, "Light or dark: "), "the screen button next to Publish. System follows your computer. The panel remembers your choice."),
        h("li", {}, h("strong", {}, "Right side or middle: "), "the button in the top corner of a window moves it. The panel remembers your choice."),
        h("li", {}, h("strong", {}, "View as app: "), "pick platforms, versions, countries and more, and the list shows exactly what those apps get. Pick two or more of anything to see them side by side.")),
      shot("grid.webp", "The grid view: bigger previews of each value."),
    ],
  },
  {
    id: "roles", icon: "lock", title: "Who can do what",
    lead: "Three roles keep things safe. An admin adds people and picks their role.",
    body: () => [
      h("table", { class: "guide-table" },
        h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "Editor"), h("th", {}, "Developer"), h("th", {}, "Admin"))),
        h("tbody", {}, [
          ["Change values, rules and tags", true, true, true],
          ["Publish and undo", true, true, true],
          ["Add, rename and delete keys; change types", false, true, true],
          ["App settings and the keys for apps", false, true, true],
          ["Add apps and people", false, false, true],
        ].map(([what, ...cells]) => h("tr", {}, h("td", {}, what), cells.map((ok) => h("td", {}, ok ? icon("check", 15) : h("span", { class: "muted" }, "–"))))))),
      tip("Keys that were ever Live are protected: older app versions may use them. Their name and type are locked, and they can only be deprecated, not deleted. So old apps never break."),
    ],
  },
  {
    id: "developers", icon: "rocket", title: "For developers",
    lead: "How SkipUpdate works in your code, in short.",
    body: () => [
      p("Setting up an app? ", h("a", { class: "text-link", href: "#/guide/connect" }, "Connect your app"), " walks you through it step by step, with your keys already in the code."),
      steps(
        ["Generate code.", "The CLI turns your keys into typed constants (Swift, Kotlin, Dart, TypeScript) and built-in defaults, so the app works offline and on the very first launch. There are SDKs for iOS, Android, Flutter, React Native and the web."],
        ["Start the SDK once.", "With the Test key in debug builds and the Live key in store builds."],
        ["Read values.", h("span", { class: "mono" }, "SUString.HOME_TITLE, SUColor.PRIMARY, SUBool.NEW_CHECKOUT"), " — a typo is a build error, not a crash."]),
      h("h2", {}, "Rules and testing"),
      h("ul", {},
        h("li", {}, "The SDK sends the platform, app version and build by itself. Version rules just work."),
        h("li", {}, "For share-of-users rules, the SDK makes a random install id once. It isn't linked to a person or a device."),
        h("li", {}, "To test a country rule, start the SDK with ", h("span", { class: "mono" }, "country: \"DE\""), ". The samples take ", h("span", { class: "mono" }, "-suCountry DE"), ", the extra ", h("span", { class: "mono" }, "suCountry"), " or ", h("span", { class: "mono" }, "?country=DE"), "."),
        h("li", {}, "Old app versions never break: keys in a Live release can't be deleted or change type, and a value an old app doesn't know falls back to its built-in one.")),
      h("h2", {}, "Your own backend"),
      p("Your servers can read keys, texts and translations too, with a secret key from Settings → Server API keys. For example, send a push message in the user's language, or stop a release when translations are missing. Everything is in the ", h("a", { class: "text-link", href: "#/docs" }, "API docs"), ", with a “Try it” button for every request."),
      p("AI coding tools can use SkipUpdate too: see ", h("a", { class: "text-link", href: "#/guide/ai" }, "Use it with AI"), "."),
    ],
  },
  {
    id: "ai", icon: "sparkle", title: "Use it with AI",
    lead: "AI coding tools like Claude Code, Cursor and VS Code can use SkipUpdate while they write your app's code. They reuse your texts and constants, add new ones, and never publish.",
    body: () => [
      h("h2", {}, "Set it up once"),
      steps(
        ["Make an AI key.", "Your name (top right) → AI access → Make an AI key. Pick “Look and make changes”."],
        ["Get the helper.", "Copy the command in step 2 into a terminal. It downloads two small files to your computer."],
        ["Connect your tool.", "Copy the command in step 3 and paste your AI key when it asks. Then restart the tool.", shot("ai.webp", "The AI access page shows each step, with commands to copy.")],
        ["Link your app's project.", "Open the project in the AI tool and ask: “Check the SkipUpdate connection and link this project.” It saves skipupdate.json, which you can commit."]),
      h("h2", {}, "Then just work"),
      p("Ask for features like always, for example “Add a Try again button to the payment error screen.” For every text and constant, the AI checks SkipUpdate first:"),
      example(
        ["The text is already there", "The AI uses it: SUString.PAYMENT_RETRY_BUTTON"],
        ["It isn't there yet", "The AI adds it as an unpublished change, marked “by AI”"],
        ["A key with that name has another text", "The AI keeps it as it is and asks you"],
        ["The key is deprecated", "The AI doesn't use it in new code"],
        ["It isn't on Live yet", "The AI reminds you to publish before the release"],
        ["Only new app versions should change", "The AI adds a version rule, so old versions keep theirs"],
        ["It looks like a password or a secret key", "Refused: every app gets the values, and anyone can read them"]),
      h("h2", {}, "Look and publish"),
      p("Changes from AI have a pink “by AI” badge in the key list and in Publish, and the activity log names the tool. To see only them: Status → Changed by AI. Look, fix if needed, then publish like always. Only people can publish."),
      tip("The AI works as you, with your role. An editor's AI can change values but not add keys, just like an editor. Revoke a key on the AI access page and its tool loses access at once."),
      p(h("a", { class: "button", href: "#/ai" }, icon("sparkle", 14), "Open AI access")),
    ],
  },
];

// ---------- "Connect your app": the steps for each platform, with the app's own keys in the code ----------

const REPO = "https://github.com/h-niknam/skipupdate";
const NODE = "It needs Node.js 18 or newer, from nodejs.org.";
const note = (text) => h("p", { class: "muted small" }, text);

// The code people copy. {test} and {live} are filled in with their own keys.
const IOS_KEYS = `{
  "testKey": "{test}",
  "liveKey": "{live}"
}`;
const IOS_VIEW = `import SwiftUI

struct ContentView: View {
    var body: some View {
        Text(SUString.HOME_TITLE)
            .padding()
    }
}`;
const ANDROID_PLUGIN = `id("com.skipupdate") version "0.2.0"`;
const ANDROID_KEYS = `skipupdate {
    testKey = "{test}"
    liveKey = "{live}"
}`;
const ANDROID_VIEW = `@Composable
fun Greeting(name: String, modifier: Modifier = Modifier) {
    Text(text = SUString.HOME_TITLE, modifier = modifier)
}`;
const WEB_PLUGIN = `import { defineConfig } from "vite";
import skipupdate from "skipupdate/vite";

export default defineConfig({
  plugins: [
    skipupdate({
      testKey: "{test}",
      liveKey: "{live}",
    }),
  ],
});`;
const WEB_MAIN = `import { SU } from "skipupdate";
import { SUString } from "./su";

function render() {
  const title = document.querySelector("h1");
  if (title) title.textContent = SUString.HOME_TITLE;
}
render();
SU.onChange(render); // runs again when you publish`;
const FLUTTER_MAKE = `dart run skipupdate --test-key "{test}" --live-key "{live}"`;
const FLUTTER_MAIN = `import 'package:flutter/material.dart';
import 'package:skipupdate/skipupdate.dart';
import 'su.dart';

void main() {
  runApp(const SkipUpdateScope(start: startSkipUpdate, child: MyApp()));
}`;
const RN_INSTALL = `npm install skipupdate-react-native
npx expo install @react-native-async-storage/async-storage`;
const RN_PLUGIN = `const { getDefaultConfig } = require("expo/metro-config");
const { withSkipUpdate } = require("skipupdate-react-native/metro");

const config = getDefaultConfig(__dirname);

module.exports = withSkipUpdate(config, {
  testKey: "{test}",
  liveKey: "{live}",
});`;
const RN_APP = `import { Text } from "react-native";
import { useSkipUpdate } from "skipupdate-react-native";
import { SUString } from "./src/su";

export default function App() {
  const su = useSkipUpdate(); // redraws when you publish
  if (!su.ready) return null; // a few milliseconds, while saved values load
  return <Text>{SUString.HOME_TITLE}</Text>;
}`;

/**
 * Each platform's steps, between the two that every platform shares: "Put something on Test" first and "Try it"
 * last. Step 3 is "Make the code file", since other steps point to it. Where a plugin makes the code (Android's build,
 * the web's Vite and React Native's Metro), there's no such step: `made` and `later` say how instead. iOS and Flutter
 * make the file with a right-click or a command, so `later` says to do that again.
 * `code(where, text, wrap)` makes a block with a Copy button.
 */
const MADE = "Step 3 makes your code from what's on Test";
const LATER = "Publish them to Test, then run the command from step 3 again. Your code file gets the new names.";
const PLATFORMS = [
  {
    id: "ios", label: "iOS", needs: "For iOS 15 or newer, with SwiftUI or UIKit.", reopen: "Close your app and open it again",
    later: "Publish them to Test, then in Xcode right-click your project and pick SkipUpdatePlugin again. Your code file gets the new names.",
    steps: (code) => [
      ["Add SkipUpdate to your project.", "In Xcode, open File → Add Package Dependencies. Paste this link in the search box at the top, press Add Package, then press Add Package once more.",
        code("Package link", REPO)],
      ["Make the code file.", "In Xcode, click the folder with ContentView.swift in it, press ⌘N, pick Empty (under Other) and save it as skipupdate.json. Paste this in it:",
        code("skipupdate.json", IOS_KEYS),
        "Then right-click your project at the top of the list on the left, and pick SkipUpdatePlugin. When Xcode asks, let it go online and change files. You get SU.swift next to skipupdate.json, with a name for each of your keys and your values built in, so the app also works offline. It starts SkipUpdate by itself: when you run the app from Xcode, it uses the Test key. TestFlight and App Store builds use the Live key.",
        note("Xcode 16 and newer adds SU.swift to your app by itself. In an older project, drag it into Xcode once. You can commit both keys: they only read, and they're inside your app anyway.")],
      ["Show a value.", "Use your keys by name. Type SUString. and Xcode lists all your texts. On iOS 17 and newer, the screen redraws by itself when you publish.",
        code("ContentView.swift", IOS_VIEW),
        note("HOME_TITLE is an example: use any of your keys. Colors and flags work the same way, like SUColor.PRIMARY.color and SUBool.NEW_CHECKOUT. On iOS 15 and 16, add import SkipUpdate and @ObservedObject private var su = SU.shared to the views that show values. With UIKit, set label.text = SUString.HOME_TITLE, and set it again when SU.didChangeNotification comes.")],
    ],
  },
  {
    id: "android", label: "Android", needs: "For Android 7.0 (API 24) or newer, with Jetpack Compose or views, in a project from Android Studio 2024 or newer.", reopen: "Close your app and open it again",
    made: "Each build of your app makes your code from what's on Test",
    later: "Publish them to Test, then build your app again. Your code gets the new names.",
    steps: (code) => [
      ["Add SkipUpdate to your project.", "Open app/build.gradle.kts. Add the first line inside plugins { } at the top, and the second part at the very end of the file. Then press Sync Now at the top.",
        code("Inside plugins { }", ANDROID_PLUGIN),
        code("At the end of app/build.gradle.kts", ANDROID_KEYS),
        "That's all the setup. Each build makes your code, with a name for each of your keys, and builds in your values and pictures, so the app also works offline. When you press Run in Android Studio, the app uses the Test key. Play Store builds use the Live key.",
        note("You can commit both keys: they only read, and they're inside your app anyway.")],
      ["Show a value.", "In MainActivity.kt, change Greeting() like this. Type SUString. and Android Studio lists all your texts. The screen redraws by itself when you publish.",
        code("MainActivity.kt", ANDROID_VIEW),
        note("HOME_TITLE is an example: use any of your keys. Using views instead of Compose? Set title.text = SUString.HOME_TITLE, and set it again inside SU.addListener { }.")],
    ],
  },
  {
    id: "web", label: "Web", needs: "For websites and web apps built with Vite: plain JavaScript, TypeScript, React, Vue and more.", reopen: "Reload the page",
    made: "Each time your app runs, it makes your code from what's on Test",
    later: "Publish them to Test, then start your app again. Your code file gets the new names.",
    steps: (code) => [
      ["Add SkipUpdate to your project.", "In your project's folder, run this:",
        code("Terminal", "npm install skipupdate")],
      ["Add the Vite plugin.", "Open vite.config.ts in your project's folder (make it if there's none) and add the SkipUpdate parts. Keep the plugins you have, like react().",
        code("vite.config.ts", WEB_PLUGIN),
        "That's all the setup. Each time your app runs or builds, it makes src/su.ts, with a name for each of your keys and your values built in, so the page shows them right away. While you work, the app uses the Test key. vite build uses the Live key.",
        note("You can commit both keys: they only read, and they're inside your app anyway. Not using Vite? The web SDK's README on GitHub shows how to make the code file with a command.")],
      ["Show a value.", "Import your keys from ./su, like in src/main.ts: that also starts SkipUpdate. SU.onChange runs render() again when you publish.",
        code("src/main.ts", WEB_MAIN),
        note("HOME_TITLE is an example: use any of your keys. With React, Vue and others, draw again in SU.onChange.")],
    ],
  },
  {
    id: "flutter", label: "Flutter", needs: "For Flutter 3.27 or newer, on iOS, Android and the web.", reopen: "Restart your app",
    later: "Publish them to Test, then run dart run skipupdate again: it saved your keys, so that's all it needs. Your code file gets the new names.",
    steps: (code) => [
      ["Add SkipUpdate to your project.", "In your project's folder, the one with pubspec.yaml, run this:",
        code("Terminal", "flutter pub add skipupdate")],
      ["Make the code file.", "Run this too. You get lib/su.dart, with a name for each of your keys and your values built in, so the app also works offline. It saves your keys in skipupdate.json, so next time it's just dart run skipupdate.",
        code("Terminal", FLUTTER_MAKE, true),
        note("You can commit both keys: they only read, and they're inside your app anyway. Pictures too: list assets/su-assets/ under flutter: assets: in pubspec.yaml, and they're built in as well.")],
      ["Start SkipUpdate when the app opens.", "In lib/main.dart, change main() like this, and keep your own MyApp. Debug builds use the Test key, and release builds use the Live key. SkipUpdateScope redraws the app when you publish.",
        code("lib/main.dart", FLUTTER_MAIN)],
      ["Show a value.", "Use your keys by name in any widget. Type SUString. and your editor lists all your texts. In other files, import su.dart first.",
        code("Any widget", "Text(SUString.HOME_TITLE)"),
        note("HOME_TITLE is an example: use any of your keys.")],
    ],
  },
  {
    id: "react-native", label: "React Native", needs: "For Expo (also Expo Go) and React Native 0.72 or newer.", reopen: "Reload the app (press r where Expo runs)",
    made: "Each time Metro starts, it makes your code from what's on Test",
    later: "Publish them to Test, then start Metro again (npx expo start). Your code file gets the new names.",
    steps: (code) => [
      ["Add SkipUpdate to your project.", "In your project's folder, run these two lines. AsyncStorage keeps your values between launches.",
        code("Terminal", RN_INSTALL),
        note("No Expo? Install @react-native-async-storage/async-storage with npm instead, and run pod install in the ios folder.")],
      ["Add the Metro plugin.", "Open metro.config.js in your project's folder and wrap your config like this. No such file? Make it with npx expo customize metro.config.js first.",
        code("metro.config.js", RN_PLUGIN),
        "That's all the setup. Each time Metro starts, it makes src/su.ts, with a name for each of your keys and your values built in, plus your pictures in assets/su-assets, so the app also works offline. Debug builds use the Test key, and store builds use the Live key.",
        note("You can commit both keys: they only read, and they're inside your app anyway. No Expo? Take getDefaultConfig from @react-native/metro-config instead.")],
      ["Show a value.", "Import your keys from ./src/su: that also starts SkipUpdate. Call useSkipUpdate() in every component that shows values: it redraws them when you publish.",
        code("App.tsx", RN_APP),
        note("HOME_TITLE is an example: use any of your keys. Using Expo Router? Import from \"../src/su\" in app/_layout.tsx and your screens.")],
    ],
  },
];

function connectBody() {
  // app: undefined while the apps load, null without one, else { name, testRelease, keys } (keys: false = not loaded).
  const fill = { test: "YOUR_TEST_KEY", live: "YOUR_LIVE_KEY", app: undefined };
  const filled = (text) => text.replaceAll("{test}", fill.test).replaceAll("{live}", fill.live);
  let blocks = [];
  const code = (where, text, wrap = false) => {
    const pre = h("pre", { class: wrap ? "wrap" : null }, filled(text));
    blocks.push({ pre, text });
    return h("div", { class: "snippet" },
      h("div", { class: "snippet-head" }, h("span", {}, where),
        h("button", { class: "icon-button", "aria-label": `Copy the code for ${where}`, onclick: () => copyText(filled(text)) }, icon("copy", 14))),
      pre);
  };

  const keysHint = h("p", { class: "muted small", "aria-live": "polite" });
  const testState = h("p");
  const update = () => {
    for (const block of blocks) block.pre.textContent = filled(block.text);
    const { app } = fill;
    keysHint.textContent = app === undefined ? "" : app?.keys
      ? `Your keys for ${app.name} are already in the code below. Just copy and paste.`
      : "Copy your two keys from Settings → Keys for your apps, and paste them where the code says YOUR_TEST_KEY and YOUR_LIVE_KEY.";
    const empty = "add a Text key called HOME_TITLE, type “Hello!”, press Save, then Publish and pick Test.";
    const made = platform.made ?? MADE;
    testState.textContent = !app ? `${made}. If Test is still empty, ${empty}`
      : app.testRelease ? `${made}. ${app.name} has release #${app.testRelease} there, so you're ready.`
        : `${made}, and ${app.name} has nothing there yet. So first ${empty}`;
  };

  let platform = PLATFORMS.find((x) => x.id === pref("guidePlatform", "")) ?? PLATFORMS[0];
  const stepsBox = h("div");
  const later = h("li");
  const buttons = PLATFORMS.map((x) => h("button", { type: "button", onclick: () => { platform = x; setPref("guidePlatform", x.id); draw(); } }, x.label));
  const draw = () => {
    buttons.forEach((button, i) => {
      button.classList.toggle("on", PLATFORMS[i] === platform);
      button.setAttribute("aria-pressed", String(PLATFORMS[i] === platform));
    });
    blocks = [];
    stepsBox.replaceChildren(
      note(platform.needs),
      steps(
        ["Put something on Test.", testState],
        ...platform.steps(code),
        ["Try it.", `Change HOME_TITLE here in the panel, press Save, then Publish and pick Test. ${platform.reopen}: the new text is there. No new build needed.`]));
    later.replaceChildren(h("strong", {}, "New keys later? "), platform.later ?? LATER);
    update();
  };

  // The app picker fills in that app's keys. It remembers the last app (Settings → “Use it in code” sets it too).
  let apps = [];
  let asked = 0;
  const appSelect = h("select", { onchange: () => pickApp(appSelect.value) });
  const appRow = h("label", { class: "connect-row", hidden: true }, h("span", {}, "Your app"), appSelect);
  const pickApp = async (id) => {
    const app = apps.find((a) => a.id === id);
    if (!app) return;
    const mine = ++asked;
    setPref("guideApp", id);
    let env = null;
    try {
      env = (await get(`/api/apps/${id}`)).environments;
    } catch {
      // The placeholders stay, and the hint says where the keys are.
    }
    if (mine !== asked) return; // another app was picked meanwhile
    Object.assign(fill, env
      ? { test: env.test.key, live: env.live.key, app: { name: app.name, testRelease: env.test.release?.number ?? null, keys: true } }
      : { test: "YOUR_TEST_KEY", live: "YOUR_LIVE_KEY", app: { name: app.name, testRelease: app.testRelease, keys: false } });
    update();
  };
  get("/api/apps").then(({ apps: list }) => {
    apps = list;
    if (!apps.length) {
      fill.app = null;
      return update();
    }
    appSelect.replaceChildren(...apps.map((a) => h("option", { value: a.id }, a.name)));
    const start = apps.find((a) => a.id === pref("guideApp", "")) ?? apps[0];
    appSelect.value = start.id;
    appRow.hidden = false;
    pickApp(start.id);
  }).catch(() => {
    fill.app = null;
    update();
  });

  draw();
  return [
    h("div", { class: "connect-setup" },
      appRow,
      h("div", { class: "connect-row" }, h("span", { id: "connect-made-with" }, "Made with"),
        h("div", { class: "segmented", role: "group", "aria-labelledby": "connect-made-with" }, buttons)),
      keysHint),
    stepsBox,
    h("h2", {}, "Good to know"),
    h("ul", {},
      later,
      h("li", {}, h("strong", {}, "Only Live reaches people. "), "Store builds use the Live key, so people get a change only when you publish it to Live."),
      h("li", {}, h("strong", {}, "Your own server? "), "The same steps work there. Each key has its server's address in it."),
      h("li", {}, h("strong", {}, "Want more? "), "Version rules, testing a country, and your own backend are in ",
        h("a", { class: "text-link", href: "#/guide/developers" }, "For developers"), ". Every SDK has more examples ",
        h("a", { class: "text-link", href: REPO, target: "_blank", rel: "noopener" }, "on GitHub"), ".")),
  ];
}

export function guidePage(shell, chapterId) {
  const index = Math.max(0, CHAPTERS.findIndex((c) => c.id === chapterId));
  const chapter = CHAPTERS[index];
  const prev = CHAPTERS[index - 1];
  const next = CHAPTERS[index + 1];
  shell(h("div", { class: "guide" },
    h("nav", { class: "guide-nav", "aria-label": "Guide chapters" }, h("h3", {}, "Guide"),
      CHAPTERS.map((c, i) => h("a", { href: `#/guide/${c.id}`, class: c === chapter ? "on" : "", "aria-current": c === chapter ? "page" : null },
        h("span", { class: "guide-nav-number" }, String(i + 1)), c.title))),
    h("article", { class: "guide-body" },
      h("span", { class: "guide-kicker" }, `Chapter ${index + 1} of ${CHAPTERS.length}`),
      h("h1", {}, chapter.title),
      h("p", { class: "guide-lead" }, chapter.lead),
      chapter.body(),
      h("div", { class: "guide-next" },
        prev ? h("a", { href: `#/guide/${prev.id}` }, icon("back", 14), prev.title) : h("span"),
        next ? h("a", { href: `#/guide/${next.id}` }, next.title, icon("right", 14)) : h("span")))), { tab: "guide" });
  window.scrollTo(0, 0);
}
