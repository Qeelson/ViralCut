//! Local-only delivery manifest for completed ViralCut clips.
//!
//! The manifest describes independently exportable clips. It does not upload,
//! publish, or copy files. A platform host must verify a completed local artifact
//! before marking an item delivered.

use std::collections::BTreeSet;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Seek, Write};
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



/// Result of structural MP4 container validation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Mp4IntegrityReport {
    pub file_size_bytes: u64,
    pub top_level_box_count: usize,
    pub has_file_type_box: bool,
    pub has_movie_box: bool,
    pub has_media_data_box: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mp4IntegrityError {
    Io(String),
    EmptyFile,
    TruncatedBox,
    InvalidBoxSize,
    MissingFileTypeBox,
    MissingMovieBox,
    MissingMediaDataBox,
}

/// Verify MP4 top-level ISO-BMFF box boundaries and required ftyp/moov/mdat
/// boxes without loading the full video into memory. This is structural
/// container validation, not a full codec decode or A/V playback test.
pub fn verify_mp4_integrity(path: &Path) -> Result<Mp4IntegrityReport, Mp4IntegrityError> {
    let mut file = fs::File::open(path).map_err(|error| Mp4IntegrityError::Io(error.to_string()))?;
    let file_size = file.metadata().map_err(|error| Mp4IntegrityError::Io(error.to_string()))?.len();
    if file_size == 0 { return Err(Mp4IntegrityError::EmptyFile); }
    let mut offset = 0_u64;
    let mut count = 0_usize;
    let mut has_ftyp = false;
    let mut has_moov = false;
    let mut has_mdat = false;
    while offset < file_size {
        if file_size - offset < 8 { return Err(Mp4IntegrityError::TruncatedBox); }
        let mut header = [0_u8; 8];
        file.read_exact(&mut header).map_err(|_| Mp4IntegrityError::TruncatedBox)?;
        let size32 = u32::from_be_bytes([header[0], header[1], header[2], header[3]]);
        let box_type = &header[4..8];
        let (box_size, header_size) = if size32 == 1 {
            let mut extended = [0_u8; 8];
            file.read_exact(&mut extended).map_err(|_| Mp4IntegrityError::TruncatedBox)?;
            (u64::from_be_bytes(extended), 16_u64)
        } else if size32 == 0 {
            (file_size - offset, 8_u64)
        } else {
            (u64::from(size32), 8_u64)
        };
        if box_size < header_size || box_size > file_size - offset {
            return Err(Mp4IntegrityError::InvalidBoxSize);
        }
        has_ftyp |= box_type == b"ftyp";
        has_moov |= box_type == b"moov";
        has_mdat |= box_type == b"mdat";
        offset = offset.checked_add(box_size).ok_or(Mp4IntegrityError::InvalidBoxSize)?;
        file.seek(std::io::SeekFrom::Start(offset))
            .map_err(|error| Mp4IntegrityError::Io(error.to_string()))?;
        count += 1;
    }
    if !has_ftyp { return Err(Mp4IntegrityError::MissingFileTypeBox); }
    if !has_moov { return Err(Mp4IntegrityError::MissingMovieBox); }
    if !has_mdat { return Err(Mp4IntegrityError::MissingMediaDataBox); }
    Ok(Mp4IntegrityReport {
        file_size_bytes: file_size,
        top_level_box_count: count,
        has_file_type_box: has_ftyp,
        has_movie_box: has_moov,
        has_media_data_box: has_mdat,
    })
}

/// One successfully exported clip in the local delivery history.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportHistoryEntry {
    pub job_id: String,
    pub clip_id: String,
    pub title: String,
    pub filename: String,
    pub output_path: PathBuf,
    pub exported_at_unix_ms: u64,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExportHistoryError {
    Io(String),
    ClipNotFound,
    ClipNotDelivered,
    InvalidOutput,
    DuplicateEntry,
    InvalidRecord,
}

/// Append-only local export history. The file uses a small versioned,
/// tab-separated record format with hex-encoded UTF-8 fields so paths and titles
/// cannot break record boundaries. Hosts choose a private app data location.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExportHistory {
    pub entries: Vec<ExportHistoryEntry>,
}

