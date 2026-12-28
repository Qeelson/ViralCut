# Local semantic transcript context analysis

Phase 6, Step 48

## Purpose

Build context around timestamped transcript segments so later highlight ranking can distinguish a question from its answer, a claim from its explanation, a story setup from its payoff, and an example from an unrelated passage.

This step adds a platform-neutral request, adapter, and result-validation boundary for a locally installed semantic model. It does not bundle a semantic model or pretend that the existing Whisper transcription model performs this task.

## Input and windowing

The caller provides transcript segments that have already been mapped to the original source timeline, plus the exact transcript artifact reference and source fingerprint. The request builder:
- validates every segment and source-time interval;
- groups adjacent segments into bounded context windows;
- overlaps windows so relations crossing a boundary can be considered;
- caps window duration, overlap, and total window count.

Default windows are 90 seconds with 12 seconds of overlap. The host may choose smaller limits for memory-constrained devices. A semantic adapter processes one window at a time by default and reports progress. The source video is never decoded or played by this module.

## Local semantic adapter

A platform host supplies an adapter backed by a separately installed, checksum-verified local model. The adapter must expose:
- a descriptor with model ID, exact version, and SHA-256;
- `getCapabilities()`, declaring local processing, no network requirement, and transcript-context support;
- `analyzeWindow()`, returning a grounded interpretation for one bounded transcript window.

The descriptor is metadata, not proof of installation. The host must resolve it from the trusted model inventory and verify the installed file before constructing the adapter. Network access is explicitly disabled for inference. No model download is initiated by this module.

## Structured context output

For each window, the model returns:
- a concise topic summary and bounded topic labels;
- discourse roles tied to exact transcript segment indexes, such as question, claim, explanation, example, contrast, story setup, story development, story payoff, conclusion, and call to action;
- relations between two distinct transcript segments, such as answers, supports, explains, contrasts, causes, illustrates, resolves, or summarizes;
- confidence values between zero and one;
- short evidence text copied from the corresponding transcript segment.

The validator rejects references to segments outside the current window, duplicate discourse assignments, unsupported labels, unbounded output, mismatched model identity, and claims that factual accuracy or speaker intent have been verified.

## How later highlight ranking can use this

A later ranking stage can use context relations to prefer moments that contain a complete exchange or explanation, and to extend a clip boundary when the answer or payoff occurs just after a strong opening. It can avoid cutting a question away from its answer, a claim away from its supporting explanation, or a story setup away from its resolution.

Context scores must remain separate from hook, audio, and visual scores. They are model interpretations, not calibrated probabilities. The final clip must still be previewed by the user.

## Limitations

Transcript context cannot establish:
- whether a statement is factually true;
- the speaker's actual intention, sarcasm, or emotional delivery;
- visual events or reactions not described in the transcript;
- whether an audience will find a moment interesting.

Transcription errors can produce incorrect summaries and relations. Every relation is therefore grounded to source segment indexes and remains reviewable. Low-confidence or contradictory outputs should be treated as uncertain rather than silently promoted.

## Exports

`assets/js/transcript-context-analysis.js` provides:
- `createTranscriptContextRequest()` for validated, overlapping context windows;
- `validateTranscriptContextAdapter()` for the local model boundary;
- `validateTranscriptContextWindowResult()` for grounded output checks;
- `runLocalTranscriptContextAnalysis()` for sequential, cancellable execution and progress reporting.

## Not completed in Step 48

No semantic model weights, model download/install workflow, Android or desktop adapter, trained inference runtime, candidate reranker, or UI integration is added here. The existing Whisper Base catalogue entry is an ASR model and must not be treated as a semantic context model. A suitable model must be separately researched, licensed, benchmarked, and installed before semantic inference can run on a device.
