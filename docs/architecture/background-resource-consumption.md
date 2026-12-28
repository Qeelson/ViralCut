# ViralCut background resource consumption

Phase 12, Step 117

The shared background resource policy reduces nonessential work while a local job runs outside the foreground:
- Disables preview playback, background animations, speculative prefetch, and duplicate model loads.
- Keeps only the required model resident and releases temporary buffers at work-unit boundaries.
- Limits background work to one job and at most two worker threads under normal conditions.
- Uses slower telemetry and idle polling while backgrounded or inactive.
- Adjusts checkpoint cadence and cooperative yielding under resource pressure.
- Throttles for serious thermal, low-battery, power-saver, or memory pressure, and pauses at a safe boundary under critical conditions.

The policy is attached to new background-processing requests and validated with the job state. Platform hosts must sample real native signals and enforce the returned limits. Browser hints are not live memory or thermal telemetry. This policy does not guarantee that an OS will keep a background process alive.
