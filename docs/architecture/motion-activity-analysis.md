# ViralCut motion and activity analysis

Phase 4, Step 32

## Purpose

Measure visual movement and activity across the timestamped frame samples from Step 30. This supplies useful evidence for later highlight ranking, such as a sustained action, a sudden movement, or a change in activity level. Motion alone does not establish that a moment is meaningful, entertaining, or worth clipping.

## Inputs and outputs

The input is a verified local frame manifest with source-relative presentation timestamps and image artifact references. A scene-boundary manifest from Step 31 may also be supplied so transition spikes can be treated separately from sustained movement.

The output contains:

- Ordered per-sample records with timestamp, normalized activity score (0–1), and a coarse motion class: global, local, mixed, or uncertain.
- Ordered activity segments with start/end timestamps and mean normalized score.
- References to the exact frame manifest and, when used, scene manifest.
- Warnings and uncertainty metadata where the footage or sampling density is insufficient.

The adapter must not claim that a score identifies a person, gesture, sport, emotion, or semantic action. Those require separate validated models.

## Analysis methods

- **Frame difference:** compare adjacent downscaled frames after consistent orientation and color normalization. This is a low-cost baseline, but camera movement, flashes, compression noise, and cuts can inflate scores.
- **Optical flow:** estimate apparent pixel movement between adjacent frames. It can provide richer motion direction/magnitude evidence but costs more CPU/GPU and may be unreliable on low-texture, blurred, or heavily compressed footage.
- **Combined:** combine normalized frame-difference and optical-flow evidence with documented weights. This is the initial shared default; weights must be calibrated against representative footage rather than assumed optimal.

The plan's default activity threshold of 0.12 is a starting value only. Score distributions vary with frame interval, resolution, camera movement, content, and codec. Do not interpret it as a universal definition of activity.

## Avoiding misleading results

- Preserve actual presentation timestamps; never infer time from a nominal frame rate.
- Use a short configurable smoothing window to reduce isolated noisy spikes without erasing brief genuine actions.
- Use scene boundaries to avoid treating a hard cut as sustained movement.
- Where possible, separate global camera motion from local movement. If the adapter cannot distinguish them reliably, label the result mixed or uncertain.
- A static camera can capture important speech or a meaningful event with little motion. Low motion must never disqualify a candidate by itself.
- High motion may be camera shake, a transition, or irrelevant activity. It must not automatically become a highlight.
- Sparse samples can miss brief events. Report this limitation instead of fabricating precise start/end times.

## Resource and privacy controls

Process downscaled frame artifacts in bounded batches. Enforce sample and segment limits, release image buffers promptly, support cancellation/checkpointing, and write results incrementally to local managed storage. Do not decode the entire source video into memory, play it in real time, upload frames, or call paid cloud services. The original video remains unchanged.

## Adapter requirements

The adapter must confirm local processing, frame-manifest input, bounded memory, support for the selected method, and no real-time playback dependency. If a scene manifest is supplied, it must confirm that it can consume it. Result validation checks ordered timestamps, normalized scores, segment bounds, manifest identity, and source immutability.

## Relationship to highlight ranking

Motion/activity is one evidence stream alongside transcript meaning, audio cues, scene structure, and user settings. It must not independently decide clip quality or fill a requested clip count. Later ranking should explain which signals contributed and permit fewer clips when the source does not contain enough strong moments.

## Not implemented by this step

This step adds a shared plan, deterministic score classifier, capability checks, and result validator. It does not implement pixel comparison, optical flow, a trained action-recognition model, native frame decoding, or a running worker. No performance or accuracy claim is made until real algorithms are connected and tested against varied local video fixtures on each platform.

## Acceptance criteria

1. A plan requires job/request IDs and a durable frame-manifest reference.
2. Optional scene-manifest identity is validated.
3. Method, threshold, smoothing window, and resource limits are bounded.
4. Capability checks require local, bounded-memory, non-real-time processing.
5. Result validation checks identifiers, manifest references, ordered samples, normalized scores, activity segment bounds, and source immutability.
6. Documentation distinguishes visual activity from semantic importance and highlight quality.
