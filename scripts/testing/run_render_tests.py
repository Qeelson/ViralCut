#!/usr/bin/env python3
"""Render deterministic short MP4 outputs from shared fixtures and verify them."""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "tests" / "media-fixtures.json"


def run(args, timeout):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture-dir", type=Path, default=ROOT / "tests" / "fixtures" / "generated")
    parser.add_argument("--output-dir", type=Path, default=None)
    parser.add_argument("--report", type=Path, default=None)
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()
    ffmpeg, ffprobe = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        print("ERROR: ffmpeg and ffprobe are required on PATH.", file=sys.stderr)
        return 2
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        version_result = run([ffmpeg, "-version"], 15)
        version = version_result.stdout.splitlines()[0] if version_result.stdout else "unknown"
    except (OSError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    if args.output_dir:
        args.output_dir.mkdir(parents=True, exist_ok=True)
    results, failures = [], 0
    with tempfile.TemporaryDirectory(prefix="viralcut-render-") as temp:
        for fixture in manifest["fixtures"]:
            source = args.fixture_dir / fixture["file"]
            item = {"fixtureId": fixture["id"], "required": fixture["required"]}
            if not source.is_file():
                item.update(status="missing", detail="Generate shared fixtures before rendering.")
                if fixture["required"]:
                    failures += 1
                results.append(item)
                continue
            item["sourceSha256"] = sha(source)
            output = ((args.output_dir / (source.stem + "-rendered.mp4")) if args.output_dir
                      else Path(temp) / (source.stem + "-rendered.mp4"))
            try:
                # Normalize to a broadly supported H.264/AAC MP4 profile, retaining source geometry.
                command = [ffmpeg, "-hide_banner", "-v", "error", "-xerror", "-i", str(source),
                           "-map", "0:v:0", "-map", "0:a?", "-vf", "setsar=1",
                           "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
                           "-pix_fmt", "yuv420p", "-fps_mode", "vfr"]
                if fixture.get("audio"):
                    command += ["-c:a", "aac", "-b:a", "128k"]
                command += ["-movflags", "+faststart", "-y", str(output)]
                encoded = run(command, args.timeout)
                if encoded.returncode:
                    raise RuntimeError(encoded.stderr.strip()[-2000:] or "FFmpeg render failed")
                probe = run([ffprobe, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)], 60)
                if probe.returncode:
                    raise RuntimeError(probe.stderr.strip() or "rendered output probe failed")
                data = json.loads(probe.stdout)
                videos = [s for s in data.get("streams", []) if s.get("codec_type") == "video"]
                audios = [s for s in data.get("streams", []) if s.get("codec_type") == "audio"]
                if len(videos) != 1:
                    raise RuntimeError(f"expected one rendered video stream, found {len(videos)}")
                video = videos[0]
                expected_video = fixture["video"]
                if (video.get("codec_name") != "h264" or video.get("width") != expected_video["width"]
                        or video.get("height") != expected_video["height"] or video.get("pix_fmt") != "yuv420p"):
                    raise RuntimeError("rendered video codec, dimensions, or pixel format do not match the output contract")
                if bool(audios) != bool(fixture.get("audio")):
                    raise RuntimeError("rendered audio stream presence differs from source fixture expectation")
                if audios and audios[0].get("codec_name") != "aac":
                    raise RuntimeError("rendered audio is not AAC")
                duration = float(data.get("format", {}).get("duration", 0))
                source_duration = float(expected_video["durationSeconds"])
                if duration <= 0 or abs(duration-source_duration) > max(0.25, source_duration*0.03):
                    raise RuntimeError(f"render duration {duration:.3f}s differs from source {source_duration:.3f}s")
                decoded = run([ffmpeg, "-hide_banner", "-v", "error", "-xerror", "-i", str(output),
                               "-map", "0:v:0", "-map", "0:a?", "-f", "null", "-"], args.timeout)
                if decoded.returncode:
                    raise RuntimeError(decoded.stderr.strip()[-2000:] or "full output decode failed")
                item.update(status="passed", outputSha256=sha(output), outputCodec="h264",
                            width=video["width"], height=video["height"], durationSeconds=round(duration, 3),
                            audioStreamCount=len(audios), fullDecode=True)
                if args.output_dir:
                    item["outputFile"] = output.name
            except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired, OSError) as error:
                item.update(status="failed", detail=str(error))
                failures += 1
            results.append(item)
            print(f'{item["status"].upper()}: {fixture["id"]}')

    report = {"schemaVersion": 1, "generatedAt": datetime.now(timezone.utc).isoformat(),
              "ffmpeg": version, "results": results,
              "summary": {"passed": sum(x["status"] == "passed" for x in results),
                          "failed": sum(x["status"] == "failed" for x in results),
                          "missing": sum(x["status"] == "missing" for x in results)}}
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], sort_keys=True))
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
