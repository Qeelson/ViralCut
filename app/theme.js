(() => {
  const root = document.documentElement, dark = matchMedia("(prefers-color-scheme: dark)");
  let saved = null;
  try { saved = localStorage.getItem("viralcut-theme"); } catch {}
  function apply() {
    const theme = saved || (dark.matches ? "dark" : "light");
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#131315" : "#f3f4f6");
    const button = document.getElementById("theme-toggle");
    if (button) button.textContent = theme === "dark" ? "☀ Day" : "☾ Night";
  }
  apply();
  dark.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    document.getElementById("theme-toggle")?.addEventListener("click", () => {
      saved = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem("viralcut-theme", saved); } catch {}
      apply();
    });
  });
})();
