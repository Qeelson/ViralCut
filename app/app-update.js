// Android "update available" notice. The build workflow writes latest.json after each release.
(() => {
  "use strict";
  const native = window.ViralCutNative;
  if (!native?.buildNumber) return;
  const LATEST = "https://raw.githubusercontent.com/Qeelson/ViralCut/app-version/latest.json";
  let lastCheck = 0;

  const read = () => { try { return localStorage.getItem("viralcut-update-skipped"); } catch { return null; } };
  const skip = build => { try { localStorage.setItem("viralcut-update-skipped", String(build)); } catch { /* ask again next time */ } };

  async function check() {
    lastCheck = Date.now();
    try {
      const response = await fetch(LATEST, { cache: "no-store" });
      if (!response.ok) return;
      const info = await response.json();
      const build = Number(info.build);
      if (!Number.isInteger(build) || build <= native.buildNumber() || read() === String(build)) return;
      document.getElementById("update-notice")?.remove();
      const note = document.createElement("div");
      note.id = "update-notice";
      note.setAttribute("role", "status");
      const title = document.createElement("strong");
      title.textContent = "Update available";
      const text = document.createElement("small");
      text.textContent = (info.notes ? "New: " + String(info.notes).slice(0, 140) + ". " : "") + "Install it over this app. Your data stays.";
      const download = document.createElement("button");
      download.type = "button";
      download.className = "primary-button";
      download.textContent = "Download";
      download.addEventListener("click", () => { native.downloadUpdate(build); note.remove(); });
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = "Cancel";
      cancel.addEventListener("click", () => { skip(build); note.remove(); });
      note.append(title, text, download, cancel);
      document.body.append(note);
    } catch { /* offline: try again next time */ }
  }

  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastCheck > 600000) check(); });
  check();
})();
