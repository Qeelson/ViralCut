# ViralCut source timestamp preservation

Phase 4, Step 33

## Purpose

Keep every extracted audio chunk, transcription segment, sampled video frame, and detected event aligned to the original media timeline. The source timeline is canonical. A timestamp produced relative to a chunk must never be mistaken for a timestamp relative to the full video.

## Timestamp model

Each chunk record carries:

- A durable artifact reference.
- Its source-relative start and end timestamps.
- Its duration and, when applicable, sample rate and sample count.
- The timestamp basis used by the media adapter.

For a chunk beginning at source-relative time (C), a transcription time (t) measured from the start of that chunk maps to:

`sourceTime = sourceStartTime + C + t`

If the decoder reports a non-zero stream start timestamp, preserve that relationship explicitly. Do not silently reset timestamps to zero and lose the offset. Use presentation timestamps where available; sample-index timing is a fallback only when the decoded audio clock is known and continuous.

## Sample-accurate timing

When a timestamp must be derived from PCM sample position:

`timeMs = sampleIndex × 1000 / sampleRateHz`

Use integer sample positions as the authoritative location within a decoded PCM chunk, retaining the sample rate and chunk origin. Avoid repeatedly rounding intermediate values. Convert to milliseconds at the API boundary and retain sufficient precision for alignment.

Resampling changes sample indices and sample rate. The adapter must map the resampled output back to the same source-time interval, accounting for resampler delay/priming samples. Do not assume that output sample index divided by output rate alone recovers source timestamps after trimming or encoder delay.

## Gaps, overlaps, and discontinuities

- Preserve genuine gaps between source chunks; do not concatenate their timestamps as if the source were continuous.
- Preserve intentional overlap between adjacent chunks when used for transcription context.
- When overlapping transcription results are merged, deduplicate using source-time intervals and text/word evidence, not by deleting timestamps.
- Record timestamp discontinuities, missing packets, decoder concealment, and uncertain seek positions as warnings.
- Never silently shift later chunks to hide a gap or error.
- Keep timestamps monotonic within each chunk. Across chunks, validate source start ordering while allowing documented overlaps.

## Transcript alignment

Every transcript segment and word-level timestamp must be mapped back to the original source timeline before highlight scoring or clip selection. Store both the chunk-local time and mapped source time when practical for debugging. A transcript segment that crosses a chunk boundary must be reconciled without losing or duplicating words.

Video frames and scene/motion events already use source-relative presentation timestamps. All later evidence streams must use the same canonical timeline before they are combined.

## Validation and privacy

The shared module `assets/js/timestamp-preservation.js` creates a mapping plan, converts chunk-local times and PCM sample indices, maps transcript intervals, and validates chunk manifests. It checks source identity, ordered chunk starts, duration consistency, sample-rate metadata, and source bounds. It does not rewrite media or perform extraction.

All mapping remains local. The original source remains unchanged, and no external timestamp service is used.

## Not implemented by this step

This step defines timestamp mapping and validation contracts. It does not perform audio chunking, decode audio, run transcription, correct decoder drift, or align real word timestamps. Those require the extraction/transcription adapters and test media with known offsets, non-zero stream starts, variable sample rates, gaps, and overlapping chunks.

## Acceptance criteria

1. Chunk-relative times map deterministically to the original source timeline.
2. PCM sample-index conversion uses the actual sample rate.
3. Transcript intervals map both start and end times without losing chunk offsets.
4. Chunk manifests preserve source start/end, duration, and source identity.
5. Gaps and overlaps remain explicit rather than being silently flattened.
6. Out-of-source timestamps and inconsistent chunk durations are rejected.
7. Original media is never modified and mapping remains local.
