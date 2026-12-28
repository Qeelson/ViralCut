//! Shared timed-caption editing model for all ViralCut clients.
//!
//! Caption timestamps are milliseconds relative to the original source video.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptionSegment {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptionError {
    EmptyClipId,
    EmptySegmentId,
    EmptyText,
    TextTooLong,
    InvalidTiming,
    BeyondClipDuration,
    DuplicateSegmentId,
    SegmentNotFound,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptionTrack {
    pub clip_id: String,
    pub clip_duration_ms: u64,
    segments: Vec<CaptionSegment>,
}

impl CaptionTrack {
    pub fn new(clip_id: impl Into<String>, clip_duration_ms: u64) -> Result<Self, CaptionError> {
        let clip_id = clip_id.into();
        if clip_id.trim().is_empty() { return Err(CaptionError::EmptyClipId); }
        Ok(Self { clip_id, clip_duration_ms, segments: Vec::new() })
    }

    pub fn segments(&self) -> &[CaptionSegment] { &self.segments }

    pub fn add_segment(
        &mut self,
        id: impl Into<String>,
        start_ms: u64,
        end_ms: u64,
        text: impl Into<String>,
    ) -> Result<(), CaptionError> {
        let id = id.into();
        let text = text.into();
        Self::validate_segment(&id, start_ms, end_ms, &text, self.clip_duration_ms)?;
        if self.segments.iter().any(|segment| segment.id == id) {
            return Err(CaptionError::DuplicateSegmentId);
        }
        self.segments.push(CaptionSegment { id, start_ms, end_ms, text });
        self.segments.sort_by(|a, b| a.start_ms.cmp(&b.start_ms).then(a.end_ms.cmp(&b.end_ms)));
        Ok(())
    }

    pub fn update_text(&mut self, id: &str, text: impl Into<String>) -> Result<(), CaptionError> {
        let text = text.into();
        Self::validate_text(&text)?;
        let segment = self.segments.iter_mut().find(|segment| segment.id == id)
            .ok_or(CaptionError::SegmentNotFound)?;
        segment.text = text;
        Ok(())
    }

    pub fn update_timing(&mut self, id: &str, start_ms: u64, end_ms: u64) -> Result<(), CaptionError> {
        let index = self.segments.iter().position(|segment| segment.id == id)
            .ok_or(CaptionError::SegmentNotFound)?;
        Self::validate_timing(start_ms, end_ms, self.clip_duration_ms)?;
        self.segments[index].start_ms = start_ms;
        self.segments[index].end_ms = end_ms;
        self.segments.sort_by(|a, b| a.start_ms.cmp(&b.start_ms).then(a.end_ms.cmp(&b.end_ms)));
        Ok(())
    }

    pub fn remove_segment(&mut self, id: &str) -> Result<CaptionSegment, CaptionError> {
        let index = self.segments.iter().position(|segment| segment.id == id)
            .ok_or(CaptionError::SegmentNotFound)?;
        Ok(self.segments.remove(index))
    }

    pub fn active_at(&self, position_ms: u64) -> Vec<&CaptionSegment> {
        self.segments.iter()
            .filter(|segment| segment.start_ms <= position_ms && position_ms < segment.end_ms)
            .collect()
    }

    fn validate_segment(id: &str, start_ms: u64, end_ms: u64, text: &str, duration: u64) -> Result<(), CaptionError> {
        if id.trim().is_empty() { return Err(CaptionError::EmptySegmentId); }
        Self::validate_text(text)?;
        Self::validate_timing(start_ms, end_ms, duration)
    }

    fn validate_text(text: &str) -> Result<(), CaptionError> {
        if text.trim().is_empty() { return Err(CaptionError::EmptyText); }
        if text.chars().count() > 240 { return Err(CaptionError::TextTooLong); }
        Ok(())
    }

    fn validate_timing(start_ms: u64, end_ms: u64, duration: u64) -> Result<(), CaptionError> {
        if start_ms >= end_ms { return Err(CaptionError::InvalidTiming); }
        if end_ms > duration { return Err(CaptionError::BeyondClipDuration); }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track() -> CaptionTrack { CaptionTrack::new("clip-01", 30_000).unwrap() }

    #[test]
    fn adds_and_sorts_timed_caption_segments() {
        let mut track = track();
        track.add_segment("second", 5_000, 8_000, "Second line").unwrap();
        track.add_segment("first", 1_000, 4_000, "First line").unwrap();
        assert_eq!(track.segments()[0].id, "first");
        assert_eq!(track.segments()[1].id, "second");
    }

    #[test]
    fn edits_caption_text_and_timing() {
        let mut track = track();
        track.add_segment("line-1", 1_000, 3_000, "Draft").unwrap();
        track.update_text("line-1", "Corrected words").unwrap();
        track.update_timing("line-1", 2_000, 4_500).unwrap();
        assert_eq!(track.segments()[0].text, "Corrected words");
        assert_eq!((track.segments()[0].start_ms, track.segments()[0].end_ms), (2_000, 4_500));
    }

    #[test]
    fn finds_caption_active_at_playback_position() {
        let mut track = track();
        track.add_segment("line-1", 1_000, 3_000, "Visible").unwrap();
        assert_eq!(track.active_at(999).len(), 0);
        assert_eq!(track.active_at(1_000)[0].text, "Visible");
        assert_eq!(track.active_at(3_000).len(), 0);
    }

    #[test]
    fn rejects_invalid_caption_text_and_timing() {
        let mut track = track();
        assert_eq!(track.add_segment("blank", 0, 1_000, "  "), Err(CaptionError::EmptyText));
        assert_eq!(track.add_segment("bad-time", 1_000, 1_000, "Text"), Err(CaptionError::InvalidTiming));
        assert_eq!(track.add_segment("past-end", 29_000, 31_000, "Text"), Err(CaptionError::BeyondClipDuration));
        assert_eq!(track.add_segment("long", 0, 1_000, "x".repeat(241)), Err(CaptionError::TextTooLong));
    }

    #[test]
    fn prevents_duplicate_ids_and_supports_removal() {
        let mut track = track();
        track.add_segment("line", 0, 1_000, "Text").unwrap();
        assert_eq!(track.add_segment("line", 2_000, 3_000, "Again"), Err(CaptionError::DuplicateSegmentId));
        assert_eq!(track.remove_segment("line").unwrap().text, "Text");
        assert!(track.segments().is_empty());
    }
}
