//! Shared, platform-neutral clip trim state and validation.
//!
//! Times are integer milliseconds relative to the original source video.
//! The model is UI-independent so browser, Android, and desktop editors can
//! use the same trim semantics before handing the range to a local renderer.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipTrim {
    pub source_duration_ms: u64,
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClipTrimError {
    EmptySource,
    InvalidRange,
    StartAfterEnd,
    EndBeyondSource,
    EmptyClipId,
}

impl ClipTrim {
    pub fn full_source(source_duration_ms: u64) -> Result<Self, ClipTrimError> {
        if source_duration_ms == 0 { return Err(ClipTrimError::EmptySource); }
        Ok(Self { source_duration_ms, start_ms: 0, end_ms: source_duration_ms })
    }

    pub fn new(source_duration_ms: u64, start_ms: u64, end_ms: u64) -> Result<Self, ClipTrimError> {
        if source_duration_ms == 0 { return Err(ClipTrimError::EmptySource); }
        if start_ms >= end_ms { return Err(ClipTrimError::InvalidRange); }
        if end_ms > source_duration_ms { return Err(ClipTrimError::EndBeyondSource); }
        Ok(Self { source_duration_ms, start_ms, end_ms })
    }

    pub fn duration_ms(&self) -> u64 { self.end_ms - self.start_ms }

    pub fn set_start(&mut self, start_ms: u64) -> Result<(), ClipTrimError> {
        if start_ms >= self.end_ms { return Err(ClipTrimError::StartAfterEnd); }
        if start_ms > self.source_duration_ms { return Err(ClipTrimError::EndBeyondSource); }
        self.start_ms = start_ms;
        Ok(())
    }

    pub fn set_end(&mut self, end_ms: u64) -> Result<(), ClipTrimError> {
        if end_ms <= self.start_ms { return Err(ClipTrimError::InvalidRange); }
        if end_ms > self.source_duration_ms { return Err(ClipTrimError::EndBeyondSource); }
        self.end_ms = end_ms;
        Ok(())
    }

    /// Keep preview playback inside the selected trim interval.
    pub fn clamp_preview_position(&self, position_ms: u64) -> u64 {
        position_ms.clamp(self.start_ms, self.end_ms)
    }

    /// Convert a source-relative preview position to trim-relative time.
    pub fn preview_offset_ms(&self, source_position_ms: u64) -> u64 {
        self.clamp_preview_position(source_position_ms) - self.start_ms
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipEditState {
    pub clip_id: String,
    pub trim: ClipTrim,
    pub preview_position_ms: u64,
}

impl ClipEditState {
    pub fn new(clip_id: impl Into<String>, trim: ClipTrim) -> Result<Self, ClipTrimError> {
        let clip_id = clip_id.into();
        if clip_id.trim().is_empty() { return Err(ClipTrimError::EmptyClipId); }
        let preview_position_ms = trim.start_ms;
        Ok(Self { clip_id, trim, preview_position_ms })
    }

    pub fn seek_preview(&mut self, position_ms: u64) {
        self.preview_position_ms = self.trim.clamp_preview_position(position_ms);
    }

    pub fn set_trim_start(&mut self, start_ms: u64) -> Result<(), ClipTrimError> {
        self.trim.set_start(start_ms)?;
        self.preview_position_ms = self.trim.clamp_preview_position(self.preview_position_ms);
        Ok(())
    }

    pub fn set_trim_end(&mut self, end_ms: u64) -> Result<(), ClipTrimError> {
        self.trim.set_end(end_ms)?;
        self.preview_position_ms = self.trim.clamp_preview_position(self.preview_position_ms);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_source_and_custom_ranges_use_source_milliseconds() {
        let full = ClipTrim::full_source(90_000).unwrap();
        assert_eq!(full.duration_ms(), 90_000);
        let trim = ClipTrim::new(90_000, 12_500, 42_750).unwrap();
        assert_eq!(trim.duration_ms(), 30_250);
    }

    #[test]
    fn rejects_empty_invalid_and_out_of_bounds_ranges() {
        assert_eq!(ClipTrim::full_source(0), Err(ClipTrimError::EmptySource));
        assert_eq!(ClipTrim::new(10_000, 500, 500), Err(ClipTrimError::InvalidRange));
        assert_eq!(ClipTrim::new(10_000, 9_000, 10_001), Err(ClipTrimError::EndBeyondSource));
    }

    #[test]
    fn trim_handles_can_move_without_crossing_each_other() {
        let mut trim = ClipTrim::new(20_000, 2_000, 18_000).unwrap();
        trim.set_start(4_000).unwrap();
        trim.set_end(16_000).unwrap();
        assert_eq!((trim.start_ms, trim.end_ms), (4_000, 16_000));
        assert_eq!(trim.set_start(16_000), Err(ClipTrimError::StartAfterEnd));
        assert_eq!(trim.set_end(4_000), Err(ClipTrimError::InvalidRange));
    }

    #[test]
    fn preview_seek_and_trim_updates_stay_inside_selected_range() {
        let trim = ClipTrim::new(60_000, 10_000, 30_000).unwrap();
        let mut edit = ClipEditState::new("clip-a", trim).unwrap();
        edit.seek_preview(45_000);
        assert_eq!(edit.preview_position_ms, 30_000);
        assert_eq!(edit.trim.preview_offset_ms(45_000), 20_000);
        edit.set_trim_end(25_000).unwrap();
        assert_eq!(edit.preview_position_ms, 25_000);
        edit.set_trim_start(15_000).unwrap();
        assert_eq!(edit.preview_position_ms, 25_000);
    }

    #[test]
    fn rejects_blank_clip_identity() {
        assert_eq!(ClipEditState::new("  ", ClipTrim::full_source(100).unwrap()), Err(ClipTrimError::EmptyClipId));
    }
}
