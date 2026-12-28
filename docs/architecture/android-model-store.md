# Android private model access

Phase 5, Step 41

## Purpose

Bridge the shared managed-model inventory to the Android whisper.cpp runtime without exposing raw paths to the browser UI or accepting arbitrary file locations.

## Private storage boundary

`AndroidManagedModelStore` resolves files only beneath the Android app's private `filesDir/managed-models` directory. The resolver accepts a typed inventory record and a single opaque filename reference. It rejects:

- absolute paths, path separators, traversal, and symbolic-link escapes;
- missing, unreadable, or non-regular files;
- unsupported inventory states or records not marked checksum-verified;
- file-size mismatches;
- invalid SHA-256 metadata or digest mismatches.

The model file is streamed through SHA-256 verification before a `VerifiedModelFile` token is returned. The token carries the exact model ID and version and is required by `AndroidWhisperRuntime.loadModel()`.

## Security notes

- The app-private internal directory is used, not shared storage or an arbitrary SAF URI.
- No model URL is accepted and no network request is made.
- The web UI receives opaque inventory metadata, never a filesystem path.
- The checksum is revalidated at model-load time, not trusted solely because an earlier download completed.
- A changed file fails closed and must be repaired or re-downloaded through the approved installer.
- Model file access and inference should run on a worker thread. Hashing a large model is intentionally streaming and does not load the whole file into memory.

## Integration boundary

The current class consumes a typed `ManagedModelRecord`. The persistent Android inventory database, atomic staging/promotion implementation, and synchronization with the shared JavaScript inventory contract are still future work. The store class does not claim that a model is installed.

## Remaining validation

Android compilation, path traversal tests, symlink tests, missing-file tests, size/hash mismatch tests, and actual model load tests are required. No model binary is included in the repository.
