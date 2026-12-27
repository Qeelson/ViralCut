# Video and audio codec detection

**Phase 3, Step 21**

The browser capability module is `assets/js/codec-detection.js`.

## What it checks

- Common MP4 combinations: H.264/AAC, HEVC/AAC, and AV1/AAC.
- Common WebM combinations: VP8/Opus, VP9/Opus, and AV1/Opus.
- Audio types: MP3, AAC, WAV, FLAC, and Ogg/Opus.
- `canPlayType()` browser hints for audio/video playback.
- `MediaSource.isTypeSupported()` for applicable video streams.
- `MediaCapabilities.decodingInfo()` for sample 1080p/30 decoding profiles where available.

## Important distinctions

These are browser playback and decoding hints only. They do not guarantee that an arbitrary input file can be decoded. MediaSource support is not the same as file import support. Decoding support is not encoding support, so this step does not claim that ViralCut can render or export a codec.

Native adapters must later query actual demuxers, decoders, encoders, and container support on Android, Windows, macOS, and Linux. They must test representative files and keep a compatible fallback path.

## Acceptance checks

1. Works when MediaCapabilities and MediaSource are absent.
2. Handles exceptions from browser APIs.
3. Reports unsupported/unknown distinctly from confirmed playback hints.
4. Does not treat decoding support as encoding support.
5. Does not upload or read the user's selected video.
