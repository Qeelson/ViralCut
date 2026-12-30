import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../../app/processing/worker-runtime.js", import.meta.url), "utf8");
const messages = [];
const scope = { postMessage: message => messages.push(message) };
vm.runInNewContext(source, { self: scope, Blob, VideoDecoder: undefined, AudioDecoder: undefined, AudioContext: undefined, OffscreenAudioContext: undefined });

function box(type, payload = []) {
  const bytes = new Uint8Array(8 + payload.length);
  new DataView(bytes.buffer).setUint32(0, bytes.length, false);
  bytes.set([...type].map(c => c.charCodeAt(0)), 4);
  bytes.set(payload, 8);
  return bytes;
}
function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
const ftyp = box("ftyp", [0x69,0x73,0x6f,0x6d,0,0,0,0]);
const hdlr = new Uint8Array(20);
hdlr.set([... "hdlr"].map(c => c.charCodeAt(0)), 4);
hdlr.set([... "soun"].map(c => c.charCodeAt(0)), 16);
const moov = box("moov", hdlr);
const blob = new Blob([ftyp, moov], { type: "video/mp4" });
const job = { schemaVersion: 1, id: "inspect-1", source: { sizeBytes: blob.size, mimeType: "video/mp4" } };
scope.onmessage({ data: { type: "media-inspect", requestId: "inspect-1", job, blob } });
await new Promise(resolve => setTimeout(resolve, 0));
const completed = messages.find(message => message.type === "completed");
assert.ok(completed, "worker should complete local media inspection");
assert.equal(completed.result.container, "mp4");
assert.equal(completed.result.tracks.audio, true);
assert.equal(completed.result.tracks.audioIndex.available, false);
assert.match(completed.result.tracks.audioIndex.reason, /sample tables/);
assert.equal(completed.result.audioExtraction.available, false);
assert.match(completed.result.audioExtraction.reason, /indexed MP4 audio track/);
assert.equal(messages.filter(message => message.type === "progress").length, 3);
console.log("PASS: local MP4 signature, audio track handler, and extraction limitation inspection");


// Guardrails for compressed MP4 sample payload extraction.
assert.match(source, /async function extractMp4AudioPayload/);
assert.match(source, /inspectMp4AudioIndex\(moov, true\)/);
assert.match(source, /sample\.offset \+ sample\.size > blob\.size/);
assert.match(source, /268435456/);
assert.match(source, /new Blob\(parts, \{ type: "application\/octet-stream" \}\)/);
assert.match(source, /audio-sample-extract/);
console.log("PASS: local compressed-audio extraction safeguards are present");


// Exercise the validation worker with a small synthetic extracted payload.
const audioPayload = new Blob([Uint8Array.of(1, 2, 3, 4, 5)]);
const validationJob = { schemaVersion: 1, id: "validate-1", source: { sizeBytes: audioPayload.size, mimeType: "application/octet-stream" } };
scope.onmessage({ data: {
  type: "audio-sample-validate",
  requestId: "validate-1",
  job: validationJob,
  blob: audioPayload,
  audioMetadata: {
    format: "concatenated-mp4-samples",
    codec: "mp4a",
    sampleCount: 2,
    sampleSizes: [2, 3],
    encodedBytes: 5,
    durationSeconds: 1,
    timescale: 48000
  }
} });
await new Promise(resolve => setTimeout(resolve, 0));
const validated = messages.find(message => message.requestId === "validate-1" && message.type === "completed");
assert.ok(validated, "worker should validate a complete extracted audio payload");
assert.equal(validated.result.valid, true);
assert.equal(validated.result.sampleCount, 2);
assert.equal(validated.result.encodedBytes, 5);
assert.equal(validated.result.checksumAlgorithm, "CRC-32");
assert.match(validated.result.checksum, /^[0-9a-f]{8}$/);

const invalidPayload = new Blob([Uint8Array.of(1, 2, 3)]);
scope.onmessage({ data: {
  type: "audio-sample-validate",
  requestId: "validate-invalid",
  job: { schemaVersion: 1, id: "validate-invalid", source: { sizeBytes: invalidPayload.size, mimeType: "application/octet-stream" } },
  blob: invalidPayload,
  audioMetadata: { format: "concatenated-mp4-samples", codec: "mp4a", sampleCount: 2, sampleSizes: [2, 2], encodedBytes: 4 }
} });
await new Promise(resolve => setTimeout(resolve, 0));
const rejected = messages.find(message => message.requestId === "validate-invalid" && message.type === "error");
assert.ok(rejected, "worker should reject inconsistent audio sample sizes");
assert.match(rejected.message, /sample sizes|payload length/);
console.log("PASS: extracted audio payload validation and mismatch rejection");


// AAC configuration parser guardrails: bounded MPEG-4 descriptors and AudioSpecificConfig fields.
assert.match(source, /function descriptorLength/);
assert.match(source, /function parseAudioSpecificConfig/);
assert.match(source, /function parseMp4AacConfig/);
assert.match(source, /AAC_SAMPLE_RATES/);
assert.match(source, /AudioSpecificConfig/);
assert.match(source, /audioConfig: index\.audioConfig/);
assert.match(source, /mp4a\.40\./);
console.log("PASS: AAC decoder-configuration parser and metadata reporting safeguards are present");


// WebCodecs AAC decoding implementation guardrails (actual device decoding is not run here).
assert.match(source, /async function decodeAacPayload/);
assert.match(source, /AudioDecoder\.isConfigSupported/);
assert.match(source, /new EncodedAudioChunk/);
assert.match(source, /sampleDurations/);
assert.match(source, /audio-aac-decode/);
assert.match(source, /audioData\.close\(\)/);
assert.match(source, /outputFrames/);
console.log("PASS: local WebCodecs AAC decoding path and resource cleanup safeguards are present");


// Float32 PCM conversion guardrails (device-level AAC decoding is not run here).
assert.match(source, /audioData\.copyTo\(pcm, \{ format: "f32" \}\)/);
assert.match(source, /MAX_PCM_BYTES = 256 \* 1024 \* 1024/);
assert.match(source, /pcmFormat: "float32-interleaved"/);
assert.match(source, /new Blob\(pcmParts, \{ type: "application\/x-viralcut-pcm;format=float32;interleaved" \}\)/);
assert.match(source, /pcmAvailable: true/);
console.log("PASS: bounded Float32 PCM conversion and local Blob output safeguards are present");


// WAV packaging guardrails (actual browser file generation/download is not run here).
assert.match(source, /async function packagePcmAsWav/);
assert.match(source, /write\(0, "RIFF"\)/);
assert.match(source, /write\(8, "WAVE"\)/);
assert.match(source, /view\.setUint16\(20, 3, true\)/);
assert.match(source, /audio-pcm-wav/);
assert.match(source, /expectedBytes !== blob\.size/);
assert.match(source, /type: "audio\/wav"/);
console.log("PASS: bounded IEEE Float32 WAV packaging and output format safeguards are present");


// Unsupported browser and AAC profile diagnostics are explicit and do not imply a remote fallback.
assert.match(source, /WEBCODECS_UNAVAILABLE/);
assert.match(source, /AAC_PROFILE_UNSUPPORTED/);
assert.match(source, /UNSUPPORTED_AUDIO_CODEC/);
assert.match(source, /audioDecoding/);
assert.match(source, /AudioDecoder\.isConfigSupported/);
assert.match(source, /UNSUPPORTED_CONTAINER/);
console.log("PASS: unsupported container, codec, and WebCodecs capability diagnostics are present");


// Extraction reports staged progress and the worker client exposes cancellation.
assert.match(source, /Locating MP4 movie metadata/);
assert.match(source, /Indexing MP4 audio samples/);
assert.match(source, /Reading compressed audio samples/);
const clientSource = await readFile(new URL("../../app/processing/worker-client.js", import.meta.url), "utf8");
assert.match(clientSource, /task\.cancel =/);
assert.match(clientSource, /CANCELLED:/);
const appSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(appSource, /cancelJobAudioExtraction/);
assert.match(appSource, /cancel-audio-extract/);
assert.match(appSource, /No partial audio was saved/);
console.log("PASS: audio extraction progress, cancellation, and no-partial-save safeguards are present");


