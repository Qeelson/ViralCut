# Automatic clip delivery foundation

Phase 10, Step 91.

## Purpose

A completed ViralCut render can contain several independent clips. The delivery manifest gives the desktop and Android hosts one shared contract for listing, selecting and tracking those clips without exposing private filesystem paths to shared processing logic.

## Contract added

`desktop/renderer/src/clip_delivery.rs` defines:

- A manifest tied to one completed render job.
- Per-clip ID, display title, safe MP4 filename, opaque artifact reference, duration, dimensions and delivery state.
- Ready and Delivered states.
- Queries for ready and delivered clips, plus an all-clips-complete check.
- A guarded state transition that marks a clip Delivered only after the platform host has independently verified the exported file.

Validation rejects empty manifests, unsafe identifiers and filenames, path traversal, duplicate clip IDs or filenames, missing artifact references, invalid durations and invalid dimensions.

The module is exported by the existing desktop renderer crate and is platform-neutral. Android can adopt the same data contract in its native delivery adapter.

## Privacy and scope

This is local delivery only. It defines no upload, social publishing, public URL, cloud storage, account login or paid service. Artifact references are opaque IDs rather than paths. The host resolves them through its own private artifact store and chooses an app-managed destination or a user-approved folder.

## Not yet implemented

This step does not copy files, create a ZIP, show a delivery screen, persist delivery state across restarts, or integrate Android MediaStore / desktop save dialogs. Those are later delivery steps. The host must verify file existence, non-zero size, media readability and final destination before calling `mark_delivered`.

## Tests

Unit tests cover individual clip state transitions, completion tracking, unknown/already-delivered clip handling, path traversal rejection and duplicate filenames. Tests have been added but not executed here; no Rust build or device test is claimed.
