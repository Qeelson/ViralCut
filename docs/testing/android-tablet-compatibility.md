# Android tablet compatibility test plan

Phase 13, Step 125

## Scope and status

This step defines repeatable tablet-specific checks. It is a test plan, not evidence that a tablet has been tested. The repository still has no installable Android host application or APK, so physical validation remains pending.

## Device coverage

Use at least two Android tablet configurations before release:
- A compact tablet, tested in portrait and landscape.
- A large-screen tablet, tested in portrait, landscape and resizable multi-window mode.

Record exact model, Android version/build, display size, density, memory, app build and window dimensions. A phone-sized emulator is not a substitute for a tablet test.

## Layout and interaction checks

1. Verify navigation, import controls, job queue, clip preview and export actions at compact and large tablet widths.
2. Confirm content uses available space without stretched text, clipped controls, horizontal overflow or overlapping panels.
3. Rotate while idle, selecting media, previewing and running a job. Preserve source selection, job identity, progress and editor state.
4. Resize in split-screen and freeform windows. Reflow panels and preview without losing the active job or placing controls off-screen.
5. Verify touch targets, drag handles, sliders and timeline controls with finger input. Do not require hover.
6. Attach a hardware keyboard and test focus order, visible focus, Enter/Space activation and Escape dismissal where applicable.
7. Open the system media picker, rotate or resize, select a file and return. Confirm selection and permissions remain valid.
8. Check display cutouts, system bars, gesture navigation and safe-area insets.
9. Verify preview aspect ratio and vertical reframing controls in both orientations. Rotation must not unexpectedly change source media or export dimensions.
10. Switch windows during a local job. Confirm progress, pause/cancel controls and safe recovery if Android reclaims resources.

## Media and export checks

Use the shared short H.264/AAC, long H.264/AAC, HEVC, variable-frame-rate, portrait and no-audio fixtures. Validate import, decode, preview, render, synchronization and export integrity. Repeat long-job testing after rotation and split-screen. Inspect the resulting file, not just the preview.

## Acceptance criteria

- No critical action is hidden or unreachable at tested window sizes and orientations.
- No horizontal overflow or clipped essential controls at supported tablet dimensions.
- Rotation and resizing preserve the active job without duplicate jobs or exports.
- Keyboard focus is visible and usable; touch remains fully supported.
- Picker return, permissions and export remain functional after rotation.
- Every output reopens and plays completely with correct duration, dimensions and audio/video synchronization.
- Unsupported multi-window or keyboard behavior is documented before release.

## Evidence record

Record model, Android build, screen dimensions/density, window dimensions, orientation, app commit/build, fixture IDs, steps, result, screenshots/logs and limitations. Emulator and CI results do not replace physical tablet evidence.

## Current blocker

No installable Android host app/APK or tablet build pipeline exists yet. Do not mark this step physically passed until real tablet runs are recorded.
