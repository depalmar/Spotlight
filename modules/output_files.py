"""The documents Spotlight keeps in ``OUTPUT_DIR``, for the Files view.

Only names the app itself writes are recognised, each by an allow-list pattern
keyed by type; the number in the name is the job id. Everything else in the
folder (a user's own file, a ``.tmp``, a folder, a link) is neither listed nor
served nor deleted. A name is also refused when it is a symbolic link or other
reparse point, or when it resolves anywhere but directly inside ``OUTPUT_DIR``.

Writers of these files: ``POST /api/jobs/{id}/tailor`` (``resume_<id>.docx``,
``tailoring_<id>.docx`` with the tailoring notes, and ``tailoring_<id>.json``,
the structured result the exports read), ``POST /api/jobs/{id}/cover-letter``
(``cover_letter_<id>.docx``), the same actions in the Streamlit app, and the
demo seeder. ATS résumé and interview prep exports are built in a temporary
folder when downloaded and removed afterwards, so they never appear here.
"""

from __future__ import annotations

import os
import re
import stat
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_ID = r"([1-9][0-9]{0,9})"

# kind -> (pattern, label, media type). Order is the order the UI lists the types in.
KINDS: dict[str, tuple[re.Pattern[str], str, str]] = {
    "resume": (
        re.compile(rf"resume_{_ID}\.docx"),
        "Tailored résumé",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    "cover_letter": (
        re.compile(rf"cover_letter_{_ID}\.docx"),
        "Cover letter",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    # The readable notes (.docx). The .json beside it is data for the exports:
    # listed only when no .docx exists for that job (files from older versions).
    "tailoring": (
        re.compile(rf"tailoring_{_ID}\.(?:docx|json)"),
        "Tailoring notes",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
}

# Job columns that point at a generated file, by kind (cleared when that file is deleted).
PATH_COLUMNS = {"resume": "tailored_resume_path", "cover_letter": "cover_letter_path"}

_REPARSE_POINT = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)


class FileRefused(ValueError):
    """The name is not one of the app's own documents, or is not safe to touch."""


def output_dir() -> Path:
    """``OUTPUT_DIR``, read at call time (tests patch ``config.OUTPUT_DIR``)."""
    import config

    return Path(config.OUTPUT_DIR)


def classify(name: object) -> tuple[str, int] | None:
    """``(kind, job_id)`` when ``name`` is exactly one of the app's own file names, else None."""
    if not isinstance(name, str) or len(name) > 64:
        return None
    for kind, (pattern, _label, _mime) in KINDS.items():
        m = pattern.fullmatch(name)
        if m:
            return kind, int(m.group(1))
    return None


def _is_link(st: os.stat_result) -> bool:
    """A symbolic link, or on Windows any reparse point (junction, mount point, cloud placeholder)."""
    if stat.S_ISLNK(st.st_mode):
        return True
    return bool(getattr(st, "st_file_attributes", 0) & _REPARSE_POINT)


def _iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _created(st: os.stat_result) -> float:
    birth = getattr(st, "st_birthtime", None)
    if isinstance(birth, (int, float)) and birth > 0:
        return float(birth)
    # Windows reports creation time as st_ctime; elsewhere st_ctime is the last
    # metadata change, so the earlier of it and the modification time is the best guess.
    return st.st_ctime if os.name == "nt" else min(st.st_ctime, st.st_mtime)


def resolve(name: object) -> tuple[Path, str, int]:
    """The checked path, kind and job id for ``name``; FileRefused or FileNotFoundError otherwise.

    Refuses anything that is not an allow-listed name, a symbolic link or
    reparse point, anything that is not a regular file, and anything whose
    real location is not directly inside ``OUTPUT_DIR`` (which also covers a
    parent folder swapped for a link).
    """
    found = classify(name)
    if found is None:
        raise FileRefused("Not a file Spotlight generated.")
    kind, job_id = found
    root = output_dir()
    path = root / str(name)
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        raise
    except OSError as e:
        raise FileNotFoundError(str(name)) from e
    if _is_link(st):
        raise FileRefused("Links are not served.")
    if not stat.S_ISREG(st.st_mode):
        raise FileRefused("Not a regular file.")
    try:
        real = path.resolve(strict=True)
        real_root = root.resolve(strict=True)
    except OSError as e:
        raise FileNotFoundError(str(name)) from e
    if real.parent != real_root or real.name != path.name:
        raise FileRefused("Outside the output folder.")
    return real, kind, job_id


def list_files() -> list[dict[str, Any]]:
    """Every allow-listed regular file directly in ``OUTPUT_DIR``, newest change first.

    Each entry: ``name, kind, label, job_id, size, created_at, modified_at``
    (UTC ISO). Links, folders and other names are skipped silently.
    """
    root = output_dir()
    out: list[dict[str, Any]] = []
    try:
        entries = list(os.scandir(root))
    except OSError:
        return out
    for entry in entries:
        found = classify(entry.name)
        if found is None:
            continue
        try:
            st = entry.stat(follow_symlinks=False)
        except OSError:
            continue
        if _is_link(st) or not stat.S_ISREG(st.st_mode):
            continue
        kind, job_id = found
        out.append({
            "name": entry.name,
            "kind": kind,
            "label": KINDS[kind][1],
            "job_id": job_id,
            "size": int(st.st_size),
            "created_at": _iso(_created(st)),
            "modified_at": _iso(st.st_mtime),
            "_mtime": st.st_mtime,
        })
    readable = {f["job_id"] for f in out if f["kind"] == "tailoring" and f["name"].endswith(".docx")}
    out = [f for f in out if not (f["kind"] == "tailoring" and f["name"].endswith(".json") and f["job_id"] in readable)]
    out.sort(key=lambda f: (f["_mtime"], f["name"]), reverse=True)
    for f in out:
        del f["_mtime"]
    return out


def media_type(kind: str, name: str = "") -> str:
    """The download type: the kind's, except JSON for an older ``tailoring_<id>.json``."""
    return "application/json" if name.endswith(".json") else KINDS[kind][2]


def companion(path: Path, kind: str) -> Path | None:
    """The file that goes with ``path`` when it is deleted: a tailoring .docx takes its .json along.

    Otherwise the .json (data the exports read) would show up in Files again
    as soon as the readable notes were gone.
    """
    if kind == "tailoring" and path.suffix == ".docx":
        other = path.with_suffix(".json")
        return other if classify(other.name) else None
    return None


def kinds() -> list[dict[str, str]]:
    """The recognised types, for the UI's type filter."""
    return [{"kind": k, "label": label} for k, (_p, label, _m) in KINDS.items()]


def points_at(stored: object, path: Path) -> bool:
    """True when a job's stored path (``tailored_resume_path`` etc.) is this file."""
    if not isinstance(stored, str) or not stored.strip():
        return False
    try:
        return Path(stored).resolve() == path
    except (OSError, ValueError):
        return False
