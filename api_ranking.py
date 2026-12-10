"""Ranking and AI-exposure endpoints (mounted on the main app by ``api.py``).

Routes:
    GET  /api/ranking                          presets, custom factors, active weights, per-factor coverage
    PUT  /api/ranking                          save them; re-scores every job WITHOUT AI when the result changes
    GET  /api/ranking/score-factors/estimate   cost estimate for scoring custom factors on jobs that lack them
    POST /api/ranking/score-factors            run it in the background (single-flight; one AI call per job)
    GET  /api/ranking/score-factors/status     progress of the last run
    POST /api/jobs/{id}/ai-risk                AI-exposure estimate for one job (one AI call)
    GET  /api/jobs/ai-risk-top/estimate        cost estimate for the top matches (Fit 70+) without an estimate
    POST /api/jobs/ai-risk-top                 run it in the background (single-flight; one AI call per job)
    GET  /api/jobs/ai-risk-top/status          progress of the last run

Everything that spends AI credits is POST. Nothing here runs on ingest; the
opt-in automatic estimate for new top matches is ``modules/ai_risk_auto.py``.
Shared helpers are taken from ``api`` at call time (no import cycle; tests that
patch ``api.*`` apply here too).
"""

from __future__ import annotations

import logging
import threading
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

import db
from modules import ai_client, ai_risk, ai_risk_auto, factor_scoring, ranking
from modules.scorer import is_ai_scored, rescore_without_ai, unscored_custom_factors

logger = logging.getLogger(__name__)

TOP_MATCH_ROLE_FIT = 70
# Most jobs one bulk AI-exposure run will process (best fit first).
AI_RISK_BULK_MAX = 100
AI_RISK_UNAVAILABLE = (
    "The AI exposure estimate could not be made: the AI provider is unavailable or its reply "
    "failed validation. Nothing was saved; check your AI settings and try again."
)
# Output-token allowances for the pre-run estimates (small JSON replies).
_RISK_OUTPUT_TOKENS = 250
_FACTOR_OUTPUT_TOKENS_BASE = 40
_FACTOR_OUTPUT_TOKENS_EACH = 50
# Claude models bill their thinking as output; same ratio api.py uses for re-scoring.
_CLAUDE_OUTPUT_FACTOR = 2.25


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])

_state_lock = threading.Lock()
_factor_state: dict[str, Any] = {}
_risk_state: dict[str, Any] = {}


# --- Ranking configuration -------------------------------------------------------


class RankingRequest(BaseModel):
    """Size caps only; the rules live in ``ranking.validate_payload``."""

    active_preset: str = Field(default=ranking.CUSTOM_PRESET_ID, max_length=32)
    custom_weights: dict[str, Any] = Field(max_length=16)
    presets: list[dict[str, Any]] = Field(default_factory=list, max_length=ranking.MAX_USER_PRESETS)
    custom_factors: list[dict[str, Any]] = Field(default_factory=list, max_length=ranking.MAX_CUSTOM_FACTORS)


