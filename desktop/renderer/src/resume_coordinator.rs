//! Desktop render resume/recovery coordinator.
//!
//! Coordinates durable job claiming, checkpoint validation, safe-boundary commits,
//! cooperative pause and verified completion. The host still owns the renderer,
//! artifact store and actual filesystem/media validation.

use crate::job_store::{
    DesktopJobCheckpoint, DesktopJobStatus, DesktopRenderJobStore, DesktopResumePoint, StoreError,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DesktopRenderSession {
    pub job_id: String,
    pub total_units: u64,
    pub resume_point: DesktopResumePoint,
}

pub struct DesktopRenderResumeCoordinator<'a> {
    store: &'a DesktopRenderJobStore,
}

impl<'a> DesktopRenderResumeCoordinator<'a> {
    pub fn new(store: &'a DesktopRenderJobStore) -> Self {
        Self { store }
    }

    /// Claim a queued/paused job, then validate its source, plan, work-unit count
    /// and every committed artifact before exposing a resume point to the renderer.
    /// A validation failure is persisted as Failed, not left Running.
    pub fn prepare<F>(
        &self,
        job_id: &str,
        source_fingerprint: &str,
        render_plan_fingerprint: &str,
        total_units: u64,
        now_ms: u64,
        artifact_is_valid: F,
    ) -> Result<DesktopRenderSession, StoreError>
    where
        F: Fn(&str) -> bool,
    {
        if total_units == 0 {
            return Err(StoreError::Invalid("Render work-unit count must be positive."));
        }
        self.store.claim(job_id, now_ms)?;
        match self.store.build_resume_point(
            job_id,
            source_fingerprint,
            render_plan_fingerprint,
            total_units,
            artifact_is_valid,
        ) {
            Ok(resume_point) => Ok(DesktopRenderSession {
                job_id: job_id.to_owned(),
                total_units,
                resume_point,
            }),
            Err(error) => {
                self.store.mark_failed(job_id, now_ms)?;
                Err(error)
            }
        }
    }

    /// Persist one completed work unit only after the host confirms every
    /// artifact referenced by the checkpoint is durable and valid.
    pub fn checkpoint_unit<F>(
        &self,
        session: &DesktopRenderSession,
        checkpoint: DesktopJobCheckpoint,
        artifact_is_valid: F,
    ) -> Result<(), StoreError>
    where
        F: Fn(&str) -> bool,
    {
        if checkpoint.total_units != session.total_units || checkpoint.completed_units > session.total_units {
            return Err(StoreError::Invalid("Checkpoint does not match this session's render plan."));
        }
        if checkpoint.completed_units <= session.resume_point.next_unit {
            return Err(StoreError::Invalid("Checkpoint must advance beyond the session resume point."));
        }
        if checkpoint.committed_output_references.iter().any(|reference| !artifact_is_valid(reference)) {
            return Err(StoreError::Invalid("Cannot checkpoint an output artifact that is not durable and valid."));
        }
        self.store.save_checkpoint(
            &session.job_id,
            checkpoint,
            DesktopJobStatus::Running,
        )
    }

    /// Commit the last safe boundary and transition to Paused. The host should
    /// call this only after its worker has stopped writing the current unit.
    pub fn pause_at_boundary<F>(
        &self,
        session: &DesktopRenderSession,
        checkpoint: DesktopJobCheckpoint,
        artifact_is_valid: F,
    ) -> Result<(), StoreError>
    where
        F: Fn(&str) -> bool,
    {
        if checkpoint.total_units != session.total_units || checkpoint.completed_units > session.total_units {
            return Err(StoreError::Invalid("Pause checkpoint does not match this session's render plan."));
        }
        if checkpoint.completed_units < session.resume_point.next_unit {
            return Err(StoreError::Invalid("Pause checkpoint cannot precede the resume point."));
        }
        if checkpoint.committed_output_references.iter().any(|reference| !artifact_is_valid(reference)) {
            return Err(StoreError::Invalid("Cannot pause with an invalid committed artifact."));
        }
        self.store.save_checkpoint(
            &session.job_id,
            checkpoint,
            DesktopJobStatus::Paused,
        )
    }

    /// Cancel an active render only after the current work unit has stopped
    /// writing and the supplied durable checkpoint has been validated.
    pub fn cancel_at_boundary<F>(
        &self,
        session: &DesktopRenderSession,
        checkpoint: DesktopJobCheckpoint,
        artifact_is_valid: F,
    ) -> Result<(), StoreError>
    where
        F: Fn(&str) -> bool,
    {
        if checkpoint.total_units != session.total_units ||
            checkpoint.completed_units > session.total_units ||
            checkpoint.completed_units < session.resume_point.next_unit {
            return Err(StoreError::Invalid("Cancellation checkpoint does not match this render session."));
        }
        if checkpoint.committed_output_references.iter().any(|reference| !artifact_is_valid(reference)) {
            return Err(StoreError::Invalid("Cannot cancel with an invalid committed artifact."));
        }
        self.store.save_checkpoint(&session.job_id, checkpoint, DesktopJobStatus::Cancelled)
    }

