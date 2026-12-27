# ViralCut processing modes

Phase 3, Step 24

## Purpose

Provide three explicit processing preference modes that future local workers can interpret consistently. A mode changes requested workload parameters; it does not change device capability or guarantee a particular speed.

## Modes

| Mode | Analysis long side | Frames per batch | Inference concurrency | Model preference |
|---|---:|---:|---:|---|
| Low-resource | 640 px | 2 | 1 | Prefer compact models |
| Balanced | 960 px | 4 | 1 | Standard model selection |
| High-performance | 1280 px | 6 | 2 | Standard model selection |

Render concurrency remains 1 for all modes in this initial contract. Parallel stages remain disabled until measured memory and thermal controls exist.

## Selection and persistence

- User selects a global default in App Settings.
- The default is Balanced.
- Existing app settings are preserved when this field is added.
- Unknown or corrupt values fall back to Balanced.
- Project quality (draft/balanced/high) remains a separate output-quality preference. Processing mode controls resource posture, not export quality.
- Device profiles do not automatically select a performance mode because current browser evidence is not a trustworthy benchmark.

## Runtime guardrails

The future engine must re-check available memory, storage, thermal state, source dimensions/bitrate, model requirements, and platform adapter support before expensive stages. It may lower resolution, batch size, or concurrency regardless of the selected mode. A high-performance selection is never permission to exceed device limits.

These values are starting hints for later worker implementation, not proof that every platform supports the exact parameter or that a particular device can sustain it. The engine must validate and clamp each setting per backend.

## Acceptance checks

1. Exactly three named modes are available and Balanced is the default.
2. Invalid or missing mode IDs resolve to Balanced.
3. Mode configuration is immutable to callers.
4. Mode resolution never approves a workload.
5. Device profile is recorded as context but is not used to auto-select a mode.
6. High-performance allows no more than two inference workers and never enables parallel render stages.
7. Runtime guardrails are mandatory for every mode.
8. Existing project quality settings remain independent.

## Not included

Live adaptive throttling, thermal monitoring, benchmark-driven automatic selection, battery-aware scheduling, or native worker enforcement are future work.
