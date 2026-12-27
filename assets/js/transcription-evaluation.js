// ViralCut reference-based transcription quality evaluation, Phase 5 Step 40.
// Evaluates a local transcript against a reviewed reference; it never edits output or certifies a model globally.
export const TRANSCRIPTION_EVALUATION_VERSION = 1;
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string";
const finite = value => Number.isFinite(value);

function normalize(text, options = {}) {
  let value = text.normalize("NFKC");
  if (options.lowercase !== false) value = value.toLocaleLowerCase(options.locale || "und");
  if (options.removePunctuation === true) value = value.replace(/[\p{P}\p{S}]/gu, " ");
  return value.trim().split(/\s+/u).filter(Boolean);
}

function editDistance(reference, hypothesis) {
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, i) => i);
  for (let i = 1; i <= reference.length; i++) {
    const current = [i];
    for (let j = 1; j <= hypothesis.length; j++) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (reference[i - 1] === hypothesis[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[hypothesis.length];
}

function alignWords(reference, hypothesis) {
  const rows = reference.length + 1, cols = hypothesis.length + 1;
  const cost = Array.from({ length: rows }, () => Array(cols).fill(0));
  const back = Array.from({ length: rows }, () => Array(cols).fill(""));
  for (let i = 1; i < rows; i++) { cost[i][0] = i; back[i][0] = "deletion"; }
  for (let j = 1; j < cols; j++) { cost[0][j] = j; back[0][j] = "insertion"; }
  for (let i = 1; i < rows; i++) for (let j = 1; j < cols; j++) {
    const same = reference[i - 1] === hypothesis[j - 1];
    const choices = [
      [cost[i - 1][j - 1] + (same ? 0 : 1), same ? "match" : "substitution"],
      [cost[i - 1][j] + 1, "deletion"],
      [cost[i][j - 1] + 1, "insertion"]
    ];
    choices.sort((a, b) => a[0] - b[0]);
    [cost[i][j], back[i][j]] = choices[0];
  }
  let i = reference.length, j = hypothesis.length;
  const counts = { substitutions: 0, deletions: 0, insertions: 0, matches: 0 };
  while (i || j) {
    const op = back[i][j];
    if (op === "match" || op === "substitution") {
      counts[op === "match" ? "matches" : "substitutions"]++; i--; j--;
    } else if (op === "deletion") { counts.deletions++; i--; }
    else if (op === "insertion") { counts.insertions++; j--; }
    else break;
  }
  return counts;
}

export function evaluateTranscript({ referenceText, hypothesisText, options = {} } = {}) {
  if (!isText(referenceText) || !referenceText.trim() || !isText(hypothesisText)) throw new TypeError("Non-empty reference text and a hypothesis string are required.");
  const referenceWords = normalize(referenceText, options);
  const hypothesisWords = normalize(hypothesisText, options);
  if (!referenceWords.length) throw new TypeError("Reference contains no evaluable words after normalization.");
  const counts = alignWords(referenceWords, hypothesisWords);
  const wordErrors = counts.substitutions + counts.deletions + counts.insertions;
  const referenceCharacters = [...referenceText.normalize("NFKC").replace(/\s+/gu, "")];
  const hypothesisCharacters = [...hypothesisText.normalize("NFKC").replace(/\s+/gu, "")];
  const characterErrors = editDistance(referenceCharacters, hypothesisCharacters);
  return Object.freeze({
    evaluationVersion: TRANSCRIPTION_EVALUATION_VERSION,
    wordCount: referenceWords.length,
    hypothesisWordCount: hypothesisWords.length,
    ...counts,
    wordErrorRate: wordErrors / referenceWords.length,
    characterErrorRate: referenceCharacters.length ? characterErrors / referenceCharacters.length : null,
    exactWordMatch: wordErrors === 0,
    normalization: Object.freeze({ lowercase: options.lowercase !== false, removePunctuation: options.removePunctuation === true, unicode: "NFKC" })
  });
}

export function evaluateWordTimestamps({ referenceWords, hypothesisWords, toleranceMs = 250 } = {}) {
  if (!Array.isArray(referenceWords) || !referenceWords.length || !Array.isArray(hypothesisWords)) throw new TypeError("Reference and hypothesis word arrays are required.");
  if (!finite(toleranceMs) || toleranceMs < 0 || toleranceMs > 5000) throw new RangeError("Timestamp tolerance must be between 0 and 5000 ms.");
  const valid = words => words.every(word => isRecord(word) && isText(word.text) && word.text.trim() && finite(word.startMs) && finite(word.endMs) && word.startMs >= 0 && word.endMs > word.startMs);
  if (!valid(referenceWords) || !valid(hypothesisWords)) throw new TypeError("Every word requires text and valid non-negative start/end timestamps.");
  const reference = referenceWords.map(w => w.text.trim().toLocaleLowerCase("und"));
  const hypothesis = hypothesisWords.map(w => w.text.trim().toLocaleLowerCase("und"));
  const counts = alignWords(reference, hypothesis);
  const aligned = [];
  let i = 0, j = 0;
  // Rebuild a simple monotonic alignment for timing comparisons using edit-distance backtracking.
  const rows = reference.length + 1, cols = hypothesis.length + 1;
  const dp = Array.from({ length: rows }, () => Array(cols).fill(0));
  const back = Array.from({ length: rows }, () => "");
  for (let a = 1; a < rows; a++) { dp[a][0] = a; back[a][0] = "d"; }
  for (let b = 1; b < cols; b++) { dp[0][b] = b; back[0][b] = "i"; }
  for (let a = 1; a < rows; a++) for (let b = 1; b < cols; b++) {
    const same = reference[a - 1] === hypothesis[b - 1];
    const choices = [[dp[a - 1][b - 1] + (same ? 0 : 1), same ? "m" : "s"], [dp[a - 1][b] + 1, "d"], [dp[a][b - 1] + 1, "i"]];
    choices.sort((x, y) => x[0] - y[0]); [dp[a][b], back[a][b]] = choices[0];
  }
  i = reference.length; j = hypothesis.length;
  while (i || j) {
    const op = back[i][j];
    if (op === "m" || op === "s") { if (op === "m") aligned.push({ ref: referenceWords[i - 1], hyp: hypothesisWords[j - 1] }); i--; j--; }
    else if (op === "d") i--;
    else if (op === "i") j--;
    else break;
  }
  const errors = aligned.map(pair => Math.max(Math.abs(pair.ref.startMs - pair.hyp.startMs), Math.abs(pair.ref.endMs - pair.hyp.endMs)));
  const withinTolerance = errors.filter(error => error <= toleranceMs).length;
  const meanAbsoluteErrorMs = errors.length ? errors.reduce((sum, value) => sum + value, 0) / errors.length : null;
  return Object.freeze({
    matchedWords: aligned.length, referenceWords: referenceWords.length,
    matchedWordCoverage: aligned.length / referenceWords.length,
    withinTolerance, toleranceMs,
    withinToleranceRate: errors.length ? withinTolerance / errors.length : null,
    meanAbsoluteErrorMs,
    p95AbsoluteErrorMs: errors.length ? [...errors].sort((a, b) => a - b)[Math.ceil(errors.length * 0.95) - 1] : null,
    wordAlignmentErrors: counts.substitutions + counts.deletions + counts.insertions
  });
}