impl ExportHistory {
    pub fn load(history_file: &Path) -> Result<Self, ExportHistoryError> {
        if !history_file.exists() { return Ok(Self::default()); }
        let contents = fs::read_to_string(history_file)
            .map_err(|error| ExportHistoryError::Io(error.to_string()))?;
        let mut history = Self::default();
        for line in contents.lines().filter(|line| !line.trim().is_empty()) {
            let fields: Vec<&str> = line.split('\t').collect();
            if fields.len() != 8 || fields[0] != "VCEXPORT1" {
                return Err(ExportHistoryError::InvalidRecord);
            }
            let exported_at_unix_ms = fields[1].parse().map_err(|_| ExportHistoryError::InvalidRecord)?;
            let file_size_bytes = fields[2].parse().map_err(|_| ExportHistoryError::InvalidRecord)?;
            let entry = ExportHistoryEntry {
                job_id: decode_history_field(fields[3])?,
                clip_id: decode_history_field(fields[4])?,
                title: decode_history_field(fields[5])?,
                filename: decode_history_field(fields[6])?,
                output_path: PathBuf::from(decode_history_field(fields[7])?),
                exported_at_unix_ms,
                file_size_bytes,
            };
            if !valid_identifier(&entry.job_id) || !valid_identifier(&entry.clip_id) ||
                !valid_filename(&entry.filename) || entry.title.trim().is_empty() ||
                entry.file_size_bytes == 0 {
                return Err(ExportHistoryError::InvalidRecord);
            }
            if history.entries.iter().any(|existing| existing.job_id == entry.job_id && existing.clip_id == entry.clip_id) {
                return Err(ExportHistoryError::DuplicateEntry);
            }
            history.entries.push(entry);
        }
        Ok(history)
    }

    /// Record only a clip already marked Delivered whose exported file still
    /// exists and is non-empty. Timestamp is supplied by the host for testability.
    pub fn record_delivered_clip(
        &mut self,
        manifest: &ClipDeliveryManifest,
        clip_id: &str,
        output_path: &Path,
        exported_at_unix_ms: u64,
    ) -> Result<(), ExportHistoryError> {
        let clip = manifest.clips.iter().find(|clip| clip.clip_id == clip_id)
            .ok_or(ExportHistoryError::ClipNotFound)?;
        if clip.status != ClipDeliveryStatus::Delivered {
            return Err(ExportHistoryError::ClipNotDelivered);
        }
        if self.entries.iter().any(|entry| entry.job_id == manifest.job_id && entry.clip_id == clip_id) {
            return Err(ExportHistoryError::DuplicateEntry);
        }
        let canonical = output_path.canonicalize().map_err(|error| ExportHistoryError::Io(error.to_string()))?;
        let metadata = fs::metadata(&canonical).map_err(|error| ExportHistoryError::Io(error.to_string()))?;
        if !metadata.is_file() || metadata.len() == 0 ||
            canonical.file_name().and_then(|name| name.to_str()) != Some(clip.filename.as_str()) {
            return Err(ExportHistoryError::InvalidOutput);
        }
        self.entries.push(ExportHistoryEntry {
            job_id: manifest.job_id.clone(),
            clip_id: clip.clip_id.clone(),
            title: clip.title.clone(),
            filename: clip.filename.clone(),
            output_path: canonical,
            exported_at_unix_ms,
            file_size_bytes: metadata.len(),
        });
        Ok(())
    }

    /// Persist the complete snapshot through a synced temporary file and
    /// create-if-absent publication. Existing history is replaced atomically
    /// where the host filesystem supports same-directory rename semantics.
    pub fn save(&self, history_file: &Path) -> Result<(), ExportHistoryError> {
        let parent = history_file.parent().ok_or(ExportHistoryError::InvalidOutput)?;
        if !parent.is_dir() { return Err(ExportHistoryError::InvalidOutput); }
        let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| ExportHistoryError::InvalidOutput)?.as_nanos();
        let staging = parent.join(format!(".viralcut-history-{}-{nonce}.partial", std::process::id()));
        let result = (|| -> Result<(), ExportHistoryError> {
            let mut file = OpenOptions::new().write(true).create_new(true).open(&staging)
                .map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            for entry in &self.entries {
                let line = format!("VCEXPORT1\t{}\t{}\t{}\t{}\t{}\t{}\t{}\n",
                    entry.exported_at_unix_ms, entry.file_size_bytes,
                    encode_history_field(&entry.job_id), encode_history_field(&entry.clip_id),
                    encode_history_field(&entry.title), encode_history_field(&entry.filename),
                    encode_history_field(&entry.output_path.to_string_lossy()));
                file.write_all(line.as_bytes()).map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            }
            file.flush().map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            file.sync_all().map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            drop(file);
            if history_file.exists() {
                fs::rename(&staging, history_file).map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            } else {
                fs::hard_link(&staging, history_file).map_err(|error| ExportHistoryError::Io(error.to_string()))?;
                fs::remove_file(&staging).map_err(|error| ExportHistoryError::Io(error.to_string()))?;
            }
            Ok(())
        })();
        if result.is_err() { let _ = fs::remove_file(&staging); }
        result
    }

    pub fn newest_first(&self) -> Vec<&ExportHistoryEntry> {
        let mut entries: Vec<&ExportHistoryEntry> = self.entries.iter().collect();
        entries.sort_by(|a, b| b.exported_at_unix_ms.cmp(&a.exported_at_unix_ms));
        entries
    }
}

