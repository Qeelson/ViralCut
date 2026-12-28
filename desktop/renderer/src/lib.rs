//! ViralCut desktop FFmpeg adapter and background-worker groundwork.
//!
//! Uses an already-installed, separately licence-reviewed FFmpeg executable.
//! No shell is involved and this crate never downloads or bundles FFmpeg.

pub mod background_scheduler;
pub mod background_settings;
pub mod background_worker;
pub mod clip_delivery;
pub mod clip_edit;
pub mod caption_edit;
pub mod caption_position;
pub mod title_edit;
pub mod aspect_ratio;
pub mod export_preset;
pub mod video_preview;
pub mod job_store;
pub mod resume_coordinator;

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

#[derive(Debug, Clone)]
pub struct DesktopRenderRequest {
    pub source: PathBuf,
    pub output_directory: PathBuf,
    pub output_name: String,
    pub source_start_ms: u64,
    pub source_end_ms: u64,
    pub width: u32,
    pub height: u32,
    pub frame_rate: u32,
    pub video_bitrate_kbps: u32,
    pub include_audio: bool,
    /// Filter graph produced by the trusted render-plan/compositor layer.
    /// Do not pass raw user-authored FFmpeg filter syntax.
    pub approved_video_filter_graph: String,
}

#[derive(Debug, Clone)]
pub struct DesktopRenderCommandPlan {
    pub executable: PathBuf,
    pub arguments: Vec<String>,
    pub partial_output: PathBuf,
    pub final_output: PathBuf,
}

#[derive(Debug)]
pub enum AdapterError {
    InvalidRequest(&'static str),
    Io(std::io::Error),
    MissingExecutable,
}

impl From<std::io::Error> for AdapterError {
    fn from(value: std::io::Error) -> Self { Self::Io(value) }
}

/// Build an invocation without running it. The caller supplies a path to an
/// installed FFmpeg binary that has already passed the application's licence check.
pub fn build_command_plan(
    ffmpeg_executable: &Path,
    request: &DesktopRenderRequest,
) -> Result<DesktopRenderCommandPlan, AdapterError> {
    if !ffmpeg_executable.is_file() {
        return Err(AdapterError::MissingExecutable);
    }
    if !request.source.is_file() {
        return Err(AdapterError::InvalidRequest("Source file does not exist."));
    }
    if request.source_start_ms >= request.source_end_ms {
        return Err(AdapterError::InvalidRequest("Source trim interval is invalid."));
    }
    if request.width < 2 || request.height < 2 || request.width % 2 != 0 || request.height % 2 != 0 {
        return Err(AdapterError::InvalidRequest("Output dimensions must be positive even numbers."));
    }
    if !(1..=120).contains(&request.frame_rate) {
        return Err(AdapterError::InvalidRequest("Frame rate must be between 1 and 120."));
    }
    if !(250..=100_000).contains(&request.video_bitrate_kbps) {
        return Err(AdapterError::InvalidRequest("Video bitrate is outside the supported range."));
    }
    if request.approved_video_filter_graph.trim().is_empty() ||
        request.approved_video_filter_graph.len() > 16_384 {
        return Err(AdapterError::InvalidRequest("A bounded, approved video filter graph is required."));
    }
    if !request.output_name.ends_with(".mp4") ||
        !request.output_name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) ||
        request.output_name.starts_with('.') {
        return Err(AdapterError::InvalidRequest("Output name must be a safe MP4 filename."));
    }

    let source = request.source.canonicalize()?;
    let output_dir = request.output_directory.canonicalize()?;
    if !output_dir.is_dir() {
        return Err(AdapterError::InvalidRequest("Output directory is not a directory."));
    }
    if source.starts_with(&output_dir) && source.file_name().and_then(|s| s.to_str()) == Some(request.output_name.as_str()) {
        return Err(AdapterError::InvalidRequest("Output must not replace the source."));
    }

    let final_output = output_dir.join(&request.output_name);
    let partial_output = output_dir.join(format!("{}.partial", request.output_name));
    if final_output.exists() || partial_output.exists() {
        return Err(AdapterError::InvalidRequest("Output or partial output already exists."));
    }

    let start = format!("{:.3}", request.source_start_ms as f64 / 1000.0);
    let duration = format!("{:.3}", (request.source_end_ms - request.source_start_ms) as f64 / 1000.0);
    let mut arguments = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-n".into(),
        "-i".into(), source.to_string_lossy().into_owned(),
        "-ss".into(), start,
        "-t".into(), duration,
        "-map".into(), "0:v:0".into(),
        "-vf".into(), request.approved_video_filter_graph.clone(),
        "-c:v".into(), "libx264".into(),
        "-pix_fmt".into(), "yuv420p".into(),
        "-b:v".into(), format!("{}k", request.video_bitrate_kbps),
        "-maxrate".into(), format!("{}k", request.video_bitrate_kbps),
        "-bufsize".into(), format!("{}k", request.video_bitrate_kbps.saturating_mul(2)),
        "-r".into(), request.frame_rate.to_string(),
        "-g".into(), (request.frame_rate.saturating_mul(2)).to_string(),
    ];
    if request.include_audio {
        arguments.extend([
            "-map".into(), "0:a:0?".into(),
            "-c:a".into(), "aac".into(),
            "-b:a".into(), "128k".into(),
        ]);
    } else {
        arguments.extend(["-an".into()]);
    }
    arguments.extend([
        "-movflags".into(), "+faststart".into(),
        "-progress".into(), "pipe:1".into(),
        "-f".into(), "mp4".into(),
        partial_output.to_string_lossy().into_owned(),
    ]);

    Ok(DesktopRenderCommandPlan {
        executable: ffmpeg_executable.to_path_buf(),
        arguments,
        partial_output,
        final_output,
    })
}

/// Start FFmpeg directly, with no shell expansion. Stdout carries FFmpeg progress;
/// stderr is discarded here to avoid an unread-pipe deadlock. Production hosts
/// should redirect stderr to a bounded log file if diagnostics are required.
pub fn spawn_render(plan: &DesktopRenderCommandPlan) -> Result<Child, AdapterError> {
    if !plan.executable.is_file() {
        return Err(AdapterError::MissingExecutable);
    }
    let child = Command::new(&plan.executable)
        .args(&plan.arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    Ok(child)
}

/// Publish a completed output only after the caller verifies exit status,
/// stream metadata, duration, timestamps, A/V sync and checksum.
pub fn publish_verified_output(plan: &DesktopRenderCommandPlan) -> Result<(), AdapterError> {
    if !plan.partial_output.is_file() || plan.partial_output.metadata()?.len() == 0 {
        return Err(AdapterError::InvalidRequest("Verified partial output is missing or empty."));
    }
    if plan.final_output.exists() {
        return Err(AdapterError::InvalidRequest("Refusing to overwrite an existing output."));
    }
    std::fs::rename(&plan.partial_output, &plan.final_output)?;
    Ok(())
}

/// Best-effort cooperative process cancellation. The host must checkpoint the job
/// and remove the partial output after the child has exited.
pub fn cancel_render(child: &mut Child) -> Result<(), AdapterError> {
    child.kill()?;
    let _ = child.wait()?;
    Ok(())
}
