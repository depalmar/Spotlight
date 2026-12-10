"""Career path, compensation and negotiation-practice endpoints (mounted on the main app by ``api.py``).

Routes:
    GET    /api/career-path                         inputs, deterministic analysis for a target, the saved plan, plan cost
    POST   /api/career-path/plan                    make a staged plan with AI (one call; single-flight; validated, stored)
    PUT    /api/career-path/plan/{id}/progress      set one action to not_started | in_progress | done
    DELETE /api/career-path/plan/{id}               remove a plan
    GET    /api/compensation[?job_id=]              pay in the pipeline (no AI), the saved AI estimate, its cost
    POST   /api/compensation/estimate               AI floor / target / stretch (one call; single-flight; stored)
    POST   /api/jobs/{id}/negotiation-practice      one turn of a negotiation practice (chat provider; nothing stored)

Everything that spends AI credits is POST, and nothing here runs on ingest.
Pure logic lives in ``modules/career_path.py``, ``modules/pay_stats.py`` and
``modules/negotiation_practice.py``.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator

import db
from config import CANDIDATE_PROFILE_PATH, MASTER_RESUME_PATH
from modules import ai_client, career_path, pay_stats
from modules import negotiation_practice as negotiation
from modules.text_safety import prompt_field

logger = logging.getLogger(__name__)

PLAN_OUTPUT_TOKENS = 2500
ESTIMATE_OUTPUT_TOKENS = 400
_CLAUDE_OUTPUT_FACTOR = 2.25  # Claude models bill their thinking as output (same ratio as api_ranking)
PLAN_UNAVAILABLE = (
    "The plan could not be made: the AI provider is unavailable or its reply failed the checks. "
    "Nothing was saved; check your AI settings and try again."
)
ESTIMATE_UNAVAILABLE = (
    "The estimate could not be made: the AI provider is unavailable or its reply failed the checks. "
    "Nothing was saved; check your AI settings and try again."
)


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])

# Single flight: each of these is a paid AI call, so never two of a kind at once.
_plan_lock = threading.Lock()
_estimate_lock = threading.Lock()


def _load_json(path: Any) -> dict[str, Any]:
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _profile() -> dict[str, Any]:
    return _load_json(CANDIDATE_PROFILE_PATH)


def _resume() -> dict[str, Any]:
    return _load_json(MASTER_RESUME_PATH)


def _one_call_cost(prompt_chars: int, output_tokens: int) -> dict[str, Any]:
    """Token and cost estimate for ONE call, in the shape the other estimates use. Not a quote."""
    import api

    provider, model = ai_client.active_model()
    is_claude = provider == "anthropic"
    chars_per_token = api._EST_CHARS_PER_TOKEN_CLAUDE if is_claude else api._EST_CHARS_PER_TOKEN
    out_tokens = int(output_tokens * (_CLAUDE_OUTPUT_FACTOR if is_claude else 1))
    in_tokens = prompt_chars // chars_per_token
    cost = ai_client.estimate_cost_usd(model, in_tokens, out_tokens) if is_claude else None
    notes = [f"One AI call. Rough estimate: tokens approximated as characters / {chars_per_token}; "
             "actual usage and cost will differ."]
    if not provider:
        notes.append("No AI provider is configured, so nothing can run yet.")
    elif cost is None:
        notes.append(f"No cost estimate for {model or provider}: prices are only built in for Anthropic Claude models.")
    return {
        "calls": 1, "model": model, "available": bool(provider),
        "input_tokens_est": in_tokens, "output_tokens_est": out_tokens, "cost_usd_est": cost,
        "note": " ".join(notes),
    }


# --- Career path ------------------------------------------------------------------------


def _checked_months(months: int) -> int:
    if months not in career_path.TIMEFRAMES:
        raise HTTPException(status_code=422, detail="The time frame must be 3, 6 or 12 months.")
    return months


def _resolve_target(target: str | None, job_id: int | None, profile: dict[str, Any]) -> dict[str, Any] | None:
    """The target role: a job's kind of role (job_id), else the typed or chosen title."""
    if job_id is not None:
        job = db.get_job(job_id)
        if not job or job.get("archived"):
            raise HTTPException(status_code=404, detail="Job not found")
        title = career_path.clean_target(job.get("title")) or "This role"
        return {
            "title": title, "kind": "job", "job_id": job_id, "company": prompt_field(job.get("company"), 80),
            # The analysis compares titles on the kind of role, not the whole posting title.
            "match": career_path.role_kind(title), "job": job,
        }
    title = career_path.clean_target(target)
    if not title:
        return None
    known = {t.lower() for t in career_path.target_titles(profile)}
    return {"title": title, "kind": "title" if title.lower() in known else "custom", "job_id": None, "match": title}


