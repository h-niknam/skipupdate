// API docs for the server API (/v1, secret keys). Every endpoint has a parameters table, code in four languages,
// and "Try it", which runs the request for one of your apps through the panel (no key needed in the browser).
import { get } from "./api.js";
import { copyText, h, icon } from "./dom.js";

const ORIGIN = location.origin;
const KEY_PLACEHOLDER = "su_sk_your_secret_key";

const ENVIRONMENT = { name: "environment", type: "string", default: "live", description: "Which values to read: live (what everyone's app has), test (what test builds have), or draft (what's in the panel now, not published yet).", example: "live" };

const SECTIONS = [
  { id: "introduction", title: "Introduction" },
  { id: "authentication", title: "Authentication" },
  { id: "environments", title: "Environments" },
  { id: "errors", title: "Errors" },
  { id: "caching", title: "Caching" },
];

const ENDPOINTS = [
  {
    id: "get-app", method: "GET", path: "/v1/app", title: "Get the app",
    summary: "The app your key belongs to: its name, languages, and the release Test and Live have now. A quick way to check a key works.",
    params: [],
  },
  {
    id: "list-keys", method: "GET", path: "/v1/keys", title: "List keys",
    summary: "Every key with its type, description, tags, value for everyone and rules. Text values have one entry per language.",
    params: [
      ENVIRONMENT,
      { name: "type", type: "string", description: "Only keys of one type: text, string, url, bool, int, float, color, size, scale, enum or image.", example: "" },
      { name: "tag", type: "string", description: "Only keys with this tag.", example: "" },
      { name: "q", type: "string", description: "Search names, descriptions, tags and values.", example: "" },
    ],
  },
  {
    id: "get-key", method: "GET", path: "/v1/keys/{name}", title: "Get a key",
    summary: "One key, the same shape as in the list.",
    params: [{ name: "name", in: "path", type: "string", required: true, description: "The key name, like HOME_TITLE.", example: "{key}" }, ENVIRONMENT],
  },
  {
    id: "values", method: "GET", path: "/v1/values", title: "Values for one user",
    summary: "What one app or user gets, with every rule applied: platform, version, country and share of users. The same values the SDKs show.",
    params: [
      ENVIRONMENT,
      { name: "platform", type: "string", default: "web", description: "ios, android or web.", example: "ios" },
      { name: "version", type: "string", default: "0.0.0", description: "The app version, for version rules.", example: "2.1" },
      { name: "build", type: "string", default: "0", description: "The build number, for build rules.", example: "" },
      { name: "country", type: "string", description: "Two-letter country code, for country rules.", example: "DE" },
      { name: "id", type: "string", description: "For share-of-users rules: the app's install id, to match what that install sees, or your own user id.", example: "" },
      { name: "language", type: "string", description: "Give texts as plain strings in this language (falling back to the main language). Without it, texts have every language.", example: "de" },
    ],
  },
  {
    id: "texts", method: "GET", path: "/v1/texts", title: "All texts in one language",
    summary: "Every text key in one language, ready for emails, push messages or web pages. Missing translations fall back to the main language and are listed in fallbacks.",
    params: [ENVIRONMENT, { name: "language", type: "string", description: "A language code of the app. Default: the main language.", example: "de" }, { name: "tag", type: "string", description: "Only texts with this tag.", example: "" }],
  },
  {
    id: "one-text", method: "GET", path: "/v1/texts/{name}", title: "One text, ready to send",
    summary: "One text with its placeholders filled in and the right plural form picked. Pass each placeholder as a parameter with its name: WELCOME (“Hi {name}!”) with name=Sam gives “Hi Sam!”.",
    params: [
      { name: "name", in: "path", type: "string", required: true, description: "A text key, like WELCOME.", example: "{text}" },
      ENVIRONMENT,
      { name: "language", type: "string", description: "A language code of the app. Default: the main language.", example: "de" },
      { name: "count", type: "number", description: "For plural texts: the number. Also fills {count}.", example: "" },
      { name: "<placeholder>", type: "string", description: "Any other parameter fills the placeholder with the same name, like name=Sam for {name}.", example: "" },
    ],
  },
  {
    id: "translations", method: "GET", path: "/v1/translations", title: "Translation progress",
    summary: "For each language: how many texts are translated, which keys are missing, and how many words are left. Handy in CI, to stop a release with missing translations.",
    params: [{ ...ENVIRONMENT, example: "draft" }, { name: "tag", type: "string", description: "Only texts with this tag.", example: "" }],
  },
  {
    id: "export", method: "GET", path: "/v1/translations/export", title: "Download translations",
    summary: "The texts as a file for translators or your build: Excel, CSV, JSON, iOS, Android, XLIFF or Flutter ARB. Formats with one language per file give a .zip with every language when language is left out.",
    params: [
      { name: "format", type: "string", required: true, description: "xlsx, csv, json, xcstrings, strings, stringsdict, android, xliff or arb.", example: "xlsx" },
      { ...ENVIRONMENT, example: "draft" },
      { name: "language", type: "string", description: "One language. Leave it out for all languages.", example: "" },
      { name: "tag", type: "string", description: "Only texts with this tag.", example: "" },
      { name: "missing", type: "string", description: "Only texts not translated into this language yet: send exactly what a translator has to do.", example: "" },
    ],
  },
  {
    id: "releases", method: "GET", path: "/v1/releases", title: "List releases",
    summary: "Releases, newest first, with their note, who made them, and whether Test or Live uses them now.",
    params: [{ name: "limit", type: "number", default: "20", description: "How many, up to 100.", example: "5" }],
  },
];

