# Background processing controls and settings

Phase 9, Step 89.

## Added

`desktop/renderer/src/background_settings.rs` defines validated desktop background-processing preferences and translates them into scheduler decisions. It is exported by the desktop renderer crate.

Settings include:
- continue rendering while the app window is minimized;
- automatically dispatch queued jobs;
- pause at a safe boundary when running on battery;
- respect or ignore battery-saver throttling;
- maximum simultaneous render jobs;
- minimum available-memory reserve per job;
- thermal-protection pause behavior.

Defaults favor predictable resource use: one render at a time, automatic queue dispatch off, battery-saver respect on, and thermal protection on. Numeric settings are range-validated before use.

## Host integration contract

The desktop UI should expose these settings in Background Processing preferences. The host must persist them using the platform's private preference store, load and validate them at startup, and pass current OS resource observations into `scheduling_decision`.

The host must also apply `continue_when_minimized` to window lifecycle behavior and `auto_start_queued_jobs` to queue dispatch. These preferences do not create an OS daemon or guarantee rendering after the application exits, the computer sleeps, or the OS terminates the process.

Android remains controlled by its foreground-service notification and Android-specific battery/thermal policy; desktop preferences must not be applied to Android service behavior.

## Safety

Critical thermal conditions and system sleep remain protected even if a user relaxes other throttling preferences. Pause decisions are cooperative and must be applied only after the renderer reaches a safe boundary and commits its checkpoint.

This step adds the settings model and policy integration point, not a completed visual settings screen, OS preference persistence, worker-pool wiring, or Android UI. Rust builds, tests and desktop platform validation have not been run.
