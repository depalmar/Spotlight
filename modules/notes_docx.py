"""Render a job's Markdown notes (interview prep) as a plain .docx.

Only the Markdown the app itself writes is understood: ``#`` headings, ``-`` /
``*`` / ``1.`` list items, paragraphs and ``**bold**``. Anything else is kept as
plain text. Notes saved by older versions used ad-hoc markers (``=== Title ===``,
``** Section **``, ``→`` bullets); they are read the same way as on screen
(``frontend/src/notesFormat.js``). No AI is involved.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from docx import Document
from docx.shared import Inches, Pt

# python-docx refuses characters XML 1.0 cannot hold.
_XML_INVALID = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
_LEGACY_TITLE = re.compile(r"^={3,}\s*(.+?)\s*={3,}$")
_LEGACY_SECTION = re.compile(r"^\*\*\s+(.+?)\s+\*\*$")
_HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
_BULLET = re.compile(r"^\s*(?:[-*+•→])\s+(.*)$")
_NUMBERED = re.compile(r"^\s*\d{1,3}[.)]\s+(.*)$")
_BOLD = re.compile(r"\*\*(.+?)\*\*|__(.+?)__")
_INLINE_MARKS = re.compile(r"(?<![\w*])[*_](?=\S)(.+?)(?<=\S)[*_](?![\w*])|`([^`]+)`")
_LINK = re.compile(r"\[([^\]]+)\]\([^)]*\)")


def _clean(text: str) -> str:
    return _XML_INVALID.sub("", text)


def _add_runs(paragraph: Any, text: str) -> None:
    """Add ``text`` to ``paragraph``: ``**bold**`` as bold runs, other marks dropped."""
    text = _LINK.sub(r"\1", text)
    pos = 0
    for m in _BOLD.finditer(text):
        if m.start() > pos:
            paragraph.add_run(_plain(text[pos:m.start()]))
        paragraph.add_run(_plain(m.group(1) or m.group(2))).bold = True
        pos = m.end()
    if pos < len(text):
        paragraph.add_run(_plain(text[pos:]))


def _plain(text: str) -> str:
    return _clean(_INLINE_MARKS.sub(lambda m: m.group(1) or m.group(2) or "", text))


def notes_to_docx(markdown: str, output_path: str | Path, title: str | None = None) -> Path:
    """Write ``markdown`` as a .docx at ``output_path`` and return the resolved path.

    The path must be inside ``OUTPUT_DIR`` or the temp folder
    (``modules.output_paths``); it is never built from job data.
    """
    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    for section in doc.sections:
        section.top_margin = section.bottom_margin = Inches(0.9)
        section.left_margin = section.right_margin = Inches(1.0)

    if title:
        doc.add_heading(_clean(" ".join(title.split())), level=1)

    paragraph_lines: list[str] = []

    def flush() -> None:
        if paragraph_lines:
            _add_runs(doc.add_paragraph(), " ".join(paragraph_lines))
            paragraph_lines.clear()

    for raw in str(markdown or "").splitlines():
        line = raw.strip()
        if not line:
            flush()
            continue
        legacy = _LEGACY_TITLE.match(line)
        heading = _HEADING.match(line)
        section = _LEGACY_SECTION.match(line)
        bullet = _BULLET.match(raw)
        numbered = _NUMBERED.match(raw)
        if legacy or heading or section:
            flush()
            if legacy:
                level, text = 2, legacy.group(1)
            elif heading:
                level, text = min(len(heading.group(1)), 4), heading.group(2)
            else:
                level, text = 3, section.group(1)
            if title and level == 1:
                level = 2  # the title is the only level-1 heading
            doc.add_heading(_plain(_BOLD.sub(lambda m: m.group(1) or m.group(2), text)), level=level)
        elif bullet:
            flush()
            _add_runs(doc.add_paragraph(style="List Bullet"), bullet.group(1))
        elif numbered:
            flush()
            _add_runs(doc.add_paragraph(style="List Number"), numbered.group(1))
        else:
            paragraph_lines.append(line)
    flush()

    from modules.output_paths import prepare_output_file, restrict

    target = prepare_output_file(output_path)
    doc.save(str(target))
    restrict(target)
    return target