fn encode_history_field(value: &str) -> String {
    value.as_bytes().iter().map(|byte| format!("{byte:02x}")).collect()
}

fn decode_history_field(value: &str) -> Result<String, ExportHistoryError> {
    if value.len() % 2 != 0 { return Err(ExportHistoryError::InvalidRecord); }
    let bytes = (0..value.len()).step_by(2).map(|index| {
        u8::from_str_radix(&value[index..index + 2], 16).map_err(|_| ExportHistoryError::InvalidRecord)
    }).collect::<Result<Vec<_>, _>>()?;
    String::from_utf8(bytes).map_err(|_| ExportHistoryError::InvalidRecord)
}

/// Errors returned while creating safe, predictable delivery names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClipNamingError {
    InvalidSequence,
    InvalidJobId,
}

/// Suggest a stable MP4 filename from a one-based clip position and title.
/// The sequence keeps names unique and sortable; the slug is display-friendly
/// but never contains path separators or platform-specific punctuation.
pub fn suggest_clip_filename(title: &str, sequence_number: usize) -> Result<String, ClipNamingError> {
    if sequence_number == 0 { return Err(ClipNamingError::InvalidSequence); }
    let mut slug = String::new();
    let mut pending_separator = false;
    for character in title.chars() {
        if character.is_ascii_alphanumeric() {
            if pending_separator && !slug.is_empty() && slug.len() < 72 {
                slug.push('-');
            }
            pending_separator = false;
            if slug.len() < 72 { slug.push(character.to_ascii_lowercase()); }
        } else {
            pending_separator = true;
        }
        if slug.len() >= 72 { break; }
    }
    while slug.ends_with('-') { slug.pop(); }
    if slug.is_empty() { slug.push_str("clip"); }
    Ok(format!("viralcut-{sequence_number:03}-{slug}.mp4"))
}

/// Suggest one folder name for all exports belonging to a render job.
pub fn suggest_job_folder_name(job_id: &str) -> Result<String, ClipNamingError> {
    if !valid_identifier(job_id) { return Err(ClipNamingError::InvalidJobId); }
    Ok(format!("ViralCut-{job_id}"))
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

/// Platform-neutral notification description emitted when a render has
/// produced clips that are ready for local review and export.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipsReadyNotification {
    /// Stable key lets Android/desktop adapters avoid duplicate alerts.
    pub notification_id: String,
    pub title: String,
    pub body: String,
    /// App-internal destination; the host maps this to native navigation.
    pub destination: String,
    pub ready_clip_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotificationBuildError { InvalidJobId, NoReadyClips }

/// Build a local notification payload after the render job is confirmed
/// complete. The caller is responsible for checking job completion and
/// scheduling the native notification only when permission is granted.
/// No notification is produced if all clips have already been delivered.
pub fn build_clips_ready_notification(
    manifest: &ClipDeliveryManifest,
) -> Result<ClipsReadyNotification, NotificationBuildError> {
    if !valid_identifier(&manifest.job_id) { return Err(NotificationBuildError::InvalidJobId); }
    let ready_clip_count = manifest.ready_clips().count();
    if ready_clip_count == 0 { return Err(NotificationBuildError::NoReadyClips); }
    let noun = if ready_clip_count == 1 { "clip is" } else { "clips are" };
    Ok(ClipsReadyNotification {
        notification_id: format!("viralcut-clips-ready-{}", manifest.job_id),
        title: "Your ViralCut clips are ready".into(),
        body: format!("{ready_clip_count} {noun} ready to review and export."),
        destination: format!("viralcut://jobs/{}/clips", manifest.job_id),
        ready_clip_count,
    })
}

/// Validate and normalize a user-selected local output directory.
///
/// The native platform UI is responsible for presenting the folder picker and
/// obtaining user consent. This shared core function validates the returned
/// path, requires an existing directory, and confirms that it is writable.
/// It does not create directories or silently fall back to another location.
pub fn validate_output_directory(selected_path: &Path) -> Result<PathBuf, OutputDirectoryError> {
    let canonical = selected_path.canonicalize().map_err(OutputDirectoryError::Io)?;
    if !canonical.is_dir() { return Err(OutputDirectoryError::NotDirectory); }
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| OutputDirectoryError::ProbeFailed)?.as_nanos();
    let probe = canonical.join(format!(".viralcut-write-check-{}-{nonce}.tmp", std::process::id()));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&probe)
        .map_err(|error| if error.kind() == io::ErrorKind::PermissionDenied { OutputDirectoryError::NotWritable } else { OutputDirectoryError::Io(error) })?;
    file.write_all(b"ViralCut output folder check").map_err(OutputDirectoryError::Io)?;
    file.sync_all().map_err(OutputDirectoryError::Io)?;
    drop(file);
    fs::remove_file(&probe).map_err(|_| OutputDirectoryError::ProbeFailed)?;
    Ok(canonical)
}

