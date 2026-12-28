// ViralCut multi-clip render job plan, Phase 8 Step 67.
// Validates a batch of already-approved per-clip render requests; it does not encode media.
import { CLIP_RENDER_CONTRACT_VERSION } from "./clip-rendering-contract.js";

export const CLIP_RENDER_JOB_VERSION = 1;
export const MAX_CLIPS_PER_RENDER_JOB = 100;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const safeFileName = value => typeof value === "string" &&
  value.length <= 180 && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) &&
  !value.includes("..");

function fail(reasons) {
  return Object.freeze({
    contractVersion: CLIP_RENDER_JOB_VERSION,
    valid: false,
    status: "invalid",
    reasons: Object.freeze([...new Set(reasons)]),
    items: Object.freeze([])
  });
}

export function createClipRenderJobPlan({
  jobId, sourceFingerprint, sourceReference, outputDirectoryReference,
  items, concurrency = 1, failurePolicy = "continue_independent"
} = {}) {
  const reasons = [];
  if (![jobId, sourceFingerprint, sourceReference, outputDirectoryReference].every(isText)) {
    throw new TypeError("Job, source fingerprint, source reference, and managed output-directory reference are required.");
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_CLIPS_PER_RENDER_JOB) {
    throw new RangeError("A render job must contain between 1 and 100 clip items.");
  }
  if (!Number.isInteger(concurrency) || concurrency !== 1) {
    throw new RangeError("Initial render scheduling is serial only. concurrency must be 1.");
  }
  if (!["continue_independent", "stop_on_first_failure"].includes(failurePolicy)) {
    throw new RangeError("Unsupported render-job failure policy.");
  }

  const seenClipIds = new Set();
  const seenRequestIds = new Set();
  const seenNames = new Set();
  const plannedItems = [];

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const request = item?.request;
    const reasonsBefore = reasons.length;
    if (!isRecord(item) || !isRecord(request)) {
      reasons.push(`Item ${index + 1} must contain a render request.`);
      continue;
    }
    if (request.contractVersion !== CLIP_RENDER_CONTRACT_VERSION ||
        request.jobId !== jobId || request.sourceFingerprint !== sourceFingerprint ||
        request.sourceReference !== sourceReference) {
      reasons.push(`Item ${index + 1} belongs to a different job, source, or render contract.`);
    }
    if (!isText(request.requestId) || !isText(request.clipId) ||
        !isRecord(request.clip) || !Number.isFinite(request.clip.sourceStartMs) ||
        !Number.isFinite(request.clip.sourceEndMs) || !Number.isFinite(request.clip.durationMs) ||
        request.clip.sourceStartMs < 0 || request.clip.sourceEndMs <= request.clip.sourceStartMs ||
        Math.abs(request.clip.durationMs - (request.clip.sourceEndMs - request.clip.sourceStartMs)) > 0.001) {
      reasons.push(`Item ${index + 1} has invalid clip identity or source boundaries.`);
    }
    if (seenClipIds.has(request.clipId)) reasons.push(`Clip ID ${request.clipId} is duplicated.`);
    if (seenRequestIds.has(request.requestId)) reasons.push(`Render request ID ${request.requestId} is duplicated.`);
    if (isText(request.clipId)) seenClipIds.add(request.clipId);
    if (isText(request.requestId)) seenRequestIds.add(request.requestId);

    const extension = request.output?.container === "mp4" ? ".mp4" :
      request.output?.container === "webm" ? ".webm" : null;
    if (!safeFileName(item.fileName) || !extension || !item.fileName.toLowerCase().endsWith(extension)) {
      reasons.push(`Item ${index + 1} requires a safe output filename with the matching container extension.`);
    }
    if (seenNames.has(item.fileName)) reasons.push(`Output filename ${item.fileName} is duplicated.`);
    if (isText(item.fileName)) seenNames.add(item.fileName);

    if (reasons.length === reasonsBefore) {
      plannedItems.push(Object.freeze({
        order: index,
        clipId: request.clipId,
        requestId: request.requestId,
        request,
        fileName: item.fileName,
        expectedDurationMs: request.clip.durationMs,
        state: "pending"
      }));
    }
  }

  if (reasons.length) return fail(reasons);

  return Object.freeze({
    contractVersion: CLIP_RENDER_JOB_VERSION,
    renderContractVersion: CLIP_RENDER_CONTRACT_VERSION,
    valid: true,
    status: "planned",
    jobId,
    sourceFingerprint,
    sourceReference,
    outputDirectoryReference,
    itemCount: plannedItems.length,
    concurrency,
    failurePolicy,
    scheduling: Object.freeze({
      order: "input_order",
      concurrency: 1,
      persistPerClipCompletion: true,
      resumeOnlyUnfinishedItems: true,
      retryMustUseSameRequestIdentity: true
    }),
    publication: Object.freeze({
      directoryIsPlatformManaged: true,
      publishEachClipOnlyAfterVerification: true,
      neverOverwriteExistingFile: true,
      keepSuccessfulClipsIfAnotherFails: true
    }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      startsRendering: false
    }),
    items: Object.freeze(plannedItems)
  });
}

