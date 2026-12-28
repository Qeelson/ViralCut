# Bulk clip export

ViralCut supports exporting an explicit selection of completed clips into one existing local destination directory. The caller supplies selected clip IDs and a host resolver that maps each opaque artifact reference to a private local source path.

## Behaviour

- Empty selections and duplicate IDs are rejected before any file is written.
- Only IDs in the supplied selection are attempted. There is no implicit select-all behaviour.
- Results retain selection order and report success or failure per clip.
- A failed artifact lookup or file export does not prevent later selected clips from being attempted.
- Each successful item uses individual export safety checks: non-empty local source, staging copy and sync, create-if-absent publication, final size verification, and manifest status update only after success.
- Existing destination files are not overwritten. Failed items remain Ready; successful items become Delivered.
- Success and failure counts let the UI communicate partial completion.

## API boundary

`export_selected_clips` accepts a mutable manifest, ordered selected clip IDs, an existing destination directory, and a resolver closure. The resolver must remain local and must not upload or transmit artifacts. The returned `BulkExportReport` contains one result per requested ID. A selected ID missing from the manifest is reported as an individual `ClipNotFound` failure.

This is a renderer-core foundation. UI selection controls, native file pickers, platform artifact resolution, archive packaging, and end-to-end device validation are separate integration work.
