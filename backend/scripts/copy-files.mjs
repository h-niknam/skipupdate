// Copies files the panel serves but doesn't own. Runs before `npm run dev`, `npm run deploy` (and the :demo ones).
//   panel/cli/      the CLI, so people can download it from their own SkipUpdate server (/cli/skipupdate.mjs, /cli/mcp.mjs),
//                   used by the panel's "AI access" steps
//   panel/preview/  the web sample app ("Shop") with the web SDK, for the demo's live preview (/preview/?key=…).
//                   Its imports point at ./skipupdate.js instead of an import map, because the panel's security
//                   policy allows no inline scripts. Build the SDK first (cd sdk-web && npm run build).
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const cli = join(root, "panel", "cli");
mkdirSync(cli, { recursive: true });
for (const file of ["skipupdate.mjs", "mcp.mjs"]) copyFileSync(join(root, "cli", file), join(cli, file));

const preview = join(root, "panel", "preview");
const sdk = join(root, "sdk-web", "dist", "skipupdate.js");
if (existsSync(sdk)) {
  mkdirSync(preview, { recursive: true });
  copyFileSync(sdk, join(preview, "skipupdate.js"));
  copyFileSync(join(root, "sample-web", "style.css"), join(preview, "style.css"));
  const pointAtSdk = (code) => code.replaceAll('from "skipupdate"', 'from "./skipupdate.js"');
  for (const file of ["main.js", "su.js"]) writeFileSync(join(preview, file), pointAtSdk(readFileSync(join(root, "sample-web", file), "utf8")));
  const html = readFileSync(join(root, "sample-web", "index.html"), "utf8")
    .replace(/\s*<!--[^]*?-->\s*(?=<script type="importmap">)/i, "") // the comment about the import map
    .replace(/\s*<script type="importmap">[\s\S]*?<\/script>/i, "");
  if (html.includes("importmap")) throw new Error("sample-web/index.html still has an import map; update copy-files.mjs");
  writeFileSync(join(preview, "index.html"), html);
  console.log("Copied the CLI to panel/cli/ and the web sample to panel/preview/.");
} else {
  console.log("Copied the CLI to panel/cli/. (No sdk-web/dist yet, so no panel/preview/: build the web SDK first.)");
}
