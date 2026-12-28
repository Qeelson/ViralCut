# Processing history

Phase 11, Step 109.

## Browser and GitHub Pages editor

The new `history.html` page reads the local `viralcut-jobs` IndexedDB store through `listJobHistory()`. It displays saved processing requests newest-first with source name, job ID, created/updated timestamps, status, requested clip count, source duration, aspect ratio, clip-record count, attempt number, latest progress message, and expandable event history. Users can filter by queued, running, paused, completed, failed, or cancelled status. The dashboard now links to Processing history from desktop and mobile navigation.

The query is read-only and caps a page request at 500 records. The UI uses DOM text nodes rather than injecting stored job strings as HTML. The page reports empty history and unavailable browser storage explicitly.

## Native desktop

The existing `DesktopRenderJobStore::list()` reads durable local job records and sorts them oldest-first by creation timestamp and job ID. A native history screen should consume this API and reverse the order for newest-first presentation. The existing `ExportHistory` in `clip_delivery.rs` separately records successfully exported clips; processing-job history and clip-export history remain distinct records.

## Scope and limitations

Browser history is stored per browser profile/device. It is not synchronized, uploaded, or shared with the native Android/desktop stores. Clearing site data can erase it. The current GitHub Pages build has no connected worker, so its saved jobs may remain queued or cancelled; it cannot display real native processing progress. Android and native desktop history views and cross-store migration are not implemented by this page.
