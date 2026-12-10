"""ATS résumé builder endpoints (mounted on the main app by ``api.py``).

Routes:
    GET  /api/jobs/{id}/ats                 ATS report: this job's résumé (with accepted rewrites) vs the job
    POST /api/jobs/{id}/resume-suggestions  AI-suggested bullet rewrites (never applied automatically)
    GET  /api/jobs/{id}/resume-overrides    accepted rewrites for this job
    PUT  /api/jobs/{id}/resume-overrides    accept / edit / remove rewrites for this job
    GET  /api/jobs/{id}/ats-resume.docx     .docx export with accepted rewrites (First_Last_Resume.docx)
    GET  /api/resume/ats                    format/section report for the master résumé (no job)
    GET  /api/resume-skills                 vendored skill list + source / commit / licence

Shared helpers (auth check, error wrapper, config paths) are taken from ``api``
at call time, so tests that patch ``api.*`` apply here too and there is no
import cycle.
"""

from __future__ import annotations

import json
import logging
import re
import tempfile
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

import db
from modules import resume_skills
from modules.ats import PLACEHOLDER_RE, ats_report, find_placeholders, resume_filename

logger = logging.getLogger(__name__)

MAX_OVERRIDE_CHARS = 600
AI_UNAVAILABLE = "The AI provider is currently unavailable. Check your AI settings and try again."
_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])


class OverrideItem(BaseModel):
    """One accepted bullet rewrite. Empty ``text`` removes it."""

    experience_index: int = Field(ge=0, le=500)
    bullet_index: int = Field(ge=0, le=500)
    text: str = Field(default="", max_length=MAX_OVERRIDE_CHARS)


class OverridesRequest(BaseModel):
    overrides: list[OverrideItem] = Field(max_length=200)


def _load_master() -> dict[str, Any]:
    import api

    try:
        with open(api.MASTER_RESUME_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        raise HTTPException(
            status_code=400, detail="No master resume found. Upload one in Settings first."
        ) from None
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="The master resume is not a JSON object.")
    return data


def _get_job(job_id: int) -> dict[str, Any]:
    job = db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


def _master_bullet(master: dict[str, Any], ei: int, bi: int) -> str | None:
    experience = master.get("experience")
    if not isinstance(experience, list) or not (0 <= ei < len(experience)) or not isinstance(experience[ei], dict):
        return None
    bullets = experience[ei].get("bullets")
    if not isinstance(bullets, list) or not (0 <= bi < len(bullets)):
        return None
    return str(bullets[bi])


def _tailoring_from_notes(notes: str | None) -> tuple[str | None, list[str]]:
    """Recover the latest tailored summary and featured bullets that the Tailor action saved.

    ``POST /api/jobs/{id}/tailor`` stores its result only as text in
    ``tailoring_notes``; this reads the most recent block back so the export
    here matches it. Returns ``(None, [])`` when nothing can be read.
    """
    if not notes or "Tailored for:" not in notes:
        return None, []
    # Handles both note formats: the current Markdown headings and the older
    # "=== Tailored for ===" / "TAILORED SUMMARY" / "→ bullet" layout.
    block = notes.rsplit("Tailored for:", 1)[1]
    summary: str | None = None
    m = re.search(r"(?i)tailored summary[ \t]*\n+(.+?)(?:\n\s*\n|\n#|\Z)", block, flags=re.DOTALL)
    if m:
        summary = " ".join(m.group(1).split()) or None
    featured = [line.strip()[1:].strip() for line in block.splitlines() if line.strip().startswith("→")]
    section = re.search(r"(?i)#+\s*bullets to feature[ \t]*\n(.+?)(?:\n#|\Z)", block, flags=re.DOTALL)
    if section:
        featured += [ln.strip()[2:].strip() for ln in section.group(1).splitlines() if ln.strip().startswith("- ")]
    return summary, featured


