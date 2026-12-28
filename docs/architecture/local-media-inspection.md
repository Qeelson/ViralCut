# Local media inspection and audio extraction boundary

## Implemented in the browser worker

ViralCut reads source media from the local IndexedDB Blob. For MP4/MOV-family files with a readable, bounded `moov` atom, it parses the audio track's `stsd`, `stsz`, `stsc`, `stco`/`co64`, and `stts` tables.

The workspace can:
- Inspect common MP4, WebM/Matroska, AVI, and MPEG-TS file signatures.
- Index MP4 audio codec entry, sample count, chunk count, encoded byte total, and duration.
- Read each indexed compressed audio sample directly from the local source Blob.
- Concatenate compressed sample payloads in MP4 sample order and save them locally with the per-sample byte-size index.
- Validate the saved payload's codec metadata, sample count, every sample-size entry, aggregate byte length, and optional timing metadata.
- Read the saved payload in bounded 1 MiB chunks and calculate a CRC-32 integrity checksum.
- Report progress and reject truncated, out-of-range, incomplete, inconsistent, or oversized sample data.

## Scope and limitations

**The current pipeline extracts and validates compressed MP4 audio samples. It does not decode them into PCM, WAV, or a transcription-ready stream.** The output is a concatenation of MP4 audio access units, not a standalone playable audio file. Codec configuration extraction and decoding are separate next steps.

The initial extraction path supports MP4/MOV-family sources with readable sample tables. It caps movie metadata at 32 MiB, sample indexing at one million samples, each validated sample at 64 MiB, and extracted compressed payload at 256 MiB. Validation reads the payload in 1 MiB slices to avoid loading the full audio payload into a second in-memory buffer. WebM/AVI/transport-stream audio extraction is not implemented. Unsupported or malformed layouts fail with an explicit message.

CRC-32 detects accidental data corruption or truncation; it is not a cryptographic authenticity guarantee and does not prove that the codec bitstream is semantically decodable. A browser WebCodecs decoder does not demultiplex container audio by itself. No remote script, CDN, paid API, upload, or cloud processing is used.

## Resource and privacy behavior

- Source and extracted compressed audio remain in the device's IndexedDB storage.
- Sample payloads are read with bounded Blob slices, not by loading the entire source video into memory.
- The worker runs on demand and is terminated when the request completes.
- Browser suspension or closure can interrupt an active worker; this is not durable background processing.


## AAC decoder configuration parsing

The MP4 audio index now inspects the first `mp4a` sample entry's version-0 `esds` box, walks bounded MPEG-4 ES and DecoderConfig descriptors, and extracts the DecoderSpecificInfo AudioSpecificConfig. It reports the audio object type, sampling frequency, channel configuration, hexadecimal configuration bytes, and a WebCodecs codec string only for MPEG-4 Audio object type indication `0x40`. AAC SBR/PS extension fields are read when present. Missing, malformed, unsupported, or non-version-0 entries remain extractable as compressed samples but report configuration unavailable. This parser does not decode audio and does not yet prove that a browser decoder accepts the bitstream.


## Local AAC decoding

The worker configures WebCodecs `AudioDecoder` from the parsed AudioSpecificConfig and feeds each extracted MP4 AAC access unit as an `EncodedAudioChunk`, using per-sample MP4 decode durations to assign monotonically increasing microsecond timestamps. It checks decoder availability and configuration, bounds the payload and sample index, reports progress, closes each output AudioData promptly, and records decoded frame count, sample rate, channels, and duration. This step verifies actual decode output but deliberately closes decoded AudioData rather than retaining PCM; PCM/WAV conversion is the next implementation step. Browser and AAC profile support varies.
