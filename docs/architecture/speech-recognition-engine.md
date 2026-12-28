# ViralCut local speech recognition engine

## Decision

ViralCut selects [whisper.cpp](https://github.com/ggml-org/whisper.cpp) as its first local speech-recognition engine. It is an MIT-licensed C/C++ implementation of Whisper with documented support for Android, Windows, macOS, Linux, and WebAssembly. It supports CPU inference and platform-specific acceleration paths. The WebAssembly example runs inference in the browser without sending audio off-device, although upstream warns that browser performance and memory use constrain larger models.

The first model is **Whisper Tiny multilingual** (ggml-tiny.bin). The upstream model table lists approximately 75 MiB of model storage and approximately 273 MB of runtime memory. These are upstream estimates, not measured ViralCut requirements. Tiny multilingual is chosen over Tiny English-only as the initial general-purpose baseline. Actual speed, memory pressure, language accuracy, battery use, and thermal behavior must be measured on supported device classes before setting recommendations.

Sources:
- [whisper.cpp upstream repository and platform support](https://github.com/ggml-org/whisper.cpp)
- [whisper.cpp WebAssembly example and browser limitations](https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm)
- [Whisper Tiny model file](https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin)

## Integration boundary

The browser workspace now includes a platform-neutral speech-engine registry at app/speech/speech-engine.js. It declares the selected engine and model metadata, exposes a stable backend registration point, and defines a session-creation boundary. The WebAssembly worker adapter and native Android/desktop adapters can register behind this same contract without changing the processing-job format.

The registry intentionally reports inference as unavailable until a real backend is packaged and registered. It does not fake transcription or silently call a hosted service. Model downloading, integrity verification, cache storage, and model loading are subsequent roadmap tasks. The initial registry only declares the upstream model location and expected size; it does not download or commit model weights.

## Audio input contract

A future backend session will accept locally stored decoded audio and metadata through the shared speech adapter. The current audio pipeline produces interleaved Float32 PCM with sample rate and channel metadata. Whisper integration must explicitly prepare the input format required by the selected runtime, including channel conversion and resampling where needed. Timestamped segment output will be normalized by later transcription stages.

## Privacy and resource policy

- No paid API, hosted inference, remote transcoding, or automatic audio upload.
- Model weights are downloaded by the user-facing local model manager in a later step and stored in device-local cache.
- Model weights must not be committed to Git.
- Backend adapters must support cancellation, progress, bounded memory, and explicit unsupported-device errors.
- Tiny is only the initial model option. Device profiling may require a smaller quantized variant or disable transcription on low-memory devices.
- Browser WebAssembly is a development/compatibility backend, not a guarantee of screen-off processing. Native background processing remains a separate platform requirement.


## Local model download and storage

The workspace includes a local model manager for the multilingual Whisper Tiny GGML artifact. The download is pinned to upstream repository revision `5359861c739e955e79d9a303bcbc70fb988958b1`, with expected size 77,691,713 bytes and SHA-256 `be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21`. The checksum and size are recorded in the speech model manifest. The artifact is fetched from the Hugging Face model repository over HTTPS; no model file is hosted in the ViralCut repository.

The workspace upgrades its existing IndexedDB database from version 1 to version 2 by adding a dedicated `models` object store. Existing media and job stores are preserved. A user-triggered download streams response chunks, reports progress, supports cancellation, rejects unexpected or incomplete file sizes, computes SHA-256 with Web Crypto, and writes the model record only after successful verification. A cancelled, truncated, oversized, or checksum-mismatched download is not stored. Users can remove the cached model to reclaim local storage.

Before downloading, ViralCut checks the browser's estimated remaining quota when the Storage API exposes it. Browsers may still enforce lower quotas or evict non-persistent storage. The checksum step currently materializes the completed Blob as an ArrayBuffer, temporarily increasing memory use by approximately one model-file size. Downloading requires an internet connection; once stored, the model artifact itself is local. This step does not yet load the model into an inference runtime or perform transcription.

Artifact provenance:
- [Pinned upstream model artifact](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-tiny.bin)
- [Upstream model card and model variants](https://huggingface.co/ggerganov/whisper.cpp)
- [SHA-256 and exact file-size reference](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-tiny.bin)


## Model loading and initialization boundary

The speech-engine registry now has an explicit model lifecycle: it validates that the selected local model Blob or ArrayBuffer matches the pinned manifest size, delegates initialization to a registered local backend, tracks the active model session, and exposes an unload operation that disposes the session. Initialization failures are surfaced with stable error codes; a failed or absent backend never marks the model as loaded.

The workspace exposes an Initialize model action after the model has been downloaded and checksum-verified. The GitHub Pages workflow now builds and deploys the pinned local WebAssembly runtime, and the workspace registers it when cross-origin isolation is available. The actual runtime build and device initialization have not been verified.

Upstream's browser example requires an Emscripten-built runtime. Its documented C++ binding initializes a model from a path in the runtime's virtual filesystem (`Module.init(path_model)`), so a production adapter must package a pinned local runtime, copy the verified model bytes into that runtime filesystem, and create the inference context off the page's main thread. ViralCut must not load the runtime from a CDN. The upstream example also notes SIMD requirements and browser memory/performance limits. The actual runtime build and worker adapter remain required before this step can be marked fully complete.

References:
- [whisper.cpp WebAssembly build and runtime requirements](https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm)
- [upstream Emscripten model initialization binding](https://github.com/ggml-org/whisper.cpp/blob/master/examples/whisper.wasm/emscripten.cpp)


## Reproducible browser runtime package

The GitHub Pages workflow now builds the browser runtime from the upstream `v1.9.6` release using the pinned `emscripten/emsdk:7.0.5` build image. It builds only the `libmain` WebAssembly target, disables single-file embedding, checks that both `libmain.js` and `libmain.wasm` exist, and passes those generated files to the Pages deployment as a short-lived Actions artifact. The runtime binaries are build outputs, not committed source files. A separate manual workflow can build and upload the same runtime artifact for inspection.

The browser worker imports the locally deployed runtime, copies the already checksum-verified model Blob into Emscripten's virtual filesystem, and calls the upstream `Module.init` binding. It refuses to initialize unless cross-origin isolation and SharedArrayBuffer are available. A small app-scoped service worker adds the required COOP/COEP response headers on GitHub Pages; the workspace registers it and reloads once so the page can become cross-origin isolated. Model memory is released through the upstream `Module.free` binding when the user removes the cached model.

The upstream browser example uses pthreads, SIMD, and an Emscripten virtual filesystem; it documents browser memory/performance constraints and a short maximum audio duration for its demo. ViralCut now packages the runtime and submits short local PCM audio for transcription. The build/deployment workflow and actual browser initialization and transcription still require a Pages deployment and device check before they can be treated as operationally verified.

Sources:
- [whisper.cpp v1.9.6 release](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6)
- [upstream WebAssembly build instructions](https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm)
- [upstream model initialization and cleanup bindings](https://github.com/ggml-org/whisper.cpp/blob/master/examples/whisper.wasm/emscripten.cpp)


## Local speech-to-text processing

The dedicated Whisper worker now accepts a locally stored Float32 PCM Blob, validates its byte count and audio metadata, mixes multi-channel audio to mono, and resamples it to Whisper's 16 kHz input rate. It calls the pinned WebAssembly binding's full_default inference function, waits for its background inference thread to finish, then reads actual transcript text and segment timestamps through ViralCut's small Emscripten binding extension. Transcript results are returned to the workspace and persisted alongside the source media in IndexedDB.

The upstream browser example uses a bounded audio buffer. ViralCut now applies that constraint per chunk and handles longer recordings through sequential local chunking. The language selector offers English, Hausa, Yoruba, Igbo, French, Arabic, Spanish, Portuguese, and Swahili. The browser runtime uses the greedy decoding strategy provided by the upstream example. It reports stage-level progress; the current upstream binding does not expose fine-grained inference progress or cooperative cancellation while its native worker thread is running.

The Pages and manual runtime workflows apply scripts/build/patch-whisper-wasm.py to the pinned upstream v1.9.6 Emscripten binding before compiling. This adds result accessors for segment count, text, and 10 ms timestamp units. It does not upload audio or transcript data to a server. Tests and device checks have not been run.

Upstream browser documentation describes the WASM SIMD requirement and a 120-second maximum audio buffer for its example. ViralCut's smaller 110-second chunks remain subject to device memory, processing-time, and thermal limits.

Sources:
- https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm
- https://github.com/ggml-org/whisper.cpp/blob/master/examples/whisper.wasm/emscripten.cpp


## Timestamped transcript contract

Step 13 standardizes transcript results as schema version 1 in `docs/architecture/transcript-v1.schema.json`. Whisper's segment offsets are expressed in 10 ms ticks by the upstream API and are normalized to integer milliseconds. Each segment stores local-audio `startMs`/`endMs` and source-video `sourceStartMs`/`sourceEndMs`; the transcript declares a millisecond timebase and source-video timeline origin. The current audio path starts at source offset zero. Chunk-relative times are shifted onto the full recording timeline, and the source offset keeps those times aligned with the original video.

The worker rejects negative, malformed, out-of-order, or out-of-range timestamps. The app validates the returned transcript structure again before saving it to IndexedDB. The project view displays each segment with a millisecond-resolution source timestamp, rather than presenting only one untimed paragraph. Existing earlier transcript records remain readable through the plain-text fallback. These timestamps are Whisper segment boundaries, not word-level alignment. Tests and device checks have not been run.


## Long-audio segmented transcription

Step 14 removes the former 120-second whole-recording limit. The worker reads the stored interleaved Float32 PCM Blob in bounded frame-aligned slices instead of loading the entire recording into a single ArrayBuffer. Each chunk is limited to 110 seconds, with a 4-second overlap and a 106-second advance. Chunks are transcribed sequentially using the already loaded local Whisper context. The overlap reduces the chance of cutting a spoken phrase at a boundary; segment midpoints in the duplicated overlap are assigned to only one chunk so duplicate transcript lines are not intentionally retained.

Chunk-relative Whisper timestamps are shifted onto the full recording's millisecond timeline and then onto the source-video timeline. The combined segments are sorted, re-indexed, and saved only after every chunk succeeds. A failed chunk therefore does not overwrite the previous saved transcript with a partial result. Progress reports the current part and total part count. The transcript schema records chunk count, chunk duration, and overlap. The source PCM remains in IndexedDB and is read locally; no audio is uploaded. Very long files still depend on available local storage, memory, processing time, and device thermal limits. The 256 MiB PCM storage cap from the earlier audio conversion stage still applies. Tests and device checks have not been run.


## Language detection and manual language selection

The speech-language control now defaults to **Automatically detect**. In this mode, the first audio chunk is passed to whisper.cpp with its `auto` language setting. After that chunk completes, the worker reads the detected language from the Whisper context and uses that language for subsequent chunks so a long recording does not switch languages between parts. The resolved short language code is saved as `language`; `languageMode` records whether the user requested automatic detection or selected a language manually, and `requestedLanguage` preserves that original choice.

Users can instead choose English, Hausa, Yoruba, Igbo, French, Arabic, Spanish, Portuguese, or Swahili. Manual selection is passed to Whisper for every chunk. The result also records the language code reported by the runtime. Automatic detection is based on the first chunk, so recordings that change spoken language mid-way are not automatically relabeled per segment. Detection quality depends on clear speech and the Tiny model; users can override it by selecting a language. The build patch exposes the upstream `whisper_full_lang_id` result through a small Emscripten accessor. Tests and device checks have not been run.


## Transcript attached to the processing job

Step 16 connects the completed local transcript to the shared processing job under `job.analysis.transcription`. The media record keeps its existing transcript copy for backward compatibility and local audio provenance. The job record receives the same versioned transcript object, including language metadata, full text, duration, chunk information, and timestamped source-video segments. The update is written only after transcript validation and completion, so a failed transcription does not replace an existing job analysis. The job contract now initializes an empty analysis slot and validates an attached transcript's basic structure. This makes transcript data available to later highlight-detection stages through the shared job record without requiring those stages to know about the IndexedDB media layout. Existing jobs without an analysis field remain valid during migration.


## Transcript attachment to processing jobs

Each completed local transcription is now attached to both the media record and the shared processing job at `job.analysis.transcription`. The processing job is therefore the hand-off point for later analysis stages; they can read the transcript and its source-video timestamps from the job without needing to reconstruct or separately look up the speech worker result. The media record retains its local transcript copy for compatibility and recovery.

The shared job contract validates the attached transcript before a job can be transitioned or reused: schema/timebase, source-video timeline origin, resolved language and selection mode, segment count, ordered indexes, timestamp bounds, source-offset consistency, and non-empty segment text. An invalid transcript cannot silently enter the job's analysis pipeline. The job's existing schemaVersion remains 1, and the optional transcription field remains backward-compatible with older jobs that contain null or no transcript.


## Transcript-based meaningful-moment detection

The workspace exposes an explicit **Analyze transcript for highlights** action after transcription. It runs locally against the timestamped transcript and creates bounded windows using the project's requested clip-duration range. Candidate scores are explainable: the detector records matching cues such as story openings, contrast, explanations, strong claims, questions, specific details, emotional language, takeaways, actionable phrasing, complete thoughts, and natural speech density. It ranks candidates, suppresses heavily overlapping windows, keeps the requested number of top suggestions, and preserves each candidate's source-video start and end times.

This is a lightweight deterministic text heuristic, not a trained semantic model and not an audio/video quality judgment. It can miss subtle moments, misunderstand context, or rank a phrase highly despite weak delivery. The UI shows the transcript excerpt, score, timing, and matched reasons so the user can review the original recording. Results are stored under `job.analysis.highlights` and validated by the shared job contract. No external service is called.


## Strong opening-hook detection

The transcript heuristic now scores the opening portion of each suggested moment separately. It looks for direct questions, counterintuitive claims, curiosity gaps, strong claims, specific stakes, audience relevance, and conflict or tension. Generic introductions and filler openings are penalized. Hook candidates preserve source-video timestamps, include a 0–100 heuristic score and explainable reasons, and are displayed separately from the broader meaningful-moment list. Only candidates meeting the minimum hook score are shown, with up to ten suggestions.

This detects wording patterns, not actual audience retention. It cannot yet judge voice energy, facial expression, visual action, or whether a claim is genuinely surprising. Review the original footage before using a hook.


## Story and explanation structure analysis

Each transcript candidate is checked for narrative structure. Story cues include personal experience, a sequence of events, a turning point, conflict or stakes, and an outcome. Explanation cues include a question or problem, reasoning, clarification, examples, and a conclusion. The analyzer reports a structure type, separate story and explanation scores, a completeness estimate, and matching signals. Structured passages receive a modest ranking adjustment and appear in a dedicated review section with source timestamps.

These are pattern-based estimates from transcript text, not a language model's understanding of the full context. The analyzer cannot guarantee that a story has all necessary context or that an explanation is factually correct. The opening-hook scorer is also evaluated for every candidate before hook suggestions are returned.


## Emotional and engaging moment analysis

The local transcript analyzer now looks for wording associated with joy, fear, frustration, sadness, surprise, tension, relief, humor, empathy and emphatic delivery. It assigns a score and a subtle, moderate or strong label, stores matching signals on each candidate, and surfaces the strongest identified passages in a separate review list. Emotional signals contribute only a small adjustment to the general highlight ranking.

This is transcript-text analysis only. It does not analyze vocal prosody, volume, facial expression, music, or visual emotion, and it can miss sarcasm or context-dependent meaning. Treat the score as a review aid, not a reliable measurement of a person's emotional state.


## Multi-signal clip scoring and ranking

Candidate clips are now ranked using a documented weighted score: transcript content signals (45%), opening-hook strength (20%), story or explanation structure (15%), emotional engagement (10%), and pacing plus sentence completeness (10%). Each candidate stores the component scores, weights and final score. The review UI exposes the breakdown so users can see why a passage ranked highly. Overlap suppression and the requested clip-count limit still apply after ranking.

The weights are heuristic design choices, not empirically calibrated quality predictions. Scores are comparative review aids, not guarantees of virality, audience retention or factual quality.


## Highlight quality and redundancy filtering

Transcript highlight candidates are ranked first, then passed through a quality filter before the requested clip count is selected. The filter removes near-duplicate transcript passages using informative-token and adjacent-phrase overlap, including duplicates that occur at different timestamps. It avoids rejecting short passages when they contain a strong opening hook, a clear story or explanation, or an explicit emotional signal. It also removes very short low-signal passages and passages dominated by filler words when the vocabulary is highly repetitive.

Each retained candidate records its word count, filler ratio, and unique-word ratio. The analysis summary records how many candidates were evaluated, retained for selection, removed as duplicates, and removed as low value. This remains a transcript-based heuristic: it cannot reliably recognize paraphrases, distinguish every repeated topic from a duplicate idea, or judge whether the visual footage makes a passage valuable. Users should review the suggested clips.


## Suggested clip titles

Each selected highlight receives a short title generated from its own transcript text. The title generator prefers a strong opening-hook excerpt when the hook score is high; otherwise it selects a concise sentence with useful transcript cues, falling back to the opening words. Titles are limited to nine words and retain the source excerpt and generation method in the job record so the wording can be traced to the transcript. The title generator does not add facts that are absent from the transcript. Titles are suggestions and should be editable or replaceable during the later clip review workflow.


## User-adjustable highlight goals

The highlight review panel lets users choose 1 to 30 suggested clips and a minimum and maximum duration from 5 to 600 seconds. These settings are stored per processing job under `analysis.highlightSettings`, validated before saving, and passed directly to the local transcript analyzer. Saving changed settings invalidates the previous highlight result so the next analysis reflects the new choices. The defaults are five clips between 30 and 60 seconds. Actual suggestions may be fewer when the transcript does not contain enough eligible, distinct windows.
