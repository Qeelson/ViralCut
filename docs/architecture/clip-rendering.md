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


## Individual clip file packaging

The renderer now exposes `ViralCutVideoRenderer.muxWebM(chunks, metadata)` and the `renderClip({ outputFormat: "webm", ... })` path.

- WebM export uses the browser's local WebCodecs VP9 encoder configuration and packages the encoded video frames into an EBML/WebM container.
- The muxer writes video track dimensions, codec identification, frame timing metadata and timestamped clusters. It rejects empty frame sets, invalid timestamps and unsupported codecs.
- The returned `video.blob` is a playable-file candidate with MIME type `video/webm`; callers can save it locally using a Blob URL.
- This initial export is video-only. The synchronized PCM segment and caption track remain separate outputs. Audio encoding/muxing and burned-in captions are not included.
- MP4 muxing is not implemented. If VP9 encoding is unavailable, WebM export fails with a capability error instead of silently selecting H.264 or producing a mislabeled file.

The workspace does not yet connect its source-file demux/decode pipeline to this export API or expose a finished per-highlight download action. Full import-to-export integration is a separate workflow task. Tests are guardrails in source; no browser/device export test has been run.


## MP4 source-video indexing foundation

The local media worker now inspects the MP4 video track's sample description, sample sizes, chunk offsets, sample-to-chunk mapping and decode-time table. It reports the video codec identifier, sample count, encoded byte total, media timescale and duration, with bounds checks for truncated tables, excessive sample counts and unsafe 64-bit offsets. The index is attached to the existing media-inspection result as `tracks.videoIndex`.

This is indexing metadata only. It does not yet extract compressed video samples, parse codec configuration records, decode frames with `VideoDecoder`, or connect source frames to `renderClip`. Composition offsets and sync-sample metadata are not yet applied. The end-to-end download action therefore remains unavailable.


## Compressed MP4 video sample extraction

The local worker can now extract the compressed samples from the MP4 video track. It reads the sample-size, chunk-offset, sample-to-chunk, decode-time and optional sync-sample tables, checks each byte range against the source file, and stores the concatenated payload plus per-sample sizes, decode timestamps, durations and keyframe flags in the local media record. Extraction is limited to MP4/MOV layouts understood by the current parser and 256 MiB of compressed video payload. The workspace exposes an explicit **Extract video samples** action and reports progress.

This does not decode frames yet. The sample index now reads the optional MP4 `ctts` composition-time-offset table (versions 0 and 1), preserving decode-order sample extraction while recording both decode and presentation timestamps. This supports timestamp mapping for reordered frames, but does not itself implement frame reordering or decoding. The worker now parses the AVC/H.264 `avcC` decoder configuration for `avc1` and `avc3` sample entries, including codec profile string, dimensions, SPS/PPS counts, and NAL length size. Other video codecs still need their own configuration parsers. This metadata is saved alongside the extracted sample payload. Unsupported codecs or layouts must be reported rather than passed to the renderer. The next stage must decode from a preceding sync sample, let the decoder emit frames in presentation order, map those frames onto the source presentation timeline, then feed selected frames to the renderer.


## Local AVC frame decoding foundation

The video renderer now exposes `decodeMp4VideoSamples(saved, startMs, endMs, options)`. It accepts the locally stored concatenated MP4 sample payload, sample sizes, presentation timestamps, decode timestamps, durations, sync-sample flags and parsed AVC decoder configuration. It selects the nearest preceding sync sample, checks WebCodecs decoder support, submits compressed samples in decode order as `EncodedVideoChunk` objects, and returns decoded `VideoFrame` objects ordered by presentation timestamp for the requested interval. Frames outside the requested interval are closed immediately, and returned frames must be closed by the caller after rendering.

This is an API foundation, not yet a connected workspace export action. It currently supports AVC/H.264 configurations parsed from `avc1` and `avc3` entries only. The decode window currently uses a ten-second decode-time margin after the clip end to allow reordered output; unusual long-GOP or high-reordering files may need a more robust end boundary. The app persists decode and composition timestamps with extracted samples. No MP4 audio/video muxing, caption burn-in, or per-highlight download action is added by this change.


## Selected-highlight export connection

The workspace now displays an `Export this clip (WebM)` action under each ranked transcript highlight. The action loads the locally saved video sample payload and its AVC configuration/timing metadata, decodes the selected source interval through `decodeMp4VideoSamples`, passes presentation-ordered frames and the saved automatic crop plan to `renderClip`, muxes the encoded video-only chunks into WebM, and triggers a local browser download. Decoded VideoFrames are closed after rendering, including when export fails.

