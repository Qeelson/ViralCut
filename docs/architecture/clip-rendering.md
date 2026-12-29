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

## Caption generation and synchronization

`ViralCutCaptions.buildCaptionTrack(transcription, clipStartMs, clipEndMs, options)` converts the local timestamped Whisper transcript into a caption track for a selected clip.

- Each cue is clipped to the selected source-video interval and retains both source timestamps and clip-relative timestamps.
- Long transcript segments are divided into readable word/character-limited cues. Their timing is distributed proportionally across the original segment interval because Whisper's current transcript is segment-timed, not word-timed.
- Captions use a clip-start time origin, so the first selected moment begins at zero.
- `renderClip` accepts `transcription`, attaches the generated track to its result, and optionally reports it through `onCaptionsReady`.

This creates synchronized caption data, not burned-in text. Caption appearance, user editing, and final rendering into the video are separate later work.


## Caption styling and editing

The caption module provides four style presets: classic, bold, minimal and karaoke-style highlighting. Style configuration validates font family, colours, opacity, outline, vertical position, line count and normalized font size. Karaoke is a visual preset only; the current transcript has segment-level timing, not word-level timing.

The workspace can create an editor for the top-ranked highlight, preview a style sample, edit each cue's text and clip-relative start/end milliseconds, and persist the edits in the local job. Edited source timestamps are recalculated from the clip's source start. Subtitle files can be exported as WebVTT or SRT.

The preview is a style sample, not a live video preview. Subtitle files and style settings are not yet composited into the rendered video. Burned-in caption rendering remains future work.
