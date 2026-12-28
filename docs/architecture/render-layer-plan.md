# Render crop and overlay layer planning

Phase 8, Step 71.

## Purpose

Combine the approved crop path from the clip timeline with timed text and graphic overlay instructions. The result is a deterministic layer plan that native render adapters can consume in the same order on Android and desktop.

## API

- `createRenderLayerPlan({ timeline, renderRequest, overlays, protectedSubjectRegions })` validates the approved timeline and creates crop and overlay layers.
- `validateRenderLayerPlan(plan, timeline, renderRequest)` verifies identity, timing, layer ordering, and local-only execution declarations.

## Crop application

The crop transform references the approved timeline crop keyframes. It uses linear interpolation between adjacent approved keyframes in clip-relative milliseconds. The crop is applied to decoded source frames before any overlays are drawn. Crop interpolation and frame compositing remain native-renderer responsibilities.

## Overlay inputs

Each overlay needs a unique ID, supported type, content or a local asset reference, and either a named composition-safe zone or explicit normalized output-frame placement. Supported types include titles, captions, lower thirds, calls to action, stickers, and watermarks.

Overlay start and end times are clip-relative and must remain within the clip. Placement is checked against the composition safe frame. Optional protected subject regions can prevent text or graphics from covering tracked subjects; an explicit per-overlay override is required to allow overlap.

Text and style are retained as data. This module does not rasterize fonts, load remote assets, render subtitles, or fetch media. Asset references must resolve to local, verified files in the eventual renderer.

## Render order

1. Decode the source frame using its original presentation timestamp.
2. Apply the interpolated crop transform.
3. Draw active overlays in z-index order.
4. Encode the output frame.

## Limits

This is a render-layer plan, not a compositor. Actual crop interpolation, font layout, image decoding, alpha blending, frame pacing, and visual quality require native adapter implementation and device tests.

## File

`assets/js/render-layer-plan.js`
