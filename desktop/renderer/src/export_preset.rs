//! Shared export preset definitions for ViralCut.
//!
//! Presets describe output constraints; platform renderers remain responsible
//! for mapping them to locally available codecs and hardware encoders.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportPreset {
    Compact720p,
    Balanced1080p,
    HighQuality1080p,
    SourceQuality,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExportSettings {
    pub max_width: u32,
    pub max_height: u32,
    pub frame_rate: u32,
    pub video_bitrate_kbps: u32,
    pub audio_bitrate_kbps: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportPresetError {
    InvalidSourceDimensions,
    InvalidSourceFrameRate,
    InvalidSourceBitrate,
}

impl ExportPreset {
    pub fn key(self) -> &'static str {
        match self {
            Self::Compact720p => "compact-720p",
            Self::Balanced1080p => "balanced-1080p",
            Self::HighQuality1080p => "high-quality-1080p",
            Self::SourceQuality => "source-quality",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        match key {
            "compact-720p" => Some(Self::Compact720p),
            "balanced-1080p" => Some(Self::Balanced1080p),
            "high-quality-1080p" => Some(Self::HighQuality1080p),
            "source-quality" => Some(Self::SourceQuality),
            _ => None,
        }
    }

    /// Resolve a preset. Source-quality preserves the source's dimensions and
    /// frame rate within safe bounds, while retaining a bounded bitrate value.
    pub fn settings(
        self,
        source_width: u32,
        source_height: u32,
        source_frame_rate: u32,
        source_video_bitrate_kbps: Option<u32>,
    ) -> Result<ExportSettings, ExportPresetError> {
        if source_width < 2 || source_height < 2 {
            return Err(ExportPresetError::InvalidSourceDimensions);
        }
        if !(1..=120).contains(&source_frame_rate) {
            return Err(ExportPresetError::InvalidSourceFrameRate);
        }
        let source_rate = source_video_bitrate_kbps.unwrap_or(5_000);
        if !(250..=100_000).contains(&source_rate) {
            return Err(ExportPresetError::InvalidSourceBitrate);
        }
        let settings = match self {
            Self::Compact720p => ExportSettings { max_width: 1280, max_height: 720, frame_rate: 30, video_bitrate_kbps: 1_800, audio_bitrate_kbps: 96 },
            Self::Balanced1080p => ExportSettings { max_width: 1920, max_height: 1080, frame_rate: 30, video_bitrate_kbps: 5_000, audio_bitrate_kbps: 128 },
            Self::HighQuality1080p => ExportSettings { max_width: 1920, max_height: 1080, frame_rate: 60, video_bitrate_kbps: 8_000, audio_bitrate_kbps: 192 },
            Self::SourceQuality => ExportSettings { max_width: source_width, max_height: source_height, frame_rate: source_frame_rate, video_bitrate_kbps: source_rate, audio_bitrate_kbps: 192 },
        };
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_keys_round_trip() {
        for preset in [ExportPreset::Compact720p, ExportPreset::Balanced1080p, ExportPreset::HighQuality1080p, ExportPreset::SourceQuality] {
            assert_eq!(ExportPreset::from_key(preset.key()), Some(preset));
        }
        assert_eq!(ExportPreset::from_key("unknown"), None);
    }

    #[test]
    fn compact_preset_is_lower_bandwidth() {
        let settings = ExportPreset::Compact720p.settings(3840, 2160, 60, Some(20_000)).unwrap();
        assert_eq!(settings.max_width, 1280);
        assert_eq!(settings.frame_rate, 30);
        assert!(settings.video_bitrate_kbps < 2_000);
    }

    #[test]
    fn source_quality_preserves_source_properties() {
        let settings = ExportPreset::SourceQuality.settings(2560, 1440, 50, Some(12_000)).unwrap();
        assert_eq!((settings.max_width, settings.max_height), (2560, 1440));
        assert_eq!(settings.frame_rate, 50);
        assert_eq!(settings.video_bitrate_kbps, 12_000);
    }

    #[test]
    fn rejects_invalid_source_metadata() {
        assert_eq!(ExportPreset::Balanced1080p.settings(0, 1080, 30, None), Err(ExportPresetError::InvalidSourceDimensions));
        assert_eq!(ExportPreset::Balanced1080p.settings(1920, 1080, 0, None), Err(ExportPresetError::InvalidSourceFrameRate));
        assert_eq!(ExportPreset::SourceQuality.settings(1920, 1080, 30, Some(0)), Err(ExportPresetError::InvalidSourceBitrate));
    }
}
