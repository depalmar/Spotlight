"""Gap recommendations endpoints (mounted on the main app by ``api.py``).

Routes:
    GET  /api/analytics/gap-recommendations[?job_id=]   the saved recommendations (re-validated), whether the
                                                         top gaps changed since, the cost of a new run; no AI
    POST /api/analytics/gap-recommendations             make them with ONE AI call (single-flight; validated;
                                                         stored in ``schema_meta``)

Spending AI credits is POST only, and nothing here runs on ingest. Pure logic
lives in ``modules/gap_plan.py``.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

import db
from config import CANDIDATE_PROFILE_PATH, MASTER_RESUME_PATH
from modules import ai_client, gap_plan

logger = logging.getLogger(__name__)

UNAVAILABLE = (
    "The recommendations could not be made: the AI provider is unavailable or its reply failed the checks. "
    "Nothing was saved; check your AI settings and try again."
)
TOO_FEW_GAPS = (
    f"Recommendations need at least {gap_plan.MIN_GAPS} skill gaps that show up in good-fit jobs (Fit 60+) "
    "and are not in your profile yet. Score more jobs first."
)


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])

# Single flight: a paid AI call, so never two at once.
_lock = threading.Lock()


def _load_json(path: Any) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _inputs() -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    """(profile, résumé, the top gaps a run would send now)."""
    profile, resume = _load_json(CANDIDATE_PROFILE_PATH), _load_json(MASTER_RESUME_PATH)
    return profile, resume, gap_plan.top_gaps(db.get_all_jobs(), profile)


def _view(profile: dict[str, Any], resume: dict[str, Any], gaps: list[dict[str, Any]]) -> dict[str, Any]:
    provider, model = ai_client.active_model()
    chars = len(gap_plan.build_system()) + len(gap_plan.build_prompt(gaps, profile, resume))
    return gap_plan.view(
        db.get_meta(gap_plan.META_KEY), gaps,
        cost=gap_plan.one_call_cost(provider, model, chars),
        running=_lock.locked(), problem=ai_client.ai_setup_problem(),
    )


@router.get("/api/analytics/gap-recommendations")
def api_gap_recommendations(job_id: int | None = None) -> dict[str, Any]:
    """The saved recommendations and what a new run would cost. No AI.

    With ``job_id``, ``job_gaps`` lists that job's own gaps that have a saved
    recommendation (same grouping as the Analytics gaps), for the job page.
    """
    job = None
    if job_id is not None:
        job = db.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
    out = _view(*_inputs())
    if job is not None:
        out["job_gaps"] = gap_plan.job_gaps(job, out["recommendations"])
    return out


@router.post("/api/analytics/gap-recommendations")
def api_make_gap_recommendations() -> dict[str, Any]:
    """Turn the top recurring gaps into concrete steps with ONE AI call; the validated result is saved.

    400 with fewer than two gaps or without an AI provider; 409 while a run is
    in progress; 502 when the provider fails or the reply fails validation
    (nothing is saved then, and an earlier result stays).
    """
    profile, resume, gaps = _inputs()
    if len(gaps) < gap_plan.MIN_GAPS:
        raise HTTPException(status_code=400, detail=TOO_FEW_GAPS)
    problem = ai_client.ai_setup_problem()
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    if not _lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="Recommendations are already being made. Wait for them to finish.")
    try:
        try:
            result = ai_client.call_ai_json(
                gap_plan.build_prompt(gaps, profile, resume), system=gap_plan.build_system(),
                max_tokens=gap_plan.MAX_TOKENS,
            )
            items = gap_plan.validate_recommendations(result, gap_plan.gap_labels(gaps))
        except Exception as e:
            logger.warning("Gap recommendations failed: %s", e)
            raise HTTPException(status_code=502, detail=UNAVAILABLE) from e
        _, model = ai_client.active_model()
        rec = gap_plan.record(items, model=model, input_fp=gap_plan.input_fingerprint(gaps))
        db.set_meta(gap_plan.META_KEY, json.dumps(rec))
    finally:
        _lock.release()
    return _view(profile, resume, gaps)
