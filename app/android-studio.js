// Simple Android flow: pick a video, make clips, play, save or share them.
(() => {
  "use strict";
  if (!window.ViralCutNative || !window.ViralCutPlatform) return;
  const platform = window.ViralCutPlatform;
  const main = document.querySelector(".main-content");
  if (!main) return;

  const studio = document.createElement("section");
  studio.id = "studio";
  studio.innerHTML = `
    <h1>Make clips</h1>
    <div class="studio-card" id="studio-setup">
      <button type="button" class="secondary-button" id="studio-pick">Choose a video</button>
      <p id="studio-source">No video chosen</p>
      <label>Number of clips<select id="studio-count"><option>1</option><option>3</option><option selected>5</option><option>10</option></select></label>
      <label>Clip length<select id="studio-length"><option value="15-30">15 to 30 seconds</option><option value="30-60" selected>30 to 60 seconds</option><option value="60-90">60 to 90 seconds</option></select></label>
      <label>Shape<select id="studio-shape"><option value="9:16" selected>Vertical 9:16</option><option value="1:1">Square 1:1</option><option value="16:9">Landscape 16:9</option></select></label>
      <label>Spoken language<select id="studio-language"><option value="auto" selected>Detect automatically</option><option value="en">English</option><option value="ha">Hausa</option><option value="yo">Yoruba</option><option value="ar">Arabic</option><option value="fr">French</option></select></label>
      <button type="button" class="primary-button" id="studio-make" disabled>Make clips</button>
      <small>The first run downloads the speech model, so stay connected to the internet.</small>
    </div>
    <div class="studio-card" id="studio-progress" hidden>
      <strong id="studio-step"></strong>
      <progress id="studio-bar" max="3"></progress>
      <button type="button" class="secondary-button" id="studio-cancel">Cancel</button>
    </div>
    <p id="studio-message" role="status"></p>
    <div id="studio-results"></div>
    <button type="button" class="studio-link" id="studio-advanced">Show advanced tools</button>`;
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
    $("studio-results").replaceChildren(...groups.flatMap(({ job, clips }) => clips.map((clip, index) => {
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
    })));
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
      $("studio-setup").hidden = busy;
      $("studio-progress").hidden = !busy;
      if (busy) {
        const [step, label] = phase(running?.stage || "");
        $("studio-step").textContent = "Step " + step + " of 3: " + label;
        $("studio-bar").value = step - 0.5;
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
      $("studio-make").disabled = false;
      say("");
    } catch (error) {
      say(error.message);
    } finally {
      $("studio-pick").disabled = false;
    }
  });

  $("studio-make").addEventListener("click", () => attempt(() => {
    const id = "job-" + Date.now();
    const result = platform.enqueueJob({
      id, sourceId: source.sourceId, language: $("studio-language").value,
      goals: {
        clipCount: Number($("studio-count").value),
        durationRangeSeconds: $("studio-length").value.split("-").map(Number),
        aspectRatio: $("studio-shape").value,
        captions: "auto"
      }
    });
    if (!result?.accepted) throw new Error(result?.error || "Processing did not start.");
    activeId = id;
    starting = Date.now();
    say("You can leave the app while it works.");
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
  refresh();
})();
