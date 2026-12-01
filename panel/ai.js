// "AI access": AI keys for coding tools (Claude Code, Cursor, VS Code, Claude Desktop…) and the steps to connect
// them. The tool runs `skipupdate mcp` (cli/mcp.mjs) on the person's computer, which uses the AI key (SPEC.md section 12).
import { del, get, post } from "./api.js";
import { ago, confirmDialog, copyText, dialog, h, icon, pref, setPref, toast } from "./dom.js";

const TOOLS = [
  ["cursor", "Cursor", "Restart Cursor."],
  ["claude-code", "Claude Code", "Start a new Claude Code session."],
  ["vscode", "VS Code", "Restart VS Code. SkipUpdate shows up in Copilot's agent mode."],
  ["claude-desktop", "Claude Desktop", "Quit and reopen Claude Desktop."],
  ["windsurf", "Windsurf", "Restart Windsurf."],
  ["show", "Other", "It prints the settings. Paste them into your tool's MCP settings."],
];

const EXAMPLES = [
  "Add a Try again button to the payment error screen.",
  "Make the cart limit a SkipUpdate number, 20 by default.",
  "Which of our texts are still missing in German?",
  "Check our SkipUpdate keys before the release.",
];

const isWindows = () => /Win/i.test(navigator.userAgent);

/** A command (or, with prompt, something to say to the AI) to copy, with a button. */
function copyBlock(text, label = "Copy", prompt = false) {
  return h("div", { class: `copy-field big ai-copy${prompt ? " prompt" : ""}` }, h("code", {}, text),
    h("button", { type: "button", class: "icon-button", "aria-label": label, title: label, onclick: () => copyText(text) }, icon("copy", 14)));
}

function segmented(options, value, onPick, label) {
  return h("div", { class: "code-tabs", role: "tablist", "aria-label": label }, options.map(([id, text]) => h("button", {
    type: "button", role: "tab", class: id === value ? "on" : "", "aria-selected": String(id === value),
    onclick: (e) => {
      e.currentTarget.parentElement.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b === e.currentTarget); b.setAttribute("aria-selected", String(b === e.currentTarget)); });
      onPick(id);
    },
  }, text)));
}

