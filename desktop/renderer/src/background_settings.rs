//! User-facing controls for local background rendering.
//!
//! This module defines validated preferences and translates them into scheduler
//! limits. The host persists the returned plain values in its platform preference
//! store and supplies live resource observations separately.

use crate::background_scheduler::{
    DesktopBackgroundScheduler, DesktopPowerState, DesktopResourceSnapshot,
    DesktopThermalState, SchedulerDecision, SchedulerDisposition,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackgroundProcessingSettings {
    /// Allow queued renders to continue while the app window is minimized.
    pub continue_when_minimized: bool,
    /// Automatically dispatch eligible queued jobs when capacity is available.
    pub auto_start_queued_jobs: bool,
    /// Pause at a safe boundary when running on battery power.
    pub pause_on_battery: bool,
    /// Pause at a safe boundary when the OS battery-saver mode is enabled.
    pub respect_battery_saver: bool,
    /// Maximum number of simultaneous render jobs.
    pub max_parallel_jobs: usize,
    /// Conservative minimum available memory reserved per render job.
    pub minimum_memory_per_job_mb: u64,
    /// Pause at a safe boundary at this thermal severity.
    pub pause_on_serious_thermal: bool,
}

impl Default for BackgroundProcessingSettings {
    fn default() -> Self {
        Self {
            continue_when_minimized: true,
            auto_start_queued_jobs: false,
            pause_on_battery: false,
            respect_battery_saver: true,
            max_parallel_jobs: 1,
            minimum_memory_per_job_mb: 2048,
            pause_on_serious_thermal: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SettingsError {
    ParallelJobsOutOfRange,
    MemoryThresholdOutOfRange,
}

impl BackgroundProcessingSettings {
    pub fn validate(&self) -> Result<(), SettingsError> {
        if !(1..=8).contains(&self.max_parallel_jobs) {
            return Err(SettingsError::ParallelJobsOutOfRange);
        }
        if !(512..=65_536).contains(&self.minimum_memory_per_job_mb) {
            return Err(SettingsError::MemoryThresholdOutOfRange);
        }
        Ok(())
    }

    /// Apply user preferences to a live resource snapshot before scheduling.
    /// A preference can make policy more conservative, never bypass critical
    /// thermal or system-sleep protections.
    pub fn scheduling_decision(
        &self,
        resources: DesktopResourceSnapshot,
    ) -> Result<SchedulerDecision, SettingsError> {
        self.validate()?;

        if resources.system_is_sleeping {
            return Ok(SchedulerDecision {
                disposition: SchedulerDisposition::Wait,
                max_parallel_jobs: 0,
                recommended_worker_threads: 0,
                reason: "System is sleeping; defer work until it wakes.",
            });
        }

        if self.pause_on_serious_thermal
            && matches!(resources.thermal, DesktopThermalState::Serious | DesktopThermalState::Critical)
        {
            return Ok(SchedulerDecision {
                disposition: SchedulerDisposition::PauseAtSafeBoundary,
                max_parallel_jobs: 0,
                recommended_worker_threads: 0,
                reason: "Thermal protection is enabled; pause at the next safe render boundary.",
            });
        }

        if self.pause_on_battery && resources.power == DesktopPowerState::Battery {
            return Ok(SchedulerDecision {
                disposition: SchedulerDisposition::PauseAtSafeBoundary,
                max_parallel_jobs: 0,
                recommended_worker_threads: 0,
                reason: "Pause-on-battery preference is enabled.",
            });
        }

        let effective_resources = if self.respect_battery_saver
            && resources.power == DesktopPowerState::BatterySaver
        {
            resources
        } else if resources.power == DesktopPowerState::BatterySaver {
            DesktopResourceSnapshot { power: DesktopPowerState::PluggedIn, ..resources }
        } else {
            resources
        };

        let scheduler = DesktopBackgroundScheduler::new(
            self.max_parallel_jobs,
            self.minimum_memory_per_job_mb,
        );
        let mut decision = scheduler.decide(effective_resources);

        if !self.respect_battery_saver && resources.power == DesktopPowerState::BatterySaver
            && decision.disposition == SchedulerDisposition::Throttle
        {
            decision.disposition = SchedulerDisposition::Run;
            decision.reason = "Battery-saver throttling is disabled by the user.";
        }

        Ok(decision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> DesktopResourceSnapshot {
        DesktopResourceSnapshot {
            logical_cpu_count: 8,
            available_memory_mb: 8192,
            power: DesktopPowerState::PluggedIn,
            thermal: DesktopThermalState::Nominal,
            system_is_sleeping: false,
        }
    }

    #[test]
    fn defaults_are_conservative_and_valid() {
        let settings = BackgroundProcessingSettings::default();
        assert!(settings.validate().is_ok());
        assert_eq!(settings.max_parallel_jobs, 1);
        assert!(!settings.auto_start_queued_jobs);
    }

    #[test]
    fn pause_on_battery_is_respected() {
        let settings = BackgroundProcessingSettings {
            pause_on_battery: true,
            ..BackgroundProcessingSettings::default()
        };
        let resources = DesktopResourceSnapshot { power: DesktopPowerState::Battery, ..snapshot() };
        assert_eq!(
            settings.scheduling_decision(resources).unwrap().disposition,
            SchedulerDisposition::PauseAtSafeBoundary
        );
    }

    #[test]
    fn battery_saver_can_be_respected_or_ignored() {
        let resources = DesktopResourceSnapshot { power: DesktopPowerState::BatterySaver, ..snapshot() };
        let default = BackgroundProcessingSettings::default();
        assert_eq!(default.scheduling_decision(resources).unwrap().disposition, SchedulerDisposition::Throttle);

        let relaxed = BackgroundProcessingSettings {
            respect_battery_saver: false,
            ..default
        };
        assert_eq!(relaxed.scheduling_decision(resources).unwrap().disposition, SchedulerDisposition::Run);
    }

    #[test]
    fn invalid_limits_are_rejected() {
        let settings = BackgroundProcessingSettings {
            max_parallel_jobs: 0,
            ..BackgroundProcessingSettings::default()
        };
        assert_eq!(settings.validate(), Err(SettingsError::ParallelJobsOutOfRange));
    }
}
