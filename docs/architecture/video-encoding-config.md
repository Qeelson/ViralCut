# Video encoding configuration

Phase 8, Step 69.

## Purpose

Create a platform-neutral video encoder configuration for a validated render request. Android and desktop adapters can translate this configuration into their native encoder settings while preserving the same output contract.

## API

- `createVideoEncodingConfig({ renderRequest, capabilities, processingMode })` creates a configuration only when the adapter explicitly advertises the requested codec, profile, pixel format, dimensions, and rate-control mode.
- `validateVideoEncodingConfig(config, renderRequest, capabilities)` checks identity, adapter support, bitrate bounds, timestamp policy, and fallback safety.

## Baseline policy

- H.264 uses High profile, VP9 uses Profile 0, and AV1 uses Main profile.
- The baseline pixel format is 8-bit 4:2:0 (`yuv420p`).
- Color output is tagged BT.709 limited range; compatible source metadata should be preserved by the adapter.
- Source presentation timestamps remain authoritative. The adapter must not assume constant-frame-rate input.
- VBR is preferred when advertised; CBR is accepted as a fallback.
- Bitrate is scaled by the selected processing mode, with a bounded peak bitrate.
- Keyframe interval is capped at two seconds.

These are explicit baseline choices, not proof that a device supports a codec/profile or can sustain the requested workload. The adapter capability report must come from the actual native encoder. This module does not probe or initialize encoders.

## Fallback

An adapter may select software encoding when hardware acceleration is unavailable, but it must keep the requested codec and dimensions. Any resolution reduction requires new user approval. There is no silent quality reduction.

## Limits

This module does not encode frames, resample video, convert pixel formats, or verify the resulting file. Actual profile support, color behavior, variable-frame-rate handling, thermal behavior, and output quality require native integration and device testing.

## File

`assets/js/video-encoding-config.js`
