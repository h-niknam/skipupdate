// Before `npm pack` / `npm publish`: puts the CLI (../cli) in this package as bin/, so `npx skipupdate pull` works.
// npm only packs files inside this folder, so they are copied; bin/ is not in git.
import { copyFileSync, mkdirSync } from "node:fs";

const bin = new URL("../bin/", import.meta.url);
mkdirSync(bin, { recursive: true });
for (const file of ["skipupdate.mjs", "mcp.mjs"]) copyFileSync(new URL(`../../cli/${file}`, import.meta.url), new URL(file, bin));
console.log("Copied the CLI to bin/.");
