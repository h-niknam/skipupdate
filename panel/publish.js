// The publish dialog: where it goes, what exactly changes (before → after), and who gets it when.
import { get, post } from "./api.js";
import { TYPE_INFO, ago, dialog, h, icon, toast, typeIcon } from "./dom.js";
import { languageName, previewValue } from "./editors.js";
import { ruleChips, ruleText } from "./rules.js";

const ENV = {
  test: { name: "Test", who: "Your test builds and QA", when: "Apps with the Test key get it on their next check: at launch, when they come back to the screen, or within 5 minutes." },
  live: { name: "Live", who: "Everyone using the app", when: "Every app gets it on its next check: at launch, when it comes back to the screen, or within 5 minutes." },
};

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const textOf = (entry) => (typeof entry === "string" ? entry : entry?.other ?? "");

/** "Who" of a rule without its share, so a rule whose share went from 10% to 50% is still the same rule. */
const ruleWho = (r) => JSON.stringify([r.platforms, r.minVersion, r.maxVersion, r.minBuild, r.maxBuild, r.countries ?? []]);

function valueLine(type, value, app, label) {
  return h("span", { class: "value-line" }, label ? h("span", { class: "muted small" }, label) : null,
    previewValue(type, value, { language: app.defaultLanguage, defaultLanguage: app.defaultLanguage, appearance: "light" }));
}

function beforeAfter(type, before, after, app) {
  return h("span", { class: "before-after" }, valueLine(type, before, app), icon("arrow", 13), valueLine(type, after, app));
}

/** The lines under one changed key. */
function describe(change, app) {
  const { before: b, after: a, type } = change;
  const lines = [];
  const line = (iconName, ...content) => lines.push(h("div", { class: "change-line" }, icon(iconName, 13), h("span", { class: "change-line-body" }, ...content)));

  if (change.change === "added") {
    line("plus", "New key: ", valueLine(type, a.value, app));
    if (a.overrides.length) line("users", `${a.overrides.length} rule${a.overrides.length === 1 ? "" : "s"}: `, a.overrides.map((r) => h("span", { class: "rule-inline" }, ruleChips(r))));
  } else if (change.change === "removed") {
    line("trash", "Removed. Apps stop getting it and use their built-in value.");
  } else {
    if (b.deprecated !== a.deprecated) line(a.deprecated ? "warn" : "undo", a.deprecated ? "Deprecated. Apps still get it, and code shows a warning." : "Not deprecated anymore.");
    if (type === "text" && !same(b.value, a.value)) {
      const languages = [...new Set([app.defaultLanguage, ...Object.keys(a.value ?? {}), ...Object.keys(b.value ?? {})])];
      const changedLanguages = languages.filter((l) => !same(b.value?.[l], a.value?.[l]));
      for (const l of changedLanguages.slice(0, 3)) {
        line("text", h("span", { class: "lang-code" }, l), " ",
          h("span", { class: "before-after" }, h("q", { class: "old" }, textOf(b.value?.[l]) || "—"), icon("arrow", 13), h("q", {}, textOf(a.value?.[l]) || "—")));
      }
      if (changedLanguages.length > 3) line("text", `and ${changedLanguages.length - 3} more language${changedLanguages.length - 3 === 1 ? "" : "s"}: ${changedLanguages.slice(3).map(languageName).join(", ")}`);
    } else if (!same(b.value, a.value)) {
      line("edit", "Everyone else: ", beforeAfter(type, b.value, a.value, app));
    }
    if (!same(b.options, a.options)) line("enum", `Options: ${(b.options ?? []).join(", ")} → ${(a.options ?? []).join(", ")}`);
    if (b.plural !== a.plural) line("text", a.plural ? "Now has plural forms." : "No plural forms anymore.");
    if (b.apply !== a.apply) line("clock", a.apply === "next_launch" ? "From now on, apps use new values on the next launch." : "From now on, apps use new values right away.");

    // Rules: match them by who they're for.
    const left = [...b.overrides];
    for (const rule of a.overrides) {
      const i = left.findIndex((old) => ruleWho(old) === ruleWho(rule));
      if (i < 0) {
        line("plus", "New rule ", h("span", { class: "rule-inline" }, ruleChips(rule)), " gets ", valueLine(type, rule.value, app));
        continue;
      }
      const [old] = left.splice(i, 1);
      if ((old.rollout ?? null) !== (rule.rollout ?? null)) {
        line("users", h("span", { class: "rule-inline" }, ruleChips({ ...rule, rollout: null })), ` share of users: ${old.rollout ?? 100}% → ${rule.rollout ?? 100}%`);
      }
      if (!same(old.value, rule.value)) line("edit", "Rule ", h("span", { class: "rule-inline" }, ruleChips(rule)), ": ", beforeAfter(type, old.value, rule.value, app));
    }
    for (const old of left) line("trash", "Rule removed: ", h("span", { class: "rule-inline" }, ruleChips(old)), h("span", { class: "muted" }, ` (${ruleText(old)} get the default again)`));
  }
  if (a && change.change !== "removed") {
    lines.push(h("div", { class: "change-when muted small" }, icon("clock", 12), a.apply === "next_launch" ? "Apps switch on their next launch" : "Apps switch right away"));
  }
  return lines;
}

