(function (root) {
  "use strict";
  const STATES = ["draft", "queued", "analyzing", "review", "rendering", "completed", "failed", "cancelled"];
  const TRANSITIONS = {
    draft: ["queued", "cancelled"],
    queued: ["analyzing", "failed", "cancelled"],
    analyzing: ["review", "failed", "cancelled"],
    review: ["rendering", "queued", "cancelled"],
    rendering: ["completed", "failed", "cancelled"],
    completed: [],
    failed: ["queued", "cancelled"],
    cancelled: ["queued"]
  };
  function validate(job) {
    const errors = [];
    if (!job || typeof job !== "object") return ["Job must be an object."];
    if (job.schemaVersion !== 1) errors.push("Unsupported job schema version.");
    if (typeof job.id !== "string" || !job.id) errors.push("Job id is required.");
    if (!STATES.includes(job.status)) errors.push("Job status is invalid.");
    if (!job.source || typeof job.source.localMediaId !== "string" || !job.source.localMediaId) errors.push("A local source media id is required.");
    if (!job.source || !Number.isInteger(job.source.sizeBytes) || job.source.sizeBytes < 0) errors.push("Source size must be a non-negative integer.");
    const goals = job.goals || {};
    if (!Number.isInteger(goals.clipCount) || goals.clipCount < 1 || goals.clipCount > 30) errors.push("Clip count must be between 1 and 30.");
    if (!Array.isArray(goals.durationRangeSeconds) || goals.durationRangeSeconds.length !== 2 || !goals.durationRangeSeconds.every(n => Number.isFinite(n) && n > 0) || goals.durationRangeSeconds[0] > goals.durationRangeSeconds[1]) errors.push("Clip duration range must contain two positive ascending values.");
    if (!["9:16", "1:1", "16:9"].includes(goals.aspectRatio)) errors.push("Aspect ratio is invalid.");
    if (!["auto", "none"].includes(goals.captions)) errors.push("Caption preference is invalid.");
    if (!job.progress || !Number.isFinite(job.progress.percent) || job.progress.percent < 0 || job.progress.percent > 100 || typeof job.progress.stage !== "string") errors.push("Progress metadata is invalid.");
    if (!job.execution || !["not-started", "waiting", "running", "interrupted", "succeeded", "failed", "cancelled"].includes(job.execution.state)) errors.push("Execution state is invalid.");
    if (!Array.isArray(job.outputs)) errors.push("Outputs must be an array.");
    if (job.analysis !== undefined && (!job.analysis || typeof job.analysis !== "object" || Array.isArray(job.analysis))) errors.push("Analysis metadata must be an object when present.");
    if (job.analysis?.transcription != null && (typeof job.analysis.transcription !== "object" || job.analysis.transcription.schemaVersion !== 1 || !Array.isArray(job.analysis.transcription.segments))) errors.push("Attached transcript metadata is invalid.");
    if (typeof job.createdAt !== "string" || Number.isNaN(Date.parse(job.createdAt))) errors.push("Created timestamp is invalid.");
    if (typeof job.updatedAt !== "string" || Number.isNaN(Date.parse(job.updatedAt))) errors.push("Updated timestamp is invalid.");
    return errors;
  }
  function create(input) {
    const now = new Date().toISOString();
    const job = {
      schemaVersion: 1, id: input.id, createdAt: now, updatedAt: now, status: "draft",
      source: {
        localMediaId: input.source.id, name: input.source.name, sizeBytes: input.source.size,
        mimeType: input.source.type || "application/octet-stream",
        durationSeconds: Number.isFinite(input.source.durationSeconds) ? input.source.durationSeconds : null,
        width: Number.isInteger(input.source.width) ? input.source.width : null,
        height: Number.isInteger(input.source.height) ? input.source.height : null
      },
      goals: input.goals,
      progress: { percent: 0, stage: "Not started" },
      execution: { state: "not-started", platform: null, workerId: null, lastError: null },
      outputs: [],
      analysis: { transcription: null }
    };
    const errors = validate(job);
    if (errors.length) throw new Error(errors.join(" "));
    return job;
  }
  function transition(job, nextStatus, patch) {
    const errors = validate(job);
    if (errors.length) throw new Error("Cannot transition invalid job: " + errors.join(" "));
    if (!TRANSITIONS[job.status].includes(nextStatus)) throw new Error("Invalid job transition: " + job.status + " → " + nextStatus);
    const next = Object.assign({}, job, patch || {}, { status: nextStatus, updatedAt: new Date().toISOString() });
    const nextErrors = validate(next);
    if (nextErrors.length) throw new Error(nextErrors.join(" "));
    return next;
  }
  root.ViralCutJobs = Object.freeze({ schemaVersion: 1, states: STATES.slice(), validate, create, transition });
})(globalThis);
