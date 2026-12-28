//! Process-lifetime desktop background worker for local ViralCut jobs.
//!
//! The worker runs independently of the UI event loop, so rendering can continue
//! while the application window is minimized. Durable checkpoints and OS-specific
//! service integration are provided by later host layers, not by this module.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc::{self, Receiver, Sender},
    Arc,
};
use std::thread::{self, JoinHandle};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesktopWorkerState {
    Starting,
    Running,
    PauseRequested,
    CancelRequested,
    Completed,
    Failed(String),
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DesktopWorkerEvent {
    StateChanged(DesktopWorkerState),
    Progress { message: String, completed_units: Option<u64>, total_units: Option<u64> },
}

#[derive(Clone)]
pub struct DesktopCancellationToken {
    requested: Arc<AtomicBool>,
}

impl DesktopCancellationToken {
    pub fn is_cancellation_requested(&self) -> bool {
        self.requested.load(Ordering::Acquire)
    }

    /// The renderer should poll this between safe work units and stop only after
    /// flushing its current output and persisting a durable checkpoint.
    pub fn request_cancellation(&self) {
        self.requested.store(true, Ordering::Release);
    }
}

pub struct DesktopWorkerHandle {
    job_id: String,
    cancellation: DesktopCancellationToken,
    events: Receiver<DesktopWorkerEvent>,
    event_sender: Sender<DesktopWorkerEvent>,
    thread: Option<JoinHandle<()>>,
}

impl DesktopWorkerHandle {
    pub fn job_id(&self) -> &str {
        &self.job_id
    }

    pub fn events(&self) -> &Receiver<DesktopWorkerEvent> {
        &self.events
    }

    /// Request cooperative cancellation. This does not kill the process or
    /// discard partial output; the job closure must stop at a safe boundary.
    pub fn request_pause(&self) {
        self.cancellation.request_cancellation();
        let _ = self.event_sender.send(DesktopWorkerEvent::StateChanged(DesktopWorkerState::PauseRequested));
    }

    /// Request explicit cancellation. The worker must observe its token,
    /// finish or discard the current uncommitted unit, persist its checkpoint,
    /// and then exit cooperatively. This does not force-kill the worker thread.
    pub fn request_cancel(&self) {
        self.cancellation.request_cancellation();
        let _ = self.event_sender.send(DesktopWorkerEvent::StateChanged(DesktopWorkerState::CancelRequested));
    }

    /// Wait for the worker to exit. Do not call from the UI thread.
    pub fn join(mut self) -> thread::Result<()> {
        match self.thread.take() {
            Some(handle) => handle.join(),
            None => Ok(()),
        }
    }
}

pub struct DesktopBackgroundWorker;

impl DesktopBackgroundWorker {
    /// Start one local job on a dedicated OS thread.
    ///
    /// The closure owns all blocking work and must periodically inspect the
    /// cancellation token. The UI can consume events without owning the worker.
    pub fn start<F>(job_id: impl Into<String>, run: F) -> Result<DesktopWorkerHandle, &'static str>
    where
        F: FnOnce(DesktopCancellationToken, Sender<DesktopWorkerEvent>) -> Result<(), String>
            + Send + 'static,
    {
        let job_id = job_id.into();
        if !valid_job_id(&job_id) {
            return Err("Invalid desktop render job ID.");
        }

        let cancellation = DesktopCancellationToken {
            requested: Arc::new(AtomicBool::new(false)),
        };
        let worker_token = cancellation.clone();
        let (sender, receiver) = mpsc::channel();
        // Keep the handle's sender separate from the worker-owned sender so
        // callers can still request pause events after the thread is spawned.
        let worker_sender = sender.clone();

        let thread = thread::Builder::new()
            .name(format!("ViralCut-{}", job_id))
            .spawn(move || {
                let _ = worker_sender.send(DesktopWorkerEvent::StateChanged(DesktopWorkerState::Starting));
                let _ = worker_sender.send(DesktopWorkerEvent::StateChanged(DesktopWorkerState::Running));

                let result = run(worker_token.clone(), worker_sender.clone());
                let final_state = match result {
                    Ok(()) if worker_token.is_cancellation_requested() => {
                        DesktopWorkerState::Cancelled
                    }
                    Ok(()) => DesktopWorkerState::Completed,
                    Err(_message) if worker_token.is_cancellation_requested() => {
                        DesktopWorkerState::Cancelled
                    }
                    Err(message) => DesktopWorkerState::Failed(message),
                };
                let _ = worker_sender.send(DesktopWorkerEvent::StateChanged(final_state));
            })
            .map_err(|_| "Could not start the desktop background worker.")?;

        Ok(DesktopWorkerHandle {
            job_id,
            cancellation,
            events: receiver,
            event_sender: sender,
            thread: Some(thread),
        })
    }
}

fn valid_job_id(value: &str) -> bool {
    (3..=128).contains(&value.len())
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b':' | b'-')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_job_ids() {
        assert!(DesktopBackgroundWorker::start("../unsafe", |_, _| Ok(())).is_err());
        assert!(DesktopBackgroundWorker::start("ok", |_, _| Ok(())).is_err());
    }

    #[test]
    fn runs_job_off_caller_thread_and_emits_completion() {
        let handle = DesktopBackgroundWorker::start("render-job-01", |_, _| Ok(())).unwrap();
        let mut states = Vec::new();
        while let Ok(event) = handle.events().recv() {
            if let DesktopWorkerEvent::StateChanged(state) = event {
                states.push(state);
                if states.last() == Some(&DesktopWorkerState::Completed) {
                    break;
                }
            }
        }
        assert_eq!(
            states,
            vec![
                DesktopWorkerState::Starting,
                DesktopWorkerState::Running,
                DesktopWorkerState::Completed
            ]
        );
        handle.join().unwrap();
    }

    #[test]
    fn cancellation_is_cooperative() {
        let handle = DesktopBackgroundWorker::start("render-job-02", |token, _| {
            while !token.is_cancellation_requested() {
                std::thread::yield_now();
            }
            Ok(())
        }).unwrap();
        handle.request_pause();
        handle.join().unwrap();
    }
    #[test]
    fn explicit_cancel_emits_request_and_finishes_cancelled() {
        let handle = DesktopBackgroundWorker::start("render-job-03", |token, _| {
            while !token.is_cancellation_requested() { std::thread::yield_now(); }
            Ok(())
        }).unwrap();
        handle.request_cancel();
        let mut saw_request = false;
        let mut saw_cancelled = false;
        while let Ok(event) = handle.events().recv() {
            match event {
                DesktopWorkerEvent::StateChanged(DesktopWorkerState::CancelRequested) => saw_request = true,
                DesktopWorkerEvent::StateChanged(DesktopWorkerState::Cancelled) => { saw_cancelled = true; break; },
                _ => {}
            }
        }
        assert!(saw_request);
        assert!(saw_cancelled);
        handle.join().unwrap();
    }

}
