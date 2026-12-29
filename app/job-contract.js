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
    if (job.analysis?.highlightSettings != null) {
      const settings = job.analysis.highlightSettings;
      if (!Number.isInteger(settings.clipCount) || settings.clipCount < 1 || settings.clipCount > 30 ||
          !Number.isInteger(settings.minDurationSeconds) || settings.minDurationSeconds < 5 ||
          !Number.isInteger(settings.maxDurationSeconds) || settings.maxDurationSeconds > 600 ||
          settings.minDurationSeconds > settings.maxDurationSeconds ||
          typeof settings.updatedAt !== "string" || Number.isNaN(Date.parse(settings.updatedAt))) {
        errors.push("Highlight clip settings are invalid.");
      }
    }
    if (job.analysis?.videoFrameAnalysis != null) {
      const visual = job.analysis.videoFrameAnalysis;
      if (visual.schemaVersion !== 1 || visual.method !== "local-frame-sampling-v1" ||
          !Number.isInteger(visual.frameCount) || visual.frameCount < 2 || visual.frameCount > 24 ||
          !Number.isFinite(visual.durationMs) || visual.durationMs <= 0 ||
          !Number.isInteger(visual.sourceWidth) || visual.sourceWidth < 1 ||
          !Number.isInteger(visual.sourceHeight) || visual.sourceHeight < 1 ||
          !Number.isInteger(visual.sampleWidth) || visual.sampleWidth !== 160 ||
          !Number.isInteger(visual.sampleHeight) || visual.sampleHeight !== 90 ||
          !Array.isArray(visual.frames) || visual.frames.length !== visual.frameCount ||
          !["available", "unsupported", "error"].includes(visual.faceDetectionStatus) ||
          !Array.isArray(visual.strongestSceneChanges) || visual.strongestSceneChanges.length > 8 ||
          typeof visual.generatedAt !== "string" || Number.isNaN(Date.parse(visual.generatedAt))) {
        errors.push("Local video frame analysis metadata is invalid.");
      } else {
        for (const frame of visual.frames) {
          if (!Number.isSafeInteger(frame.timestampMs) || frame.timestampMs < 0 || frame.timestampMs > visual.durationMs ||
              !["brightness", "contrast", "colorfulness", "sceneChangeScore"].every(key => Number.isFinite(frame[key]) && frame[key] >= 0) ||
              !Array.isArray(frame.lumaGrid) || frame.lumaGrid.length !== 64 ||
              frame.lumaGrid.some(value => !Number.isInteger(value) || value < 0 || value > 255) ||
              !Array.isArray(frame.faces) || frame.faces.some(face => ![face.x, face.y, face.width, face.height].every(Number.isFinite) || face.x < 0 || face.y < 0 || face.width <= 0 || face.height <= 0 || face.x + face.width > 1.001 || face.y + face.height > 1.001) ||
              !["available", "unsupported", "error"].includes(frame.faceDetectionStatus) ||
              !Array.isArray(frame.salientRegions) || frame.salientRegions.length > 5 || frame.salientRegions.some(region => ![region.x, region.y, region.width, region.height, region.score].every(Number.isFinite) || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 || region.score < 0 || region.score > 100)) {
            errors.push("Local video frame sample is invalid.");
            break;
          }
        }
      }
    }
    if (job.analysis?.videoFrameAnalysis?.reframePlan != null) {
      const plan = job.analysis.videoFrameAnalysis.reframePlan;
      if (plan.schemaVersion !== 1 || plan.method !== "smoothed-saliency-reframe-guide-v1" ||
          !["9:16", "1:1", "16:9"].includes(plan.targetAspectRatio) ||
          !Number.isFinite(plan.sourceAspectRatio) || plan.sourceAspectRatio <= 0 ||
          !Array.isArray(plan.frames) || plan.frames.length !== job.analysis.videoFrameAnalysis.frameCount ||
          plan.frames.some((frame, index) => !frame || !Number.isSafeInteger(frame.timestampMs) ||
            (index > 0 && frame.timestampMs <= plan.frames[index - 1].timestampMs) ||
            ![frame.x, frame.y, frame.width, frame.height, frame.focusX, frame.focusY].every(Number.isFinite) ||
            frame.x < 0 || frame.y < 0 || frame.width <= 0 || frame.height <= 0 ||
            frame.x + frame.width > 1.001 || frame.y + frame.height > 1.001 ||
            frame.focusX < 0 || frame.focusX > 1 || frame.focusY < 0 || frame.focusY > 1 ||
            !["face-detection", "visual-saliency", "center"].includes(frame.focusSource))) {
        errors.push("Automatic vertical reframe guide is invalid.");
      }
    }
    if (job.analysis?.videoFrameAnalysis?.subjectTracks != null) {
      const tracks=job.analysis.videoFrameAnalysis.subjectTracks;
      const valid=(items,kind,prefix)=>Array.isArray(items)&&items.every(t=>t&&t.kind===kind&&typeof t.id==="string"&&new RegExp("^"+prefix+"-[0-9]+$").test(t.id)&&Number.isSafeInteger(t.firstTimestampMs)&&Number.isSafeInteger(t.lastTimestampMs)&&t.firstTimestampMs>=0&&t.lastTimestampMs>=t.firstTimestampMs&&Number.isInteger(t.observationCount)&&t.observationCount>=1&&Array.isArray(t.observations)&&t.observations.length===t.observationCount&&Number.isFinite(t.persistence)&&t.persistence>0&&t.persistence<=1&&(t.averageSignal===null||Number.isFinite(t.averageSignal))&&t.observations.every((o,i)=>o&&Number.isSafeInteger(o.timestampMs)&&o.timestampMs>=t.firstTimestampMs&&o.timestampMs<=t.lastTimestampMs&&(!i||o.timestampMs>t.observations[i-1].timestampMs)&&o.box&&[o.box.x,o.box.y,o.box.width,o.box.height].every(Number.isFinite)&&o.box.x>=0&&o.box.y>=0&&o.box.width>0&&o.box.height>0&&o.box.x+o.box.width<=1.001&&o.box.y+o.box.height<=1.001&&(o.confidence===null||Number.isFinite(o.confidence))));
      if(tracks.method!=="adjacent-frame-box-association-v1"||!valid(tracks.faceTracks,"face","face")||!valid(tracks.visualRegionTracks,"visual-region","visual-region"))errors.push("Local subject tracking metadata is invalid.");
    }
    if (job.analysis?.transcription != null) {
      const transcript = job.analysis.transcription;
      if (typeof transcript !== "object" || transcript.schemaVersion !== 1 ||
          transcript.timebase !== "milliseconds" || transcript.timelineOrigin !== "source-video" ||
          !Number.isSafeInteger(transcript.sourceStartMs) || transcript.sourceStartMs < 0 ||
          !Number.isFinite(transcript.durationMs) || transcript.durationMs <= 0 ||
          !/^[a-z]{2,3}$/.test(transcript.language || "") ||
          !["auto", "manual"].includes(transcript.languageMode) ||
          !Array.isArray(transcript.segments) || transcript.segmentCount !== transcript.segments.length ||
          typeof transcript.text !== "string" || !transcript.text.trim()) {
        errors.push("Attached transcript metadata is invalid or incomplete.");
      } else {
        let previousStartMs = -1;
        for (let index = 0; index < transcript.segments.length; index++) {
          const segment = transcript.segments[index];
          if (!segment || segment.index !== index || !Number.isSafeInteger(segment.startMs) ||
              !Number.isSafeInteger(segment.endMs) || !Number.isSafeInteger(segment.sourceStartMs) ||
              !Number.isSafeInteger(segment.sourceEndMs) || segment.startMs < 0 ||
              segment.endMs < segment.startMs || segment.endMs > transcript.durationMs + 500 ||
              segment.startMs < previousStartMs ||
              segment.sourceStartMs !== transcript.sourceStartMs + segment.startMs ||
              segment.sourceEndMs !== transcript.sourceStartMs + segment.endMs ||
              typeof segment.text !== "string" || !segment.text.trim()) {
            errors.push("Attached transcript contains an invalid or out-of-order segment.");
            break;
          }
          previousStartMs = segment.startMs;
        }
      }
    }
    if (job.analysis?.highlights != null) {
      const h = job.analysis.highlights;
      if (h.schemaVersion !== 1 || h.method !== "transcript-heuristics-v1" || h.rankingVersion !== "weighted-multisignal-v1" || !h.rankingWeights || h.rankingWeights.transcriptSignals !== 45 || h.rankingWeights.openingHook !== 20 || h.rankingWeights.storyOrExplanation !== 15 || h.rankingWeights.emotionalEngagement !== 10 || h.rankingWeights.pacingAndCompleteness !== 10 || !Array.isArray(h.candidates) || h.selectedCount !== h.candidates.length || !Number.isInteger(h.candidateCount) || h.candidateCount < h.selectedCount || !h.qualityFilter || h.qualityFilter.evaluatedCount !== h.candidateCount || h.qualityFilter.keptCount < h.selectedCount || h.qualityFilter.keptCount > h.qualityFilter.evaluatedCount || !Number.isInteger(h.qualityFilter.duplicateRemovedCount) || !Number.isInteger(h.qualityFilter.lowValueRemovedCount) || h.qualityFilter.duplicateRemovedCount < 0 || h.qualityFilter.lowValueRemovedCount < 0 || h.qualityFilter.duplicateRemovedCount + h.qualityFilter.lowValueRemovedCount > h.qualityFilter.evaluatedCount - h.qualityFilter.keptCount) errors.push("Highlight analysis metadata is invalid.");
      else if (!Array.isArray(h.hooks) || h.hookCount !== h.hooks.length || h.hooks.length > 10) errors.push("Opening hook analysis metadata is invalid.");
      if (!Array.isArray(h.emotionalMoments) || h.emotionalMomentCount !== h.emotionalMoments.length || h.emotionalMoments.length > 10) errors.push("Emotional moment analysis metadata is invalid.");
      else for (const moment of h.emotionalMoments) {
        if (!Number.isSafeInteger(moment.startMs) || !Number.isSafeInteger(moment.endMs) || moment.endMs <= moment.startMs || !Number.isSafeInteger(moment.sourceStartMs) || !Number.isSafeInteger(moment.sourceEndMs) || moment.sourceEndMs <= moment.sourceStartMs || typeof moment.text !== "string" || !moment.text.trim() || !Number.isInteger(moment.score) || moment.score < 20 || moment.score > 100 || !["subtle","moderate","strong"].includes(moment.level) || !Array.isArray(moment.signals)) { errors.push("Emotional moment contains invalid timing or score metadata."); break; }
      }
      if (Array.isArray(h.hooks)) for (const hook of h.hooks) {
        if (!Number.isSafeInteger(hook.startMs) || !Number.isSafeInteger(hook.endMs) || hook.endMs <= hook.startMs || !Number.isSafeInteger(hook.sourceStartMs) || !Number.isSafeInteger(hook.sourceEndMs) || hook.sourceEndMs <= hook.sourceStartMs || hook.sourceEndMs - hook.sourceStartMs !== hook.endMs - hook.startMs || typeof hook.text !== "string" || !hook.text.trim() || !Number.isInteger(hook.score) || hook.score < 0 || hook.score > 100 || !Array.isArray(hook.reasons)) { errors.push("Opening hook contains invalid timing or score metadata."); break; }
      }
      if (Array.isArray(h.candidates)) for (const c of h.candidates) {
        if (!Number.isSafeInteger(c.startMs) || !Number.isSafeInteger(c.endMs) || c.endMs <= c.startMs || !Number.isSafeInteger(c.sourceStartMs) || !Number.isSafeInteger(c.sourceEndMs) || c.sourceStartMs !== (job.analysis.transcription?.sourceStartMs || 0) + c.startMs || c.sourceEndMs !== (job.analysis.transcription?.sourceStartMs || 0) + c.endMs || typeof c.text !== "string" || !c.text.trim() || !c.quality || !Number.isInteger(c.quality.wordCount) || c.quality.wordCount < 1 || !Number.isFinite(c.quality.fillerRatio) || c.quality.fillerRatio < 0 || c.quality.fillerRatio > 1 || !Number.isFinite(c.quality.uniqueWordRatio) || c.quality.uniqueWordRatio < 0 || c.quality.uniqueWordRatio > 1 || typeof c.title !== "string" || !c.title.trim() || c.title.length > 100 || !["opening-hook-excerpt","strongest-transcript-sentence","transcript-opening"].includes(c.titleMethod) || typeof c.titleSourceText !== "string" || !c.titleSourceText.trim() || !Number.isInteger(c.titleWordCount) || c.titleWordCount < 1 || c.titleWordCount > 9 || !Number.isFinite(c.score) || !c.narrative || !["story","explanation","story and explanation","unclear"].includes(c.narrative.type) || !Number.isInteger(c.narrative.completeness) || c.narrative.completeness < 0 || c.narrative.completeness > 100 || !Array.isArray(c.narrative.signals) || !c.emotion || !["subtle","moderate","strong"].includes(c.emotion.level) || !Number.isInteger(c.emotion.score) || c.emotion.score < 0 || c.emotion.score > 100 || !Array.isArray(c.emotion.signals) || !c.scoreBreakdown || !["transcriptSignals","openingHook","storyOrExplanation","emotionalEngagement","pacingAndCompleteness","finalScore"].every(key => Number.isInteger(c.scoreBreakdown[key]) && c.scoreBreakdown[key] >= 0 && c.scoreBreakdown[key] <= 100) || c.scoreBreakdown.finalScore !== c.score || c.score < 0 || c.score > 100 || !Array.isArray(c.reasons)) { errors.push("Highlight analysis contains an invalid candidate."); break; }
      }
    }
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
      analysis: { transcription: null, highlightSettings: null, videoFrameAnalysis: null }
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
