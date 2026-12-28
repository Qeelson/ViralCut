# ViralCut long-audio chunking and timestamp mapping

Phase 4, Step 32

## Purpose

Split long speech-ready audio into bounded, overlapping chunks for local transcription. Chunk boundaries must not lose words, and every recognized timestamp must be convertible back to the original video timeline. This step defines a deterministic chunk plan and validation contract; native audio slicing is not implemented here.

## Chunk plan

`assets/js/audio-chunking.js` accepts a verified local audio artifact, source-relative start time, duration, sample rate, and channel count. Defaults are 30-second chunks with 1.5 seconds of overlap. The overlap provides context when a word or sentence crosses a boundary. Chunk duration and overlap are configurable within strict bounds.

Chunks are aligned to audio sample positions, not arbitrary byte offsets. Each chunk records:
- stable chunk ID and sequence number;
- local start/end and duration;
- corresponding original source start/end timestamps;
- sample start/end positions;
- overlap with the preceding chunk.

The final chunk is shortened to the exact end of the audio. No artificial silence is inserted and no source audio is discarded.

## Timestamp mapping

Transcription timestamps returned relative to a chunk must be mapped to the original source timeline by adding that chunk's `sourceStartMs`. Keep the original chunk-local timestamps as well, so results can be audited. When chunk overlap produces duplicate words or segments, the transcription merge stage must reconcile them using time ranges and text confidence; it must not simply concatenate overlapping transcripts.

The audio stream's non-zero start timestamp is included in every chunk's source mapping. If the audio derivative was resampled, its sample positions map through the derivative's exact sample rate while the source-time offset remains anchored to the original stream timeline.

## Boundary handling

- Use overlap to give the speech model context on both sides of a boundary.
- Do not split or delete samples to make chunks fit.
- Preserve the original audio master and speech derivative.
- Check for click/pop artifacts at slice boundaries; slicing itself should not introduce fades that alter speech timing.
- If a model needs longer context, configure a larger chunk duration within supported limits rather than silently truncating input.
- Empty/silent chunks are recorded as such and not fabricated into speech.

## Resource and recovery rules

Generate and process chunks incrementally. Do not load an entire long recording into memory. Persist verified chunk artifact references and completion checkpoints in the local job record. Cancellation must leave incomplete chunks marked partial. A resumed job should validate existing chunk artifacts and continue from the first missing chunk.

## Acceptance criteria

1. Chunk count and duration are bounded and validated.
2. Chunk boundaries align to sample positions.
3. Overlap is explicit and retained for later transcript reconciliation.
4. Every chunk maps to the original source timeline, including non-zero audio start time.
5. The final chunk ends at the source audio duration.
6. Chunking is local, incremental, and does not modify the source artifact.
7. Invalid, missing, duplicate, or mismatched chunk outputs are rejected.

## Not implemented yet

No native PCM slicing, file writer, click/pop detector, transcription model, overlapping transcript merger, or long-recording fixture test is included. Those must be implemented and tested in the local media/transcription workers.
