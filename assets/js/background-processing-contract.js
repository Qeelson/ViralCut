// ViralCut cross-platform background-processing contract, Phase 9 Step 79.
// Describes host capabilities and lifecycle policy. It does not start platform workers.
import { createBackgroundResourcePolicy, validateBackgroundResourcePolicy } from "./background-resource-policy.js";

export const BACKGROUND_PROCESSING_VERSION = 1;
export const BACKGROUND_JOB_STATES = Object.freeze([
  "queued", "starting", "running", "pause_requested", "paused",
  "recovery_required", "completed", "failed", "cancelled"
]);
export const BACKGROUND_PLATFORMS = Object.freeze(["android", "windows", "macos", "linux", "browser"]);
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const oneOf = (value, values) => values.includes(value);

function frozen(value) {
  return Object.freeze(value);
}

function invalid(reasons) {
  return frozen({
    contractVersion: BACKGROUND_PROCESSING_VERSION,
    valid: false,
    status: "invalid",
    reasons: frozen([...new Set(reasons)])
  });
}

export function createBackgroundProcessingRequest({
  jobId,
  sourceFingerprint,
  workloadType = "video_render",
  requiresScreenOff = false,
  userInitiated = true,
  allowMeteredNetwork = false,
  checkpointIntervalMs = 15000,
  resourceHints = {},
  createdAtMs = Date.now()
} = {}) {
  const reasons = [];
  if (!isText(jobId) || !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/.test(jobId)) reasons.push("A valid job ID is required.");
  if (!isText(sourceFingerprint)) reasons.push("A source fingerprint is required.");
  if (!oneOf(workloadType, ["video_render", "transcription", "media_analysis", "media_derivative"])) reasons.push("Unsupported local processing workload type.");
  if (typeof requiresScreenOff !== "boolean" || typeof userInitiated !== "boolean" || typeof allowMeteredNetwork !== "boolean") reasons.push("Background flags must be explicit booleans.");
  if (!Number.isInteger(checkpointIntervalMs) || checkpointIntervalMs < 1000 || checkpointIntervalMs > 120000) reasons.push("Checkpoint interval must be between 1 and 120 seconds.");
  if (!finite(createdAtMs) || createdAtMs < 0) reasons.push("createdAtMs must be a non-negative timestamp.");
  if (!isRecord(resourceHints)) reasons.push("Background resource hints must be an object.");
  if (reasons.length) return invalid(reasons);
  const backgroundResourcePolicy = createBackgroundResourcePolicy({ ...resourceHints, workloadType });
  return frozen({
    contractVersion: BACKGROUND_PROCESSING_VERSION,
    valid: true,
    status: "planned",
    jobId,
    sourceFingerprint,
    workloadType,
    requirements: frozen({
      localOnly: true,
      requiresScreenOff,
      userInitiated,
      networkRequired: false,
      allowMeteredNetwork,
      checkpointIntervalMs
    }),
    backgroundResourcePolicy,
    lifecycle: frozen({
      initialState: "queued",
      resumeRequiresSourceRevalidation: true,
      resumeRequiresResourceRecheck: true,
      interruptedWorkMustRecoverFromCheckpoint: true,
      completedArtifactsMustBePreserved: true
    }),
    createdAtMs
  });
}

export function validateBackgroundProcessingCapabilities(capabilities, request) {
  const reasons = [];
  if (!isRecord(capabilities) || !isRecord(request) || request.contractVersion !== BACKGROUND_PROCESSING_VERSION || request.valid !== true) {
    return frozen({ supported: false, reasons: frozen(["Valid host capabilities and a background-processing request are required."]) });
  }
  if (!oneOf(capabilities.platform, BACKGROUND_PLATFORMS)) reasons.push("Platform must be Android, Windows, macOS, Linux, or browser.");
  if (capabilities.localProcessing !== true) reasons.push("Host has not confirmed local processing.");
  if (capabilities.networkRequired === true || capabilities.cloudProcessing === true) reasons.push("Cloud or network-dependent processing is not permitted.");
  if (request.requirements.requiresScreenOff && capabilities.screenOffExecution !== true) {
    reasons.push("This host cannot confirm screen-off execution for the requested workload.");
  }
  if (capabilities.durableCheckpointStore !== true) reasons.push("A durable local checkpoint store is required for recoverable background work.");
  if (capabilities.foregroundNotificationRequired === true && capabilities.foregroundNotificationAvailable !== true) {
    reasons.push("The required visible foreground-processing notification is unavailable.");
  }
  if (capabilities.workerAvailable !== true) reasons.push("A platform processing worker is not available.");
  if (capabilities.executionSurvivesAppMinimize !== true && capabilities.platform !== "browser") {
    reasons.push("The host has not confirmed processing while the app is minimized.");
  }
  if (capabilities.platform === "browser" && request.requirements.requiresScreenOff) {
    reasons.push("A browser tab cannot guarantee screen-off processing or survival after tab suspension.");
  }
  return frozen({ supported: reasons.length === 0, reasons: frozen([...new Set(reasons)]) });
}

