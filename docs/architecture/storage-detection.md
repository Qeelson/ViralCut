# ViralCut storage detection

Phase 3, Step 22

## Purpose

Expose the browser storage estimate relevant to ViralCut's local website data and whether persistent storage has been granted. This is an advisory diagnostic only; it does not reserve storage, request permission, or delete data.

## Implementation

- Shared detector: `assets/js/storage-detection.js`.
- Uses `navigator.storage.estimate()` when available to read estimated origin usage and quota.
- Calculates remaining estimated quota only when both usage and quota are available.
- Uses `navigator.storage.persisted()` when available to report whether persistent storage is already granted.
- Does not call `navigator.storage.persist()`; requesting persistent storage belongs in a later user-consented storage-management flow.
- Missing, invalid, or rejected values remain unknown rather than being guessed.

## Accuracy, privacy, and safety constraints

- The estimate describes the website's storage origin, not total device storage or device-wide free disk space.
- Browser quotas and estimates vary by browser, operating system, settings, and available storage.
- Remaining quota is not reserved capacity and does not guarantee future writes will succeed.
- Persistent storage is not a backup and does not prevent users or operating systems from clearing site data.
- No file names, video contents, device identifiers, or storage data are uploaded. The detector runs locally.
- Native desktop and Android adapters must use platform-specific storage APIs for device-wide available space and report the source clearly.
- Processing must still handle quota errors and out-of-space failures at write time.

## Acceptance checks

1. Missing StorageManager support returns an explicit unsupported result without throwing.
2. Rejected estimate or persistence calls do not break the dashboard.
3. Invalid or missing usage/quota values remain null.
4. Remaining quota is calculated only when both usage and quota are valid.
5. Persistent status is reported as true, false, or unknown.
6. The dashboard labels the figures as website/site storage estimates, not device free space.
7. The detector never requests persistence permission automatically and never deletes user data.

## Not included

Device-wide free disk space, storage cleanup, model-download reservations, native storage APIs, and processing admission decisions remain future work.
