# Android local transcription host integration

Phase 5, Step 45

## What is now implemented

The whisper runtime module now includes `AndroidLocalTranscriptionHost`, which orchestrates:
- durable job claiming and interrupted-job recovery;
- app-private model verification through `AndroidManagedModelStore`;
- one model load and native whisper.cpp runtime per job;
- ordered local audio chunk resolution;
- chunk-level inference and source-timeline timestamp mapping;
- durable transcript artifact commits before checkpoint advancement;
- resume validation against source fingerprint, model ID/version/SHA-256, chunk count and all committed artifacts;
- cancellation propagation to native abort, safe-boundary pause, and final transcript validation;
- atomic persistence of the final transcript reference with the completed job state.

## Host app responsibilities

The repository currently contains an Android library module, not a complete Android application. The future app's `Application` class must implement `AndroidTranscriptionJobHost` and delegate to one `AndroidLocalTranscriptionHost` instance:

```kotlin
class ViralCutApplication : Application(), AndroidTranscriptionJobHost {
    private lateinit var localHost: AndroidLocalTranscriptionHost

    override fun onCreate() {
        super.onCreate()
        localHost = AndroidLocalTranscriptionHost(
            context = this,
            audioSource = appAudioArtifactStore,
            transcriptStore = appTranscriptArtifactStore,
            modelResolver = appInstalledModelResolver
        )
    }

    override fun recoverInterruptedJobs() = localHost.recoverInterruptedJobs()

    override fun runTranscriptionJob(jobId: String, reportProgress: (String) -> Unit) =
        localHost.runTranscriptionJob(jobId, reportProgress)

    override fun cancelTranscriptionJob(jobId: String) =
        localHost.cancelTranscriptionJob(jobId)
}
```

The audio and transcript adapters must be implemented by the host app using the real local extraction and transcript storage systems. The model resolver must read the trusted installed-model inventory and return a `VerifiedModelFile` only after the private model store verifies the file. They must never fetch media or transcript data from a server. The audio adapter must validate the source fingerprint and ordered audio references before resume.

## Durable job payload contract

The job is enqueued with a stable ID and JSON payload equivalent to:

```json
{
  "payloadSchemaVersion": 1,
  "sourceFingerprint": "sha256-or-stable-source-fingerprint",
  "model": {
    "modelId": "whisper-base",
    "version": "pinned-version",
    "sha256": "64-character-model-file-sha256"
  },
  "language": "auto",
  "translateToEnglish": false,
  "chunks": [
    {
      "id": "chunk-0000",
      "audioArtifactReference": "opaque-audio-chunk-reference",
      "sourceStartMs": 0,
      "sourceEndMs": 30000
    }
  ]
}
```

The example is a schema illustration, not a verified installable model manifest. The host must supply the exact model inventory values and actual audio artifact references. Do not store filesystem paths, media bytes, access tokens or remote URLs in this payload.

## Important constraints

- Audio artifacts must already be extracted and resampled to 16 kHz mono float32 PCM before this transcription host runs.
- The transcript artifact store must durably write and validate each chunk result before returning its opaque reference.
- The source fingerprint must represent the exact source media and relevant extraction/timeline plan. Reuse is rejected if it changes.
- The model resolver must obtain expected size and storage reference from the trusted installed-model inventory, not the job payload. The runtime re-verifies the model file before loading it.
- Chunk order and source-time bounds must match the plan used when checkpointing.
- The host serializes jobs through the foreground service's single worker. Do not share one runtime instance across concurrent inference jobs.
- A cancellation during native inference discards that in-flight chunk result. The last committed chunk remains resumable.
- Final transcript assembly is validated before `completeWithArtifact()` atomically stores the final reference and completed status.

## Still not verified

The host app, actual media extraction adapter, real transcript artifact store, Android application manifest merge, Gradle project wrapper/root settings, whisper.cpp source checkout, NDK build, and model weights are not present as a complete runnable Android app in this repository. Therefore this integration cannot yet be called end-to-end tested.

The Android CI workflow currently performs readiness checks only. A real Android build and instrumentation suite must be added when the host application scaffold and pinned dependencies exist. Physical-device testing, including the Pixel 6 Pro, remains outstanding.
