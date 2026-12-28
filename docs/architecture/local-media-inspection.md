# Local media inspection and audio extraction boundary

## Implemented in the browser worker

The workspace can inspect a locally stored source video without uploading it:

- Reads the local file signature to identify common MP4, WebM/Matroska, AVI, and MPEG-TS containers.
- For MP4/MOV-family files with a readable, bounded `moov` atom, scans track handler metadata for audio and video tracks.
- Checks whether WebCodecs audio/video decoders and Web Audio APIs exist in the current worker runtime.
- Returns structured inspection results and progress events to the workspace.

MP4 movie metadata inspection is capped at 32 MiB. Unknown or unsupported layouts are reported as unknown rather than guessed. The current WebM/AVI/TS checks identify the container signature only; they do not claim detailed track enumeration.

## Audio extraction status

**Audio extraction is not implemented yet.** A browser decoder API does not itself demultiplex audio packets from an MP4/WebM video container. ViralCut still needs a bundled, locally executed container demuxer and a codec adapter before it can extract audio samples reliably. No remote script or CDN is used as a substitute.

The inspection result deliberately reports audio extraction as unavailable and explains why. It must not be treated as an audio file, transcript, or proof that a usable audio stream can be decoded.

## Resource and privacy behavior

- Source bytes are read from the existing local IndexedDB Blob.
- Only bounded file-header and MP4 metadata ranges are read for inspection.
- The worker runs on demand and is terminated when the request completes.
- No source video or extracted media is uploaded.
- A worker is not a durable background service and may be interrupted when the browser is suspended or closed.
