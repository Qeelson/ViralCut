# Individual clip export and download

Phase 10, Step 92.

## Added

The platform-neutral desktop renderer delivery module now includes `export_clip_to_directory`. A host resolves the clip's opaque artifact reference to a private local source file, then supplies that file and an existing user-selected destination directory.

The export operation:
1. Confirms the clip exists in the manifest and is still Ready.
2. Canonicalizes and checks the source file and destination directory.
3. Rejects missing/empty source files.
4. Copies to a unique app-named staging file in the destination directory.
5. Flushes and syncs the copied bytes.
6. Uses an atomic create-if-absent hard link to publish the final filename, preventing accidental overwrite of an existing user file.
7. Verifies the final file size and only then changes the manifest item to Delivered.

The operation exports one clip at a time. A host can call it for selected clips or iterate through ready clips. The directory must already exist; choosing a folder and resolving app-managed artifact references remain host responsibilities.

## Safety and limits

- No upload, cloud transfer, account, public URL or paid service is involved.
- The core API accepts a resolved local source path, not a user-controlled path embedded in the manifest.
- Existing destination files are never intentionally overwritten.
- The destination should be a user-approved folder. Android should use MediaStore / Storage Access Framework rather than assuming arbitrary filesystem paths.
- A matching byte count verifies copy integrity at the file level, not that the MP4 container decodes correctly. The renderer host must separately validate media readability before exposing the artifact as Ready.
- The current implementation uses same-directory hard-link publication. Filesystems that do not support hard links will return an error; a platform-specific safe no-replace publication adapter may be needed there.

## Tests

Added tests for successful single-clip export, preservation of an existing destination file, and rejection of empty sources. Tests have not been executed here; no Rust build, Android integration, UI download control or end-to-end media playback test is claimed.
