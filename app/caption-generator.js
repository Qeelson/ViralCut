(function (root) {
  "use strict";
  function buildCaptionTrack(transcription, clipStartMs, clipEndMs, options) {
    const opts = options || {};
    if (!transcription || !Array.isArray(transcription.segments)) throw new Error("Timestamped transcription segments are required to generate captions.");
    if (!Number.isFinite(clipStartMs) || !Number.isFinite(clipEndMs) || clipStartMs < 0 || clipEndMs <= clipStartMs) throw new Error("A valid clip time range is required for captions.");
    const maxWords = Math.max(1, Math.min(12, Math.floor(opts.maxWords || 7)));
    const maxChars = Math.max(12, Math.min(80, Math.floor(opts.maxChars || 42)));
    const cues = [];
    for (const segment of transcription.segments) {
      const sourceStart = Number.isSafeInteger(segment.sourceStartMs) ? segment.sourceStartMs
        : Number.isSafeInteger(transcription.sourceStartMs) && Number.isSafeInteger(segment.startMs) ? transcription.sourceStartMs + segment.startMs : null;
      const sourceEnd = Number.isSafeInteger(segment.sourceEndMs) ? segment.sourceEndMs
        : Number.isSafeInteger(transcription.sourceStartMs) && Number.isSafeInteger(segment.endMs) ? transcription.sourceStartMs + segment.endMs : null;
      if (sourceStart === null || sourceEnd === null || sourceEnd <= sourceStart || typeof segment.text !== "string") continue;
      const overlapStart = Math.max(sourceStart, clipStartMs), overlapEnd = Math.min(sourceEnd, clipEndMs);
      if (overlapEnd <= overlapStart) continue;
      const words = segment.text.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      const chunks = [];
      let current = [];
      for (const word of words) {
        const next = current.concat(word);
        if (current.length && (next.length > maxWords || next.join(" ").length > maxChars)) { chunks.push(current); current = [word]; }
        else current = next;
      }
      if (current.length) chunks.push(current);
      const weights = chunks.map(chunk => chunk.join(" ").length);
      const totalWeight = weights.reduce((sum, value) => sum + value, 0);
      let cursor = overlapStart;
      let consumed = 0;
      chunks.forEach((chunk, index) => {
        consumed += weights[index];
        const cueEnd = index === chunks.length - 1 ? overlapEnd : Math.min(overlapEnd, overlapStart + (overlapEnd-overlapStart)*consumed/totalWeight);
        if (cueEnd > cursor) cues.push({ index: cues.length, text: chunk.join(" "), sourceStartMs: Math.round(cursor),
          sourceEndMs: Math.round(cueEnd), startMs: Math.round(cursor-clipStartMs), endMs: Math.round(cueEnd-clipStartMs) });
        cursor = cueEnd;
      });
    }
    cues.sort((a,b)=>a.startMs-b.startMs || a.endMs-b.endMs);
    cues.forEach((cue,index)=>{ cue.index=index; });
    return { schemaVersion: 1, method: "timestamped-transcript-caption-track-v1", timelineOrigin: "clip-start",
      sourceStartMs: clipStartMs, sourceEndMs: clipEndMs, durationMs: clipEndMs-clipStartMs,
      cueCount: cues.length, cues, maxWords, maxChars };
  }
  root.ViralCutCaptions = Object.freeze({ buildCaptionTrack });
})(globalThis);
