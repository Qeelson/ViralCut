# Clip rendering contract

Phase 8, Step 66.

## Purpose

Establish the shared request, capability, and result contract for rendering one selected clip locally on Android or desktop. This is the boundary between an approved edit/reframing plan and a platform-specific encoder.

## API

- `createClipRenderRequest(...)` validates clip boundaries, approved reframing-plan reference, output profile, audio policy, and overwrite policy.
- `validateClipRenderCapabilities(capabilities, request)` checks local execution, container/codecs, output dimensions, frame rate, timestamp preservation, audio/video synchronization, and atomic output publication.
- `validateClipRenderResult(result, request)` checks identity, output artifact, codecs, duration, timestamp and sync verification, source immutability, and checksum.

## Baseline profiles

The contract recognizes MP4 and WebM containers; H.264, VP9, and AV1 video; AAC, Opus, or no audio. Compatibility is adapter-reported, not assumed. The initial default is MP4/H.264/AAC at 1080x1920 with a source-capped frame rate. Dimensions are even-numbered for common encoder requirements.

The MP4/AAC and WebM/Opus combinations are the baseline pairings. Other pairings must be explicitly supported by a future adapter profile rather than silently substituted.

## Timeline and output safety

Clip boundaries are expressed in milliseconds on the original source timeline. The renderer must preserve presentation timestamps, trim at the requested boundaries, maintain audio/video sync, write a new artifact, and publish it only after successful completion and verification. The original file is read-only. Failed or cancelled renders must not appear as completed clips.

## Local execution

The request explicitly forbids network processing and real-time playback dependence. Android and desktop adapters will implement the same contract using platform-appropriate local media engines. No paid API or cloud render service is part of this design.

## Limits

This step defines the contract only. It does not include FFmpeg, MediaCodec, AVFoundation, Media Foundation, an encoder binary, a render worker, or a real export. Actual codec availability, quality, speed, audio sync, and output compatibility require platform tests.

## File

`assets/js/clip-rendering-contract.js`
