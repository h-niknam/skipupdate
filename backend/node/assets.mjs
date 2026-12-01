// The panel's static files, served the way Cloudflare's Workers static assets serve them (env.ASSETS.fetch):
// /app is app.html (and /app.html redirects there), /folder/ is folder/index.html, the rules in panel/_headers
// apply (with `! Name` taking a header back off), and anything else is a plain 404.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".webmanifest": "application/manifest+json",
};

/** panel/_headers: [{ match, set: [[name, value]], remove: [name] }] in file order. */
function readRules(root) {
  const file = join(root, "_headers");
  if (!existsSync(file)) return [];
  const rules = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const pattern = line.trim();
      if (!pattern.startsWith("/")) continue; // rules for whole URLs (https://…) only matter on Cloudflare
      const source = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/:\w+/g, "[^/]+");
      rules.push({ match: new RegExp(`^${source}$`), set: [], remove: [] });
    } else if (rules.length) {
      const text = line.trim();
      if (text.startsWith("!")) rules.at(-1).remove.push(text.slice(1).trim());
      else {
        const colon = text.indexOf(":");
        if (colon > 0) rules.at(-1).set.push([text.slice(0, colon).trim(), text.slice(colon + 1).trim()]);
      }
    }
  }
  return rules;
}

export class Assets {
  /** @param {string} root the panel folder */
  constructor(root) {
    this.root = resolve(root);
    this.rules = readRules(this.root);
  }

  /** The file for a path, or null. Dotfiles and _headers aren't served, and nothing outside the folder is. */
  file(pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return null;
    }
    if (decoded.includes("\0") || decoded.split("/").some((part) => part.startsWith(".") || part === "_headers" || part === "_redirects")) return null;
    const path = resolve(this.root, `.${decoded}`);
    if (path !== this.root && !path.startsWith(this.root + sep)) return null;
    return existsSync(path) && statSync(path).isFile() ? path : null;
  }

  headersFor(pathname, file) {
    const headers = new Headers();
    for (const rule of this.rules) {
      if (!rule.match.test(pathname)) continue;
      for (const name of rule.remove) headers.delete(name);
      for (const [name, value] of rule.set) headers.has(name) ? headers.set(name, `${headers.get(name)}, ${value}`) : headers.set(name, value);
    }
    headers.set("Content-Type", TYPES[extname(file).toLowerCase()] ?? "application/octet-stream");
    headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    return headers;
  }

  /** env.ASSETS.fetch(request). */
  async fetch(input) {
    const request = input instanceof Request ? input : new Request(input);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    const url = new URL(request.url);
    const path = url.pathname;
    const redirect = (to) => new Response(null, { status: 307, headers: { Location: to + url.search } });

    let file = null;
    if (path.endsWith("/index.html")) return redirect(path.slice(0, -"index.html".length));
    if (path.endsWith(".html") && this.file(path)) return redirect(path.slice(0, -".html".length));
    if (path.endsWith("/")) file = this.file(`${path}index.html`);
    else {
      file = this.file(path) ?? this.file(`${path}.html`);
      if (!file && this.file(`${path}/index.html`)) return redirect(`${path}/`);
    }
    if (!file) return new Response(null, { status: 404 });

    const stats = statSync(file);
    const etag = `"${createHash("sha1").update(`${file}:${stats.size}:${stats.mtimeMs}`).digest("hex").slice(0, 16)}"`;
    const headers = this.headersFor(path, file);
    headers.set("ETag", etag);
    if (request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
    headers.set("Content-Length", String(stats.size));
    return new Response(request.method === "HEAD" ? null : readFileSync(file), { status: 200, headers });
  }
}
