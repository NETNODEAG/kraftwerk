// The theme, set before the first paint: a file of its own, since the page's policy runs no inline script (src/server/page-policy.ts).
(function () {
  try {
    var t = localStorage.getItem("kw-theme");
    if (t) document.documentElement.dataset.theme = t;
    else if (matchMedia("(prefers-color-scheme: light)").matches) document.documentElement.dataset.theme = "light";
  } catch (e) {}
})();
