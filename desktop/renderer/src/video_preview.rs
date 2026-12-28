//! Shared state and validation for local video preview controls.
//!
//! This model does not decode media. The platform preview adapter supplies
//! duration/current-time observations from its local media player.

#[derive(Debug, Clone, PartialEq)]
pub struct VideoPreviewState {
    duration_ms: Option<u64>,
    position_ms: u64,
    playing: bool,
    muted: bool,
    volume: f32,
    playback_rate: f32,
    looping: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VideoPreviewError {
    InvalidVolume,
    InvalidPlaybackRate,
}

impl Default for VideoPreviewState {
    fn default() -> Self {
        Self {
            duration_ms: None,
            position_ms: 0,
            playing: false,
            muted: false,
            volume: 1.0,
            playback_rate: 1.0,
            looping: false,
        }
    }
}

impl VideoPreviewState {
    pub fn duration_ms(&self) -> Option<u64> { self.duration_ms }
    pub fn position_ms(&self) -> u64 { self.position_ms }
    pub fn is_playing(&self) -> bool { self.playing }
    pub fn is_muted(&self) -> bool { self.muted }
    pub fn volume(&self) -> f32 { self.volume }
    pub fn playback_rate(&self) -> f32 { self.playback_rate }
    pub fn is_looping(&self) -> bool { self.looping }

    /// Apply metadata from the media element/native player. Unknown or zero
    /// duration remains unavailable rather than pretending the clip is 60s.
    pub fn set_duration(&mut self, duration_ms: Option<u64>) {
        self.duration_ms = duration_ms.filter(|duration| *duration > 0);
        self.position_ms = self.duration_ms.map_or(0, |duration| self.position_ms.min(duration));
        if self.duration_ms == Some(self.position_ms) { self.playing = false; }
    }

    pub fn seek(&mut self, position_ms: u64) -> u64 {
        self.position_ms = self.duration_ms.map_or(0, |duration| position_ms.min(duration));
        self.position_ms
    }

    pub fn observe_position(&mut self, position_ms: u64) -> u64 { self.seek(position_ms) }

    pub fn play(&mut self) -> bool {
        if self.duration_ms.is_none() { return false; }
        if self.position_ms >= self.duration_ms.unwrap_or(0) { self.position_ms = 0; }
        self.playing = true;
        true
    }

    pub fn pause(&mut self) { self.playing = false; }

    pub fn set_muted(&mut self, muted: bool) { self.muted = muted; }

    pub fn set_volume(&mut self, volume: f32) -> Result<(), VideoPreviewError> {
        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            return Err(VideoPreviewError::InvalidVolume);
        }
        self.volume = volume;
        if volume > 0.0 { self.muted = false; }
        Ok(())
    }

    pub fn set_playback_rate(&mut self, rate: f32) -> Result<(), VideoPreviewError> {
        if !rate.is_finite() || !(0.25..=2.0).contains(&rate) {
            return Err(VideoPreviewError::InvalidPlaybackRate);
        }
        self.playback_rate = rate;
        Ok(())
    }

    pub fn set_looping(&mut self, looping: bool) { self.looping = looping; }

    /// Report end-of-media. The adapter decides whether to seek and restart
    /// playback when looping is enabled.
    pub fn observe_ended(&mut self) -> bool {
        self.playing = false;
        if self.looping && self.duration_ms.is_some() {
            self.position_ms = 0;
            true
        } else {
            if let Some(duration) = self.duration_ms { self.position_ms = duration; }
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duration_and_seek_are_bounded() {
        let mut state = VideoPreviewState::default();
        assert_eq!(state.seek(900), 0);
        state.set_duration(Some(10_000));
        assert_eq!(state.seek(12_000), 10_000);
        state.set_duration(Some(4_000));
        assert_eq!(state.position_ms(), 4_000);
    }

    #[test]
    fn play_requires_loaded_duration_and_restarts_at_end() {
        let mut state = VideoPreviewState::default();
        assert!(!state.play());
        state.set_duration(Some(5_000));
        state.seek(5_000);
        assert!(state.play());
        assert_eq!(state.position_ms(), 0);
    }

    #[test]
    fn validates_volume_and_playback_rate() {
        let mut state = VideoPreviewState::default();
        assert_eq!(state.set_volume(1.5), Err(VideoPreviewError::InvalidVolume));
        assert_eq!(state.set_playback_rate(3.0), Err(VideoPreviewError::InvalidPlaybackRate));
        state.set_volume(0.0).unwrap();
        state.set_playback_rate(0.5).unwrap();
        assert_eq!(state.volume(), 0.0);
        assert_eq!(state.playback_rate(), 0.5);
    }

    #[test]
    fn loop_end_restarts_position() {
        let mut state = VideoPreviewState::default();
        state.set_duration(Some(2_000));
        state.set_looping(true);
        state.play();
        assert!(state.observe_ended());
        assert_eq!(state.position_ms(), 0);
        assert!(!state.is_playing());
    }
}
