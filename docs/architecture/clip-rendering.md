# Timestamp-based local clip rendering

ViralCut's renderer exposes `ViralCutVideoRenderer.selectFramesForClip(frames, startMs, endMs)` and `renderClip(options)`.

- The selected interval is start-inclusive and end-exclusive.
- Input frames must already be decoded locally and carry source-timeline `timestampMs` values.
- Selected frames retain their original `sourceTimestampMs` and receive clip-relative `timestampMs` values beginning at zero.
- The renderer applies the existing reframe guide using source-timeline timestamps, while encoded output timestamps use the clip-relative timeline.
- `renderClip` currently produces encoded WebCodecs chunks through the existing frame renderer. It does not demux/decode the original file or mux the chunks into a playable MP4/WebM file.

This separation allows the source decoder, audio synchronizer, and container muxer to be connected in later workflow steps. A requested range with no decoded frames fails clearly instead of silently creating an empty clip.

## Audio synchronization

When `renderClip` receives `audio: { blob, metadata }`, it also calls `slicePcmForClip` for the exact same source start/end interval.

- Audio is sliced from interleaved Float32 PCM using sample-frame boundaries derived from the source timestamps and sample rate.
- The returned audio segment starts at clip time zero and records its original source start/end times.
- Channel count and sample rate are preserved. The byte length is checked against the declared Float32 frame count before slicing.
- The optional `onAudioReady` callback receives the local PCM Blob and alignment metadata so a later muxing stage can consume it.

The video and audio are now prepared against the same clip interval, but this step does not yet mux audio into the encoded video. Audio is returned as a separate synchronized PCM segment; final container packaging remains future work.
