#!/usr/bin/env python3
"""Verify exported MP4 files for integrity, metadata, containment, and full decode."""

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


def run(command, timeout):
    return subprocess.run(command, capture_output=True, text=True, timeout=timeout, check=False)


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def inside(path, parent):
    try:
        path.relative_to(parent)
        return True
    except ValueError:
        return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--export-dir", type=Path, default=ROOT / "tests" / "fixtures" / "rendered")
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        print("ERROR: ffmpeg and ffprobe must be installed and available on PATH.", file=sys.stderr)
        return 2
    try:
        export_dir = args.export_dir.resolve(strict=True)
        if not export_dir.is_dir():
            raise ValueError("export directory is not a directory")
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        version_result = run([ffmpeg, "-version"], 15)
        ffmpeg_version = version_result.stdout.splitlines()[0] if version_result.stdout else "unknown"
    except (OSError, ValueError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    expected = {Path(item["file"]).stem + "-rendered.mp4": item for item in manifest["fixtures"]}
    results, failures = [], 0
    for name, fixture in expected.items():
        path = export_dir / name
        entry = {"fixtureId": fixture["id"], "file": name, "required": fixture["required"]}
        try:
            if not path.exists():
                entry.update(status="missing", detail="Expected export is absent.")
                if fixture["required"]:
                    failures += 1
                results.append(entry)
                continue
            if path.is_symlink() or not path.is_file():
                raise ValueError("export must be a regular file, not a symlink or special file")
            resolved = path.resolve(strict=True)
            if not inside(resolved, export_dir):
                raise ValueError("export resolves outside the selected export directory")
            if path.suffix.lower() != ".mp4" or path.stat().st_size < 1024:
                raise ValueError("export must be a non-empty MP4 file of at least 1 KiB")
            probe = run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)], 60)
            if probe.returncode:
                raise ValueError(probe.stderr.strip() or "ffprobe could not read export")
            data = json.loads(probe.stdout)
            videos = [stream for stream in data.get("streams", []) if stream.get("codec_type") == "video"]
            audios = [stream for stream in data.get("streams", []) if stream.get("codec_type") == "audio"]
            if len(videos) != 1:
                raise ValueError(f"expected exactly one video stream, found {len(videos)}")
            video = videos[0]
            expected_video = fixture["video"]
            if (video.get("codec_name") != "h264" or video.get("pix_fmt") != "yuv420p"
                    or video.get("width") != expected_video["width"]
                    or video.get("height") != expected_video["height"]):
                raise ValueError("video stream does not match the H.264/yuv420p fixture output contract")
            if bool(audios) != bool(fixture.get("audio")):
                raise ValueError("audio stream presence does not match the source fixture")
            if audios and audios[0].get("codec_name") != "aac":
                raise ValueError("audio stream is not AAC")
            duration = float(data.get("format", {}).get("duration", 0))
            target = float(expected_video["durationSeconds"])
            if duration <= 0 or abs(duration-target) > max(0.25, target*0.03):
                raise ValueError(f"export duration {duration:.3f}s is outside tolerance for {target:.3f}s")
            decoded = run([ffmpeg, "-hide_banner", "-v", "error", "-xerror", "-i", str(path),
                           "-map", "0:v:0", "-map", "0:a?", "-f", "null", "-"], args.timeout)
            if decoded.returncode:
                raise ValueError(decoded.stderr.strip()[-2000:] or "full export decode failed")
            entry.update(status="passed", sizeBytes=path.stat().st_size, sha256=digest(path),
                         durationSeconds=round(duration, 3), videoCodec=video["codec_name"],
                         dimensions=f'{video["width"]}x{video["height"]}',
                         audioStreamCount=len(audios), fullDecode=True)
        except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
            entry.update(status="failed", detail=str(error))
            failures += 1
        results.append(entry)
        print(f'{entry["status"].upper()}: {name}')

    # Detect interrupted or unexpected outputs without deleting or modifying user files.
    unexpected = []
    for path in export_dir.iterdir():
        if path.name.endswith((".part", ".tmp", ".partial")) or path.name not in expected:
            unexpected.append(path.name)
    report = {"schemaVersion": 1, "generatedAt": datetime.now(timezone.utc).isoformat(),
              "ffmpeg": ffmpeg_version, "exportDirectory": str(export_dir), "results": results,
              "unexpectedOrPartialFiles": sorted(unexpected),
              "summary": {"passed": sum(x["status"] == "passed" for x in results),
                          "failed": sum(x["status"] == "failed" for x in results),
                          "missing": sum(x["status"] == "missing" for x in results),
                          "unexpected": len(unexpected)}}
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], sort_keys=True))
    if failures or unexpected:
        print("Export verification found missing, invalid, partial, or unexpected files.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
