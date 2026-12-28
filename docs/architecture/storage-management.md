# ViralCut storage management

Phase 12, Step 120

`assets/js/storage-management-policy.js` calculates a conservative local working-set budget from available storage, estimated output, temporary workspace, and model footprint. It includes a safety reserve and distinguishes ready, insufficient, and unknown storage states.

## Write and cleanup rules

- Prefer incremental/chunked writes; cap concurrent temporary artifacts at two.
- Keep temporary output separate from completed exports and publish only after verification.
- Never automatically delete source media, completed exports, job history, checkpoints, or models currently in use.
- Only verified unused generated temporary files and rebuildable caches may be offered as cleanup candidates.
- Cleanup always requires explicit user action; this policy does not delete files or reserve disk space.
- Recheck free space at work-unit boundaries and pause safely if remaining output plus workspace and reserve no longer fit.

Browser storage estimates remain origin-scoped estimates, not device-wide free disk. Native Android and desktop hosts must supply platform-appropriate free-space measurements. Unknown capacity requires preflight rather than optimistic admission.
