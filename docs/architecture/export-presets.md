# Export presets

Phase 11, Step 106.

ViralCut now defines shared export quality targets in `desktop/renderer/src/export_preset.rs`:

| Preset | Maximum frame | Frame rate | Video bitrate target | Audio bitrate target |
|---|---:|---:|---:|---:|
| Compact | 1280 × 720 | 30 FPS | 1,800 kbps | 96 kbps |
| Balanced | 1920 × 1080 | 30 FPS | 5,000 kbps | 128 kbps |
| High quality | 1920 × 1080 | 60 FPS | 8,000 kbps | 192 kbps |
| Source quality | Source dimensions | Source FPS | Source bitrate when available, otherwise 5,000 kbps | 192 kbps |

The shared model exposes stable preset keys and resolves a preset against source metadata. It rejects invalid dimensions, frame rates, and out-of-range source bitrate metadata. The compact and balanced presets are intended to reduce processing and file-size pressure compared with the high-quality target, but actual results depend on the source, encoder, codec, and device.

## Editor

The clip editor now exposes all four presets and saves the selected key with the clip's other local edit settings. Existing clips without a saved preset default to Balanced 1080p.

## Integration boundary

This step adds the shared preset contract and editor selection only. The selected preset is not yet wired into the render request or platform encoders, and changing the selector does not re-encode or modify an MP4. Renderer integration and device-specific encoder capability checks remain necessary before these settings affect exported files. Preset dimensions are maximum bounds; the aspect-ratio model must calculate the final even output dimensions within those bounds.

## Tests

Four Rust unit tests cover stable key conversion, compact settings, source-quality preservation, and invalid source metadata. They have been added but not executed as part of this step.
