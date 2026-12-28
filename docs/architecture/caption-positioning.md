# Caption positioning

Phase 11, Step 105.

ViralCut now has a shared, platform-neutral caption placement contract in
`desktop/renderer/src/caption_position.rs`. Coordinates and dimensions are
normalized to the output frame, so the same placement can be consumed by
Android, Windows, macOS, Linux, and the web editor.

## Placement behavior

- Top, center, and bottom presets use the configured safe frame.
- Custom placement accepts normalized X/Y coordinates.
- Left, center, and right text alignment are represented separately from position.
- Invalid dimensions, invalid safe margins, and placements outside the safe frame are rejected.
- Optional protected-subject rectangles can be checked to prevent captions covering a detected face or subject.
- A rejected move does not silently relocate the caption.

The existing composition guide contract supplies conservative vertical, square,
and landscape safe margins. Platform UI overlays differ by app and device, so
safe margins are guidance rather than a guarantee.

## Editor integration

The browser editor exposes top, middle, and bottom placement and adds horizontal
and vertical fine-position controls. It previews the overlay inside the selected
aspect ratio and saves normalized offsets with the existing local edit settings.

## Boundaries

This step implements placement data, safe-frame validation, subject-overlap
validation, and editor preview controls. It does not burn captions into MP4
pixels, perform face detection, or guarantee that third-party social platform
overlays never obscure content. The renderer must later translate the shared
normalized placement into its platform-specific composition pipeline.
