# Cross-platform background-processing contract

Phase 9, Step 79.

## Purpose

`assets/js/background-processing-contract.js` defines the shared job request, host-capability checks, lifecycle states, and guarded state transitions for background processing. It is the common contract for Android and desktop workers; it deliberately does not start a worker.

## Workload and lifecycle

Supported workload labels are video rendering, transcription, media analysis, and media derivatives. Requests declare a stable job ID and source fingerprint, local-only processing, whether screen-off execution is required, user initiation, and checkpoint cadence.

The lifecycle is:

`queued → starting → running → pause_requested → paused → starting`

Jobs may also complete, fail, be cancelled, or enter `recovery_required` after interruption. Resume is blocked until the host revalidates the source and artifacts and rechecks current resources. Completion requires verified committed outputs. A requested pause is not acknowledged until a safe checkpoint is saved.

## Platform capability policy

A host must explicitly report local processing, a worker, durable local checkpoint storage, and any required notification/minimized-app behavior. Screen-off work is rejected when the platform cannot confirm it. Browser execution is never treated as a reliable screen-off worker.

Android hosts must use an appropriate user-visible foreground processing mechanism and follow OS limits. Desktop hosts must provide a local worker and durable state. This contract does not promise survival after force-stop, shutdown, power loss, or OS termination.

## Privacy and network

The contract requires local processing and rejects cloud/network-dependent execution. It stores only opaque checkpoint references in lifecycle state. Media bytes, credentials, and arbitrary file paths do not belong in this shared state object.

## Scope

This step establishes shared policy and state validation only. It does not implement Android foreground-service integration for rendering, a desktop worker, persistent storage, OS scheduling, wake locks, notifications, or automatic restart. Those are subsequent Phase 9 steps and require platform-specific implementation and testing.
