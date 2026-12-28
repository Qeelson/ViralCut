//! Local-only delivery manifest for completed ViralCut clips.
//!
//! The manifest describes independently exportable clips. It does not upload,
//! publish, or copy files. A platform host must verify a completed local artifact
//! before marking an item delivered.

use std::collections::BTreeSet;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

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


/// Export one ready clip to an existing user-selected directory.
///
/// The host must resolve the opaque artifact reference to a private local source
/// path before calling this function. A staging file is copied and synced first;
/// the final filename appears only after the copy is complete. Existing files
/// are never overwritten. The manifest changes to Delivered only after validation.
pub fn export_clip_to_directory(
    manifest: &mut ClipDeliveryManifest,
    clip_id: &str,
    source_file: &Path,
    destination_directory: &Path,
) -> Result<PathBuf, DeliveryExportError> {
    let clip = manifest.clips.iter()
        .find(|clip| clip.clip_id == clip_id)
        .ok_or(DeliveryExportError::Manifest(DeliveryError::ClipNotFound))?;
    if clip.status == ClipDeliveryStatus::Delivered {
        return Err(DeliveryExportError::Manifest(DeliveryError::AlreadyDelivered));
    }

    let source = source_file.canonicalize().map_err(DeliveryExportError::Io)?;
    let destination = destination_directory.canonicalize().map_err(DeliveryExportError::Io)?;
    if !source.is_file() || !destination.is_dir() {
        return Err(DeliveryExportError::InvalidSourceOrDestination);
    }
    let source_meta = fs::metadata(&source).map_err(DeliveryExportError::Io)?;
    if source_meta.len() == 0 {
        return Err(DeliveryExportError::EmptySource);
    }

    let final_path = destination.join(&clip.filename);
    if final_path.exists() {
        return Err(DeliveryExportError::DestinationExists);
    }
    let staging_path = destination.join(format!(".viralcut-{}-{}.partial", clip.clip_id, std::process::id()));
    let mut input = fs::File::open(&source).map_err(DeliveryExportError::Io)?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&staging_path)
        .map_err(DeliveryExportError::Io)?;

    let copy_result = (|| -> Result<(), DeliveryExportError> {
        let copied = io::copy(&mut input, &mut output).map_err(DeliveryExportError::Io)?;
        output.flush().map_err(DeliveryExportError::Io)?;
        output.sync_all().map_err(DeliveryExportError::Io)?;
        if copied == 0 || copied != source_meta.len() {
            return Err(DeliveryExportError::CopyVerificationFailed);
        }
        drop(output);
        // hard_link is an atomic create-if-absent operation on the same
        // directory/filesystem, unlike rename which may overwrite on Unix.
        fs::hard_link(&staging_path, &final_path).map_err(|error| {
            if error.kind() == io::ErrorKind::AlreadyExists {
                DeliveryExportError::DestinationExists
            } else {
                DeliveryExportError::Io(error)
            }
        })?;
        if let Err(error) = fs::remove_file(&staging_path) {
            let _ = fs::remove_file(&final_path);
            return Err(DeliveryExportError::Io(error));
        }
        let final_meta = fs::metadata(&final_path).map_err(DeliveryExportError::Io)?;
        if !final_meta.is_file() || final_meta.len() != source_meta.len() {
            let _ = fs::remove_file(&final_path);
            return Err(DeliveryExportError::CopyVerificationFailed);
        }
        Ok(())
    })();

    if copy_result.is_err() {
        let _ = fs::remove_file(&staging_path);
        return copy_result.map(|_| final_path);
    }

    manifest.mark_delivered(clip_id).map_err(DeliveryExportError::Manifest)?;
    Ok(final_path)
}

/// Outcome for one requested clip in a bulk export. A failed item does not
/// prevent later selected clips from being attempted.
#[derive(Debug)]
pub struct BulkExportItemResult {
    pub clip_id: String,
    pub result: Result<PathBuf, DeliveryExportError>,
}

/// Ordered results for an explicit user selection.
#[derive(Debug)]
pub struct BulkExportReport { pub items: Vec<BulkExportItemResult> }

