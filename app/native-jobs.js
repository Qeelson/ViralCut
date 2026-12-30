(() => {
  "use strict";

  const list = document.getElementById("native-job-list");
  const status = document.getElementById("native-job-status");
  const refresh = document.getElementById("native-job-refresh");
  if (!list || !status || !refresh) return;

  const terminal = new Set(["succeeded", "cancelled"]);
  const retryable = new Set(["paused", "interrupted", "failed"]);

  function make(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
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
      top.append(make("span", "subtle-label", job.state));
      card.append(top);
      card.append(make("p", "native-job-stage", job.stage || "Waiting for processing"));
      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = Math.max(0, Math.min(100, Number(job.progress) || 0));
      card.append(progress);
      const meta = make("small", "native-job-meta",
        "Progress " + progress.value + "% · Attempts " + (job.attemptCount || 0) +
        (job.hasCheckpoint ? " · Checkpoint saved" : "") +
        (job.updatedAt ? " · Updated " + new Date(job.updatedAt).toLocaleString() : ""));
      card.append(meta);
      if (job.lastError) card.append(make("p", "native-job-error", job.lastError));
      const actions = make("div", "row-actions");
      if (retryable.has(job.state) && !hasNativeClips) {
        const retry = make("button", "secondary-button", "Retry from beginning");
        retry.type = "button";
        retry.addEventListener("click", () => runAction(job.jobId, "retry"));
        actions.append(retry);
      }
      if (!terminal.has(job.state) && job.state !== "failed") {
        const cancel = make("button", "secondary-button", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", () => runAction(job.jobId, "cancel"));
        actions.append(cancel);
      }
      if (actions.childElementCount) card.append(actions);
      list.append(card);
    });
  }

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
      status.textContent = result.jobs.length + " native job(s) stored on this Android device. Retrying starts the job again from the beginning; saved checkpoints are shown for diagnostics and are not automatically resumed.";
    } catch (error) {
      status.textContent = error.message || "Could not load native job history.";
    }
  }

  refresh.addEventListener("click", load);
  load();
  window.addEventListener("focus", load);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
