# Output folder selection

Phase 10, Step 95.

## Behaviour

`validate_output_directory` is the shared renderer-core boundary for a folder selected by the user. The platform UI must first present its native folder picker and obtain permission; the selected path is then passed to this function.

- Resolves the selected path to a canonical local path.
- Requires the path to exist and be a directory. It does not create missing folders or silently choose a fallback.
- Performs a small create, write, sync, and remove probe to confirm the directory is writable.
- Returns a normalized path for subsequent individual and bulk clip exports.
- Returns explicit errors for non-directories, permission denial, and probe failures.

## Platform integration boundary

Android should use the system document-tree/folder selection flow and retain the platform permission or URI grant. Desktop should use the native folder picker. The platform adapter must map its approved folder handle to the local path or storage abstraction expected by the renderer. A raw path alone is not a replacement for Android persisted URI permissions.

The renderer-core validator is implemented here; native picker UI, permission persistence, and device-specific integration remain separate work. The function never uploads or transmits selected files.