# Timestamp-based local clip rendering

ViralCut's renderer exposes `ViralCutVideoRenderer.selectFramesForClip(frames, startMs, endMs)` and `renderClip(options)`.

- The selected interval is start-inclusive and end-exclusive.
- Input frames must already be decoded locally and carry source-timeline `timestampMs` values.
- Selected frames retain their original `sourceTimestampMs` and receive clip-relative `timestampMs` values beginning at zero.
- The renderer applies the existing reframe guide using source-timeline timestamps, while encoded output timestamps use the clip-relative timeline.
- `renderClip` currently produces encoded WebCodecs chunks through the existing frame renderer. It does not demux/decode the original file or mux the chunks into a playable MP4/WebM file.

This separation allows the source decoder, audio synchronizer, and container muxer to be connected in later workflow steps. A requested range with no decoded frames fails clearly instead of silently creating an empty clip.