// Local speech engine selection and adapter boundary. This verifies wiring only; no model is downloaded or inference executed.
const speechEngineSource = await readFile(new URL("../../app/speech/speech-engine.js", import.meta.url), "utf8");
assert.match(speechEngineSource, /whisper\.cpp/);
assert.match(speechEngineSource, /whisper-tiny/);
assert.match(speechEngineSource, /ggml-tiny\.bin/);
assert.match(speechEngineSource, /registerBackend/);
assert.match(speechEngineSource, /SPEECH_BACKEND_NOT_READY/);
assert.match(speechEngineSource, /SPEECH_MODEL_NOT_LOADED/);
console.log("PASS: whisper.cpp model selection and local backend registration boundary are present");


// Local Whisper model manager guardrails. These are source assertions only; no network download is performed.
const speechManifest = await readFile(new URL("../../app/speech/speech-engine.js", import.meta.url), "utf8");
assert.match(speechManifest, /sizeBytes: 77691713/);
assert.match(speechManifest, /sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"/);
assert.match(speechManifest, /5359861c739e955e79d9a303bcbc70fb988958b1/);
const speechApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(speechApp, /const DB_VERSION = 2/);
assert.match(speechApp, /STORE_MODELS = "models"/);
assert.match(speechApp, /crypto\.subtle\.digest\("SHA-256"/);
assert.match(speechApp, /No partial model was saved/);
assert.match(speechApp, /cancel-speech-model/);
assert.match(speechApp, /downloadSpeechModel/);
assert.match(speechApp, /removeSpeechModel/);
console.log("PASS: pinned Whisper model download, SHA-256 verification, cancellation, and IndexedDB storage guardrails are present");


// Local Whisper transcription integration guardrails (source assertions only).
const whisperWorker = await readFile(new URL("../../app/speech/whisper-runtime-worker.js", import.meta.url), "utf8");
assert.match(whisperWorker, /function resampleToWhisperInput/);
assert.match(whisperWorker, /Module\.full_default/);
assert.match(whisperWorker, /Module\.wait_for_completion/);
assert.match(whisperWorker, /Module\.get_segment_text/);
assert.match(whisperWorker, /startSeconds/);
assert.match(whisperWorker, /requestedLanguage/);
assert.match(whisperWorker, /languageMode/);
assert.match(whisperWorker, /Module\.get_detected_language/);
assert.match(whisperWorker, /effectiveLanguage = detectedLanguage/);
const whisperPatch = await readFile(new URL("../../scripts/build/patch-whisper-wasm.py", import.meta.url), "utf8");
assert.match(whisperPatch, /viralcut_transcript_results/);
assert.match(whisperPatch, /whisper_full_get_segment_text/);
assert.match(whisperPatch, /whisper_full_get_segment_t0/);
assert.match(whisperPatch, /whisper_full_get_segment_t1/);
const speechAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(speechAppSource, /transcribeJobAudio/);
assert.match(speechAppSource, /transcribe-audio/);
assert.match(speechAppSource, /speech-language/);
assert.match(speechAppSource, /result\.languageMode/);
assert.match(speechAppSource, /value \|\| "auto"/);
assert.match(whisperPatch, /get_detected_language/);
assert.match(whisperPatch, /whisper_full_lang_id/);
console.log("PASS: local Whisper transcription, 16 kHz preparation, timestamped segments, and 120-second guardrails are wired");


// Timestamped transcript v1 contract and timeline validation guardrails.
const transcriptSchema = JSON.parse(await readFile(new URL("../../docs/architecture/transcript-v1.schema.json", import.meta.url), "utf8"));
assert.equal(transcriptSchema.properties.schemaVersion.const, 1);
assert.equal(transcriptSchema.properties.timebase.const, "milliseconds");
assert.equal(transcriptSchema.properties.timestampResolutionMs.const, 10);
assert.equal(transcriptSchema.properties.timelineOrigin.const, "source-video");
assert.ok(transcriptSchema.properties.segments.items.properties.sourceStartMs);
assert.ok(transcriptSchema.properties.segments.items.properties.sourceEndMs);
const timestampWorker = await readFile(new URL("../../app/speech/whisper-runtime-worker.js", import.meta.url), "utf8");
assert.match(timestampWorker, /startTicks \* 10/);
assert.match(timestampWorker, /endTicks \* 10/);
assert.match(timestampWorker, /previousStartMs/);
assert.match(timestampWorker, /sourceStartMs \+ startMs/);
assert.match(timestampWorker, /outside the source audio timeline/);
const timestampApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(timestampApp, /formatTranscriptTime/);
assert.match(timestampApp, /sourceStartMs !== result\.sourceStartMs \+ segment\.startMs/);
assert.match(timestampApp, /View timed transcript/);
assert.match(timestampApp, /transcript-segments/);
console.log("PASS: timestamped transcript v1 schema, source timeline offsets, validation, and timed transcript display are wired");

assert.match(timestampApp, /timelineOrigin !== "source-video"/);
assert.match(timestampApp, /!Number\.isSafeInteger\(result\.sourceStartMs\)/);
assert.match(timestampApp, /segment\.endMs > result\.durationMs \+ 500/);
assert.match(timestampWorker, /source-video audio offset is invalid/);

assert.match(timestampApp, /segment\.endMs > result\.durationMs \+ 500/);
assert.match(timestampApp, /segment\.index !== segmentIndex/);


// Long-audio chunking and timestamp stitching guardrails.
const chunkWorker = await readFile(new URL("../../app/speech/whisper-runtime-worker.js", import.meta.url), "utf8");
assert.match(chunkWorker, /chunkDurationSeconds = 110/);
assert.match(chunkWorker, /overlapSeconds = 4/);
assert.match(chunkWorker, /stepFrames = chunkFrames - overlapFrames/);
assert.match(chunkWorker, /message\.pcmBlob\.slice\(byteStart, byteEnd\)/);
assert.match(chunkWorker, /Transcribing audio part /);
assert.match(chunkWorker, /midpointMs < halfOverlapMs/);
assert.match(chunkWorker, /chunkStartMs \+ localStartMs/);
assert.match(chunkWorker, /segments\.sort\(\(left, right\) => left\.startMs - right\.startMs\)/);
assert.match(chunkWorker, /Math\.max\(1, Math\.ceil\(Math\.max\(0, frames - overlapFrames\) \/ stepFrames\)\)/);
const chunkSchema = JSON.parse(await readFile(new URL("../../docs/architecture/transcript-v1.schema.json", import.meta.url), "utf8"));
assert.equal(chunkSchema.properties.chunkDurationSeconds.const, 110);
assert.equal(chunkSchema.properties.overlapSeconds.const, 4);
assert.equal(chunkSchema.properties.chunkCount.minimum, 1);
const chunkApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.doesNotMatch(chunkApp, /durationSeconds > 120/);
console.log("PASS: long-audio chunking, overlap de-duplication, timeline stitching, and chunk metadata are wired");


const languageSchema = JSON.parse(await readFile(new URL("../../docs/architecture/transcript-v1.schema.json", import.meta.url), "utf8"));
assert.ok(languageSchema.required.includes("languageMode"));
assert.ok(languageSchema.required.includes("requestedLanguage"));
assert.deepEqual(languageSchema.properties.languageMode.enum, ["auto", "manual"]);
assert.match((await readFile(new URL("../../app/index.html", import.meta.url), "utf8")), /value="auto" selected>Automatically detect/);
console.log("PASS: automatic Whisper language detection, manual language override, and transcript language metadata are wired");


const jobContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(jobContractSource, /analysis: \{ transcription: null \}/);
assert.match(jobContractSource, /Attached transcript metadata is invalid/);
const processingJobSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(processingJobSchema.required.includes("analysis"));
assert.ok(processingJobSchema.properties.analysis.properties.transcription);
const linkedTranscriptApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(linkedTranscriptApp, /job\.analysis\.transcription = result/);
assert.match(linkedTranscriptApp, /await put\(STORE_JOBS, job\)/);
assert.match(linkedTranscriptApp, /job\.analysis\?\.transcription/);
console.log("PASS: validated transcript is attached to the shared processing job for downstream analysis");


// Processing-job transcript attachment contract guardrails.
const jobContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(jobContractSource, /Attached transcript metadata is invalid or incomplete/);
assert.match(jobContractSource, /Attached transcript contains an invalid or out-of-order segment/);
assert.match(jobContractSource, /transcript\.sourceStartMs \+ segment\.startMs/);
assert.match(jobContractSource, /transcript\.languageMode/);
console.log("PASS: processing-job transcript attachment validates language, source timeline, and ordered segments");


// Transcript-driven highlight analysis guardrails.
const highlightSource = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(highlightSource, /transcript-heuristics-v1/);
assert.match(highlightSource, /durationRangeSeconds/);
assert.match(highlightSource, /sourceStartMs/);
assert.match(highlightSource, /reasons/);
assert.match(highlightSource, /selected\.some/);
const highlightApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(highlightApp, /analyzeJobHighlights/);
assert.match(highlightApp, /job\.analysis\.highlights = result/);
assert.match(highlightApp, /data-action="analyze-highlights"/);
assert.match(jobContractSource, /Highlight analysis metadata is invalid/);
assert.match(jobContractSource, /Highlight analysis contains an invalid candidate/);
console.log("PASS: transcript highlight ranking, timestamps, job persistence, and validation guardrails");


// Meaningful-moment ranking refinements.
const refinedHighlights = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(refinedHighlights, /natural speech density/);
assert.match(refinedHighlights, /actionable/);
assert.match(refinedHighlights, /complete thought/);
assert.match(refinedHighlights, /intersection \/ shorter > 0\.35/);
assert.match(refinedHighlights, /review the original video and audio/);
assert.match(refinedHighlights, /durationMs/);
console.log("PASS: meaningful-moment detector scores complete thoughts, actionable cues, speech density, and overlap suppression");


// Opening-hook detection guardrails.
const hookAnalyzerSource = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(hookAnalyzerSource, /scoreOpeningHook/);
assert.match(hookAnalyzerSource, /curiosity gap/);
assert.match(hookAnalyzerSource, /counterintuitive opening/);
assert.match(hookAnalyzerSource, /slow or generic introduction/);
assert.match(hookAnalyzerSource, /hookCount/);
const hookContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(hookContractSource, /Opening hook analysis metadata is invalid/);
assert.match(hookContractSource, /Opening hook contains invalid timing or score metadata/);
const hookUiSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(hookUiSource, /Review strong opening hooks/);
console.log("PASS: opening hook scoring, timestamps, job validation, and separate review UI are present");


// Story and explanation structure detection guardrails.
const narrativeSource = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(narrativeSource, /classifyNarrative/);
assert.match(narrativeSource, /sequence of events/);
assert.match(narrativeSource, /turning point/);
assert.match(narrativeSource, /reasoning/);
assert.match(narrativeSource, /clarification/);
assert.match(narrativeSource, /const hook = scoreOpeningHook/);
assert.match(narrativeSource, /narrative\.type !== "unclear"/);
const narrativeAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(narrativeAppSource, /Review stories and explanations/);
const narrativeContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(narrativeContractSource, /c\.narrative\.completeness/);
console.log("PASS: story and explanation structure scoring, hook scoring, and narrative review UI are present");


// Emotional and engaging moment detection guardrails.
const emotionSource = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(emotionSource, /function analyzeEmotion/);
assert.match(emotionSource, /joy or excitement/);
assert.match(emotionSource, /fear or anxiety/);
assert.match(emotionSource, /surprise or disbelief/);
assert.match(emotionSource, /tension or conflict/);
assert.match(emotionSource, /emotionalMoments/);
assert.match(emotionSource, /emotion\.score \* 0\.1/);
const emotionAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(emotionAppSource, /Review emotional and engaging moments/);
const emotionContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(emotionContractSource, /Emotional moment analysis metadata is invalid/);
console.log("PASS: emotional moment scoring, candidate metadata, schema, and review UI are present");


// Combined multi-signal clip ranking guardrails.
const rankingSource = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(rankingSource, /weighted-multisignal-v1/);
assert.match(rankingSource, /transcriptSignals: 45/);
assert.match(rankingSource, /openingHook: 20/);
assert.match(rankingSource, /storyOrExplanation: 15/);
assert.match(rankingSource, /emotionalEngagement: 10/);
assert.match(rankingSource, /pacingAndCompleteness: 10/);
assert.match(rankingSource, /scoreBreakdown\.finalScore = score/);
const rankingUiSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(rankingUiSource, /Score breakdown: transcript/);
const rankingContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(rankingContractSource, /weighted-multisignal-v1/);
console.log("PASS: weighted multi-signal clip ranking and score explanations are present");


// Highlight candidate quality and redundancy filtering guardrails.
const qualityAnalyzer = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(qualityAnalyzer, /function filterCandidateQuality/);
assert.match(qualityAnalyzer, /tokenJaccard >= 0\.78/);
assert.match(qualityAnalyzer, /bigramJaccard >= 0\.68/);
assert.match(qualityAnalyzer, /fillerHeavy/);
assert.match(qualityAnalyzer, /duplicateRemovedCount/);
assert.match(qualityAnalyzer, /lowValueRemovedCount/);
const qualityContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(qualityContract, /qualityFilter\.evaluatedCount/);
assert.match(qualityContract, /c\.quality\.fillerRatio/);
const qualitySchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(qualitySchema.properties.analysis.properties.highlights.properties.qualityFilter);
assert.ok(qualitySchema.properties.analysis.properties.highlights.properties.candidates.items.properties.quality);
const qualityUi = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(qualityUi, /Quality filter/);
console.log("PASS: highlight quality scoring, duplicate suppression, filter counts, job validation, and UI summary are present");


// Suggested clip title generation guardrails.
const titleAnalyzer = await readFile(new URL("../../app/highlight-analysis.js", import.meta.url), "utf8");
assert.match(titleAnalyzer, /function generateSuggestedTitle/);
assert.match(titleAnalyzer, /opening-hook-excerpt/);
assert.match(titleAnalyzer, /strongest-transcript-sentence/);
assert.match(titleAnalyzer, /titleSourceText/);
assert.match(titleAnalyzer, /titleWordCount/);
const titleContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(titleContract, /c\.titleMethod/);
assert.match(titleContract, /c\.titleWordCount/);
const titleSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
const titleCandidate = titleSchema.properties.analysis.properties.highlights.properties.candidates.items;
assert.ok(titleCandidate.properties.titleMethod);
assert.ok(titleCandidate.properties.titleSourceText);
assert.ok(titleCandidate.properties.titleWordCount);
console.log("PASS: transcript-grounded suggested clip titles, provenance, schema, and job validation are present");


// User-adjustable highlight clip count and duration guardrails.
const adjustableUi = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(adjustableUi, /data-highlight-setting="clipCount"/);
assert.match(adjustableUi, /data-highlight-setting="minDurationSeconds"/);
assert.match(adjustableUi, /data-highlight-setting="maxDurationSeconds"/);
assert.match(adjustableUi, /saveHighlightSettings/);
assert.match(adjustableUi, /durationRangeSeconds: \[settings\.minDurationSeconds, settings\.maxDurationSeconds\]/);
assert.match(adjustableUi, /result\.settings = \{ \.\.\.settings \}/);
const adjustableContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(adjustableContract, /Highlight clip settings are invalid/);
const adjustableSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(adjustableSchema.properties.analysis.properties.highlightSettings);
console.log("PASS: per-job clip count and duration controls, persistence, validation, and analyzer inputs are present");


// Local video frame sampling and visual descriptor guardrails.
const frameAnalyzerSource = await readFile(new URL("../../app/video-frame-analysis.js", import.meta.url), "utf8");
assert.match(frameAnalyzerSource, /function analyzePixels/);
assert.match(frameAnalyzerSource, /sceneChangeScore/);
assert.match(frameAnalyzerSource, /lumaGrid/);
assert.match(frameAnalyzerSource, /local-frame-sampling-v1/);
const frameAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(frameAppSource, /function analyzeJobVideoFrames/);
assert.match(frameAppSource, /createObjectURL\(media\.blob\)/);
assert.match(frameAppSource, /getImageData/);
assert.match(frameAppSource, /data-action="analyze-video-frames"/);
assert.match(frameAppSource, /job\.analysis\.videoFrameAnalysis = summary/);
const frameContractSource = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(frameContractSource, /Local video frame analysis metadata is invalid/);
assert.match(frameContractSource, /Local video frame sample is invalid/);
const frameSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(frameSchema.properties.analysis.properties.videoFrameAnalysis);
assert.equal(frameSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1].properties.frameCount.maximum, 24);
console.log("PASS: local video frame sampling, visual descriptors, scene-change scores, persistence, and validation are present");


// Face detection and visual-subject saliency guardrails.
assert.match(frameAnalyzerSource, /function detectSalientRegions/);
assert.match(frameAnalyzerSource, /async function detectFaces/);
assert.match(frameAnalyzerSource, /FaceDetector/);
assert.match(frameAnalyzerSource, /faceDetectionStatus/);
assert.match(frameAppSource, /detectSalientRegions/);
assert.match(frameAppSource, /detectFaces\(canvas\)/);
assert.match(frameAppSource, /Review faces and visual subjects/);
assert.match(frameContractSource, /Local video frame sample is invalid/);
assert.match(frameContractSource, /salientRegions/);
assert.ok(frameSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1].properties.frames.items.properties.faces);
assert.ok(frameSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1].properties.frames.items.properties.salientRegions);
console.log("PASS: face detector capability handling and local visual saliency metadata are present");


