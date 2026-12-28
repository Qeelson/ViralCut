//! End-to-end contract tests for the desktop background-processing building blocks.
//!
//! Run with: cargo test --manifest-path desktop/renderer/Cargo.toml

use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use viralcut_desktop_renderer::background_scheduler::{
    DesktopPowerState, DesktopResourceSnapshot, DesktopThermalState,
    SchedulerDisposition,
};
use viralcut_desktop_renderer::background_settings::BackgroundProcessingSettings;
use viralcut_desktop_renderer::background_worker::{
    DesktopBackgroundWorker, DesktopWorkerEvent, DesktopWorkerState,
};
use viralcut_desktop_renderer::job_store::{
    DesktopJobCheckpoint, DesktopJobStatus, DesktopRenderJobStore,
};
use viralcut_desktop_renderer::resume_coordinator::DesktopRenderResumeCoordinator;

fn temp_root(label: &str) -> PathBuf {
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    std::env::temp_dir().join(format!(
        "viralcut-background-{label}-{}-{nonce}",
        std::process::id()
    ))
}

fn resources() -> DesktopResourceSnapshot {
    DesktopResourceSnapshot {
        logical_cpu_count: 8,
        available_memory_mb: 8192,
        power: DesktopPowerState::PluggedIn,
        thermal: DesktopThermalState::Nominal,
        system_is_sleeping: false,
    }
}

#[test]
fn queued_job_can_be_scheduled_checkpointed_recovered_and_completed() {
    let root = temp_root("lifecycle");
    let store = DesktopRenderJobStore::open(&root).unwrap();
    store.enqueue("integration-job-01", "source-v1", "plan-v1", 1).unwrap();

    let settings = BackgroundProcessingSettings {
        auto_start_queued_jobs: true,
        ..BackgroundProcessingSettings::default()
    };
    let decision = settings.scheduling_decision(resources()).unwrap();
    assert!(matches!(decision.disposition, SchedulerDisposition::Run | SchedulerDisposition::Throttle));
    assert!(decision.max_parallel_jobs > 0);

    let queued = store.list().unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].status, DesktopJobStatus::Queued);

    let coordinator = DesktopRenderResumeCoordinator::new(&store);
    let session = coordinator.prepare(
        "integration-job-01", "source-v1", "plan-v1", 2, 2, |_| true,
    ).unwrap();

    coordinator.checkpoint_unit(
        &session,
        DesktopJobCheckpoint {
            stage: "encode".into(),
            completed_units: 1,
            total_units: 2,
            committed_output_references: vec!["part-01".into()],
            updated_at_ms: 3,
        },
        |reference| reference == "part-01",
    ).unwrap();

    // Simulate process interruption. Startup recovery must make the job resumable.
    assert_eq!(store.recover_interrupted(4).unwrap(), 1);
    assert_eq!(store.get("integration-job-01").unwrap().status, DesktopJobStatus::Paused);

    let resumed = coordinator.prepare(
        "integration-job-01", "source-v1", "plan-v1", 2, 5,
        |reference| reference == "part-01",
    ).unwrap();
    assert_eq!(resumed.resume_point.next_unit, 1);

    coordinator.checkpoint_unit(
        &resumed,
        DesktopJobCheckpoint {
            stage: "mux".into(),
            completed_units: 2,
            total_units: 2,
            committed_output_references: vec!["part-01".into(), "part-02".into()],
            updated_at_ms: 6,
        },
        |reference| reference == "part-01" || reference == "part-02",
    ).unwrap();
    coordinator.complete(
        &resumed,
        vec!["final-clip".into()],
        7,
        |reference| matches!(reference, "part-01" | "part-02" | "final-clip"),
    ).unwrap();

    assert_eq!(store.get("integration-job-01").unwrap().status, DesktopJobStatus::Completed);
    drop(store);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn scheduler_honors_sleep_and_critical_thermal_protection() {
    let settings = BackgroundProcessingSettings::default();
    let sleeping = DesktopResourceSnapshot { system_is_sleeping: true, ..resources() };
    assert_eq!(
        settings.scheduling_decision(sleeping).unwrap().disposition,
        SchedulerDisposition::Wait,
    );

    let critical = DesktopResourceSnapshot { thermal: DesktopThermalState::Critical, ..resources() };
    assert_eq!(
        settings.scheduling_decision(critical).unwrap().disposition,
        SchedulerDisposition::PauseAtSafeBoundary,
    );
}

#[test]
fn worker_runs_independently_and_emits_terminal_state() {
    let handle = DesktopBackgroundWorker::start("integration-worker-01", |_, sender| {
        sender.send(DesktopWorkerEvent::Progress {
            message: "Completed local work unit".into(),
            completed_units: Some(1),
            total_units: Some(1),
        }).map_err(|error| error.to_string())?;
        Ok(())
    }).unwrap();

    let mut completed = false;
    while let Ok(event) = handle.events().recv() {
        if event == DesktopWorkerEvent::StateChanged(DesktopWorkerState::Completed) {
            completed = true;
            break;
        }
    }
    handle.join().unwrap();
    assert!(completed);
}
