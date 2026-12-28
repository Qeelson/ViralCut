//! Cross-platform local render scheduler policy for ViralCut.
//!
//! This module is deliberately independent of OS APIs. The desktop host supplies
//! current resource observations and applies the returned decision to its worker
//! pool. Android uses its own foreground-service scheduler adapter.

use crate::job_store::{DesktopJobRecord, DesktopJobStatus};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopPowerState {
    PluggedIn,
    Battery,
    BatterySaver,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DesktopThermalState {
    Nominal,
    Fair,
    Serious,
    Critical,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DesktopResourceSnapshot {
    pub logical_cpu_count: usize,
    pub available_memory_mb: u64,
    pub power: DesktopPowerState,
    pub thermal: DesktopThermalState,
    pub system_is_sleeping: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SchedulerDisposition {
    Run,
    Throttle,
    PauseAtSafeBoundary,
    Wait,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SchedulerDecision {
    pub disposition: SchedulerDisposition,
    pub max_parallel_jobs: usize,
    pub recommended_worker_threads: usize,
    pub reason: &'static str,
}

/// Conservative shared policy. It never assumes that a minimized window means
/// the machine is awake or that CPU count alone describes available capacity.
pub struct DesktopBackgroundScheduler {
    configured_parallel_limit: usize,
    minimum_memory_per_job_mb: u64,
}

impl DesktopBackgroundScheduler {
    pub fn new(configured_parallel_limit: usize, minimum_memory_per_job_mb: u64) -> Self {
        Self {
            configured_parallel_limit: configured_parallel_limit.max(1),
            minimum_memory_per_job_mb: minimum_memory_per_job_mb.max(256),
        }
    }

    pub fn decide(&self, resources: DesktopResourceSnapshot) -> SchedulerDecision {
        if resources.system_is_sleeping {
            return self.decision(SchedulerDisposition::Wait, 0, 0, "System is sleeping; defer work until it wakes.");
        }
        if resources.thermal == DesktopThermalState::Critical {
            return self.decision(SchedulerDisposition::PauseAtSafeBoundary, 0, 0, "Critical thermal state; pause at the next safe render boundary.");
        }
        if resources.logical_cpu_count == 0 {
            return self.decision(SchedulerDisposition::Wait, 0, 0, "CPU capacity is unavailable.");
        }

        let memory_jobs = (resources.available_memory_mb / self.minimum_memory_per_job_mb) as usize;
        let cpu_jobs = (resources.logical_cpu_count / 2).max(1);
        let mut parallel = self.configured_parallel_limit.min(memory_jobs).min(cpu_jobs);
        if parallel == 0 {
            return self.decision(SchedulerDisposition::Wait, 0, 0, "Insufficient available memory for another render job.");
        }

        let constrained = resources.thermal == DesktopThermalState::Serious
            || resources.power == DesktopPowerState::BatterySaver
            || (resources.power == DesktopPowerState::Battery && resources.available_memory_mb < self.minimum_memory_per_job_mb.saturating_mul(2));

        if constrained {
            parallel = 1;
            return self.decision(SchedulerDisposition::Throttle, parallel, 1, "Resource or power constraints; run one job with reduced worker parallelism.");
        }

        let disposition = if resources.thermal == DesktopThermalState::Fair {
            SchedulerDisposition::Throttle
        } else {
            SchedulerDisposition::Run
        };
        let threads = (resources.logical_cpu_count / parallel).max(1);
        self.decision(disposition, parallel, threads, if disposition == SchedulerDisposition::Throttle {
            "Moderate thermal state; limit concurrent work."
        } else {
            "Resources permit local background rendering."
        })
    }

    /// Return eligible jobs in stable FIFO order. Claiming remains the job
    /// store's atomic responsibility immediately before a worker is started.
    pub fn eligible_jobs<'a>(&self, jobs: &'a [DesktopJobRecord]) -> Vec<&'a DesktopJobRecord> {
        let mut eligible: Vec<_> = jobs.iter()
            .filter(|job| matches!(job.status, DesktopJobStatus::Queued | DesktopJobStatus::Paused))
            .collect();
        eligible.sort_by_key(|job| (job.created_at_ms, job.job_id.as_str()));
        eligible
    }

    fn decision(
        &self,
        disposition: SchedulerDisposition,
        max_parallel_jobs: usize,
        recommended_worker_threads: usize,
        reason: &'static str,
    ) -> SchedulerDecision {
        SchedulerDecision { disposition, max_parallel_jobs, recommended_worker_threads, reason }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn caps_parallelism_by_configuration_cpu_and_memory() {
        let scheduler = DesktopBackgroundScheduler::new(4, 2048);
        let decision = scheduler.decide(resources());
        assert_eq!(decision.disposition, SchedulerDisposition::Run);
        assert_eq!(decision.max_parallel_jobs, 4);
        assert_eq!(decision.recommended_worker_threads, 2);
    }

    #[test]
    fn critical_thermal_and_sleep_defer_rendering() {
        let scheduler = DesktopBackgroundScheduler::new(3, 1024);
        let mut snapshot = resources();
        snapshot.thermal = DesktopThermalState::Critical;
        assert_eq!(scheduler.decide(snapshot).disposition, SchedulerDisposition::PauseAtSafeBoundary);
        snapshot.thermal = DesktopThermalState::Nominal;
        snapshot.system_is_sleeping = true;
        assert_eq!(scheduler.decide(snapshot).disposition, SchedulerDisposition::Wait);
    }

    #[test]
    fn battery_saver_limits_to_one_throttled_job() {
        let scheduler = DesktopBackgroundScheduler::new(4, 1024);
        let mut snapshot = resources();
        snapshot.power = DesktopPowerState::BatterySaver;
        let decision = scheduler.decide(snapshot);
        assert_eq!(decision.disposition, SchedulerDisposition::Throttle);
        assert_eq!(decision.max_parallel_jobs, 1);
        assert_eq!(decision.recommended_worker_threads, 1);
    }
}
