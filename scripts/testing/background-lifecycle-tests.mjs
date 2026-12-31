import assert from "node:assert/strict";
import {
  createBackgroundProcessingRequest,
  createBackgroundJobState,
  transitionBackgroundJob,
  validateBackgroundJobState,
  validateBackgroundProcessingCapabilities
} from "../../assets/js/background-processing-contract.js";

let now = 100000;
const request = createBackgroundProcessingRequest({
  jobId: "recovery-test-001",
  sourceFingerprint: "sha256:fixture-source",
  checkpointIntervalMs: 5000,
  createdAtMs: now
});
assert.equal(request.valid, true, "valid local processing request is accepted");
let state = createBackgroundJobState(request, { createdAtMs: now });
assert.equal(state.status, "queued");

const base = { timestampMs: now + 1, sequence: 0 };
const started = transitionBackgroundJob(state, { ...base, nextState: "starting" });
assert.equal(started.valid, true);
state = transitionBackgroundJob(started, {
  timestampMs: now + 2, sequence: 1, nextState: "running",
  sourceRevalidated: true, resourcesRechecked: true
});
assert.equal(state.valid, true, "job starts after source and resource checks");

const badResume = transitionBackgroundJob({
  ...state, status: "paused", eventSequence: 2, updatedAtMs: now + 3,
  checkpointReference: "local://checkpoint/001"
}, { timestampMs: now + 4, sequence: 3, nextState: "running", resourcesRechecked: true });
assert.equal(badResume.valid, false, "resume without source revalidation is rejected");

const pausedState = {
  ...state, status: "pause_requested", eventSequence: 2, updatedAtMs: now + 3,
  checkpointReference: null
};
const unsafePause = transitionBackgroundJob(pausedState, {
  timestampMs: now + 4, sequence: 3, nextState: "paused"
});
assert.equal(unsafePause.valid, false, "pause acknowledgement without durable checkpoint is rejected");
const paused = transitionBackgroundJob(pausedState, {
  timestampMs: now + 4, sequence: 3, nextState: "paused",
  safeCheckpointSaved: true, checkpointReference: "local://checkpoint/001"
});
assert.equal(paused.valid, true);
assert.equal(validateBackgroundJobState(paused, request).valid, true);

const interrupted = transitionBackgroundJob({
  ...paused, eventSequence: 3, updatedAtMs: now + 5
}, {
  timestampMs: now + 6, sequence: 4, nextState: "recovery_required",
  interruptionReason: "process_terminated", checkpointReference: "local://checkpoint/001"
});
assert.equal(interrupted.valid, true);
assert.equal(validateBackgroundJobState(interrupted, request).valid, true);
const recovered = transitionBackgroundJob(interrupted, {
  timestampMs: now + 7, sequence: 5, nextState: "paused"
});
assert.equal(recovered.valid, true, "recovery returns to paused before an explicit restart");

const completeWithoutVerification = transitionBackgroundJob({
  ...state, eventSequence: 2, updatedAtMs: now + 3
}, { timestampMs: now + 4, sequence: 3, nextState: "completed" });
assert.equal(completeWithoutVerification.valid, false, "unverified output cannot complete a job");
const completeWithVerification = transitionBackgroundJob({
  ...state, eventSequence: 2, updatedAtMs: now + 3
}, { timestampMs: now + 4, sequence: 3, nextState: "completed", outputsVerified: true });
assert.equal(completeWithVerification.valid, true, "verified output can complete a job");

const browserRequest = createBackgroundProcessingRequest({
  jobId: "browser-screenoff-001",
  sourceFingerprint: "sha256:fixture-source",
  requiresScreenOff: true,
  createdAtMs: now
});
const browserCapabilities = validateBackgroundProcessingCapabilities({
  platform: "browser", localProcessing: true, networkRequired: false,
  cloudProcessing: false, durableCheckpointStore: true, workerAvailable: true,
  executionSurvivesAppMinimize: false, screenOffExecution: false
}, browserRequest);
assert.equal(browserCapabilities.supported, false, "browser cannot claim guaranteed screen-off execution");

console.log("PASS: request validation, guarded start/resume, checkpoint pause, interruption recovery, verified completion, and browser screen-off limits");
