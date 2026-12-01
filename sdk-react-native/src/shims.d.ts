// The few React and React Native APIs the SDK uses, so it builds without installing React Native. Apps compile
// against the real packages: dist/index.d.ts doesn't mention these types. Not shipped.
declare module "react" {
  export function useSyncExternalStore<T>(subscribe: (onChange: () => void) => () => void, getSnapshot: () => T, getServerSnapshot?: () => T): T;
}

declare module "react-native" {
  interface Subscription {
    remove(): void;
  }
  export const Platform: { OS: string };
  export const AppState: {
    currentState: string | null | undefined;
    addEventListener(type: "change", listener: (state: string) => void): Subscription;
  };
  export const Appearance: {
    getColorScheme(): string | null | undefined;
    addChangeListener(listener: (preferences: { colorScheme?: string | null }) => void): Subscription;
  };
  export const I18nManager: { getConstants?(): { localeIdentifier?: string | null } };
  export const Settings: { get(key: string): unknown };
}

// Globals React Native (and Node) have; the ES2020 library leaves them out.
declare const __DEV__: boolean | undefined;
declare const console: {
  log(...data: unknown[]): void;
  warn(...data: unknown[]): void;
  error(...data: unknown[]): void;
};
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;
declare function setInterval(callback: () => void, ms: number): unknown;
declare function clearInterval(id: unknown): void;
