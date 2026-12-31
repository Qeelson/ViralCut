(() => {
  "use strict";
  const DB_NAME = "viralcut-workspace";
  const DB_VERSION = 3;
  const STORE_MEDIA = "media";
  const STORE_JOBS = "jobs";
  const STORE_MODELS = "models";
  const STORE_CLIPS = "clips";
  const $ = (id) => document.getElementById(id);
  const state = { db: null, selectedMediaId: null, previewUrls: new Map(), toastTimer: null, workerChecks: new Map(), mediaInspections: new Map(), audioSampleExtractions: new Map(), videoSampleExtractions: new Map(), audioExtractionCancels: new Map(), audioSampleValidations: new Map(), audioDecodings: new Map(), wavExports: new Map(), speechDownload: null, speechModelInit: null, speechTranscriptions: new Map(), videoFrameAnalyses: new Map(), clipExports: new Map(), clipExportControllers: new Map(), workflowPreparations: new Map() };

  async function prepareSpeechIsolation() {
    if (!window.isSecureContext || !("serviceWorker" in navigator) || window.crossOriginIsolated) return;
    try {
      await navigator.serviceWorker.register("./coi-serviceworker.js", { scope: "./" });
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise(resolve => {
          const timeout = setTimeout(resolve, 2500);
          navigator.serviceWorker.addEventListener("controllerchange", () => { clearTimeout(timeout); resolve(); }, { once: true });
        });
      }
      if (!window.crossOriginIsolated && !sessionStorage.getItem("viralcut-coi-reload")) {
        sessionStorage.setItem("viralcut-coi-reload", "1");
        location.reload();
        return;
      }
    } catch (error) {
      console.warn("ViralCut could not activate cross-origin isolation:", error);
    }
  }
  async function registerWhisperBackend() {
    try {
      const response = await fetch("./speech/runtime/runtime-manifest.json", { cache: "no-store" });
      if (!response.ok) return;
      const manifest = await response.json();
      if (manifest.engine !== "whisper.cpp" || manifest.upstreamVersion !== "v1.9.6") return;
      window.ViralCutSpeechEngine.registerBackend("whisper.cpp", ({ model, modelData, onProgress }) => new Promise((resolve, reject) => {
        const worker = new Worker(new URL("./speech/whisper-runtime-worker.js", location.href));
        const pending = new Map();
        let ready = false;
        let settled = false;
        let sequence = 0;
        const timeout = setTimeout(() => fail(new Error("Whisper model initialization timed out. The cached model remains unchanged.")), 300000);
        function fail(error) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          worker.terminate();
          for (const task of pending.values()) task.reject(error);
          pending.clear();
          reject(error);
        }
        worker.onmessage = event => {
          const message = event.data || {};
          if (message.type === "progress" || message.type === "log") {
            const task = message.requestId ? pending.get(message.requestId) : null;
            const callback = task?.onProgress || onProgress;
            if (typeof callback === "function") callback({ message: message.message || "Whisper is working locally…" });
          } else if (message.type === "ready" && !settled) {
            settled = true;
            ready = true;
            clearTimeout(timeout);
            resolve({
              ready: true,
              modelId: model.id,
              transcribe({ pcmBlob, pcmMetadata, language = "en", onProgress: progressCallback }) {
                if (!ready) return Promise.reject(new Error("Whisper model is not initialized."));
                const requestId = "speech-" + (++sequence);
                return new Promise((resolveTask, rejectTask) => {
                  pending.set(requestId, { resolve: resolveTask, reject: rejectTask, onProgress: progressCallback });
                  worker.postMessage({
                    type: "transcribe", requestId, pcmBlob,
                    sampleRate: pcmMetadata.sampleRate, channels: pcmMetadata.channels,
                    frames: pcmMetadata.frames, durationSeconds: pcmMetadata.durationSeconds,
                    language, sourceStartMs: 0, threadCount: Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2))
                  });
                });
              },
              dispose() {
                ready = false;
                for (const task of pending.values()) task.reject(new Error("Whisper session was closed."));
                pending.clear();
                try { worker.postMessage({ type: "dispose" }); } finally { worker.terminate(); }
              }
            });
          } else if (message.type === "transcript" && message.requestId) {
            const task = pending.get(message.requestId);
            if (task) { pending.delete(message.requestId); task.resolve(message.result); }
          } else if (message.type === "error") {
            const task = message.requestId ? pending.get(message.requestId) : null;
            if (task) { pending.delete(message.requestId); task.reject(new Error(message.message || "Whisper transcription failed.")); }
            else if (!settled) fail(new Error(message.message || "Whisper initialization failed."));
          }
        };
        worker.onerror = () => {
          const error = new Error("The Whisper WebAssembly worker failed. Confirm the runtime deployment and reload ViralCut.");
          if (!settled) fail(error);
          else { for (const task of pending.values()) task.reject(error); pending.clear(); }
        };
        worker.postMessage({ type: "initialize", modelId: model.id, modelBlob: modelData, expectedSize: model.sizeBytes });
      }));
    } catch (error) {
      console.warn("ViralCut Whisper runtime is not available:", error);
    }
  }
  function makeId() {
    return globalThis.crypto?.randomUUID?.() || "vc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) return reject(new Error("This browser does not support local database storage."));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          const media = db.createObjectStore(STORE_MEDIA, { keyPath: "id" });
          media.createIndex("createdAt", "createdAt");
        }
        if (!db.objectStoreNames.contains(STORE_JOBS)) {
          const jobs = db.createObjectStore(STORE_JOBS, { keyPath: "id" });
          jobs.createIndex("createdAt", "createdAt");
          jobs.createIndex("mediaId", "mediaId");
        }
        if (!db.objectStoreNames.contains(STORE_MODELS)) db.createObjectStore(STORE_MODELS, { keyPath: "id" });
        if (!db.objectStoreNames.contains(STORE_CLIPS)) { const clips=db.createObjectStore(STORE_CLIPS,{keyPath:"id"}); clips.createIndex("jobId","jobId"); clips.createIndex("createdAt","createdAt"); }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open local storage."));
      request.onblocked = () => reject(new Error("Another ViralCut tab is blocking the storage upgrade. Close older tabs and reload."));
    });
  }
  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Local storage operation failed."));
    });
  }
  function store(name, mode = "readonly") {
    return state.db.transaction(name, mode).objectStore(name);
  }
  async function all(name) { return requestResult(store(name).getAll()); }
  async function get(name, id) { return requestResult(store(name).get(id)); }
  async function put(name, value) { return requestResult(store(name, "readwrite").put(value)); }
  async function remove(name, id) { return requestResult(store(name, "readwrite").delete(id)); }
  function bytes(value) {
    if (value < 1024) return value + " B";
    if (value < 1024 ** 2) return (value / 1024).toFixed(1) + " KB";
    if (value < 1024 ** 3) return (value / 1024 ** 2).toFixed(1) + " MB";
    return (value / 1024 ** 3).toFixed(2) + " GB";
  }
  function formatTranscriptTime(milliseconds) {
    if (!Number.isFinite(milliseconds) || milliseconds < 0) return "00:00.000";
    const total = Math.floor(milliseconds);
    const hours = Math.floor(total / 3600000);
    const minutes = Math.floor((total % 3600000) / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    const millis = total % 1000;
    return (hours ? String(hours).padStart(2, "0") + ":" : "") +
      String(minutes).padStart(2, "0") + ":" +
      String(seconds).padStart(2, "0") + "." +
      String(millis).padStart(3, "0");
  }
  function duration(seconds) {
    if (!Number.isFinite(seconds)) return "Duration unavailable";
    const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
    return m + ":" + String(s).padStart(2, "0");
  }
  function safeText(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function toast(message) {
    const el = $("toast"); el.textContent = message; el.classList.add("show");
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
  }
  function previewUrl(id, blob) {
    if (!state.previewUrls.has(id)) state.previewUrls.set(id, URL.createObjectURL(blob));
    return state.previewUrls.get(id);
  }
  function releasePreview(id) {
    const url = state.previewUrls.get(id);
    if (url) URL.revokeObjectURL(url);
    state.previewUrls.delete(id);
  }
  async function importVideo(file) {
    if (!file) return;
    if (!file.type.startsWith("video/")) throw new Error("Choose a video file supported by your browser.");
    const id = makeId();
    const metadata = await readVideoMetadata(file);
    const item = { id, name: file.name, type: file.type || "application/octet-stream", size: file.size,
      durationSeconds: metadata.duration, width: metadata.width, height: metadata.height,
      createdAt: new Date().toISOString(), blob: file };
    try { await put(STORE_MEDIA, item); }
    catch (error) {
      if (error?.name === "QuotaExceededError") throw new Error("This device or browser has run out of storage. Free up space or choose a smaller video.");
      throw new Error("The video could not be saved in this browser: " + (error.message || "storage error"));
    }
    await render();
    toast("Video saved in your local library.");
    openProjectDialog(id);
  }
  function readVideoMetadata(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file), video = document.createElement("video");
      video.preload = "metadata"; video.muted = true;
      const finish = (value) => { URL.revokeObjectURL(url); video.removeAttribute("src"); video.load(); resolve(value); };
      video.onloadedmetadata = () => finish({ duration: Number.isFinite(video.duration) ? video.duration : null, width: video.videoWidth || null, height: video.videoHeight || null });
      video.onerror = () => finish({ duration: null, width: null, height: null });
      video.src = url;
    });
  }
  function openProjectDialog(id) {
    state.selectedMediaId = id;
    get(STORE_MEDIA, id).then(media => {
      if (!media) return toast("That video is no longer in your library.");
      $("dialog-file-name").textContent = media.name + " · " + bytes(media.size);
      $("project-dialog").showModal();
    }).catch(error => toast(error.message));
  }
  async function createProject(event) {
    event.preventDefault();
    const media = await get(STORE_MEDIA, state.selectedMediaId);
    if (!media) return toast("Select a video before creating a project.");
    const count = Number($("clip-count").value);
    if (!Number.isInteger(count) || count < 1 || count > 30) return toast("Choose between 1 and 30 clips.");
    if (!window.ViralCutJobs) return toast("The shared project contract did not load. Reload ViralCut and try again.");
    const job = window.ViralCutJobs.create({
      id: makeId(),
      source: media,
      goals: { clipCount: count, durationRangeSeconds: $("clip-duration").value.split("-").map(Number), aspectRatio: $("clip-format").value, captions: $("clip-captions").value }
    });
    await put(STORE_JOBS, job);
    $("project-dialog").close(); $("project-form").reset();
    await render(); toast("Project settings saved on this device.");
  }
  async function renderLibrary() {
    const items = (await all(STORE_MEDIA)).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    $("video-count").textContent = String(items.length);
    const root = $("library-list");
    if (!items.length) {
      root.innerHTML = '<div class="empty-state"><div class="empty-icon">▧</div><strong>Your library is ready</strong><p>Import a video to start your first ViralCut project.</p></div>';
      return;
    }
    root.innerHTML = items.map(item => {
      const meta = [item.durationSeconds == null ? "Duration unavailable" : duration(item.durationSeconds), bytes(item.size), item.width && item.height ? item.width + " × " + item.height : "Dimensions unavailable"].join(" · ");
      return '<article class="media-row"><video class="media-thumb" src="' + previewUrl(item.id, item.blob) + '" muted playsinline preload="metadata"></video><div class="media-meta"><strong>' + safeText(item.name) + '</strong><small>' + safeText(meta) + '</small></div><div class="row-actions"><button class="small-action" data-action="project" data-id="' + item.id + '">New project</button><button class="small-action danger" data-action="delete-media" data-id="' + item.id + '">Remove</button></div></article>';
    }).join("");
    root.querySelectorAll("video").forEach(v => { v.addEventListener("loadedmetadata", () => { try { v.currentTime = Math.min(1, v.duration / 3); } catch {} }, { once: true }); });
  }
  async function migrateLegacyJobs() {
    const records = await all(STORE_JOBS);
    for (const old of records) {
      if (old.schemaVersion === 1 && old.source?.localMediaId && old.progress && typeof old.progress === "object") continue;
      const mediaId = old.mediaId || old.source?.id;
      const media = mediaId ? await get(STORE_MEDIA, mediaId) : null;
      const legacySource = media || {
        id: mediaId || "missing-" + old.id,
        name: old.source?.name || "Source video unavailable",
        size: Number.isInteger(old.source?.size) ? old.source.size : 0,
        type: old.source?.type || "application/octet-stream",
        durationSeconds: Number.isFinite(old.source?.durationSeconds) ? old.source.durationSeconds : null,
        width: null,
        height: null
      };
      const migrated = window.ViralCutJobs.create({
        id: old.id,
        source: legacySource,
        goals: {
          clipCount: old.goals?.clipCount || 5,
          durationRangeSeconds: old.goals?.durationRangeSeconds || [30, 60],
          aspectRatio: old.goals?.aspectRatio || "9:16",
          captions: old.goals?.captions || "auto"
        }
      });
      migrated.createdAt = old.createdAt || migrated.createdAt;
      migrated.updatedAt = new Date().toISOString();
      if (!media) migrated.execution.lastError = "Original source video is missing from this browser storage. Re-import the video before processing.";
      await put(STORE_JOBS, migrated);
    }
  }
  async function renderClips() {
    const clips=(await all(STORE_CLIPS)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    const root=$("clips-list"); if(!root)return;
    if(!clips.length){root.innerHTML='<div class="empty-state compact"><strong>No exported clips yet</strong><p>Finished WebM exports will be saved here on this device.</p></div>';return;}
    root.innerHTML=clips.map(clip=>'<article class="media-row clip-library-row"><video class="media-thumb" controls playsinline preload="metadata" src="'+previewUrl("clip:"+clip.id,clip.blob)+'"></video><div class="media-meta"><strong>'+safeText(clip.title)+'</strong><small>'+safeText(clip.sourceName)+' · '+safeText(formatTranscriptTime(clip.sourceStartMs))+'–'+safeText(formatTranscriptTime(clip.sourceEndMs))+'</small><small>'+safeText(bytes(clip.bytes))+' · '+safeText(String(clip.codec||"WebM"))+' · '+(clip.audioIncluded?'Opus audio':'silent')+' · '+(clip.captionCount||0)+' captions</small><small>Saved '+safeText(new Date(clip.createdAt).toLocaleString())+'</small></div><div class="row-actions"><button class="small-action" data-action="download-saved-clip" data-id="'+clip.id+'">Download</button><button class="small-action danger" data-action="delete-saved-clip" data-id="'+clip.id+'">Delete</button></div></article>').join('');
  }
  function clipFileName(sourceName, startMs) {
    const base = String(sourceName || "video").replace(/\.[^.]*$/, "").replace(/[\\/:*?"<>|]+/g, "_").trim().slice(0, 60) || "video";
    const seconds = Math.floor((startMs || 0) / 1000);
    return base + "-" + Math.floor(seconds / 60) + "m" + String(seconds % 60).padStart(2, "0") + "s.webm";
  }
  async function downloadSavedClip(id) {
    const clip=await get(STORE_CLIPS,id); if(!(clip?.blob instanceof Blob))throw new Error("This exported clip is no longer available in local storage.");
    const url=URL.createObjectURL(clip.blob),a=document.createElement("a");a.href=url;a.download="viralcut-"+clipFileName(clip.sourceName,clip.sourceStartMs);document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  async function renderJobs() {
    const jobs = (await all(STORE_JOBS)).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
    $("job-count").textContent = String(jobs.length);
    const root = $("job-list");
    if (!jobs.length) {
      root.innerHTML = '<div class="empty-state compact"><strong>No projects yet</strong><p>Your prepared clipping projects will appear here.</p></div>';
      return;
    }
    const mediaByJob = new Map(await Promise.all(jobs.map(async job => [job.id, await get(STORE_MEDIA, job.source.localMediaId)])));
    const sectionKey = summary => summary.closest(".job-row")?.querySelector("[data-id]")?.dataset.id + "|" + summary.textContent.replace(/\d+/g, "#");
    const openSections = new Set(Array.from(root.querySelectorAll("details[open] > summary"), sectionKey));
    root.innerHTML = jobs.map(job => {
      const range = job.goals.durationRangeSeconds.join("–") + " sec";
      const check = state.workerChecks.get(job.id);
      const inspection = state.mediaInspections.get(job.id);
      const extraction = state.audioSampleExtractions.get(job.id);
      const videoExtraction = state.videoSampleExtractions.get(job.id) || mediaByJob.get(job.id)?.videoSamples;
      const workflow=state.workflowPreparations.get(job.id);
      const validation = state.audioSampleValidations.get(job.id) || mediaByJob.get(job.id)?.audioSamples?.validation;
      const decoding = state.audioDecodings.get(job.id) || mediaByJob.get(job.id)?.audioSamples?.decodeResult;
      const audioSamples = mediaByJob.get(job.id)?.audioSamples;
      const wavExport = state.wavExports.get(job.id);
      const wavStatus = wavExport?.running ? wavExport.message : wavExport?.error || (audioSamples?.wavMetadata ? ('WAV ready · ' + bytes(audioSamples.wavMetadata.wavBytes) + ' · IEEE Float32') : audioSamples?.pcmMetadata ? ('Float32 PCM ready · ' + bytes(audioSamples.pcmMetadata.bytes) + ' · ' + audioSamples.pcmMetadata.sampleRate + ' Hz') : '');
      const transcription = state.speechTranscriptions.get(job.id) || job.analysis?.transcription || audioSamples?.transcription;
      const highlights = job.analysis?.highlights;
      const frameAnalysis = job.analysis?.videoFrameAnalysis;
      const frameProgress = state.videoFrameAnalyses.get(job.id);
      const highlightSettings = job.analysis?.highlightSettings || { clipCount: 5, minDurationSeconds: 30, maxDurationSeconds: 60 };
      const status = check ? (check.ok ? "SOURCE READY IN LOCAL WORKER" : "WORKER CHECK FAILED") : "WORKER CHECK NOT RUN";
      const audioIndex = inspection?.tracks?.audioIndex;
      const videoIndex = inspection?.tracks?.videoIndex;
      const videoIndexText = videoIndex?.available ? (" · Video index: " + videoIndex.codec + " · " + videoIndex.sampleCount.toLocaleString() + " samples · " + (videoIndex.durationSeconds == null ? "duration unavailable" : duration(videoIndex.durationSeconds))) : (videoIndex?.reason ? " · Video index unavailable: " + videoIndex.reason : "");
      const config = audioIndex?.audioConfig;
      const configText = config?.available ? (" · " + config.objectTypeName + " · " + config.sampleRate.toLocaleString() + " Hz" + (config.channels ? " · " + config.channels + " ch" : "") + (config.codec ? " · " + config.codec : "")) : (config?.reason ? " · AAC config unavailable: " + config.reason : "");
      const indexText = audioIndex?.available ? (" · " + audioIndex.codec + " · " + audioIndex.sampleCount.toLocaleString() + " compressed samples indexed" + configText) : "";
      const inspectionText = inspection ? (inspection.running ? inspection.message : inspection.error || (inspection.container.toUpperCase() + " · Video track: " + (inspection.tracks.video ? "detected" : "not detected") + videoIndexText + " · Audio track: " + (inspection.tracks.audio === null ? "unknown" : inspection.tracks.audio ? "detected" : "not detected") + indexText)) : "";
      const decodeSupportText = inspection?.audioDecoding ? (inspection.audioDecoding.available ? "Audio decoder: " + inspection.audioDecoding.reason : "Audio unavailable (" + inspection.audioDecoding.code + "): " + inspection.audioDecoding.reason) : "";
      return '<article class="job-row"><div class="job-meta"><strong>' + safeText(job.source.name) + '</strong><small>' + job.goals.clipCount + ' clips · ' + range + ' · ' + safeText(job.goals.aspectRatio) + ' · Created ' + new Date(job.createdAt).toLocaleString() + '</small><span class="job-status' + (check?.ok ? ' saved' : '') + '">' + safeText(job.status.toUpperCase()) + ' · ' + status + '</span>' + (check?.message ? '<small>' + safeText(check.message) + '</small>' : '') + (inspectionText ? '<small>' + safeText(inspectionText) + '</small>' : '') + (decodeSupportText ? '<small>' + safeText(decodeSupportText) + '</small>' : '') + (inspection && !inspection.running && !inspection.error ? '<small>' + safeText(inspection.audioExtraction.reason) + '</small>' : '') + (videoExtraction ? '<small>' + safeText(videoExtraction.running ? videoExtraction.message : videoExtraction.error || ('Video samples saved · ' + videoExtraction.sampleCount.toLocaleString() + ' samples · ' + bytes(videoExtraction.encodedBytes) + ' · ' + videoExtraction.codec + (videoExtraction.timestampMode ? ' · ' + videoExtraction.timestampMode : ''))) + '</small>' : '') + (extraction ? '<small>' + safeText(extraction.running ? extraction.message : extraction.error || extraction.message || (extraction.codec + ' · ' + extraction.sampleCount.toLocaleString() + ' samples read · ' + bytes(extraction.encodedBytes) + ' stored locally')) + '</small>' : '') + (validation ? '<small>' + safeText(validation.running ? validation.message : validation.error || ('Audio data validated · CRC-32 ' + validation.checksum)) + '</small>' : '') + (decoding ? '<small>' + safeText(decoding.running ? decoding.message : decoding.error || ('AAC decoded · ' + decoding.outputFrames.toLocaleString() + ' frames · ' + decoding.sampleRate + ' Hz · ' + decoding.channels + ' channels; Float32 PCM saved locally')) + '</small>' : '') + (wavStatus ? '<small>' + safeText(wavStatus) + '</small>' : '') + '</div><div class="row-actions">' + (transcription ? '<small>' + safeText(transcription.running ? transcription.message : transcription.error || ('Transcription saved · ' + transcription.segmentCount + ' segments · ' + transcription.language + (transcription.chunkCount > 1 ? ' · ' + transcription.chunkCount + ' parts' : ''))) + '</small>' : '') + (transcription?.segments?.length ? '<small>Transcript linked to processing job · ' + safeText(transcription.language || "unknown") + ' · ' + transcription.segmentCount + ' timestamped segments</small><details class="transcript-result"><summary>View timed transcript (' + transcription.segmentCount + ' segments)</summary><ol class="transcript-segments">' + transcription.segments.map(segment => '<li><time>' + safeText(formatTranscriptTime(segment.sourceStartMs ?? segment.startMs)) + ' – ' + safeText(formatTranscriptTime(segment.sourceEndMs ?? segment.endMs)) + '</time><span>' + safeText(segment.text) + '</span></li>').join('') + '</ol></details>' : transcription?.text ? '<details class="transcript-result"><summary>View transcript</summary><pre>' + safeText(transcription.text) + '</pre></details>' : '') + (audioSamples?.pcmBlob instanceof Blob ? '<button class="small-action" data-action="transcribe-audio" data-id="' + job.id + '"' + (transcription?.running ? ' disabled' : '') + '>' + (transcription?.running ? 'Transcribing…' : 'Transcribe locally') + '</button>' : '') + (highlights?.candidates?.some(item => item.narrative && item.narrative.type !== 'unclear') ? '<small>Stories and explanations · ' + highlights.candidates.filter(item => item.narrative && item.narrative.type !== 'unclear').length + ' passages identified</small><details class="transcript-result"><summary>Review stories and explanations</summary><ol class="transcript-segments">' + highlights.candidates.filter(item => item.narrative && item.narrative.type !== 'unclear').map(item => '<li><time>' + safeText(formatTranscriptTime(item.sourceStartMs)) + ' – ' + safeText(formatTranscriptTime(item.sourceEndMs)) + ' · ' + item.narrative.completeness + '/100</time><span><strong>' + safeText(item.narrative.type) + '</strong><br>' + safeText(item.title) + '<br>' + safeText(item.text) + '<br><small>' + safeText(item.narrative.signals.join(' · ')) + '</small></span></li>').join('') + '</ol><small>Transcript structure estimate only. Review the original footage.</small></details>' : '') + (highlights?.emotionalMoments?.length ? '<small>Emotional and engaging moments · ' + highlights.emotionalMomentCount + ' passages identified</small><details class="transcript-result"><summary>Review emotional and engaging moments</summary><ol class="transcript-segments">' + highlights.emotionalMoments.map(item => '<li><time>' + safeText(formatTranscriptTime(item.sourceStartMs)) + ' – ' + safeText(formatTranscriptTime(item.sourceEndMs)) + ' · ' + item.score + '/100 · ' + safeText(item.level) + '</time><span><strong>' + safeText(item.title) + '</strong><br>' + safeText(item.text) + '<br><small>' + safeText(item.signals.join(' · ')) + '</small></span></li>').join('') + '</ol><small>Emotion is inferred from transcript wording and punctuation, not voice tone or facial expression.</small></details>' : '') + (highlights?.hooks?.length ? '<small>Opening hooks · ' + highlights.hookCount + ' candidates identified</small><details class="transcript-result"><summary>Review strong opening hooks</summary><ol class="transcript-segments">' + highlights.hooks.map(item => '<li><time>' + safeText(formatTranscriptTime(item.sourceStartMs)) + ' – ' + safeText(formatTranscriptTime(item.sourceEndMs)) + ' · ' + item.score + '/100</time><span>' + safeText(item.text) + '<br><small>' + safeText(item.reasons.join(' · ')) + (item.scoreBreakdown ? '<br><small>Score breakdown: transcript ' + item.scoreBreakdown.transcriptSignals + ' · hook ' + item.scoreBreakdown.openingHook + ' · narrative ' + item.scoreBreakdown.storyOrExplanation + ' · emotion ' + item.scoreBreakdown.emotionalEngagement + ' · pacing ' + item.scoreBreakdown.pacingAndCompleteness + '</small>' : '') + '</small></span></li>').join('') + '</ol></details>' : '') + (highlights?.qualityFilter ? '<small>Quality filter · ' + highlights.qualityFilter.duplicateRemovedCount + ' repeated suggestions and ' + highlights.qualityFilter.lowValueRemovedCount + ' low-value suggestions removed from ' + highlights.qualityFilter.evaluatedCount + ' candidates</small>' : '') + (highlights?.candidates?.length ? '<small>Transcript analysis · ' + highlights.selectedCount + ' ranked moments</small><details class="transcript-result"><summary>View suggested highlights</summary><ol class="transcript-segments">' + highlights.candidates.map((item,index) => { const exportState=state.clipExports.get(job.id+":"+index); const audioReady=mediaByJob.get(job.id)?.audioSamples?.pcmBlob instanceof Blob && !!mediaByJob.get(job.id)?.audioSamples?.pcmMetadata; const captionsReady=!!transcription?.segments?.length || !!job.analysis?.captionEditor?.track?.cues?.length; const savedVideo=mediaByJob.get(job.id)?.videoSamples; const videoReady=savedVideo?.blob instanceof Blob && !!savedVideo.decodeTimestampsMs?.length && savedVideo.videoConfig?.available===true; return '<li><time>' + safeText(formatTranscriptTime(item.sourceStartMs)) + ' – ' + safeText(formatTranscriptTime(item.sourceEndMs)) + ' · ' + item.score + '/100</time><span><strong>' + safeText(item.title) + '</strong><br>' + safeText(item.text) + '<br><small>' + safeText(item.reasons.join(' · ')) + '</small><br><label><input type="checkbox" data-export-audio checked data-id="' + job.id + '" data-index="' + index + '"' + (exportState?.running||!audioReady?' disabled':'') + '> ' + (audioReady?'Include original audio':'Original audio unavailable · decode audio first') + '</label><label><input type="checkbox" data-export-captions' + (captionsReady?' checked':'') + ' data-id="' + job.id + '" data-index="' + index + '"' + (exportState?.running||!captionsReady?' disabled':'') + '> ' + (captionsReady?'Burn captions into video':'Captions unavailable · transcribe audio first') + '</label><label>Layout <select data-export-layout><option value="auto">Automatic</option><option value="blur">Blurred background</option><option value="follow">Follow speaker</option><option value="split">Split screen</option><option value="crop">Crop</option></select></label><label>Export quality <select data-export-quality data-id="' + job.id + '" data-index="' + index + '"' + (exportState?.running?' disabled':'') + '><option value="economy">Smaller file</option><option value="balanced" selected>Balanced</option><option value="high">Higher quality</option></select></label><button class="small-action" data-action="export-highlight" data-id="' + job.id + '" data-index="' + index + '"' + (exportState?.running||!videoReady?' disabled':'') + '>' + (exportState?.running?'Exporting…':videoReady?'Export this clip (WebM)':'Extract supported video samples first') + '</button>' + (exportState?.running?'<button class="small-action" data-action="cancel-highlight-export" data-id="' + job.id + '" data-index="' + index + '">Cancel export</button>':'') + (exportState?.message||exportState?.error?'<small>'+safeText(exportState.message||exportState.error)+'</small>':'') + '</span></li>'; }).join('') + '</ol></details>' : '') + (job.analysis?.captionEditor?.track ? '<section class="caption-editor"><strong>Caption editor</strong><label>Style <select data-caption-style data-id="' + job.id + '">' + window.ViralCutCaptions.presets.map(p => '<option value="' + p + '"' + (job.analysis.captionEditor.track.style?.preset===p?' selected':'') + '>' + p + '</option>').join('') + '</select></label><div class="caption-preview" style="' + captionPreviewStyle(job.analysis.captionEditor.track.style) + '">' + safeText(job.analysis.captionEditor.track.cues[0]?.text || "Preview") + '</div>' + job.analysis.captionEditor.track.cues.map((cue,index) => '<div class="caption-cue"><textarea rows="2" maxlength="240" data-caption-cue="' + index + '" data-id="' + job.id + '">' + safeText(cue.text) + '</textarea><label>Start ms <input type="number" min="0" value="' + cue.startMs + '" data-caption-start="' + index + '" data-id="' + job.id + '"></label><label>End ms <input type="number" min="1" value="' + cue.endMs + '" data-caption-end="' + index + '" data-id="' + job.id + '"></label><button class="small-action" data-action="save-caption-cue" data-id="' + job.id + '" data-index="' + index + '">Save cue</button></div>').join('') + '<button class="small-action" data-action="download-captions-vtt" data-id="' + job.id + '">Download WebVTT</button><button class="small-action" data-action="download-captions-srt" data-id="' + job.id + '">Download SRT</button><small>Saved locally. This is a style sample; matching captions are burned into exported clips.</small></section>' : '') + (transcription?.segments?.length && highlights?.candidates?.length ? '<button class="small-action" data-action="build-caption-editor" data-id="' + job.id + '">Edit captions for top highlight</button>' : '') + (frameAnalysis ? '<small>Local video frame analysis · ' + frameAnalysis.frameCount + ' sampled frames · ' + frameAnalysis.strongestSceneChanges.length + ' scene changes ranked · ' + frameAnalysis.frames.reduce((total, frame) => total + frame.faces.length, 0) + ' face detections · ' + frameAnalysis.faceDetectionStatus + ' face detection capability · ' + (frameAnalysis.subjectTracks?.faceTracks.length || 0) + ' face tracks · ' + (frameAnalysis.subjectTracks?.visualRegionTracks.length || 0) + ' visual-region tracks</small><details class="transcript-result"><summary>Review faces, visual regions and tracked movement</summary><ol class="transcript-segments">' + frameAnalysis.frames.map(frame => '<li><time>' + safeText(formatTranscriptTime(frame.timestampMs)) + '</time><span>' + frame.faces.length + ' face(s) detected · ' + frame.salientRegions.length + ' visually prominent regions' + (frame.faces.length ? '<br><small>' + frame.faces.map(face => 'Face box ' + Math.round(face.x * 100) + '%, ' + Math.round(face.y * 100) + '% · ' + Math.round(face.width * 100) + ' × ' + Math.round(face.height * 100) + '%').join('; ') + '</small>' : '') + '</span></li>').join('') + '</ol><details class="transcript-result"><summary>Review temporal tracks</summary><ol class="transcript-segments">' + (frameAnalysis.subjectTracks?.faceTracks || []).map(track => '<li><time>' + safeText(formatTranscriptTime(track.firstTimestampMs)) + ' – ' + safeText(formatTranscriptTime(track.lastTimestampMs)) + '</time><span><strong>' + safeText(track.id) + '</strong> · ' + track.observationCount + ' observations · ' + Math.round(track.persistence * 100) + '% frame coverage' + (track.averageSignal == null ? '' : ' · average confidence ' + track.averageSignal) + '<br><small>' + track.observations.map(item => safeText(formatTranscriptTime(item.timestampMs)) + ' at ' + Math.round(item.box.x * 100) + '%, ' + Math.round(item.box.y * 100) + '%').join(' · ') + '</small></span></li>').join('') + (frameAnalysis.subjectTracks?.faceTracks.length ? '' : '<li>No face tracks available. Face detection may be unsupported or return no faces.</li>') + (frameAnalysis.subjectTracks?.visualRegionTracks || []).map(track => '<li><time>' + safeText(formatTranscriptTime(track.firstTimestampMs)) + ' – ' + safeText(formatTranscriptTime(track.lastTimestampMs)) + '</time><span><strong>' + safeText(track.id) + '</strong> · ' + track.observationCount + ' observations · ' + Math.round(track.persistence * 100) + '% frame coverage<br><small>' + track.observations.map(item => safeText(formatTranscriptTime(item.timestampMs)) + ' at ' + Math.round(item.box.x * 100) + '%, ' + Math.round(item.box.y * 100) + '%').join(' · ') + '</small></span></li>').join('') + '</ol><small>Tracks associate nearby boxes across consecutive sampled frames. They do not prove persistent real-world identity. Visual-region tracks are heuristic image regions, not identified people or objects.</small></details><small>Face detection uses the browser FaceDetector API when available. Salient regions are visual contrast and colour estimates, not semantic object recognition. Unsupported face detection is reported rather than guessed.</small></details>' : '') + (frameAnalysis?.reframePlan ? '<details class="transcript-result"><summary>Review automatic ' + safeText(frameAnalysis.reframePlan.targetAspectRatio) + ' crop guide</summary><ol class="transcript-segments">' + frameAnalysis.reframePlan.frames.map(frame => '<li><time>' + safeText(formatTranscriptTime(frame.timestampMs)) + '</time><span>Crop position ' + Math.round(frame.x * 100) + '%, ' + Math.round(frame.y * 100) + '% · size ' + Math.round(frame.width * 100) + '% × ' + Math.round(frame.height * 100) + '% · focus ' + safeText(frame.focusSource) + '</span></li>').join('') + '</ol><small>Crop positions are smoothed across sampled frames. Face boxes take priority, then visual saliency, then frame center. This is a crop guide only. It does not render or export a reframed video yet.</small></details>' : '') + (frameProgress ? '<small>' + safeText(frameProgress.message || frameProgress.error || "Analyzing frames…") + '</small>' : '') + '<button class="small-action" data-action="analyze-video-frames" data-id="' + job.id + '"' + (frameProgress?.running ? ' disabled' : '') + '>' + (frameProgress?.running ? 'Analyzing frames…' : frameAnalysis ? 'Analyze frames again' : 'Analyze video frames locally') + '</button>' + (transcription?.segments?.length ? '<div class="highlight-settings"><label>Clips <input type="number" min="1" max="30" step="1" data-highlight-setting="clipCount" value="' + highlightSettings.clipCount + '"></label><label>Min seconds <input type="number" min="5" max="600" step="1" data-highlight-setting="minDurationSeconds" value="' + highlightSettings.minDurationSeconds + '"></label><label>Max seconds <input type="number" min="5" max="600" step="1" data-highlight-setting="maxDurationSeconds" value="' + highlightSettings.maxDurationSeconds + '"></label><button class="small-action" data-action="save-highlight-settings" data-id="' + job.id + '">Save clip settings</button><button class="small-action" data-action="analyze-highlights" data-id="' + job.id + '">Analyze transcript for highlights</button></div>' : '') + (audioSamples?.pcmBlob instanceof Blob ? '<button class="small-action" data-action="create-wav" data-id="' + job.id + '"' + (wavExport?.running ? ' disabled' : '') + '>' + (wavExport?.running ? 'Creating WAV…' : audioSamples?.wavBlob ? 'Rebuild WAV' : 'Create WAV') + '</button>' : '') + (audioSamples?.wavBlob instanceof Blob ? '<button class="small-action" data-action="download-wav" data-id="' + job.id + '">Download WAV</button>' : '') + '<button class="small-action" data-action="decode-audio" data-id="' + job.id + '"' + (decoding?.running ? ' disabled' : '') + '>' + (decoding?.running ? 'Decoding…' : decoding?.decoded ? 'Decode again' : 'Decode AAC to PCM') + '</button><button class="small-action" data-action="validate-audio" data-id="' + job.id + '"' + (validation?.running ? ' disabled' : '') + '>' + (validation?.running ? 'Validating…' : validation?.valid ? 'Validate again' : 'Validate extracted audio') + '</button><button class="small-action" data-action="' + (extraction?.running ? 'cancel-audio-extract' : 'extract-audio') + '" data-id="' + job.id + '"' + (extraction?.running && !state.audioExtractionCancels.has(job.id) ? ' disabled' : '') + '>' + (extraction?.running ? (state.audioExtractionCancels.has(job.id) ? 'Cancel extraction' : 'Cancelling…') : 'Extract audio samples') + '</button><button class="small-action" data-action="prepare-clip-workflow" data-id="' + job.id + '"' + (workflow?.running?' disabled':'') + '>' + (workflow?.running?safeText(workflow.message):workflow?.complete?'Prepare again · clips ready':'Prepare clips automatically') + '</button>' + (workflow?.error?'<small>'+safeText(workflow.error)+'</small>':workflow?.complete?'<small>'+safeText(workflow.message)+'</small>':'') + '<button class="small-action" data-action="extract-video-samples" data-id="' + job.id + '"' + (videoExtraction?.running ? ' disabled' : '') + '>' + (videoExtraction?.running ? 'Extracting video…' : videoExtraction?.sampleCount ? 'Extract video again' : 'Extract video samples') + '</button><button class="small-action" data-action="inspect-media" data-id="' + job.id + '"' + (inspection?.running ? ' disabled' : '') + '>' + (inspection?.running ? 'Inspecting…' : 'Inspect media') + '</button><button class="small-action" data-action="worker-check" data-id="' + job.id + '"' + (check?.running ? ' disabled' : '') + '>' + (check?.running ? 'Checking…' : 'Check local worker') + '</button><button class="small-action danger" data-action="delete-job" data-id="' + job.id + '">Delete project</button></div></article>';
    }).join("");
    // Show step buttons in pipeline order and hide the ones already finished.
    root.querySelectorAll(".job-row").forEach((row, index) => {
      const job = jobs[index], id = job.id, media = mediaByJob.get(id), samples = media?.audioSamples;
      const transcribed = !!(state.speechTranscriptions.get(id) || job.analysis?.transcription || samples?.transcription)?.segments?.length;
      const video = !!(state.videoSampleExtractions.get(id)?.sampleCount || media?.videoSamples?.sampleCount);
      const framed = !!job.analysis?.videoFrameAnalysis;
      const finished = !!state.workflowPreparations.get(id)?.complete || (transcribed && !!job.analysis?.highlights && video && framed);
      const steps = [
        ["prepare-clip-workflow", finished],
        ["worker-check", finished || !!state.workerChecks.get(id)?.ok],
        ["inspect-media", finished || !!samples],
        ["extract-audio", finished || !!samples],
        ["cancel-audio-extract", false],
        ["validate-audio", finished || !!(state.audioSampleValidations.get(id) || samples?.validation)?.valid || samples?.pcmBlob instanceof Blob],
        ["decode-audio", finished || samples?.pcmBlob instanceof Blob],
        ["transcribe-audio", finished || transcribed],
        ["extract-video-samples", finished || video],
        ["analyze-video-frames", finished || framed],
        ["create-wav", !!samples?.wavBlob],
        ["download-wav", false]
      ];
      const actions = row.querySelector(".row-actions"), remove = actions.querySelector(':scope > [data-action="delete-job"]');
      for (const [action, done] of steps) {
        const button = actions.querySelector(':scope > [data-action="' + action + '"]');
        if (!button) continue;
        if (done) button.remove(); else actions.insertBefore(button, remove);
      }
    });
    root.querySelectorAll("details > summary").forEach(summary => { if (openSections.has(sectionKey(summary))) summary.parentElement.open = true; });
  }
  function waitForVideoEvent(video, eventName, timeoutMs = 15000) {
    if ((eventName === "loadedmetadata" && video.readyState >= 1) || (eventName === "loadeddata" && video.readyState >= 2)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Timed out while decoding a local video frame.")), timeoutMs);
      function finish(error) {
        clearTimeout(timer);
        video.removeEventListener(eventName, onReady);
        video.removeEventListener("error", onError);
        if (error) reject(error); else resolve();
      }
      function onReady() { finish(); }
      function onError() { finish(new Error("The browser could not decode this video frame.")); }
      video.addEventListener(eventName, onReady, { once: true });
      video.addEventListener("error", onError, { once: true });
    });
  }
  async function analyzeJobVideoFrames(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) throw new Error("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    if (!(media?.blob instanceof Blob)) throw new Error("Original source video is missing from this device.");
    if (!window.ViralCutVideoFrameAnalysis) throw new Error("The local frame analyzer did not load. Reload ViralCut.");
    const url = URL.createObjectURL(media.blob);
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    state.videoFrameAnalyses.set(id, { running: true, message: "Opening source video locally…" });
    await renderJobs();
    try {
      const metadataReady = waitForVideoEvent(video, "loadedmetadata", 30000);
      video.src = url;
      await metadataReady;
      await waitForVideoEvent(video, "loadeddata", 30000);
      const duration = Number(video.duration);
      if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth || !video.videoHeight) {
        throw new Error("The browser did not provide usable video dimensions and duration.");
      }
      const sampleCount = Math.min(24, Math.max(2, Math.ceil(duration / 10)));
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 90;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Local canvas frame analysis is unavailable in this browser.");
      const frames = [];
      let previousGrid = null;
      for (let index = 0; index < sampleCount; index++) {
        const timestamp = duration * index / (sampleCount - 1);
        const targetTime = Math.min(Math.max(0, timestamp), Math.max(0, duration - 0.05));
        if (Math.abs(video.currentTime - targetTime) > 0.001) {
          const ready = waitForVideoEvent(video, "seeked", 20000);
          video.currentTime = targetTime;
          await ready;
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
        const frame = window.ViralCutVideoFrameAnalysis.analyzePixels(imageData, canvas.width, canvas.height, timestamp * 1000, previousGrid);
        frame.salientRegions = window.ViralCutVideoFrameAnalysis.detectSalientRegions(imageData, canvas.width, canvas.height);
        const faceResult = await window.ViralCutVideoFrameAnalysis.detectFaces(canvas);
        frame.faces = faceResult.faces;
        frame.faceDetectionStatus = faceResult.status;
        frames.push(frame);
        previousGrid = frame.lumaGrid;
        state.videoFrameAnalyses.set(id, { running: true, message: "Analyzed frame " + (index + 1) + " of " + sampleCount + " locally…" });
        await renderJobs();
      }
      const summary = window.ViralCutVideoFrameAnalysis.summarize(frames);
      summary.durationMs = Math.round(duration * 1000);
      summary.sourceWidth = video.videoWidth;
      summary.sourceHeight = video.videoHeight;
      summary.reframePlan = window.ViralCutVideoFrameAnalysis.createReframePlan(summary, job.goals.aspectRatio);
      summary.sampleWidth = canvas.width;
      summary.sampleHeight = canvas.height;
      summary.faceDetectionStatus = frames.some(frame => frame.faceDetectionStatus === "available") ? "available" : frames.some(frame => frame.faceDetectionStatus === "error") ? "error" : "unsupported";
      summary.generatedAt = new Date().toISOString();
      job.analysis ||= { transcription: null };
      job.analysis.videoFrameAnalysis = summary;
      job.updatedAt = new Date().toISOString();
      const errors = window.ViralCutJobs.validate(job);
      if (errors.length) throw new Error(errors.join(" "));
      await put(STORE_JOBS, job);
      state.videoFrameAnalyses.delete(id);
      toast("Analyzed " + frames.length + " video frames locally and saved the visual summary.");
    } catch (error) {
      state.videoFrameAnalyses.set(id, { error: error.message || "Local frame analysis failed." });
      toast(error.message || "Local frame analysis failed.");
    } finally {
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
    await renderJobs();
  }

  async function inspectJobMedia(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    if (!media?.blob) return toast("Original source video is missing from this device.");
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.mediaInspections.set(id, { running: true, message: "Starting local media inspection…" });
    await renderJobs();
    try {
      const result = await window.ViralCutWorkerClient.inspectMedia(job, media.blob, progress => {
        state.mediaInspections.set(id, { running: true, message: progress.stage + " · " + progress.percent + "%" });
        renderJobs().catch(() => {});
      });
      state.mediaInspections.set(id, result);
      toast(result.audioDecoding?.available ? "Media inspected. This browser reports a compatible local AAC decoder." : "Media inspected. ViralCut reported why local audio decoding is unavailable.");
    } catch (error) {
      state.mediaInspections.set(id, { error: error.message || "Media inspection failed." });
      toast(error.message || "Media inspection failed.");
    }
    await renderJobs();
  }

  async function extractJobAudioSamples(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    if (!media?.blob) return toast("Original source video is missing from this device.");
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.audioSampleExtractions.set(id, { running: true, message: "Starting local MP4 audio extraction…" });
    await renderJobs();
    let request = null;
    try {
      request = window.ViralCutWorkerClient.extractAudioSamples(job, media.blob, progress => {
        state.audioSampleExtractions.set(id, { running: true, message: progress.stage + " · " + progress.percent + "%" });
        renderJobs().catch(() => {});
      });
      if (typeof request.cancel === "function") state.audioExtractionCancels.set(id, request.cancel);
      const result = await request;
      media.audioSamples = { blob: result.audioPayload, codec: result.codec, audioConfig: result.audioConfig, sampleCount: result.sampleCount, sampleSizes: result.sampleSizes, sampleDurations: result.sampleDurations, encodedBytes: result.encodedBytes, durationSeconds: result.durationSeconds, timescale: result.timescale, format: result.format, extractedAt: new Date().toISOString() };
      await put(STORE_MEDIA, media);
      state.audioSampleExtractions.set(id, result);
      toast("Compressed audio samples extracted and saved locally.");
    } catch (error) {
      if (/^CANCELLED:/.test(error.message || "")) {
        state.audioSampleExtractions.set(id, { cancelled: true, message: "Extraction cancelled. No partial audio was saved." });
        toast("Audio extraction cancelled. Your original video is unchanged.");
      } else {
        state.audioSampleExtractions.set(id, { error: error.message || "Audio sample extraction failed." });
        toast(error.message || "Audio sample extraction failed.");
      }
    } finally {
      state.audioExtractionCancels.delete(id);
    }
    await renderJobs();
  }
  function cancelJobAudioExtraction(id) {
    const cancel = state.audioExtractionCancels.get(id);
    if (!cancel) return;
    state.audioSampleExtractions.set(id, { running: true, message: "Cancelling extraction…" });
    renderJobs().catch(() => {});
    cancel();
  }



  async function transcribeJobAudio(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) throw new Error("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    const saved = media?.audioSamples;
    if (!(saved?.pcmBlob instanceof Blob) || !saved.pcmMetadata) throw new Error("Decode the video's audio to Float32 PCM before transcription.");
    if (!Number.isFinite(saved.pcmMetadata.durationSeconds) || saved.pcmMetadata.durationSeconds <= 0) throw new Error("The PCM duration is missing or invalid.");
    const model = window.ViralCutSpeechEngine.getModel();
    const cached = await get(STORE_MODELS, model.id);
    if (!cached?.blob) throw new Error("Download Whisper Tiny before transcribing.");
    if (!window.ViralCutSpeechEngine.getStatus().modelLoaded) await initializeSpeechModel();
    const session = await window.ViralCutSpeechEngine.createSession({ modelId: model.id, modelData: cached.blob });
    state.speechTranscriptions.set(id, { running: true, message: "Preparing local speech recognition…" });
    await renderJobs();
    try {
      const result = await session.transcribe({
        pcmBlob: saved.pcmBlob,
        pcmMetadata: saved.pcmMetadata,
        language: $("speech-language")?.value || "auto",
        onProgress: progress => {
          state.speechTranscriptions.set(id, { running: true, message: progress.message || "Transcribing locally…" });
          renderJobs().catch(() => {});
        }
      });
      if (result.schemaVersion !== 1 || result.timebase !== "milliseconds" || result.timelineOrigin !== "source-video" || !Number.isSafeInteger(result.sourceStartMs) || result.sourceStartMs < 0 || !Number.isFinite(result.durationMs) || result.durationMs <= 0 || !Array.isArray(result.segments) || result.segmentCount !== result.segments.length || !/^[a-z]{2,3}$/.test(result.language || "") || !["auto", "manual"].includes(result.languageMode) || !((result.requestedLanguage === "auto" && result.languageMode === "auto") || (/^[a-z]{2,3}$/.test(result.requestedLanguage || "") && result.languageMode === "manual")) || typeof result.text !== "string" || !result.text.trim()) {
        throw new Error("Whisper returned a transcript with an unsupported timing format.");
      }
      let previousStartMs = -1;
      for (let segmentIndex = 0; segmentIndex < result.segments.length; segmentIndex++) {
        const segment = result.segments[segmentIndex];
        if (!Number.isSafeInteger(segment.startMs) || !Number.isSafeInteger(segment.endMs) ||
            !Number.isSafeInteger(segment.sourceStartMs) || !Number.isSafeInteger(segment.sourceEndMs) ||
            segment.startMs < 0 || segment.endMs < segment.startMs || segment.endMs > result.durationMs + 500 ||
            segment.startMs < previousStartMs || segment.index !== segmentIndex ||
            segment.sourceStartMs !== result.sourceStartMs + segment.startMs ||
            segment.sourceEndMs !== result.sourceStartMs + segment.endMs ||
            typeof segment.text !== "string" || !segment.text.trim()) {
          throw new Error("Whisper returned an invalid or out-of-order transcript segment. The result was not saved.");
        }
        previousStartMs = segment.startMs;
      }
      media.audioSamples.transcription = result;
      job.analysis = job.analysis && typeof job.analysis === "object" ? job.analysis : { transcription: null };
      job.analysis.transcription = result;
      job.updatedAt = new Date().toISOString();
      await put(STORE_MEDIA, media);
      await put(STORE_JOBS, job);
      state.speechTranscriptions.set(id, result);
      toast("Local transcription completed and saved on this device.");
    } catch (error) {
      state.speechTranscriptions.set(id, { error: error.message || "Local transcription failed." });
      throw error;
    } finally {
      await renderJobs();
    }
  }

  async function saveHighlightSettings(button) {
    const id = button.dataset.id;
    const article = button.closest(".job-row");
    const read = name => Number(article.querySelector('[data-highlight-setting="' + name + '"]')?.value);
    const clipCount = read("clipCount");
    const minDurationSeconds = read("minDurationSeconds");
    const maxDurationSeconds = read("maxDurationSeconds");
    if (!Number.isInteger(clipCount) || clipCount < 1 || clipCount > 30) throw new Error("Choose between 1 and 30 clips.");
    if (!Number.isInteger(minDurationSeconds) || !Number.isInteger(maxDurationSeconds) ||
        minDurationSeconds < 5 || maxDurationSeconds > 600 || minDurationSeconds > maxDurationSeconds) {
      throw new Error("Duration must be 5 to 600 seconds, with the minimum no greater than the maximum.");
    }
    const job = await get(STORE_JOBS, id);
    if (!job) throw new Error("That project is no longer available.");
    job.analysis ||= { transcription: null };
    job.analysis.highlightSettings = { clipCount, minDurationSeconds, maxDurationSeconds, updatedAt: new Date().toISOString() };
    delete job.analysis.highlights;
    job.updatedAt = new Date().toISOString();
    const errors = window.ViralCutJobs.validate(job);
    if (errors.length) throw new Error(errors.join(" "));
    await put(STORE_JOBS, job);
    toast("Clip settings saved. Run the analysis again to refresh suggestions.");
    await renderJobs();
  }

  async function prepareJobForExport(id) {
    const job=await get(STORE_JOBS,id); if(!job)throw new Error('Project unavailable.');
    const media=await get(STORE_MEDIA,job.source.localMediaId); if(!media?.blob)throw new Error('Original source video is missing.');
    const model=window.ViralCutSpeechEngine?.getModel?.(); const cached=model?await get(STORE_MODELS,model.id):null;
    if(!cached?.blob)throw new Error('Download Whisper Tiny once before automatic preparation. The model stays on this device.');
    const stage=async(message)=>{state.workflowPreparations.set(id,{running:true,message});await renderJobs();};
    try {
      await stage('1/7 · Inspecting source video…'); await inspectJobMedia(id);
      let inspection=state.mediaInspections.get(id); if(!inspection?.tracks?.audioIndex?.available)throw new Error(inspection?.error||inspection?.tracks?.audioIndex?.reason||'No supported indexed audio track was found.');
      await stage('2/7 · Extracting audio samples…'); await extractJobAudioSamples(id);
      let saved=await get(STORE_MEDIA,job.source.localMediaId); if(!(saved?.audioSamples?.blob instanceof Blob))throw new Error(state.audioSampleExtractions.get(id)?.error||'Audio extraction produced no saved samples.');
      await stage('3/7 · Validating and decoding audio…'); await validateJobAudioSamples(id);
      if(state.audioSampleValidations.get(id)?.error)throw new Error(state.audioSampleValidations.get(id).error);
      await decodeJobAudio(id); saved=await get(STORE_MEDIA,job.source.localMediaId);
      if(!(saved?.audioSamples?.pcmBlob instanceof Blob))throw new Error(state.audioDecodings.get(id)?.error||'Audio decoding produced no PCM.');
      await stage('4/7 · Transcribing with on-device Whisper…'); await transcribeJobAudio(id);
      saved=await get(STORE_MEDIA,job.source.localMediaId); if(!saved?.audioSamples?.transcription?.segments?.length)throw new Error('No timestamped transcript was produced.');
      await stage('5/7 · Extracting video samples…'); await extractJobVideoSamples(id);
      saved=await get(STORE_MEDIA,job.source.localMediaId);
      if(!(saved?.videoSamples?.blob instanceof Blob)||!saved.videoSamples.decodeTimestampsMs?.length||saved.videoSamples.videoConfig?.available!==true)throw new Error(state.videoSampleExtractions.get(id)?.error||saved?.videoSamples?.videoConfig?.reason||'This source video codec is not supported by the local export decoder.');
      await stage('6/7 · Ranking meaningful moments…'); await analyzeJobHighlights(id);
      const updated=await get(STORE_JOBS,id); if(!updated?.analysis?.highlights?.candidates?.length)throw new Error('No usable clip suggestions were found.');
      state.workflowPreparations.set(id,{complete:true,message:'Ready to review and export '+updated.analysis.highlights.candidates.length+' suggested clips.'}); toast('Clip preparation complete. Review suggestions before exporting.');
    } catch(error) { state.workflowPreparations.set(id,{error:error.message||'Automatic preparation failed.'}); toast(error.message||'Automatic preparation failed.'); }
    await renderJobs();
  }
  async function analyzeJobHighlights(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) throw new Error("That project is no longer available.");
    const transcript = job.analysis?.transcription;
    if (!transcript?.segments?.length) throw new Error("Transcribe the video's audio before analyzing highlights.");
    if (!window.ViralCutHighlightAnalysis) throw new Error("The local highlight analyzer did not load. Reload ViralCut.");
    const settings = job.analysis?.highlightSettings || { clipCount: 5, minDurationSeconds: 30, maxDurationSeconds: 60 };
    const result = window.ViralCutHighlightAnalysis.analyze(transcript, {
      clipCount: settings.clipCount,
      durationRangeSeconds: [settings.minDurationSeconds, settings.maxDurationSeconds]
    });
    result.settings = { ...settings };
    job.analysis.highlights = result;
    job.updatedAt = new Date().toISOString();
    const errors = window.ViralCutJobs.validate(job);
    if (errors.length) throw new Error(errors.join(" "));
    await put(STORE_JOBS, job);
    toast(result.selectedCount + " transcript moments ranked locally. Review them before choosing clips.");
    await renderJobs();
  }

  async function exportJobHighlight(id, candidateIndex, quality, includeAudio, includeCaptions, layout) {
    const job=await get(STORE_JOBS,id);
    if(!job)throw new Error("That project is no longer available.");
    const candidate=job.analysis?.highlights?.candidates?.[candidateIndex];
    if(!candidate||!Number.isFinite(candidate.sourceStartMs)||!Number.isFinite(candidate.sourceEndMs))throw new Error("The selected highlight has no valid source timestamps.");
    const media=await get(STORE_MEDIA,job.source.localMediaId),saved=media?.videoSamples;
    if(!saved?.blob)throw new Error("Extract video samples first.");
    if(!saved.decodeTimestampsMs?.length)throw new Error("Re-extract video samples to save decode-order timestamps required for decoding.");
    if(!window.ViralCutVideoRenderer?.decodeMp4VideoSamples||!window.ViralCutVideoRenderer?.renderClip)throw new Error("Local video decoder or renderer is unavailable. Reload ViralCut.");
    const key=id+":"+candidateIndex;
    const controller=new AbortController();state.clipExportControllers.set(key,controller);
    state.clipExports.set(key,{running:true,message:"Preparing local video decoder…"});
    await renderJobs();
    let decoded=null;
    try{
      decoded=await window.ViralCutVideoRenderer.decodeMp4VideoSamples(saved,candidate.sourceStartMs,candidate.sourceEndMs,{
        signal:controller.signal,
        onProgress:p=>{state.clipExports.set(key,{running:true,message:"Decoding frames · "+p.percent+"%"});renderJobs().catch(()=>{});}
      });
      state.clipExports.set(key,{running:true,message:"Rendering selected clip locally…"});
      await renderJobs();
      const ratio=job.goals.aspectRatio;
      const dimensions=ratio==="1:1"?{width:1080,height:1080}:ratio==="16:9"?{width:1280,height:720}:{width:720,height:1280};
      const pcm=includeAudio!==false&&media.audioSamples?.pcmBlob instanceof Blob&&media.audioSamples?.pcmMetadata?{blob:media.audioSamples.pcmBlob,metadata:media.audioSamples.pcmMetadata}:null;
      const qualityMultipliers={economy:0.045,balanced:0.08,high:0.12};
      const bitrate=Math.max(250000,Math.min(30000000,Math.round(dimensions.width*dimensions.height*30*(qualityMultipliers[quality]||qualityMultipliers.balanced))));
      const rendered=await window.ViralCutVideoRenderer.renderClip({
        frames:decoded.frames,startMs:candidate.sourceStartMs,endMs:candidate.sourceEndMs,
        width:dimensions.width,height:dimensions.height,fps:30,bitrate,outputFormat:"webm",layout:layout||"auto",
        reframePlan:job.analysis?.videoFrameAnalysis?.reframePlan||null,
        audio:pcm,
        transcription:includeCaptions!==false?job.analysis?.transcription||null:null,
        captionTrack:includeCaptions!==false&&job.analysis?.captionEditor?.track?.sourceStartMs===candidate.sourceStartMs&&job.analysis?.captionEditor?.track?.sourceEndMs===candidate.sourceEndMs?job.analysis.captionEditor.track:null,
        captionStyle:job.analysis?.captionEditor?.track?.style||null,
        signal:controller.signal,
        onProgress:p=>{const message="Encoding video · "+p.percent+"%";if(state.clipExports.get(key)?.message===message)return;state.clipExports.set(key,{running:true,message});renderJobs().catch(()=>{});},
        onAudioProgress:p=>{const message="Encoding audio · "+p.percent+"%";if(state.clipExports.get(key)?.message===message)return;state.clipExports.set(key,{running:true,message});renderJobs().catch(()=>{});}
      });
      if(!(rendered.video?.blob instanceof Blob)||!rendered.video.blob.size)throw new Error("The renderer did not produce a playable video file.");
      const savedClip={id:makeId(),jobId:id,candidateIndex,title:candidate.title||("Clip "+(candidateIndex+1)),sourceName:job.source.name,sourceStartMs:candidate.sourceStartMs,sourceEndMs:candidate.sourceEndMs,format:"webm",mimeType:rendered.video.mimeType||"video/webm",bytes:rendered.video.bytes,codec:rendered.video.codec,bitrate:rendered.video.bitrate,audioIncluded:!!rendered.video.audioIncluded,captionCount:rendered.captions?.cueCount||0,createdAt:new Date().toISOString(),blob:rendered.video.blob};
      let librarySaved=false;
      try{await put(STORE_CLIPS,savedClip);librarySaved=true;}catch(storageError){console.warn("ViralCut could not retain the exported clip locally:",storageError);}
      await renderClips();
      const url=URL.createObjectURL(rendered.video.blob),a=document.createElement("a");
      a.href=url;a.download="viralcut-"+clipFileName(job.source.name,candidate.sourceStartMs);
      document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
      const codecLabel=rendered.video.codec==="vp8"?"VP8":rendered.video.codec?.startsWith("vp09")?"VP9":rendered.video.codec||"Unknown";
      state.clipExports.set(key,{ready:true,message:"WebM download prepared · "+bytes(rendered.video.bytes)+(librarySaved?" · saved in Clips library":" · local library storage full; download only")+" · "+codecLabel+" · "+Math.round((rendered.video.bitrate||0)/1000)+" kbps target · "+(rendered.video.audioIncluded?"Opus audio":"video only")+(rendered.captions?" · "+rendered.captions.cueCount+" captions burned in":"")});
      toast((rendered.video.audioIncluded?"Clip exported with synchronized Opus audio. ":includeAudio?"Clip exported without audio because local decoded PCM is unavailable. ":"Clip exported without audio as requested. ")+(rendered.captions?"Captions are burned into the video.":"No captions were available for this clip."));
    }catch(error){
      if(controller.signal.aborted||String(error.message||"").includes("CANCELLED"))state.clipExports.set(key,{error:"Export cancelled."});
      else state.clipExports.set(key,{error:error.message||"Clip export failed."});
      if(!controller.signal.aborted)throw error;
    }finally{
      state.clipExportControllers.delete(key);
      for(const item of decoded?.frames||[])try{item.image?.close?.();}catch(_){}
      await renderJobs();
    }
  }

  async function decodeJobAudio(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    const saved = media?.audioSamples;
    if (!(saved?.blob instanceof Blob)) return toast("Extract compressed audio samples before decoding.");
    if (!Array.isArray(saved.sampleDurations)) return toast("This extraction has no per-sample timing index. Extract the audio again.");
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.audioDecodings.set(id, { running: true, message: "Preparing local AAC decoder…" });
    await renderJobs();
    try {
      const decodeJob = Object.assign({}, job, { source: Object.assign({}, job.source, { sizeBytes: saved.blob.size, mimeType: saved.blob.type || "application/octet-stream" }) });
      const metadata = { format: saved.format, audioConfig: saved.audioConfig, sampleCount: saved.sampleCount, sampleSizes: saved.sampleSizes, sampleDurations: saved.sampleDurations, encodedBytes: saved.encodedBytes, timescale: saved.timescale };
      const result = await window.ViralCutWorkerClient.decodeAacAudio(decodeJob, saved.blob, metadata, progress => {
        state.audioDecodings.set(id, { running: true, message: progress.stage + " · " + progress.percent + "%" });
        renderJobs().catch(() => {});
      });
      if (!(result.pcmBlob instanceof Blob) || !result.pcmAvailable || !Number.isSafeInteger(result.pcmBytes) || result.pcmBytes !== result.pcmBlob.size) throw new Error("The worker did not return a complete PCM audio file.");
      const { pcmBlob, ...decodeSummary } = result;
      media.audioSamples.pcmBlob = pcmBlob;
      media.audioSamples.pcmMetadata = { format: decodeSummary.pcmFormat, sampleRate: decodeSummary.sampleRate, channels: decodeSummary.channels, frames: decodeSummary.outputFrames, bytes: decodeSummary.pcmBytes, durationSeconds: decodeSummary.durationSeconds, convertedAt: new Date().toISOString() };
      media.audioSamples.decodeResult = decodeSummary;
      await put(STORE_MEDIA, media);
      state.audioDecodings.set(id, decodeSummary);
      toast("AAC audio decoded and saved as local Float32 PCM.");
    } catch (error) {
      state.audioDecodings.set(id, { error: error.message || "AAC decoding failed." });
      toast(error.message || "AAC decoding failed.");
    }
    await renderJobs();
  }

  async function createJobWav(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    const saved = media?.audioSamples;
    if (!(saved?.pcmBlob instanceof Blob) || !saved.pcmMetadata) return toast("Convert AAC audio to PCM before creating a WAV file.");
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.wavExports.set(id, { running: true, message: "Preparing local WAV output…" });
    await renderJobs();
    try {
      const wavJob = Object.assign({}, job, { source: Object.assign({}, job.source, { sizeBytes: saved.pcmBlob.size, mimeType: saved.pcmBlob.type || "application/octet-stream" }) });
      const result = await window.ViralCutWorkerClient.packagePcmAsWav(wavJob, saved.pcmBlob, saved.pcmMetadata, progress => {
        state.wavExports.set(id, { running: true, message: progress.stage + " · " + progress.percent + "%" });
        renderJobs().catch(() => {});
      });
      if (!(result.wavBlob instanceof Blob) || result.wavBlob.type !== "audio/wav" || result.wavBlob.size !== result.wavBytes) throw new Error("The WAV package returned an incomplete audio file.");
      saved.wavBlob = result.wavBlob;
      saved.wavMetadata = { format: result.format, sampleRate: result.sampleRate, channels: result.channels, frames: result.frames, pcmBytes: result.pcmBytes, wavBytes: result.wavBytes, durationSeconds: result.durationSeconds, headerBytes: result.headerBytes, createdAt: new Date().toISOString() };
      await put(STORE_MEDIA, media);
      state.wavExports.set(id, { ready: true, message: "WAV file created and saved locally." });
      toast("WAV audio created and saved locally.");
    } catch (error) {
      state.wavExports.set(id, { error: error.message || "WAV creation failed." });
      toast(error.message || "WAV creation failed.");
    }
    await renderJobs();
  }

  async function downloadJobWav(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    const wav = media?.audioSamples?.wavBlob;
    if (!(wav instanceof Blob)) return toast("Create the WAV file before downloading it.");
    const url = URL.createObjectURL(wav);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (job.source.name || "viralcut-audio").replace(/\\.[^.]*$/, "") + ".wav";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    toast("WAV download started.");
  }

  async function extractJobVideoSamples(id) {
    const job=await get(STORE_JOBS,id);
    if(!job)throw new Error("That project is no longer available.");
    const media=await get(STORE_MEDIA,job.source.localMediaId);
    if(!media?.blob)throw new Error("Original source video is missing from this device.");
    if(!window.ViralCutWorkerClient?.extractVideoSamples)throw new Error("Local video extraction worker is unavailable. Reload ViralCut.");
    state.videoSampleExtractions.set(id,{running:true,message:"Starting local MP4 video extraction…"});
    await renderJobs();
    try{
      const result=await window.ViralCutWorkerClient.extractVideoSamples(job,media.blob,progress=>{
        state.videoSampleExtractions.set(id,{running:true,message:progress.stage+" · "+progress.percent+"%"});
        renderJobs().catch(()=>{});
      });
      if(!(result.videoPayload instanceof Blob)||result.videoPayload.size!==result.encodedBytes||result.format!=="concatenated-mp4-video-samples")throw new Error("The worker returned an incomplete compressed video payload.");
      media.videoSamples={blob:result.videoPayload,codec:result.codec,videoConfig:result.videoConfig,sampleCount:result.sampleCount,sampleSizes:result.sampleSizes,sampleTimestampsMs:result.sampleTimestampsMs,decodeTimestampsMs:result.decodeTimestampsMs,compositionOffsetsMs:result.compositionOffsetsMs,sampleDurationsMs:result.sampleDurationsMs,keyframes:result.keyframes,encodedBytes:result.encodedBytes,timescale:result.timescale,durationSeconds:result.durationSeconds,format:result.format,timestampMode:result.timestampMode,extractedAt:new Date().toISOString()};
      await put(STORE_MEDIA,media);
      const {videoPayload,...summary}=result;
      state.videoSampleExtractions.set(id,summary);
      toast("Compressed video samples saved locally. Frame decoding is the next step.");
    }catch(error){
      state.videoSampleExtractions.set(id,{error:error.message||"Video sample extraction failed."});
      toast(error.message||"Video sample extraction failed.");
    }
    await renderJobs();
  }

  async function validateJobAudioSamples(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    const saved = media?.audioSamples;
    if (!(saved?.blob instanceof Blob)) return toast("Extract compressed audio samples before validating them.");
    if (!Array.isArray(saved.sampleSizes)) return toast("This saved extraction predates sample-size indexing. Extract the audio again before validation.");
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.audioSampleValidations.set(id, { running: true, message: "Checking sample index and local audio bytes…" });
    await renderJobs();
    try {
      const validationJob = Object.assign({}, job, { source: Object.assign({}, job.source, { sizeBytes: saved.blob.size, mimeType: saved.blob.type || "application/octet-stream" }) });
      const metadata = { format: saved.format, codec: saved.codec, sampleCount: saved.sampleCount, sampleSizes: saved.sampleSizes, encodedBytes: saved.encodedBytes, durationSeconds: saved.durationSeconds, timescale: saved.timescale };
      const result = await window.ViralCutWorkerClient.validateAudioSamples(validationJob, saved.blob, metadata, progress => {
        state.audioSampleValidations.set(id, { running: true, message: progress.stage + " · " + progress.percent + "%" });
        renderJobs().catch(() => {});
      });
      media.audioSamples.validation = result;
      await put(STORE_MEDIA, media);
      state.audioSampleValidations.set(id, result);
      toast("Extracted audio passed its local integrity checks.");
    } catch (error) {
      state.audioSampleValidations.set(id, { error: error.message || "Audio validation failed." });
      toast(error.message || "Audio validation failed.");
    }
    await renderJobs();
  }

  async function checkJobInWorker(id) {
    const job = await get(STORE_JOBS, id);
    if (!job) return toast("That project is no longer available.");
    const media = await get(STORE_MEDIA, job.source.localMediaId);
    if (!media?.blob) {
      state.workerChecks.set(id, { ok: false, message: "Original video is missing. Re-import it before processing." });
      await renderJobs(); return toast("Original source video is missing from this device.");
    }
    if (!window.ViralCutWorkerClient) return toast("Local worker client did not load. Reload the workspace.");
    state.workerChecks.set(id, { running: true, ok: false, message: "Starting local worker…" });
    await renderJobs();
    try {
      const result = await window.ViralCutWorkerClient.runSourcePreflight(job, media.blob, progress => {
        state.workerChecks.set(id, { running: true, ok: false, message: progress.stage + " · " + progress.percent + "%" });
      });
      state.workerChecks.set(id, { ok: true, message: "Local source access confirmed (" + bytes(result.sourceBytes) + "). AI analysis and rendering are not connected." });
      toast("Local worker received and read the source video.");
    } catch (error) {
      state.workerChecks.set(id, { ok: false, message: error.message || "Worker check failed." });
      toast(error.message || "Local worker check failed.");
    }
    await renderJobs();
  }
  async function renderStorage() {
    if (!navigator.storage?.estimate) { $("storage-used").textContent = "Unavailable"; $("storage-detail").textContent = "Browser does not report usage"; return; }
    try {
      const estimate = await navigator.storage.estimate();
      $("storage-used").textContent = bytes(estimate.usage || 0);
      $("storage-detail").textContent = estimate.quota ? "Of " + bytes(estimate.quota) + " estimated browser quota" : "Browser storage estimate";
    } catch { $("storage-used").textContent = "Unavailable"; }
  }
  async function renderSpeechModel() {
    const model = window.ViralCutSpeechEngine.getModel();
    const saved = await get(STORE_MODELS, model.id);
    const progress = $("speech-model-progress");
    const status = $("speech-model-status");
    const download = $("download-speech-model");
    const removeButton = $("remove-speech-model");
    const initializeButton = $("initialize-speech-model");
    const engineStatus = window.ViralCutSpeechEngine.getStatus();
    const active = state.speechDownload;
    if (active) {
      status.textContent = active.message;
      progress.value = active.progress;
      progress.hidden = false;
      download.disabled = true;
      download.textContent = "Downloading…";
      removeButton.hidden = true;
      initializeButton.hidden = true;
      $("cancel-speech-model").hidden = false;
    } else if (saved?.blob) {
      status.textContent = engineStatus.modelLoaded ? "Model loaded in local runtime · transcription is the next step" : "Downloaded and verified · " + (engineStatus.backendRegistered ? "ready to initialize" : "runtime not packaged yet");
      progress.value = 100;
      progress.hidden = false;
      download.disabled = true;
      download.textContent = "Model downloaded";
      removeButton.hidden = false;
      initializeButton.hidden = false;
      initializeButton.disabled = !engineStatus.backendRegistered || engineStatus.modelLoaded || Boolean(state.speechModelInit);
      initializeButton.textContent = engineStatus.modelLoaded ? "Model initialized" : engineStatus.backendRegistered ? (state.speechModelInit ? "Initializing…" : "Initialize model") : "Runtime not packaged";
      $("cancel-speech-model").hidden = true;
    } else {
      status.textContent = "Not downloaded · " + bytes(model.sizeBytes) + " required";
      progress.hidden = true;
      download.disabled = false;
      download.textContent = "Download model";
      removeButton.hidden = true;
      initializeButton.hidden = true;
      $("cancel-speech-model").hidden = true;
    }
  }
  async function downloadSpeechModel() {
    if (state.speechDownload) return;
    const model = window.ViralCutSpeechEngine.getModel();
    if (!("crypto" in globalThis) || !crypto.subtle?.digest) throw new Error("Secure SHA-256 verification is unavailable in this browser. Open ViralCut over HTTPS.");
    if (!("indexedDB" in window)) throw new Error("Local model storage is unavailable in this browser.");
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.quota && estimate?.usage != null && estimate.quota - estimate.usage < model.sizeBytes * 1.15) {
      throw new Error("Not enough estimated browser storage for the Whisper model. Free device storage and try again.");
    }
    const controller = new AbortController();
    const task = { controller, progress: 0, message: "Connecting to model host…" };
    state.speechDownload = task;
    await renderSpeechModel();
    try {
      const response = await fetch(model.sourceUrl, { method: "GET", mode: "cors", credentials: "omit", cache: "no-store", signal: controller.signal });
      if (!response.ok || !response.body) throw new Error("Model download failed with HTTP " + response.status + ".");
      const declared = Number(response.headers.get("content-length") || 0);
      if (declared && declared !== model.sizeBytes) throw new Error("The model host returned an unexpected file size. Nothing was saved.");
      const reader = response.body.getReader();
      const chunks = [];
      let received = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (controller.signal.aborted) throw new DOMException("Download cancelled.", "AbortError");
        received += part.value.byteLength;
        if (received > model.sizeBytes) {
          await reader.cancel();
          throw new Error("The downloaded file exceeded the expected model size. Nothing was saved.");
        }
        chunks.push(part.value);
        task.progress = Math.min(99, received / model.sizeBytes * 100);
        task.message = "Downloading model · " + bytes(received) + " of " + bytes(model.sizeBytes);
        $("speech-model-progress").value = task.progress;
        $("speech-model-status").textContent = task.message;
      }
      if (received !== model.sizeBytes) throw new Error("The model download was incomplete (" + bytes(received) + " received). Try again.");
      task.message = "Verifying model checksum…";
      $("speech-model-status").textContent = task.message;
      const blob = new Blob(chunks, { type: "application/octet-stream" });
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())))
        .map(value => value.toString(16).padStart(2, "0")).join("");
      if (digest !== model.sha256) throw new Error("Model SHA-256 verification failed. The file was discarded.");
      if (controller.signal.aborted) throw new DOMException("Download cancelled.", "AbortError");
      await put(STORE_MODELS, { id: model.id, engine: model.engine, fileName: model.fileName,
        size: blob.size, sha256: digest, revision: model.revision, downloadedAt: new Date().toISOString(), blob });
      toast("Whisper Tiny is saved and verified on this device.");
    } catch (error) {
      if (error.name === "AbortError") toast("Model download cancelled. No partial model was saved.");
      else throw error;
    } finally {
      state.speechDownload = null;
      await renderSpeechModel();
    }
  }
  async function initializeSpeechModel() {
    if (state.speechModelInit) return;
    const model = window.ViralCutSpeechEngine.getModel();
    const saved = await get(STORE_MODELS, model.id);
    if (!saved?.blob) throw new Error("Download and verify Whisper Tiny before initializing it.");
    state.speechModelInit = true;
    await renderSpeechModel();
    try {
      await window.ViralCutSpeechEngine.loadModel({ modelId: model.id, modelData: saved.blob, onProgress: progress => {
        $("speech-model-status").textContent = progress?.message || "Initializing local speech model…";
      } });
      toast("Whisper Tiny is loaded into local memory. Transcription is not connected yet.");
    } finally {
      state.speechModelInit = null;
      await renderSpeechModel();
    }
  }
  async function removeSpeechModel() {
    if (state.speechDownload) throw new Error("Cancel the model download before removing it.");
    if (!confirm("Remove the downloaded Whisper model from this device?")) return;
    await window.ViralCutSpeechEngine.unloadModel();
    await remove(STORE_MODELS, "whisper-tiny");
    await renderSpeechModel();
    toast("Whisper model removed from local storage.");
  }
  function captionPreviewStyle(style) {
    const value=window.ViralCutCaptions.createCaptionStyle(style);
    const rgb=value.backgroundColor.match(/[0-9a-f]{2}/gi).map(part=>parseInt(part,16)).join(",");
    const vertical=value.position==="top"?"start":value.position==="center"?"center":"end";
    return "font-family:"+value.fontFamily+";font-size:"+Math.round(value.fontSize*1000)/10+"cqh;color:"+value.textColor+";background:rgba("+rgb+","+value.backgroundOpacity+");-webkit-text-stroke:"+value.outlineWidth+"em "+value.outlineColor+";text-transform:"+(value.uppercase?"uppercase":"none")+";align-content:"+vertical+";line-height:1.15";
  }
  async function buildCaptionEditor(id) {
    const job=await get(STORE_JOBS,id),transcription=job?.analysis?.transcription||state.speechTranscriptions.get(id),candidate=job?.analysis?.highlights?.candidates?.[0];
    if(!job||!transcription?.segments?.length||!candidate)throw new Error("Transcribe and analyze highlights first.");
    const track=window.ViralCutCaptions.buildCaptionTrack(transcription,candidate.sourceStartMs,candidate.sourceEndMs);
    if(!track.cueCount)throw new Error("No caption cues found in this highlight.");
    job.analysis.captionEditor={track};job.updatedAt=new Date().toISOString();await put(STORE_JOBS,job);await renderJobs();toast("Caption editor saved locally.");
  }
  async function saveCaptionCue(button) {
    const id=button.dataset.id,index=Number(button.dataset.index),job=await get(STORE_JOBS,id),editor=job?.analysis?.captionEditor;
    if(!editor)throw new Error("Create the caption editor first.");
    const root=$("job-list"),fields=Array.from(root.querySelectorAll("[data-id]")).filter(el=>el.dataset.id===id),textInput=fields.find(el=>el.hasAttribute("data-caption-cue")&&Number(el.dataset.captionCue)===index),startInput=fields.find(el=>el.hasAttribute("data-caption-start")&&Number(el.dataset.captionStart)===index),endInput=fields.find(el=>el.hasAttribute("data-caption-end")&&Number(el.dataset.captionEnd)===index);
    if(!textInput||!startInput||!endInput)throw new Error("Caption editor fields could not be found.");
    editor.track=window.ViralCutCaptions.editCaptionCue(editor.track,index,{text:textInput.value,startMs:Number(startInput.value),endMs:Number(endInput.value)});
    job.analysis.captionEditor=editor;job.updatedAt=new Date().toISOString();await put(STORE_JOBS,job);await renderJobs();toast("Caption cue saved.");
  }
  async function saveCaptionStyle(event) {
    const select=event.target.closest("select[data-caption-style]");if(!select)return;const job=await get(STORE_JOBS,select.dataset.id);if(!job?.analysis?.captionEditor)return;
    job.analysis.captionEditor.track=window.ViralCutCaptions.updateCaptionStyle(job.analysis.captionEditor.track,{preset:select.value});job.updatedAt=new Date().toISOString();await put(STORE_JOBS,job);await renderJobs();
  }
  async function downloadCaptionFile(id,format) {
    const job=await get(STORE_JOBS,id),track=job?.analysis?.captionEditor?.track;if(!track)throw new Error("Create the caption editor first.");
    const content=format==="vtt"?window.ViralCutCaptions.toWebVtt(track):window.ViralCutCaptions.toSrt(track),blob=new Blob([content],{type:format==="vtt"?"text/vtt":"application/x-subrip"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="viralcut-captions-"+id+"."+format;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  async function renderNativeJobs() {
    const list = $("native-job-list");
    const status = $("native-job-status");
    if (!list || !status) return;
    const platform = window.ViralCutPlatform;
    if (!platform?.getNativeJobs) {
      status.textContent = "Native job history is available in the installed Android app.";
      list.innerHTML = '<div class="empty-state compact"><strong>Android app required</strong></div>';
      return;
    }
    try {
      const result = platform.getNativeJobs();
      if (!result.available || !result.jobs.length) {
        status.textContent = "No Android native jobs have been queued on this device.";
        list.innerHTML = '<div class="empty-state compact"><strong>No native jobs yet</strong><p>Import a video in the Android app and queue native preparation.</p></div>';
        return;
      }
      status.textContent = result.jobs.length + " native job" + (result.jobs.length === 1 ? "" : "s") + " on this device.";
      list.innerHTML = result.jobs.map(job => {
        const canView = job.state === "paused" && job.hasCheckpoint;
        return '<article class="job-card"><div class="job-card-top"><div><strong>' + safeText(job.jobId) + '</strong><p>' + safeText(job.stage || job.state) + '</p></div><span class="subtle-label">' + safeText(job.state) + '</span></div><div class="job-progress"><span style="width:' + Math.max(0,Math.min(100,Number(job.progress)||0)) + '%"></span></div><div class="job-card-actions">' + (canView ? '<button class="secondary-button" type="button" data-action="native-clips" data-id="' + safeText(job.jobId) + '">View clips</button>' : '') + (["paused","interrupted","failed"].includes(job.state) ? '<button class="secondary-button" type="button" data-action="retry-native-job" data-id="' + safeText(job.jobId) + '">Retry job</button>' : '') + '</div><div class="native-clips-inline" id="native-clips-' + safeText(job.jobId) + '"></div>' + (job.lastError ? '<p class="subtle-label">' + safeText(job.lastError) + '</p>' : '') + '</article>';
      }).join("");
    } catch (error) {
      status.textContent = error.message || "Native job history could not be loaded.";
      list.innerHTML = '<div class="empty-state compact"><strong>Could not load native jobs</strong></div>';
    }
  }

  async function renderNativeClips(jobId) {
    const target = $("native-clips-" + jobId);
    if (!target) return;
    const result = window.ViralCutPlatform.getNativeClips(jobId);
    if (!result.clips.length) {
      target.innerHTML = '<p class="subtle-label">No exported clips were found for this job.</p>';
      return;
    }
    target.innerHTML = '<div class="native-clip-items">' + result.clips.map(clip =>
      '<div class="native-clip-item"><span><strong>' + safeText(clip.title) + '</strong><small>' + safeText(clip.filename) + ' · ' + bytes(clip.bytes) + '</small></span><span><button class="secondary-button" type="button" data-action="native-open-clip" data-id="' + safeText(jobId) + '" data-filename="' + safeText(clip.filename) + '">Play</button> <button class="secondary-button" type="button" data-action="native-share-clip" data-id="' + safeText(jobId) + '" data-filename="' + safeText(clip.filename) + '">Share</button></span></div>'
    ).join("") + '</div>';
  }

  async function renderNativePlatformStatus() {
    const capabilities = window.ViralCutPlatform?.getCapabilities?.() || { platform: "web", nativeHost: false, nativeMediaEngine: false, screenOffProcessing: false, message: "Platform capabilities are unavailable." };
    const label = $("native-platform-label");
    const title = $("native-platform-title-text");
    const message = $("native-platform-message");
    if (!label || !title || !message) return;
    label.textContent = capabilities.nativeHost ? "Android app detected" : "Browser mode";
    title.textContent = capabilities.nativeHost
      ? (capabilities.nativeMediaEngine ? "Native media preparation available" : "Android host connected")
      : "Browser-local workspace";
    message.textContent = capabilities.message || (capabilities.screenOffProcessing
      ? "Screen-off processing is supported by this installed app."
      : "Processing in this browser depends on the page remaining active. Screen-off background processing is not available.");
    if (capabilities.nativeHost && !capabilities.nativeMediaEngine) {
      message.textContent += " Your projects remain saved in this device's local workspace; no background job has been submitted.";
    }
  }
  async function render() { await Promise.all([renderLibrary(), renderJobs(), renderStorage(), renderSpeechModel()]); }
  async function handleAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const { action, id } = button.dataset;
    try {
      if (action === "project") openProjectDialog(id);
      if (action === "native-clips") await renderNativeClips(id);
      if (action === "native-open-clip") window.ViralCutPlatform.openNativeClip(id, button.dataset.filename);
      if (action === "native-share-clip") window.ViralCutPlatform.shareNativeClip(id, button.dataset.filename);
      if (action === "retry-native-job") { window.ViralCutPlatform.retryNativeJob(id); await renderNativeJobs(); toast("Native job retry requested."); }
      if (action === "worker-check") await checkJobInWorker(id);
      if (action === "inspect-media") await inspectJobMedia(id);
      if (action === "extract-audio") await extractJobAudioSamples(id);
      if (action === "prepare-clip-workflow") await prepareJobForExport(id);
      if (action === "extract-video-samples") await extractJobVideoSamples(id);
      if (action === "cancel-audio-extract") cancelJobAudioExtraction(id);
      if (action === "validate-audio") await validateJobAudioSamples(id);
      if (action === "decode-audio") await decodeJobAudio(id);
      if (action === "transcribe-audio") await transcribeJobAudio(id);
      if (action === "save-highlight-settings") await saveHighlightSettings(button);
      if (action === "analyze-highlights") await analyzeJobHighlights(id);
      if (action === "export-highlight") { const row=button.closest("li"); const quality=row?.querySelector("[data-export-quality]")?.value||"balanced"; const includeAudio=row?.querySelector("[data-export-audio]")?.checked!==false; const includeCaptions=row?.querySelector("[data-export-captions]")?.checked!==false; await exportJobHighlight(id, Number(button.dataset.index), quality, includeAudio, includeCaptions,row?.querySelector("[data-export-layout]")?.value||"auto"); }
      if (action === "cancel-highlight-export") state.clipExportControllers.get(id+":"+Number(button.dataset.index))?.abort();
      if (action === "analyze-video-frames") await analyzeJobVideoFrames(id);
      if (action === "build-caption-editor") await buildCaptionEditor(id);
      if (action === "save-caption-cue") await saveCaptionCue(button);
      if (action === "download-captions-vtt") downloadCaptionFile(id,"vtt");
      if (action === "download-captions-srt") downloadCaptionFile(id,"srt");
      if (action === "create-wav") await createJobWav(id);
      if (action === "download-wav") await downloadJobWav(id);
      if (action === "download-saved-clip") await downloadSavedClip(id);
      if (action === "delete-saved-clip") { const clip=await get(STORE_CLIPS,id); if(clip&&confirm("Delete this exported clip from this device?")){await remove(STORE_CLIPS,id);releasePreview("clip:"+id);await renderClips();toast("Exported clip deleted.");} }
      if (action === "download-speech-model") await downloadSpeechModel();
      if (action === "initialize-speech-model") await initializeSpeechModel();
      if (action === "cancel-speech-model") { state.speechDownload?.controller.abort(); }
      if (action === "remove-speech-model") await removeSpeechModel();
      if (action === "delete-media") {
        const jobs = await all(STORE_JOBS);
        if (jobs.some(job => (job.source?.localMediaId || job.mediaId) === id)) return toast("Delete its projects before removing this source video.");
        const item = await get(STORE_MEDIA, id);
        if (!item || !confirm("Remove " + item.name + " from this device's ViralCut library?")) return;
        await remove(STORE_MEDIA, id); releasePreview(id); await render(); toast("Video removed from local library.");
      }
      if (action === "delete-job") {
        if (!confirm("Delete this local project? The original video will remain in your library.")) return;
        await remove(STORE_JOBS, id); await render(); toast("Project deleted.");
      }
    } catch (error) { toast(error.message || "Could not complete that action."); }
  }
  async function init() {
    try {
      state.db = await openDatabase();
      await prepareSpeechIsolation();
      if (window.crossOriginIsolated) await registerWhisperBackend();
      $("import-button").addEventListener("click", () => $("video-input").click());
      $("library-import").addEventListener("click", () => $("video-input").click());
      $("video-input").addEventListener("change", async event => {
        const file = event.target.files?.[0]; event.target.value = "";
        try { await importVideo(file); } catch (error) { toast(error.message || "Could not import this video."); }
      });
      $("project-form").addEventListener("submit", createProject);
      $("close-dialog").addEventListener("click", () => $("project-dialog").close());
      $("cancel-project").addEventListener("click", () => $("project-dialog").close());
      $("library-list").addEventListener("click", handleAction);
      $("clips-list").addEventListener("click", handleAction);
      $("speech-model-actions").addEventListener("click", handleAction);
      $("job-list").addEventListener("click", handleAction);
      $("job-list").addEventListener("change", event => saveCaptionStyle(event).catch(error => toast(error.message)));
      await migrateLegacyJobs();
      await renderNativePlatformStatus();
      await renderNativeJobs();
      $("native-job-list").addEventListener("click", handleAction);
      $("native-job-refresh").addEventListener("click", renderNativeJobs);
      const nativeCapabilities = window.ViralCutPlatform?.getCapabilities?.();
      const androidImportButton = $("android-import-button");
      if (androidImportButton && nativeCapabilities?.nativeHost && nativeCapabilities?.sourcePicker) {
        androidImportButton.hidden = false;
        androidImportButton.addEventListener("click", async () => {
          androidImportButton.disabled = true;
          androidImportButton.textContent = "Copying video to Android…";
          try {
            const source = await window.ViralCutPlatform.pickVideo();
            toast("Copied " + source.name + " (" + bytes(source.bytes) + ") into private Android storage. Native preparation can generate MP4 preview clips. Check Native job history after processing to play or share them.");
            if (confirm("Start preparing clips from this video now?")) {
              const result = window.ViralCutPlatform.enqueueJob({
                id: "job-" + Date.now(), sourceId: source.sourceId,
                goals: { clipCount: 5, durationRangeSeconds: [30, 60], aspectRatio: "9:16", captions: "auto" }
              });
              if (!result?.accepted) throw new Error(result?.error || "Native processing did not start.");
              await renderNativeJobs();
            }
          } catch (error) {
            toast(error.message || "Android video import failed.");
          } finally {
            androidImportButton.disabled = false;
            androidImportButton.textContent = "Import to Android storage";
          }
        });
      }
      await render();
    } catch (error) {
      document.querySelector(".welcome").insertAdjacentHTML("beforeend", '<p class="storage-error">Local workspace could not start: ' + safeText(error.message) + '</p>');
      $("import-button").disabled = true; $("library-import").disabled = true;
    }
  }
  window.addEventListener("beforeunload", () => state.previewUrls.forEach(url => URL.revokeObjectURL(url)));
  document.addEventListener("DOMContentLoaded", init);
})();