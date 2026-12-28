# Desktop browser compatibility testing

Phase 13, Step 129

## Purpose and status

Define repeatable tests for the ViralCut browser application on Windows, macOS, and Linux desktop systems. This is a compatibility plan, not evidence that any browser has passed.

The browser app is hosted as a static GitHub Pages site. Browser processing is constrained by each browser's media APIs, memory limits, storage quotas, tab lifecycle, and download behavior. Browser support must not be described as equivalent to the planned native desktop worker.

## Browser and operating-system coverage

Test current stable releases and record exact version/build for:
- Google Chrome and Microsoft Edge (Chromium).
- Mozilla Firefox, including ESR where it is part of the supported audience.
- Safari on supported macOS versions (WebKit).
- Windows 10/11, supported macOS releases, and at least Ubuntu LTS Linux for desktop browser coverage.

Do not infer Safari support from Chrome on macOS, or Firefox support from Chromium. Keep a browser/OS pair blocked until that exact combination is tested. Hosted CI on one OS is not a substitute for the full browser matrix.

## Functional test areas

### Core web platform and user interface
- Secure-context behavior on the production HTTPS origin and local development.
- Initial load, refresh, deep-link/navigation behavior, responsive desktop layouts, zoom, high-DPI and multi-monitor scaling.
- Keyboard-only navigation, visible focus, screen-reader labels, high contrast, reduced motion, and browser accessibility tree.
- File selection, drag-and-drop where implemented, cancellation, large-file selection, Unicode filenames, and permission/error handling.
- Browser back/forward, reload, offline transition, and recovery from a stale or interrupted page session.

### Media and compute APIs
- Feature-detect and record MediaDevices, MediaRecorder, AudioContext, Web Audio, Web Workers, WebAssembly, WebCodecs, WebGPU, and OffscreenCanvas independently.
- Verify a supported fallback when an optional API is absent or fails. Never infer codec support from API presence alone.
- Exercise supported input codecs and containers using the shared fixtures. Record actual demux/decode support and clear unsupported-format errors.
- Test audio extraction and timestamp synchronization without assuming that a browser can access arbitrary local file paths.
- Test worker startup, cancellation, memory pressure, worker failure, and cleanup.
- WebAssembly SIMD, threads, and SharedArrayBuffer are optional capabilities. Threads may require cross-origin isolation headers that static hosting may not provide. Detect and report unavailable capabilities rather than silently relying on them.
- WebGPU must be treated as optional and self-tested. GPU device loss or adapter absence must fall back safely or report a clear limitation.

### Storage, privacy, and downloads
- Test IndexedDB and Origin Private File System (OPFS) availability, quota estimation, quota exhaustion, transaction failure, and recovery.
- Test browser storage eviction and private/incognito mode without assuming durable persistence.
- Request persistent storage only where supported; explain that a browser may deny it.
- Keep source media and completed exports protected from automatic cleanup. Temporary browser data may be lost when site data is cleared or evicted.
- Verify individual clip downloads, filenames, MIME types, large-download behavior, and user-visible failure when the browser blocks or interrupts a download.
- Do not promise arbitrary output-folder access or silent background saving. File System Access API support varies by browser and permission state.

### Lifecycle and long-running processing
- Test tab hidden/visible, window minimized/restored, display sleep/wake, browser restart, navigation away, reload, and tab discard separately.
- Verify that interrupted in-page jobs stop safely and that any persisted job state can recover without treating partial media as complete.
- Explain that browser background throttling, tab suspension/discard, device sleep, and memory reclamation can interrupt processing.
- Never claim reliable screen-off processing, guaranteed background completion, or native desktop service behavior for the browser app.
- Test cancellation and page close while workers and media resources are active; confirm streams, object URLs, workers, and temporary resources are released.

## Required evidence

For each tested browser/OS pair, record browser name/version/build, OS version/build, CPU/RAM/GPU/driver, display server where relevant, app commit/build, fixture ID, test-case ID, API capability report, codec path, storage quota before/after, output verification, result, logs, and known limitations.

Record each test as passed, failed, or blocked. A capability that is not exposed by a browser is not a test failure if the app reports the limitation and offers a safe fallback.

## Exit criteria

The desktop-browser target is supported only for browser/OS pairs with verified import, supported media decode, processing, cancellation, storage behavior, download integrity, accessibility, and lifecycle handling. Browser processing remains foreground/best-effort and must never be advertised as reliable screen-off processing.
