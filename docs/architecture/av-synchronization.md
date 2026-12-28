# ViralCut audio/video synchronization

Phase 4, Step 31

## Purpose

Keep selected audio and video aligned to the same source-media timeline. This is essential for transcription timestamps, visual context around spoken words, highlight boundaries, and final clip rendering. This step defines a shared synchronization plan and result validator; it does not implement decoding, muxing, or drift correction.

## Common timeline

`assets/js/av-sync.js` receives verified audio extraction metadata and a completed video-index artifact. Each stream must report its source presentation start time, duration, and confirmation that timestamps were preserved.

The plan defines the common origin as the earliest selected stream presentation timestamp. It computes each stream's offset from that origin and the actual overlapping interval. A stream that starts later remains offset; it must not be silently shifted to zero. If streams have no overlap, the plan records that condition rather than fabricating synchronized media.

## Timestamp rules

- Preserve original PTS/DTS and each stream's time base in native artifacts.
- Convert timestamps to a common millisecond timeline only as a normalized comparison view; retain original rational/time-base values for exact seeking and rendering.
- Do not infer timestamps from average FPS or frame number.
- Respect variable-frame-rate presentation timestamps.
- Preserve edit lists, non-zero start times, timestamp gaps, discontinuities, and stream offsets.
- Audio resampling for speech recognition must not reset its source-time mapping. Every speech chunk must map back to the original source timeline.
- Do not stretch, duplicate, drop, or shift media merely to make durations match. Any future correction must be an explicit, measured edit decision.

## Drift and duration differences

The plan sets a default maximum measured A/V drift tolerance of 40 ms and a separate duration-difference review threshold. These are validation thresholds, not a promise that every source can be synchronized to that precision. The adapter must measure using timestamps and report the method and observed drift. A result outside tolerance is rejected for downstream synchronized use and surfaced as an actionable error.

Audio/video durations can legitimately differ because of encoder delay, padding, edit lists, trailing audio, or truncated streams. Differences are warnings for review; they are not automatically corrected by stretching either stream.

## Capability requirements

An adapter must confirm local processing, source timestamp preservation, common-timeline alignment, variable-frame-rate support, and no real-time playback dependency. Browser playback synchronization is not a substitute for native stream timestamp handling.

## Recovery and privacy

Synchronization metadata is local job data. Keep the source unchanged. If timestamp metadata is missing or contradictory, mark the job unsupported or requiring review rather than guessing. Preserve verified audio and video artifacts so the job can resume without repeating completed extraction.

## Acceptance criteria

1. Audio and video use one explicitly defined source timeline.
2. Non-zero stream start offsets are preserved and represented.
3. Variable-frame-rate timestamps are not reconstructed from average FPS.
4. Overlap and duration differences are measured, not hidden.
5. Excessive measured drift is rejected against the configured tolerance.
6. No time-stretching or silent timestamp shifting is used to force alignment.
7. The contract remains local-only and leaves the original source unchanged.

## Not implemented yet

No native timestamp reconciliation, audio/video muxer, drift measurement engine, stream decoder, or real-media synchronization test is included. These are required before the synchronization contract is operational.
