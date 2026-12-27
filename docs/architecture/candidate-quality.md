# Candidate quality gate

Phase 6, Step 49

## Purpose

Assess whether constructed highlight candidates meet basic evidence, score, duration, and source-boundary requirements before downstream ranking or selection.

## Checks

- Candidate IDs are present and unique.
- Start and end timestamps are valid and remain within the source duration, allowing only a small configurable boundary tolerance.
- Duration is inside the configured clip limits.
- Score is normalized and meets the configured minimum.
- Evidence references are present and traceable.
- The configured minimum number of evidence dimensions is represented.

The gate returns an eligibility decision and explicit rejection reasons for every input candidate. It does not modify candidates or manufacture replacements.

## Limitations

Thresholds are configurable heuristics and have not been calibrated against a representative evaluation set. Passing this gate does not mean a clip is entertaining, coherent, or publishable. Actual quality depends on trustworthy upstream transcription, audio analysis, scene analysis, and motion analysis. This module performs no media decoding or AI inference.