impl BulkExportReport {
    pub fn succeeded(&self) -> usize { self.items.iter().filter(|item| item.result.is_ok()).count() }
    pub fn failed(&self) -> usize { self.items.len() - self.succeeded() }
    pub fn is_complete(&self) -> bool { self.failed() == 0 }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BulkExportError { EmptySelection, DuplicateSelection }

/// Export only explicitly selected clips, preserving selection order.
/// Selection shape is validated before filesystem writes. Per-item failures
/// are recorded and do not stop later selected clips.
pub fn export_selected_clips<F>(
    manifest: &mut ClipDeliveryManifest,
    selected_clip_ids: &[String],
    destination_directory: &Path,
    mut resolve_artifact: F,
) -> Result<BulkExportReport, BulkExportError>
where F: FnMut(&str) -> Result<PathBuf, String>,
{
    if selected_clip_ids.is_empty() { return Err(BulkExportError::EmptySelection); }
    let mut seen = BTreeSet::new();
    if selected_clip_ids.iter().any(|id| !seen.insert(id.as_str())) {
        return Err(BulkExportError::DuplicateSelection);
    }
    let mut items = Vec::with_capacity(selected_clip_ids.len());
    for clip_id in selected_clip_ids {
        let reference = manifest.clips.iter().find(|clip| clip.clip_id == *clip_id)
            .map(|clip| clip.artifact_reference.clone());
        let result = match reference {
            None => Err(DeliveryExportError::Manifest(DeliveryError::ClipNotFound)),
            Some(reference) => match resolve_artifact(&reference) {
                Ok(source) => export_clip_to_directory(manifest, clip_id, &source, destination_directory),
                Err(message) => Err(DeliveryExportError::ArtifactResolutionFailed(message)),
            },
        };
        items.push(BulkExportItemResult { clip_id: clip_id.clone(), result });
    }
    Ok(BulkExportReport { items })
}
#[derive(Debug)]
pub enum DeliveryExportError {
    Io(io::Error),
    Manifest(DeliveryError),
    InvalidSourceOrDestination,
    EmptySource,
    DestinationExists,
    CopyVerificationFailed,
    ArtifactResolutionFailed(String),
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


#[cfg(test)]
mod export_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root() -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("viralcut-export-{}-{nonce}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn manifest() -> ClipDeliveryManifest {
        ClipDeliveryManifest::new("job-export", vec![ClipDeliveryItem {
            clip_id: "clip-export".into(),
            title: "Export test".into(),
            filename: "viralcut-clip-export.mp4".into(),
            artifact_reference: "artifact:clip-export".into(),
            duration_ms: 12_000,
            width: 1080,
            height: 1920,
            status: ClipDeliveryStatus::Ready,
        }]).unwrap()
    }

