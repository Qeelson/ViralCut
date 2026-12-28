(function (root) {
  "use strict";
  const CUES = [
    ["story", /\\b(when i|i remember|the day|one time|years ago|my story|we started|the first time)\\b/i, 12],
    ["contrast", /\\b(but|however|instead|although|the truth is|the problem is|on the other hand)\\b/i, 10],
    ["insight", /\\b(the reason|because|what matters|the key|the lesson|here is why|the point is|in other words)\\b/i, 12],
    ["strong claim", /\\b(always|never|everyone|nobody|biggest mistake|changed everything|the most important)\\b/i, 8],
    ["question", /[?]/, 7],
    ["specific detail", /\\b\\d+(?:[.,]\\d+)?%?\\b/i, 5],
    ["emotion", /\\b(excited|afraid|terrible|amazing|surprised|shocked|love|hate|frustrat|incredible|worried)\\w*\\b/i, 7],
    ["takeaway", /\\b(remember|you should|you need to|my advice|the takeaway|here is what)\\b/i, 8],
    ["actionable", /\\b(step one|first,|next,|try this|how to|you can start)\\b/i, 8]
  ];
  function analyze(transcript, goals) {
    if (!transcript || transcript.schemaVersion !== 1 || !Array.isArray(transcript.segments) || !transcript.segments.length) {
      throw new Error("A valid timestamped transcript is required.");
    }
    const range = goals?.durationRangeSeconds || [30, 60];
    const minMs = Math.max(5000, Number(range[0]) * 1000);
    const maxMs = Math.max(minMs, Number(range[1]) * 1000);
    const segments = transcript.segments.filter(segment =>
      Number.isSafeInteger(segment.startMs) && Number.isSafeInteger(segment.endMs) &&
      segment.startMs >= 0 && segment.endMs > segment.startMs &&
      typeof segment.text === "string" && segment.text.trim()
    );
    const candidates = [];
    const strideMs = Math.max(5000, Math.min(15000, Math.floor(minMs / 3)));
    let lastStart = -Infinity;
    for (let startIndex = 0; startIndex < segments.length; startIndex++) {
      const first = segments[startIndex];
      if (first.startMs - lastStart < strideMs) continue;
      let endIndex = startIndex;
      while (endIndex + 1 < segments.length && segments[endIndex + 1].endMs - first.startMs <= maxMs) endIndex++;
      if (segments[endIndex].endMs - first.startMs < minMs) continue;
      const group = segments.slice(startIndex, endIndex + 1);
      const text = group.map(segment => segment.text.trim()).join(" ").replace(/\\s+/g, " ").trim();
      const durationMs = group[group.length - 1].endMs - first.startMs;
      const wordCount = text.split(/\\s+/).filter(Boolean).length;
      if (text.length < 45 || wordCount < 12) continue;
      let score = 25;
      const reasons = [];
      for (const [label, pattern, points] of CUES) {
        if (pattern.test(text)) { score += points; reasons.push(label); }
      }
      if (/[.!?][”’"'\\]]?$/.test(text)) { score += 7; reasons.push("complete thought"); }
      const wordsPerSecond = wordCount / (durationMs / 1000);
      if (wordsPerSecond >= 1.5 && wordsPerSecond <= 4.5) { score += 8; reasons.push("natural speech density"); }
      else if (wordsPerSecond < 0.5) score -= 8;
      if (group.length >= 3) score += 5;
      if (wordCount > 150) score -= 8;
      score = Math.max(0, Math.min(100, Math.round(score)));
      const title = text.split(/[.!?]/)[0].trim().split(/\\s+/).slice(0, 9).join(" ").replace(/[,:;]+$/, "");
      candidates.push({
        startMs: first.startMs,
        endMs: group[group.length - 1].endMs,
        sourceStartMs: Number.isSafeInteger(first.sourceStartMs) ? first.sourceStartMs : (transcript.sourceStartMs || 0) + first.startMs,
        sourceEndMs: Number.isSafeInteger(group[group.length - 1].sourceEndMs) ? group[group.length - 1].sourceEndMs : (transcript.sourceStartMs || 0) + group[group.length - 1].endMs,
        text, title: title || "Transcript highlight", score, reasons
      });
      lastStart = first.startMs;
    }
    candidates.sort((a, b) => b.score - a.score || a.startMs - b.startMs);
    const chosen = [];
    const requestedCount = Math.max(1, Math.min(30, Number(goals?.clipCount) || 5));
    for (const candidate of candidates) {
      const overlaps = chosen.some(item => {
        const intersection = Math.max(0, Math.min(item.endMs, candidate.endMs) - Math.max(item.startMs, candidate.startMs));
        const shorter = Math.min(item.endMs - item.startMs, candidate.endMs - candidate.startMs);
        return shorter > 0 && intersection / shorter > 0.35;
      });
      if (!overlaps) chosen.push(candidate);
      if (chosen.length >= requestedCount) break;
    }
    chosen.sort((a, b) => a.startMs - b.startMs);
    return {
      schemaVersion: 1,
      method: "transcript-heuristics-v1",
      generatedAt: new Date().toISOString(),
      transcriptLanguage: transcript.language,
      candidateCount: candidates.length,
      selectedCount: chosen.length,
      candidates: chosen,
      notice: "Suggestions are ranked from transcript wording and timing only. They are not semantic judgments; review the original video and audio before selecting clips."
    };
  }
  root.ViralCutHighlightAnalysis = Object.freeze({ analyze });
})(globalThis);