def _plan_target(row: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any] | None:
    """A saved plan's target: its job while that job is still in the pipeline, else its title."""
    job_id = row.get("target_job_id")
    if row.get("target_kind") == "job" and isinstance(job_id, int):
        job = db.get_job(job_id)
        if job and not job.get("archived"):
            return _resolve_target(None, job_id, profile)
    return _resolve_target(row.get("target"), None, profile)


def _public_target(target: dict[str, Any] | None) -> dict[str, Any] | None:
    return None if target is None else {k: v for k, v in target.items() if k != "job"}


def _plan_prompt(target: dict[str, Any], months: int, analysis: dict[str, Any],
                 profile: dict[str, Any], resume: dict[str, Any]) -> tuple[str, str]:
    system = career_path.build_plan_system()
    prompt = career_path.build_plan_prompt(
        target=target["title"], months=months, analysis=analysis, role=career_path.current_role(resume),
        profile=profile, resume=resume, target_job=target.get("job"),
    )
    return system, prompt


def _role_out(role: dict[str, Any], jobs_by_id: dict[int, dict[str, Any]]) -> dict[str, Any]:
    out = dict(role)
    if "job_id" in role:
        job = jobs_by_id.get(role["job_id"])
        out["job"] = None if job is None else {
            "id": job["id"], "title": prompt_field(job.get("title") or "Untitled role", 120),
            "company": prompt_field(job.get("company") or "", 80),
            "fit": round(float(job.get("score_role_fit") or 0)), "status": str(job.get("status") or "saved"),
        }
    return out


def _plan_view(row: dict[str, Any], jobs: list[dict[str, Any]], profile: dict[str, Any]) -> dict[str, Any]:
    """A stored plan for the UI: re-validated, with each action's state, linked roles and the re-check."""
    base = {
        "id": row["id"], "created_at": row["created_at"], "updated_at": row["updated_at"],
        "target": {"title": row["target"], "kind": row["target_kind"], "job_id": row["target_job_id"]},
        "months": row["months"], "current_role": row["current_role"], "model": row["model"],
    }
    baseline = row["baseline"] if isinstance(row.get("baseline"), dict) else {}
    plan = career_path.stored_plan(row["plan"], row["months"], baseline.get("gaps"))
    if plan is None:
        return {**base, "invalid": True}
    progress = career_path.clean_progress(row["progress"], plan)
    jobs_by_id = {j["id"]: j for j in jobs if j.get("id") is not None}
    stages = [
        {
            **stage,
            "actions": [{**a, "state": progress.get(a["id"], "not_started")} for a in stage["actions"]],
            "roles": [_role_out(r, jobs_by_id) for r in stage["roles"]],
        }
        for stage in plan["stages"]
    ]
    return {
        **base, "summary": plan["summary"], "translation": plan["translation"], "stages": stages,
        "progress": progress,
        "recheck": career_path.recheck(baseline, jobs, profile, (
            career_path.role_kind(row["target"]) if row["target_kind"] == "job" else row["target"])),
    }


@router.get("/api/career-path")
def api_career_path(
    target: str | None = Query(default=None, max_length=200),
    job_id: int | None = None,
    months: int = 6,
) -> dict[str, Any]:
    """Everything the Career path view needs, without AI.

    With no target or job_id, the saved plan's target is used, else the first
    of the profile's target titles.
    """
    months = _checked_months(months)
    profile, resume = _profile(), _resume()
    jobs = db.get_all_jobs()
    row = db.get_latest_career_plan()
    resolved = _resolve_target(target, job_id, profile)
    if resolved is None and row is not None:
        resolved = _plan_target(row, profile)
    if resolved is None:
        titles = career_path.target_titles(profile)
        resolved = _resolve_target(titles[0], None, profile) if titles else None
    analysis = career_path.analyse(jobs, profile, resolved["match"] if resolved else None)
    cost = None
    if resolved is not None:
        system, prompt = _plan_prompt(resolved, months, analysis, profile, resume)
        cost = _one_call_cost(len(system) + len(prompt), PLAN_OUTPUT_TOKENS)
    return {
        "current_role": career_path.current_role(resume),
        "experience_years": career_path.experience_years(resume),
        "target_titles": career_path.target_titles(profile),
        "timeframes": list(career_path.TIMEFRAMES),
        "target": _public_target(resolved),
        "months": months,
        "analysis": analysis,
        "plan": _plan_view(row, jobs, profile) if row else None,
        "plan_cost": cost,
        "plan_running": _plan_lock.locked(),
    }


