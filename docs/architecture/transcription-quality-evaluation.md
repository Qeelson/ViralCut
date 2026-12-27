# Reference-based transcription quality evaluation

Phase 5, Step 40

## Purpose

Evaluate transcription output against a reviewed reference transcript using word error rate (WER), character error rate (CER), and optional word-timestamp alignment. This gives the project a repeatable way to compare model versions and execution providers without assuming that faster inference is more accurate.

## Text metrics

`evaluateTranscript` applies explicit normalization (Unicode NFKC, optional lowercasing and punctuation removal), aligns reference and hypothesis words, and reports substitutions, deletions, insertions, matches, WER, CER, and exact-word-match status. WER may exceed 1.0 when insertions are numerous. CER is calculated over normalized Unicode code points with whitespace removed; punctuation normalization for CER is intentionally not silently inherited from the word settings.

## Timestamp metrics

`evaluateWordTimestamps` aligns words monotonically and compares start/end offsets for matching words. It reports matched-word coverage, percentage within the caller's tolerance, mean and p95 absolute boundary error, and word alignment errors. A default tolerance is not imposed: choose one appropriate to the evaluation corpus and intended captioning use.

## Test-corpus requirements

Use human-reviewed transcripts with accurate word timing and record language, accent, recording conditions, speech/noise balance, sample rate, and source duration. Keep a fixed holdout set separate from tuning data. Compare identical audio, model version, quantization, and decoding settings. Report per-language and per-condition results rather than only a pooled average.

## Interpretation and safeguards

WER/CER are evaluation metrics, not a universal pass/fail threshold. Names, numbers, code-switching, dialects, and punctuation can be disproportionately important despite modest aggregate error. Do not silently rewrite the user's transcript based on reference comparison. Poor timestamp alignment should be reported separately from text accuracy.

All evaluation is in-memory and local. The module does not upload audio, reference transcripts, hypotheses, or metrics. No reference corpus or physical-device evaluation is bundled, and this module does not claim that any model has passed accuracy validation.