#[derive(Debug)]
pub enum OutputDirectoryError {
    Io(io::Error),
    NotDirectory,
    NotWritable,
    ProbeFailed,
}

/// A local MP4 file to include in a ZIP archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClipArchiveInput { pub filename: String, pub source_file: PathBuf }

#[derive(Debug)]
pub enum ClipArchiveError {
    Io(io::Error), EmptySelection, TooManyFiles, InvalidFilename,
    DuplicateFilename, InvalidSource, EmptySource, FileTooLarge,
    ArchiveTooLarge, DestinationExists,
}

/// Package explicitly selected local MP4 files into a ZIP archive.
/// Entries use ZIP's store method to avoid mobile CPU and memory overhead.
/// Classic ZIP limits are enforced; ZIP64 is intentionally not emitted.
pub fn create_clip_archive(files: &[ClipArchiveInput], destination_file: &Path) -> Result<PathBuf, ClipArchiveError> {
    use std::io::Seek;
    if files.is_empty() { return Err(ClipArchiveError::EmptySelection); }
    if files.len() > u16::MAX as usize { return Err(ClipArchiveError::TooManyFiles); }
    let mut names = BTreeSet::new();
    let mut prepared = Vec::with_capacity(files.len());
    for file in files {
        if !valid_filename(&file.filename) { return Err(ClipArchiveError::InvalidFilename); }
        if !names.insert(file.filename.to_ascii_lowercase()) { return Err(ClipArchiveError::DuplicateFilename); }
        let source = file.source_file.canonicalize().map_err(ClipArchiveError::Io)?;
        if !source.is_file() { return Err(ClipArchiveError::InvalidSource); }
        let size = fs::metadata(&source).map_err(ClipArchiveError::Io)?.len();
        if size == 0 { return Err(ClipArchiveError::EmptySource); }
        if size > u32::MAX as u64 { return Err(ClipArchiveError::FileTooLarge); }
        prepared.push((file.filename.as_bytes().to_vec(), source, size));
    }
    let parent = destination_file.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let parent = parent.canonicalize().map_err(ClipArchiveError::Io)?;
    if !parent.is_dir() { return Err(ClipArchiveError::InvalidSource); }
    let name = destination_file.file_name().ok_or(ClipArchiveError::InvalidFilename)?;
    let final_path = parent.join(name);
    if final_path.exists() { return Err(ClipArchiveError::DestinationExists); }
    let nonce = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| ClipArchiveError::InvalidSource)?.as_nanos();
    let staging = parent.join(format!(".viralcut-archive-{}-{nonce}.partial", std::process::id()));
    let result = (|| -> Result<(), ClipArchiveError> {
        let mut output = OpenOptions::new().write(true).read(true).create_new(true).open(&staging).map_err(ClipArchiveError::Io)?;
        let mut entries: Vec<(Vec<u8>, u32, u32, u32)> = Vec::with_capacity(prepared.len());
        for (filename, source, size) in &prepared {
            let offset = output.stream_position().map_err(ClipArchiveError::Io)?;
            if offset > u32::MAX as u64 { return Err(ClipArchiveError::ArchiveTooLarge); }
            let mut input = fs::File::open(source).map_err(ClipArchiveError::Io)?;
            let mut crc = 0xffff_ffffu32; let mut counted = 0u64; let mut buffer = [0u8; 65536];
            loop {
                let count = input.read(&mut buffer).map_err(ClipArchiveError::Io)?;
                if count == 0 { break; }
                counted += count as u64;
                for byte in &buffer[..count] {
                    crc ^= *byte as u32;
                    for _ in 0..8 { crc = if crc & 1 == 1 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 }; }
                }
            }
            if counted != *size { return Err(ClipArchiveError::InvalidSource); }
            crc = !crc;
            write_zip_local_header(&mut output, filename, crc, *size as u32)?;
            let mut input = fs::File::open(source).map_err(ClipArchiveError::Io)?;
            let copied = io::copy(&mut input, &mut output).map_err(ClipArchiveError::Io)?;
            if copied != *size { return Err(ClipArchiveError::InvalidSource); }
            entries.push((filename.clone(), crc, *size as u32, offset as u32));
        }
        let central_offset = output.stream_position().map_err(ClipArchiveError::Io)?;
        for (filename, crc, size, offset) in &entries {
            write_zip_u32(&mut output, 0x02014b50)?;
            write_zip_u16(&mut output, 20)?; write_zip_u16(&mut output, 20)?;
            write_zip_u16(&mut output, 0)?; write_zip_u16(&mut output, 0)?;
            write_zip_u16(&mut output, 0)?; write_zip_u16(&mut output, 0x21)?;
            write_zip_u32(&mut output, *crc)?; write_zip_u32(&mut output, *size)?; write_zip_u32(&mut output, *size)?;
            write_zip_u16(&mut output, filename.len() as u16)?;
            write_zip_u16(&mut output, 0)?; write_zip_u16(&mut output, 0)?;
            write_zip_u16(&mut output, 0)?; write_zip_u16(&mut output, 0)?;
            write_zip_u32(&mut output, 0)?; write_zip_u32(&mut output, *offset)?;
            output.write_all(filename).map_err(ClipArchiveError::Io)?;
        }
        let central_end = output.stream_position().map_err(ClipArchiveError::Io)?;
        let central_size = central_end.checked_sub(central_offset).ok_or(ClipArchiveError::ArchiveTooLarge)?;
        if central_offset > u32::MAX as u64 || central_size > u32::MAX as u64 { return Err(ClipArchiveError::ArchiveTooLarge); }
        write_zip_u32(&mut output, 0x06054b50)?;
        write_zip_u16(&mut output, 0)?; write_zip_u16(&mut output, 0)?;
        write_zip_u16(&mut output, entries.len() as u16)?; write_zip_u16(&mut output, entries.len() as u16)?;
        write_zip_u32(&mut output, central_size as u32)?; write_zip_u32(&mut output, central_offset as u32)?; write_zip_u16(&mut output, 0)?;
        output.flush().map_err(ClipArchiveError::Io)?; output.sync_all().map_err(ClipArchiveError::Io)?;
        drop(output); Ok(())
    })();
    if let Err(error) = result { let _ = fs::remove_file(&staging); return Err(error); }
    if let Err(error) = fs::hard_link(&staging, &final_path) {
        let _ = fs::remove_file(&staging);
        return Err(if error.kind() == io::ErrorKind::AlreadyExists { ClipArchiveError::DestinationExists } else { ClipArchiveError::Io(error) });
    }
    if let Err(error) = fs::remove_file(&staging) { let _ = fs::remove_file(&final_path); return Err(ClipArchiveError::Io(error)); }
    let metadata = fs::metadata(&final_path).map_err(ClipArchiveError::Io)?;
    if !metadata.is_file() || metadata.len() == 0 { let _ = fs::remove_file(&final_path); return Err(ClipArchiveError::ArchiveTooLarge); }
    Ok(final_path)
}