class PlanRequest(BaseModel):
    target: str = Field(default="", max_length=200)
    job_id: int | None = None
    months: int = 6


@router.post("/api/career-path/plan")
def api_make_plan(payload: PlanRequest) -> dict[str, Any]:
    """Make a staged plan with ONE AI call, validate it strictly and store it.

    409 while another plan is being made; 422 without a target; 502 when the
    provider fails or the reply fails validation (nothing is stored then).
    """
    months = _checked_months(payload.months)
    profile, resume = _profile(), _resume()
    target = _resolve_target(payload.target, payload.job_id, profile)
    if target is None:
        raise HTTPException(status_code=422, detail="Choose or type a target role first.")
    if not _plan_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="A plan is already being made. Wait for it to finish.")
    try:
        jobs = db.get_all_jobs()
        analysis = career_path.analyse(jobs, profile, target["match"])
        system, prompt = _plan_prompt(target, months, analysis, profile, resume)
        try:
            result = ai_client.call_ai_json(prompt, system=system, max_tokens=6000)
            plan = career_path.validate_plan(
                result, months=months,
                gap_labels={g["key"]: g["skill"] for g in analysis["gaps"] if not g["closed"]},
                job_ids={j["id"] for j in jobs if j.get("id") is not None},
            )
        except Exception as e:
            logger.warning("Career plan failed: %s", e)
            raise HTTPException(status_code=502, detail=PLAN_UNAVAILABLE) from e
        role = career_path.current_role(resume)
        _, model = ai_client.active_model()
        plan_id = db.create_career_plan(
            target=target["title"], target_kind=target["kind"], target_job_id=target.get("job_id"), months=months,
            current_role=(f"{role['title']} at {role['company']}" if role and role.get("company")
                          else role["title"] if role else None),
            plan=plan, baseline=career_path.baseline(analysis), model=(model or "")[:80] or None,
        )
    finally:
        _plan_lock.release()
    return {"plan": _plan_view(db.get_career_plan(plan_id), db.get_all_jobs(), profile)}


class ProgressRequest(BaseModel):
    action_id: str = Field(max_length=8)
    state: Literal["not_started", "in_progress", "done"]


