# Preserve completed exports after partial failure

Phase 10, Step 97.

## Required behaviour

Bulk delivery is intentionally **per clip**, not all-or-nothing. Each selected clip is exported and published independently. Once a clip has been safely copied, synced, published without overwriting an existing file, and verified, its manifest state becomes `Delivered`.

If a later selected clip fails during artifact resolution or file export:

- Previously completed output files remain in the chosen destination.
- Previously delivered manifest entries remain `Delivered`.
- The failed clip remains `Ready` and can be retried.
- Remaining selected clips may still be attempted.
- The bulk report retains one success or failure result per selected clip.

The app must report partial completion clearly. It must not delete successful exports merely because another clip failed.

## Implementation and regression coverage

`export_selected_clips` already isolates each item and continues after per-item errors. A regression test now verifies the critical ordering: the first clip exports successfully, the next artifact lookup fails, and the first file plus its Delivered state remain intact while the failed clip stays Ready.

This is local-only behaviour. No upload or remote recovery is involved.

## Verification status

A regression test was added to the Rust test suite. It has not been executed in this environment; compilation, filesystem behaviour on Android/desktop, and end-to-end UI reporting remain to be verified.
