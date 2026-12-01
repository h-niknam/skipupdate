// A stand-in for the parts of React Native the SDK uses, with switches for tests.
const appStateListeners = new Set();
const appearanceListeners = new Set();

export const Platform = { OS: "ios" };

export const AppState = {
  currentState: "active",
  addEventListener(type, listener) {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  },
};

let colorScheme = "light";
export const Appearance = {
  getColorScheme: () => colorScheme,
  addChangeListener(listener) {
    appearanceListeners.add(listener);
    return { remove: () => appearanceListeners.delete(listener) };
  },
};

export const I18nManager = { getConstants: () => ({ isRTL: false, localeIdentifier: I18nManager.locale }), locale: "en_US" };

export const Settings = {
  values: { AppleLanguages: ["en-US"] },
  get(key) {
    if (Platform.OS !== "ios") throw new Error("Settings is not yet supported on Android");
    return Settings.values[key];
  },
};

/** Test switches. */
export const control = {
  setAppState(state) {
    AppState.currentState = state;
    for (const listener of [...appStateListeners]) listener(state);
  },
  setColorScheme(scheme) {
    colorScheme = scheme;
    for (const listener of [...appearanceListeners]) listener({ colorScheme: scheme });
  },
  listeners: () => ({ appState: appStateListeners.size, appearance: appearanceListeners.size }),
};