    /// Complete only after all planned units are checkpointed and the host
    /// independently validates every final output reference.
    pub fn complete<F>(
        &self,
        session: &DesktopRenderSession,
        final_output_references: Vec<String>,
        now_ms: u64,
        artifact_is_valid: F,
    ) -> Result<(), StoreError>
    where
        F: Fn(&str) -> bool,
    {
        let record = self.store.get(&session.job_id)?;
        let checkpoint = record.checkpoint.ok_or(StoreError::InvalidState(
            "Cannot complete a render without a durable final checkpoint.",
        ))?;
        if checkpoint.total_units != session.total_units ||
            checkpoint.completed_units != session.total_units ||
            checkpoint.total_units == 0 {
            return Err(StoreError::InvalidState(
                "Cannot complete before every planned render work unit is checkpointed.",
            ));
        }
        if checkpoint.committed_output_references.iter().any(|reference| !artifact_is_valid(reference)) ||
            final_output_references.iter().any(|reference| !artifact_is_valid(reference)) {
            return Err(StoreError::Invalid("A final render artifact failed host validation."));
        }
        self.store.complete(&session.job_id, final_output_references, now_ms)
    }

    pub fn fail(&self, session: &DesktopRenderSession, now_ms: u64) -> Result<(), StoreError> {
        self.store.mark_failed(&session.job_id, now_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::job_store::DesktopRenderJobStore;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root() -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("viralcut-resume-{}-{nonce}", std::process::id()))
    }

    fn setup(root: &PathBuf, job_id: &str) -> DesktopRenderJobStore {
        let store = DesktopRenderJobStore::open(root).unwrap();
        store.enqueue(job_id, "source-v1", "plan-v1", 1).unwrap();
        store
    }

    #[test]
    fn prepare_validates_and_returns_saved_resume_point() {
        let root = temp_root();
        let store = setup(&root, "resume-job-01");
        store.claim("resume-job-01", 2).unwrap();
        store.save_checkpoint("resume-job-01", DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 2,
            total_units: 4,
            committed_output_references: vec!["part-01".into()],
            updated_at_ms: 3,
        }, DesktopJobStatus::Paused).unwrap();

        let coordinator = DesktopRenderResumeCoordinator::new(&store);
        let session = coordinator.prepare(
            "resume-job-01", "source-v1", "plan-v1", 4, 4, |id| id == "part-01"
        ).unwrap();
        assert_eq!(session.resume_point.next_unit, 2);
        assert_eq!(session.resume_point.committed_output_references, vec!["part-01"]);
        assert!(!session.resume_point.complete);
        assert_eq!(store.get("resume-job-01").unwrap().status, DesktopJobStatus::Running);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn invalid_saved_artifact_marks_claimed_job_failed() {
        let root = temp_root();
        let store = setup(&root, "resume-job-02");
        store.claim("resume-job-02", 2).unwrap();
        store.save_checkpoint("resume-job-02", DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 1,
            total_units: 3,
            committed_output_references: vec!["missing-part".into()],
            updated_at_ms: 3,
        }, DesktopJobStatus::Paused).unwrap();

        let coordinator = DesktopRenderResumeCoordinator::new(&store);
        assert!(coordinator.prepare(
            "resume-job-02", "source-v1", "plan-v1", 3, 4, |_| false
        ).is_err());
        assert_eq!(store.get("resume-job-02").unwrap().status, DesktopJobStatus::Failed);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn completion_requires_all_units_and_valid_final_outputs() {
        let root = temp_root();
        let store = setup(&root, "resume-job-03");
        let coordinator = DesktopRenderResumeCoordinator::new(&store);
        let session = coordinator.prepare(
            "resume-job-03", "source-v1", "plan-v1", 2, 2, |_| true
        ).unwrap();

        let incomplete = DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 1,
            total_units: 2,
            committed_output_references: vec!["part-01".into()],
            updated_at_ms: 3,
        };
        coordinator.checkpoint_unit(&session, incomplete, |_| true).unwrap();
        assert!(coordinator.complete(&session, vec!["final-clip".into()], 4, |_| true).is_err());

        let complete = DesktopJobCheckpoint {
            stage: "mux".into(),
            completed_units: 2,
            total_units: 2,
            committed_output_references: vec!["part-01".into(), "part-02".into()],
            updated_at_ms: 5,
        };
        coordinator.checkpoint_unit(&session, complete, |_| true).unwrap();
        coordinator.complete(&session, vec!["final-clip".into()], 6, |id| id == "part-01" || id == "part-02" || id == "final-clip").unwrap();
        assert_eq!(store.get("resume-job-03").unwrap().status, DesktopJobStatus::Completed);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn pause_commits_boundary_before_marking_paused() {
        let root = temp_root();
        let store = setup(&root, "resume-job-04");
        let coordinator = DesktopRenderResumeCoordinator::new(&store);
        let session = coordinator.prepare(
            "resume-job-04", "source-v1", "plan-v1", 3, 2, |_| true
        ).unwrap();
        coordinator.pause_at_boundary(&session, DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 1,
            total_units: 3,
            committed_output_references: vec!["part-01".into()],
            updated_at_ms: 3,
        }, |_| true).unwrap();
        assert_eq!(store.get("resume-job-04").unwrap().status, DesktopJobStatus::Paused);
        let _ = fs::remove_dir_all(root);
    }
    #[test]
    fn cancellation_persists_safe_checkpoint_and_keeps_committed_outputs() {
        let root = temp_root();
        let store = setup(&root, "resume-job-05");
        let coordinator = DesktopRenderResumeCoordinator::new(&store);
        let session = coordinator.prepare("resume-job-05", "source-v1", "plan-v1", 4, 2, |_| true).unwrap();
        coordinator.cancel_at_boundary(&session, DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 1,
            total_units: 4,
            committed_output_references: vec!["finished-clip-01".into()],
            updated_at_ms: 3,
        }, |id| id == "finished-clip-01").unwrap();
        let record = store.get("resume-job-05").unwrap();
        assert_eq!(record.status, DesktopJobStatus::Cancelled);
        assert_eq!(record.checkpoint.unwrap().committed_output_references, vec!["finished-clip-01"]);
        let _ = fs::remove_dir_all(root);
    }

}
