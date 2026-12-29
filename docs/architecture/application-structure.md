# ViralCut application structure

This document defines the planned repository layout for the cross-platform ViralCut application. It is an incremental migration plan, not a replacement of the existing repository.

## Repository rules

- Keep the existing GitHub repository, `main` branch, commit history, and GitHub Pages deployment.
- Keep the current root `index.html` Device Lab available until its diagnostics have been migrated or deliberately retired.
- Do not put video files, model weights, generated clips, credentials, or user data in the Git repository.
- All video and AI processing must happen locally on the user's device.
- Shared logic belongs in shared modules. Platform-specific code must sit behind defined adapter interfaces.

## Target layout

```text
ViralCut/
├── index.html                     # Existing GitHub Pages entry; preserve during migration
├── .github/
│   └── workflows/
│       └── pages.yml              # Existing GitHub Pages deployment
├── apps/
│   └── desktop/                   # Tauri application entry and desktop packaging
│       ├── src/
│       │   ├── app/               # Screens, navigation, and UI composition
│       │   ├── components/        # Reusable interface components
│       │   ├── features/          # Import, jobs, clips, editor, settings
│       │   ├── state/             # UI state and application stores
│       │   └── styles/
│       ├── src-tauri/
│       │   ├── src/               # Rust commands and Tauri integration
│       │   ├── capabilities/      # Explicit application permissions
│       │   └── tauri.conf.json
│       └── package.json
├── crates/
│   ├── viralcut-core/             # Shared domain logic and orchestration
│   ├── viralcut-jobs/             # Persistent job model, queue, checkpoints
│   ├── viralcut-media/            # Media abstractions and processing pipeline
│   ├── viralcut-ai/               # Local model interfaces and AI orchestration
│   └── viralcut-storage/          # Local database and file-management abstractions
├── platforms/
│   ├── android/                   # Kotlin integration, service, notifications, Media APIs
│   ├── windows/                   # Windows-specific media and background integration
│   ├── macos/                     # Apple media and background integration
│   └── linux/                     # Linux media and background integration
├── web/
│   └── site/                      # Optional future website source; Pages output is configured separately
├── models/
│   └── README.md                  # Model acquisition/licence notes only; never commit model weights
├── tests/
│   ├── fixtures/                  # Small synthetic or redistributable test assets
│   ├── integration/
│   └── compatibility/
├── docs/
│   └── architecture/
│       └── application-structure.md
├── Cargo.toml                     # Rust workspace manifest (introduced when Rust scaffold is added)
├── package.json                   # JS workspace manifest (introduced with frontend scaffold)
└── README.md
```

## Module boundaries

### Shared frontend

The frontend owns presentation and user interaction: importing a file, configuring a job, observing progress, reviewing clips, editing captions, and initiating exports. It must not implement platform-specific background execution or directly own media-engine details.

### Shared Rust core

The Rust workspace owns platform-independent domain rules, job orchestration, candidate ranking interfaces, progress events, checkpoint semantics, and shared data validation. It calls platform adapters through narrow interfaces rather than assuming a particular operating system.

### Platform adapters

Each platform adapter provides local file access, media decoding/encoding, hardware capability information, model execution integration where needed, and background execution. An adapter must report its capabilities so the shared core can choose a supported path or a safe fallback.

### Local storage

Application data, model cache, job records, temporary files, and exports live in OS-appropriate application directories. The database stores metadata and job state, not large video or model blobs.

## Dependency direction

```text
Frontend -> Tauri application bridge -> Shared Rust core
                                      -> Shared job/storage/media/AI interfaces
                                      -> Platform adapter implementations
```

Platform implementations may depend on shared interfaces. Shared crates must not depend on a specific platform implementation.

## Migration sequence

1. Add and validate the Rust and frontend workspace scaffolding without deleting the Device Lab.
2. Define and test the shared processing-job schema.
3. Add platform adapters incrementally. The Android host and foreground-service boundary are scaffolded under platforms/android; the native media engine and bridge integration remain outstanding.
4. Move Device Lab diagnostics into a reusable diagnostics feature only after parity is verified.
5. Change the GitHub Pages site only when its replacement is ready and the existing deployment remains testable.

## Important implementation constraints

- Tauri 2 is the proposed application shell; its mobile support and plugin coverage must be verified feature by feature.
- TypeScript and Vite are the proposed frontend build foundation. The UI framework remains open until the initial scaffold and bundle-size evaluation.
- Rust is the shared core language. Kotlin is used where Android-native service and media integration is required.
- FFmpeg, whisper.cpp, ONNX Runtime, and any model weights require separate build, distribution, and licence review before release.
- GitHub Pages serves static website assets only. It is not a processing host and cannot provide native background execution.
- No paid AI API, paid cloud processing, or mandatory account is part of the design.
