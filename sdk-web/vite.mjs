// SkipUpdate's Vite plugin (SPEC.md section 14). In vite.config:
//
//   import skipupdate from "skipupdate/vite";
//
//   export default defineConfig({
//     plugins: [skipupdate({ testKey: "https://su_test_…@skipupdate.com", liveKey: "https://su_live_…@skipupdate.com" })],
//   });
//
// Each time your app runs (vite) or builds (vite build), it downloads your values and writes src/su.ts: SUString and
// the others, the values built in, and the code that starts SkipUpdate. While you work, the app starts with the Test
// key and has Test's values; builds start with the Live key and have Live's values, and leave Test's out.
import { basename, dirname, join, resolve } from "node:path";
import { BuildProblem, NEW_KEYS_FILE, liveVersion, makeWebFile, packageVersion, webFilePlace, writeIfChanged } from "./bin/build.mjs";

/** @param {import("./vite").SkipUpdateOptions} options */
export function skipupdate(options = {}) {
  let state = null; // from configResolved
  let running = null; // the update being made: callers at the same time wait for it
  let again = false; // su-new-keys.json changed while it was being made: make it once more

  function update(fresh = false) {
    if (running) {
      again ||= fresh;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await write();
        } while (again);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  async function write() {
    const { place, live, configDir, logger, where, version } = state;
    const made = await makeWebFile({ dir: configDir, place, options, where, live, version });
    for (const warning of made.warnings) logger.warn(`SkipUpdate: ${warning}`);
    if (made.text !== null && writeIfChanged(place.file, made.text)) logger.info(`SkipUpdate: updated ${place.shown}`, { timestamp: true });
  }

  /** Problems the user can fix read "SkipUpdate: …", without a stack trace in the way. */
  async function updateOrSay(fresh) {
    try {
      await update(fresh);
    } catch (error) {
      if (!(error instanceof BuildProblem)) throw error;
      const problem = new Error(`SkipUpdate: ${error.message}`);
      problem.stack = problem.message;
      throw problem;
    }
  }

  return {
    name: "skipupdate",
    enforce: "pre",

    configResolved(config) {
      const configDir = config.configFile ? dirname(config.configFile) : config.root;
      const place = webFilePlace(configDir, { file: options.file, typedConfig: /\.[cm]?ts$/.test(config.configFile ?? "") });
      state = {
        configDir,
        place,
        fileId: place.file.replace(/\\/g, "/"),
        live: options.live ?? config.command === "build",
        watching: config.command === "build" && Boolean(config.build?.watch),
        version: packageVersion(configDir),
        logger: config.logger,
        where: `Put them in skipupdate({ testKey, liveKey }) in ${basename(config.configFile ?? "vite.config.js")}.`,
        done: false,
      };
    },

    async buildStart() {
      if (!state) throw new Error("SkipUpdate: this plugin is for Vite: put skipupdate() in the plugins of your vite.config.");
      // `vite build --watch` builds again after every change: the values are downloaded for the first build only.
      if (state.watching && state.done) return;
      await updateOrSay(false);
      state.done = true;
    },

    configureServer(server) {
      // AI tools add keys to su-new-keys.json (the SkipUpdate MCP server): the file gets them while the app runs.
      const newKeys = join(state.configDir, NEW_KEYS_FILE);
      server.watcher.add(newKeys);
      const changed = (path) => {
        if (resolve(path) !== newKeys) return;
        updateOrSay(true).catch((error) => state.logger.error(error.message, { timestamp: true }));
      };
      for (const event of ["add", "change", "unlink"]) server.watcher.on(event, changed);
    },

    transform(code, id) {
      if (!state?.live || id.split("?")[0] !== state.fileId) return null;
      const swapped = liveVersion(code);
      if (swapped === code) {
        this.error(`SkipUpdate: ${state.place.shown} was changed by hand, so this build can't switch it to the Live key. Delete it, and SkipUpdate writes it again.`);
      }
      return { code: swapped, map: null };
    },
  };
}

export default skipupdate;
