#!/usr/bin/env python3
"""Generate local ViralCut media fixtures with FFmpeg; never uploads media."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "tests" / "media-fixtures.json"
DEFAULT_OUTPUT = ROOT / "tests" / "fixtures" / "generated"


def run(command):
    return subprocess.run(command, check=False, capture_output=True, text=True)


def base_inputs(duration, size, rate="30"):
    return [
        "-f", "lavfi", "-i",
        f"testsrc2=size={size}:rate={rate}:duration={duration}",
        "-f", "lavfi", "-i",
        f"sine=frequency=440:sample_rate=48000:duration={duration}",
    ]


def encode_args(output, video_codec="libx264", crf="23", audio=True):
    args = ["-map", "0:v:0"]
    if audio:
        args += ["-map", "1:a:0"]
    args += ["-c:v", video_codec]
    if video_codec == "libx265":
        args += ["-x265-params", "log-level=error"]
    else:
        args += ["-preset", "ultrafast"]
    args += ["-crf", crf, "-pix_fmt", "yuv420p"]
    if audio:
        args += ["-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-shortest"]
    args += ["-movflags", "+faststart", "-y", str(output)]
    return args


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=["baseline", "long", "hevc", "vfr", "portrait", "no-audio", "all"], default="all")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--long-duration", type=int, default=300, help="Long fixture duration in seconds (default: 300)")
    args = parser.parse_args()

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("ERROR: FFmpeg was not found on PATH.", file=sys.stderr)
        return 2
    try:
        version = run([ffmpeg, "-version"])
        if version.returncode:
            raise RuntimeError(version.stderr.strip() or "FFmpeg version check failed")
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, RuntimeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    profiles = [args.profile] if args.profile != "all" else [
        "baseline", "long", "hevc", "vfr", "portrait", "no-audio"
    ]
    args.output_dir.mkdir(parents=True, exist_ok=True)
    failed = []
    for fixture in manifest["fixtures"]:
        profile = fixture["profile"]
        if profile not in profiles:
            continue
        output = args.output_dir / fixture["file"]
        duration = args.long_duration if profile == "long" else fixture["video"]["durationSeconds"]
        if profile == "baseline":
            command = [ffmpeg, "-hide_banner", "-loglevel", "error", *base_inputs(duration, "1920x1080"),
                       *encode_args(output)]
        elif profile == "long":
            command = [ffmpeg, "-hide_banner", "-loglevel", "error", *base_inputs(duration, "1280x720"),
                       *encode_args(output, crf="28")]
        elif profile == "hevc":
            command = [ffmpeg, "-hide_banner", "-loglevel", "error", *base_inputs(duration, "1280x720"),
                       *encode_args(output, video_codec="libx265")]
        elif profile == "vfr":
            command = [ffmpeg, "-hide_banner", "-loglevel", "error",
                       "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=8",
                       "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=8",
                       "-vf", "setpts=if(lt(N,120),N/(30*TB),(4+(N-120)*1.5)/(30*TB))",
                       "-fps_mode", "vfr", *encode_args(output)]
        elif profile == "portrait":
            command = [ffmpeg, "-hide_banner", "-loglevel", "error", *base_inputs(duration, "720x1280"),
                       *encode_args(output)]
        else:
            command = [ffmpeg, "-hide_banner", "-loglevel", "error",
                       "-f", "lavfi", "-i", f"testsrc2=size=1280x720:rate=30:duration={duration}",
                       *encode_args(output, audio=False)]

        result = run(command)
        if result.returncode:
            message = (result.stderr or "FFmpeg failed").strip().splitlines()[-1]
            if profile == "hevc" and fixture["required"] is False:
                print(f"SKIP optional {fixture['id']}: {message}")
                continue
            failed.append(f"{fixture['id']}: {message}")
            print(f"FAIL {fixture['id']}: {message}", file=sys.stderr)
        else:
            print(f"GENERATED {fixture['id']}: {output}")

    print("FFmpeg: " + (version.stdout.splitlines()[0] if version.stdout else "version unavailable"))
    if failed:
        print("One or more required fixture profiles failed.", file=sys.stderr)
        return 1
    print("Fixture generation finished. Probe files and record SHA-256 before compatibility runs.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
