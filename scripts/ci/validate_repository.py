#!/usr/bin/env python3
"""Lightweight repository checks until the native app scaffold exists."""

from pathlib import Path
import sys
from html.parser import HTMLParser

ROOT = Path(__file__).resolve().parents[2]

REQUIRED_FILES = (
    "index.html",
    ".github/workflows/pages.yml",
    "docs/architecture/application-structure.md",
    "docs/architecture/processing-job-format.md",
    "docs/architecture/build-environments.md",
)


class BasicHTMLCheck(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title_depth = 0
        self.title_text = []
        self.has_viewport = False
        self.has_html = False
        self.has_body = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.has_html = True
        elif tag == "body":
            self.has_body = True
        elif tag == "title":
            self.title_depth += 1
        elif tag == "meta" and attrs.get("name", "").lower() == "viewport":
            self.has_viewport = bool(attrs.get("content"))

    def handle_endtag(self, tag):
        if tag == "title" and self.title_depth:
            self.title_depth -= 1

    def handle_data(self, data):
        if self.title_depth:
            self.title_text.append(data.strip())


def fail(message):
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main():
    for relative in REQUIRED_FILES:
        if not (ROOT / relative).is_file():
            fail(f"Required project file is missing: {relative}")

    parser = BasicHTMLCheck()
    try:
        parser.feed((ROOT / "index.html").read_text(encoding="utf-8"))
        parser.close()
    except Exception as error:
        fail(f"Could not parse index.html: {error}")

    if not parser.has_html:
        fail("index.html has no html element")
    if not parser.has_body:
        fail("index.html has no body element")
    if not parser.has_viewport:
        fail("index.html is missing a non-empty viewport meta tag")
    if not "".join(parser.title_text).strip():
        fail("index.html is missing a page title")

    print("PASS: required ViralCut files are present")
    print("PASS: current GitHub Pages entry has basic HTML structure")
    print("NOTE: native application builds are not enabled until the Tauri/Rust scaffold exists")


if __name__ == "__main__":
    main()
