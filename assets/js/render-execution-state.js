// ViralCut render execution progress, checkpoints, and cancellation, Phase 8 Step 74.
// Pure state transitions and checkpoint validation. No rendering or persistence occurs here.

import { CLIP_RENDER_JOB_VERSION } from "./clip-render-job.js";

export const RENDER_EXECUTION_VERSION = 1;
export const RENDER_CHECKPOINT_VERSION = 1;
export const RENDER_PROGRESS_STAGES = Object.freeze([
  "queued", "preparing", "decoding", "compositing", "encoding", "muxing",
  "verifying", "publishing", "completed"
]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const nonNegative = value => finite(value) && value >= 0;
const unique = values => [...new Set(values)];

function frozen(value) {
  return Object.freeze(value);
}

function invalid(reasons) {
  return frozen({
    contractVersion: RENDER_EXECUTION_VERSION,
    valid: false,
    status: "invalid",
    reasons: frozen(unique(reasons))
  });
}

function normalizeItem(item) {
  return frozen({
    order: item.order,
    clipId: item.clipId,
    requestId: item.requestId,
    fileName: item.fileName,
    status: "pending",
    stage: "queued",
    completedUnits: 0,
    totalUnits: null,
    progress: 0,
    lastEventSequence: -1,
    artifactReference: null,
    checksum: null,
    errorCode: null,
    errorMessage: null,
    updatedAtMs: null
  });
}

function overallProgress(items) {
  if (!items.length) return 0;
  const total = items.reduce((sum, item) => sum + (item.totalUnits ?? 1), 0);
  const completed = items.reduce((sum, item) => sum +
    (item.totalUnits == null ? (item.status === "completed" ? 1 : 0) :
      Math.min(item.completedUnits, item.totalUnits)), 0);
  return total > 0 ? Math.min(1, completed / total) : 0;
}

function stateWith(state, patch) {
  const next = { ...state, ...patch };
  next.progress = overallProgress(next.items);
  next.updatedAtMs = finite(patch.updatedAtMs) ? patch.updatedAtMs : state.updatedAtMs;
  return frozen({ ...next, items: frozen(next.items) });
}

export function createRenderExecutionState(renderJobPlan, { createdAtMs = Date.now() } = {}) {
  if (!isRecord(renderJobPlan) || renderJobPlan.contractVersion !== CLIP_RENDER_JOB_VERSION ||
      renderJobPlan.valid !== true || renderJobPlan.status !== "planned" ||
      !Array.isArray(renderJobPlan.items) || !renderJobPlan.items.length) {
    throw new TypeError("A valid planned clip render job is required.");
  }
  if (!finite(createdAtMs) || createdAtMs < 0) throw new RangeError("createdAtMs must be a non-negative timestamp.");
  const items = renderJobPlan.items.map(normalizeItem);
  return frozen({
    contractVersion: RENDER_EXECUTION_VERSION,
    checkpointVersion: RENDER_CHECKPOINT_VERSION,
    jobId: renderJobPlan.jobId,
    sourceFingerprint: renderJobPlan.sourceFingerprint,
    sourceReference: renderJobPlan.sourceReference,
    renderJobPlanReference: renderJobPlan.planReference ?? null,
    status: "queued",
    cancellation: frozen({ requested: false, requestedAtMs: null, acknowledgedAtMs: null, reason: null }),
    failurePolicy: renderJobPlan.failurePolicy,
    activeRequestId: null,
    progress: 0,
    items: frozen(items),
    eventSequence: -1,
    createdAtMs,
    updatedAtMs: createdAtMs,
    completedAtMs: null,
    execution: frozen({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      checkpointAfterEveryProgressEvent: true,
      checkpointAtSafeBoundaries: true,
      atomicArtifactPublication: true,
      maxConcurrentItems: 1
    })
  });
}

function replaceItem(state, requestId, update) {
  return state.items.map(item => item.requestId === requestId ? frozen({ ...item, ...update }) : item);
}

function findItem(state, requestId) {
  return state.items.find(item => item.requestId === requestId);
}

function deriveJobStatus(items, cancellationRequested, failurePolicy) {
  if (items.every(item => ["completed", "failed", "cancelled"].includes(item.status))) {
    if (items.every(item => item.status === "completed")) return "completed";
    if (items.some(item => item.status === "completed")) return "completed_with_errors";
    if (items.some(item => item.status === "failed")) return "failed";
    return "cancelled";
  }
  if (items.some(item => item.status === "running")) return cancellationRequested ? "cancelling" : "running";
  if (items.some(item => item.status === "paused")) return cancellationRequested ? "cancelling" : "paused";
  if (cancellationRequested) return "cancelling";
  if (failurePolicy === "stop_on_first_failure" && items.some(item => item.status === "failed")) return "failed";
  return items.some(item => item.status === "pending") ? "queued" : "paused";
}

export function applyRenderProgressEvent(state, event) {
  if (!isRecord(state) || state.contractVersion !== RENDER_EXECUTION_VERSION ||
      !isRecord(event)) throw new TypeError("A valid render execution state and progress event are required.");
  if (!isText(event.requestId) || !Number.isInteger(event.sequence) ||
      !finite(event.timestampMs) || event.timestampMs < state.updatedAtMs) {
    throw new TypeError("Progress event identity, sequence, and monotonic timestamp are required.");
  }
  if (event.sequence <= state.eventSequence) {
    return frozen({ state, accepted: false, duplicate: true, reasons: frozen([]) });
  }
  if (event.sequence !== state.eventSequence + 1) {
    return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Progress event sequence has a gap."]) });
  }
  const item = findItem(state, event.requestId);
  if (!item) return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Progress event refers to an unknown render request."]) });
  if (state.cancellation.requested && event.type !== "safe_point" && event.type !== "cancelled" && event.type !== "failed") {
    return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["No new render work may begin after cancellation is requested."]) });
  }
  const items = [...state.items];
  let patch = {};
  if (event.type === "started") {
    if (state.activeRequestId && state.activeRequestId !== item.requestId) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Serial render execution allows only one active clip."]) });
    }
    if (item.status !== "pending" && item.status !== "paused") {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Only pending or paused render items can start or resume."]) });
    }
    if (state.failurePolicy === "stop_on_first_failure" && items.some(value => value.status === "failed")) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Failure policy stops the job after the first failed clip."]) });
    }
    patch = { status: "running", stage: "preparing", updatedAtMs: event.timestampMs };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
    const next = stateWith(state, {
      items, activeRequestId: item.requestId, status: "running",
      eventSequence: event.sequence, updatedAtMs: event.timestampMs
    });
    return frozen({ state: next, accepted: true, duplicate: false, reasons: frozen([]) });
  }

  if (event.type === "progress") {
    if (item.status !== "running" || state.activeRequestId !== item.requestId ||
        !RENDER_PROGRESS_STAGES.includes(event.stage) || event.stage === "queued" ||
        event.stage === "completed" || !nonNegative(event.completedUnits) ||
        !finite(event.totalUnits) || event.totalUnits <= 0 ||
        event.completedUnits > event.totalUnits) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Progress update is invalid for the active render item."]) });
    }
    if (event.completedUnits < item.completedUnits ||
        (item.totalUnits !== null && event.totalUnits !== item.totalUnits) ||
        RENDER_PROGRESS_STAGES.indexOf(event.stage) < RENDER_PROGRESS_STAGES.indexOf(item.stage)) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Render progress cannot move backwards or change its work-unit total."]) });
    }
    patch = {
      stage: event.stage, completedUnits: event.completedUnits, totalUnits: event.totalUnits,
      progress: event.completedUnits / event.totalUnits, updatedAtMs: event.timestampMs
    };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
  } else if (event.type === "safe_point") {
    if (item.status !== "running" || state.activeRequestId !== item.requestId) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Safe-point event must come from the active render item."]) });
    }
    const pause = event.pause === true || state.cancellation.requested;
    patch = {
      status: pause ? "paused" : "running",
      stage: item.stage,
      updatedAtMs: event.timestampMs
    };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
  } else if (event.type === "completed") {
    if (item.status !== "running" || state.activeRequestId !== item.requestId ||
        !isText(event.artifactReference) || !isText(event.checksum) ||
        event.verified !== true || event.partialOutputPublished === true ||
        (item.totalUnits !== null && item.completedUnits < item.totalUnits)) {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["A render can complete only with all work verified and a complete artifact."]) });
    }
    patch = {
      status: "completed", stage: "completed",
      completedUnits: item.totalUnits ?? 1, totalUnits: item.totalUnits ?? 1, progress: 1,
      artifactReference: event.artifactReference, checksum: event.checksum,
      updatedAtMs: event.timestampMs
    };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
  } else if (event.type === "failed") {
    if (item.status !== "running" && item.status !== "paused") {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Only an active or paused render item can fail."]) });
    }
    patch = {
      status: "failed", errorCode: isText(event.errorCode) ? event.errorCode : "RENDER_FAILED",
      errorMessage: isText(event.message) ? event.message.slice(0, 500) : "Render failed.",
      updatedAtMs: event.timestampMs
    };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
  } else if (event.type === "cancelled") {
    if (!state.cancellation.requested || item.status !== "paused") {
      return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Cancellation is acknowledged only at a safe point after a request."]) });
    }
    patch = { status: "cancelled", updatedAtMs: event.timestampMs };
    items[state.items.indexOf(item)] = frozen({ ...item, ...patch });
  } else {
    return frozen({ state, accepted: false, duplicate: false, reasons: frozen(["Unsupported render progress event type."]) });
  }

  const activeRequestId = ["completed", "failed", "cancelled"].includes(patch.status) ? null : state.activeRequestId;
  const status = deriveJobStatus(items, state.cancellation.requested, state.failurePolicy);
  const terminal = ["completed", "completed_with_errors", "failed", "cancelled"].includes(status);
  const cancellation = event.type === "cancelled"
    ? frozen({ ...state.cancellation, acknowledgedAtMs: event.timestampMs })
    : state.cancellation;
  const next = stateWith(state, {
    items, activeRequestId, status, cancellation,
    eventSequence: event.sequence, updatedAtMs: event.timestampMs,
    completedAtMs: terminal ? event.timestampMs : null
  });
  return frozen({ state: next, accepted: true, duplicate: false, reasons: frozen([]) });
}

