# CPU transcription inference path

Phase 5, Step 37

## Purpose

Provide a dependable CPU-only inference path for local speech recognition. CPU inference is the baseline so that a compatible GPU or NPU is an optimization, never a prerequisite.

## Execution contract

The shared orchestrator receives:

- A validated transcription request from Step 35.
- An ordered list of durable, locally stored audio chunk references and their source-timeline start/duration.
- A loaded and checksum-verified model handle from Step 36.
- A platform runtime adapter that explicitly reports CPU inference support.

The runtime must affirm local processing, CPU inference, supported model identity, and requested word-timestamp support. Network-required runtimes are rejected.

## Bounded sequential processing

Chunks are processed sequentially in this first CPU path. This limits peak memory and avoids competing inference tasks on constrained phones. Each call receives one chunk reference, task, language, timestamp preference, and an explicit CPU execution-provider request.

Progress is reported after each completed chunk. Cancellation is checked before and after inference calls. Completed chunk outputs can be persisted by the job worker in a later checkpointing step; this orchestrator does not itself implement durable checkpoint storage.

## Timestamp normalization

Runtime segment and word timestamps are chunk-relative milliseconds. The orchestrator adds each chunk's source start offset and returns source-timeline timestamps. Invalid, unordered, or out-of-range segment timing is rejected. Results are sorted on the source timeline.

Overlapping chunks can produce duplicate text near boundaries. This step preserves the evidence and ordering; a dedicated reconciliation step must handle overlap duplicates without deleting genuine repeated words.

## Resource policy

- CPU-only execution is explicit.
- One chunk is in flight at a time.
- The runtime owns its internal thread count and memory allocation; platform adapters must expose safe limits and avoid oversubscribing small devices.
- No assumption is made that a phone can transcribe a one-hour recording quickly.
- The job worker must be able to pause at chunk boundaries and release model resources under memory pressure.

## Failure behavior

- Unsupported CPU runtime/model: report a compatibility error; do not fall back to a cloud API.
- Invalid or missing chunk: stop before passing malformed input to the runtime.
- Cancellation: stop at the next cancellable boundary and retain prior completed chunk artifacts through the job/checkpoint system.
- Invalid timestamps or oversized transcript: reject the output and surface a recoverable stage error.
- No speech in all chunks: return a no-speech status, never fabricated text.

## Not implemented by this step

The shared module `assets/js/cpu-inference.js` orchestrates calls to an injected CPU runtime. It does not bundle whisper.cpp or another inference engine, load model weights itself, implement native threading, persist checkpoints, or perform actual speech recognition without a concrete runtime adapter.

## Acceptance criteria

1. CPU execution is explicitly selected and validated.
2. Only a matching, loaded local model is used.
3. Chunks are processed sequentially with bounded in-flight work.
4. Segment and word times are mapped to the source timeline.
5. Cancellation and per-chunk progress are supported.
6. Transcript size and segment-count limits are enforced.
7. No network or cloud fallback is possible.
