// Simple Android flow: pick a video, make clips, play, save or share them.
(() => {
  "use strict";
  if (!window.ViralCutNative || !window.ViralCutPlatform) return;
  const platform = window.ViralCutPlatform;
  const main = document.querySelector(".main-content");
  if (!main) return;

  const studio = document.createElement("section");
  studio.id = "studio";
  const select = (id, label, options) => `<label>${label}<select id="${id}">${options.map(([value, text, on]) => `<option value="${value}"${on ? " selected" : ""}>${text}</option>`).join("")}</select></label>`;
  studio.innerHTML = `
    <header class="studio-brand"><img src="icons/icon-192.png" width="34" height="34" alt=""><strong>ViralCut</strong></header>
    <p id="studio-message" role="status"></p>
    <section data-screen="home">
      <h1>Turn one video into many clips</h1>
      <button type="button" class="studio-add" id="studio-pick"><b>+</b>Add video</button>
      <h2>Recent projects</h2>
      <div id="studio-projects"><p>No projects yet.</p></div>
    </section>
    <section data-screen="setup" hidden>
      <h1>Set up your clips</h1>
      <p id="studio-source"></p>
      <div class="studio-card">
        ${select("studio-count", "Number of clips", [["1", "1"], ["3", "3"], ["5", "5", true], ["10", "10"]])}
        ${select("studio-length", "Clip length", [["15-30", "15 to 30 seconds"], ["30-60", "30 to 60 seconds", true], ["60-90", "60 to 90 seconds"]])}
        ${select("studio-shape", "Shape", [["9:16", "Vertical 9:16", true], ["1:1", "Square 1:1"], ["16:9", "Landscape 16:9"]])}
        ${select("studio-captions", "Captions", [["auto", "On, a fresh style for every clip", true], ["none", "No captions"]])}
        ${select("studio-layout", "Framing", [["auto", "Follow the face", true], ["fit", "Show the whole video (it has text on screen)"]])}
      </div>
      <button type="button" class="studio-primary" id="studio-make">Make clips</button>
    </section>
    <section data-screen="processing" hidden>
      <h1>Making your clips</h1>
      <div class="studio-card">
        <strong id="studio-step"></strong>
        <progress id="studio-bar" max="3"></progress>
        <small id="studio-detail"></small>
        <p>You can leave the app while it works.</p>
        <button type="button" class="secondary-button" id="studio-cancel">Cancel</button>
      </div>
    </section>
    <section data-screen="clips" hidden>
      <h1>Your clips</h1>
      <div id="studio-results"></div>
    </section>
    <section data-screen="settings" hidden>
      <h1>Settings</h1>
      <div class="studio-card">
        ${select("studio-language", "Spoken language", [["auto", "Detect automatically", true], ["en", "English"], ["ha", "Hausa"], ["yo", "Yoruba"], ["ar", "Arabic"], ["fr", "French"]])}
      </div>
      <div class="studio-card"><strong>Speech model</strong><p>Whisper Tiny, about 78 MB. It downloads the first time you make clips.</p></div>
      <div class="studio-card"><strong>Privacy and help</strong><p>Your videos are processed on this phone. For best results, use a video with clear speech.</p></div>
      <button type="button" class="studio-link" id="studio-advanced">Show advanced tools</button>
    </section>
    <nav class="studio-nav" aria-label="ViralCut">
      <button type="button" data-go="home">Home</button>
      <button type="button" data-go="clips">Clips</button>
      <button type="button" data-go="settings">Settings</button>
    </nav>`;
  main.querySelector(".topbar").after(studio);
  document.body.classList.add("simple");

  const $ = id => document.getElementById(id);
  const active = new Set(["queued", "running"]);
  let source = null, activeId = null, shown = "", starting = 0;

  const say = text => { $("studio-message").textContent = text || ""; };
  const attempt = action => { try { action(); } catch (error) { say(error.message); } };

  function button(label, action) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "secondary-button";
    node.textContent = label;
    node.addEventListener("click", () => attempt(action));
    return node;
  }

  function phase(stage) {
    if (/clip|mp4|mux|encod/i.test(stage) && !/analy|highlight/i.test(stage)) return [3, "Making your clips"];
    if (/analy|highlight/i.test(stage)) return [2, "Finding the best moments"];
    return [1, "Listening to your video"];
  }

  function showClips(jobs) {
    const groups = [];
    for (const job of jobs) {
      try {
        const { clips } = platform.getNativeClips(job.jobId);
        if (clips.length) groups.push({ job, clips });
      } catch { /* this job has no finished clips */ }
    }
    const key = groups.map(group => group.job.jobId + ":" + group.clips.length).join();
    if (key === shown) return;
    shown = key;
    const known = names(), versions = builds();
    $("studio-results").replaceChildren(...groups.flatMap(({ job, clips }) => {
      const heading = document.createElement("h2");
      const made = Number(job.jobId.split("-")[1]);
      heading.textContent = [known[job.jobId] || "Video",
        made ? new Date(made).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "",
        versions[job.jobId] ? "version " + versions[job.jobId] : "older version"].filter(Boolean).join(" · ");
      return [heading, ...clips.map((clip, index) => {
      const card = document.createElement("article");
      card.className = "studio-card";
      const title = document.createElement("strong");
      title.textContent = clip.title || "Clip " + (index + 1);
      const info = document.createElement("small");
      info.textContent = Math.round((Number(clip.durationMs) || 0) / 1000) + " seconds";
      const actions = document.createElement("div");
      actions.className = "studio-actions";
      actions.append(
        button("Play", () => platform.openNativeClip(job.jobId, clip.filename)),
        button("Save", () => platform.saveNativeClip(job.jobId, clip.filename)),
        button("Share", () => platform.shareNativeClip(job.jobId, clip.filename)));
      card.append(title, info, actions);
      return card;
    })];
    }));
  }

  let wasBusy = false, watchedId = null;
  function show(name) {
    studio.querySelectorAll("[data-screen]").forEach(node => { node.hidden = node.dataset.screen !== name; });
    studio.querySelectorAll("[data-go]").forEach(node => node.classList.toggle("on", node.dataset.go === name));
    window.scrollTo(0, 0);
  }

  // The native job list has no file names, so remember them here.
  function names() { try { return JSON.parse(localStorage.getItem("viralcut-names")) || {}; } catch { return {}; } }
  function remember(id, name) { try { localStorage.setItem("viralcut-names", JSON.stringify({ ...names(), [id]: name })); } catch { /* names are optional */ } }

  // Which app version made each job, so old and new clips are not mistaken for each other.
  function builds() { try { return JSON.parse(localStorage.getItem("viralcut-builds")) || {}; } catch { return {}; } }
  function rememberBuild(id) {
    try { localStorage.setItem("viralcut-builds", JSON.stringify({ ...builds(), [id]: window.ViralCutNative.buildNumber() })); } catch { /* optional */ }
  }

  // Random per installation, so two people with the same video get different clips.
  function installId() {
    let value = null;
    try { value = localStorage.getItem("viralcut-install"); } catch { /* use a new one */ }
    if (!value) {
      value = Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join("");
      try { localStorage.setItem("viralcut-install", value); } catch { /* fine for this job */ }
    }
    return value;
  }

  function showProjects(jobs) {
    if (!jobs.length) return;
    const known = names();
    $("studio-projects").replaceChildren(...jobs.slice(0, 10).map(job => {
      const status = active.has(job.state) ? "Working…" : job.state === "clips-ready" || job.state === "succeeded" ? "Clips ready" : job.state === "cancelled" ? "Cancelled" : "Did not finish";
      const node = button((known[job.jobId] || "Video") + " · " + status, () => show(active.has(job.state) ? "processing" : "clips"));
      node.classList.add("studio-project");
      return node;
    }));
  }

  function refresh() {
    attempt(() => {
      const { jobs } = platform.getNativeJobs();
      const running = jobs.find(job => active.has(job.state));
      // The service takes a moment to record a new job.
      if (starting && (jobs.some(job => job.jobId === activeId) || Date.now() - starting > 15000)) starting = 0;
      if (!starting) {
        const last = jobs.find(job => job.jobId === activeId);
        if (last && !active.has(last.state)) {
          say(last.state === "clips-ready" || last.state === "succeeded" ? "Your clips are ready."
            : last.state === "cancelled" ? "Cancelled." : (last.lastError || "Something went wrong. Please try again."));
        }
        activeId = running ? running.jobId : null;
      }
      const busy = !!activeId;
      if (busy && !wasBusy) show("processing");
      // Only open Clips when this run finished; a failed run stays on Home with its message.
      if (!busy && wasBusy) {
        const done = jobs.find(job => job.jobId === watchedId);
        show(done && (done.state === "clips-ready" || done.state === "succeeded") ? "clips" : "home");
      }
      if (busy) watchedId = activeId;
      wasBusy = busy;
      showProjects(jobs);
      if (busy) {
        const [step, label] = phase(running?.stage || "");
        $("studio-step").textContent = "Step " + step + " of 3: " + label;
        $("studio-bar").value = step - 0.5;
        const percent = Math.round(Number(running?.progress) || 0);
        $("studio-detail").textContent = running?.stage ? running.stage + " · " + percent + "%" : "";
      }
      showClips(jobs);
    });
  }

  $("studio-pick").addEventListener("click", async () => {
    $("studio-pick").disabled = true;
    say("Choose a video. Large videos take a moment to copy.");
    try {
      source = await platform.pickVideo();
      $("studio-source").textContent = source.name;
      say("");
      show("setup");
    } catch (error) {
      say(error.message);
    } finally {
      $("studio-pick").disabled = false;
    }
  });

  studio.querySelectorAll("[data-go]").forEach(node => node.addEventListener("click", () => show(node.dataset.go === "home" && activeId ? "processing" : node.dataset.go)));

  $("studio-make").addEventListener("click", () => attempt(() => {
    const id = "job-" + Date.now();
    const result = platform.enqueueJob({
      id, sourceId: source.sourceId, language: $("studio-language").value,
      goals: {
        clipCount: Number($("studio-count").value),
        durationRangeSeconds: $("studio-length").value.split("-").map(Number),
        aspectRatio: $("studio-shape").value,
        captions: "auto",
        captionStyle: $("studio-captions").value,
        layout: $("studio-layout").value,
        styleSeed: installId() + "-" + id
      }
    });
    if (!result?.accepted) throw new Error(result?.error || "Processing did not start.");
    activeId = id;
    starting = Date.now();
    remember(id, source.name);
    rememberBuild(id);
    say("");
    refresh();
  }));

  $("studio-cancel").addEventListener("click", () => attempt(() => {
    platform.cancelJob(activeId);
    starting = 0;
    setTimeout(refresh, 500);
  }));

  $("studio-advanced").addEventListener("click", () => {
    const simple = document.body.classList.toggle("simple");
    $("studio-advanced").textContent = simple ? "Show advanced tools" : "Hide advanced tools";
  });

  window.addEventListener("viralcut-native-clip-saved", event => {
    say(event.detail?.ok ? "Clip saved." : event.detail?.error || "Clip was not saved.");
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden && activeId) refresh(); }, 1500);
  show("home");
  refresh();
})();