export function requestRenderCancellation(state, { timestampMs = Date.now(), reason = "user_requested" } = {}) {
  if (!isRecord(state) || state.contractVersion !== RENDER_EXECUTION_VERSION ||
      !finite(timestampMs) || timestampMs < state.updatedAtMs || !isText(reason)) {
    throw new TypeError("A valid execution state, monotonic timestamp, and cancellation reason are required.");
  }
  if (["completed", "completed_with_errors", "failed", "cancelled"].includes(state.status)) return state;
  const items = state.items.map(item => item.status === "pending"
    ? frozen({ ...item, status: "cancelled", updatedAtMs: timestampMs })
    : item);
  const cancellation = frozen({
    requested: true, requestedAtMs: timestampMs, acknowledgedAtMs: null,
    reason: reason.slice(0, 120)
  });
  return stateWith(state, {
    items, cancellation,
    status: items.some(item => item.status === "running" || item.status === "paused") ? "cancelling" : "cancelled",
    activeRequestId: state.activeRequestId,
    updatedAtMs: timestampMs,
    completedAtMs: items.every(item => ["completed", "failed", "cancelled"].includes(item.status)) ? timestampMs : null
  });
}

export function createRenderCheckpoint(state, { checkpointId, savedAtMs = Date.now() } = {}) {
  if (!isRecord(state) || state.contractVersion !== RENDER_EXECUTION_VERSION ||
      !isText(checkpointId) || !finite(savedAtMs) || savedAtMs < state.updatedAtMs) {
    throw new TypeError("A valid execution state and checkpoint identity are required.");
  }
  return frozen({
    checkpointVersion: RENDER_CHECKPOINT_VERSION,
    checkpointId,
    savedAtMs,
    jobId: state.jobId,
    sourceFingerprint: state.sourceFingerprint,
    sourceReference: state.sourceReference,
    renderJobPlanReference: state.renderJobPlanReference,
    state
  });
}