fn write_zip_local_header(out: &mut fs::File, name: &[u8], crc: u32, size: u32) -> Result<(), ClipArchiveError> {
    write_zip_u32(out, 0x04034b50)?; write_zip_u16(out, 20)?; write_zip_u16(out, 0)?;
    write_zip_u16(out, 0)?; write_zip_u16(out, 0)?; write_zip_u16(out, 0x21)?;
    write_zip_u32(out, crc)?; write_zip_u32(out, size)?; write_zip_u32(out, size)?;
    write_zip_u16(out, name.len() as u16)?; write_zip_u16(out, 0)?;
    out.write_all(name).map_err(ClipArchiveError::Io)
}
fn write_zip_u16(out: &mut fs::File, value: u16) -> Result<(), ClipArchiveError> { out.write_all(&value.to_le_bytes()).map_err(ClipArchiveError::Io) }
fn write_zip_u32(out: &mut fs::File, value: u32) -> Result<(), ClipArchiveError> { out.write_all(&value.to_le_bytes()).map_err(ClipArchiveError::Io) }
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
    fn later_failure_does_not_remove_an_earlier_successful_export() {
        let r = root();
        let out = r.join("out");
        fs::create_dir_all(&out).unwrap();
        let successful_source = r.join("successful.mp4");
        fs::write(&successful_source, b"completed-clip-payload").unwrap();

        let mut m = manifest();
        let ids = vec!["bulk-1".into(), "bulk-2".into()];
        let report = export_selected_clips(&mut m, &ids, &out, |reference|
            if reference == "ref:1" {
                Ok(successful_source.clone())
            } else {
                Err("later artifact unavailable".into())
            }).unwrap();

        assert_eq!(report.succeeded(), 1);
        assert_eq!(report.failed(), 1);
        let saved = out.join("viralcut-bulk-1.mp4");
        assert_eq!(fs::read(&saved).unwrap(), b"completed-clip-payload");
        assert_eq!(m.delivered_clips().map(|clip| clip.clip_id.as_str()).collect::<Vec<_>>(), vec!["bulk-1"]);
        assert_eq!(m.ready_clips().map(|clip| clip.clip_id.as_str()).collect::<Vec<_>>(), vec!["bulk-2", "bulk-3"]);
        assert!(matches!(report.items[1].result, Err(DeliveryExportError::ArtifactResolutionFailed(_))));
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
#[cfg(test)]
mod archive_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn root() -> PathBuf {
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("viralcut-zip-{}-{n}", std::process::id()));
        fs::create_dir_all(&p).unwrap(); p
    }
    #[test]
    fn creates_zip_with_selected_mp4_entries() {
        let r = root(); let a = r.join("a.mp4"); let b = r.join("b.mp4");
        fs::write(&a, b"alpha").unwrap(); fs::write(&b, b"beta").unwrap();
        let result = create_clip_archive(&[
            ClipArchiveInput { filename: "clip-a.mp4".into(), source_file: a },
            ClipArchiveInput { filename: "clip-b.mp4".into(), source_file: b },
        ], &r.join("selected.zip")).unwrap();
        let bytes = fs::read(result).unwrap();
        assert!(bytes.windows(4).any(|w| w == [0x50,0x4b,0x03,0x04]));
        assert!(bytes.windows(4).any(|w| w == [0x50,0x4b,0x01,0x02]));
        assert!(bytes.windows(4).any(|w| w == [0x50,0x4b,0x05,0x06]));
        assert!(bytes.windows(10).any(|w| w == b"clip-a.mp4"));
        assert!(bytes.windows(10).any(|w| w == b"clip-b.mp4"));
        let _ = fs::remove_dir_all(r);
    }
    #[test]
    fn refuses_existing_archive_and_invalid_or_duplicate_entries() {
        let r = root(); let source = r.join("source.mp4"); fs::write(&source, b"data").unwrap();
        let archive = r.join("clips.zip"); fs::write(&archive, b"keep").unwrap();
        let item = ClipArchiveInput { filename: "clip.mp4".into(), source_file: source.clone() };
        assert!(matches!(create_clip_archive(&[item.clone()], &archive), Err(ClipArchiveError::DestinationExists)));
        assert_eq!(fs::read(&archive).unwrap(), b"keep");
        assert!(matches!(create_clip_archive(&[ClipArchiveInput { filename: "../bad.mp4".into(), source_file: source.clone() }], &r.join("bad.zip")), Err(ClipArchiveError::InvalidFilename)));
        assert!(matches!(create_clip_archive(&[item.clone(), item], &r.join("duplicate.zip")), Err(ClipArchiveError::DuplicateFilename)));
        let _ = fs::remove_dir_all(r);
    }
    #[test]
    fn rejects_empty_selection_and_empty_source() {
        let r = root();
        assert!(matches!(create_clip_archive(&[], &r.join("empty.zip")), Err(ClipArchiveError::EmptySelection)));
        let source = r.join("empty.mp4"); fs::write(&source, b"").unwrap();
        let item = ClipArchiveInput { filename: "empty.mp4".into(), source_file: source };
        assert!(matches!(create_clip_archive(&[item], &r.join("empty-source.zip")), Err(ClipArchiveError::EmptySource)));
        let _ = fs::remove_dir_all(r);
    }
}
#[cfg(test)]
mod output_directory_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn root() -> PathBuf {
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let p = std::env::temp_dir().join(format!("viralcut-output-{}-{n}", std::process::id()));
        fs::create_dir_all(&p).unwrap(); p
    }
    #[test]
    fn validates_and_returns_canonical_selected_directory() {
        let r = root(); let nested = r.join("chosen"); fs::create_dir_all(&nested).unwrap();
        let selected = nested.join("..");
        let normalized = validate_output_directory(&selected).unwrap();
        assert_eq!(normalized, r.canonicalize().unwrap());
        assert_eq!(fs::read_dir(&r).unwrap().count(), 1);
        let _ = fs::remove_dir_all(r);
    }
    #[test]
    fn rejects_missing_paths_and_files_without_creating_fallbacks() {
        let r = root(); let file = r.join("not-a-folder.txt"); fs::write(&file, b"keep").unwrap();
        assert!(matches!(validate_output_directory(&file), Err(OutputDirectoryError::NotDirectory)));
        assert!(validate_output_directory(&r.join("missing")).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"keep");
        let _ = fs::remove_dir_all(r);
    }
}
#[cfg(test)]
mod clip_naming_tests {
    use super::*;

