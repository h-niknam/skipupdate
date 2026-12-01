// SkipUpdate backend: the app endpoints (/v1/config, /v1/assets), the server API for your own backends (the rest of
// /v1, with a secret key), the API for AI coding tools (/ai/v1, with an AI key, used by `skipupdate mcp`), the panel API
// (/api) and the panel itself (static files). On the demo server (DEMO = "1") "/" is the landing page, and an hourly
// job deletes demos whose week is over (SPEC.md section 13).
import { aiApi } from "./ai.ts";
import { panelApi } from "./api.ts";
import { clientEndpoint, type Env } from "./client.ts";
import { deleteExpiredDemos, isDemo, makeRoom } from "./demo.ts";
import { serverApi } from "./server.ts";

// The landing page's sign-up form runs Cloudflare Turnstile (the bot check), so this page alone may load its script
// and frame. Everything else keeps the panel's policy (panel/_headers).
const LANDING_POLICY = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self' https://challenges.cloudflare.com; "
  + "frame-src https://challenges.cloudflare.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

// On the demo server, with WEB_ANALYTICS_TOKEN set, the landing page and the panel get Cloudflare Web Analytics' script,
// which counts visits without cookies. Never on localhost (local runs), and never on a normal install.
const BEACON = "https://static.cloudflareinsights.com";
const BEACON_SEND = "https://cloudflareinsights.com";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function analyticsToken(env: Env, url: URL): string | undefined {
  const token = env.WEB_ANALYTICS_TOKEN;
  if (!isDemo(env) || !token || !/^[\w-]+$/.test(token) || LOCAL_HOSTS.includes(url.hostname)) return undefined;
  return token;
}

async function page(request: Request, env: Env, url: URL, path: string, policy?: string): Promise<Response> {
  const token = analyticsToken(env, url);
  // With the script added the page isn't the file anymore, so no 304 for a copy cached before (no If-None-Match).
  const file = await env.ASSETS.fetch(token ? new Request(new URL(path, url)) : new Request(new URL(path, url), request));
  if (!policy && !(token && file.status === 200)) return file;
  const headers = new Headers(file.headers);
  if (policy) headers.set("Content-Security-Policy", policy);
  if (!token || file.status !== 200) return new Response(file.body, { status: file.status, headers });

  const csp = headers.get("Content-Security-Policy") ?? "";
  headers.set("Content-Security-Policy", csp.replace("script-src 'self'", `script-src 'self' ${BEACON}`).replace("connect-src 'self'", `connect-src 'self' ${BEACON_SEND}`));
  headers.delete("Content-Length");
  headers.delete("ETag");
  const script = `<script type="module" src="${BEACON}/beacon.min.js" data-cf-beacon='{"token": "${token}"}'></script>`;
  return new Response((await file.text()).replace("</body>", `${script}\n</body>`), { status: 200, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/v1/config" || url.pathname.startsWith("/v1/assets/")) return clientEndpoint(request, env, url);
    if (url.pathname.startsWith("/v1/")) return serverApi(request, env, url);
    if (url.pathname.startsWith("/ai/")) return aiApi(request, env, url);
    if (url.pathname.startsWith("/api/")) return panelApi(request, env, url);
    // The panel is panel/app.html, at /app everywhere. "/" shows it too, except on the demo server: the landing page.
    if (url.pathname === "/") return isDemo(env) ? page(request, env, url, "/landing", LANDING_POLICY) : page(request, env, url, "/app");
    // The demo sends /app here first (wrangler.toml, run_worker_first), for the visit counter.
    if (url.pathname === "/app" && isDemo(env)) return page(request, env, url, "/app");
    return env.ASSETS.fetch(request);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      const expired = await deleteExpiredDemos(env);
      if (expired) console.log(`Deleted ${expired} demo${expired === 1 ? "" : "s"} whose week was over.`);
      const forRoom = await makeRoom(env);
      if (forRoom) console.log(`The demo server was getting full: deleted the ${forRoom} oldest demo${forRoom === 1 ? "" : "s"}.`);
    })());
  },
} satisfies ExportedHandler<Env>;
