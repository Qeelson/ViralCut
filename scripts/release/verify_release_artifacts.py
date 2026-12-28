#!/usr/bin/env python3
"""Verify a ViralCut source release archive without extracting or modifying it."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import sys
import tarfile

def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)

def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()

def safe_archive_name(name, expected_prefix):
    if not name or "\\" in name:
        return False
    path = PurePosixPath(name)
    if path.is_absolute() or any(part in ("", ".", "..") for part in path.parts):
        return False
    return bool(path.parts) and path.parts[0] == expected_prefix

def safe_link_target(member_name, link_name, expected_prefix):
    if not link_name or "\\" in link_name:
        return False
    target = PurePosixPath(link_name)
    if target.is_absolute():
        return False
    stack = list(PurePosixPath(member_name).parent.parts)
    for part in target.parts:
        if part in ("", "."):
            continue
        if part == "..":
            if not stack:
                return False
            stack.pop()
        else:
            stack.append(part)
    return bool(stack) and stack[0] == expected_prefix

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--checksum", required=True, type=Path)
    parser.add_argument("--metadata", required=True, type=Path)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--commit", required=True)
    args = parser.parse_args()
    for path in (args.archive, args.checksum, args.metadata):
        if not path.is_file() or path.is_symlink():
            fail(f"artifact is missing, not a regular file, or is a symlink: {path.name}")
    expected_name = f"ViralCut-{args.tag}-source.tar.gz"
    if args.archive.name != expected_name:
        fail(f"unexpected archive name: {args.archive.name}")
    try:
        checksum_text = args.checksum.read_text(encoding="utf-8").strip()
        metadata = json.loads(args.metadata.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        fail(f"cannot read checksum or metadata: {error}")
    match = re.fullmatch(r"([0-9a-fA-F]{64})  (.+)", checksum_text)
    if not match or match.group(2) != args.archive.name:
        fail("checksum file must contain the archive filename and a 64-character SHA-256 digest")
    actual_digest = sha256_file(args.archive)
    if not __import__("hmac").compare_digest(match.group(1).lower(), actual_digest):
        fail("archive SHA-256 does not match the checksum file")
    expected_metadata = {
        "product": "ViralCut",
        "releaseTag": args.tag,
        "sourceCommit": args.commit,
        "artifact": args.archive.name,
        "artifactType": "source-snapshot-not-installable-application",
        "sha256": actual_digest,
        "nativeApplicationArtifactsIncluded": False,
    }
    for key, value in expected_metadata.items():
        if metadata.get(key) != value:
            fail(f"release metadata field {key!r} does not match the verified artifact")
    prefix = f"ViralCut-{args.tag}"
    try:
        with tarfile.open(args.archive, mode="r:gz") as archive:
            members = archive.getmembers()
            if not members:
                fail("source archive is empty")
            for member in members:
                if not safe_archive_name(member.name, prefix):
                    fail(f"unsafe or unexpected archive path: {member.name!r}")
                if member.issym() or member.islnk():
                    if not safe_link_target(member.name, member.linkname, prefix):
                        fail(f"archive link escapes the source root: {member.name!r}")
                elif not (member.isfile() or member.isdir()):
                    fail(f"unsupported archive entry type: {member.name!r}")
    except (OSError, tarfile.TarError) as error:
        fail(f"source archive is not a valid readable gzip tar: {error}")
    print(f"PASS: SHA-256 verified for {args.archive.name}")
    print("PASS: release metadata matches the tag, source commit, and artifact digest")
    print(f"PASS: {len(members)} archive entries stay within {prefix}/")
    print("PASS: archive is classified as a source snapshot, not native installers")

if __name__ == "__main__":
    main()
