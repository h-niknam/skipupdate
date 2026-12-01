import type { Plugin } from "vite";

/** What `skipupdate({ … })` takes in vite.config. */
export interface SkipUpdateOptions {
  /** Your Test key (https://su_test_…), from the SkipUpdate panel: Settings → Keys for your apps. Used while you work. */
  testKey: string;
  /** Your Live key (https://su_live_…). Builds start with it. `vite build` needs it, unless `live` is false. */
  liveKey?: string;
  /** Where the file goes, from the folder of vite.config. Default: src/su.ts (src/su.js without a tsconfig.json). */
  file?: string;
  /** Start SkipUpdate when your app first imports the file. Default: true. False: call startSkipUpdate() yourself. */
  autoStart?: boolean;
  /** Use the Live key and Live's values. Default: true in `vite build`, false in `vite`. False for a test site's build. */
  live?: boolean;
  /** Use the values saved by the last download instead of asking the server. Default: false. */
  offline?: boolean;
}

/**
 * SkipUpdate's Vite plugin. Each time your app runs or builds, it writes src/su.ts: SUString and the others, the
 * values built in, and the code that starts SkipUpdate (with the Test key while you work, the Live key in builds).
 */
export declare function skipupdate(options: SkipUpdateOptions): Plugin;
export default skipupdate;