def _tailoring_from_file(job_id: int) -> tuple[str | None, list[str]]:
    """The structured result the Tailor action saved to ``output/tailoring_<id>.json``."""
    import api

    try:
        data = json.loads((api.OUTPUT_DIR / f"tailoring_{int(job_id)}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None, []
    if not isinstance(data, dict):
        return None, []
    summary = data.get("tailored_summary")
    featured = [str(b) for b in data.get("bullets_to_emphasize") or [] if isinstance(b, str)]
    return (summary.strip() or None) if isinstance(summary, str) else None, featured


def _job_resume(job: dict[str, Any], master: dict[str, Any]) -> dict[str, Any]:
    """Master résumé + the job's saved tailoring (summary, bullet order) + accepted rewrites."""
    from modules.tailor import _summary_is_supported, apply_overrides

    base = dict(master)
    summary, featured = _tailoring_from_file(job["id"])
    if summary is None and not featured:
        # Jobs tailored before the structured file existed.
        summary, featured = _tailoring_from_notes(job.get("tailoring_notes"))
    if summary and _summary_is_supported(summary, master, job):
        base["summary"] = summary
    if featured:
        wanted = set(featured)
        base["experience"] = [
            {**exp, "bullets": (
                [b for b in exp.get("bullets", []) if b in wanted]
                + [b for b in exp.get("bullets", []) if b not in wanted]
            )} if isinstance(exp, dict) and isinstance(exp.get("bullets"), list) else exp
            for exp in (master.get("experience") or [])
        ]
    return apply_overrides(base, master, db.get_resume_overrides(job["id"]))


def _overrides_payload(job_id: int, master: dict[str, Any]) -> dict[str, Any]:
    items: list[dict[str, Any]] = []
    for ov in db.get_resume_overrides(job_id):
        current = _master_bullet(master, ov["experience_index"], ov["bullet_index"])
        stale = current is None or (ov.get("original") is not None and ov["original"] != current)
        items.append({
            "experience_index": ov["experience_index"],
            "bullet_index": ov["bullet_index"],
            "text": ov["text"],
            "original": current if current is not None else ov.get("original"),
            "stale": stale,
            "needs_metric": bool(PLACEHOLDER_RE.search(ov["text"])),
            "updated_at": ov["updated_at"],
        })
    return {"overrides": items}


@router.get("/api/jobs/{job_id}/ats")
def api_job_ats(job_id: int) -> dict[str, Any]:
    """Deterministic ATS report for this job's résumé (accepted rewrites applied). No AI call."""
    job = _get_job(job_id)
    master = _load_master()
    report = ats_report(_job_resume(job, master), job)
    report["attribution"] = resume_skills.ATTRIBUTION
    return report


@router.post("/api/jobs/{job_id}/resume-suggestions")
def api_resume_suggestions(job_id: int) -> dict[str, Any]:
    """Generate optional bullet rewrites. Nothing is saved or applied."""
    import api

    job = _get_job(job_id)
    master = _load_master()
    try:
        from modules.resume_suggestions import suggest_bullet_rewrites

        suggestions = suggest_bullet_rewrites(job, master)
    except HTTPException:
        raise
    except Exception as e:
        raise api._server_error(e, status_code=502, public=AI_UNAVAILABLE) from e
    return {"suggestions": suggestions}


@router.get("/api/jobs/{job_id}/resume-overrides")
def api_get_resume_overrides(job_id: int) -> dict[str, Any]:
    _get_job(job_id)
    return _overrides_payload(job_id, _load_master())


@router.put("/api/jobs/{job_id}/resume-overrides")
def api_put_resume_overrides(job_id: int, payload: OverridesRequest) -> dict[str, Any]:
    """Accept, edit or remove (empty text) rewrites for this job only.

    The master résumé file is never written. All items are validated before
    any is stored. Accepted wording never contains square brackets: a
    ``[placeholder]`` must be filled in or removed first (422).
    """
    _get_job(job_id)
    master = _load_master()
    resolved: list[tuple[OverrideItem, str, str]] = []
    for item in payload.overrides:
        original = _master_bullet(master, item.experience_index, item.bullet_index)
        if original is None:
            raise HTTPException(
                status_code=422,
                detail=f"No bullet at experience {item.experience_index}, bullet {item.bullet_index} "
                       "in the master resume.",
            )
        if "[" in item.text or "]" in item.text:
            raise HTTPException(
                status_code=422,
                detail="Fill in or remove the [placeholder] before accepting: accepted wording "
                       "can't contain square brackets.",
            )
        resolved.append((item, " ".join(item.text.split()), original))

    for item, text, original in resolved:
        if not text or text == " ".join(original.split()):
            db.delete_resume_override(job_id, item.experience_index, item.bullet_index)
        else:
            db.set_resume_override(job_id, item.experience_index, item.bullet_index, text, original)
    return _overrides_payload(job_id, master)


def _cleanup(path: str) -> None:
    try:
        Path(path).unlink(missing_ok=True)
        Path(path).parent.rmdir()
    except OSError:
        pass


@router.get("/api/jobs/{job_id}/ats-resume.docx")
def api_job_resume_docx(job_id: int) -> FileResponse:
    """Export this job's résumé (.docx) with accepted rewrites applied.

    409 while any bullet still contains a ``[placeholder]``; the response
    lists the bullets that need a number.
    """
    import api

    job = _get_job(job_id)
    master = _load_master()
    resume = _job_resume(job, master)
    pending = find_placeholders(resume)
    if pending:
        raise HTTPException(
            status_code=409,
            detail={
                "message": "Replace the bracketed placeholders with real numbers before exporting.",
                "bullets": pending,
            },
        )
    try:
        from modules.tailor import generate_resume_docx

        tmp_dir = tempfile.mkdtemp(prefix="spotlight-resume-")
        out_path = str(Path(tmp_dir) / "resume.docx")
        generate_resume_docx(resume, out_path)
    except Exception as e:
        raise api._server_error(e) from e
    return FileResponse(
        out_path,
        filename=resume_filename(resume),
        media_type=_DOCX_MIME,
        background=BackgroundTask(_cleanup, out_path),
    )


@router.get("/api/resume/ats")
def api_master_resume_ats() -> dict[str, Any]:
    """Format and section checks for the master résumé (no job, so no keyword comparison)."""
    report = ats_report(_load_master(), None)
    report["attribution"] = resume_skills.ATTRIBUTION
    return report


@router.get("/api/resume-skills")
def api_resume_skills() -> dict[str, Any]:
    """Vendored skill names/titles and where they came from (for an About note)."""
    return {"skills": resume_skills.skill_catalog(), "source": resume_skills.source_info()}
