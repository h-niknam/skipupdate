// Puts SkipUpdate's code maker (../cli/build.mjs and the CLI it uses) in this package as metro/cli/, for the Metro
// plugin. npm only packs files inside this folder, so they are copied (by npm run build); metro/cli/ is not in git.
import { copyFileSync, mkdirSync } from "node:fs";

const target = new URL("../metro/cli/", import.meta.url);
mkdirSync(target, { recursive: true });
for (const file of ["build.mjs", "skipupdate.mjs"]) copyFileSync(new URL(`../../cli/${file}`, import.meta.url), new URL(file, target));
console.log("Copied the code maker to metro/cli/.");
