# Local media inspection and audio extraction boundary

## Implemented in the browser worker

ViralCut reads source media from the local IndexedDB Blob. For MP4/MOV-family files with a readable, bounded `moov` atom, it parses the audio track's `stsd`, `stsz`, `stsc`, `stco`/`co64`, and `stts` tables.

The workspace can:
- Inspect common MP4, WebM/Matroska, AVI, and MPEG-TS file signatures.
- Index MP4 audio codec entry, sample count, chunk count, encoded byte total, and duration.
- Read each indexed compressed audio sample directly from the local source Blob.
- Concatenate the compressed sample payloads in MP4 sample order and save the resulting binary payload in the local media record.
- Report progress and reject truncated, out-of-range, incomplete, or oversized sample data.

## Scope and limitations

**This step extracts compressed MP4 audio sample payloads. It does not decode them into PCM, WAV, or a transcription-ready stream.** The output is a concatenation of MP4 audio access units, not a standalone playable audio file. Codec configuration extraction and decoding are separate next steps.

The initial extraction path supports MP4/MOV-family sources with readable sample tables. It caps movie metadata at 32 MiB, sample indexing at one million samples, and extracted compressed payload at 256 MiB. WebM/AVI/transport-stream audio extraction is not implemented. Unsupported or malformed layouts fail with an explicit message.

A browser WebCodecs decoder does not demultiplex container audio by itself. No remote script, CDN, paid API, upload, or cloud processing is used.

## Resource and privacy behavior

- Source and extracted compressed audio remain in the device's IndexedDB storage.
- Sample payloads are read with bounded Blob slices, not by loading the entire source video into memory.
- The worker runs on demand and is terminated when the request completes.
- Browser suspension or closure can interrupt an active worker; this is not durable background processing.
