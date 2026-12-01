// Makes React Native's build file (SPEC.md section 14): src/su.ts and the images built in. index.cjs runs this with
// node and waits for it, because Metro needs its config at once and the file must be there before the first bundle.
//
//   node make.mjs '{"projectRoot": "…", "options": {"testKey": "…", …}, "release": false, "assetExts": […]}'
//
// prints { written, warnings } or { problem } (what the user has to fix) as JSON.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BuildProblem, makeReactNativeFile, writeIfChanged } from "./cli/build.mjs";

/** Writes the file and the images for withSkipUpdate's `options`. `release`: a store build's bundle. */
export async function make(request) {
  const made = await makeReactNativeFile(request);
  if (made.text === null) return { written: null, warnings: made.warnings };
  for (const [file, bytes] of made.images) writeIfChanged(file, bytes);
  return { written: writeIfChanged(made.place.file, made.text) ? made.place.shown : null, warnings: made.warnings };
}

function runDirectly() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (runDirectly()) {
  make(JSON.parse(process.argv[2])).then(
    (result) => process.stdout.write(JSON.stringify(result)),
    (error) => {
      if (!(error instanceof BuildProblem)) {
        console.error(error);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(JSON.stringify({ problem: error.message }));
    },
  );
}
