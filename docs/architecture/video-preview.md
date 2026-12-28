# Local video preview

Phase 11, Step 107.

ViralCut's clip editor now provides an interactive local preview for each generated clip.

## Browser editor behavior

- Loads the selected clip from its local Blob or an existing local preview URL.
- Uses the browser's native media decoder and does not upload the clip.
- Provides play/pause, a seek timeline, elapsed/total time, mute, playback speed (0.5× to 2×), and loop controls.
- Reads actual media duration from loaded metadata. Seeking is disabled until valid duration metadata is available.
- Resets preview controls when switching clips and shows a clear message if the source is missing or the browser cannot decode it.
- Keeps the selected aspect-ratio and caption-position overlays visible over the preview.
- Stops playback when it moves outside the currently selected trim interval.

## Shared preview state

The Rust module `desktop/renderer/src/video_preview.rs` defines a platform-neutral `VideoPreviewState` contract for duration, bounded seeking, playback state, mute, volume, playback rate, and looping. It validates volume and playback-rate ranges and exposes four unit tests.

## Platform and format limits

This browser preview depends on the codecs supported by the browser/device. A file may be valid but not previewable in a particular browser. This implementation does not transcode unsupported media or generate thumbnails. The Rust state model is not yet connected to a native desktop or Android media-player adapter; those adapters must map native playback events into the shared state. The preview is local and does not mean final rendering has been integrated with the editor controls.

## Tests

Four Rust unit tests cover duration and seek bounds, play behavior, volume/rate validation, and loop-end behavior. They have been added but not executed.
