(() => {
  "use strict";

  const list = document.getElementById("native-job-list");
  const status = document.getElementById("native-job-status");
  const refresh = document.getElementById("native-job-refresh");
  if (!list || !status || !refresh) return;

  const terminal = new Set(["succeeded", "clips-ready", "cancelled"]);
  const retryable = new Set(["paused", "interrupted", "failed"]);

  function make(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
  }

  function openClip(jobId, filename, share) {
    try {
      if (share) window.ViralCutPlatform.shareNativeClip(jobId, filename);
      else window.ViralCutPlatform.openNativeClip(jobId, filename);
      status.textContent = (share ? "Sharing " : "Opening ") + filename + ".";
    } catch (error) {
      status.textContent = error.message || "Could not open the native clip.";
    }
  }

  function render(jobs) {
    list.replaceChildren();
    if (!jobs.length) {
      list.append(make("div", "empty-state compact", "No native Android jobs have been saved on this device."));
      return;
    }

    jobs.forEach(job => {
      const card = make("article", "job-card native-job-card");
      const top = make("div", "job-card-top");
      top.append(make("strong", "", job.jobId));
      top.append(make("span", "subtle-label", job.state === "clips-ready" ? "Clips ready" : job.state));
      card.append(top);
      card.append(make("p", "native-job-stage", job.stage || "Waiting for processing"));

      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = Math.max(0, Math.min(100, Number(job.progress) || 0));
      card.append(progress);
      card.append(make("small", "native-job-meta",
        "Progress " + progress.value + "% · Attempts " + (job.attemptCount || 0) +
        (job.hasCheckpoint ? " · Checkpoint saved" : "") +
        (job.updatedAt ? " · Updated " + new Date(job.updatedAt).toLocaleString() : "")));
      if (job.lastError) card.append(make("p", "native-job-error", job.lastError));

      let hasNativeClips = false;
      try {
        const nativeClips = window.ViralCutPlatform.getNativeClips(job.jobId);
        if (nativeClips.clips.length) {
          hasNativeClips = true;
          const clipSection = make("div", "native-clips-section");
          clipSection.append(make("strong", "native-clips-heading", "Finished clips (" + nativeClips.clips.length + ")"));
          nativeClips.clips.forEach(clip => {
            const clipRow = make("div", "native-clip-row");
            const details = make("div", "native-clip-details");
            details.append(make("strong", "", clip.title || clip.filename));
            details.append(make("small", "", clip.filename + " · " +
              Math.max(1, Math.round((Number(clip.durationMs) || 0) / 1000)) + " sec · " +
              (Number(clip.bytes) / (1024 * 1024)).toFixed(1) + " MB · " +
              (clip.audioIncluded ? "Audio included" : "Silent")));
            clipRow.append(details);
            const clipActions = make("div", "row-actions");
            const play = make("button", "secondary-button", "Play");
            play.type = "button";
            play.addEventListener("click", () => openClip(job.jobId, clip.filename, false));
            const share = make("button", "secondary-button", "Share");
            share.type = "button";
            share.addEventListener("click", () => openClip(job.jobId, clip.filename, true));
            const save = make("button", "secondary-button", "Save to device");
            save.type = "button";
            save.addEventListener("click", () => saveClip(job.jobId, clip.filename));
            clipActions.append(play, share, save);
            clipRow.append(clipActions);
            clipSection.append(clipRow);
          });
          card.append(clipSection);
        }
      } catch (_) {
        // Jobs without a valid native output manifest have no playable clips.
      }

      const actions = make("div", "row-actions");
      if (retryable.has(job.state) && !hasNativeClips) {
        const retry = make("button", "secondary-button", "Retry from beginning");
        retry.type = "button";
        retry.addEventListener("click", () => runAction(job.jobId, "retry"));
        actions.append(retry);
      }
      if (!terminal.has(job.state) && job.state !== "failed" && !hasNativeClips) {
        const cancel = make("button", "secondary-button", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", () => runAction(job.jobId, "cancel"));
        actions.append(cancel);
      }
      if (actions.childElementCount) card.append(actions);
      list.append(card);
    });
  }

  function saveClip(jobId, filename) {
    try {
      status.textContent = "Choose where to save " + filename + ".";
      window.ViralCutPlatform.saveNativeClip(jobId, filename);
    } catch (error) {
      status.textContent = error.message || "Could not save the native clip.";
    }
  }

  window.addEventListener("viralcut-native-clip-saved", event => {
    const result = event.detail || {};
    status.textContent = result.ok
      ? "Saved " + result.filename + " to the location you selected."
      : (result.error || "Clip was not saved.");
  });

  async function runAction(jobId, action) {
    try {
      status.textContent = action === "retry" ? "Submitting retry…" : "Cancelling job…";
      if (action === "retry") window.ViralCutPlatform.retryNativeJob(jobId);
      else window.ViralCutPlatform.cancelJob(jobId);
      await load();
    } catch (error) {
      status.textContent = error.message || "The native job action failed.";
    }
  }

  async function load() {
    try {
      if (!window.ViralCutPlatform?.getNativeJobs) {
        status.textContent = "Native job history is unavailable.";
        return;
      }
      const result = window.ViralCutPlatform.getNativeJobs();
      if (!result.available) {
        status.textContent = result.message;
        list.replaceChildren(make("div", "empty-state compact", result.message));
        return;
      }
      render(result.jobs);
      status.textContent = result.jobs.length + " native job(s) stored on this Android device. Jobs marked Clips ready have playable MP4 outputs. Retrying unfinished jobs starts from the beginning; saved checkpoints are diagnostic and are not automatically resumed.";
    } catch (error) {
      status.textContent = error.message || "Could not load native job history.";
    }
  }

  refresh.addEventListener("click", load);
  load();
  window.addEventListener("focus", load);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