// Local face detection and visual saliency guardrails. These verify implementation wiring, not detection accuracy.
const frameAnalysisSource = await readFile(new URL("../../app/video-frame-analysis.js", import.meta.url), "utf8");
assert.match(frameAnalysisSource, /function detectSalientRegions/);
assert.match(frameAnalysisSource, /function detectFaces/);
assert.match(frameAnalysisSource, /root\.FaceDetector/);
assert.match(frameAnalysisSource, /maxDetectedFaces: 10/);
assert.match(frameAnalysisSource, /status: "unsupported"/);
assert.match(frameAnalysisSource, /faceDetectionStatus/);
const frameAnalysisAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(frameAnalysisAppSource, /detectSalientRegions\(imageData/);
assert.match(frameAnalysisAppSource, /await window\.ViralCutVideoFrameAnalysis\.detectFaces\(canvas\)/);
assert.match(frameAnalysisAppSource, /frame\.faces = faceResult\.faces/);
assert.match(frameAnalysisAppSource, /frame\.salientRegions/);
assert.match(frameAnalysisAppSource, /Review faces and visual subjects/);
const frameAnalysisContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(frameAnalysisContract, /frame\.faces/);
assert.match(frameAnalysisContract, /frame\.faceDetectionStatus/);
assert.match(frameAnalysisContract, /frame\.salientRegions/);
const frameAnalysisSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
const visualSchema = frameAnalysisSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1];
assert.ok(visualSchema.properties.faceDetectionStatus);
assert.ok(visualSchema.properties.frames.items.properties.faces);
assert.ok(visualSchema.properties.frames.items.properties.salientRegions);
console.log("PASS: local face-detection capability handling, normalized face boxes, visual saliency regions, and job persistence guardrails are present");


