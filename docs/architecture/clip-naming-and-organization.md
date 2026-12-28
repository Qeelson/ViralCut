# Clip naming and organization

Phase 10, Step 98.

## Naming rules

The shared delivery core now provides deterministic filename suggestions based on a one-based clip sequence and its title. Names use the form:

`viralcut-001-opening-highlight.mp4`

- The numeric prefix keeps clips in predictable chronological/suggestion order in ordinary file browsers.
- The title is converted to a lowercase ASCII slug.
- Unsafe punctuation, path separators, and non-ASCII characters cannot become path components.
- Empty slugs fall back to `clip`.
- Slugs are capped so generated names remain within the manifest's filename limit.
- A sequence number is required and must be greater than zero.

The manifest continues to validate uniqueness across the final filenames. If a user renames a clip or a collision occurs, the caller must resolve it before export; exports never overwrite an existing file.

## Per-job organization

`suggest_job_folder_name` creates a predictable folder name from a validated job ID, for example `ViralCut-job-2026-12`. Hosts can place the clips from one render in that folder, keeping separate jobs organized without exposing arbitrary user text as a path.

These helpers suggest names only. They do not create folders, rename existing files, or change the user's selected output location.

## Verification status

Unit tests cover readable and sortable names, punctuation and Unicode handling, empty slugs, length limits, invalid sequence values, and safe job-folder names. Tests have been added but not executed here. Native file-manager behaviour and end-to-end export UI integration remain to be verified.
