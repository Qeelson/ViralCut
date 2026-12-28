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