/** ctx: { app: state.app ({ app, environments }), onPublished() } */
export function publishDialog(ctx) {
  const { app } = ctx.app;
  let environment = ctx.app.environments.test.changes ? "test" : "live";
  return dialog("Publish", (close) => {
    const cards = h("div", { class: "env-choices" });
    const summary = h("div", { class: "publish-summary" });
    const list = h("div", { class: "change-list" });
    const note = h("input", { placeholder: "What changed, in a few words (optional). For example: Spring sale texts", "aria-label": "Note", maxlength: 200 });
    const error = h("p", { class: "error", role: "alert" });
    const button = h("button", { class: "primary", type: "submit" }, "Publish");
    let data = null;

    const drawCards = () => cards.replaceChildren(...["test", "live"].map((env) => {
      const info = ctx.app.environments[env];
      const selected = env === environment;
      return h("button", { type: "button", class: `env-choice${selected ? " on" : ""}`, dataset: { env }, "aria-pressed": String(selected), onclick: () => { environment = env; drawCards(); load(); } },
        h("span", { class: "env-choice-head" }, h("span", { class: `env-dot ${env}` }), h("strong", {}, ENV[env].name),
          info.changes ? h("span", { class: "badge" }, `${info.changes} change${info.changes === 1 ? "" : "s"}`) : h("span", { class: "muted small" }, "up to date")),
        h("span", { class: "muted small" }, ENV[env].who),
        h("span", { class: "small" }, info.release ? `Now release #${info.release.number}, ${ago(info.release.publishedAt)}` : "Nothing published yet"));
    }));

    const load = async () => {
      list.replaceChildren(h("div", { class: "loading small" }, h("span", { class: "spinner" })));
      summary.replaceChildren();
      button.disabled = true;
      try {
        data = await get(`/api/apps/${app.id}/changes?environment=${environment}`);
      } catch (e) {
        list.replaceChildren(h("p", { class: "error" }, e.message));
        return;
      }
      const env = ENV[environment];
      if (!data.next) {
        summary.replaceChildren(h("div", { class: "callout ok" }, icon("check", 16), h("span", {}, `${env.name} already has everything. Nothing to publish.`)));
        list.replaceChildren();
        button.textContent = `Publish to ${env.name}`;
        return;
      }
      const from = data.current ? `#${data.current.number}` : "nothing";
      const to = `#${data.next.number}`;
      const parts = [
        h("div", { class: "release-jump" },
          h("span", { class: `pill ${environment}` }, env.name), h("span", { class: "big-release" }, from), icon("arrow", 16), h("span", { class: "big-release new" }, to),
          data.next.reused ? h("span", { class: "muted small" }, `Same content as release ${to}, so it's used again.`) : null),
        h("p", { class: "small" }, env.when),
      ];
      if (environment === "live") {
        parts.push(data.testHasDraft
          ? h("div", { class: "callout ok" }, icon("check", 16), h("span", {}, `Test has exactly these values (release #${data.testRelease}), so they could be checked there first.`))
          : h("div", { class: "callout warn" }, icon("warn", 16), h("span", {}, "These values aren't on Test yet. It's safer to publish to Test and check them in a test build first. "),
            h("button", { type: "button", class: "small", onclick: () => { environment = "test"; drawCards(); load(); } }, "Publish to Test instead")));
      }
      summary.replaceChildren(...parts);

      const groups = [["added", "New keys"], ["changed", "Changed"], ["removed", "Removed"]];
      const sections = [];
      if (data.settingsChanged) {
        const before = data.settings.before;
        const after = data.settings.after;
        const added = after.languages.filter((l) => !before.languages.includes(l));
        const removed = before.languages.filter((l) => !after.languages.includes(l));
        sections.push(h("div", { class: "change-group" }, h("h4", {}, "App settings"),
          h("div", { class: "change-item" },
            before.app !== after.app ? h("div", { class: "change-line" }, icon("edit", 13), `Name: ${before.app} → ${after.app}`) : null,
            added.length ? h("div", { class: "change-line" }, icon("plus", 13), `New languages: ${added.map(languageName).join(", ")}`) : null,
            removed.length ? h("div", { class: "change-line" }, icon("trash", 13), `Removed languages: ${removed.map(languageName).join(", ")}`) : null,
            before.defaultLanguage !== after.defaultLanguage ? h("div", { class: "change-line" }, icon("text", 13), `Main language: ${languageName(before.defaultLanguage)} → ${languageName(after.defaultLanguage)}`) : null)));
      }
      for (const [kind, title] of groups) {
        const items = data.changes.filter((c) => c.change === kind);
        if (!items.length) continue;
        sections.push(h("div", { class: "change-group" }, h("h4", {}, `${title} · ${items.length}`),
          items.map((c) => h("div", { class: "change-item" },
            h("div", { class: "change-head" }, typeIcon(c.type, 14), h("span", { class: "mono strong" }, c.name), h("span", { class: `chip ${c.change}` }, c.change === "added" ? "new" : c.change),
              (data.aiChanged ?? []).includes(c.name) ? h("span", { class: "pill ai", title: "An AI tool added or changed this. Look at it before you publish." }, icon("sparkle", 11), "by AI") : null,
              h("span", { class: "muted small" }, TYPE_INFO[c.type].label)),
            describe(c, app)))));
      }
      list.replaceChildren(...sections);
      button.textContent = `Publish release ${to} to ${env.name}`;
      button.disabled = false;
    };

    drawCards();
    load();
    return h("form", { class: "publish", onsubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      button.disabled = true;
      try {
        const { release } = await post(`/api/apps/${app.id}/publish`, { environment, note: note.value });
        close(true);
        toast(`Release ${release} is on ${ENV[environment].name}. Apps pick it up on their next check.`);
        ctx.onPublished?.();
      } catch (e) {
        error.textContent = e.message;
        button.disabled = false;
      }
    } },
    cards, summary, list, h("label", { class: "field" }, h("span", {}, "Note"), note), error,
    h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => close(null) }, "Cancel"), button));
  }, { wide: true });
}
