// SkipUpdate React Native SDK. Works with Expo and bare React Native; no native code.
//
//   import AsyncStorage from "@react-native-async-storage/async-storage";
//   import { SU, useSkipUpdate } from "skipupdate-react-native";
//   import { SU_DEFAULTS, SUString } from "./su";             // generated: skipupdate pull --react-native src/su.ts
//
//   SU.start({ key: "https://su_live_…@your-server", defaults: SU_DEFAULTS, storage: AsyncStorage, version: "1.2.0" });
//
//   function Title() {
//     useSkipUpdate();                                       // re-renders when values change
//     return <Text>{SUString.HOME_TITLE}</Text>;
//   }
import { useSyncExternalStore } from "react";
import { AppState, Appearance, I18nManager, Platform, Settings } from "react-native";
import { createSkipUpdate, type SUHost, type SUState } from "./core.js";

export { parseClientKey } from "./core.js";
export type {
  SUAppearance, SUArgs, SUClientKey, SUDefaults, SUDimension, SUImageSource, SUKey, SUOptions, SUPayload, SUResizeMode,
  SUSizeValue, SUState, SUStorage, SUValueType,
} from "./core.js";

/** The device's preferred languages: iOS's list, then the app's locale, then Intl's. */
function deviceLanguages(): string[] {
  const tags: string[] = [];
  const add = (tag: unknown) => {
    if (typeof tag === "string" && tag) tags.push(tag.replace(/_/g, "-"));
  };
  try {
    if (Platform.OS === "ios") {
      const preferred = Settings.get("AppleLanguages"); // Settings is iOS only
      if (Array.isArray(preferred)) preferred.forEach(add);
    }
  } catch {}
  try {
    add(I18nManager.getConstants?.().localeIdentifier);
  } catch {}
  try {
    add(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {}
  return [...new Set(tags)];
}

const host: SUHost = {
  platform: () => Platform.OS,
  deviceLanguages,
  systemDark: () => Appearance.getColorScheme() === "dark",
  onAppearanceChange(callback) {
    const subscription = Appearance.addChangeListener(() => callback());
    return () => subscription.remove();
  },
  // "inactive" (iOS: a call, Control Center) and "unknown" (before the first event) still count as the foreground.
  isForeground: () => AppState.currentState !== "background",
  onForegroundChange(callback) {
    let background = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background" && !background) {
        background = true;
        callback(false);
      } else if (next === "active" && background) {
        background = false;
        callback(true);
      }
    });
    return () => subscription.remove();
  },
  dev: () => typeof __DEV__ !== "undefined" && __DEV__ === true,
};

/** SkipUpdate: call SU.start() once, then read values through the generated SUString, SUColor, … (or SU.string(), …). */
export const SU = createSkipUpdate(host);

const subscribe = (onChange: () => void) => SU.onChange(onChange);
const getState = () => SU.getState();

/**
 * Re-renders the component whenever SkipUpdate values change (a download, the language, light/dark). Returns the
 * SDK's state: `ready` turns true once the values saved on the device are loaded, so an app can keep its splash
 * screen up until then.
 */
export function useSkipUpdate(): SUState {
  return useSyncExternalStore(subscribe, getState, getState);
}
