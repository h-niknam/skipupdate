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

async function page(request: Request, env: Env, url: URL, path: string, policy?: string): Promise<Response> {
  const file = await env.ASSETS.fetch(new Request(new URL(path, url), request));
  if (!policy) return file;
  const headers = new Headers(file.headers);
  headers.set("Content-Security-Policy", policy);
  return new Response(file.body, { status: file.status, headers });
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
