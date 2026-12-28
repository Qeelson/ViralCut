// ViralCut browser-to-engine bridge contract.
// This module persists a validated job request. It deliberately does not process media.
const DB_NAME = "viralcut-jobs";
const DB_VERSION = 1;
const STORE = "jobs";
import { readSavedProcessingMode, resolveProcessingMode } from "./processing-modes.js";

const STAGES = ["source_inspection","audio_extraction","transcription","highlight_analysis","candidate_selection","video_analysis","clip_rendering","output_verification","finalizing"];

function openJobsDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "jobId" });
        store.createIndex("createdAt", "createdAt");
        store.createIndex("status", "status");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function makeId() {
  return globalThis.crypto?.randomUUID?.() ||
    "vc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2,10);
}

function validateProject(project) {
  const source = project?.source;
  const settings = project?.settings;
  if (!source || !settings) throw new Error("A selected source video and saved project settings are required.");
  if (!Number.isFinite(source.size) && !Number.isFinite(source.sizeBytes) && !source.file) {
    throw new Error("The local source file reference is missing. Return to import and select the video again.");
  }
  const count = Number(settings.requestedClipCount);
  const min = Number(settings.minimumDurationSeconds);
  const max = Number(settings.maximumDurationSeconds);
  if (!Number.isInteger(count) || count < 1 || count > 30) throw new Error("Clip count must be between 1 and 30.");
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 5 || max > 600 || min > max) {
    throw new Error("Clip duration settings are invalid.");
  }
  if (!["9:16","16:9","1:1","source"].includes(settings.aspectRatio)) throw new Error("The selected aspect ratio is not supported.");
  if (!["draft","balanced","high"].includes(settings.qualityPreset)) throw new Error("The quality preset is not supported.");
  if (!["conservative","balanced","exploratory"].includes(settings.highlightSensitivity)) throw new Error("The highlight sensitivity is not supported.");
}

export async function getLatestJob() {
  const db = await openJobsDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).index("createdAt").openCursor(null, "prev");
    request.onsuccess = () => resolve(request.result?.value || null);
    request.onerror = () => reject(request.error);
  });
}

export async function cancelQueuedJob(jobId) {
  if (typeof jobId !== "string" || !jobId.trim()) throw new Error("A valid job ID is required.");
  const db = await openJobsDb();
  const job = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(jobId);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
  if (!job) throw new Error("This job could not be found in the local queue.");
  if (job.status !== "queued") throw new Error("Only a job still waiting in the local queue can be cancelled from this browser. Active native jobs must be cancelled by their connected worker.");
  const now = new Date().toISOString();
  job.status = "cancelled";
  job.updatedAt = now;
  job.execution = { ...(job.execution || {}), finishedAt: now };
  job.progress = { ...(job.progress || {}), message: "Job cancelled before processing started.", updatedAt: now };
  job.history = [...(Array.isArray(job.history) ? job.history : []), {
    eventId: makeId(), type: "job.cancelled", occurredAt: now,
    message: "Job request cancelled before a local worker started it."
  }];
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(job);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Cancellation transaction aborted."));
  });
  return job;
}

export async function createQueuedJob(project) {
  validateProject(project);
  const now = new Date().toISOString();
  const source = project.source;
  const settings = project.settings;
  const requestedMode = settings.processingMode || readSavedProcessingMode();
  const processingMode = resolveProcessingMode({ requestedMode });
  const job = {
    schemaVersion: 1,
    jobId: makeId(),
    createdAt: now,
    updatedAt: now,
    status: "queued",
    attempt: 1,
    source: {
      sourceId: "browser-project-current",
      displayName: source.name || "Local video",
      mediaType: source.type || source.mediaType || "video/*",
      sizeBytes: source.size ?? source.sizeBytes ?? source.file?.size ?? null,
      durationMs: source.durationMs ?? null,
      width: source.width ?? null,
      height: source.height ?? null,
      modifiedAt: source.lastModified ? new Date(source.lastModified).toISOString() : null,
      localReference: { database: "viralcut-local", store: "project", key: "current", field: "source.file" }
    },
    settings: {
      requestedClipCount: Number(settings.requestedClipCount),
      minimumDurationMs: Number(settings.minimumDurationSeconds) * 1000,
      maximumDurationMs: Number(settings.maximumDurationSeconds) * 1000,
      aspectRatio: settings.aspectRatio,
      captionsEnabled: Boolean(settings.captionsEnabled),
      captionLanguage: settings.captionLanguage || "auto",
      languageMode: settings.captionLanguage || "auto",
      qualityPreset: settings.qualityPreset,
      highlightSensitivity: settings.highlightSensitivity,
      allowFewerClips: settings.allowFewerClips !== false
    },
    execution: {
      platform: "browser",
      processingProfile: processingMode.id,
      processingMode: {
        id: processingMode.id,
        analysisFrameLongSide: processingMode.analysisFrameLongSide,
        analysisFramesPerBatch: processingMode.analysisFramesPerBatch,
        inferenceConcurrency: processingMode.inferenceConcurrency,
        renderConcurrency: processingMode.renderConcurrency,
        preferCompactModels: processingMode.preferCompactModels,
        allowParallelStages: processingMode.allowParallelStages,
        runtimeGuardrailsRequired: processingMode.requiresRuntimeGuardrails
      },
      workerId: null,
      startedAt: null,
      finishedAt: null,
      canPause: false,
      canResume: false,
      workerAvailable: false
    },
    progress: {
      stage: STAGES[0],
      substage: "waiting_for_local_worker",
      stageProgress: null,
      overallProgress: 0,
      message: "Saved locally. Waiting for a compatible local processing worker.",
      updatedAt: now
    },
    checkpoint: { checkpointId: null, lastCompletedStage: null, stage: null, completedUnits: 0, totalUnits: null, createdAt: null, recoveryDataReference: null },
    transcript: { status: "not_started", language: null, segmentCount: 0, artifactReference: null },
    candidates: [],
    clips: [],
    errors: [],
    warnings: [{ code: "WORKER_NOT_CONNECTED", message: "The local processing worker is not connected in this browser build.", stage: "source_inspection", recoverable: true, occurredAt: now }],
    history: [{ eventId: makeId(), type: "job.queued", occurredAt: now, message: "Job request saved to the local queue." }]
  };
  const db = await openJobsDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).add(job);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Queue transaction aborted."));
  });
  return job;
}

/** Return all locally saved processing jobs, newest first. */
export async function listJobHistory({ limit = 100 } = {}) {
  const safeLimit = Number.isInteger(limit) ? Math.min(500, Math.max(1, limit)) : 100;
  const db = await openJobsDb();
  const jobs = await new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error);
  });
  return jobs.sort((a, b) => {
    const time = Date.parse(b.updatedAt || b.createdAt || "") - Date.parse(a.updatedAt || a.createdAt || "");
    return (Number.isFinite(time) ? time : 0) || String(b.jobId).localeCompare(String(a.jobId));
  }).slice(0, safeLimit);
}
