// ViralCut thumbnail, preview, and proxy planning, Phase 8 Step 73.
// Defines bounded local media derivatives for review and editing; no media is decoded or encoded here.

export const MEDIA_DERIVATIVE_PLAN_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const positiveInt = value => Number.isInteger(value) && value > 0;
const unique = values => [...new Set(values)];

function invalid(reasons) {
  return Object.freeze({
    contractVersion: MEDIA_DERIVATIVE_PLAN_VERSION,
    valid: false,
    status: "invalid",
    reasons: Object.freeze(unique(reasons)),
    tasks: Object.freeze([])
  });
}

function evenlySpaced(durationMs, count, insetMs) {
  if (count === 1) return [Math.min(durationMs, Math.max(0, durationMs / 2))];
  const start = Math.min(insetMs, durationMs / 2);
  const end = Math.max(start, durationMs - insetMs);
  return Array.from({ length: count }, (_, index) =>
    Math.round(start + (end - start) * index / (count - 1))
  );
}

export function createMediaDerivativePlan({
  jobId, requestId, sourceReference, sourceFingerprint, sourceDurationMs,
  clipIntervals, outputDirectoryReference, options = {}
} = {}) {
  const reasons = [];
  if (![jobId, requestId, sourceReference, sourceFingerprint, outputDirectoryReference].every(isText)) {
    throw new TypeError("Job, request, source, fingerprint, and managed output directory references are required.");
  }
  if (!finite(sourceDurationMs) || sourceDurationMs <= 0) throw new RangeError("A positive source duration is required.");
  if (!Array.isArray(clipIntervals) || clipIntervals.length < 1 || clipIntervals.length > 100) {
    throw new RangeError("Provide between 1 and 100 approved clip intervals.");
  }
  if (!isRecord(options)) throw new TypeError("Derivative options must be an object.");

  const thumbnailCount = positiveInt(options.thumbnailCount) ? Math.min(options.thumbnailCount, 12) : 5;
  const thumbnailWidth = positiveInt(options.thumbnailWidth) ? Math.min(options.thumbnailWidth, 1280) : 640;
  const thumbnailHeight = positiveInt(options.thumbnailHeight) ? Math.min(options.thumbnailHeight, 1280) : 640;
  const previewMaxWidth = positiveInt(options.previewMaxWidth) ? Math.min(options.previewMaxWidth, 1920) : 960;
  const previewMaxHeight = positiveInt(options.previewMaxHeight) ? Math.min(options.previewMaxHeight, 1920) : 1080;
  const proxyMaxWidth = positiveInt(options.proxyMaxWidth) ? Math.min(options.proxyMaxWidth, 1920) : 720;
  const proxyMaxHeight = positiveInt(options.proxyMaxHeight) ? Math.min(options.proxyMaxHeight, 1920) : 1280;
  const proxyFrameRate = finite(options.proxyFrameRate) ? Math.min(30, Math.max(1, options.proxyFrameRate)) : 24;
  const proxyVideoBitrateKbps = finite(options.proxyVideoBitrateKbps)
    ? Math.min(5000, Math.max(250, options.proxyVideoBitrateKbps)) : 1200;
  const includeProxy = options.includeProxy === true;
  const includePreview = options.includePreview !== false;
  const seenClipIds = new Set();
  const tasks = [];

  for (let index = 0; index < clipIntervals.length; index += 1) {
    const clip = clipIntervals[index];
    if (!isRecord(clip) || !isText(clip.clipId) || seenClipIds.has(clip.clipId) ||
        !finite(clip.sourceStartMs) || !finite(clip.sourceEndMs) ||
        clip.sourceStartMs < 0 || clip.sourceEndMs <= clip.sourceStartMs ||
        clip.sourceEndMs > sourceDurationMs) {
      reasons.push("Clip interval " + (index + 1) + " must have a unique ID and valid source boundaries.");
      continue;
    }
    seenClipIds.add(clip.clipId);
    const durationMs = clip.sourceEndMs - clip.sourceStartMs;
    const localTimes = evenlySpaced(durationMs, thumbnailCount, Math.min(500, durationMs / 10));
    const thumbnails = localTimes.map((timeMs, frameIndex) => Object.freeze({
      id: clip.clipId + ":thumb:" + frameIndex,
      sourceTimeMs: clip.sourceStartMs + timeMs,
      clipTimeMs: timeMs,
      role: frameIndex === 0 ? "poster_candidate" : "timeline_thumbnail",
      maxWidth: thumbnailWidth,
      maxHeight: thumbnailHeight,
      format: "webp",
      quality: 0.82
    }));
    const derivatives = [
      Object.freeze({
        id: clip.clipId + ":thumbnail-set",
        kind: "thumbnail_set",
        frames: Object.freeze(thumbnails),
        contactSheet: false
      })
    ];
    if (includePreview) derivatives.push(Object.freeze({
      id: clip.clipId + ":preview",
      kind: "review_preview",
      sourceStartMs: clip.sourceStartMs,
      sourceEndMs: clip.sourceEndMs,
      maxWidth: previewMaxWidth,
      maxHeight: previewMaxHeight,
      preserveAspectRatio: true,
      frameRateMode: "source_capped",
      maxFrameRate: 24,
      audio: "optional_source_audio",
      intendedUse: "review_and_editing_not_final_export"
    }));
    if (includeProxy) derivatives.push(Object.freeze({
      id: clip.clipId + ":proxy",
      kind: "editing_proxy",
      sourceStartMs: clip.sourceStartMs,
      sourceEndMs: clip.sourceEndMs,
      maxWidth: proxyMaxWidth,
      maxHeight: proxyMaxHeight,
      preserveAspectRatio: true,
      maxFrameRate: proxyFrameRate,
      videoBitrateKbps: proxyVideoBitrateKbps,
      audio: "optional_source_audio",
      intendedUse: "editing_only",
      neverUseAsFinalExport: true
    }));
    tasks.push(Object.freeze({
      order: index,
      clipId: clip.clipId,
      sourceStartMs: clip.sourceStartMs,
      sourceEndMs: clip.sourceEndMs,
      durationMs,
      derivatives: Object.freeze(derivatives)
    }));
  }
  if (reasons.length) return invalid(reasons);

  return Object.freeze({
    contractVersion: MEDIA_DERIVATIVE_PLAN_VERSION,
    valid: true,
    status: "planned",
    jobId,
    requestId,
    sourceReference,
    sourceFingerprint,
    sourceDurationMs,
    outputDirectoryReference,
    tasks: Object.freeze(tasks),
    scheduling: Object.freeze({
      order: "clip_input_order_then_thumbnail_preview_proxy",
      concurrency: 1,
      thumbnailsAreIndependentTasks: true,
      proxyGenerationIsOptIn: true,
      cancelBetweenDerivativeTasks: true
    }),
    storage: Object.freeze({
      outputIsSeparateFromSource: true,
      reserveSpaceBeforeExecution: true,
      publishOnlyAfterVerification: true,
      neverOverwriteExistingArtifacts: true,
      allowProxyDeletionAfterFinalExport: true
    }),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      decodesFrames: false,
      encodesMedia: false,
      writesArtifacts: false,
      sourceMustRemainUnmodified: true
    })
  });
}

