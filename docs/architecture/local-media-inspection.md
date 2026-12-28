# Local media inspection and audio extraction boundary

## Implemented in the browser worker

The workspace can inspect a locally stored source video without uploading it:

- Reads the local file signature to identify common MP4, WebM/Matroska, AVI, and MPEG-TS containers.
- For MP4/MOV-family files with a readable, bounded `moov` atom, scans track handler metadata for audio and video tracks.
- For MP4 audio tracks, parses the standard `stsd`, `stsz`, `stsc`, `stco`/`co64`, and `stts` tables to report codec entry, sample count, encoded byte total, and duration when the required tables are present. Indexing is capped at one million samples.
- Checks whether WebCodecs audio/video decoders and Web Audio APIs exist in the current worker runtime.
- Returns structured inspection results and progress events to the workspace.

MP4 movie metadata inspection is capped at 32 MiB. Unknown or unsupported layouts are reported as unknown rather than guessed. The current WebM/AVI/TS checks identify the container signature only; they do not claim detailed track enumeration.

## Audio extraction status

**Audio payload extraction and PCM decoding are not implemented yet.** The current MP4 parser indexes sample locations and timing metadata only; it does not read compressed sample payloads or produce an audio file. A bounded local sample reader and codec adapter are still required before transcription can consume audio. A browser decoder API does not itself demultiplex audio packets from a container. No remote script or CDN is used as a substitute.

The inspection result deliberately reports audio extraction as unavailable and explains why. A successful sample index is not an extracted audio file, transcript, or proof that the device can decode the codec.

## Resource and privacy behavior

- Source bytes are read from the existing local IndexedDB Blob.
- Only bounded file-header and MP4 metadata ranges are read for inspection.
- The worker runs on demand and is terminated when the request completes.
- No source video or extracted media is uploaded.
- A worker is not a durable background service and may be interrupted when the browser is suspended or closed.