export function validateClipRenderJobPlan(plan) {
  if (!isRecord(plan)) return fail(["Render job plan must be an object."]);
  const reasons = [];
  if (plan.contractVersion !== CLIP_RENDER_JOB_VERSION ||
      plan.renderContractVersion !== CLIP_RENDER_CONTRACT_VERSION) {
    reasons.push("Render job or per-clip contract version is unsupported.");
  }
  if (plan.valid !== true || plan.status !== "planned") reasons.push("Render job is not in planned state.");
  if (![plan.jobId, plan.sourceFingerprint, plan.sourceReference, plan.outputDirectoryReference].every(isText)) {
    reasons.push("Render job identity or output directory reference is missing.");
  }
  if (!Array.isArray(plan.items) || plan.items.length === 0 ||
      plan.items.length > MAX_CLIPS_PER_RENDER_JOB || plan.itemCount !== plan.items.length) {
    reasons.push("Render job item count is inconsistent or outside supported limits.");
  } else {
    const ids = new Set();
    const names = new Set();
    for (let index = 0; index < plan.items.length; index += 1) {
      const item = plan.items[index];
      if (!isRecord(item) || item.order !== index || item.state !== "pending" ||
          !isText(item.clipId) || !isText(item.requestId) || !safeFileName(item.fileName) ||
          ids.has(item.clipId) || names.has(item.fileName)) {
        reasons.push("Render job items must have stable order and unique clip IDs and filenames.");
        break;
      }
      ids.add(item.clipId);
      names.add(item.fileName);
      if (item.request?.jobId !== plan.jobId || item.request?.requestId !== item.requestId ||
          item.request?.clipId !== item.clipId || item.request?.clip?.durationMs !== item.expectedDurationMs ||
          item.request?.sourceFingerprint !== plan.sourceFingerprint ||
          item.request?.sourceReference !== plan.sourceReference ||
          item.fileName.toLowerCase().endsWith(item.request?.output?.container === "mp4" ? ".mp4" : ".webm") === false) {
        reasons.push("A render item does not match the parent job source identity.");
        break;
      }
    }
  }
  if (plan.concurrency !== 1 || plan.scheduling?.concurrency !== 1) {
    reasons.push("Initial render jobs must be scheduled serially.");
  }
  if (plan.execution?.localOnly !== true || plan.execution?.networkRequired !== false ||
      plan.execution?.startsRendering !== false) {
    reasons.push("A render job plan must remain local and must not start encoding.");
  }
  if (plan.publication?.neverOverwriteExistingFile !== true ||
      plan.publication?.publishEachClipOnlyAfterVerification !== true) {
    reasons.push("Output publication must be collision-safe and verification-gated.");
  }
  return Object.freeze({
    valid: reasons.length === 0,
    reasons: Object.freeze([...new Set(reasons)])
  });
}
