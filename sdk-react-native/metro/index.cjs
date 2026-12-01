"use strict";
// SkipUpdate's Metro plugin (SPEC.md section 14). In metro.config.js:
//
//   const { withSkipUpdate } = require("skipupdate-react-native/metro");
//
//   module.exports = withSkipUpdate(config, { testKey: "https://su_test_…@skipupdate.com", liveKey: "https://su_live_…@skipupdate.com" });
//
// Each time Metro starts (npx expo start, and the bundle step of a store build), it downloads your values and writes
// src/su.ts: SUString and the others, the values and images built in, and the code that starts SkipUpdate. __DEV__
// picks: development starts with the Test key and has Test's values; store builds start with the Live key and have
// Live's values, and leave Test's out.
const { execFile, execFileSync } = require("node:child_process");
const { watch } = require("node:fs");
const { join } = require("node:path");

const MAKE = join(__dirname, "make.mjs");
const NEW_KEYS_FILE = "su-new-keys.json";
const OPTIONS = ["testKey", "liveKey", "file", "assets", "autoStart", "version", "offline"];
const watching = new Set();

/** Makes src/su.ts now (Metro waits), then gives back `config` as it is. */
function withSkipUpdate(config, options) {
  const projectRoot = (config && config.projectRoot) || process.cwd();
  const request = {
    projectRoot,
    options: Object.fromEntries(OPTIONS.filter((name) => options && options[name] !== undefined).map((name) => [name, options[name]])),
    release: isReleaseBundle(process.argv, process.env),
    assetExts: (config && config.resolver && config.resolver.assetExts) || null,
  };
  const result = makeNow(request);
  for (const warning of result.warnings || []) console.warn(`SkipUpdate: ${warning}`);
  if (result.problem) {
    const problem = new Error(`SkipUpdate: ${result.problem}`);
    problem.stack = problem.message;
    throw problem;
  }
  if (result.written) console.log(`SkipUpdate: updated ${result.written}`);
  if (!request.release && !process.env.CI) watchNewKeys(request);
  return config;
}

function makeNow(request) {
  let output;
  try {
    output = execFileSync(process.execPath, [MAKE, JSON.stringify(request)], {
      encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    });
  } catch (error) {
    throw new Error(`SkipUpdate: couldn't make the code file (${error.message})`);
  }
  return JSON.parse(output);
}

/**
 * True for a store build's bundle: `--dev false` (the bundle step of Android and iOS release builds), `expo export`
 * (EAS Update) and `expo start --no-dev`. Those need the Live key and get the warnings about Live.
 */
function isReleaseBundle(argv, env) {
  const dev = argv.indexOf("--dev");
  if (dev >= 0 && argv[dev + 1] === "false") return true;
  if (argv.includes("--dev=false") || argv.includes("--no-dev")) return true;
  if (argv.slice(2).includes("export") && dev < 0) return true;
  return env.NODE_ENV === "production";
}

/** AI tools add keys to su-new-keys.json (the SkipUpdate MCP server): the file gets them while Metro runs. */
function watchNewKeys(request) {
  if (watching.has(request.projectRoot)) return;
  watching.add(request.projectRoot);
  let timer = null;
  let running = false;
  let again = false;
  const make = () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    execFile(process.execPath, [MAKE, JSON.stringify(request)], { encoding: "utf8", timeout: 120000, windowsHide: true }, (error, stdout) => {
      running = false;
      try {
        if (error) throw error;
        const result = JSON.parse(stdout);
        for (const warning of result.warnings || []) console.warn(`SkipUpdate: ${warning}`);
        if (result.problem) console.warn(`SkipUpdate: ${result.problem}`);
        else if (result.written) console.log(`SkipUpdate: updated ${result.written}`);
      } catch (problem) {
        console.warn(`SkipUpdate: couldn't update the code file (${problem.message})`);
      }
      if (again) {
        again = false;
        make();
      }
    });
  };
  try {
    const watcher = watch(request.projectRoot, (event, name) => {
      if (name !== NEW_KEYS_FILE) return;
      clearTimeout(timer);
      timer = setTimeout(make, 100);
      timer.unref();
    });
    watcher.on("error", () => {});
    watcher.unref(); // never keeps a bundle command running
  } catch {
    // can't watch here: the next start of Metro picks the keys up
  }
}

module.exports = { withSkipUpdate, isReleaseBundle };