// ---------- helpers ----------

/** JSON with colors, built from text nodes only. */
function jsonView(value) {
  const text = JSON.stringify(value, null, 2) ?? "";
  const pre = h("pre", { class: "code json" });
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) pre.append(text.slice(last, match.index));
    if (match[1]) {
      pre.append(h("span", { class: match[2] ? "tok-key" : "tok-string" }, match[1]));
      if (match[2]) pre.append(match[2]);
    } else if (match[3]) pre.append(h("span", { class: "tok-literal" }, match[3]));
    else pre.append(h("span", { class: "tok-number" }, match[4]));
    last = match.index + match[0].length;
  }
  pre.append(text.slice(last));
  return pre;
}

/** Code with strings and comments colored. */
function codeView(code) {
  const pre = h("pre", { class: "code" });
  const pattern = /(#[^\n]*|\/\/[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|await|import|from|let|return|func|package|var|err|nil|def|if|else|for|in|curl)\b/g;
  let last = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > last) pre.append(code.slice(last, match.index));
    pre.append(h("span", { class: match[1] ? "tok-comment" : match[2] ? "tok-string" : "tok-keyword" }, match[0]));
    last = match.index + match[0].length;
  }
  pre.append(code.slice(last));
  return pre;
}

function buildPath(endpoint, values) {
  let path = endpoint.path;
  const query = new URLSearchParams();
  for (const param of endpoint.params) {
    const value = (values[param.name] ?? "").trim();
    if (param.name === "<placeholder>") continue;
    if (param.in === "path") path = path.replace(`{${param.name}}`, encodeURIComponent(value || param.name.toUpperCase()));
    else if (value) query.set(param.name, value);
  }
  for (const [name, value] of Object.entries(values.extra ?? {})) if (name && value) query.set(name, value);
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

const SNIPPETS = {
  curl: (url) => `curl "${url}" \\\n  -H "Authorization: Bearer $SU_SECRET_KEY"`,
  node: (url) => `// Node.js 18+ (fetch is built in)\nconst response = await fetch("${url}", {\n  headers: { Authorization: \`Bearer \${process.env.SU_SECRET_KEY}\` },\n});\nconst data = await response.json();`,
  python: (url) => `# pip install requests\nimport os, requests\n\nresponse = requests.get(\n    "${url}",\n    headers={"Authorization": f"Bearer {os.environ['SU_SECRET_KEY']}"},\n)\ndata = response.json()`,
  go: (url) => `req, _ := http.NewRequest("GET", "${url}", nil)\nreq.Header.Set("Authorization", "Bearer "+os.Getenv("SU_SECRET_KEY"))\nresp, err := http.DefaultClient.Do(req)\nif err != nil {\n\tlog.Fatal(err)\n}\ndefer resp.Body.Close()`,
};
const LANGUAGES = [["curl", "curl"], ["node", "Node.js"], ["python", "Python"], ["go", "Go"]];

function codeTabs(urlOf) {
  let current = "curl";
  const body = h("div", { class: "code-body" });
  const copy = h("button", { type: "button", class: "icon-button", title: "Copy", "aria-label": "Copy the code", onclick: () => copyText(SNIPPETS[current](urlOf())) }, icon("copy", 14));
  const tabs = h("div", { class: "code-tabs", role: "tablist" }, LANGUAGES.map(([id, label]) => h("button", {
    type: "button", role: "tab", class: id === current ? "on" : "", "aria-selected": String(id === current),
    onclick: (e) => { current = id; tabs.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-selected", String(b === e.currentTarget)); }); draw(); },
  }, label)));
  const draw = () => body.replaceChildren(codeView(SNIPPETS[current](urlOf())));
  draw();
  return { el: h("div", { class: "code-card" }, h("div", { class: "code-head" }, tabs, copy), body), redraw: draw };
}

// ---------- page ----------

/** ctx: { shell(content, opts), app: current app or null } */
export async function docsPage(ctx, sectionId) {
  let apps = [];
  try { apps = (await get("/api/apps")).apps; } catch { /* signed out is handled by the shell */ }
  let appId = ctx.app?.id ?? apps[0]?.id ?? null;
  let examples = { key: "HOME_TITLE", text: "WELCOME" };
  const loadExamples = async () => {
    if (!appId) return;
    try {
      const { keys } = await get(`/api/apps/${appId}/keys`);
      const hasPlaceholder = (k) => Object.values(k.value ?? {}).some((v) => typeof v === "string" && /\{[A-Za-z_]/.test(v));
      const text = keys.find((k) => k.type === "text" && !k.plural && hasPlaceholder(k)) ?? keys.find((k) => k.type === "text" && !k.plural);
      examples = { key: keys[0]?.name ?? examples.key, text: text?.name ?? examples.text };
    } catch { /* keep the defaults */ }
  };
  await loadExamples();

  const nav = h("nav", { class: "docs-nav", "aria-label": "API docs" },
    h("h3", {}, "Server API"),
    SECTIONS.map((s) => h("a", { href: `#/docs/${s.id}`, dataset: { target: s.id } }, s.title)),
    h("h3", {}, "Endpoints"),
    ENDPOINTS.map((e) => h("a", { href: `#/docs/${e.id}`, dataset: { target: e.id } }, h("span", { class: "method" }, e.method), e.title)),
    h("h3", {}, "For apps"),
    h("a", { href: "#/docs/app-endpoints", dataset: { target: "app-endpoints" } }, "SDK endpoints"));

  const appPicker = apps.length > 1 ? h("select", { "aria-label": "App for the examples", onchange: async (e) => { appId = e.target.value; await loadExamples(); render(); } },
    apps.map((a) => h("option", { value: a.id, selected: a.id === appId }, a.name))) : null;

  const content = h("div", { class: "docs-content" });
  const render = () => content.replaceChildren(
    h("section", { class: "docs-section", id: "introduction" },
      h("span", { class: "guide-kicker" }, "API reference"),
      h("h1", {}, "SkipUpdate server API"),
      h("p", { class: "guide-lead" }, "Read your keys, texts and translations from your own backend: for emails and push messages in the user's language, server-rendered pages, or checking translations in CI. It only reads; changes happen in the panel."),
      h("div", { class: "docs-facts" },
        fact("Base URL", h("code", {}, `${ORIGIN}/v1`)),
        fact("Format", "JSON over HTTPS, GET only"),
        fact("Auth", h("span", {}, "A secret key: ", h("code", {}, "Authorization: Bearer su_sk_…"))),
        fact("Examples for", appPicker ?? h("span", {}, apps.find((a) => a.id === appId)?.name ?? "No app yet")))),
    section("authentication", "Authentication", [
      h("p", {}, "Every request needs a secret key in the Authorization header. Make one in an app's ", h("a", { href: appId ? `#/apps/${appId}/settings` : "#/" }, "Settings → Server API keys"), ". A key belongs to one app. It's shown once when you make it; store it like a password, in an environment variable."),
      codeView(`Authorization: Bearer ${KEY_PLACEHOLDER}`),
      h("table", { class: "docs-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Key"), h("th", {}, "Looks like"), h("th", {}, "Where it goes"), h("th", {}, "Can read"))),
        h("tbody", {},
          h("tr", {}, h("td", {}, h("strong", {}, "Secret key")), h("td", {}, h("code", {}, "su_sk_…")), h("td", {}, "Your servers only. Never in an app or a web page."), h("td", {}, "Everything below, including drafts")),
          h("tr", {}, h("td", {}, h("strong", {}, "Client key")), h("td", {}, h("code", {}, "http(s)://su_live_…@host")), h("td", {}, "Inside apps. It's public."), h("td", {}, "Only what apps get (SDK endpoints)")))),
      callout("warn", "A secret key can read unpublished drafts. If one leaks, revoke it in Settings and make a new one."),
    ]),
    section("environments", "Environments", [
      h("p", {}, "Most endpoints take ", h("code", {}, "environment"), ":"),
      h("ul", {},
        h("li", {}, h("code", {}, "live"), " (default): the release everyone's app has."),
        h("li", {}, h("code", {}, "test"), ": the release your test builds have."),
        h("li", {}, h("code", {}, "draft"), ": what's in the panel right now, not published yet. Good for exports and CI checks.")),
      h("p", {}, "Responses with published data say which release they come from (", h("code", {}, "release"), ", ", h("code", {}, "publishedAt"), ")."),
    ]),
    section("errors", "Errors", [
      h("p", {}, "Errors use normal HTTP status codes and a JSON body with a type and a message you can show or log:"),
      jsonView({ error: { type: "not_found", message: "No key named HOME_TITEL." } }),
      h("table", { class: "docs-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Status"), h("th", {}, "Type"), h("th", {}, "When"))),
        h("tbody", {}, [
          ["400", "invalid_request", "A parameter is wrong, like an unknown language."],
          ["401", "authentication_error", "No key, a client key instead of a secret key, or a revoked key."],
          ["404", "not_found", "No such key, or nothing published to that environment yet."],
          ["405", "method_not_allowed", "Anything but GET. The API only reads."],
          ["500", "api_error", "Something broke on the server. Try again."],
        ].map(([status, type, when]) => h("tr", {}, h("td", {}, h("code", {}, status)), h("td", {}, h("code", {}, type)), h("td", {}, when))))),
    ]),
    section("caching", "Caching", [
      h("p", {}, "JSON responses have an ", h("code", {}, "ETag"), ". Send it back in ", h("code", {}, "If-None-Match"), " and you get ", h("code", {}, "304 Not Modified"), " with no body when nothing changed. Cache texts for a few minutes in your backend; they only change when someone publishes."),
      codeView(`curl "${ORIGIN}/v1/texts?language=de" \\\n  -H "Authorization: Bearer $SU_SECRET_KEY" \\\n  -H 'If-None-Match: "3f1c…"'`),
    ]),
    ...ENDPOINTS.map((endpoint) => endpointSection(endpoint)),
    section("app-endpoints", "SDK endpoints", [
      h("p", {}, "Apps don't use the server API. The SDKs call these with the public client key; you don't need to call them yourself:"),
      h("table", { class: "docs-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Endpoint"), h("th", {}, "What it does"))),
        h("tbody", {},
          h("tr", {}, h("td", {}, h("code", {}, "GET /v1/config")), h("td", {}, "The values one app install gets, with every rule applied (platform, version, build, country, install id). Auth: Bearer with the client key's token.")),
          h("tr", {}, h("td", {}, h("code", {}, "GET /v1/assets/{id}")), h("td", {}, "An uploaded image. Public and cached forever: ids are content hashes.")))),
      h("p", { class: "muted" }, "The full contract for SDKs is spec/SPEC.md in the repository."),
    ]));

  function fact(label, value) {
    return h("div", { class: "docs-fact" }, h("span", { class: "muted small" }, label), h("span", {}, value));
  }
  function callout(kind, text) {
    return h("div", { class: `callout ${kind}` }, icon(kind === "warn" ? "warn" : "info", 16), h("span", {}, text));
  }
  function section(id, title, body) {
    return h("section", { class: "docs-section", id }, h("h2", {}, title), body);
  }

  function endpointSection(endpoint) {
    const values = { extra: {} };
    for (const param of endpoint.params) {
      values[param.name] = param.example === "{key}" ? examples.key : param.example === "{text}" ? examples.text : param.example ?? "";
    }
    if (endpoint.id === "one-text") values.extra = { name: "Sam" };
    const urlOf = () => `${ORIGIN}${buildPath(endpoint, values)}`;
    const code = codeTabs(urlOf);
    const response = h("div", { class: "response-card" }, h("div", { class: "code-head" }, h("span", { class: "response-title" }, "Response"), h("span", { class: "muted small" }, "Press “Send” to see real data")));
    const send = async () => {
      if (!appId) { response.replaceChildren(h("p", { class: "muted pad" }, "Add an app first.")); return; }
      response.replaceChildren(h("div", { class: "loading small" }, h("span", { class: "spinner" })));
      try {
        const result = await get(`/api/apps/${appId}/try?path=${encodeURIComponent(buildPath(endpoint, values))}`);
        const ok = result.status < 400;
        response.replaceChildren(
          h("div", { class: "code-head" }, h("span", { class: `status-pill ${ok ? "ok" : "bad"}` }, String(result.status)), h("span", { class: "muted small" }, `${result.ms} ms`),
            result.body ? h("button", { type: "button", class: "icon-button", title: "Copy", "aria-label": "Copy the response", onclick: () => copyText(JSON.stringify(result.body, null, 2)) }, icon("copy", 14)) : null),
          result.file ? h("p", { class: "pad" }, icon("upload", 14), ` A file: ${result.file.filename} (${result.file.contentType}, ${result.file.size.toLocaleString()} bytes). Real requests download it.`) : jsonView(result.body));
      } catch (e) {
        response.replaceChildren(h("p", { class: "error pad" }, e.message));
      }
    };
    const paramRows = endpoint.params.map((param) => {
      const input = param.name === "<placeholder>"
        ? placeholderInputs(values, code.redraw)
        : h("input", { value: values[param.name], placeholder: param.default ? `default: ${param.default}` : param.required ? "required" : "", "aria-label": param.name,
          oninput: (e) => { values[param.name] = e.target.value; code.redraw(); } });
      return h("tr", {},
        h("td", {}, h("code", { class: "param-name" }, param.name), param.required ? h("span", { class: "required" }, "required") : null,
          h("div", { class: "muted small" }, `${param.in === "path" ? "path" : "query"} · ${param.type}`)),
        h("td", {}, h("p", {}, param.description), param.default ? h("p", { class: "muted small" }, `Default: ${param.default}`) : null,
          h("div", { class: "try-field" }, h("span", { class: "muted small" }, "Try:"), input)));
    });
    return h("section", { class: "docs-section endpoint", id: endpoint.id },
      h("div", { class: "endpoint-head" }, h("span", { class: "method big" }, endpoint.method), h("code", { class: "endpoint-path" }, endpoint.path)),
      h("h2", {}, endpoint.title),
      h("p", {}, endpoint.summary),
      h("div", { class: "endpoint-grid" },
        h("div", {},
          endpoint.params.length
            ? h("table", { class: "docs-table params" }, h("thead", {}, h("tr", {}, h("th", {}, "Parameter"), h("th", {}, "Description"))), h("tbody", {}, paramRows))
            : h("p", { class: "muted" }, "No parameters."),
          h("button", { type: "button", class: "primary", onclick: send }, icon("arrow", 14), "Send request")),
        h("div", { class: "endpoint-code" }, code.el, response)));
  }

  function placeholderInputs(values, redraw) {
    const name = h("input", { value: Object.keys(values.extra)[0] ?? "", placeholder: "name", "aria-label": "Placeholder name", class: "short" });
    const value = h("input", { value: Object.values(values.extra)[0] ?? "", placeholder: "Sam", "aria-label": "Placeholder value", class: "short" });
    const update = () => { values.extra = name.value ? { [name.value]: value.value } : {}; redraw(); };
    name.addEventListener("input", update);
    value.addEventListener("input", update);
    return h("div", { class: "inline" }, name, h("span", { class: "muted" }, "="), value);
  }

  render();
  ctx.shell(h("div", { class: "docs" }, nav, content), { tab: "docs" });
  const target = document.getElementById(sectionId || "introduction");
  if (target && sectionId) target.scrollIntoView({ block: "start" });
  else window.scrollTo(0, 0);
  // Highlight the section in view.
  const links = [...nav.querySelectorAll("a[data-target]")];
  const mark = (id) => links.forEach((a) => a.classList.toggle("on", a.dataset.target === id));
  mark(sectionId || "introduction");
  const observer = new IntersectionObserver((entries) => {
    const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (visible) mark(visible.target.id);
  }, { rootMargin: "-80px 0px -60% 0px" });
  content.querySelectorAll(".docs-section").forEach((s) => observer.observe(s));
  nav.addEventListener("click", (e) => {
    const link = e.target.closest("a[data-target]");
    if (!link) return;
    e.preventDefault();
    history.replaceState(null, "", `#/docs/${link.dataset.target}`);
    document.getElementById(link.dataset.target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    mark(link.dataset.target);
  });
}
