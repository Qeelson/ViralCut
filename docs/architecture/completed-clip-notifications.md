# Completed-clip notifications

Phase 10, Step 96.

## Shared notification contract

`build_clips_ready_notification` creates a platform-neutral notification payload for a completed render whose manifest contains clips awaiting delivery. It includes a stable notification ID, concise title and count-based body, and an app-internal destination for opening that job's clip review screen.

- Singular and plural wording is handled.
- The ready count is derived from manifest state, not supplied by the UI.
- A stable ID lets native adapters update or deduplicate the same job notification.
- If every clip has already been delivered, no new ready notification is built.
- The function does not display a notification, request permission, or access a network.

## Native host responsibilities

The render coordinator must call this only after confirming the job completed successfully and its clip manifest is persisted. Android and desktop adapters are responsible for notification permission checks, native notification display, click routing, and deduplication across restarts. On Android, notification permission and foreground-service notification requirements remain governed by OS version and user settings. If notifications are disabled, the completed clips must still appear in the app's job history.

This step adds the shared payload and tests; native notification presentation and end-to-end platform verification remain separate integration work.