    #[test]
    fn creates_readable_sorted_names_from_titles() {
        assert_eq!(suggest_clip_filename("Opening Highlight!", 1).unwrap(), "viralcut-001-opening-highlight.mp4");
        assert_eq!(suggest_clip_filename("Final point: 2x impact", 12).unwrap(), "viralcut-012-final-point-2x-impact.mp4");
    }

    #[test]
    fn strips_unsafe_characters_and_handles_titles_without_ascii_letters() {
        let name = suggest_clip_filename("../../🔥", 3).unwrap();
        assert_eq!(name, "viralcut-003-clip.mp4");
        assert!(valid_filename(&name));
        assert!(!name.contains('/'));
        assert!(!name.contains('\\'));
    }

    #[test]
    fn caps_slug_length_and_rejects_zero_sequence() {
        let title = "A".repeat(200);
        let name = suggest_clip_filename(&title, 1).unwrap();
        assert!(name.len() <= 120);
        assert_eq!(suggest_clip_filename("Clip", 0), Err(ClipNamingError::InvalidSequence));
    }

    #[test]
    fn creates_one_safe_folder_name_per_job() {
        assert_eq!(suggest_job_folder_name("job-2026-12").unwrap(), "ViralCut-job-2026-12");
        assert_eq!(suggest_job_folder_name("../escape"), Err(ClipNamingError::InvalidJobId));
    }
}



