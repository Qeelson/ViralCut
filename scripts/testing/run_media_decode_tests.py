#!/usr/bin/env python3
"""Decode generated ViralCut fixtures with FFmpeg and write a machine-readable report."""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "tests" / "media-fixtures.json"


def command(args, timeout=1800):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture-dir", type=Path, default=ROOT / "tests" / "fixtures" / "generated")
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        print("ERROR: both ffmpeg and ffprobe must be installed and available on PATH.", file=sys.stderr)
        return 2
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        version_result = command([ffmpeg, "-version"], timeout=15)
        version = version_result.stdout.splitlines()[0] if version_result.stdout else "unknown"
    except (OSError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    results = []
    failures = 0
    for fixture in manifest["fixtures"]:
        path = args.fixture_dir / fixture["file"]
        entry = {"fixtureId": fixture["id"], "file": fixture["file"], "required": fixture["required"]}
        if not path.is_file():
            entry.update(status="missing", detail="Generate fixtures before running decode tests.")
            if fixture["required"]:
                failures += 1
            results.append(entry)
            continue
        entry["sha256"] = sha256(path)
        try:
            probe = command([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)], timeout=60)
            if probe.returncode:
                raise RuntimeError(probe.stderr.strip() or "ffprobe failed")
            metadata = json.loads(probe.stdout)
            videos = [s for s in metadata.get("streams", []) if s.get("codec_type") == "video"]
            audios = [s for s in metadata.get("streams", []) if s.get("codec_type") == "audio"]
            if len(videos) != 1:
                raise RuntimeError(f"expected one video stream, found {len(videos)}")
            video = videos[0]
            expected = fixture["video"]
            for field, actual in (("codec", video.get("codec_name")), ("width", video.get("width")),
                                  ("height", video.get("height")), ("pixelFormat", video.get("pix_fmt"))):
                if actual != expected[field]:
                    raise RuntimeError(f"{field}: expected {expected[field]}, got {actual}")
            duration = float(metadata.get("format", {}).get("duration", 0))
            if duration <= 0:
                raise RuntimeError("container duration is missing or zero")
            expected_audio = fixture.get("audio")
            if bool(audios) != bool(expected_audio):
                raise RuntimeError(f"audio stream presence mismatch: expected {bool(expected_audio)}, got {bool(audios)}")
            if expected_audio:
                audio = audios[0]
                actual_audio = (audio.get("codec_name"), int(audio.get("sample_rate", 0)), int(audio.get("channels", 0)))
                expected_tuple = (expected_audio["codec"], expected_audio["sampleRate"], expected_audio["channels"])
                if actual_audio != expected_tuple:
                    raise RuntimeError(f"audio properties mismatch: expected {expected_tuple}, got {actual_audio}")
            decode = command([ffmpeg, "-v", "error", "-xerror", "-err_detect", "explode",
                              "-i", str(path), "-map", "0:v:0", "-map", "0:a?", "-f", "null", "-"], timeout=args.timeout)
            if decode.returncode:
                raise RuntimeError(decode.stderr.strip()[-2000:] or "full decode failed")
            entry.update(status="passed", durationSeconds=round(duration, 3),
                         videoCodec=video.get("codec_name"), dimensions=f'{video.get("width")}x{video.get("height")}',
                         audioStreamCount=len(audios), fullDecode=True)
            if fixture["profile"] == "vfr":
                packets = command([ffprobe, "-v", "error", "-select_streams", "v:0",
                                   "-show_entries", "packet=pts_time", "-of", "csv=p=0", str(path)], timeout=120)
                times = []
                if packets.returncode == 0:
                    for line in packets.stdout.splitlines():
                        try:
                            times.append(float(line.split(",")[0]))
                        except (ValueError, IndexError):
                            pass
                intervals = [round(b-a, 5) for a, b in zip(times, times[1:]) if b > a]
                if len(set(intervals)) < 2:
                    raise RuntimeError("VFR fixture does not contain enough distinct positive packet intervals")
                entry["distinctPacketIntervals"] = len(set(intervals))
        except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
            entry.update(status="failed", detail=str(error))
            failures += 1
        results.append(entry)
        print(f'{entry["status"].upper()}: {fixture["id"]}')

    report = {"schemaVersion": 1, "generatedAt": datetime.now(timezone.utc).isoformat(),
              "ffmpeg": version, "fixtureDirectory": str(args.fixture_dir), "results": results,
              "summary": {"passed": sum(r["status"] == "passed" for r in results),
                          "failed": sum(r["status"] == "failed" for r in results),
                          "missing": sum(r["status"] == "missing" for r in results)}}
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], sort_keys=True))
    if failures:
        print("Decode suite incomplete or failed. Missing optional fixtures are reported as skips.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