This is an initial connected export path for supported AVC MP4/MOV sources and browsers with compatible WebCodecs decoding and VP9 encoding. It requires the user to extract video samples first. The output is silent video only: extracted audio is not muxed, captions are not burned in, and MP4 output is not supported. The browser may suspend or terminate long exports, and no persistent background export queue is connected yet. Treat the feature as implementation in progress until tested against real files and devices.


## Local Opus audio encoding foundation

The video renderer now exposes `encodePcmToOpus(pcmBlob, pcmMetadata, options)`. It validates interleaved Float32 PCM, supports mono and stereo, linearly resamples to 48 kHz, and encodes 20 ms packets with WebCodecs `AudioEncoder` using Opus. The result contains timestamped encoded audio chunks and encoding metadata. It supports progress callbacks and AbortSignal cancellation.

This is not yet muxed into the exported WebM. The WebM muxer currently writes a video track only, and the workspace export action has not yet connected the extracted PCM to this encoder. The next integration step must add a valid Opus audio track and interleave its timestamped blocks with video blocks in the WebM container. Browser support for WebCodecs Opus encoding varies.


## Synchronized Opus audio in WebM exports

The selected-highlight export path now passes saved local PCM audio into `renderClip`. The renderer slices PCM to the exact clip source interval, encodes it as 48 kHz mono or stereo Opus with WebCodecs, then muxes the timestamped Opus packets alongside VP9 video packets in a WebM file. The WebM includes an Opus audio track, OpusHead codec private data, channel count, 48 kHz sampling metadata, codec delay and seek preroll. Audio and video blocks share the same cluster timeline. The workspace reports whether the exported file includes Opus audio.

If local PCM has not been decoded and saved, export remains video-only and says so. Captions are still returned as a separate synchronized caption track; they are not burned into the video or muxed as subtitles. WebCodecs Opus support varies by browser. This implementation has not been runtime-tested against real MP4 files or media players, so container playback and A/V synchronization remain unverified.


## Burned-in caption rendering

The WebM clip renderer now draws the active timed caption cue onto each output frame before encoding. It wraps text to the configured line limit and applies the saved font family, size, text colour, outline, background opacity/colour, uppercase setting and top/centre/bottom placement. The export action passes the saved caption-editor track when its source interval matches the selected highlight, preserving edited cue text and timing; otherwise it builds a fresh track from the local transcription and applies the saved style preset. Captions are therefore burned into the video pixels rather than only supplied as a separate subtitle file. WebVTT and SRT downloads remain available separately.

This remains a source-level implementation. Rendering, font availability, subtitle timing, readability across aspect ratios, and actual player playback have not been tested on devices. The current caption cue timing is estimated from Whisper segment durations rather than word-level alignment.


## Highlight export cancellation

The workspace now provides a Cancel export action while a highlight is being exported. An AbortController is passed through local AVC decoding, VP9 video encoding and Opus audio encoding. The decoder and encoders check cancellation while processing and while waiting for codec queues to drain. The workspace releases decoded VideoFrames in the export cleanup path and reports when an export was cancelled. Cancellation is cooperative: a browser codec operation already executing may take time to return control, and this does not create a persistent background job.


## Clip export reliability corrections

The export renderer now avoids a duplicate captions declaration in renderClip, which previously caused a JavaScript parse error and prevented the renderer module from loading. The AVC decoder's decode-queue wait now uses both resolve and reject callbacks, rejects immediately on cancellation, and propagates decoder errors instead of referencing an undefined reject function. Source guardrails cover both regressions. These are source-level corrections only; browser playback and device export remain unverified.


## WebM video codec fallback

WebM export now prefers VP9 but also checks VP8 when the browser does not support the configured VP9 encoder. Both codecs are packaged with their matching WebM video track identifier. This broadens browser encoder compatibility without changing the exported container format. Actual codec support and playback still require browser/device testing.


## Caption export status metadata and workspace messaging

The `renderClip` result now identifies caption output as `burned-in-video-frames`, matching the renderer behavior: active caption cues are drawn onto each encoded frame. The caption editor explains that its preview is a style sample and that matching captions are included in exported clips. This clarifies the distinction between the editor's static style preview and the actual exported video. It does not imply that captions are burned into clips when no matching transcript or edited caption track is available.


