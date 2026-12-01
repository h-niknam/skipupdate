/** What `withSkipUpdate(config, { … })` takes in metro.config.js. */
export interface SkipUpdateOptions {
  /** Your Test key (https://su_test_…), from the SkipUpdate panel: Settings → Keys for your apps. Used in development. */
  testKey: string;
  /** Your Live key (https://su_live_…). Store builds start with it, and their bundle step needs it. */
  liveKey?: string;
  /** Where the file goes, from the project folder. Default: src/su.ts (src/su.js without a tsconfig.json). */
  file?: string;
  /** Where the images built in go, from the project folder. Default: assets/su-assets. */
  assets?: string;
  /** Start SkipUpdate when your app first imports the file. Default: true. False: call startSkipUpdate() yourself. */
  autoStart?: boolean;
  /** The app's version, for version rules. Default: expo.version in app.json. */
  version?: string;
  /** Use the values saved by the last download instead of asking the server. Default: false. */
  offline?: boolean;
}

/**
 * SkipUpdate's Metro plugin: each time Metro starts, writes src/su.ts (SUString and the others, the values and images
 * built in, and the code that starts SkipUpdate), then gives back `config` as it is.
 */
export declare function withSkipUpdate<T>(config: T, options: SkipUpdateOptions): T;

/** True when this process makes a store build's bundle (`--dev false`, `expo export`, `--no-dev`). */
export declare function isReleaseBundle(argv: readonly string[], env: Record<string, string | undefined>): boolean;
