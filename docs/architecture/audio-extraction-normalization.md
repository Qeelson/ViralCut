# ViralCut audio extraction and normalization

Phase 4, Step 28

## Purpose

Define the shared local audio pipeline after source inspection and audio-track selection. The pipeline must work independently of playback speed and must never use browser playback capture as its production extraction method. This step adds a versioned plan and validators, not a decoder or resampler implementation.

## Processing sequence

1. Resolve the durable platform-managed source reference and use the selected original audio stream index from the inspection report.
2. Demux and decode that stream directly from the source timeline through the platform media adapter.
3. Write a lossless local audio master in the requested format, preserving the source channel count/layout and source-relative timestamps.
4. If speech recognition is requested, derive a separate speech-ready PCM WAV from the master or decoded samples.
5. Resample only when the source sample rate differs from the model's required rate. The initial speech target is 16 kHz, mono, signed 16-bit PCM.
6. Downmix to mono only for the speech derivative. Keep the master multichannel where the source contains multiple channels.
7. Do not apply automatic loudness normalization, compression, noise removal, or gain changes in this extraction stage. Those can alter evidence and belong in separately specified processing stages if needed.
8. Verify artifact readability, sample rate, channel count, duration, timestamp alignment, and that the original source remains unchanged.
9. Store verified artifact references and a recoverable checkpoint in the local job record.

## Master and speech derivative

The master is the preservation copy. It uses the requested lossless intermediate format, retains source channel layout, and has zero gain change.

The speech derivative is optimized for the local speech model, not intended as the final user-facing audio. Its initial target is WAV signed 16-bit PCM at 16 kHz mono. A future model adapter may request another target, but the model requirement must be explicit rather than guessed.

Channel downmixing must use a documented channel map and avoid clipping. If the source has an unusual layout or unsupported channel configuration, the adapter must report the limitation rather than silently discard channels. The master remains available for reprocessing.

## Timing and long recordings

- Preserve source-relative timestamps and account for non-zero stream start times.
- Do not silently trim leading silence, trailing silence, or quiet speech.
- Preserve duration and report any known timestamp gaps or discontinuities.
- Process with bounded buffers and write incrementally to managed local storage.
- Long recordings must not be truncated to fit memory. Chunking and overlap for transcription are specified by the transcription stage.
- Cancellation and interruption must leave incomplete artifacts marked partial, never completed.

## Loudness and signal integrity

Sample-rate conversion, sample-format conversion, and channel mapping are technical normalization. They are not loudness normalization.

This stage applies no automatic gain, peak normalization, loudness targeting, compression, denoising, or voice enhancement. A later optional enhancement stage must produce a separate derivative, retain the untouched master, document its settings, and avoid presenting altered audio as original.

## Shared implementation

- assets/js/audio-pipeline.js defines a versioned audio plan, capability checks, and result validation.
- The selected stream index must exist in the matching inspection report.
- Adapter capability checks must confirm local processing, no real-time playback requirement, output format support, and any required resampling/channel-mixing support.
- Result validation requires matching job/request IDs, a master artifact, a speech artifact when requested, valid metadata, preserved timestamps, and an unmodified source.

## Platform adapter responsibilities

The Android adapter may use platform demux/decode APIs and app-managed content URI permissions. Desktop adapters may use a packaged, licence-reviewed media engine or native platform frameworks. All adapters must expose the same normalized result and must be tested with real fixtures before being marked supported.

## Not implemented by this step

This contract does not yet decode audio, resample samples, downmix channels, write WAV/FLAC files, provide an Android foreground worker, package FFmpeg, or connect a transcription model. Those require native media adapters and runtime tests.

## Acceptance criteria

1. A plan cannot be created without a matching inspection report and an existing selected audio stream.
2. The plan distinguishes a preservation master from a speech-ready derivative.
3. Speech output defaults to 16 kHz mono signed 16-bit PCM.
4. Resampling is requested only when needed; channel downmix applies only to the speech derivative.
5. No loudness/gain processing is silently applied during extraction.
6. Capability validation rejects remote or real-time-playback extraction paths.
7. Result validation requires verified artifact references, matching identifiers, timestamp preservation, and an unchanged source.