export function validateMediaDerivativePlan(plan) {
  const reasons = [];
  if (!isRecord(plan) || plan.contractVersion !== MEDIA_DERIVATIVE_PLAN_VERSION ||
      plan.status !== "planned" || !Array.isArray(plan.tasks) || plan.tasks.length < 1) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["A valid derivative plan with tasks is required."]) });
  }
  if (![plan.jobId, plan.requestId, plan.sourceReference, plan.sourceFingerprint, plan.outputDirectoryReference].every(isText) ||
      !finite(plan.sourceDurationMs) || plan.sourceDurationMs <= 0) {
    reasons.push("Derivative plan source identity or duration is invalid.");
  }
  const clipIds = new Set();
  const taskIds = new Set();
  for (const task of plan.tasks) {
    if (!isRecord(task) || !isText(task.clipId) || clipIds.has(task.clipId) ||
        !finite(task.sourceStartMs) || !finite(task.sourceEndMs) ||
        task.sourceStartMs < 0 || task.sourceEndMs <= task.sourceStartMs ||
        task.sourceEndMs > plan.sourceDurationMs ||
        task.durationMs !== task.sourceEndMs - task.sourceStartMs ||
        !Array.isArray(task.derivatives) || !task.derivatives.length) {
      reasons.push("Derivative task has invalid clip identity, timing, or outputs.");
      break;
    }
    clipIds.add(task.clipId);
    for (const derivative of task.derivatives) {
      if (!isRecord(derivative) || !isText(derivative.id) || taskIds.has(derivative.id)) {
        reasons.push("Derivative artifact task IDs must be unique.");
        break;
      }
      taskIds.add(derivative.id);
      if (derivative.kind === "thumbnail_set") {
        if (!Array.isArray(derivative.frames) || derivative.frames.length < 1 ||
            derivative.frames.some(frame => !finite(frame.sourceTimeMs) ||
              frame.sourceTimeMs < task.sourceStartMs || frame.sourceTimeMs > task.sourceEndMs ||
              !positiveInt(frame.maxWidth) || !positiveInt(frame.maxHeight))) {
          reasons.push("Thumbnail frames must be bounded to their source clip interval.");
          break;
        }
      } else if (derivative.kind === "review_preview" || derivative.kind === "editing_proxy") {
        if (derivative.sourceStartMs !== task.sourceStartMs ||
            derivative.sourceEndMs !== task.sourceEndMs ||
            derivative.preserveAspectRatio !== true ||
            (derivative.kind === "editing_proxy" && derivative.neverUseAsFinalExport !== true)) {
          reasons.push("Preview or proxy must preserve clip bounds and declared derivative-only constraints.");
          break;
        }
      } else {
        reasons.push("Unsupported derivative task kind.");
        break;
      }
    }
    if (reasons.length) break;
  }
  if (plan.scheduling?.concurrency !== 1 || plan.storage?.outputIsSeparateFromSource !== true ||
      plan.storage?.publishOnlyAfterVerification !== true || plan.storage?.neverOverwriteExistingArtifacts !== true) {
    reasons.push("Derivative scheduling and safe publication requirements are incomplete.");
  }
  if (plan.execution?.localOnly !== true || plan.execution?.networkRequired !== false ||
      plan.execution?.realtimePlaybackRequired !== false || plan.execution?.decodesFrames !== false ||
      plan.execution?.encodesMedia !== false || plan.execution?.writesArtifacts !== false ||
      plan.execution?.sourceMustRemainUnmodified !== true) {
    reasons.push("Derivative plan must remain local, non-executing, and source-preserving.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}

export function validateMediaDerivativeResult(result, plan) {
  const reasons = [];
  if (!isRecord(result) || !isRecord(plan) || !validateMediaDerivativePlan(plan).valid) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Derivative result or source plan is invalid."]) });
  }
  if (result.contractVersion !== MEDIA_DERIVATIVE_PLAN_VERSION ||
      result.jobId !== plan.jobId || result.requestId !== plan.requestId ||
      result.sourceFingerprint !== plan.sourceFingerprint || result.status !== "completed" ||
      result.sourceModified !== false || result.partialOutputPublished !== false ||
      !Array.isArray(result.artifacts)) {
    reasons.push("Derivative result identity, completion state, or source-safety claims are invalid.");
  }
  const expected = new Set(plan.tasks.flatMap(task => task.derivatives.map(item => item.id)));
  const seen = new Set();
  for (const artifact of result.artifacts || []) {
    if (!isRecord(artifact) || !expected.has(artifact.taskId) || seen.has(artifact.taskId) ||
        !isText(artifact.artifactReference) || !isText(artifact.checksum) ||
        artifact.sourceFingerprint !== plan.sourceFingerprint || artifact.verified !== true) {
      reasons.push("Each published derivative must match one planned task and carry verified artifact identity.");
      break;
    }
    seen.add(artifact.taskId);
  }
  if (seen.size !== expected.size) reasons.push("Completed derivative result is missing one or more planned artifacts.");
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(unique(reasons)) });
}
