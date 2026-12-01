// The demo server's landing page: sign-up (with Cloudflare Turnstile, the bot check, when the server has a site
// key), "Open my demo" when you're already signed in, the light/dark button, and the key hover
// under the demo.

const $ = (selector) => document.querySelector(selector);
const form = $("#signup");
const error = $("#signup-error");
let turnstileToken = "";
let turnstileWidget = null;

$("#theme").addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme === "dark";
  window.SUTheme?.set(dark ? "light" : "dark");
});

// "The same keys in every app": a key under the pointer lights up in every platform's code and in the demo's key
// list above it (both ways).
const usageKeys = new Set([...document.querySelectorAll(".l-k")].map((node) => node.dataset.key));
function lightKey(key) {
  for (const node of document.querySelectorAll(".l-hot")) node.classList.remove("l-hot");
  if (!usageKeys.has(key)) return;
  for (const node of document.querySelectorAll(`.l-k[data-key="${key}"], #live-rows tr[data-key="${key}"]:not(.l-rule-row)`)) {
    node.classList.add("l-hot");
  }
}
for (const area of [$(".l-usage-table"), $("#live-rows")]) {
  area?.addEventListener("mouseover", (event) => lightKey(event.target.closest("[data-key]")?.dataset.key));
  area?.addEventListener("mouseleave", () => lightKey(null));
}

// "Host it yourself": any Linux server or Cloudflare, one at a time.
for (const button of document.querySelectorAll(".l-host-pick button")) {
  button.addEventListener("click", () => {
    for (const other of document.querySelectorAll(".l-host-pick button")) {
      other.classList.toggle("on", other === button);
      other.setAttribute("aria-pressed", String(other === button));
    }
    for (const panel of document.querySelectorAll("[data-host-panel]")) panel.hidden = panel.dataset.hostPanel !== button.dataset.host;
  });
}

let session = null;
try {
  session = await (await fetch("/api/session", { credentials: "same-origin" })).json();
} catch {
  // The form still works; the server answers when it's back.
}

if (session?.user) {
  // Already signed in: the way back into the demo, instead of a second sign-up.
  form.hidden = true;
  $("#signed-in").hidden = false;
  const ends = session.workspace?.expiresAt ? ` It's deleted on ${new Date(session.workspace.expiresAt).toLocaleDateString(undefined, { month: "long", day: "numeric" })}.` : "";
  $("#signed-in-text").textContent = `You're signed in as ${session.user.name}.${ends}`;
  $("#nav-try").textContent = "Open my demo";
  $("#nav-try").href = "/app#/";
  $("#sign-in").hidden = true;
} else if (session && !session.demo) {
  // Not the demo server (someone opened /landing on a normal install).
  form.replaceChildren(Object.assign(document.createElement("p"), { className: "muted", textContent: "This server has no demo sign-up. Sign in to the panel instead." }));
}

const siteKey = session?.demo?.turnstileSiteKey;
if (siteKey && !session?.user) {
  window.onTurnstileLoad = () => {
    turnstileWidget = window.turnstile.render("#turnstile", {
      sitekey: siteKey,
      callback: (token) => { turnstileToken = token; },
      "expired-callback": () => { turnstileToken = ""; },
      "error-callback": () => { turnstileToken = ""; },
    });
  };
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
  script.async = true;
  document.head.append(script);
  $("#turnstile").hidden = false;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Making your demo…";
  try {
    const response = await fetch("/api/signup", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-SU-Panel": "1" },
      body: JSON.stringify({ username: form.username.value, password: form.password.value, turnstile: turnstileToken }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? `The server answered ${response.status}. Try again.`);
    location.href = "/app#/";
  } catch (problem) {
    error.textContent = problem instanceof TypeError ? "Can't reach the server. Check your connection." : problem.message;
    if (turnstileWidget !== null) {
      window.turnstile.reset(turnstileWidget);
      turnstileToken = "";
    }
    button.disabled = false;
    button.textContent = "Make my demo";
  }
});