export function aiAccessPage({ shell, user }) {
  const origin = location.origin;
  let system = pref("ai.system", isWindows() ? "windows" : "unix");
  let tool = pref("ai.tool", "cursor");
  const keyList = h("div", { class: "api-key-list" }, h("div", { class: "loading small" }, h("span", { class: "spinner" })));
  let canAddKeys = true;

  const drawKeys = async () => {
    try {
      const { aiKeys, canAddKeys: allowed } = await get("/api/me/ai-keys");
      canAddKeys = allowed;
      roleNote.hidden = allowed;
      keyList.replaceChildren(...(aiKeys.length ? aiKeys.map((k) => h("div", { class: "api-key-row" },
        h("span", { class: "api-key-icon ai" }, icon("sparkle", 15)),
        h("span", { class: "api-key-main" }, h("strong", {}, k.name), h("code", { class: "muted" }, `su_ai_${k.hint}`)),
        h("span", { class: "muted small" }, k.access === "draft" ? "Look and make changes" : "Look only", h("br"),
          `Made ${ago(k.createdAt)} · `, k.lastUsedAt ? `used ${ago(k.lastUsedAt)}` : "not used yet"),
        h("button", { class: "small danger subtle", onclick: async () => {
          if (!(await confirmDialog(`Revoke “${k.name}”?`, "The AI tool using it loses access at once. This can't be undone.", "Revoke key", true))) return;
          try { await del(`/api/me/ai-keys/${k.id}`); toast("AI key revoked."); drawKeys(); } catch (e) { toast(e.message, "error"); }
        } }, "Revoke")))
        : [h("p", { class: "muted small" }, "No AI keys yet.")]));
    } catch (e) {
      keyList.replaceChildren(h("p", { class: "error" }, e.message));
    }
  };

  const makeKey = () => dialog("New AI key", (close) => {
    const name = h("input", { placeholder: "Cursor on my MacBook", "aria-label": "Key name", maxlength: 60 });
    const access = (value, title, hint, checked) => h("label", { class: "choice-row" },
      h("input", { type: "radio", name: "ai-access", value, checked }),
      h("span", {}, h("strong", {}, title), h("span", { class: "muted small block" }, hint)));
    const draft = access("draft", "Look and make changes", "Find and reuse keys, add new ones and change values, all as unpublished changes. It can never publish.", true);
    const read = access("read", "Look only", "Find keys and check your code. No changes.", false);
    const error = h("p", { class: "error", role: "alert" });
    const body = h("div");
    const form = h("form", { onsubmit: async (event) => {
      event.preventDefault();
      try {
        const { key } = await post("/api/me/ai-keys", { name: name.value, access: form.querySelector("input[name=ai-access]:checked").value });
        body.replaceChildren(
          h("div", { class: "callout warn" }, icon("warn", 16), h("span", {}, "Copy it now: it's shown only this once. You'll paste it in step 3.")),
          copyBlock(key, "Copy the AI key"),
          h("p", { class: "hint" }, "It works as you, with your role. Keep it to yourself, like a password."),
          h("div", { class: "dialog-actions" }, h("button", { type: "button", class: "primary", onclick: () => close(true) }, "I copied it")));
        drawKeys();
      } catch (e) {
        error.textContent = e.message;
      }
    } },
    h("label", { class: "field" }, h("span", {}, "Name"), name, h("span", { class: "hint" }, "Which tool and computer it's for, so you know which key to revoke later.")),
    h("fieldset", { class: "field choice-group" }, h("legend", {}, "What may the AI do?"), draft, read),
    canAddKeys ? null : h("p", { class: "hint" }, "You're an editor, so your AI can change values but not add keys, just like you."),
    error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), h("button", { class: "primary", type: "submit" }, "Make key")));
    body.append(form);
    return body;
  });

  const roleNote = h("p", { class: "hint", hidden: true }, "You're an editor: your AI can find keys and change values, but only developers and admins (and their AI) can add keys.");

  // Step 2 and 3 commands follow the chosen system and tool.
  const download = h("div");
  const connect = h("div");
  const drawCommands = () => {
    const unix = system === "unix";
    download.replaceChildren(copyBlock(unix
      ? `mkdir -p ~/.skipupdate && curl -fsSL ${origin}/cli/skipupdate.mjs -o ~/.skipupdate/skipupdate.mjs && curl -fsSL ${origin}/cli/mcp.mjs -o ~/.skipupdate/mcp.mjs`
      : `New-Item -ItemType Directory -Force "$HOME\\.skipupdate" | Out-Null; Invoke-WebRequest ${origin}/cli/skipupdate.mjs -OutFile "$HOME\\.skipupdate\\skipupdate.mjs"; Invoke-WebRequest ${origin}/cli/mcp.mjs -OutFile "$HOME\\.skipupdate\\mcp.mjs"`,
    "Copy the download command"));
    const [, toolName, after] = TOOLS.find(([id]) => id === tool);
    connect.replaceChildren(
      copyBlock(unix ? `node ~/.skipupdate/skipupdate.mjs connect ${tool}` : `node "$HOME\\.skipupdate\\skipupdate.mjs" connect ${tool}`, "Copy the connect command"),
      h("ol", { class: "ai-substeps" },
        h("li", {}, "It asks for your AI key: paste the one from step 1."),
        h("li", {}, tool === "show" ? "It checks the key and prints the settings." : `It checks the key and adds SkipUpdate to ${toolName}'s settings.`),
        h("li", {}, after)));
  };
  drawCommands();

  const step = (title, ...content) => h("li", { class: "ai-step" }, h("strong", {}, title), ...content);

  const page = h("div", { class: "page narrow ai-page" },
    h("div", { class: "page-head" }, h("div", {},
      h("h1", {}, "AI access"),
      h("p", { class: "muted" }, "Let AI coding tools like Claude Code, Cursor and VS Code use SkipUpdate while they write your app's code."))),

    h("section", { class: "card ai-what" },
      h("h2", {}, "What the AI does"),
      h("ul", { class: "ai-list" },
        h("li", { class: "yes" }, icon("check", 15), h("span", {}, h("strong", {}, "Reuses"), " the texts and constants you already have, instead of writing them in the code again.")),
        h("li", { class: "yes" }, icon("check", 15), h("span", {}, h("strong", {}, "Adds"), " new ones when they're needed, as unpublished changes marked “by AI”, and updates SU.swift, SU.kt or su.ts.")),
        h("li", { class: "yes" }, icon("check", 15), h("span", {}, h("strong", {}, "Warns"), " you about keys that aren't published, missing translations, deprecated keys and code that uses a key the wrong way.")),
        h("li", { class: "no" }, icon("close", 15), h("span", {}, h("strong", {}, "Never publishes."), " You look at its changes and publish them here, like any change."))),
      h("p", { class: "muted small" }, `It works as you (${user.name}, ${user.role}), so it can do what you can do, minus publishing.`)),

    h("section", { class: "card" },
      h("h2", {}, "Set it up"),
      h("ol", { class: "steps ai-steps" },
        step("Make an AI key",
          h("p", { class: "muted" }, "One key for each tool and computer is a good habit."),
          h("button", { class: "primary", onclick: () => makeKey().then(() => drawKeys()) }, icon("plus", 14), "Make an AI key"),
          roleNote,
          keyList),
        step("Get the SkipUpdate helper on your computer",
          h("p", { class: "muted" }, "A small program your AI tool runs. It needs Node.js 18 or newer (check with ", h("code", {}, "node -v"), "). Paste this into a terminal:"),
          segmented([["unix", "macOS and Linux"], ["windows", "Windows (PowerShell)"]], system, (id) => { system = id; setPref("ai.system", id); drawCommands(); }, "Your computer"),
          download,
          h("p", { class: "hint" }, "Have the SkipUpdate folder? You can use its cli/skipupdate.mjs instead.")),
        step("Connect your AI tool",
          h("p", { class: "muted" }, "Pick your tool and paste the command into a terminal:"),
          segmented(TOOLS.map(([id, name]) => [id, name]), tool, (id) => { tool = id; setPref("ai.tool", id); drawCommands(); }, "Your AI tool"),
          connect),
        step("Link your app's project",
          h("p", { class: "muted" }, "Open your app's project in the AI tool and ask:"),
          copyBlock("Check the SkipUpdate connection and link this project.", "Copy the request", true),
          h("p", { class: "hint" }, "It finds your app (or asks which one), picks where the generated code goes, and saves skipupdate.json in the project. That file has no secrets: commit it, so your team shares it.")),
        step("Work as usual",
          h("p", { class: "muted" }, "Ask for features like you always do. For every text and constant, the AI reuses what's there or adds a key. For example:"),
          h("div", { class: "ai-examples" }, EXAMPLES.map((text) => copyBlock(text, "Copy the example", true)))),
        step("Look and publish",
          h("p", { class: "muted" }, "Changes from AI show a “by AI” badge in the key list and in Publish. To see only them: Status → Changed by AI. Look, fix if needed, then publish like always.")))),

    h("section", { class: "card ai-safety" },
      h("h2", {}, "Safe by design"),
      h("ul", { class: "ai-list" },
        h("li", {}, icon("lock", 15), h("span", {}, "AI keys can't publish, delete keys, rename them or change their type.")),
        h("li", {}, icon("warn", 15), h("span", {}, "Values go to every app and anyone can read them, so anything that looks like a password or secret key is refused.")),
        h("li", {}, icon("clock", 15), h("span", {}, "An AI key can make at most 200 changes an hour. Every change is in the activity log, with the tool's name.")),
        h("li", {}, icon("undo", 15), h("span", {}, "Revoke a key in step 1 and its tool loses access at once.")))));

  shell(page, { tab: "ai" });
  drawKeys();
}
