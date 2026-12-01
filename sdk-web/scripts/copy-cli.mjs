// Puts the CLI (../cli) in this package as bin/: `npx skipupdate`, the MCP server and the Vite plugin (vite.mjs) use
// it. npm only packs files inside this folder, so they are copied (by npm run build); bin/ is not in git.
import { copyFileSync, mkdirSync } from "node:fs";

const bin = new URL("../bin/", import.meta.url);
mkdirSync(bin, { recursive: true });
for (const file of ["skipupdate.mjs", "mcp.mjs", "build.mjs"]) copyFileSync(new URL(`../../cli/${file}`, import.meta.url), new URL(file, bin));
console.log("Copied the CLI to bin/.");
