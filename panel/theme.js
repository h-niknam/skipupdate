// Light or dark, chosen before the page draws, so it never flashes the wrong colors. Loaded as a plain script in
// <head>. "system" (the default) follows the computer's setting and changes with it. The theme menu in the top bar
// calls SUTheme.set("light" | "dark" | "system"); the choice is remembered in this browser.
(function () {
  var media = window.matchMedia("(prefers-color-scheme: dark)");
  var choice = "system";
  try {
    var saved = JSON.parse(localStorage.getItem("su.theme"));
    if (saved === "light" || saved === "dark") choice = saved;
  } catch (e) { /* private mode: follow the system */ }

  function apply() {
    var dark = choice === "dark" || (choice === "system" && media.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }

  apply();
  media.addEventListener("change", apply);
  window.SUTheme = {
    get: function () { return choice; },
    set: function (next) {
      choice = next === "light" || next === "dark" ? next : "system";
      try { localStorage.setItem("su.theme", JSON.stringify(choice)); } catch (e) { /* just not remembered */ }
      apply();
    },
  };
})();
