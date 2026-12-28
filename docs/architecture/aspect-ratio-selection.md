# Aspect-ratio selection

Phase 11, Step 104.

ViralCut now has a shared aspect-ratio selection model in `desktop/renderer/src/aspect_ratio.rs`. Stable keys are shared with browser settings and processing jobs.

## Presets

- 9:16 vertical
- 16:9 landscape
- 1:1 square
- 4:5 portrait
- 4:3 classic
- Original source ratio

The model calculates even output dimensions inside caller-provided maximum bounds. It does not upscale beyond those bounds and rejects invalid source or output dimensions.

## Editor

The browser clip editor already persisted an aspect-ratio choice. Its selector now also exposes 4:5 portrait and 4:3 classic alongside the existing vertical, landscape, square, and original options. The preview uses the selected ratio.

## Integration boundary

The shared model calculates output dimensions, but the renderer's crop/reframe stage must still consume the selected ratio and determine the crop region. Selecting a ratio alone does not guarantee subject-aware reframing or prevent important content from being cropped.

## Tests

Unit tests cover stable key conversion, preset dimensions, original-ratio sizing, and invalid dimensions. Tests have been added but have not been executed.
