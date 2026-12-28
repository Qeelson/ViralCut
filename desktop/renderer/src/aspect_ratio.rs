//! Shared aspect-ratio presets and output-dimension calculation.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AspectRatio {
    Vertical9x16,
    Landscape16x9,
    Square1x1,
    Portrait4x5,
    Classic4x3,
    Original,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OutputDimensions {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AspectRatioError {
    InvalidMaximumDimensions,
    InvalidSourceDimensions,
    DimensionsTooSmall,
}

impl AspectRatio {
    /// Stable value used by browser storage and cross-platform job settings.
    pub fn key(self) -> &'static str {
        match self {
            Self::Vertical9x16 => "9:16",
            Self::Landscape16x9 => "16:9",
            Self::Square1x1 => "1:1",
            Self::Portrait4x5 => "4:5",
            Self::Classic4x3 => "4:3",
            Self::Original => "source",
        }
    }

    pub fn from_key(value: &str) -> Option<Self> {
        match value {
            "9:16" => Some(Self::Vertical9x16),
            "16:9" => Some(Self::Landscape16x9),
            "1:1" => Some(Self::Square1x1),
            "4:5" => Some(Self::Portrait4x5),
            "4:3" => Some(Self::Classic4x3),
            "source" => Some(Self::Original),
            _ => None,
        }
    }

    fn ratio(self, source_width: u32, source_height: u32) -> Result<(f64, f64), AspectRatioError> {
        if source_width == 0 || source_height == 0 {
            return Err(AspectRatioError::InvalidSourceDimensions);
        }
        Ok(match self {
            Self::Vertical9x16 => (9.0, 16.0),
            Self::Landscape16x9 => (16.0, 9.0),
            Self::Square1x1 => (1.0, 1.0),
            Self::Portrait4x5 => (4.0, 5.0),
            Self::Classic4x3 => (4.0, 3.0),
            Self::Original => (source_width as f64, source_height as f64),
        })
    }

    /// Fit the chosen ratio inside the maximum bounds, returning even dimensions
    /// suitable for common H.264 4:2:0 encoders. The source is never upscaled
    /// beyond the supplied bounds.
    pub fn output_dimensions(
        self,
        max_width: u32,
        max_height: u32,
        source_width: u32,
        source_height: u32,
    ) -> Result<OutputDimensions, AspectRatioError> {
        if max_width < 2 || max_height < 2 {
            return Err(AspectRatioError::InvalidMaximumDimensions);
        }
        let (rw, rh) = self.ratio(source_width, source_height)?;
        let scale = (max_width as f64 / rw).min(max_height as f64 / rh);
        let width = ((rw * scale).floor() as u32) & !1;
        let height = ((rh * scale).floor() as u32) & !1;
        if width < 2 || height < 2 {
            return Err(AspectRatioError::DimensionsTooSmall);
        }
        Ok(OutputDimensions { width, height })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_keys_round_trip_all_presets() {
        for ratio in [AspectRatio::Vertical9x16, AspectRatio::Landscape16x9,
            AspectRatio::Square1x1, AspectRatio::Portrait4x5,
            AspectRatio::Classic4x3, AspectRatio::Original] {
            assert_eq!(AspectRatio::from_key(ratio.key()), Some(ratio));
        }
        assert_eq!(AspectRatio::from_key("2:3"), None);
    }

    #[test]
    fn computes_vertical_landscape_square_and_portrait_sizes() {
        let bounds = (1920, 1080, 3840, 2160);
        let vertical = AspectRatio::Vertical9x16.output_dimensions(bounds.0, bounds.1, bounds.2, bounds.3).unwrap();
        let landscape = AspectRatio::Landscape16x9.output_dimensions(bounds.0, bounds.1, bounds.2, bounds.3).unwrap();
        let square = AspectRatio::Square1x1.output_dimensions(bounds.0, bounds.1, bounds.2, bounds.3).unwrap();
        let portrait = AspectRatio::Portrait4x5.output_dimensions(bounds.0, bounds.1, bounds.2, bounds.3).unwrap();
        assert_eq!((vertical.width, vertical.height), (606, 1080));
        assert_eq!((landscape.width, landscape.height), (1920, 1080));
        assert_eq!((square.width, square.height), (1080, 1080));
        assert_eq!((portrait.width, portrait.height), (864, 1080));
    }

    #[test]
    fn original_preserves_source_ratio_within_bounds() {
        let output = AspectRatio::Original.output_dimensions(1920, 1080, 1280, 720).unwrap();
        assert_eq!((output.width, output.height), (1920, 1080));
    }

    #[test]
    fn rejects_invalid_bounds_and_source_dimensions() {
        assert_eq!(AspectRatio::Square1x1.output_dimensions(1, 1080, 1920, 1080), Err(AspectRatioError::InvalidMaximumDimensions));
        assert_eq!(AspectRatio::Original.output_dimensions(1920, 1080, 0, 720), Err(AspectRatioError::InvalidSourceDimensions));
    }
}
