// ViralCut caption and subtitle render planning, Phase 8 Step 72.
// Converts verified transcript timings into clip-relative caption cues and subtitle text.
// This module does not rasterize fonts, burn captions, or encode subtitle streams.

export const CAPTION_RENDER_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim().length > 0;
const finite = value => Number.isFinite(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const unique = values => [...new Set(values)];

function fail(reasons) {
  return Object.freeze({
    contractVersion: CAPTION_RENDER_VERSION,
    valid: false,
    status: "invalid",
    reasons: Object.freeze(unique(reasons)),
    cues: Object.freeze([])
  });
}

function formatTimestamp(ms, separator) {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3600000);
  const minutes = Math.floor((safe % 3600000) / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return String(hours).padStart(2, "0") + ":" +
    String(minutes).padStart(2, "0") + ":" +
    String(seconds).padStart(2, "0") + separator +
    String(millis).padStart(3, "0");
}

function splitText(text, maxChars, maxLines) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (word.length > maxChars) {
      if (line) { lines.push(line); line = ""; }
      for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars));
      continue;
    }
    const next = line ? line + " " + word : word;
    if (next.length > maxChars) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const remainder = lines.slice(maxLines - 1).join(" ");
  kept[maxLines - 1] = remainder.length > maxChars
    ? remainder.slice(0, Math.max(1, maxChars - 1)).trimEnd() + "…"
    : remainder;
  return kept;
}

function normalizeSegments(transcript, request) {
  if (!isRecord(transcript) || !Array.isArray(transcript.segments)) {
    throw new TypeError("A normalized transcript artifact with timed segments is required.");
  }
  if (transcript.sourceFingerprint !== request.sourceFingerprint ||
      transcript.artifactReference !== request.transcriptArtifactReference) {
    throw new Error("Transcript artifact identity does not match the caption request.");
  }
  let previousStart = -Infinity;
  return transcript.segments.map((segment, index) => {
    if (!isRecord(segment) || !isText(segment.text) ||
        !finite(segment.startMs) || !finite(segment.endMs) ||
        segment.startMs < 0 || segment.endMs <= segment.startMs ||
        segment.startMs < previousStart || segment.endMs > request.sourceDurationMs) {
      throw new TypeError("Transcript segments must have ordered, valid source-time intervals.");
    }
    previousStart = segment.startMs;
    return Object.freeze({
      index,
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text.trim(),
      words: Array.isArray(segment.words) ? segment.words : null
    });
  });
}

