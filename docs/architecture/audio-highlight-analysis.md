# Audio-based highlight evidence

Phase 6, Step 50

## Purpose

`assets/js/audio-highlight-analyzer.js` adds measured PCM audio evidence to existing transcript-derived highlight candidates. It uses the Phase 4 audio-analysis output and does not decode, play, or modify audio itself.

## Inputs and trust boundary

The caller must resolve the audio-analysis request/result and transcript candidates from the trusted local artifact store. The audio result is checked with `validateAudioAnalysisResult()`. Job identity, audio duration, source offset, and source timeline bounds are checked before analysis. The audio artifact reference remains an opaque local reference.

The audio analysis request's `sourceStartTimeMs` maps audio-relative windows and silence regions back to the original video timeline. Candidates outside analyzed audio coverage receive no fabricated audio score.

## Signals

For each candidate interval, the analyzer measures:
- fraction of windows above the configured silence threshold;
- average RMS relative to the recording's median RMS baseline;
- peak contrast relative to that baseline;
- nearby silence boundaries as a weak transition cue;
- clipped-sample ratio as a penalty/quality caution.

The bounded composite becomes the candidate's `audio_energy` signal. Window-level evidence includes exact source-time overlap and measured RMS, peak, and clipping ratio. The transcript candidate's original timestamps and transcript evidence are preserved.

## Editorial safeguards

Audio energy is not a proxy for excitement, emotion, intelligibility, humor, or virality. Loud music or noise can score highly; quiet but important speech can score lower. Silence is never used alone to reject a candidate. Clipping reduces the score but does not automatically discard a moment. No automatic trimming, normalization, denoising, or speech removal occurs.

This step enriches existing transcript candidates; it does not independently infer meaning or generate new semantic highlights from sound alone. The ranking stage can consume `audio_energy` using its available-signal weighting.

## Example

```js
import { analyzeAudioHighlightEvidence } from "./audio-highlight-analyzer.js";

const result = analyzeAudioHighlightEvidence({
  highlightRequest,
  audioAnalysisRequest,
  audioAnalysisResult,
  transcriptCandidates: transcriptResult.candidates
});
```

All supplied artifacts must already be verified and locally resolved by the platform host.

## Not implemented

No native PCM analyzer, waveform event classifier, speech/music classifier, emotion detector, or audio model is added. Phase 4 Step 33 remains a contract and requires a real platform PCM adapter and fixture testing before this feature can run on actual media.

## Acceptance criteria

1. Validates the audio analysis result before use.
2. Maps audio-relative windows through the audio stream's source start offset.
3. Adds only measured, overlapping audio evidence.
4. Preserves transcript candidates and original source timestamps.
5. Does not interpret loudness as emotion or guarantee quality/virality.
6. Keeps quiet speech and silence boundaries as weak evidence only.
7. Uses no network, realtime playback, or source modification.
