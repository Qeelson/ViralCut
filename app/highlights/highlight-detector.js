(function (root) {
  "use strict";
  const CUES = [
    ["insight", /\\b(the reason|what matters|the key|the point is|here is why|this means|in other words|the lesson|the truth is)\\b/i, 12],
    ["story", /\\b(when i|i remember|we were|there was|one day|the first time|i used to|my experience)\\b/i, 10],
    ["contrast", /\\b(but|however|although|instead|rather than|on the other hand|the difference)\\b/i, 8],
    ["actionable", /\\b(how to|you can|you should|step one|first,|next,|try this|the way to)\\b/i, 10],
    ["emphasis", /\\b(important|surprising|incredible|mistake|never|always|secret|problem|solution)\\b/i, 7],
    ["specificity", /\\b\\d+(?:\\.\\d+)?%?\\b/, 5],
    ["question", /\\?/, 4]
  ];
  function analyze(transcript, goals) {
    if (!transcript || transcript.schemaVersion !== 1 || !Array.isArray(transcript.segments) || !transcript.segments.length) throw new Error("A completed timestamped transcript is required before finding meaningful moments.");
    const minSeconds = Math.max(8, Number(goals?.durationRangeSeconds?.[0]) || 20);
    const maxSeconds = Math.max(minSeconds, Number(goals?.durationRangeSeconds?.[1]) || 60);
    const minMs = minSeconds * 1000, maxMs = maxSeconds * 1000;
    const segments = transcript.segments.filter(s => Number.isSafeInteger(s.startMs) && Number.isSafeInteger(s.endMs) && s.endMs > s.startMs && typeof s.text === "string" && s.text.trim());
    const candidates = [];
    for (let start = 0; start < segments.length; start++) {
      const first = segments[start]; let group = [];
      for (let end = start; end < segments.length; end++) {
        const segment = segments[end];
        if (segment.startMs - first.startMs > maxMs) break;
        group.push(segment);
        const duration = segment.endMs - first.startMs;
        if (duration < minMs || duration > maxMs) continue;
        const text = group.map(s => s.text.trim()).join(" ").replace(/\\s+/g, " ");
        const wordCount = text.split(/\\s+/).filter(Boolean).length;
        if (wordCount < 18) continue;
        const hits = []; let raw = 0;
        for (const [name, pattern, weight] of CUES) if (pattern.test(text)) { hits.push(name); raw += weight; }
        const pace = wordCount / (duration / 1000);
        const paceScore = pace >= 1.5 && pace <= 4.5 ? 8 : pace > 0.5 ? 3 : 0;
        const punctuationScore = /[.!?][”’"')\\]]?\\s*$/.test(text) ? 5 : 0;
        const coherence = Math.min(12, group.length * 1.5);
        const score = Math.min(100, Math.round(25 + raw + paceScore + punctuationScore + coherence));
        candidates.push({
          id: "moment-" + first.index + "-" + segment.index,
          title: (text.split(/[.!?]/)[0].trim() || "Potential highlight").slice(0, 76),
          text, startMs: first.startMs, endMs: segment.endMs,
          sourceStartMs: first.sourceStartMs, sourceEndMs: segment.sourceEndMs,
          durationSeconds: Number((duration / 1000).toFixed(2)), score,
          reason: hits.length ? hits.slice(0, 3).join(", ") : "coherent speech passage",
          signals: hits
        });
      }
    }
    candidates.sort((a,b) => b.score - a.score || a.startMs - b.startMs);
    const chosen = [];
    const limit = Math.min(30, Math.max(3, (Number(goals?.clipCount) || 5) * 3));
    for (const candidate of candidates) {
      const duplicate = chosen.some(item => {
        const intersection = Math.max(0, Math.min(item.endMs, candidate.endMs) - Math.max(item.startMs, candidate.startMs));
        const shorter = Math.min(item.endMs - item.startMs, candidate.endMs - candidate.startMs);
        return shorter > 0 && intersection / shorter > 0.55;
      });
      if (!duplicate) chosen.push(candidate);
      if (chosen.length >= limit) break;
    }
    chosen.sort((a,b) => a.startMs - b.startMs);
    return { schemaVersion: 1, method: "transcript-heuristics-v1", language: transcript.language,
      transcriptSegmentCount: transcript.segmentCount, candidateCount: chosen.length, candidates: chosen,
      createdAt: new Date().toISOString(),
      notice: "Heuristic suggestions based on transcript wording and structure. Review the source video before selecting clips." };
  }
  root.ViralCutHighlights = Object.freeze({ analyze });
})(globalThis);