export function createCaptionRenderPlan({
  request, transcriptArtifact, style = {}, mode = "burn_in"
} = {}) {
  if (!isRecord(request) || !isText(request.jobId) || !isText(request.requestId) ||
      !isText(request.clipId) || !isText(request.sourceFingerprint) ||
      !isText(request.transcriptArtifactReference) || !isRecord(request.clip) ||
      !finite(request.clip.sourceStartMs) || !finite(request.clip.sourceEndMs) ||
      request.clip.sourceStartMs < 0 || request.clip.sourceEndMs <= request.clip.sourceStartMs ||
      !finite(request.sourceDurationMs) || request.clip.sourceEndMs > request.sourceDurationMs) {
    throw new TypeError("A valid caption request with a bounded source clip interval is required.");
  }
  if (!["burn_in", "sidecar"].includes(mode)) throw new RangeError("Caption mode must be burn_in or sidecar.");
  const segments = normalizeSegments(transcriptArtifact, request);
  const durationMs = request.clip.sourceEndMs - request.clip.sourceStartMs;
  const maxCharsPerLine = Number.isInteger(style.maxCharsPerLine) ? clamp(style.maxCharsPerLine, 12, 64) : 32;
  const maxLines = Number.isInteger(style.maxLines) ? clamp(style.maxLines, 1, 3) : 2;
  const minCueDurationMs = Number.isInteger(style.minCueDurationMs) ? clamp(style.minCueDurationMs, 250, 2000) : 500;
  const maxCueDurationMs = Number.isInteger(style.maxCueDurationMs) ? clamp(style.maxCueDurationMs, 1500, 8000) : 5000;
  if (maxCueDurationMs < minCueDurationMs) return fail(["Maximum caption cue duration must not be shorter than the minimum."]);

  const cues = [];
  for (const segment of segments) {
    const sourceStartMs = Math.max(segment.startMs, request.clip.sourceStartMs);
    const sourceEndMs = Math.min(segment.endMs, request.clip.sourceEndMs);
    if (sourceEndMs <= sourceStartMs) continue;
    const startMs = sourceStartMs - request.clip.sourceStartMs;
    const endMs = sourceEndMs - request.clip.sourceStartMs;
    const words = splitText(segment.text, maxCharsPerLine, maxLines);
    const span = endMs - startMs;
    const parts = Math.max(1, Math.ceil(span / maxCueDurationMs), Math.ceil(words.join(" ").length / (maxCharsPerLine * maxLines)));
    const text = words.join(" ");
    const tokens = text.split(/\s+/).filter(Boolean);
    const chunkSize = Math.ceil(tokens.length / parts);
    for (let part = 0; part < parts; part += 1) {
      const partWords = tokens.slice(part * chunkSize, (part + 1) * chunkSize);
      if (!partWords.length) continue;
      const partStart = startMs + span * part / parts;
      const partEnd = startMs + span * (part + 1) / parts;
      if (partEnd - partStart < minCueDurationMs && parts > 1) {
        // Keep short fragments merged into the preceding cue where possible.
        const previous = cues[cues.length - 1];
        if (previous && previous.segmentIndex === segment.index) {
          cues[cues.length - 1] = Object.freeze({
            ...previous,
            endMs: partEnd,
            lines: Object.freeze(splitText(previous.text + " " + partWords.join(" "), maxCharsPerLine, maxLines)),
            text: previous.text + " " + partWords.join(" ")
          });
          continue;
        }
      }
      cues.push(Object.freeze({
        id: request.clipId + ":caption:" + segment.index + ":" + part,
        segmentIndex: segment.index,
        startMs: Math.round(partStart),
        endMs: Math.round(partEnd),
        text: partWords.join(" "),
        lines: Object.freeze(splitText(partWords.join(" "), maxCharsPerLine, maxLines)),
        sourceStartMs: Math.round(sourceStartMs + span * part / parts),
        sourceEndMs: Math.round(sourceStartMs + span * (part + 1) / parts)
      }));
    }
  }

  const sorted = cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const normalizedCues = [];
  for (const cue of sorted) {
    const prior = normalizedCues[normalizedCues.length - 1];
    const startMs = prior ? Math.max(cue.startMs, prior.endMs) : cue.startMs;
    if (cue.endMs <= startMs) continue;
    normalizedCues.push(Object.freeze({ ...cue, startMs, endMs: cue.endMs }));
  }

  const safeStyle = Object.freeze({
    fontFamily: isText(style.fontFamily) ? style.fontFamily : "sans-serif",
    fontSize: Number.isFinite(style.fontSize) ? clamp(style.fontSize, 12, 96) : 48,
    fontWeight: Number.isInteger(style.fontWeight) ? clamp(style.fontWeight, 400, 900) : 700,
    textColor: isText(style.textColor) ? style.textColor : "#FFFFFF",
    backgroundColor: isText(style.backgroundColor) ? style.backgroundColor : "#000000CC",
    alignment: ["left", "center", "right"].includes(style.alignment) ? style.alignment : "center",
    position: ["top", "center", "bottom"].includes(style.position) ? style.position : "bottom",
    maxCharsPerLine,
    maxLines
  });
  const plan = Object.freeze({
    contractVersion: CAPTION_RENDER_VERSION,
    valid: true,
    status: "planned",
    jobId: request.jobId,
    requestId: request.requestId,
    clipId: request.clipId,
    sourceFingerprint: request.sourceFingerprint,
    transcriptArtifactReference: request.transcriptArtifactReference,
    durationMs,
    mode,
    cues: Object.freeze(normalizedCues),
    style: safeStyle,
    subtitleFormats: mode === "sidecar" ? Object.freeze(["srt", "vtt"]) : Object.freeze([]),
    execution: Object.freeze({
      localOnly: true,
      networkRequired: false,
      realtimePlaybackRequired: false,
      rasterizesText: false,
      encodesSubtitleStream: false,
      burnsCaptionsIntoFrames: false
    })
  });
  const validation = validateCaptionRenderPlan(plan, request);
  return validation.valid ? plan : fail(validation.reasons);
}

