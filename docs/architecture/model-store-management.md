# ViralCut local model storage and management

Phase 5, Step 38

## Purpose

Define how locally installed AI models are inventoried, protected while jobs use them, upgraded, rolled back, and removed. The shared manager contains validation and lifecycle coordination only. Android and desktop native adapters remain responsible for the actual filesystem, permissions, locking, atomic moves, and storage accounting.

## Managed model inventory

Each installed model record must include:
- Stable model ID and exact version.
- Backend and file format.
- Exact file size and SHA-256 checksum.
- Managed local storage reference (opaque to the shared UI).
- Model-weight and runtime licences.
- Installation and last-used timestamps when available.
- Explicit state and local-availability/checksum-verification flags.

The inventory also reports store usage and capacity. The summary distinguishes installed model bytes from total reported store usage because staging files, metadata, and other managed data may occupy additional space. Browser origin quota is not a substitute for native device free space.

## Model lifecycle states

- `available`: verified model can be selected for a new job.
- `in_use`: one or more jobs hold a lease on this exact model version.
- `removal_pending`: user requested removal while a job was still using it; deletion waits until leases are released.
- `missing`: inventory references a file that is no longer present.
- `corrupt`: integrity verification failed; do not load it for inference.
- `unsupported`: installed file is valid but no currently available runtime can load it.

Only verified, locally available, supported versions can be assigned to new work. Missing, corrupt, or unsupported models must never be silently selected.

## Job-use leases and safe removal

The job coordinator acquires a lease for the exact model ID/version before inference begins and releases it in a finally/recovery path when the job ends. A process restart must reconcile persisted job records with native worker state before clearing stale leases.

`planModelRemoval()` blocks deletion while leases exist or the record is marked in use. It targets one exact version and requires explicit user confirmation. The native adapter must re-check active leases under a store-level lock immediately before deletion to close the race between planning and removing. If a model is busy, the UI may mark it removal-pending and retry after all jobs release it.

Never delete a model that a running transcription job has memory-mapped or opened. If jobs are interrupted or the app crashes, reconcile them before removing model files.

## Version upgrades and rollback

An upgrade installs and verifies a new version beside the existing one. The previous working version remains intact until:
1. The new file passes size and SHA-256 verification.
2. The runtime reports that it can load the new model.
3. A bounded smoke test succeeds.
4. The new version is atomically marked active for future jobs.

Jobs already using the previous version finish with that version. Keep the previous version for rollback until the new version has been validated in real workloads. Removing the previous version is a separate, confirmed action and is subject to active-use leases.

## Storage and cleanup

The native store reports exact bytes used, capacity/free bytes, installed model inventory, and staging/temporary usage separately. Cleanup may remove abandoned partial downloads only after verifying that no active install request owns them. Do not delete unknown files or user media. Model removal must target the exact managed storage reference and verify the resulting inventory.

## Adapter contract

The native adapter must provide:
- `listInventory()`: read-only inventory with exact file metadata and store usage.
- `removeExactVersion({ plan })`: re-check locks/leases and delete only the exact managed model version.
- `refreshInventory()`: return the authoritative inventory after mutations.
- A model-use lease facility shared with the job worker, including crash/restart reconciliation.
- Atomic active-version switching and preservation of the previous version during upgrades.

Android implementation should use app-private storage and platform-appropriate locks. Desktop implementation should use an application-managed model directory with restrictive permissions and safe atomic rename semantics. Browser-only storage is not considered sufficient for the promised native model lifecycle.

## Current implementation boundary

`assets/js/model-store-manager.js` provides inventory validation, usage summaries, model-use lease validation, exact-version removal planning, explicit-confirmation removal coordination, and upgrade/rollback planning.

No native model-store adapter is connected. No model is installed, upgraded, or removed by this step. The Whisper Base catalogue candidate remains unavailable until its manifest and runtime are fully validated.