#[cfg(test)]
mod mp4_integrity_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn root() -> PathBuf {
        let n = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("viralcut-mp4-check-{}-{n}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn box_bytes(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&((payload.len() + 8) as u32).to_be_bytes());
        bytes.extend_from_slice(kind);
        bytes.extend_from_slice(payload);
        bytes
    }

    #[test]
    fn accepts_complete_mp4_box_structure() {
        let root = root();
        let path = root.join("valid.mp4");
        let mut bytes = Vec::new();
        bytes.extend(box_bytes(b"ftyp", b"isom\0\0\x02\0isom"));
        bytes.extend(box_bytes(b"mdat", b"sample-media-payload"));
        bytes.extend(box_bytes(b"moov", b"minimal-movie-metadata"));
        fs::write(&path, &bytes).unwrap();
        let report = verify_mp4_integrity(&path).unwrap();
        assert_eq!(report.file_size_bytes, bytes.len() as u64);
        assert_eq!(report.top_level_box_count, 3);
        assert!(report.has_file_type_box && report.has_movie_box && report.has_media_data_box);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_empty_truncated_and_out_of_bounds_boxes() {
        let root = root();
        let empty = root.join("empty.mp4");
        fs::write(&empty, b"").unwrap();
        assert_eq!(verify_mp4_integrity(&empty), Err(Mp4IntegrityError::EmptyFile));
        let truncated = root.join("truncated.mp4");
        fs::write(&truncated, b"\0\0\0\x10ftyp").unwrap();
        assert_eq!(verify_mp4_integrity(&truncated), Err(Mp4IntegrityError::InvalidBoxSize));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_missing_required_movie_or_media_boxes() {
        let root = root();
        let path = root.join("missing-moov.mp4");
        let mut bytes = box_bytes(b"ftyp", b"isom0000");
        bytes.extend(box_bytes(b"mdat", b"payload"));
        fs::write(&path, bytes).unwrap();
        assert_eq!(verify_mp4_integrity(&path), Err(Mp4IntegrityError::MissingMovieBox));
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod export_history_tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn root() -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("viralcut-history-{}-{nonce}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn delivered_manifest() -> ClipDeliveryManifest {
        let mut manifest = ClipDeliveryManifest::new("history-job", vec![ClipDeliveryItem {
            clip_id: "history-clip".into(), title: "A highlight: 50%".into(),
            filename: "viralcut-001-highlight.mp4".into(), artifact_reference: "artifact:history".into(),
            duration_ms: 20_000, width: 1080, height: 1920, status: ClipDeliveryStatus::Ready,
        }]).unwrap();
        manifest.mark_delivered("history-clip").unwrap();
        manifest
    }

    #[test]
    fn records_and_reloads_successful_export_history() {
        let root = root();
        let output = root.join("viralcut-001-highlight.mp4");
        fs::write(&output, b"completed mp4 bytes").unwrap();
        let history_file = root.join("history.vch");
        let mut history = ExportHistory::default();
        history.record_delivered_clip(&delivered_manifest(), "history-clip", &output, 123456).unwrap();
        history.save(&history_file).unwrap();
        let loaded = ExportHistory::load(&history_file).unwrap();
        assert_eq!(loaded.entries.len(), 1);
        assert_eq!(loaded.entries[0].title, "A highlight: 50%");
        assert_eq!(loaded.entries[0].file_size_bytes, 19);
        assert_eq!(loaded.newest_first()[0].exported_at_unix_ms, 123456);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn refuses_to_record_clip_that_is_not_delivered_or_missing() {
        let root = root();
        let output = root.join("viralcut-001-highlight.mp4");
        fs::write(&output, b"bytes").unwrap();
        let mut manifest = delivered_manifest();
        manifest.clips[0].status = ClipDeliveryStatus::Ready;
        let mut history = ExportHistory::default();
        assert_eq!(history.record_delivered_clip(&manifest, "history-clip", &output, 1), Err(ExportHistoryError::ClipNotDelivered));
        assert_eq!(history.record_delivered_clip(&manifest, "missing", &output, 1), Err(ExportHistoryError::ClipNotFound));
        assert!(history.entries.is_empty());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_duplicate_history_entries_and_invalid_records() {
        let root = root();
        let output = root.join("viralcut-001-highlight.mp4");
        fs::write(&output, b"bytes").unwrap();
        let manifest = delivered_manifest();
        let mut history = ExportHistory::default();
        history.record_delivered_clip(&manifest, "history-clip", &output, 1).unwrap();
        assert_eq!(history.record_delivered_clip(&manifest, "history-clip", &output, 2), Err(ExportHistoryError::DuplicateEntry));
        let malformed = root.join("bad.vch");
        fs::write(&malformed, "not-a-history-record\n").unwrap();
        assert_eq!(ExportHistory::load(&malformed), Err(ExportHistoryError::InvalidRecord));
        let _ = fs::remove_dir_all(root);
    }
}

#[cfg(test)]
mod clips_ready_notification_tests {
    use super::*;
    fn manifest_with_statuses(statuses: &[ClipDeliveryStatus]) -> ClipDeliveryManifest {
        let mut manifest = ClipDeliveryManifest::new("job-notify-01", statuses.iter().enumerate().map(|(index, status)| ClipDeliveryItem {
            clip_id: format!("notify-{}", index), title: format!("Clip {index}"),
            filename: format!("viralcut-notify-{index}.mp4"), artifact_reference: format!("artifact:{index}"),
            duration_ms: 15_000, width: 1080, height: 1920, status: ClipDeliveryStatus::Ready,
        }).collect()).unwrap();
        // New manifests only accept ready clips; apply delivery states afterwards.
        for (clip, status) in manifest.clips.iter_mut().zip(statuses) { clip.status = status.clone(); }
        manifest
    }
    #[test]
    fn creates_stable_notification_for_ready_clips() {
        let manifest = manifest_with_statuses(&[ClipDeliveryStatus::Ready, ClipDeliveryStatus::Ready, ClipDeliveryStatus::Delivered]);
        let notification = build_clips_ready_notification(&manifest).unwrap();
        assert_eq!(notification.notification_id, "viralcut-clips-ready-job-notify-01");
        assert_eq!(notification.ready_clip_count, 2);
        assert_eq!(notification.body, "2 clips are ready to review and export.");
        assert_eq!(notification.destination, "viralcut://jobs/job-notify-01/clips");
        assert_eq!(notification, build_clips_ready_notification(&manifest).unwrap());
    }
    #[test]
    fn uses_singular_wording_for_one_ready_clip() {
        let manifest = manifest_with_statuses(&[ClipDeliveryStatus::Ready]);
        assert_eq!(build_clips_ready_notification(&manifest).unwrap().body, "1 clip is ready to review and export.");
    }
    #[test]
    fn does_not_notify_when_every_clip_is_delivered() {
        let manifest = manifest_with_statuses(&[ClipDeliveryStatus::Delivered]);
        assert_eq!(build_clips_ready_notification(&manifest).unwrap_err(), NotificationBuildError::NoReadyClips);
    }
}