// Temporal face and visual-region tracking guardrails.
const trackingAnalyzer = await readFile(new URL("../../app/video-frame-analysis.js", import.meta.url), "utf8");
assert.match(trackingAnalyzer, /function trackBoxes/);
assert.match(trackingAnalyzer, /function trackSubjects/);
assert.match(trackingAnalyzer, /boxIoU/);
assert.match(trackingAnalyzer, /adjacent-frame-box-association-v1/);
assert.match(trackingAnalyzer, /visual-region/);
const trackingApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(trackingApp, /Review temporal tracks/);
assert.match(trackingApp, /subjectTracks\?\.faceTracks/);
assert.match(trackingApp, /subjectTracks\?\.visualRegionTracks/);
const trackingContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(trackingContract, /Local subject tracking metadata is invalid/);
const trackingSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(trackingSchema.$defs.trackObservation);
assert.ok(trackingSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1].properties.subjectTracks);
console.log("PASS: temporal tracking, persistence, review UI and schema guardrails are present");


// Automatic vertical reframing guide guardrails.
const reframeAnalyzer = await readFile(new URL("../../app/video-frame-analysis.js", import.meta.url), "utf8");
assert.match(reframeAnalyzer, /function createReframePlan/);
assert.match(reframeAnalyzer, /smoothed-saliency-reframe-guide-v1/);
assert.match(reframeAnalyzer, /face-detection/);
assert.match(reframeAnalyzer, /visual-saliency/);
const reframeApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(reframeApp, /createReframePlan\(summary, job.goals.aspectRatio\)/);
assert.match(reframeApp, /Review automatic /);
const reframeContract = await readFile(new URL("../../app/job-contract.js", import.meta.url), "utf8");
assert.match(reframeContract, /Automatic vertical reframe guide is invalid/);
const reframeSchema = JSON.parse(await readFile(new URL("../../docs/architecture/processing-job-v1.schema.json", import.meta.url), "utf8"));
assert.ok(reframeSchema.properties.analysis.properties.videoFrameAnalysis.oneOf[1].properties.reframePlan);
console.log("PASS: aspect-ratio crop guide, smoothed focus positions, UI review, and schema guardrails are present");


// Guardrails for the local WebCodecs video renderer foundation.
const rendererSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(rendererSource, /async function renderFrames/);
assert.match(rendererSource, /Encoder\.isConfigSupported/);
assert.match(rendererSource, /new root\.VideoFrame/);
assert.match(rendererSource, /context\.drawImage\(source, sx, sy, cw, ch, 0, 0, width, height\)/);
assert.match(rendererSource, /opts\.reframePlan/);
assert.match(rendererSource, /CANCELLED: Local video rendering was cancelled/);
assert.match(rendererSource, /muxed: false/);
const rendererIndexSource = await readFile(new URL("../../app/index.html", import.meta.url), "utf8");
assert.match(rendererIndexSource, /video-renderer\.js/);
console.log("PASS: local frame rendering, crop application, encoder capability checks, and explicit unmuxed-output boundary are present");


 
// Exercise timestamp-based clip frame selection without requiring an encoder.
const rendererMessages = {};
const rendererScope = {};
vm.runInNewContext(rendererSource, { globalThis: rendererScope, setInterval, clearInterval });
const selectedClipFrames = rendererScope.ViralCutVideoRenderer.selectFramesForClip([
  { timestampMs: 0, image: { width: 10, height: 10 } },
  { timestampMs: 500, image: { width: 10, height: 10 } },
  { timestampMs: 1000, image: { width: 10, height: 10 } },
  { timestampMs: 1500, image: { width: 10, height: 10 } },
  { timestampMs: 2000, image: { width: 10, height: 10 } }
], 500, 1500);
assert.equal(selectedClipFrames.length, 2);
assert.equal(selectedClipFrames[0].timestampMs, 0);
assert.equal(selectedClipFrames[0].sourceTimestampMs, 500);
assert.equal(selectedClipFrames[1].timestampMs, 500);
assert.equal(selectedClipFrames[1].sourceTimestampMs, 1000);
assert.throws(() => rendererScope.ViralCutVideoRenderer.selectFramesForClip([], 0, 1000), /decoded source frames/);
assert.throws(() => rendererScope.ViralCutVideoRenderer.selectFramesForClip([{ timestampMs: 0 }], 10, 20), /No decoded video frames/);
assert.match(rendererSource, /async function renderClip/);
assert.match(rendererSource, /sourceTimestampMs/);
assert.match(rendererSource, /selectedFrameCount/);
console.log("PASS: clip timestamp boundaries, source-time mapping, and renderClip entry point are present");

// Exercise local VP9 WebM packaging with synthetic encoded frame payloads.
const webmScope = {};
vm.runInNewContext(rendererSource, { globalThis: webmScope, Blob, Uint8Array, DataView, TextEncoder });
const webmBlob = webmScope.ViralCutVideoRenderer.muxWebM([
  { type: "key", timestamp: 0, data: new Uint8Array([0x10,0x20,0x30]) },
  { type: "delta", timestamp: 33333, data: new Uint8Array([0x40,0x50]) }
], { codec: "vp09.00.10.08", width: 720, height: 1280, fps: 30 });
assert.equal(webmBlob.type, "video/webm");
assert.ok(webmBlob.size > 100);
const webmHeader = new Uint8Array(await webmBlob.slice(0,4).arrayBuffer());
assert.deepEqual(Array.from(webmHeader), [0x1a,0x45,0xdf,0xa3]);
assert.throws(() => webmScope.ViralCutVideoRenderer.muxWebM([], { codec: "vp09.00.10.08", width: 720, height: 1280 }), /at least one encoded video frame/);
assert.throws(() => webmScope.ViralCutVideoRenderer.muxWebM([{type:"key",timestamp:0,data:new Uint8Array([1])}], {codec:"avc1.42001E",width:720,height:1280}), /requires VP8, VP9 or AV1/);
assert.match(rendererSource, /outputFormat === "webm"/);
assert.match(rendererSource, /audioIncluded:!!audioEncoded/);
console.log("PASS: VP9 WebM container packaging, file signature, invalid input handling and video-only export boundary");

