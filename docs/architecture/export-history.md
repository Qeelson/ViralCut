# Local export history

Phase 10, Step 99.

## What is recorded

The renderer core now defines an append-oriented export-history model with one entry per successfully delivered clip:

- Job ID and clip ID
- Display title and exported filename
- Canonical local output path
- Export timestamp in Unix milliseconds
- Verified non-zero file size

A record can be created only when the corresponding manifest item is already `Delivered` and the output file exists, is non-empty, and has the expected manifest filename. Duplicate job/clip entries are rejected.

## Persistence

The host chooses a private local application-data path and calls `ExportHistory::load` and `save`. The versioned `VCEXPORT1` line format hex-encodes text fields, so tabs, newlines, Unicode, and path characters cannot corrupt record boundaries. Saving writes and syncs a same-directory staging file before publishing it. History remains local; no account, server, or cloud service is involved.

The model can return entries newest-first for a future history screen. It does not delete exported media when a history entry is removed, and it does not imply the output file will remain available forever. The UI should offer an open/reveal action only after checking that the recorded path still exists.

## Platform integration still required

Android and desktop hosts must select appropriate private app-data locations, call the record/save methods after successful export, and provide history UI. Android storage permissions and user-selected document URIs need platform-specific adapters; the shared core currently stores filesystem paths.

## Verification status

Tests cover save/reload, title/path-safe encoding, newest-first ordering, non-delivered/missing clips, duplicate entries, and malformed records. They have been added but not executed here. Cross-platform persistence and crash-recovery behaviour remain to be tested on real targets.
