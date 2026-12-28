(function (root) {
  "use strict";
  const CUES = [
    ["story", /\b(when i|i remember|the day|one time|years ago|my story|we started|the first time)\b/i, 12],
    ["contrast", /\b(but|however|instead|although|the truth is|the problem is|on the other hand)\b/i, 10],
    ["insight", /\b(the reason|because|what matters|the key|the lesson|here is why|the point is|in other words)\b/i, 12],
    ["strong claim", /\b(always|never|everyone|nobody|biggest mistake|changed everything|the most important)\b/i, 8],
    ["question", /[?]/, 7],
    ["specific detail", /\b\d+(?:[.,]\d+)?%?\b/i, 5],
    ["emotion", /\b(excited|afraid|terrible|amazing|surprised|shocked|love|hate|frustrat|incredible|worried)\w*\b/i, 7],
    ["takeaway", /\b(remember|you should|you need to|my advice|the takeaway|here is what)\b/i, 8],
    ["actionable", /\b(step one|first,|next,|try this|how to|you can start)\b/i, 8]
  ];
  const HOOK_CUES = [
    ["direct question", /^(?:why|how|what if|what would you do|have you ever|did you know|are you|do you)\b/i, 18],
    ["counterintuitive opening", /\b(the opposite|not what you think|everyone thinks|most people get this wrong|the truth is|here is the catch)\b/i, 20],
    ["curiosity gap", /\b(the secret|what happened next|the one thing|here is what nobody|you will not believe|the reason might surprise)\b/i, 18],
    ["strong claim", /\b(the biggest|the worst|the best|never do|stop doing|this changed|this is why)\b/i, 15],
    ["specific stakes", /\b\d+(?:[.,]\d+)?%?\b/i, 10],
    ["audience relevance", /\b(if you|for anyone|you need to|you are probably|every creator|most people)\b/i, 10],
    ["conflict or tension", /\b(failed|lost|risk|mistake|problem|danger|wrong|struggle|almost)\b/i, 10]
  ];
  function scoreOpeningHook(text, startMs, endMs) {
    const opening = String(text || "").trim().replace(/\s+/g, " ").slice(0, 320);
    const reasons = [];
    let score = 18;
    for (const [label, pattern, points] of HOOK_CUES) {
      if (pattern.test(opening)) { score += points; reasons.push(label); }
    }
    const filler = /^(?:so yeah|okay so|um[, ]|hello everyone|welcome back|today we are going to talk about|today i want to talk about)\b/i;
    if (filler.test(opening)) { score -= 18; reasons.push("slow or generic introduction"); }
    if (opening.split(/\s+/).length < 5) { score -= 8; reasons.push("too little opening context"); }
    if (/[?!]/.test(opening)) { score += 5; reasons.push("attention-grabbing punctuation"); }
    if (endMs - startMs > 15000) score -= 5;
    return { score: Math.max(0, Math.min(100, Math.round(score))), reasons, text: opening };
  }
  const STORY_CUES = [
    ["personal experience", /\b(i remember|when i was|my first|my experience|we were|i used to|my story)\b/i, 12],
    ["sequence of events", /\b(first|then|after that|later|eventually|the next day|at that point|in the end)\b/i, 12],
    ["turning point", /\b(until|suddenly|but then|that changed|the moment|realized|discovered)\b/i, 14],
    ["stakes or conflict", /\b(failed|lost|risk|problem|struggle|afraid|mistake|challenge|almost)\b/i, 10],
    ["outcome", /\b(so i|which meant|as a result|because of that|in the end|turned out|learned that)\b/i, 14]
  ];
  const EXPLANATION_CUES = [
    ["problem or question", /\b(why|how|problem|question|issue|people ask|wonder)\b/i, 10],
    ["reasoning", /\b(because|the reason|this is why|since|the cause|comes down to)\b/i, 15],
    ["clarification", /\b(which means|in other words|that means|to put it simply|what this means)\b/i, 12],
    ["example", /\b(for example|for instance|imagine|such as|let me explain)\b/i, 10],
    ["conclusion", /\b(therefore|so the point|that is why|the takeaway|which is why|as a result)\b/i, 13]
  ];
  function classifyNarrative(text) {
    const storySignals = [], explanationSignals = [];
    let storyScore = 0, explanationScore = 0;
    for (const [label, pattern, points] of STORY_CUES) if (pattern.test(text)) { storySignals.push(label); storyScore += points; }
    for (const [label, pattern, points] of EXPLANATION_CUES) if (pattern.test(text)) { explanationSignals.push(label); explanationScore += points; }
    const storyCompleteness = Math.min(100, storyScore + (storySignals.length >= 3 ? 12 : 0));
    const explanationCompleteness = Math.min(100, explanationScore + (explanationSignals.length >= 3 ? 12 : 0));
    const type = storyCompleteness >= 25 && storyCompleteness >= explanationCompleteness + 8 ? "story"
      : explanationCompleteness >= 25 && explanationCompleteness >= storyCompleteness + 8 ? "explanation"
      : storyCompleteness >= 25 && explanationCompleteness >= 25 ? "story and explanation" : "unclear";
    const signals = type === "story" ? storySignals : type === "explanation" ? explanationSignals
      : type === "story and explanation" ? [...storySignals, ...explanationSignals] : [];
    return { type, completeness: Math.max(storyCompleteness, explanationCompleteness),
      storyScore: storyCompleteness, explanationScore: explanationCompleteness, signals };
  }
  const EMOTION_CUES = [
    ["joy or excitement", /\b(excited|thrilled|delighted|amazing|wonderful|love this|so happy|can't wait|incredible)\b/i, 14],
    ["fear or anxiety", /\b(afraid|scared|worried|anxious|terrified|nervous|panic|uncertain)\b/i, 13],
    ["anger or frustration", /\b(angry|furious|frustrated|annoyed|outraged|unfair|ridiculous)\b/i, 13],
    ["sadness or disappointment", /\b(sad|heartbroken|disappointed|regret|miss them|devastated|unfortunate)\b/i, 13],
    ["surprise or disbelief", /\b(surprised|shocked|unbelievable|unexpected|never expected|couldn't believe|astonished)\b/i, 15],
    ["tension or conflict", /\b(at risk|danger|threat|struggle|fight|conflict|almost lost|went wrong|crisis)\b/i, 12],
    ["relief or hope", /\b(relieved|finally worked|hopeful|recovered|overcame|made it|there is hope)\b/i, 12],
    ["humor or playfulness", /\b(funny|hilarious|laughed|joke|comedy|ridiculous thing)\b/i, 10],
    ["empathy or vulnerability", /\b(i struggled|i was ashamed|felt alone|hard for me|opened up|honestly scared|i need help)\b/i, 12],
    ["high emphasis", /[!?]{2,}|\b(never ever|absolutely|unbelievable|the worst|the best)\b/i, 7]
  ];
  function analyzeEmotion(text) {
    const signals = [];
    let score = 0;
    for (const [label, pattern, points] of EMOTION_CUES) {
      if (pattern.test(text)) { signals.push(label); score += points; }
    }
    const distinctSignals = signals.length;
    const intensity = Math.min(100, score + (distinctSignals >= 2 ? 8 : 0));
    const level = intensity >= 45 ? "strong" : intensity >= 20 ? "moderate" : "subtle";
    return { score: intensity, level, signals };
  }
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
      const text = group.map(segment => segment.text.trim()).join(" ").replace(/\s+/g, " ").trim();
      const durationMs = group[group.length - 1].endMs - first.startMs;
      const wordCount = text.split(/\s+/).filter(Boolean).length;
      if (text.length < 45 || wordCount < 12) continue;
      let score = 25;
      const reasons = [];
      for (const [label, pattern, points] of CUES) {
        if (pattern.test(text)) { score += points; reasons.push(label); }
      }
      if (/[.!?][”’"'\]]?$/.test(text)) { score += 7; reasons.push("complete thought"); }
      const wordsPerSecond = wordCount / (durationMs / 1000);
      if (wordsPerSecond >= 1.5 && wordsPerSecond <= 4.5) { score += 8; reasons.push("natural speech density"); }
      else if (wordsPerSecond < 0.5) score -= 8;
      if (group.length >= 3) score += 5;
      if (wordCount > 150) score -= 8;
      score = Math.max(0, Math.min(100, Math.round(score)));
      const title = text.split(/[.!?]/)[0].trim().split(/\s+/).slice(0, 9).join(" ").replace(/[,:;]+$/, "");
      const narrative = classifyNarrative(text);
      const openingSegments = group.filter(segment => segment.startMs < first.startMs + 12000);
      const openingText = openingSegments.map(segment => segment.text.trim()).join(" ");
      const hook = scoreOpeningHook(openingText, first.startMs, Math.min(group[group.length - 1].endMs, first.startMs + 12000));
      const emotion = analyzeEmotion(text);
      const baseScore = score;
      const pacingScore = wordsPerSecond >= 1.5 && wordsPerSecond <= 4.5 ? 90
        : wordsPerSecond >= 0.8 && wordsPerSecond <= 5.5 ? 65 : 35;
      const narrativeScore = narrative.type === "unclear" ? 0 : narrative.completeness;
      const scoreBreakdown = {
        transcriptSignals: baseScore,
        openingHook: hook.score,
        storyOrExplanation: narrativeScore,
        emotionalEngagement: emotion.score,
        pacingAndCompleteness: Math.min(100, pacingScore + (/[.!?][”’"'\\]]?$/.test(text) ? 10 : 0)),
        weights: { transcriptSignals: 45, openingHook: 20, storyOrExplanation: 15, emotionalEngagement: 10, pacingAndCompleteness: 10 }
      };
      score = Math.round(
        scoreBreakdown.transcriptSignals * 0.45 +
        scoreBreakdown.openingHook * 0.20 +
        scoreBreakdown.storyOrExplanation * 0.15 +
        scoreBreakdown.emotionalEngagement * 0.10 +
        scoreBreakdown.pacingAndCompleteness * 0.10
      );
      scoreBreakdown.finalScore = score;
      if (narrative.type !== "unclear") reasons.push(narrative.type + " structure");
      if (emotion.score >= 20) reasons.push("emotional or engaging content");
      reasons.push("combined multi-signal ranking");
      candidates.push({
        startMs: first.startMs,
        endMs: group[group.length - 1].endMs,
        sourceStartMs: Number.isSafeInteger(first.sourceStartMs) ? first.sourceStartMs : (transcript.sourceStartMs || 0) + first.startMs,
        sourceEndMs: Number.isSafeInteger(group[group.length - 1].sourceEndMs) ? group[group.length - 1].sourceEndMs : (transcript.sourceStartMs || 0) + group[group.length - 1].endMs,
        text, title: title || "Transcript highlight", score, reasons,
        hookScore: hook.score, hookReasons: hook.reasons, hookText: hook.text,
        hookStartMs: first.startMs, hookEndMs: Math.min(group[group.length - 1].endMs, first.startMs + 12000), narrative, emotion, scoreBreakdown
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
    const emotionalMoments = chosen.filter(item => item.emotion && item.emotion.score >= 20)
      .sort((a, b) => b.emotion.score - a.emotion.score || b.score - a.score)
      .slice(0, 10)
      .map(item => ({ startMs: item.startMs, endMs: item.endMs, sourceStartMs: item.sourceStartMs,
        sourceEndMs: item.sourceEndMs, text: item.text, title: item.title,
        score: item.emotion.score, level: item.emotion.level, signals: item.emotion.signals }));
    const hooks = chosen.filter(item => item.hookScore >= 40)
      .sort((a, b) => b.hookScore - a.hookScore || a.startMs - b.startMs)
      .slice(0, 10)
      .map(item => ({ startMs: item.hookStartMs, endMs: item.hookEndMs,
        sourceStartMs: item.sourceStartMs, sourceEndMs: item.sourceStartMs + (item.hookEndMs - item.startMs),
        text: item.hookText, score: item.hookScore, reasons: item.hookReasons }));
    return {
      schemaVersion: 1,
      method: "transcript-heuristics-v1",
      rankingVersion: "weighted-multisignal-v1",
      rankingWeights: { transcriptSignals: 45, openingHook: 20, storyOrExplanation: 15, emotionalEngagement: 10, pacingAndCompleteness: 10 },
      generatedAt: new Date().toISOString(),
      transcriptLanguage: transcript.language,
      candidateCount: candidates.length,
      selectedCount: chosen.length,
      candidates: chosen,
      hooks,
      hookCount: hooks.length,
      emotionalMoments,
      emotionalMomentCount: emotionalMoments.length,
      notice: "Suggestions are ranked from transcript wording and timing only. They are not semantic judgments; review the original video and audio before selecting clips."
    };
  }
  root.ViralCutHighlightAnalysis = Object.freeze({ analyze });
})(globalThis);