def _coverage(cfg: dict[str, Any], jobs: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    """Per custom factor: how many active jobs have a score for its current wording."""
    out = {f["id"]: {"scored": 0, "total": len(jobs)} for f in ranking.custom_factors(cfg)}
    for job in jobs:
        missing = {f["id"] for f in unscored_custom_factors(job, cfg)}
        for factor_id in out:
            if factor_id not in missing:
                out[factor_id]["scored"] += 1
    return out


def _ranking_out(cfg: dict[str, Any]) -> dict[str, Any]:
    jobs = db.get_all_jobs()
    return {
        **ranking.public_config(cfg),
        "coverage": _coverage(cfg, jobs),
        "ai_risk_estimated": sum(1 for j in jobs if ai_risk.stored_ai_risk(j) is not None),
        "jobs": len(jobs),
    }


def _scoring_signature(cfg: dict[str, Any]) -> tuple[Any, ...]:
    """What a stored score depends on: the active preset and the factor wordings."""
    preset = ranking.active_preset(cfg)
    return (preset["id"], preset["name"], tuple(sorted(preset["weights"].items())),
            tuple((f["id"], f["fp"]) for f in cfg["custom_factors"]))


def rescore_all_without_ai(cfg: dict[str, Any]) -> int:
    """Recompute every job's total from its stored factor scores. No AI calls."""
    changed = 0
    for job in db.get_all_jobs(include_archived=True):
        try:
            scores = rescore_without_ai(job, cfg)
            if (scores["score_total"] != job.get("score_total")
                    or scores["score_breakdown"] != job.get("score_breakdown")):
                db.update_job(job["id"], **scores)
                changed += 1
        except Exception as e:
            logger.warning("Re-rank failed for job %s: %s", job.get("id"), e)
    return changed


@router.get("/api/ranking")
def api_get_ranking() -> dict[str, Any]:
    """Presets, custom factors and the active weights (free: no AI)."""
    return _ranking_out(ranking.load_config())


@router.put("/api/ranking")
def api_put_ranking(payload: RankingRequest) -> dict[str, Any]:
    """Save presets and custom factors, then re-rank every job without AI.

    Factor scores are stored per job, so a new preset or new weights only need
    the totals recomputed. A new or reworded custom factor has no scores yet:
    it counts as a neutral 50 until ``POST /api/ranking/score-factors`` runs.
    """
    before = _scoring_signature(ranking.load_config())
    try:
        cfg = ranking.save_config(payload.model_dump())
    except ranking.RankingError as e:
        raise HTTPException(status_code=422, detail=str(e)) from e
    except OSError as e:
        import api

        raise api._server_error(e, public="The ranking settings could not be written.") from e
    rescored = rescore_all_without_ai(cfg) if _scoring_signature(cfg) != before else 0
    return {**_ranking_out(cfg), "rescored": rescored}


# --- Cost estimates ----------------------------------------------------------------


def _estimate(prompt_chars: int, calls: int, output_tokens_per_call: float) -> dict[str, Any]:
    """Token and cost estimate in the same shape as GET /api/rescore-all/estimate."""
    import api

    provider, model = ai_client.active_model()
    is_claude = provider == "anthropic"
    chars_per_token = api._EST_CHARS_PER_TOKEN_CLAUDE if is_claude else api._EST_CHARS_PER_TOKEN
    out_per_call = int(output_tokens_per_call * (_CLAUDE_OUTPUT_FACTOR if is_claude else 1))
    input_tokens = prompt_chars // chars_per_token
    output_tokens = calls * out_per_call
    cost = ai_client.estimate_cost_usd(model, input_tokens, output_tokens) if model else None
    notes = [f"Rough estimate: one AI call per job, tokens approximated as characters / {chars_per_token}; "
             "actual usage and cost will differ."]
    if not provider:
        notes.append("No AI provider is configured, so nothing can run yet.")
    elif cost is None:
        notes.append(f"No cost estimate for {model or provider}: no price data for this model.")
    return {
        "jobs": calls,
        "model": model,
        "input_tokens_est": input_tokens,
        "output_tokens_est": output_tokens,
        "cost_usd_est": cost,
        "note": " ".join(notes),
    }


# --- Custom factors: score for all jobs ----------------------------------------------


class ScoreFactorsRequest(BaseModel):
    # Limit the run to jobs missing one of these factors; omitted => any custom factor.
    factor_ids: list[str] | None = Field(default=None, max_length=ranking.MAX_CUSTOM_FACTORS)


def _checked_factor_ids(factor_ids: list[str] | None, cfg: dict[str, Any]) -> set[str] | None:
    if factor_ids is None:
        return None
    known = {f["id"] for f in ranking.custom_factors(cfg)}
    unknown = [f for f in factor_ids if f not in known]
    if unknown or not factor_ids:
        raise HTTPException(status_code=422, detail="Unknown custom factor. Save your ranking settings first.")
    return set(factor_ids)


def _factor_targets(cfg: dict[str, Any], only: set[str] | None) -> list[tuple[dict[str, Any], list[dict[str, str]]]]:
    """(job, its unscored custom factors) for active jobs missing a requested factor.

    A job's call always covers ALL of its unscored factors, not just the
    requested ones: it is the same single call either way.
    """
    targets: list[tuple[dict[str, Any], list[dict[str, str]]]] = []
    for job in db.get_all_jobs():
        if not factor_scoring.can_score(job.get("description_raw")):
            continue
        if not unscored_custom_factors(job, cfg, only):
            continue
        targets.append((job, unscored_custom_factors(job, cfg)))
    return targets


@router.get("/api/ranking/score-factors/estimate")
def api_score_factors_estimate(factor_id: str | None = None) -> dict[str, Any]:
    """Rough cost of scoring custom factors on the jobs that lack them. An estimate, not a quote."""
    cfg = ranking.load_config()
    only = _checked_factor_ids([factor_id] if factor_id is not None else None, cfg)
    targets = _factor_targets(cfg, only)
    chars = sum(len(factor_scoring.build_factors_prompt(j.get("description_raw") or "", fs)) for j, fs in targets)
    per_call = _FACTOR_OUTPUT_TOKENS_BASE + _FACTOR_OUTPUT_TOKENS_EACH * max(
        (len(fs) for _, fs in targets), default=0)
    return _estimate(chars, len(targets), per_call)


@router.post("/api/ranking/score-factors")
def api_score_factors(payload: ScoreFactorsRequest | None = None) -> dict[str, Any]:
    """Score custom factors for every active job that lacks them, in the background.

    One AI call per job (all of that job's unscored factors together), then
    the total is recomputed without AI. Poll ``/api/ranking/score-factors/status``.
    """
    global _factor_state
    cfg = ranking.load_config()
    only = _checked_factor_ids(payload.factor_ids if payload else None, cfg)
    # Single flight: every job is a paid AI call, so never run two at once.
    with _state_lock:
        if _factor_state.get("status") == "running":
            return {"status": "running", **{k: _factor_state.get(k, 0) for k in ("done", "total", "updated", "failed")}}
        targets = _factor_targets(cfg, only)
        _factor_state = {"status": "running", "done": 0, "total": len(targets), "updated": 0, "failed": 0}

    def _run() -> None:
        global _factor_state
        done = updated = failed = 0
        try:
            for job, _ in targets:
                try:
                    fresh = db.get_job(job["id"])
                    # Re-read: the definitions may have been edited since the run started.
                    live_cfg = ranking.load_config()
                    factors = unscored_custom_factors(fresh, live_cfg) if fresh else []
                    if fresh and factors:
                        scores = factor_scoring.score_custom_factors(fresh.get("description_raw") or "", factors)
                        if scores:
                            db.update_job(fresh["id"], **rescore_without_ai(fresh, live_cfg, custom_scores=scores))
                            updated += 1
                        else:
                            failed += 1
                except Exception as e:
                    failed += 1
                    logger.warning("Custom-factor scoring failed for job %s: %s", job.get("id"), e)
                done += 1
                _factor_state = {"status": "running", "done": done, "total": len(targets),
                                 "updated": updated, "failed": failed}
        finally:
            # Always leave "running", or the single-flight guard would block every later run.
            _factor_state = {"status": "complete", "done": done, "total": len(targets),
                             "updated": updated, "failed": failed}

    threading.Thread(target=_run, daemon=True).start()
    return {"status": "started", "total": len(targets)}


@router.get("/api/ranking/score-factors/status")
def api_score_factors_status() -> dict[str, Any]:
    """Progress of the last custom-factor scoring run."""
    return _factor_state or {"status": "idle", "done": 0, "total": 0, "updated": 0, "failed": 0}


# --- AI exposure -------------------------------------------------------------------


def _store_ai_risk(job_id: int, record: dict[str, Any]) -> None:
    """Save a validated estimate and recompute the total (AI exposure may be a ranking factor)."""
    ai_risk_auto.store(job_id, record)


def _risk_targets() -> list[dict[str, Any]]:
    """Top matches (real Fit of 70 or more) without an estimate, best fit first."""
    jobs = [
        j for j in db.get_all_jobs()
        if is_ai_scored(j)
        and float(j.get("score_role_fit") or 0) >= TOP_MATCH_ROLE_FIT
        and ai_risk.stored_ai_risk(j) is None
        and ai_risk.can_estimate(j)
    ]
    jobs.sort(key=lambda j: float(j.get("score_role_fit") or 0), reverse=True)
    return jobs


@router.get("/api/jobs/ai-risk-top/estimate")
def api_ai_risk_top_estimate() -> dict[str, Any]:
    """Rough cost of estimating AI exposure for the top matches. An estimate, not a quote."""
    eligible = _risk_targets()
    jobs = eligible[:AI_RISK_BULK_MAX]
    out = _estimate(sum(len(ai_risk.build_prompt(j)) for j in jobs), len(jobs), _RISK_OUTPUT_TOKENS)
    out["eligible"] = len(eligible)
    if len(eligible) > len(jobs):
        out["note"] += f" Only the {len(jobs)} best-fitting jobs are processed per run."
    return out


@router.post("/api/jobs/ai-risk-top")
def api_ai_risk_top() -> dict[str, Any]:
    """Estimate AI exposure for the top matches (Fit 70+) that have none, in the background.

    One AI call per job, at most ``AI_RISK_BULK_MAX`` jobs per run. Poll
    ``/api/jobs/ai-risk-top/status``.
    """
    global _risk_state
    with _state_lock:
        if _risk_state.get("status") == "running":
            return {"status": "running", **{k: _risk_state.get(k, 0) for k in ("done", "total", "updated", "failed")}}
        jobs = _risk_targets()[:AI_RISK_BULK_MAX]
        _risk_state = {"status": "running", "done": 0, "total": len(jobs), "updated": 0, "failed": 0}

    def _run() -> None:
        global _risk_state
        done = updated = failed = 0
        try:
            for job in jobs:
                # Shared with the automatic estimate for new top matches: never both on one job.
                if ai_risk_auto.claim(job["id"]):
                    try:
                        fresh = db.get_job(job["id"])
                        # Estimated meanwhile (automatically or from the job page): no second call.
                        if fresh and ai_risk.stored_ai_risk(fresh) is None:
                            _store_ai_risk(job["id"], ai_risk.estimate_ai_risk(fresh))
                            updated += 1
                    except Exception as e:
                        failed += 1
                        logger.warning("AI exposure estimate failed for job %s: %s", job.get("id"), e)
                    finally:
                        ai_risk_auto.release(job["id"])
                done += 1
                _risk_state = {"status": "running", "done": done, "total": len(jobs),
                               "updated": updated, "failed": failed}
        finally:
            _risk_state = {"status": "complete", "done": done, "total": len(jobs),
                           "updated": updated, "failed": failed}

    threading.Thread(target=_run, daemon=True).start()
    return {"status": "started", "total": len(jobs)}


@router.get("/api/jobs/ai-risk-top/status")
def api_ai_risk_top_status() -> dict[str, Any]:
    """Progress of the last bulk AI-exposure run."""
    return _risk_state or {"status": "idle", "done": 0, "total": 0, "updated": 0, "failed": 0}


@router.post("/api/jobs/{job_id}/ai-risk")
def api_job_ai_risk(job_id: int) -> dict[str, Any]:
    """Estimate (or re-estimate) AI exposure for one job and return the updated job.

    422 when the posting has too little text; 502 when no provider answers or
    the reply fails validation, in which case nothing is stored and an earlier
    estimate is kept.
    """
    import api

    job = db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    if not ai_risk.can_estimate(job):
        raise HTTPException(status_code=422, detail="This posting has too little text to estimate AI exposure.")
    try:
        record = ai_risk.estimate_ai_risk(job)
    except Exception as e:
        logger.warning("AI exposure estimate failed for job %s: %s", job_id, e)
        raise HTTPException(status_code=502, detail=AI_RISK_UNAVAILABLE) from e
    _store_ai_risk(job_id, record)
    db.log_activity(job_id, "ai_risk", f"AI exposure estimated: {record['level']} ({record['likelihood']}%)")
    return api._job_out(db.get_job(job_id))
