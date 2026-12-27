# ViralCut platform detection

Phase 3, Step 18

## Purpose

Identify the host operating system, broad device class, and whether ViralCut is running as a browser page or inside a recognized Tauri native runtime. This is environment identification only, not a performance benchmark.

## Implementation

- Shared browser-safe detector: `assets/js/platform-detection.js`.
- Dashboard reads the detector and displays the detected platform/device/runtime label.
- Supported OS classifications: Android, Windows, macOS, Linux, and iOS/iPadOS as an informational classification only. iOS is not part of the initial release target.
- Device classes: phone, tablet, desktop computer.
- Runtime: browser by default; `tauri-native` only when the expected Tauri runtime marker is present.
- Detection output includes a schema version, confidence marker, raw platform hint, and explicit limitations.

## Detection rules and limitations

- Prefer `navigator.userAgentData.platform` when present, with `navigator.platform` and user-agent string as fallbacks.
- Android phone/tablet classification uses user-agent hints; Android user agents are not perfectly consistent.
- iPadOS may identify itself as macOS, so touch-point hints are used as a best-effort fallback.
- User-agent values can be reduced, spoofed, or unavailable. Unknown is a valid result and must not block app use.
- Browser detection does not prove that native APIs, background workers, or hardware acceleration are available.
- A web page opened on Android is still reported as a browser, not as a native Android app.

## Acceptance checks

1. Android mobile user agent resolves to Android / phone / browser.
2. Android user agent without the mobile token resolves to Android / tablet / browser.
3. Windows platform hint resolves to Windows / desktop / browser.
4. macOS platform hint resolves to macOS / desktop / browser.
5. Linux platform hint resolves to Linux / desktop / browser.
6. An unrecognized platform returns unknown without throwing.
7. Tauri marker changes runtime classification to tauri-native.
8. iOS/iPadOS is identified for informational purposes but is not presented as a supported initial release target.

## Not included in this step

RAM, CPU, GPU/NPU, codec, storage, thermal, and background-processing capability detection are separate roadmap steps. Do not select a processing profile based only on this OS/device label.