export function validateRenderCheckpoint(checkpoint, renderJobPlan) {
  const reasons = [];
  if (!isRecord(checkpoint) || !isRecord(renderJobPlan) ||
      checkpoint.checkpointVersion !== RENDER_CHECKPOINT_VERSION ||
      !isText(checkpoint.checkpointId) || !isRecord(checkpoint.state)) {
    return invalid(["Checkpoint or render job plan is invalid."]);
  }
  const state = checkpoint.state;
  if (state.contractVersion !== RENDER_EXECUTION_VERSION ||
      state.jobId !== renderJobPlan.jobId ||
      state.sourceFingerprint !== renderJobPlan.sourceFingerprint ||
      state.sourceReference !== renderJobPlan.sourceReference ||
      checkpoint.jobId !== renderJobPlan.jobId ||
      checkpoint.sourceFingerprint !== renderJobPlan.sourceFingerprint ||
      checkpoint.sourceReference !== renderJobPlan.sourceReference) {
    reasons.push("Checkpoint source or job identity does not match the render plan.");
  }
  if (!Array.isArray(state.items) || state.items.length !== renderJobPlan.items.length) {
    reasons.push("Checkpoint item count does not match the render plan.");
  } else {
    for (let index = 0; index < state.items.length; index += 1) {
      const saved = state.items[index], planned = renderJobPlan.items[index];
      if (saved.requestId !== planned.requestId || saved.clipId !== planned.clipId ||
          saved.fileName !== planned.fileName ||
          !["pending", "running", "paused", "completed", "failed", "cancelled"].includes(saved.status) ||
          !finite(saved.completedUnits) || saved.completedUnits < 0 ||
          (saved.totalUnits !== null && (!finite(saved.totalUnits) || saved.totalUnits <= 0 || saved.completedUnits > saved.totalUnits))) {
        reasons.push("Checkpoint contains an invalid or mismatched render item.");
        break;
      }
      if (saved.status === "completed" && (!isText(saved.artifactReference) || !isText(saved.checksum))) {
        reasons.push("Completed checkpoint item is missing its verified artifact identity.");
        break;
      }
    }
  }
  if (!finite(checkpoint.savedAtMs) || checkpoint.savedAtMs < state.updatedAtMs ||
      !Number.isInteger(state.eventSequence) || !isRecord(state.execution) ||
      state.execution.localOnly !== true || state.execution.networkRequired !== false ||
      state.execution.realtimePlaybackRequired !== false || state.execution.maxConcurrentItems !== 1) {
    reasons.push("Checkpoint timestamp, sequence, or local execution guarantees are invalid.");
  }
  return reasons.length ? invalid(reasons) : frozen({
    contractVersion: RENDER_EXECUTION_VERSION,
    valid: true,
    status: "valid",
    reasons: frozen([])
  });
}

export function recoverRenderExecutionState(checkpoint, renderJobPlan, { recoveredAtMs = Date.now() } = {}) {
  const validation = validateRenderCheckpoint(checkpoint, renderJobPlan);
  if (!validation.valid) throw new Error("Cannot recover render state: " + validation.reasons.join(" "));
  if (!finite(recoveredAtMs) || recoveredAtMs < checkpoint.savedAtMs) {
    throw new RangeError("Recovery timestamp must not precede the saved checkpoint.");
  }
  const prior = checkpoint.state;
  const items = prior.items.map(item => item.status === "running"
    ? frozen({ ...item, status: "paused", updatedAtMs: recoveredAtMs })
    : item);
  const status = prior.cancellation.requested
    ? (items.some(item => item.status === "paused") ? "cancelling" : deriveJobStatus(items, true, prior.failurePolicy))
    : (items.some(item => item.status === "paused") ? "paused" : deriveJobStatus(items, false, prior.failurePolicy));
  return stateWith(prior, {
    items, status, activeRequestId: null,
    updatedAtMs: recoveredAtMs,
    completedAtMs: null
  });
}
