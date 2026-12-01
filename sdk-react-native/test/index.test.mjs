// dist/index.js on stand-ins for React and React Native: the platform, the foreground, light/dark, the device's
// languages and the hook. Run: npm test
import "./stubs/register.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { KEY, fakeServer, fakeStorage, fixture, settle } from "./helpers.mjs";

const { SU, useSkipUpdate, parseClientKey } = await import("skipupdate-react-native");
const { AppState, I18nManager, Platform, Settings, control } = await import("react-native");
const react = await import("react");

test("Platform.OS is sent as the platform; iOS's preferred languages come from Settings", async () => {
  const server = fakeServer(fixture("payload-v1"));
  Settings.values.AppleLanguages = ["ru-RU", "en-US"];
  await SU.start({ key: KEY, storage: fakeStorage() });
  await SU.refresh();
  assert.equal(server.requests[0].url.searchParams.get("platform"), "ios");
  assert.equal(SU.language, "ru");
  assert.equal(typeof parseClientKey, "function");
});

test("Android: no Settings (it would throw); the app's locale from I18nManager", async () => {
  Platform.OS = "android";
  I18nManager.locale = "de_DE";
  const server = fakeServer(fixture("payload-v1"));
  try {
    await SU.start({ key: KEY, storage: fakeStorage() });
    await SU.refresh();
    assert.equal(server.requests[0].url.searchParams.get("platform"), "android");
    assert.equal(SU.language, "de");
  } finally {
    Platform.OS = "ios";
    I18nManager.locale = "en_US";
    Settings.values.AppleLanguages = ["en-US"];
  }
});

test("AppState: back from the background fetches right away; inactive (iOS) doesn't count as background", async () => {
  const server = fakeServer(fixture("payload-v1"));
  await SU.start({ key: KEY, storage: fakeStorage() });
  await SU.refresh();
  const before = server.requests.length;
  control.setAppState("inactive");
  control.setAppState("active");
  await settle();
  assert.equal(server.requests.length, before); // a call or Control Center: no new request
  control.setAppState("background");
  control.setAppState("active");
  await settle();
  assert.equal(server.requests.length, before + 1);
  assert.equal(control.listeners().appState, 1); // restarts replace the listener
});

test("Appearance: the system switching to dark changes colors and notifies", async () => {
  fakeServer(fixture("payload-v1"));
  await SU.start({ key: KEY, storage: fakeStorage() });
  await SU.refresh();
  let calls = 0;
  const stop = SU.onChange(() => calls++);
  control.setColorScheme("dark");
  assert.deepEqual([calls, SU.isDark, SU.color("PRIMARY")], [1, true, "#4C8DFF"]);
  control.setColorScheme("light");
  stop();
  assert.equal(control.listeners().appearance, 1);
});

test("useSkipUpdate(): useSyncExternalStore with stable subscribe and snapshot functions, a new state after changes", async () => {
  fakeServer(fixture("payload-v1"));
  await SU.start({ key: KEY, storage: fakeStorage() });
  await SU.refresh();
  const first = useSkipUpdate();
  const again = useSkipUpdate();
  assert.equal(first, again);
  assert.equal(first.ready, true);
  assert.equal(first.release, 1);
  const [a, b] = react.calls.slice(-2);
  assert.equal(a.subscribe, b.subscribe);
  assert.equal(a.getSnapshot, b.getSnapshot);
  let rendered = 0;
  const unsubscribe = a.subscribe(() => rendered++);
  SU.language = "de";
  assert.equal(rendered, 1);
  assert.notEqual(useSkipUpdate(), first);
  assert.equal(useSkipUpdate().language, "de");
  unsubscribe();
  SU.language = null;
  assert.equal(rendered, 1);
  assert.equal(AppState.currentState, "active");
});