## Per-clip export quality

Each suggested highlight now offers three local WebM video quality choices: Smaller file (economy), Balanced (default), and Higher quality. The selected choice maps to a bitrate target derived from the chosen output dimensions and 30 fps, then clamped to the renderer's existing 250 kbps to 30 Mbps safety range. The renderer reports the configured bitrate with its encoding summary. Higher bitrate can increase file size, processing time, memory pressure and heat; the final result remains dependent on browser codec support and source quality. These are bitrate targets, not guaranteed visual-quality levels, and have not been benchmarked on devices.


## Export codec and bitrate reporting

The exported WebM metadata now carries the actual selected video encoder codec and configured bitrate target. The workspace completion status identifies VP9 or VP8 and reports the target in kbps, alongside file size, audio inclusion and burned-in caption count. This makes codec fallback and quality selection visible rather than implying the preferred codec was always used. The bitrate is the encoder configuration target, not a measured average bitrate or a promise of visual quality.


## Optional original audio per clip

Each highlight export now includes an enabled-by-default “Include original audio” checkbox. When checked, the export uses the locally decoded PCM audio, slices it to the selected clip interval, encodes it to Opus and muxes it into WebM. When unchecked, the renderer omits the audio track. If audio is requested but local PCM is unavailable, export continues as video-only and reports that limitation. No external audio service is used.


## Optional caption burn-in per clip

Each highlight export now includes an enabled-by-default “Burn captions into video” checkbox. When selected, the export uses the saved edited caption track when it matches the clip interval, otherwise it builds captions from the job transcript. When unchecked, neither saved caption cues nor transcript-generated captions are passed to the renderer. The subtitle editing and SRT/WebVTT export features remain separate.


## Highlight export controls rendering correction

The highlight list now renders its candidate markup with a single array join, and the optional caption checkbox correctly interpolates its disabled state while an export is running. This prevents the highlight list renderer from failing on the duplicate join and keeps the caption checkbox available to the export action. Source guardrails were added; browser UI tests were not run.


## Original-audio export readiness

The highlight list checks whether the source media has a saved Float32 PCM Blob and matching PCM metadata. The “Include original audio” option is disabled and explains “Original audio unavailable · decode audio first” until those local audio assets exist. This makes the video-only fallback visible before export rather than only after the file has been created. Audio remains optional; users can export silent clips when they do not need the original soundtrack.


## Caption export readiness

The highlight export controls check for timestamped transcript segments or saved edited caption cues. The burn-in option is disabled with the message “Captions unavailable · transcribe audio first” until one of those sources exists. This prevents the default checked option from implying that captions will appear when there is no caption data to render. Video export remains available without captions.

## Video-sample export readiness

Each suggested highlight checks the saved local video sample payload, decode-order timestamps, and supported AVC decoder configuration before enabling WebM export. Until all three are present, the export action is disabled and tells the user to extract supported video samples first. This prevents an enabled action from immediately failing when extraction has not been performed or the source codec configuration is unsupported.

## Guided import-to-clip preparation

The workspace now provides **Prepare clips automatically**. After the user downloads Whisper Tiny once, this local workflow runs source inspection, compressed audio extraction, audio integrity validation, AAC-to-PCM decoding, timestamped Whisper transcription, compressed video sample extraction, and transcript highlight ranking. It reuses existing local processing functions and IndexedDB assets, and stops with a clear error if a required artifact is missing or the source codec is unsupported.

Preparation remains foreground browser work. The tab must remain active, and browser or operating-system resource limits can interrupt it. This does not provide Android screen-off background processing or desktop worker integration. Users review suggestions and export clips individually.

## Persistent exported clips library

Each successful WebM export is saved as a separate local clip record in IndexedDB, including its video Blob, title, source interval, codec, file size, audio flag, caption count and creation time. The workspace has a Clips library with in-browser playback, repeat download and delete controls. Exported clips remain available after a page reload and are independent of the original project record.

The database schema version is upgraded to add the clips store without removing existing media, jobs or downloaded models. If the browser cannot retain a new export because local storage is full or unavailable, ViralCut still starts the download and reports that the clip was not saved in the library. Clip previews use object URLs and are released when a saved clip is deleted.

This is browser-local storage, not cloud backup or cross-device sync. Browser storage eviction and user-cleared site data can remove saved clips.
