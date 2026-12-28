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

**The current pipeline extracts and validates compressed MP4 audio samples, decodes supported AAC streams through WebCodecs, and stores decoded Float32 PCM locally.** The compressed output remains a concatenation of MP4 audio access units, not a standalone playable audio file. The PCM output is raw interleaved Float32 samples with sample rate and channel metadata; WAV packaging is a separate next step.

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

The worker configures WebCodecs `AudioDecoder` from the parsed AudioSpecificConfig and feeds each extracted MP4 AAC access unit as an `EncodedAudioChunk`, using per-sample MP4 decode durations to assign monotonically increasing microsecond timestamps. It checks decoder availability and configuration, bounds the payload and sample index, reports progress, closes each output AudioData promptly, and records decoded frame count, sample rate, channels, and duration. The worker copies each decoded AudioData block into interleaved Float32 PCM, closes the AudioData promptly, and stores the resulting raw PCM Blob with sample rate, channel count, frame count, byte length, and duration metadata. It rejects streams that change sample rate/channel count mid-decode and caps accumulated PCM at 256 MiB to prevent unbounded memory use. This is raw PCM, not WAV; the current whole-result accumulation is not suitable for long recordings that exceed the cap. PCM chunk streaming and WAV packaging remain separate work. Browser and AAC profile support varies.


## Float32 PCM conversion

The AAC decode action now copies each WebCodecs output block using the explicit `f32` interleaved sample format. It accumulates the blocks into a local Blob with MIME type `application/x-viralcut-pcm;format=float32;interleaved`, and persists it in the same IndexedDB media record as the source and compressed audio. Metadata records sample rate, channels, frame count, byte length, duration, and conversion time. The current implementation enforces a 256 MiB PCM cap and reports a clear error rather than allowing unbounded accumulation. The output is raw PCM and cannot be played as a WAV file without a container/header; WAV output is a later step. Browser WebCodecs support and actual AAC profile behavior still require device verification.


## WAV and PCM output

The workspace retains raw interleaved Float32 PCM with explicit sample-rate and channel metadata. A separate local worker operation packages that PCM as a standard RIFF/WAVE file using IEEE floating-point format code 3, 32-bit samples, and a 44-byte WAV header. The WAV Blob is stored locally in IndexedDB and can be downloaded from the project row. The packager verifies the PCM byte count against frame count, channel count, and sample format, checks RIFF size limits, and does not re-encode or alter the PCM samples. Both raw PCM and WAV remain available locally. This first WAV output path is limited to standard RIFF sizes and the existing 256 MiB decoded-PCM cap; browser/device playback compatibility and actual download behavior still require device verification.


## Unsupported codecs, containers, and browser decoders

Media inspection now reports an explicit local audio-decoding capability result with a stable diagnostic code. It distinguishes unsupported containers, missing audio tracks, unreadable MP4 sample tables, unsupported audio codec/configuration, unavailable WebCodecs APIs, unsupported AAC profiles, and unsupported channel layouts. When the browser exposes `AudioDecoder.isConfigSupported`, ViralCut checks the parsed AAC configuration during inspection instead of waiting for a full decode attempt. If the browser cannot perform that check, the result says so and leaves the decode attempt as a user-triggered operation.

Compressed sample extraction remains a separate operation: a source may be indexed and its compressed samples retained even when the current browser cannot decode them. The UI displays the capability reason and does not claim a fallback exists. No remote transcoder, CDN, upload, or cloud fallback is used. A supported-browser result is only a decoder capability preflight; damaged bitstreams and runtime decoder errors can still prevent PCM/WAV output.


## Extraction progress, cancellation, and recovery

Compressed audio extraction reports separate metadata lookup, sample-indexing, and sample-reading phases. During sample reading, progress includes sample count and bytes read. Each extraction uses a dedicated worker request, and the project row exposes cancellation while it is active. Cancelling terminates that worker and discards its in-memory partial result. The UI only writes the completed Blob to IndexedDB after the worker returns successfully, so cancellation cannot replace existing saved audio with a partial result. The original source video and any previously saved audio remain unchanged. A retry starts a fresh extraction from the original local source. Worker startup failures, timeouts, malformed sample tables, and incomplete reads remain visible errors. Closing the tab or terminating the browser can still interrupt extraction; durable resume checkpoints are not implemented here.
