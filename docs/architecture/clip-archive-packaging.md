# ZIP packaging for selected clips

ViralCut can package an explicit list of local MP4 files into one ZIP archive. The renderer core uses ZIP's uncompressed store method, avoiding extra CPU and compression memory overhead on mobile devices.

## Safety and limits

- Empty selections, unsafe filenames, duplicate archive entry names, missing or non-file sources, and empty files are rejected.
- Only the caller's explicit file list is included. Archive entries are flat MP4 filenames; directory traversal names are rejected.
- The archive is streamed to a unique staging file in the destination folder, flushed and synced, then published with a create-if-absent hard link. Existing destination files are not overwritten.
- CRC-32 is calculated while streaming. Video contents are not loaded wholesale into memory.
- Classic ZIP limits are enforced: each file and archive offsets must fit 32-bit ZIP fields, and the entry count must fit 16 bits. ZIP64 is not emitted; oversized inputs fail explicitly.
- Packaging does not change clip manifest delivery status and does not upload or transmit files.

## API

`create_clip_archive` accepts `ClipArchiveInput` entries containing a safe MP4 filename and local source path, plus a destination ZIP path. It returns the created path or a typed error. Native save dialogs, resolving selected clip IDs to exported paths, UI progress and cancellation, and platform validation remain integration work.
