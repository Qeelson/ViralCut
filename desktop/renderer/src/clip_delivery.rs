//! Local-only delivery manifest for completed ViralCut clips.
//!
//! The manifest describes independently exportable clips. It does not upload,
//! publish, or copy files. A platform host must verify a completed local artifact
//! before marking an item delivered.

use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClipDeliveryStatus {
    Ready,
    Delivered,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipDeliveryItem {
    pub clip_id: String,
    pub title: String,
    /// Safe, app-generated filename ending in .mp4.
    pub filename: String,
    /// Opaque app-managed artifact reference, never a filesystem path.
    pub artifact_reference: String,
    pub duration_ms: u64,
    pub width: u32,
    pub height: u32,
    pub status: ClipDeliveryStatus,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipDeliveryManifest {
    pub job_id: String,
    pub clips: Vec<ClipDeliveryItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeliveryError {
    InvalidJobId,
    EmptyManifest,
    InvalidClipId,
    InvalidTitle,
    InvalidFilename,
    InvalidArtifactReference,
    InvalidDuration,
    InvalidDimensions,
    DuplicateClipId,
    DuplicateFilename,
    ClipNotFound,
    AlreadyDelivered,
}

impl ClipDeliveryManifest {
    /// Create a manifest only for independently verified, completed clip artifacts.
    pub fn new(job_id: &str, clips: Vec<ClipDeliveryItem>) -> Result<Self, DeliveryError> {
        if !valid_identifier(job_id) {
            return Err(DeliveryError::InvalidJobId);
        }
        if clips.is_empty() {
            return Err(DeliveryError::EmptyManifest);
        }

        let mut ids = BTreeSet::new();
        let mut filenames = BTreeSet::new();
        for clip in &clips {
            if !valid_identifier(&clip.clip_id) {
                return Err(DeliveryError::InvalidClipId);
            }
            if clip.title.trim().is_empty() || clip.title.len() > 160 {
                return Err(DeliveryError::InvalidTitle);
            }
            if !valid_filename(&clip.filename) {
                return Err(DeliveryError::InvalidFilename);
            }
            if clip.artifact_reference.trim().is_empty() ||
                clip.artifact_reference.len() > 512 ||
                clip.artifact_reference.chars().any(char::is_control) {
                return Err(DeliveryError::InvalidArtifactReference);
            }
            if clip.duration_ms == 0 {
                return Err(DeliveryError::InvalidDuration);
            }
            if clip.width < 2 || clip.height < 2 {
                return Err(DeliveryError::InvalidDimensions);
            }
            if !ids.insert(clip.clip_id.as_str()) {
                return Err(DeliveryError::DuplicateClipId);
            }
            if !filenames.insert(clip.filename.to_ascii_lowercase()) {
                return Err(DeliveryError::DuplicateFilename);
            }
            if clip.status != ClipDeliveryStatus::Ready {
                return Err(DeliveryError::AlreadyDelivered);
            }
        }
        Ok(Self { job_id: job_id.to_owned(), clips })
    }

    pub fn ready_clips(&self) -> impl Iterator<Item = &ClipDeliveryItem> {
        self.clips.iter().filter(|clip| clip.status == ClipDeliveryStatus::Ready)
    }

    pub fn delivered_clips(&self) -> impl Iterator<Item = &ClipDeliveryItem> {
        self.clips.iter().filter(|clip| clip.status == ClipDeliveryStatus::Delivered)
    }

    /// Mark delivered only after the host has verified the copied/exported file.
    pub fn mark_delivered(&mut self, clip_id: &str) -> Result<(), DeliveryError> {
        let clip = self.clips.iter_mut()
            .find(|clip| clip.clip_id == clip_id)
            .ok_or(DeliveryError::ClipNotFound)?;
        if clip.status == ClipDeliveryStatus::Delivered {
            return Err(DeliveryError::AlreadyDelivered);
        }
        clip.status = ClipDeliveryStatus::Delivered;
        Ok(())
    }

    pub fn is_complete(&self) -> bool {
        self.clips.iter().all(|clip| clip.status == ClipDeliveryStatus::Delivered)
    }
}

fn valid_identifier(value: &str) -> bool {
    !value.is_empty() &&
        value.len() <= 96 &&
        value.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) &&
        !value.starts_with('.')
}

fn valid_filename(value: &str) -> bool {
    value.len() <= 120 &&
        value.ends_with(".mp4") &&
        !value.starts_with('.') &&
        value.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) &&
        !value.contains("..")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_manifest() -> ClipDeliveryManifest {
        ClipDeliveryManifest::new("job-001", vec![
            ClipDeliveryItem {
                clip_id: "clip-001".into(),
                title: "Opening highlight".into(),
                filename: "viralcut-clip-001.mp4".into(),
                artifact_reference: "artifact:clip-001".into(),
                duration_ms: 30_000,
                width: 1080,
                height: 1920,
                status: ClipDeliveryStatus::Ready,
            },
            ClipDeliveryItem {
                clip_id: "clip-002".into(),
                title: "Second highlight".into(),
                filename: "viralcut-clip-002.mp4".into(),
                artifact_reference: "artifact:clip-002".into(),
                duration_ms: 45_000,
                width: 1080,
                height: 1920,
                status: ClipDeliveryStatus::Ready,
            },
        ]).unwrap()
    }

    #[test]
    fn manifest_tracks_individual_clip_delivery() {
        let mut manifest = sample_manifest();
        assert_eq!(manifest.ready_clips().count(), 2);
        assert!(!manifest.is_complete());
        manifest.mark_delivered("clip-001").unwrap();
        assert_eq!(manifest.delivered_clips().count(), 1);
        assert_eq!(manifest.ready_clips().count(), 1);
        assert!(!manifest.is_complete());
        manifest.mark_delivered("clip-002").unwrap();
        assert!(manifest.is_complete());
    }

    #[test]
    fn rejects_path_traversal_and_duplicate_names() {
        let mut manifest = sample_manifest();
        manifest.clips[0].filename = "../outside.mp4".into();
        assert_eq!(
            ClipDeliveryManifest::new("job-001", manifest.clips.clone()).unwrap_err(),
            DeliveryError::InvalidFilename,
        );

        let mut duplicate = sample_manifest();
        duplicate.clips[1].filename = duplicate.clips[0].filename.clone();
        assert_eq!(
            ClipDeliveryManifest::new("job-001", duplicate.clips).unwrap_err(),
            DeliveryError::DuplicateFilename,
        );
    }

    #[test]
    fn rejects_missing_or_already_delivered_clips() {
        let mut manifest = sample_manifest();
        assert_eq!(manifest.mark_delivered("unknown"), Err(DeliveryError::ClipNotFound));
        manifest.mark_delivered("clip-001").unwrap();
        assert_eq!(manifest.mark_delivered("clip-001"), Err(DeliveryError::AlreadyDelivered));
    }
}
