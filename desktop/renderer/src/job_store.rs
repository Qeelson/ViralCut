//! Durable, dependency-free desktop job queue and checkpoint store.
//!
//! Records are stored in an app-private directory. Updates use write + fsync +
//! atomic rename so a process crash cannot expose a half-written job record.
//! A single application process owns this store; cross-process locking is a
//! responsibility of the desktop host and is intentionally not implied here.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static TEMP_COUNTER: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesktopJobStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl DesktopJobStatus {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    fn parse(value: &str) -> Result<Self, StoreError> {
        match value {
            "queued" => Ok(Self::Queued),
            "running" => Ok(Self::Running),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(StoreError::CorruptRecord("Unknown job status.")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopJobRecord {
    pub job_id: String,
    pub source_fingerprint: String,
    pub render_plan_fingerprint: String,
    pub status: DesktopJobStatus,
    pub attempt: u64,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
    pub checkpoint: Option<DesktopJobCheckpoint>,
    pub output_artifact_references: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopJobCheckpoint {
    pub stage: String,
    pub completed_units: u64,
    pub total_units: u64,
    /// Opaque app-managed artifact identifiers, never filesystem paths.
    pub committed_output_references: Vec<String>,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopResumePoint {
    pub next_unit: u64,
    pub committed_output_references: Vec<String>,
    pub complete: bool,
}

#[derive(Debug)]
pub enum StoreError {
    Io(std::io::Error),
    Invalid(&'static str),
    NotFound,
    InvalidState(&'static str),
    CorruptRecord(&'static str),
}

impl From<std::io::Error> for StoreError {
    fn from(value: std::io::Error) -> Self { Self::Io(value) }
}

pub struct DesktopRenderJobStore {
    root: PathBuf,
    lock: Mutex<()>,
}

impl DesktopRenderJobStore {
    /// The caller must supply the OS-appropriate private application-data directory.
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let root = root.into();
        fs::create_dir_all(&root)?;
        if !root.is_dir() {
            return Err(StoreError::Invalid("Job store path is not a directory."));
        }
        Ok(Self { root, lock: Mutex::new(()) })
    }

    /// Idempotent by job ID. Reusing an ID with different source/plan identity is rejected.
    pub fn enqueue(
        &self,
        job_id: &str,
        source_fingerprint: &str,
        render_plan_fingerprint: &str,
        now_ms: u64,
    ) -> Result<bool, StoreError> {
        validate_job_id(job_id)?;
        validate_fingerprint(source_fingerprint)?;
        validate_fingerprint(render_plan_fingerprint)?;
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let path = self.record_path(job_id);
        if path.exists() {
            let existing = self.read_record(&path)?;
            if existing.source_fingerprint != source_fingerprint ||
                existing.render_plan_fingerprint != render_plan_fingerprint {
                return Err(StoreError::Invalid("Job ID already exists with different source or render plan."));
            }
            return Ok(false);
        }
        let record = DesktopJobRecord {
            job_id: job_id.to_owned(),
            source_fingerprint: source_fingerprint.to_owned(),
            render_plan_fingerprint: render_plan_fingerprint.to_owned(),
            status: DesktopJobStatus::Queued,
            attempt: 0,
            created_at_ms: now_ms,
            updated_at_ms: now_ms,
            checkpoint: None,
            output_artifact_references: Vec::new(),
        };
        self.write_record(&record)?;
        Ok(true)
    }

    pub fn get(&self, job_id: &str) -> Result<DesktopJobRecord, StoreError> {
        validate_job_id(job_id)?;
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        self.read_record(&self.record_path(job_id))
    }

    pub fn list(&self) -> Result<Vec<DesktopJobRecord>, StoreError> {
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut records = Vec::new();
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|v| v.to_str()) == Some("vjob") {
                records.push(self.read_record(&path)?);
            }
        }
        records.sort_by_key(|record| (record.created_at_ms, record.job_id.clone()));
        Ok(records)
    }

    /// Atomically claim a queued/paused job. A second claim cannot succeed.
    pub fn claim(&self, job_id: &str, now_ms: u64) -> Result<DesktopJobRecord, StoreError> {
        validate_job_id(job_id)?;
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut record = self.read_record(&self.record_path(job_id))?;
        if !matches!(record.status, DesktopJobStatus::Queued | DesktopJobStatus::Paused) {
            return Err(StoreError::InvalidState("Only queued or paused jobs can be claimed."));
        }
        record.status = DesktopJobStatus::Running;
        record.attempt = record.attempt.saturating_add(1);
        record.updated_at_ms = now_ms.max(record.updated_at_ms);
        self.write_record(&record)?;
        Ok(record)
    }

    /// Persist a safe work-unit boundary before acknowledging a pause.
    pub fn save_checkpoint(
        &self,
        job_id: &str,
        checkpoint: DesktopJobCheckpoint,
        next_status: DesktopJobStatus,
    ) -> Result<(), StoreError> {
        validate_job_id(job_id)?;
        validate_checkpoint(&checkpoint)?;
        if !matches!(next_status, DesktopJobStatus::Running | DesktopJobStatus::Paused | DesktopJobStatus::Failed | DesktopJobStatus::Cancelled) {
            return Err(StoreError::Invalid("Invalid checkpoint destination status."));
        }
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut record = self.read_record(&self.record_path(job_id))?;
        if !matches!(record.status, DesktopJobStatus::Running | DesktopJobStatus::Paused) {
            return Err(StoreError::InvalidState("Only a running or paused job can be checkpointed."));
        }
        if let Some(previous) = &record.checkpoint {
            if checkpoint.completed_units < previous.completed_units ||
                checkpoint.total_units != previous.total_units ||
                checkpoint.updated_at_ms < previous.updated_at_ms {
                return Err(StoreError::Invalid("Checkpoint progress, plan or timestamp regressed."));
            }
            if !checkpoint.committed_output_references.starts_with(&previous.committed_output_references) {
                return Err(StoreError::Invalid("Committed artifact history cannot be rewritten."));
            }
        }
        record.checkpoint = Some(checkpoint.clone());
        record.status = next_status;
        record.updated_at_ms = checkpoint.updated_at_ms.max(record.updated_at_ms);
        self.write_record(&record)
    }

    /// Revalidate fingerprints, work-unit count and all committed opaque artifact IDs before resuming.
    pub fn build_resume_point<F>(
        &self,
        job_id: &str,
        expected_source_fingerprint: &str,
        expected_plan_fingerprint: &str,
        expected_total_units: u64,
        artifact_is_valid: F,
    ) -> Result<DesktopResumePoint, StoreError>
    where
        F: Fn(&str) -> bool,
    {
        let record = self.get(job_id)?;
        if record.source_fingerprint != expected_source_fingerprint ||
            record.render_plan_fingerprint != expected_plan_fingerprint {
            return Err(StoreError::Invalid("Source or render plan changed; checkpoint is not reusable."));
        }
        let Some(checkpoint) = record.checkpoint else {
            return Ok(DesktopResumePoint { next_unit: 0, committed_output_references: Vec::new(), complete: false });
        };
        if checkpoint.total_units != expected_total_units {
            return Err(StoreError::Invalid("Render work-unit count changed; checkpoint is not reusable."));
        }
        for reference in &checkpoint.committed_output_references {
            if !artifact_is_valid(reference) {
                return Err(StoreError::Invalid("A committed output artifact is missing or invalid."));
            }
        }
        Ok(DesktopResumePoint {
            next_unit: checkpoint.completed_units,
            committed_output_references: checkpoint.committed_output_references,
            complete: checkpoint.completed_units == expected_total_units,
        })
    }

    /// Cancel a job that has not started, or one already paused at a safe boundary.
    /// Running jobs must use the coordinator's checkpointed cancellation path.
    pub fn cancel_queued_or_paused(&self, job_id: &str, now_ms: u64) -> Result<(), StoreError> {
        validate_job_id(job_id)?;
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut record = self.read_record(&self.record_path(job_id))?;
        if !matches!(record.status, DesktopJobStatus::Queued | DesktopJobStatus::Paused) {
            return Err(StoreError::InvalidState("Only a queued or paused job can be cancelled directly."));
        }
        record.status = DesktopJobStatus::Cancelled;
        record.updated_at_ms = now_ms.max(record.updated_at_ms);
        self.write_record(&record)
    }

    /// Mark a claimed job failed after resume validation or rendering fails.
    pub fn mark_failed(&self, job_id: &str, now_ms: u64) -> Result<(), StoreError> {
        validate_job_id(job_id)?;
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut record = self.read_record(&self.record_path(job_id))?;
        if !matches!(record.status, DesktopJobStatus::Running | DesktopJobStatus::Paused) {
            return Err(StoreError::InvalidState("Only a running or paused job can fail."));
        }
        record.status = DesktopJobStatus::Failed;
        record.updated_at_ms = now_ms.max(record.updated_at_ms);
        self.write_record(&record)
    }

    /// Complete only after the host has independently verified every final artifact.
    pub fn complete(
        &self,
        job_id: &str,
        verified_output_references: Vec<String>,
        now_ms: u64,
    ) -> Result<(), StoreError> {
        validate_job_id(job_id)?;
        if verified_output_references.is_empty() ||
            verified_output_references.iter().any(|value| !valid_artifact_reference(value)) {
            return Err(StoreError::Invalid("At least one safe verified output reference is required."));
        }
        let mut unique = verified_output_references.clone();
        unique.sort();
        unique.dedup();
        if unique.len() != verified_output_references.len() {
            return Err(StoreError::Invalid("Output artifact references must be unique."));
        }
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut record = self.read_record(&self.record_path(job_id))?;
        if record.status != DesktopJobStatus::Running {
            return Err(StoreError::InvalidState("Only a running job can complete."));
        }
        record.status = DesktopJobStatus::Completed;
        record.output_artifact_references = verified_output_references;
        record.updated_at_ms = now_ms.max(record.updated_at_ms);
        self.write_record(&record)
    }

    /// Convert interrupted running jobs to paused; never auto-restart them.
    pub fn recover_interrupted(&self, now_ms: u64) -> Result<usize, StoreError> {
        let _guard = self.lock.lock().map_err(|_| StoreError::InvalidState("Job store lock poisoned."))?;
        let mut changed = 0;
        for entry in fs::read_dir(&self.root)? {
            let path = entry?.path();
            if path.extension().and_then(|v| v.to_str()) != Some("vjob") { continue; }
            let mut record = self.read_record(&path)?;
            if record.status == DesktopJobStatus::Running {
                record.status = DesktopJobStatus::Paused;
                record.updated_at_ms = now_ms.max(record.updated_at_ms);
                self.write_record(&record)?;
                changed += 1;
            }
        }
        Ok(changed)
    }

    fn record_path(&self, job_id: &str) -> PathBuf {
        self.root.join(format!("{job_id}.vjob"))
    }

    fn read_record(&self, path: &Path) -> Result<DesktopJobRecord, StoreError> {
        if !path.is_file() { return Err(StoreError::NotFound); }
        let mut contents = String::new();
        File::open(path)?.read_to_string(&mut contents)?;
        decode_record(&contents)
    }

    fn write_record(&self, record: &DesktopJobRecord) -> Result<(), StoreError> {
        let destination = self.record_path(&record.job_id);
        let counter = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temporary = self.root.join(format!(
            ".{}.{}.{}.tmp", record.job_id, std::process::id(), counter
        ));
        let bytes = encode_record(record);
        let result = (|| -> Result<(), StoreError> {
            let mut file = OpenOptions::new().write(true).create_new(true).open(&temporary)?;
            file.write_all(bytes.as_bytes())?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temporary, &destination)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }
}

fn validate_job_id(value: &str) -> Result<(), StoreError> {
    if (3..=128).contains(&value.len()) &&
        value.as_bytes()[0].is_ascii_alphanumeric() &&
        value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-')) {
        Ok(())
    } else {
        Err(StoreError::Invalid("Invalid job ID."))
    }
}

fn validate_fingerprint(value: &str) -> Result<(), StoreError> {
    if !value.is_empty() && value.len() <= 256 && value.bytes().all(|b| b.is_ascii_graphic()) {
        Ok(())
    } else {
        Err(StoreError::Invalid("Fingerprint must be bounded printable ASCII."))
    }
}

fn valid_artifact_reference(value: &str) -> bool {
    !value.is_empty() && value.len() <= 181 &&
        value.as_bytes()[0].is_ascii_alphanumeric() &&
        value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn validate_checkpoint(checkpoint: &DesktopJobCheckpoint) -> Result<(), StoreError> {
    if checkpoint.stage.is_empty() || checkpoint.stage.len() > 128 ||
        !checkpoint.stage.bytes().all(|b| b.is_ascii_graphic()) ||
        checkpoint.total_units == 0 ||
        checkpoint.completed_units > checkpoint.total_units ||
        checkpoint.committed_output_references.iter().any(|v| !valid_artifact_reference(v)) {
        return Err(StoreError::Invalid("Invalid render checkpoint."));
    }
    Ok(())
}

fn encode_record(record: &DesktopJobRecord) -> String {
    let mut fields = BTreeMap::new();
    fields.insert("job_id", hex_encode(&record.job_id));
    fields.insert("source_fingerprint", hex_encode(&record.source_fingerprint));
    fields.insert("plan_fingerprint", hex_encode(&record.render_plan_fingerprint));
    fields.insert("status", record.status.as_str().to_owned());
    fields.insert("attempt", record.attempt.to_string());
    fields.insert("created_at_ms", record.created_at_ms.to_string());
    fields.insert("updated_at_ms", record.updated_at_ms.to_string());
    fields.insert("output_refs", encode_refs(&record.output_artifact_references));
    if let Some(checkpoint) = &record.checkpoint {
        fields.insert("checkpoint_stage", hex_encode(&checkpoint.stage));
        fields.insert("checkpoint_completed", checkpoint.completed_units.to_string());
        fields.insert("checkpoint_total", checkpoint.total_units.to_string());
        fields.insert("checkpoint_updated", checkpoint.updated_at_ms.to_string());
        fields.insert("checkpoint_refs", encode_refs(&checkpoint.committed_output_references));
    }
    let mut output = String::from("VIRALCUT_JOB_V1\n");
    for (key, value) in fields { output.push_str(&format!("{key}={value}\n")); }
    output
}

fn decode_record(contents: &str) -> Result<DesktopJobRecord, StoreError> {
    let mut lines = contents.lines();
    if lines.next() != Some("VIRALCUT_JOB_V1") {
        return Err(StoreError::CorruptRecord("Unsupported job record version."));
    }
    let mut fields = BTreeMap::new();
    for line in lines {
        let (key, value) = line.split_once('=').ok_or(StoreError::CorruptRecord("Malformed job record."))?;
        if fields.insert(key, value).is_some() {
            return Err(StoreError::CorruptRecord("Duplicate job record field."));
        }
    }
    fn required<'a>(fields: &'a BTreeMap<&'a str, &'a str>, key: &str) -> Result<&'a str, StoreError> {
        fields.get(key).copied().ok_or(StoreError::CorruptRecord("Missing job record field."))
    }
    fn number(fields: &BTreeMap<&str, &str>, key: &str) -> Result<u64, StoreError> {
        required(fields, key)?.parse().map_err(|_| StoreError::CorruptRecord("Invalid numeric job field."))
    }
    let job_id = hex_decode(required(&fields, "job_id")?)?;
    let source_fingerprint = hex_decode(required(&fields, "source_fingerprint")?)?;
    let render_plan_fingerprint = hex_decode(required(&fields, "plan_fingerprint")?)?;
    validate_job_id(&job_id)?;
    validate_fingerprint(&source_fingerprint)?;
    validate_fingerprint(&render_plan_fingerprint)?;
    let checkpoint = if fields.contains_key("checkpoint_stage") {
        let stage = hex_decode(required(&fields, "checkpoint_stage")?)?;
        let cp = DesktopJobCheckpoint {
            stage,
            completed_units: number(&fields, "checkpoint_completed")?,
            total_units: number(&fields, "checkpoint_total")?,
            updated_at_ms: number(&fields, "checkpoint_updated")?,
            committed_output_references: decode_refs(required(&fields, "checkpoint_refs")?)?,
        };
        validate_checkpoint(&cp)?;
        Some(cp)
    } else { None };
    let output_artifact_references = decode_refs(required(&fields, "output_refs")?)?;
    if output_artifact_references.iter().any(|v| !valid_artifact_reference(v)) {
        return Err(StoreError::CorruptRecord("Unsafe output reference."));
    }
    Ok(DesktopJobRecord {
        job_id,
        source_fingerprint,
        render_plan_fingerprint,
        status: DesktopJobStatus::parse(required(&fields, "status")?)?,
        attempt: number(&fields, "attempt")?,
        created_at_ms: number(&fields, "created_at_ms")?,
        updated_at_ms: number(&fields, "updated_at_ms")?,
        checkpoint,
        output_artifact_references,
    })
}

fn encode_refs(values: &[String]) -> String {
    values.iter().map(|v| hex_encode(v)).collect::<Vec<_>>().join(",")
}

fn decode_refs(value: &str) -> Result<Vec<String>, StoreError> {
    if value.is_empty() { return Ok(Vec::new()); }
    value.split(',').map(hex_decode).collect()
}

fn hex_encode(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(value.len() * 2);
    for byte in value.bytes() {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

fn hex_decode(value: &str) -> Result<String, StoreError> {
    if value.len() % 2 != 0 { return Err(StoreError::CorruptRecord("Invalid hex field.")); }
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let digit = |b: u8| -> Option<u8> {
            match b {
                b'0'..=b'9' => Some(b - b'0'),
                b'a'..=b'f' => Some(b - b'a' + 10),
                _ => None,
            }
        };
        let high = digit(pair[0]).ok_or(StoreError::CorruptRecord("Invalid hex field."))?;
        let low = digit(pair[1]).ok_or(StoreError::CorruptRecord("Invalid hex field."))?;
        output.push((high << 4) | low);
    }
    String::from_utf8(output).map_err(|_| StoreError::CorruptRecord("Invalid UTF-8 field."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("viralcut-job-store-{}-{nonce}", std::process::id()))
    }

    #[test]
    fn persists_and_reopens_checkpoint() {
        let root = temp_root();
        {
            let store = DesktopRenderJobStore::open(&root).unwrap();
            assert!(store.enqueue("render-job-01", "source-v1", "plan-v1", 1).unwrap());
            store.claim("render-job-01", 2).unwrap();
            store.save_checkpoint("render-job-01", DesktopJobCheckpoint {
                stage: "encode".into(),
                completed_units: 2,
                total_units: 5,
                committed_output_references: vec!["clip-part-01".into()],
                updated_at_ms: 3,
            }, DesktopJobStatus::Paused).unwrap();
        }
        let store = DesktopRenderJobStore::open(&root).unwrap();
        let point = store.build_resume_point("render-job-01", "source-v1", "plan-v1", 5, |id| id == "clip-part-01").unwrap();
        assert_eq!(point.next_unit, 2);
        assert!(!point.complete);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn claim_is_single_use_until_paused() {
        let root = temp_root();
        let store = DesktopRenderJobStore::open(&root).unwrap();
        store.enqueue("render-job-02", "source-v1", "plan-v1", 1).unwrap();
        assert!(store.claim("render-job-02", 2).is_ok());
        assert!(store.claim("render-job-02", 3).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn recovery_pauses_running_jobs_without_auto_restart() {
        let root = temp_root();
        let store = DesktopRenderJobStore::open(&root).unwrap();
        store.enqueue("render-job-03", "source-v1", "plan-v1", 1).unwrap();
        store.claim("render-job-03", 2).unwrap();
        assert_eq!(store.recover_interrupted(3).unwrap(), 1);
        assert_eq!(store.get("render-job-03").unwrap().status, DesktopJobStatus::Paused);
        let _ = fs::remove_dir_all(root);
    }
    #[test]
    fn cancels_queued_and_paused_jobs_but_not_running_jobs() {
        let root = temp_root();
        let store = DesktopRenderJobStore::open(&root).unwrap();
        store.enqueue("cancel-job-01", "source-v1", "plan-v1", 1).unwrap();
        store.cancel_queued_or_paused("cancel-job-01", 2).unwrap();
        assert_eq!(store.get("cancel-job-01").unwrap().status, DesktopJobStatus::Cancelled);

        store.enqueue("cancel-job-02", "source-v1", "plan-v1", 3).unwrap();
        store.claim("cancel-job-02", 4).unwrap();
        assert!(store.cancel_queued_or_paused("cancel-job-02", 5).is_err());
        assert_eq!(store.get("cancel-job-02").unwrap().status, DesktopJobStatus::Running);
        let _ = fs::remove_dir_all(root);
    }

}
