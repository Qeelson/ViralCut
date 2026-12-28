# Composition and caption safe zones

Phase 7, Step 64.

## Purpose

Define conservative title, caption, lower-third, and call-to-action guides for each output aspect ratio. These guides are expressed in normalized output-frame coordinates so the editor and renderer can share one layout contract.

## Supported layouts

- Vertical 9:16
- Square 1:1
- Landscape 16:9

Each layout includes a conservative safe frame and optional named overlay zones. Safe areas avoid the outer edges where platform controls, captions, and device UI may cover content. Platform overlays change, so these are starting guides, not exact platform guarantees.

## API

- `createCompositionGuideRequest(...)` validates output dimensions, aspect ratio, safe margins, and requested overlay zones.
- `calculateCompositionGuides(request)` returns the safe frame and named normalized placement guides.
- `mapSubjectBoxToOutput(subjectBox, cropRect, sourceDimensions)` maps a normalized source subject box through a source-pixel crop rectangle into output-normalized coordinates.
- `validateOverlayPlacement(placement, guides, options)` checks safe-frame bounds and optional subject-region overlap.

## Coordinate conventions

Overlay placements and subject boxes use normalized coordinates from 0 to 1, with origin at the top-left. Crop rectangles use source pixels, matching Step 62. The subject mapping function clips the mapped box to the output frame and flags when part of the subject lies outside the crop.

## Limits

This is layout metadata only. It does not generate captions, choose typography, measure text, place overlays automatically, or render pixels. Subject avoidance only checks the supplied boxes for the sampled frame; a production editor must check the full caption interval and preview movement over time. Actual platform UI safe areas can vary by app version, device, and playback surface.

## File

`assets/js/composition-safe-zones.js`
