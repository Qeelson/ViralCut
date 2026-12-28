# Audio rendering and mux configuration

Phase 8, Step 70.

## Purpose

Define how the local renderer encodes the selected audio stream and muxes it with the rendered video. The shared configuration keeps Android and desktop adapters aligned on codec, sample rate, channels, bitrate, trim boundaries, source timestamps, and synchronization verification.

## API

- `createAudioRenderConfig({ renderRequest, capabilities, sourceAudio, processingMode })` creates an audio encoder and mux configuration only when the adapter advertises the required capabilities.
- `validateAudioRenderConfig(config, renderRequest, capabilities)` verifies the configuration against the request and adapter.
- `validateAudioMuxResult(result, renderRequest, config)` checks the completed output, including measured A/V drift and publication safety.

## Baseline

- MP4 uses AAC-LC; WebM uses Opus.
- 48 kHz is the baseline sample rate. A compatible source rate may be retained when the adapter supports it.
- Output is limited to stereo for the initial baseline.
- The requested audio bitrate is adjusted conservatively by processing mode.
- Audio is trimmed to the exact source interval, without time stretching.
- Source-relative presentation timestamps, initial stream offset, timestamp gaps, and encoder priming/padding must be accounted for.
- Loudness normalization remains off unless the render request explicitly enables it.

## Synchronization

Audio and video use the same original-source presentation-time clock. The mux adapter must preserve the initial audio offset and timestamp discontinuities, then verify the decoded output. The default measured A/V drift tolerance is 40 ms. A result outside that tolerance must not be marked complete or published as a finished clip.

If the render request excludes audio, the configuration explicitly omits the audio encoder track.

## Limits

This module does not decode, encode, resample, normalize, or mux audio. It does not prove a device can encode AAC or Opus. Those operations require native adapters and tests with variable-frame-rate media, non-zero stream start times, encoder delay, and discontinuous timestamps.

## File

`assets/js/audio-render-config.js`