export function validateCaptionRenderPlan(plan, request) {
  const reasons = [];
  if (!isRecord(plan) || !isRecord(request)) {
    return Object.freeze({ valid: false, reasons: Object.freeze(["Caption plan or request is invalid."]) });
  }
  if (plan.contractVersion !== CAPTION_RENDER_VERSION || plan.status !== "planned" ||
      plan.jobId !== request.jobId || plan.requestId !== request.requestId ||
      plan.clipId !== request.clipId || plan.sourceFingerprint !== request.sourceFingerprint ||
      plan.transcriptArtifactReference !== request.transcriptArtifactReference ||
      plan.durationMs !== request.clip.sourceEndMs - request.clip.sourceStartMs) {
    reasons.push("Caption plan identity or clip duration does not match the request.");
  }
  if (!Array.isArray(plan.cues)) reasons.push("Caption cues must be an array.");
  else {
    let previousEnd = 0;
    const ids = new Set();
    for (const cue of plan.cues) {
      if (!isRecord(cue) || !isText(cue.id) || ids.has(cue.id) ||
          !finite(cue.startMs) || !finite(cue.endMs) ||
          cue.startMs < previousEnd || cue.endMs <= cue.startMs ||
          cue.endMs > plan.durationMs || !isText(cue.text) ||
          !Array.isArray(cue.lines) || !cue.lines.length) {
        reasons.push("Caption cues must be unique, ordered, non-overlapping, and inside the clip.");
        break;
      }
      ids.add(cue.id);
      previousEnd = cue.endMs;
    }
  }
  if (!["burn_in", "sidecar"].includes(plan.mode) ||
      plan.execution?.localOnly !== true || plan.execution?.networkRequired !== false ||
      plan.execution?.rasterizesText !== false || plan.execution?.encodesSubtitleStream !== false ||
      plan.execution?.burnsCaptionsIntoFrames !== false) {
    reasons.push("Caption plan must declare a supported mode and remain local and non-rendering.");
  }
  return Object.freeze({ valid: reasons.length === 0, reasons: Object.freeze(reasons) });
}

export function exportCaptionSidecar(plan, format = "srt") {
  const validation = validateCaptionRenderPlan(plan, {
    jobId: plan?.jobId, requestId: plan?.requestId, clipId: plan?.clipId,
    sourceFingerprint: plan?.sourceFingerprint,
    transcriptArtifactReference: plan?.transcriptArtifactReference,
    clip: { sourceStartMs: 0, sourceEndMs: plan?.durationMs }
  });
  if (!validation.valid || plan.mode !== "sidecar") {
    throw new Error("A valid sidecar caption plan is required.");
  }
  if (!["srt", "vtt"].includes(format)) throw new RangeError("Subtitle sidecar format must be SRT or WebVTT.");
  if (!plan.subtitleFormats.includes(format)) throw new RangeError("Requested subtitle format was not enabled in the plan.");
  const separator = format === "srt" ? "," : ".";
  const body = plan.cues.map((cue, index) => {
    const start = formatTimestamp(cue.startMs, separator);
    const end = formatTimestamp(cue.endMs, separator);
    return (format === "srt" ? String(index + 1) + "\n" : "") +
      start + " --> " + end + "\n" + cue.lines.join("\n");
  }).join("\n\n");
  return format === "vtt" ? "WEBVTT\n\n" + body + "\n" : body + "\n";
}
