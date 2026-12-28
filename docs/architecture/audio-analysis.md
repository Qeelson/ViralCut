# ViralCut audio quality, silence, and signal analysis

Phase 4, Step 33

## Purpose

Analyze speech-ready PCM audio to identify silence, low-volume sections, clipping, and signal gaps. These measurements can help transcription scheduling and later highlight scoring, but must never be treated as proof that a quiet section is unimportant. This step defines a request and result contract, not a native PCM analyzer.

## Analysis

`assets/js/audio-analysis.js` defines bounded windows (20 ms by default) and computes:
- RMS level in dBFS to estimate average signal energy;
- peak level in dBFS to detect near-full-scale peaks;
- clipped-sample ratio to identify possible digital clipping;
- zero/near-zero sample ratio to identify silent or missing-signal regions.

The default silence threshold is -48 dBFS, low-volume threshold -35 dBFS, and clipping threshold -0.5 dBFS. These are configurable heuristics, not universal definitions of silence or intelligibility. The analyzer must record the thresholds used. A noise floor, distant speaker, whisper, music bed, or quiet speech can be misclassified by fixed thresholds.

A silence region is emitted only when the level remains below the configured threshold for at least the configured minimum duration (250 ms by default). Preserve exact source-relative start and end times.

## How downstream stages may use results

- Transcription may prioritize speech-active windows, but must retain a way to inspect quiet sections and must not permanently skip low-volume speech.
- Highlight detection may use silence as a possible boundary cue, never as the sole reason to select or reject a moment.
- Clip trimming may propose silence removal for user review, but automatic trimming is not part of this stage.
- Clipping and low-volume flags should appear as diagnostics, not silently trigger audio repair.

## Signal integrity

This is read-only analysis. Do not trim, denoise, normalize loudness, apply gain, compress, or modify the source audio. Any future enhancement must create a separate derivative and retain the untouched master. Do not insert fades at analysis-window boundaries. The analyzer must use decoded PCM samples, not browser playback volume or device microphone input.

## Resource and recovery rules

Process PCM in bounded windows and batches. Avoid loading a long recording fully into memory. Persist completed analysis ranges and resume from the first unverified range. All reported timestamps must map to the original source timeline, including the audio stream's non-zero start offset.

## Acceptance criteria

1. Reports RMS, peak, clipped-sample ratio, and silence regions with source-relative timestamps.
2. Uses configurable, recorded thresholds and minimum silence duration.
3. Does not classify low-volume audio as definitely non-speech.
4. Preserves the original audio and performs no trimming or gain changes.
5. Uses bounded local PCM analysis without real-time playback.
6. Rejects malformed, unordered, or out-of-range result timestamps.
7. Produces diagnostics that later stages can consider without treating them as final editorial decisions.

## Not implemented yet

No native PCM window analyzer, silence detector, clipping scanner, platform adapter, or real-audio fixture test is included. The metrics and thresholds must be validated against speech, whispering, music, noisy recordings, and quiet speakers before being used to make automated decisions.