    #[test]
    fn exports_one_clip_and_marks_it_delivered_after_verification() {
        let root = temp_root();
        let source = root.join("private-source.mp4");
        let destination = root.join("downloads");
        fs::create_dir_all(&destination).unwrap();
        fs::write(&source, b"verified-media-payload").unwrap();

        let mut manifest = manifest();
        let output = export_clip_to_directory(&mut manifest, "clip-export", &source, &destination).unwrap();
        assert_eq!(fs::read(&output).unwrap(), b"verified-media-payload");
        assert_eq!(manifest.delivered_clips().count(), 1);
        assert!(manifest.is_complete());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn refuses_to_overwrite_existing_destination_and_keeps_clip_ready() {
        let root = temp_root();
        let source = root.join("private-source.mp4");
        let destination = root.join("downloads");
        fs::create_dir_all(&destination).unwrap();
        fs::write(&source, b"source-payload").unwrap();
        let target = destination.join("viralcut-clip-export.mp4");
        fs::write(&target, b"user-file").unwrap();

        let mut manifest = manifest();
        let result = export_clip_to_directory(&mut manifest, "clip-export", &source, &destination);
        assert!(matches!(result, Err(DeliveryExportError::DestinationExists)));
        assert_eq!(fs::read(&target).unwrap(), b"user-file");
        assert_eq!(manifest.ready_clips().count(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_empty_source_without_marking_clip_delivered() {
        let root = temp_root();
        let source = root.join("empty.mp4");
        let destination = root.join("downloads");
        fs::create_dir_all(&destination).unwrap();
        fs::write(&source, b"").unwrap();

        let mut manifest = manifest();
        assert!(matches!(
            export_clip_to_directory(&mut manifest, "clip-export", &source, &destination),
            Err(DeliveryExportError::EmptySource)
        ));
        assert_eq!(manifest.ready_clips().count(), 1);
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod bulk_export_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn root() -> PathBuf {
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("viralcut-bulk-{}-{n}", std::process::id()));
        fs::create_dir_all(&p).unwrap(); p
    }
    fn manifest() -> ClipDeliveryManifest {
        ClipDeliveryManifest::new("job-bulk", (1..=3).map(|n| ClipDeliveryItem {
            clip_id: format!("bulk-{n}"), title: format!("Clip {n}"),
            filename: format!("viralcut-bulk-{n}.mp4"), artifact_reference: format!("ref:{n}"),
            duration_ms: 10000, width: 1080, height: 1920, status: ClipDeliveryStatus::Ready,
        }).collect()).unwrap()
    }
    #[test]
    fn exports_only_selection_and_preserves_order() {
        let r = root(); let out = r.join("out"); fs::create_dir_all(&out).unwrap();
        let a = r.join("a.mp4"); let b = r.join("b.mp4");
        fs::write(&a, b"A").unwrap(); fs::write(&b, b"B").unwrap();
        let mut m = manifest(); let ids = vec!["bulk-2".into(), "bulk-1".into()];
        let report = export_selected_clips(&mut m, &ids, &out, |reference| match reference {
            "ref:1" => Ok(a.clone()), "ref:2" => Ok(b.clone()), _ => Err("unexpected".into()),
        }).unwrap();
        assert_eq!(report.succeeded(), 2); assert!(report.is_complete());
        assert_eq!(report.items[0].clip_id, "bulk-2");
        assert_eq!(m.ready_clips().map(|c| c.clip_id.as_str()).collect::<Vec<_>>(), vec!["bulk-3"]);
        assert_eq!(fs::read(out.join("viralcut-bulk-1.mp4")).unwrap(), b"A");
        let _ = fs::remove_dir_all(r);
    }
    #[test]
    fn failed_item_does_not_block_later_export() {
        let r = root(); let out = r.join("out"); fs::create_dir_all(&out).unwrap();
        let source = r.join("source.mp4"); fs::write(&source, b"valid").unwrap();
        let mut m = manifest(); let ids = vec!["bulk-1".into(), "bulk-2".into()];
        let report = export_selected_clips(&mut m, &ids, &out, |reference|
            if reference == "ref:1" { Err("unavailable".into()) } else { Ok(source.clone()) }).unwrap();
        assert_eq!(report.succeeded(), 1); assert_eq!(report.failed(), 1);
        assert!(matches!(report.items[0].result, Err(DeliveryExportError::ArtifactResolutionFailed(_))));
        assert!(report.items[1].result.is_ok());
        assert_eq!(m.ready_clips().map(|c| c.clip_id.as_str()).collect::<Vec<_>>(), vec!["bulk-1", "bulk-3"]);
        let _ = fs::remove_dir_all(r);
    }
    #[test]
    fn rejects_empty_and_duplicate_selection_before_writing() {
        let r = root(); let out = r.join("out"); fs::create_dir_all(&out).unwrap(); let mut m = manifest();
        let empty: Vec<String> = vec![];
        assert_eq!(export_selected_clips(&mut m, &empty, &out, |_| unreachable!()).unwrap_err(), BulkExportError::EmptySelection);
        let dup = vec!["bulk-1".into(), "bulk-1".into()];
        assert_eq!(export_selected_clips(&mut m, &dup, &out, |_| unreachable!()).unwrap_err(), BulkExportError::DuplicateSelection);
        assert_eq!(m.ready_clips().count(), 3); assert_eq!(fs::read_dir(&out).unwrap().count(), 0);
        let _ = fs::remove_dir_all(r);
    }
}