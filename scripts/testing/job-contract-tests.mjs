import assert from "node:assert/strict";
import "../../app/job-contract.js";

const api = globalThis.ViralCutJobs;
assert.ok(api, "shared job contract must be exposed");
const source = {
  id: "media-123",
  name: "sample.mp4",
  size: 1024,
  type: "video/mp4",
  durationSeconds: 120,
  width: 1920,
  height: 1080
};
const job = api.create({
  id: "job-123",
  source,
  goals: {
    clipCount: 5,
    durationRangeSeconds: [30, 60],
    aspectRatio: "9:16",
    captions: "auto"
  }
});
assert.deepEqual(api.validate(job), []);
assert.equal(job.schemaVersion, 1);
assert.equal(job.status, "draft");
assert.equal(job.source.localMediaId, "media-123");
assert.equal(job.source.sizeBytes, 1024);
assert.equal("blob" in job.source, false, "job must not contain source media bytes");
assert.throws(() => api.transition(job, "completed"), /Invalid job transition/);
const queued = api.transition(job, "queued", {
  execution: { state: "waiting", platform: "browser", workerId: null, lastError: null }
});
assert.equal(queued.status, "queued");
assert.deepEqual(api.validate(queued), []);
assert.throws(() => api.create({
  id: "bad-job",
  source,
  goals: { clipCount: 0, durationRangeSeconds: [60, 30], aspectRatio: "4:3", captions: "auto" }
}), /Clip count|duration range|Aspect ratio/);
const analysing = api.transition(queued, "analyzing", {
  execution: { state: "running", platform: "browser", workerId: "test-worker", lastError: null },
  progress: { percent: 10, stage: "Inspecting source" }
});
assert.equal(analysing.status, "analyzing");
assert.equal(analysing.progress.percent, 10);
console.log("PASS: ViralCut processing job v1 creation, validation, transitions, and media separation");
