//! Shared timed title-overlay editing model for ViralCut clients.
//!
//! Title timing is relative to the original clip, in integer milliseconds.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TitlePosition {
    Top,
    Center,
    Bottom,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TitleOverlay {
    pub id: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub position: TitlePosition,
    /// Font size in logical pixels, bounded for predictable cross-platform UI.
    pub font_size: u16,
    /// Opaque CSS-like hex color, e.g. #FFFFFF.
    pub text_color: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TitleError {
    EmptyClipId,
    EmptyTitleId,
    EmptyText,
    TextTooLong,
    InvalidTiming,
    BeyondClipDuration,
    DuplicateTitleId,
    TitleNotFound,
    InvalidFontSize,
    InvalidColor,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TitleTrack {
    pub clip_id: String,
    pub clip_duration_ms: u64,
    titles: Vec<TitleOverlay>,
}

impl TitleTrack {
    pub fn new(clip_id: impl Into<String>, clip_duration_ms: u64) -> Result<Self, TitleError> {
        let clip_id = clip_id.into();
        if clip_id.trim().is_empty() { return Err(TitleError::EmptyClipId); }
        Ok(Self { clip_id, clip_duration_ms, titles: Vec::new() })
    }

    pub fn titles(&self) -> &[TitleOverlay] { &self.titles }

    pub fn add_title(
        &mut self,
        id: impl Into<String>,
        start_ms: u64,
        end_ms: u64,
        text: impl Into<String>,
        position: TitlePosition,
        font_size: u16,
        text_color: impl Into<String>,
    ) -> Result<(), TitleError> {
        let id = id.into();
        let text = text.into();
        let text_color = text_color.into();
        Self::validate(&id, start_ms, end_ms, &text, font_size, &text_color, self.clip_duration_ms)?;
        if self.titles.iter().any(|title| title.id == id) {
            return Err(TitleError::DuplicateTitleId);
        }
        self.titles.push(TitleOverlay { id, start_ms, end_ms, text, position, font_size, text_color });
        self.sort();
        Ok(())
    }

    pub fn update_text(&mut self, id: &str, text: impl Into<String>) -> Result<(), TitleError> {
        let text = text.into();
        Self::validate_text(&text)?;
        let title = self.titles.iter_mut().find(|title| title.id == id)
            .ok_or(TitleError::TitleNotFound)?;
        title.text = text;
        Ok(())
    }

    pub fn update_timing(&mut self, id: &str, start_ms: u64, end_ms: u64) -> Result<(), TitleError> {
        Self::validate_timing(start_ms, end_ms, self.clip_duration_ms)?;
        let title = self.titles.iter_mut().find(|title| title.id == id)
            .ok_or(TitleError::TitleNotFound)?;
        title.start_ms = start_ms;
        title.end_ms = end_ms;
        self.sort();
        Ok(())
    }

    pub fn update_style(
        &mut self,
        id: &str,
        position: TitlePosition,
        font_size: u16,
        text_color: impl Into<String>,
    ) -> Result<(), TitleError> {
        let text_color = text_color.into();
        Self::validate_style(font_size, &text_color)?;
        let title = self.titles.iter_mut().find(|title| title.id == id)
            .ok_or(TitleError::TitleNotFound)?;
        title.position = position;
        title.font_size = font_size;
        title.text_color = text_color;
        Ok(())
    }

    pub fn remove_title(&mut self, id: &str) -> Result<TitleOverlay, TitleError> {
        let index = self.titles.iter().position(|title| title.id == id)
            .ok_or(TitleError::TitleNotFound)?;
        Ok(self.titles.remove(index))
    }

    pub fn active_at(&self, position_ms: u64) -> Vec<&TitleOverlay> {
        self.titles.iter()
            .filter(|title| title.start_ms <= position_ms && position_ms < title.end_ms)
            .collect()
    }

    fn sort(&mut self) {
        self.titles.sort_by(|a, b| a.start_ms.cmp(&b.start_ms).then(a.end_ms.cmp(&b.end_ms)));
    }

    fn validate(
        id: &str, start_ms: u64, end_ms: u64, text: &str,
        font_size: u16, color: &str, duration: u64,
    ) -> Result<(), TitleError> {
        if id.trim().is_empty() { return Err(TitleError::EmptyTitleId); }
        Self::validate_text(text)?;
        Self::validate_timing(start_ms, end_ms, duration)?;
        Self::validate_style(font_size, color)
    }

    fn validate_text(text: &str) -> Result<(), TitleError> {
        if text.trim().is_empty() { return Err(TitleError::EmptyText); }
        if text.chars().count() > 120 { return Err(TitleError::TextTooLong); }
        Ok(())
    }

    fn validate_timing(start_ms: u64, end_ms: u64, duration: u64) -> Result<(), TitleError> {
        if start_ms >= end_ms { return Err(TitleError::InvalidTiming); }
        if end_ms > duration { return Err(TitleError::BeyondClipDuration); }
        Ok(())
    }

    fn validate_style(font_size: u16, color: &str) -> Result<(), TitleError> {
        if !(12..=120).contains(&font_size) { return Err(TitleError::InvalidFontSize); }
        let bytes = color.as_bytes();
        if bytes.len() != 7 || bytes[0] != b'#' ||
            !bytes[1..].iter().all(|b| b.is_ascii_hexdigit()) {
            return Err(TitleError::InvalidColor);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track() -> TitleTrack { TitleTrack::new("clip-01", 30_000).unwrap() }

    fn add(track: &mut TitleTrack, id: &str, start: u64, end: u64, text: &str) {
        track.add_title(id, start, end, text, TitlePosition::Center, 36, "#FFFFFF").unwrap();
    }

    #[test]
    fn adds_and_sorts_title_overlays() {
        let mut track = track();
        add(&mut track, "later", 5_000, 9_000, "Later title");
        add(&mut track, "intro", 0, 3_000, "Opening title");
        assert_eq!(track.titles()[0].id, "intro");
        assert_eq!(track.titles()[1].id, "later");
    }

    #[test]
    fn edits_title_text_timing_and_style() {
        let mut track = track();
        add(&mut track, "headline", 0, 4_000, "Draft");
        track.update_text("headline", "Final headline").unwrap();
        track.update_timing("headline", 1_000, 5_000).unwrap();
        track.update_style("headline", TitlePosition::Top, 48, "#AABBCC").unwrap();
        let title = &track.titles()[0];
        assert_eq!(title.text, "Final headline");
        assert_eq!((title.start_ms, title.end_ms), (1_000, 5_000));
        assert_eq!(title.position, TitlePosition::Top);
        assert_eq!(title.font_size, 48);
        assert_eq!(title.text_color, "#AABBCC");
    }

    #[test]
    fn finds_titles_active_at_playback_position() {
        let mut track = track();
        add(&mut track, "intro", 0, 2_000, "Intro");
        assert_eq!(track.active_at(0).len(), 1);
        assert_eq!(track.active_at(2_000).len(), 0);
    }

    #[test]
    fn rejects_invalid_title_content_timing_and_style() {
        let mut track = track();
        assert_eq!(track.add_title("blank", 0, 1_000, " ", TitlePosition::Top, 36, "#FFFFFF"), Err(TitleError::EmptyText));
        assert_eq!(track.add_title("bad-time", 2_000, 2_000, "Title", TitlePosition::Top, 36, "#FFFFFF"), Err(TitleError::InvalidTiming));
        assert_eq!(track.add_title("past-end", 29_000, 31_000, "Title", TitlePosition::Top, 36, "#FFFFFF"), Err(TitleError::BeyondClipDuration));
        assert_eq!(track.add_title("bad-size", 0, 1_000, "Title", TitlePosition::Top, 8, "#FFFFFF"), Err(TitleError::InvalidFontSize));
        assert_eq!(track.add_title("bad-color", 0, 1_000, "Title", TitlePosition::Top, 36, "white"), Err(TitleError::InvalidColor));
        assert_eq!(track.add_title("too-long", 0, 1_000, "x".repeat(121), TitlePosition::Top, 36, "#FFFFFF"), Err(TitleError::TextTooLong));
    }

    #[test]
    fn prevents_duplicate_ids_and_removes_titles() {
        let mut track = track();
        add(&mut track, "title", 0, 1_000, "Title");
        assert_eq!(track.add_title("title", 2_000, 3_000, "Again", TitlePosition::Top, 36, "#FFFFFF"), Err(TitleError::DuplicateTitleId));
        assert_eq!(track.remove_title("title").unwrap().text, "Title");
        assert!(track.titles().is_empty());
    }
}