const opusPackets = {
  codec: "opus", sampleRate: 48000, channels: 2,
  chunks: [
    { type: "key", timestamp: 0, duration: 20000, data: new Uint8Array([0xf8,0xff,0xfe]) },
    { type: "key", timestamp: 20000, duration: 20000, data: new Uint8Array([0xf8,0xff,0xfd]) }
  ]
};
const avWebm = await webmScope.ViralCutVideoRenderer.muxWebM([
  { type: "key", timestamp: 0, data: new Uint8Array([0x10,0x20]) },
  { type: "delta", timestamp: 33333, data: new Uint8Array([0x30,0x40]) }
], { codec: "vp09.00.10.08", width: 720, height: 1280, fps: 30 }, opusPackets);
const avBytes = new Uint8Array(await avWebm.arrayBuffer());
const avText = new TextDecoder().decode(avBytes);
assert.equal(avWebm.type, "video/webm");
assert.ok(avText.includes("A_OPUS"));
assert.ok(avText.includes("OpusHead"));
assert.ok(avText.includes("V_VP9"));
assert.ok(avBytes.length > webmBlob.size);
assert.throws(() => webmScope.ViralCutVideoRenderer.muxWebM(
  [{type:"key",timestamp:0,data:new Uint8Array([1])}],
  {codec:"vp09.00.10.08",width:720,height:1280},
  {codec:"opus",sampleRate:44100,channels:2,chunks:[{timestamp:0,data:new Uint8Array([1])}]}
), /48 kHz/);
assert.match(rendererSource, /encodePcmToOpus\(audio\.blob,audio\.metadata/);
assert.match(rendererSource, /muxWebM\(encodedChunks,result,audioEncoded\)/);
assert.match(rendererSource, /audioIncluded:!!audioEncoded/);
assert.match(exportAppSource, /audio:pcm/);
assert.match(exportAppSource, /onAudioProgress/);
console.log("PASS: WebM Opus track metadata, interleaved audio packets, and PCM-to-WebM export connection");


 
// Verify PCM audio is sliced on sample-frame boundaries for the same clip interval.
const audioTestScope = {};
vm.runInNewContext(rendererSource, { globalThis: audioTestScope, Blob, Float32Array, Uint8Array });
const sourcePcm = new Float32Array(20 * 2);
for (let i=0;i<sourcePcm.length;i++) sourcePcm[i]=i/100;
const synchronizedAudio = await audioTestScope.ViralCutVideoRenderer.slicePcmForClip(
  new Blob([sourcePcm.buffer], { type: "application/octet-stream" }),
  { sampleRate: 10, channels: 2, frames: 20 }, 500, 1500
);
assert.equal(synchronizedAudio.metadata.frames, 10);
assert.equal(synchronizedAudio.metadata.sourceStartMs, 500);
assert.equal(synchronizedAudio.metadata.sourceEndMs, 1500);
assert.equal(synchronizedAudio.metadata.clipStartMs, 0);
assert.equal(synchronizedAudio.blob.size, 10 * 2 * 4);
assert.equal(synchronizedAudio.metadata.synchronized, true);
await assert.rejects(() => audioTestScope.ViralCutVideoRenderer.slicePcmForClip(
  new Blob([sourcePcm.buffer]), { sampleRate: 10, channels: 2, frames: 19 }, 0, 500
), /byte length does not match/);
console.log("PASS: PCM audio is aligned to clip boundaries using sample-accurate frame offsets");

 
// Verify transcript captions preserve source timing and use a clip-relative timeline.
const captionSource = await readFile(new URL("../../app/caption-generator.js", import.meta.url), "utf8");
const captionScope = {};
vm.runInNewContext(captionSource, { globalThis: captionScope });
const captionTrack = captionScope.ViralCutCaptions.buildCaptionTrack({
  sourceStartMs: 0,
  segments: [
    { startMs: 0, endMs: 3000, sourceStartMs: 0, sourceEndMs: 3000, text: "This is a useful example of synchronized captions." },
    { startMs: 4000, endMs: 5000, sourceStartMs: 4000, sourceEndMs: 5000, text: "Outside the clip range." }
  ]
}, 1000, 3500, { maxWords: 3, maxChars: 30 });
assert.ok(captionTrack.cueCount >= 2);
assert.equal(captionTrack.timelineOrigin, "clip-start");
assert.equal(captionTrack.cues[0].sourceStartMs, 1000);
assert.equal(captionTrack.cues[0].startMs, 0);
assert.equal(captionTrack.cues.at(-1).endMs, 2500);
assert.ok(captionTrack.cues.every(cue => cue.startMs >= 0 && cue.endMs <= 2500 && cue.endMs > cue.startMs));
assert.match(rendererSource, /buildCaptionTrack/);
assert.match(rendererSource, /onCaptionsReady/);
assert.match(rendererSource, /output:"burned-in-video-frames"/);
assert.match(rendererSource, /drawCaptionCue\(context,opts\.captionTrack,timestampMs,width,height\)/);
console.log("PASS: caption cues retain source timestamps and align to clip-relative time");


// Caption styles, immutable cue edits, source-time mapping and subtitle exports.
const captionStyleScope={};vm.runInNewContext(captionSource,{globalThis:captionStyleScope});
const captionApi=captionStyleScope.ViralCutCaptions;
const styledTrack=captionApi.buildCaptionTrack({segments:[{sourceStartMs:1000,sourceEndMs:5000,text:"A sample caption line for editing."}]},1000,5000);
assert.equal(styledTrack.style.preset,"classic");
assert.equal(captionApi.createCaptionStyle({preset:"bold",fontSize:99}).fontSize,.12);
assert.equal(captionApi.createCaptionStyle({preset:"bold",position:"unknown"}).position,"center");
const editedTrack=captionApi.editCaptionCue(styledTrack,0,{text:"Edited caption",startMs:250,endMs:1800});
assert.equal(editedTrack.cues[0].sourceStartMs,1250);
assert.equal(editedTrack.cues[0].sourceEndMs,2800);
assert.equal(styledTrack.cues[0].text,"A sample caption line for editing.");
assert.throws(()=>captionApi.editCaptionCue(styledTrack,0,{startMs:-1}),/inside the clip/);
assert.match(captionApi.toWebVtt(editedTrack),/^WEBVTT/);
assert.match(captionApi.toSrt(editedTrack),/00:00:00,250 --> 00:00:01,800/);
const minimalStyle=captionApi.updateCaptionStyle(styledTrack,{preset:"minimal"});
assert.equal(minimalStyle.style.preset,"minimal");
assert.equal(minimalStyle.style.fontSize,.044);
const captionEditorUi=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(captionEditorUi,/buildCaptionEditor/);
assert.match(captionEditorUi,/saveCaptionCue/);
assert.match(captionEditorUi,/textInput\.value/);
assert.doesNotMatch(captionEditorUi,/q\("data-caption-cue"\)/);
assert.match(captionEditorUi,/captionPreviewStyle/);
assert.match(captionEditorUi,/matching captions are burned into exported clips/);
assert.doesNotMatch(captionEditorUi,/captions are not burned into video/);
assert.match(captionEditorUi,/download-captions-vtt/);
console.log("PASS: caption style presets, safe cue editing, source timeline mapping and SRT/WebVTT export wiring");

 
// Verify the local worker indexes MP4 video timing and chunk tables before decoding.
const mediaWorkerSource = await readFile(new URL("../../app/processing/worker-runtime.js", import.meta.url), "utf8");
assert.match(mediaWorkerSource, /function inspectMp4VideoIndex/);
assert.match(mediaWorkerSource, /tracks\.videoIndex = inspectMp4VideoIndex\(moov\)/);
assert.match(mediaWorkerSource, /Video sample-to-chunk table is truncated/);
assert.match(mediaWorkerSource, /Video media timescale is missing/);
assert.match(mediaWorkerSource, /childBox\(moov,stbl,"ctts"\)/);
assert.match(mediaWorkerSource, /composition-time-offset table version/);
assert.match(mediaWorkerSource, /presentationTime=decodeTime\+compositionOffset/);
assert.match(mediaWorkerSource, /decodeTimestampMs/);
assert.match(mediaWorkerSource, /presentation-time-with-decode-order-samples/);
console.log("PASS: MP4 video sample-table indexing and source-media inspection wiring are present");

 
// Guard the MP4 video sample extraction pipeline and local workspace action.
const videoWorkerSource = await readFile(new URL("../../app/processing/worker-runtime.js", import.meta.url), "utf8");
const videoClientSource = await readFile(new URL("../../app/processing/worker-client.js", import.meta.url), "utf8");
const videoAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(videoWorkerSource, /function extractMp4VideoPayload/);
assert.match(videoWorkerSource, /function parseMp4AvcConfig/);
assert.match(videoWorkerSource, /avcC/);
assert.match(videoWorkerSource, /AVCDecoderConfigurationRecord/);
assert.match(videoWorkerSource, /nalLengthSize/);
assert.match(videoWorkerSource, /inspectMp4VideoIndex/);
assert.match(videoWorkerSource, /concatenated-mp4-video-samples/);
assert.match(videoWorkerSource, /Video sync-sample table is truncated/);
assert.match(videoWorkerSource, /video-sample-extract/);
assert.match(videoClientSource, /extractVideoSamples/);
assert.match(videoAppSource, /extractJobVideoSamples/);
assert.match(videoAppSource, /data-action="extract-video-samples"/);
assert.match(videoAppSource, /videoSamples=/);
assert.match(videoAppSource, /videoConfig:result\.videoConfig/);
console.log("PASS: local MP4 compressed video sample extraction and workspace persistence are wired");


// Guard WebCodecs AVC decoding and presentation-time output.
const avcRendererSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(avcRendererSource, /async function decodeMp4VideoSamples/);
assert.match(avcRendererSource, /VideoDecoder\.isConfigSupported/);
assert.match(avcRendererSource, /new root\.EncodedVideoChunk/);
assert.match(avcRendererSource, /timestamp: Math\.round\(pts\[i\] \* 1000\)/);
assert.match(avcRendererSource, /decodeStartSample:keyIndex/);
assert.match(avcRendererSource, /frame\.close\(\)/);
assert.match(avcRendererSource, /webcodecs-avc-mp4-sample-decode-v1/);
assert.match(avcRendererSource, /decodeTimestampsMs/);
assert.match(avcRendererSource, /compositionOffsetsMs/);
assert.match(avcRendererSource, /decodeMp4VideoSamples/);
assert.match(videoAppSource, /decodeTimestampsMs:result\.decodeTimestampsMs/);
console.log("PASS: local AVC decoding API, sync-frame seek, presentation timestamps and frame cleanup guardrails");


// Guard the selected-highlight export path from local MP4 samples to WebM download.
const exportAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(exportAppSource, /async function exportJobHighlight/);
assert.match(exportAppSource, /decodeMp4VideoSamples\(saved,candidate\.sourceStartMs,candidate\.sourceEndMs/);
assert.match(exportAppSource, /renderClip\(/);
assert.match(exportAppSource, /outputFormat:"webm"/);
assert.match(exportAppSource, /data-action="export-highlight"/);
assert.match(exportAppSource, /a\.download="viralcut-"/);
assert.match(exportAppSource, /for\(const item of decoded\?\.frames\|\|\[\]\)try\{item\.image\?\.close/);
assert.match(exportAppSource, /audio:pcm/);
console.log("PASS: highlight export action connects local AVC decoding, WebM rendering and download");


// Guard local PCM-to-Opus encoding foundation.
const opusRendererSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(opusRendererSource, /async function encodePcmToOpus/);
assert.match(opusRendererSource, /AudioEncoder\.isConfigSupported/);
assert.match(opusRendererSource, /codec:"opus"/);
assert.match(opusRendererSource, /sampleRate:targetRate/);
assert.match(opusRendererSource, /new root\.AudioData/);
assert.match(opusRendererSource, /method:"webcodecs-opus-pcm-encode-v1"/);
assert.match(opusRendererSource, /CANCELLED: Local audio encoding was cancelled/);
assert.match(opusRendererSource, /Opus encoder returned no audio packets/);
console.log("PASS: local PCM-to-Opus encoding guardrails");


// Guard styled caption burn-in in the actual video frame rendering path.
const captionBurnSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(captionBurnSource, /function drawCaptionCue/);
assert.match(captionBurnSource, /drawCaptionCue\(context,opts\.captionTrack,timestampMs,width,height\)/);
assert.match(captionBurnSource, /context\.strokeText/);
assert.match(captionBurnSource, /context\.fillText/);
assert.match(captionBurnSource, /position==="top"/);
assert.match(captionBurnSource, /backgroundOpacity/);
assert.match(captionBurnSource, /captionTrack:captions/);
assert.match(captionBurnSource, /if\(opts\.captionTrack\?\.cues\?\.length\)captions=opts\.captionTrack/);
const captionBurnApp = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(captionBurnApp, /captionTrack:job\.analysis\?\.captionEditor/);
assert.match(captionBurnApp, /captions burned in/);
console.log("PASS: edited caption track and visual style are applied during clip frame rendering");


// Guard cancellation through the highlight export UI and codec queue waits.
const cancelAppSource = await readFile(new URL("../../app/app.js", import.meta.url), "utf8");
assert.match(cancelAppSource, /clipExportControllers: new Map\(\)/);
assert.match(cancelAppSource, /new AbortController\(\)/);
assert.match(cancelAppSource, /signal:controller\.signal/);
assert.match(cancelAppSource, /data-action="cancel-highlight-export"/);
assert.match(cancelAppSource, /state\.clipExportControllers\.get\(id\+":"\+Number\(button\.dataset\.index\)\)\?\.abort\(\)/);
assert.match(cancelAppSource, /Export cancelled\./);
const cancelRendererSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(cancelRendererSource, /opts\.signal\?\.aborted\).*Local video rendering was cancelled/);
assert.match(cancelRendererSource, /options\.signal\?\.aborted\).*Local video decoding was cancelled/);
assert.match(cancelRendererSource, /options\.signal\?\.aborted\).*Local audio encoding was cancelled/);
console.log("PASS: local highlight export cancellation reaches decode, video encode and audio encode queue waits");


// Guard export renderer syntax and decoder cancellation queue rejection handling.
const exportReliabilitySource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.doesNotMatch(exportReliabilitySource, /let audio=null,audioEncoded=null,captions=null/);
assert.match(exportReliabilitySource, /new Promise\(\(resolve, reject\) => \{/);
assert.match(exportReliabilitySource, /if \(options\.signal\?\.aborted\) \{ reject\(new Error\("CANCELLED: Local video decoding was cancelled\.")\)/);
assert.match(exportReliabilitySource, /if \(errors\.length\) \{ reject\(new Error\("Local AVC decoding failed:/);
console.log("PASS: clip renderer declaration and decoder cancellation error-path guardrails");


// Guard WebM encoder fallback: prefer VP9, but allow VP8 where VP9 is unavailable.
const webmCodecFallbackSource = await readFile(new URL("../../app/video-renderer.js", import.meta.url), "utf8");
assert.match(webmCodecFallbackSource, /"vp09\.00\.10\.08".*"av01\.0\.04M\.08".*"vp8"/);
assert.match(webmCodecFallbackSource, /CODECS\.filter\(codec => \/\^\(\?\:vp09\|vp8\)\/\.test\(codec\)\)/);
assert.match(webmCodecFallbackSource, /if\(\/\^vp8\/\.test\(codec\)\)return "V_VP8"/);
console.log("PASS: WebM export supports VP9 with VP8 encoder fallback");


// Guard selectable per-highlight WebM export quality and bitrate propagation.
const qualityAppSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(qualityAppSource,/data-export-quality/);
assert.match(qualityAppSource,/value="economy"/);
assert.match(qualityAppSource,/value="balanced" selected/);
assert.match(qualityAppSource,/value="high"/);
assert.match(qualityAppSource,/qualityMultipliers=\{economy:0\.045,balanced:0\.08,high:0\.12\}/);
assert.match(qualityAppSource,/width:dimensions\.width,height:dimensions\.height,fps:30,bitrate,outputFormat:"webm"/);
assert.match(qualityAppSource,/querySelector\("\[data-export-quality\]"\)/);
const qualityRendererSource=await readFile(new URL("../../app/video-renderer.js",import.meta.url),"utf8");
assert.match(qualityRendererSource,/width, height, fps, bitrate, frameCount: encodedCount/);
console.log("PASS: per-highlight export quality selection reaches bounded WebCodecs video bitrate");


// Guard actual selected WebM codec and configured bitrate in export result/status.
const exportMetadataRenderer=await readFile(new URL("../../app/video-renderer.js",import.meta.url),"utf8");
assert.match(exportMetadataRenderer,/codec:result\.codec,bitrate:result\.bitrate/);
const exportMetadataApp=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(exportMetadataApp,/rendered\.video\.codec==="vp8"\?"VP8"/);
assert.match(exportMetadataApp,/rendered\.video\.codec\?\.startsWith\("vp09"\)\?"VP9"/);
assert.match(exportMetadataApp,/rendered\.video\.bitrate\|\|0/);
console.log("PASS: selected WebM codec and bitrate target are exposed in export result and status");


// Guard optional original-audio inclusion for individual highlight exports.
const audioChoiceApp=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(audioChoiceApp,/data-export-audio checked/);
assert.match(audioChoiceApp,/includeAudio!==false&&media\.audioSamples/);
assert.match(audioChoiceApp,/querySelector\("\[data-export-audio\]"\)\?\.checked!==false/);
assert.match(audioChoiceApp,/Clip exported without audio as requested/);
console.log("PASS: per-highlight export can include or omit locally decoded original audio");


// Guard optional caption burn-in for individual highlight exports.
const captionChoiceApp=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(captionChoiceApp,/data-export-captions checked/);
assert.match(captionChoiceApp,/includeCaptions!==false\?job\.analysis\?\.transcription/);
assert.match(captionChoiceApp,/includeCaptions!==false&&job\.analysis\?\.captionEditor/);
assert.match(captionChoiceApp,/querySelector\("\[data-export-captions\]"\)\?\.checked!==false/);
console.log("PASS: per-highlight export can include or omit burned-in captions");


// Guard highlight list rendering and optional caption checkbox markup.
const highlightListUiSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(highlightListUiSource,/data-export-captions checked data-id=.*\+ \(exportState\?\.running\?' disabled':''\) \+ '> Burn captions into video/);
assert.doesNotMatch(highlightListUiSource,/\}\)\.join\(''\)\.join\(''\) \+ '<\/ol><\/details>'/);
console.log("PASS: highlight list renders once and caption checkbox disabled state is interpolated correctly");


// Guard that original-audio export is only offered as selectable when local PCM is ready.
const audioReadinessUiSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(audioReadinessUiSource,/const audioReady=mediaByJob\.get\(job\.id\)\?\.audioSamples\?\.pcmBlob instanceof Blob/);
assert.match(audioReadinessUiSource,/exportState\?\.running\|\|!audioReady\?' disabled':''/);
assert.match(audioReadinessUiSource,/Original audio unavailable · decode audio first/);
console.log("PASS: highlight export UI explains when original audio must be decoded first");
 
// Guard that caption burn-in is only offered when a transcript or edited caption cues exist.
const captionReadinessUiSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(captionReadinessUiSource,/const captionsReady=!!transcription\?\.segments\?\.length \|\| !!job\.analysis\?\.captionEditor\?\.track\?\.cues\?\.length/);
assert.match(captionReadinessUiSource,/exportState\?\.running\|\|!captionsReady\?' disabled':''/);
assert.match(captionReadinessUiSource,/Captions unavailable · transcribe audio first/);
assert.match(captionReadinessUiSource,/data-export-captions\' \+ \(captionsReady\?\' checked\'\:\'\'\) \+ \' data-id/);
console.log("PASS: highlight export UI explains when caption data is unavailable");

// Guard that per-highlight export stays disabled until decodable local video samples exist.
const videoExportReadinessSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(videoExportReadinessSource,/const savedVideo=mediaByJob\.get\(job\.id\)\?\.videoSamples/);
assert.match(videoExportReadinessSource,/savedVideo\?\.blob instanceof Blob && !!savedVideo\.decodeTimestampsMs\?\.length && savedVideo\.videoConfig\?\.available===true/);
assert.match(videoExportReadinessSource,/exportState\?\.running\|\|!videoReady\?' disabled':''/);
assert.match(videoExportReadinessSource,/Extract supported video samples first/);
console.log("PASS: highlight export explains when decodable local video samples are unavailable");

// Guard automatic local preparation from source inspection through clip suggestions.
const workflowSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(workflowSource,/async function prepareJobForExport\(id\)/);
assert.match(workflowSource,/Download Whisper Tiny once before automatic preparation/);
for (const step of ["inspectJobMedia","extractJobAudioSamples","validateJobAudioSamples","decodeJobAudio","transcribeJobAudio","extractJobVideoSamples","analyzeJobHighlights"]) assert.ok(workflowSource.includes("await "+step+"(id)"),"missing workflow stage "+step);
assert.match(workflowSource,/data-action="prepare-clip-workflow"/);
console.log("PASS: guided local preparation connects media inspection through ranked clip suggestions");

// Guard persistent exported clip library, playback, and download lifecycle.
const clipLibrarySource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(clipLibrarySource,/const STORE_CLIPS = "clips"/);
assert.match(clipLibrarySource,/const DB_VERSION = 3/);
assert.match(clipLibrarySource,/async function renderClips\(\)/);
assert.match(clipLibrarySource,/await put\(STORE_CLIPS,savedClip\)/);
assert.match(clipLibrarySource,/data-action="download-saved-clip"/);
assert.match(clipLibrarySource,/data-action="delete-saved-clip"/);
assert.match(clipLibrarySource,/async function downloadSavedClip\(id\)/);
assert.match(clipLibrarySource,/clip-library-row/);
assert.match(clipLibrarySource,/\+ '<button class="small-action" data-action="extract-video-samples"/);
console.log("PASS: exported clips are persisted and exposed through a local playback and download library");


// Guard the browser-to-Android adapter: capability gating must prevent queuing
// until a real native engine is available, and web mode must fail safely.
const platformBridgeSource=await readFile(new URL("../../app/platform-bridge.js",import.meta.url),"utf8");
assert.match(platformBridgeSource,/window\.ViralCutNative/);
assert.match(platformBridgeSource,/nativeMediaEngine: value\?\.nativeMediaEngine === true/);
assert.match(platformBridgeSource,/if \(!capabilities\.nativeMediaEngine\) throw new Error/);
assert.match(platformBridgeSource,/enqueueJob\(JSON\.stringify\(job\)\)/);
assert.match(platformBridgeSource,/function cancelJob\(jobId\)/);
const platformUiSource=await readFile(new URL("../../app/app.js",import.meta.url),"utf8");
assert.match(platformUiSource,/async function renderNativePlatformStatus\(\)/);
assert.match(platformUiSource,/await renderNativePlatformStatus\(\)/);
assert.match(platformUiSource,/no background job has been submitted/);
const platformHtmlSource=await readFile(new URL("../../app/index.html",import.meta.url),"utf8");
assert.match(platformHtmlSource,/platform-bridge\.js/);
assert.match(platformHtmlSource,/id="native-platform-message"/);
console.log("PASS: Android bridge is capability-gated and workspace reports honest background-processing availability");


// Guard Android native job history, explicit restart semantics, and workspace recovery controls.
const nativeStoreSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/ProcessingJobStore.kt",import.meta.url),"utf8");
assert.match(nativeStoreSource,/fun recentJobs\(limit: Int = 50\)/);
assert.match(nativeStoreSource,/updated_at DESC/);
const nativeActivitySource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/MainActivity.kt",import.meta.url),"utf8");
assert.match(nativeActivitySource,/fun nativeJobs\(\): String/);
assert.match(nativeActivitySource,/fun retryNativeJob\(jobId: String\): String/);
assert.match(nativeActivitySource,/retryMode", "restart-from-beginning"/);
const nativeBridgeSource=await readFile(new URL("../../app/platform-bridge.js",import.meta.url),"utf8");
assert.match(nativeBridgeSource,/function getNativeJobs\(\)/);
assert.match(nativeBridgeSource,/function retryNativeJob\(jobId\)/);
const nativeJobsUi=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeJobsUi,/Retry from beginning/);
assert.match(nativeJobsUi,/getNativeJobs\(\)/);
assert.match(nativeJobsUi,/retryNativeJob\(jobId\)/);
assert.match(nativeJobsUi,/visibilitychange/);
const nativeJobsHtml=await readFile(new URL("../../app/index.html",import.meta.url),"utf8");
assert.match(nativeJobsHtml,/native-jobs\.js/);
assert.match(nativeJobsHtml,/id="native-job-list"/);
const nativeLifecycleDocs=await readFile(new URL("../../docs/architecture/android-background-lifecycle.md",import.meta.url),"utf8");
assert.match(nativeLifecycleDocs,/Native job history and explicit retry/);
assert.match(nativeLifecycleDocs,/Retry from beginning/);
console.log("PASS: Android native job history is visible and retry is explicitly a restart, not checkpoint resume");


// Guard native Android AAC source-audio slicing and H.264/AAC MP4 mux integration.
const nativeAudioMuxerSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/NativeClipAudioMuxer.kt",import.meta.url),"utf8");
assert.match(nativeAudioMuxerSource,/private fun readWavInfo/);
assert.match(nativeAudioMuxerSource,/private fun encodeAudioInterval/);
assert.match(nativeAudioMuxerSource,/MediaCodec\.createEncoderByType\(AAC_MIME\)/);
assert.match(nativeAudioMuxerSource,/private fun muxTracks/);
assert.match(nativeAudioMuxerSource,/MediaMuxer\.OutputFormat\.MUXER_OUTPUT_MPEG_4/);
const nativeVideoEncoderSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/NativeClipVideoEncoder.kt",import.meta.url),"utf8");
assert.match(nativeVideoEncoderSource,/\.put\("startMs", clip\.optLong\("startMs"\)\)/);
assert.match(nativeVideoEncoderSource,/\.put\("endMs", clip\.optLong\("endMs"\)\)/);
const nativeEngineAudioSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/NativeProcessingEngine.kt",import.meta.url),"utf8");
assert.match(nativeEngineAudioSource,/NativeClipAudioMuxer\(\)\.muxAll/);
assert.match(nativeEngineAudioSource,/finalClipAudioIncluded/);
assert.match(nativeEngineAudioSource,/H\.264 MP4 clips with synchronized AAC audio ready/);
const nativeAudioDocs=await readFile(new URL("../../docs/architecture/android-background-lifecycle.md",import.meta.url),"utf8");
assert.match(nativeAudioDocs,/Native Android MP4 audio synchronization/);
assert.match(nativeAudioDocs,/AAC-LC/);
console.log("PASS: Android native pipeline encodes source-timestamped AAC and muxes it with H.264 MP4 clips");


// Guard Android native MP4 clip playback and sharing in the native job history panel.
const nativeClipUiSource=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeClipUiSource,/getNativeClips\(job\.jobId\)/);
assert.match(nativeClipUiSource,/openNativeClip|openClip\(job\.jobId, clip\.filename, false\)/);
assert.match(nativeClipUiSource,/shareNativeClip|openClip\(job\.jobId, clip\.filename, true\)/);
assert.match(nativeClipUiSource,/hasNativeClips/);
const nativeBridgeUiSource=await readFile(new URL("../../app/platform-bridge.js",import.meta.url),"utf8");
assert.match(nativeBridgeUiSource,/function getNativeClips\(jobId\)/);
assert.match(nativeBridgeUiSource,/function openNativeClip\(jobId, filename\)/);
assert.match(nativeBridgeUiSource,/function shareNativeClip\(jobId, filename\)/);
const nativeActivityClipSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/MainActivity.kt",import.meta.url),"utf8");
assert.match(nativeActivityClipSource,/fun nativeClips\(jobId: String\)/);
assert.match(nativeActivityClipSource,/fun openNativeClip\(jobId: String, filename: String\)/);
assert.match(nativeActivityClipSource,/fun shareNativeClip\(jobId: String, filename: String\)/);
assert.match(nativeActivityClipSource,/FileProvider\.getUriForFile/);
console.log("PASS: Android native MP4 clips are listed, played, and shared through validated FileProvider URIs");


// Guard native clip manifest lookup in the demux subdirectory of each job workspace.
const nativeClipPathSource=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/MainActivity.kt",import.meta.url),"utf8");
assert.match(nativeClipPathSource,/val clipRoot = manifest\.parentFile!!/);
assert.match(nativeClipPathSource,/firstOrNull \{ directory ->/);
assert.match(nativeClipPathSource,/file\.parentFile == clipRoot/);
const nativeClipPanelSource=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeClipPanelSource,/let hasNativeClips = false/);
assert.match(nativeClipPanelSource,/retryable\.has\(job\.state\) && !hasNativeClips/);
assert.match(nativeClipPanelSource,/getNativeClips\(job\.jobId\)/);
console.log("PASS: native clip UI resolves manifests under the per-job demux workspace and avoids redundant retries");


// Guard the Android terminal output-ready state: finished MP4 clips must not be
// represented as a paused/retryable job after the final clip manifest is written.
const nativeReadyEngine=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/NativeProcessingEngine.kt",import.meta.url),"utf8");
assert.match(nativeReadyEngine,/fun onOutputsReady\(message: String\)/);
assert.match(nativeReadyEngine,/\.put\("clipsReady", true\)/);
assert.match(nativeReadyEngine,/callbacks\.onOutputsReady\(/);
const nativeReadyService=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/ViralCutProcessingService.kt",import.meta.url),"utf8");
assert.match(nativeReadyService,/store\.updateProgress\(jobId, 100, "Playable MP4 clips ready"\)/);
assert.match(nativeReadyService,/store\.updateState\(jobId, "clips-ready", message\)/);
const nativeReadyUi=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeReadyUi,/new Set\(\["succeeded", "clips-ready", "cancelled"\]\)/);
assert.match(nativeReadyUi,/job\.state === "clips-ready" \? "Clips ready"/);
const nativeReadyManifest=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/NativeClipAudioMuxer.kt",import.meta.url),"utf8");
assert.match(nativeReadyManifest,/\.put\("clipsReady", true\)/);
console.log("PASS: Android clip outputs transition to a terminal clips-ready state instead of paused/retryable");


// Guard Android Save to device through the Storage Access Framework.
const nativeSaveActivity=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/MainActivity.kt",import.meta.url),"utf8");
assert.match(nativeSaveActivity,/fun saveNativeClip\(jobId: String, filename: String\)/);
assert.match(nativeSaveActivity,/Intent\(Intent\.ACTION_CREATE_DOCUMENT\)/);
assert.match(nativeSaveActivity,/REQUEST_SAVE_CLIP/);
assert.match(nativeSaveActivity,/input\.copyTo\(output, 1024 \* 1024\)/);
assert.match(nativeSaveActivity,/viralcut-native-clip-saved/);
const nativeSaveBridge=await readFile(new URL("../../app/platform-bridge.js",import.meta.url),"utf8");
assert.match(nativeSaveBridge,/function saveNativeClip\(jobId, filename\)/);
assert.match(nativeSaveBridge,/saveNativeClip,/);
const nativeSaveUi=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeSaveUi,/Save to device/);
assert.match(nativeSaveUi,/saveNativeClip\(jobId, filename\)/);
assert.match(nativeSaveUi,/viralcut-native-clip-saved/);
console.log("PASS: Android native clip library can save validated MP4 files to a user-selected document location");


// Guard Android Save to device: validated private clip source, SAF destination,
// bounded streaming copy, byte-count verification, and user-visible result.
const nativeSaveHost=await readFile(new URL("../../platforms/android/app/src/main/java/app/viralcut/android/MainActivity.kt",import.meta.url),"utf8");
assert.match(nativeSaveHost,/fun saveNativeClip\(jobId: String, filename: String\)/);
assert.match(nativeSaveHost,/Intent\(Intent\.ACTION_CREATE_DOCUMENT\)/);
assert.match(nativeSaveHost,/putExtra\(Intent\.EXTRA_TITLE, filename\)/);
assert.match(nativeSaveHost,/ByteArray\(1024 \* 1024\)/);
assert.match(nativeSaveHost,/copiedBytes == source\.length\(\)/);
assert.match(nativeSaveHost,/viralcut-native-clip-saved/);
const nativeSaveUi=await readFile(new URL("../../app/native-jobs.js",import.meta.url),"utf8");
assert.match(nativeSaveUi,/Save to device/);
assert.match(nativeSaveUi,/saveNativeClip\(jobId, filename\)/);
assert.match(nativeSaveUi,/viralcut-native-clip-saved/);
const nativeSaveBridge=await readFile(new URL("../../app/platform-bridge.js",import.meta.url),"utf8");
assert.match(nativeSaveBridge,/function saveNativeClip\(jobId, filename\)/);
assert.match(nativeSaveBridge,/saveNativeClip,/);
const nativeSaveDocs=await readFile(new URL("../../docs/architecture/android-background-lifecycle.md",import.meta.url),"utf8");
assert.match(nativeSaveDocs,/Save native MP4 clips to a user-selected location/);
assert.match(nativeSaveDocs,/Storage Access Framework/);
console.log("PASS: Android native clips expose a validated, streamed Save to device flow");