@router.put("/api/career-path/plan/{plan_id}/progress")
def api_plan_progress(plan_id: int, payload: ProgressRequest) -> dict[str, Any]:
    """Mark one action of a plan; returns the updated plan."""
    row = db.get_career_plan(plan_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Plan not found")
    baseline = row["baseline"] if isinstance(row.get("baseline"), dict) else {}
    plan = career_path.stored_plan(row["plan"], row["months"], baseline.get("gaps"))
    if plan is None:
        raise HTTPException(status_code=409, detail="This plan can no longer be read. Make a new plan.")
    if not career_path.is_action_id(payload.action_id) or payload.action_id not in career_path.action_ids(plan):
        raise HTTPException(status_code=422, detail="Unknown action.")
    row = db.set_career_plan_progress(plan_id, payload.action_id, payload.state)
    return {"plan": _plan_view(row, db.get_all_jobs(), _profile())}


@router.delete("/api/career-path/plan/{plan_id}")
def api_delete_plan(plan_id: int) -> dict[str, str]:
    if not db.delete_career_plan(plan_id):
        raise HTTPException(status_code=404, detail="Plan not found")
    return {"status": "ok"}


# --- Compensation -------------------------------------------------------------------------


def _pay(profile: dict[str, Any]) -> dict[str, Any]:
    return pay_stats.pipeline_pay(db.get_all_jobs(), career_path.target_titles(profile))


@router.get("/api/compensation")
def api_compensation(job_id: int | None = None) -> dict[str, Any]:
    """Pay in the user's pipeline (no AI), the saved AI estimate and what a new one would cost."""
    profile, resume = _profile(), _resume()
    pay = _pay(profile)
    out: dict[str, Any] = {
        "pay": pay,
        "estimate": pay_stats.stored_estimate(db.get_meta(pay_stats.META_KEY)),
        "estimate_cost": _one_call_cost(
            len(pay_stats.build_estimate_system()) + len(pay_stats.build_estimate_prompt(pay, profile, resume)),
            ESTIMATE_OUTPUT_TOKENS,
        ),
        "estimate_running": _estimate_lock.locked(),
    }
    if job_id is not None:
        job = db.get_job(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        out["job"] = pay_stats.job_position(job, pay)
    return out


@router.post("/api/compensation/estimate")
def api_compensation_estimate() -> dict[str, Any]:
    """Ask the AI for a floor, target and stretch (one call); the validated result is saved.

    422 with fewer than three good-fit jobs with pay (the estimate must rest on
    the pipeline, not on invented market data); 409 while one is running; 502
    when the provider fails or the reply fails validation (nothing saved).
    """
    profile, resume = _profile(), _resume()
    pay = _pay(profile)
    if not pay["stats"]:
        raise HTTPException(
            status_code=422,
            detail=f"The estimate needs at least {pay_stats.MIN_JOBS} good-fit jobs (Fit 60+) with pay in your pipeline.",
        )
    if not _estimate_lock.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="An estimate is already being made. Wait for it to finish.")
    try:
        try:
            rec = pay_stats.estimate_with_ai(pay, profile, resume)
        except Exception as e:
            logger.warning("Compensation estimate failed: %s", e)
            raise HTTPException(status_code=502, detail=ESTIMATE_UNAVAILABLE) from e
        db.set_meta(pay_stats.META_KEY, json.dumps(rec))
    finally:
        _estimate_lock.release()
    return {"estimate": pay_stats.stored_estimate(rec), "pay": pay}


# --- Negotiation practice -------------------------------------------------------------------


class NegotiationMessage(BaseModel):
    """One message of the practice, as kept in the browser (assistant = the recruiter)."""

    role: Literal["user", "assistant"]
    content: str = Field(max_length=negotiation.MAX_MESSAGE_CHARS)


class NegotiationOffer(BaseModel):
    """The offer as the candidate entered it, and their target base."""

    base: int = Field(gt=0, le=5_000_000)
    bonus: str = Field(default="", max_length=120)
    equity: str = Field(default="", max_length=160)
    start_date: str = Field(default="", max_length=40)
    target_base: int | None = Field(default=None, gt=0, le=5_000_000)


class NegotiationRequest(BaseModel):
    history: list[NegotiationMessage] = Field(default_factory=list, max_length=negotiation.MAX_HISTORY_MESSAGES)
    offer: NegotiationOffer
    end: bool = False

    @field_validator("history")
    @classmethod
    def _total_size(cls, value: list[NegotiationMessage]) -> list[NegotiationMessage]:
        if sum(len(m.content) for m in value) > negotiation.MAX_TRANSCRIPT_CHARS:
            raise ValueError("The practice transcript is too long")
        return value


@router.post("/api/jobs/{job_id}/negotiation-practice")
def api_negotiation_practice(job_id: int, payload: NegotiationRequest) -> dict[str, Any]:
    """One turn of salary negotiation practice: the recruiter's reply, coaching, and at the end a summary.

    The transcript is sent with each call and is not stored here.
    """
    import config

    job = db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    history = [{"role": m.role, "content": m.content} for m in payload.history if m.content.strip()]
    taken = negotiation.turns_taken(history)
    if taken > negotiation.MAX_TURNS:
        raise HTTPException(status_code=422, detail=f"The practice has at most {negotiation.MAX_TURNS} turns.")
    if history and history[-1]["role"] != "user" and not payload.end:
        raise HTTPException(status_code=400, detail="Reply to the recruiter first, or end the practice.")

    finished = negotiation.is_finished(history, payload.end)
    coach = bool(history) and history[-1]["role"] == "user"
    offer = payload.offer.model_dump()
    try:
        result = ai_client.call_ai_json(
            negotiation.build_turn_prompt(history, payload.end),
            system=negotiation.build_system_prompt(job, offer, _profile(), _resume()),
            max_tokens=1800 if finished else 1000,
            provider_name=config.CHAT_AI_PROVIDER,
        )
    except Exception as e:
        logger.warning("Negotiation practice call failed: %s", e)
        raise HTTPException(status_code=502, detail="The chat provider is currently unavailable.") from e
    try:
        turn = negotiation.validate_turn(result, finished=finished, coach=coach)
    except ValueError as e:
        logger.warning("Negotiation practice reply rejected: %s", e)
        raise HTTPException(status_code=502, detail="The reply could not be used. Try again.") from e
    return {**turn, "finished": finished, "turn": taken, "max_turns": negotiation.MAX_TURNS}
