# Crop geometry contract

Phase 7, Step 62.

## Purpose

Define source-space crop geometry for common social-video formats. This step establishes exact crop rectangles and safe-area rules before subject-aware movement is applied in later steps.

## Supported presets

- Vertical: 9:16
- Square: 1:1
- Landscape: 16:9

The request uses display-oriented dimensions. The frame extraction adapter must already have applied source rotation, so crop coordinates refer to the displayed image rather than raw encoded pixel orientation.

## API

- `createCropGeometryRequest(...)` validates source dimensions, requested formats, safe margins, and a normalized preferred anchor.
- `calculateCropGeometry(...)` calculates a centered or anchored crop rectangle that fits inside the source and requested aspect ratio.
- `validateCropGeometry(...)` checks dimensions, aspect ratio, source bounds, and safe margins.

## Safe areas

Margins are fractions of the source frame. They protect edge content and constrain the crop rectangle. A requested margin combination that leaves insufficient usable area is rejected. Crop coordinates and dimensions are in source pixels and may be fractional until the renderer rounds them consistently.

## Limits

This is geometry planning only. It does not detect subjects, move the crop over time, upscale, rotate, or render video. If the source is too small for the final output resolution, later rendering must disclose any upscaling. Crop geometry cannot guarantee that all important people or text remain visible; downstream subject-aware planning and preview are still required.

## File

`assets/js/crop-geometry.js`
