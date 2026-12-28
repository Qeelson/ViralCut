#!/usr/bin/env python3
"""Extract and verify audio from the shared ViralCut fixtures using local FFmpeg."""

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


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fixture-dir", type=Path, default=ROOT / "tests" / "fixtures" / "generated")
    parser.add_argument("--output-dir", type=Path, default=None, help="Optional directory for extracted WAV files")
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
        ffmpeg_version = version_result.stdout.splitlines()[0] if version_result.stdout else "unknown"
    except (OSError, json.JSONDecodeError, subprocess.TimeoutExpired) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2

    if args.output_dir:
        args.output_dir.mkdir(parents=True, exist_ok=True)
    results, failures = [], 0
    with tempfile.TemporaryDirectory(prefix="viralcut-audio-") as temporary:
        temp_dir = Path(temporary)
        for fixture in manifest["fixtures"]:
            source = args.fixture_dir / fixture["file"]
            item = {"fixtureId": fixture["id"], "sourceFile": fixture["file"], "required": fixture["required"]}
            expected = fixture.get("audio")
            if not source.is_file():
                item.update(status="missing", detail="Generate the shared media fixtures first.")
                if fixture["required"]:
                    failures += 1
                results.append(item)
                continue
            item["sourceSha256"] = digest(source)
            if expected is None:
                probe = run([ffprobe, "-v", "error", "-select_streams", "a", "-show_entries",
                             "stream=index", "-of", "json", str(source)], 60)
                try:
                    streams = json.loads(probe.stdout).get("streams", []) if probe.returncode == 0 else ["probe-error"]
                    if streams:
                        raise RuntimeError("fixture declares no audio but an audio stream was found")
                    item.update(status="passed", audioPresent=False, extraction="correctly skipped")
                except (ValueError, RuntimeError) as error:
                    item.update(status="failed", detail=str(error))
                    failures += 1
                results.append(item)
                print(f'{item["status"].upper()}: {fixture["id"]}')
                continue

            output = (args.output_dir / (source.stem + "-extracted.wav")) if args.output_dir else (temp_dir / (source.stem + ".wav"))
            try:
                extract = run([ffmpeg, "-hide_banner", "-v", "error", "-xerror", "-i", str(source),
                               "-map", "0:a:0", "-vn", "-sn", "-dn", "-c:a", "pcm_s16le",
                               "-ar", str(expected["sampleRate"]), "-ac", str(expected["channels"]),
                               "-f", "wav", "-y", str(output)], args.timeout)
                if extract.returncode:
                    raise RuntimeError(extract.stderr.strip()[-2000:] or "audio extraction failed")
                probe = run([ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries",
                             "stream=codec_name,sample_rate,channels,duration:format=duration",
                             "-of", "json", str(output)], 60)
                if probe.returncode:
                    raise RuntimeError(probe.stderr.strip() or "extracted audio probe failed")
                info = json.loads(probe.stdout)
                streams = info.get("streams", [])
                if len(streams) != 1:
                    raise RuntimeError(f"expected one extracted audio stream, found {len(streams)}")
                stream = streams[0]
                actual = (stream.get("codec_name"), int(stream.get("sample_rate", 0)), int(stream.get("channels", 0)))
                required = ("pcm_s16le", expected["sampleRate"], expected["channels"])
                if actual != required:
                    raise RuntimeError(f"extracted PCM properties mismatch: expected {required}, got {actual}")
                source_duration = float(fixture["video"]["durationSeconds"])
                duration = float(stream.get("duration") or info.get("format", {}).get("duration") or 0)
                tolerance = max(0.15, source_duration * 0.02)
                if duration <= 0 or abs(duration - source_duration) > tolerance:
                    raise RuntimeError(f"extracted audio duration {duration:.3f}s differs from source duration {source_duration:.3f}s (tolerance {tolerance:.3f}s)")
                item.update(status="passed", audioPresent=True, outputCodec=actual[0],
                            sampleRate=actual[1], channels=actual[2], durationSeconds=round(duration, 3),
                            outputSha256=digest(output))
                if args.output_dir:
                    item["outputFile"] = output.name
            except (RuntimeError, ValueError, KeyError, subprocess.TimeoutExpired, OSError) as error:
                item.update(status="failed", detail=str(error))
                failures += 1
            results.append(item)
            print(f'{item["status"].upper()}: {fixture["id"]}')

    report = {"schemaVersion": 1, "generatedAt": datetime.now(timezone.utc).isoformat(),
              "ffmpeg": ffmpeg_version, "results": results,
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
