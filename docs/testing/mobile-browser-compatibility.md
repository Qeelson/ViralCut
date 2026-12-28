# Mobile browser compatibility testing

Phase 13, Step 130

## Purpose and support boundary

Define repeatable mobile-browser coverage for the ViralCut static web app. This is a test plan, not evidence that any mobile browser or device has passed.

The initial mobile-browser target is Android. Test Chrome for Android and additional Android browsers separately when they are included in the supported audience. iOS browsers are not an initial product target; do not infer iOS support from Android results.

A mobile browser is a foreground, best-effort environment. It is not the planned native Android application and must not be advertised as reliable screen-off processing. Browser tab suspension, process reclamation, thermal pressure, storage eviction, and Android background restrictions can interrupt work.

## Device and browser coverage

Test real devices across:
- Entry-level Android phones with limited RAM and storage.
- Mid-range Android phones.
- Flagship Android phones, including a Pixel-class reference device.
- Small and large phone displays, varied pixel densities, and portrait/landscape orientations.

Record exact manufacturer/model, Android version/build, security patch, RAM/storage, chipset/GPU, browser name/version, display size/density, battery state, and available free storage.

Browser coverage:
- Chrome for Android stable.
- Samsung Internet stable on Samsung devices when supported.
- Firefox for Android stable as a separate engine/configuration.
- Other Chromium-based Android browsers only when explicitly added to the supported matrix.

Do not treat desktop responsive emulation as a substitute for real-device tests.

## Functional test areas

### Layout, touch, and navigation
- Initial load over HTTPS, refresh, navigation, browser back/forward, and recovery from interrupted page state.
- Portrait/landscape rotation, viewport resizing, browser chrome expansion/collapse, safe-area insets, and virtual keyboard appearance.
- Touch target size, scrolling, gestures, accidental double taps, and controls near screen edges.
- Text scaling, zoom, high-contrast settings, reduced motion, keyboard/switch access where available, and TalkBack accessibility.
- Keep processing progress and critical controls usable on narrow screens without relying on hover.

### Media import and browser permissions
- Select local video through the Android document picker and test cancellation, denied access, revoked access, and re-selection.
- Test large files, long filenames, Unicode names, duplicate names, and files from internal storage, SD cards, and supported document providers.
- Verify supported container/codec combinations using shared fixtures. Report unsupported media clearly.
- Test videos with no audio, variable frame rate, portrait orientation, and rotation metadata.
- Do not assume a browser receives a permanent filesystem path or can reopen a selected file after reload.
- Test camera/microphone permission prompts only for features that actually request them. Do not request unrelated permissions.

### Media APIs and compute constraints
- Feature-detect MediaRecorder, AudioContext/Web Audio, Web Workers, WebAssembly, WebCodecs, OffscreenCanvas, WebGPU, and OPFS independently.
- Test actual codec decode/encode behavior rather than treating API presence as codec support.
- Verify worker cancellation, memory-pressure behavior, and cleanup.
- Treat WebGPU, WebCodecs, SIMD, threads, and SharedArrayBuffer as optional capabilities with explicit fallback. Cross-origin isolation requirements may not be met by the static hosting configuration.
- Test hardware acceleration when the browser exposes it, then test software fallback. Record failures and avoid claiming GPU acceleration without evidence.
- Bound memory, frame queues, and processing concurrency for low-memory devices. Surface a recoverable resource-limit message rather than crashing or silently truncating output.

### Storage, downloads, and privacy
- Test IndexedDB and OPFS availability, quota estimates, quota exhaustion, transaction failures, and browser/site-data eviction.
- Test private browsing without assuming persistent storage.
- Verify persistent-storage requests only where supported and explain that approval is not guaranteed.
- Test export downloads for filename, MIME type, integrity, large file behavior, and user cancellation.
- Test storage provider files, SD cards, and available destination flows without assuming arbitrary folder write access.
- Do not delete source media or completed exports automatically. Explain that browser-managed temporary data can be evicted or cleared.

### Lifecycle, battery, and thermal behavior
- Test screen on/off, app switching, browser backgrounding, tab switching, tab discard, browser process kill, reload, device lock, and device reboot separately.
- Confirm jobs stop safely when execution is suspended or the process is reclaimed. Resume only from validated persisted state; never mark partial media complete.
- Test low battery, battery saver, thermal throttling, low memory, incoming calls/notifications, and Android vendor battery-management behavior.
- Clearly communicate that browser processing may pause or terminate when backgrounded or screen-locked. Do not promise screen-off completion.
- Confirm cancellation and page exit release workers, media streams, object URLs, and temporary storage where the browser permits.

## Required evidence

For every real-device test, record device model/tier, Android build, browser/version, screen size/density, RAM/GPU, battery and thermal state, free storage before/after, app commit/build, fixture ID, test-case ID, detected API capabilities, actual codec path, output verification, result, logs, and known limitations.

Mark tests passed, failed, or blocked. Emulator-only results must be labelled as emulator results and cannot satisfy physical-device evidence requirements.

## Exit criteria

The mobile-browser target is supported only for tested Android browser/device combinations that pass import, supported decode, safe processing, cancellation, storage handling, output download verification, accessibility, and lifecycle checks.

Regardless of test results, browser processing remains foreground/best-effort. Reliable screen-off long-video processing belongs to the native Android application and its foreground media-processing service, not the mobile website.
