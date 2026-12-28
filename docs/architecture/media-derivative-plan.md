# Thumbnail, preview, and proxy generation plan

Phase 8, Step 73.

## API

- `createMediaDerivativePlan(...)` plans derivative tasks for approved source clip intervals.
- `validateMediaDerivativePlan(plan)` checks clip boundaries, unique task identities, and safe execution constraints.
- `validateMediaDerivativeResult(result, plan)` checks completed artifacts against the plan before they can be published.

## Derivative types

- **Thumbnail set:** bounded, evenly spaced frame timestamps per clip, including a poster candidate. The plan caps each set at 12 frames and uses WebP outputs.
- **Review preview:** a lower-resolution, source-timestamped preview intended for review and editing, not final delivery.
- **Editing proxy:** optional, lower-resolution and lower-bitrate derivative. Proxy creation is opt-in and proxy files must never be used as final exports.

## Safety and resource policy

- Clip intervals must be approved, unique, and within the inspected source duration.
- Tasks are ordered and serial to reduce memory and thermal pressure.
- Outputs go to a separate managed directory, require storage reservation and verification, and may not overwrite existing artifacts.
- A proxy may be deleted after final export. The original source remains unchanged.
- All work is local. The plan requires no real-time playback.

## Limits

This is a task plan and result validator only. It does not seek/decode frames, create thumbnails, transcode previews or proxies, reserve storage, persist checkpoints, or write files. Native Android and desktop media adapters must execute these tasks and report checksums and verified artifact references. Actual preview playback and device performance remain untested.

## File

`assets/js/media-derivative-plan.js`