const transitions = Object.freeze({
  queued: ["starting", "cancelled"],
  starting: ["running", "paused", "failed", "cancelled", "recovery_required"],
  running: ["pause_requested", "paused", "completed", "failed", "cancelled", "recovery_required"],
  pause_requested: ["paused", "failed", "cancelled", "recovery_required"],
  paused: ["starting", "cancelled", "recovery_required"],
  recovery_required: ["paused", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: []
});

export function transitionBackgroundJob(state, event) {
  if (!isRecord(state) || state.contractVersion !== BACKGROUND_PROCESSING_VERSION ||
      !oneOf(state.status, BACKGROUND_JOB_STATES) || !isRecord(event) ||
      !oneOf(event.nextState, BACKGROUND_JOB_STATES) ||
      !finite(event.timestampMs) || event.timestampMs < state.updatedAtMs ||
      !Number.isInteger(event.sequence) || event.sequence !== state.eventSequence + 1) {
    return invalid(["A valid current state and next sequential lifecycle event are required."]);
  }
  if (!transitions[state.status].includes(event.nextState)) {
    return invalid(["The requested background-job state transition is not permitted."]);
  }
  if (event.nextState === "running" && event.sourceRevalidated !== true) {
    return invalid(["A job cannot resume until its source fingerprint and local artifacts are revalidated."]);
  }
  if (event.nextState === "running" && event.resourcesRechecked !== true) {
    return invalid(["A job cannot resume until live resource and platform capabilities are rechecked."]);
  }
  if (event.nextState === "completed" && event.outputsVerified !== true) {
    return invalid(["A job cannot complete until its output artifacts are verified and committed."]);
  }
  if (event.nextState === "paused" && state.status === "pause_requested" && event.safeCheckpointSaved !== true) {
    return invalid(["A requested pause must save a safe checkpoint before acknowledgement."]);
  }
  if (event.nextState === "recovery_required" && event.interruptionReason == null) {
    return invalid(["An interrupted job must record why recovery is required."]);
  }
  return frozen({
    contractVersion: BACKGROUND_PROCESSING_VERSION,
    valid: true,
    jobId: state.jobId,
    sourceFingerprint: state.sourceFingerprint,
    status: event.nextState,
    eventSequence: event.sequence,
    updatedAtMs: event.timestampMs,
    checkpointReference: event.checkpointReference ?? state.checkpointReference ?? null,
    interruptionReason: event.interruptionReason ?? null,
    lastErrorCode: event.errorCode ?? null
  });
}

export function createBackgroundJobState(request, { createdAtMs = Date.now() } = {}) {
  if (!isRecord(request) || request.contractVersion !== BACKGROUND_PROCESSING_VERSION || request.valid !== true ||
      !finite(createdAtMs) || createdAtMs < request.createdAtMs) {
    throw new TypeError("A valid background-processing request and monotonic creation time are required.");
  }
  return frozen({
    contractVersion: BACKGROUND_PROCESSING_VERSION,
    jobId: request.jobId,
    sourceFingerprint: request.sourceFingerprint,
    status: "queued",
    eventSequence: -1,
    updatedAtMs: createdAtMs,
    checkpointReference: null,
    interruptionReason: null,
    lastErrorCode: null
  });
}

export function validateBackgroundJobState(state, request) {
  const reasons = [];
  if (!isRecord(state) || state.contractVersion !== BACKGROUND_PROCESSING_VERSION ||
      !isRecord(request) || request.contractVersion !== BACKGROUND_PROCESSING_VERSION || request.valid !== true) {
    return frozen({ valid: false, reasons: frozen(["Background job state or request is invalid."]) });
  }
  if (state.jobId !== request.jobId || state.sourceFingerprint !== request.sourceFingerprint) reasons.push("Job identity or source fingerprint does not match.");
  if (!validateBackgroundResourcePolicy(request.backgroundResourcePolicy).valid) reasons.push("Background resource policy is invalid.");
  if (!validateBackgroundResourcePolicy(request.backgroundResourcePolicy).valid) reasons.push("Background resource policy is invalid.");
  if (!oneOf(state.status, BACKGROUND_JOB_STATES)) reasons.push("Unknown background job state.");
  if (!Number.isInteger(state.eventSequence) || !finite(state.updatedAtMs) || state.updatedAtMs < request.createdAtMs) reasons.push("Lifecycle sequence or timestamp is invalid.");
  if (["paused", "recovery_required"].includes(state.status) && !isText(state.checkpointReference)) reasons.push("Paused or interrupted work must reference a durable checkpoint.");
  if (state.status === "recovery_required" && !isText(state.interruptionReason)) reasons.push("Recovery-required work must record an interruption reason.");
  return frozen({ valid: reasons.length === 0, reasons: frozen([...new Set(reasons)]) });
}
