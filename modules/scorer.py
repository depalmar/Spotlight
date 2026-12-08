"""Weighted job scoring engine with AI-based role fit analysis."""

import json
import logging
from functools import lru_cache
from typing import Any

import config
from config import CANDIDATE_PROFILE_PATH
from modules.ai_client import call_ai_json, sanitize_prompt_input

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def _load_candidate_profile() -> dict[str, Any]:
    """Load the candidate profile from candidate_profile.json (cached)."""
    try:
        with open(CANDIDATE_PROFILE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        logger.warning(
            "candidate_profile.json not found at %s. "
            "Copy candidate_profile.example.json and customize it.",
            CANDIDATE_PROFILE_PATH,
        )
        return {}

ROLE_FIT_PROMPT = """You are evaluating how well a job description matches a candidate's profile.

CANDIDATE PROFILE:
{profile_json}

JOB DESCRIPTION:
{jd_text}

Score the role fit from 0-100 based on:
- How many of the candidate's core skills are required or preferred (40%)
- How much the role involves AI/ML work in a security context (30%)
- Title/seniority alignment with target titles (15%)
- Leadership/ownership scope alignment (15%)

Respond ONLY with valid JSON:
{{
  "score": 0-100,
  "matching_skills": ["skills that match"],
  "missing_skills": ["required skills candidate lacks"],
  "ai_relevance": "high|medium|low|none",
  "title_alignment": "exact|close|adjacent|weak",
  "rationale": "2-3 sentence explanation"
}}"""


def score_job(job: dict[str, Any]) -> dict[str, Any]:
    """Calculate weighted composite score for a job.

    Args:
        job: Job record dict with at least description_raw, remote_policy,
             and optionally salary/company enrichment fields.

    Returns:
        Dict with score_total, individual scores, and breakdown.
    """
    remote_score = _score_remote(job.get("remote_policy", "unknown"), job.get("location"))
    role_fit_result = _score_role_fit(job.get("description_raw", ""))
    role_fit_score = role_fit_result.get("score", 50)
    company_score = _score_company(job)
    comp_score = _score_comp(job)

    weights = config.SCORING_WEIGHTS
    total = (
        remote_score * weights["remote"] / 100
        + role_fit_score * weights["role_fit"] / 100
        + company_score * weights["company"] / 100
        + comp_score * weights["comp"] / 100
    )

    breakdown = {
        "remote": {"score": remote_score, "weight": weights["remote"]},
        "role_fit": {
            "score": role_fit_score,
            "weight": weights["role_fit"],
            "matching_skills": role_fit_result.get("matching_skills", []),
            "missing_skills": role_fit_result.get("missing_skills", []),
            "ai_relevance": role_fit_result.get("ai_relevance", "unknown"),
            "title_alignment": role_fit_result.get("title_alignment", "unknown"),
            "rationale": role_fit_result.get("rationale", ""),
            # False => role fit is a neutral placeholder (no JD or AI call failed),
            # so score_total is not a real assessment. UI shows "Not scored".
            "ai_scored": bool(role_fit_result.get("ai_scored", False)),
        },
        "company": {"score": company_score, "weight": weights["company"]},
        "comp": {"score": comp_score, "weight": weights["comp"]},
    }

    return {
        "score_total": round(total, 1),
        "score_remote": remote_score,
        "score_role_fit": role_fit_score,
        "score_company": company_score,
        "score_comp": comp_score,
        "score_breakdown": breakdown,
    }


def _score_remote(remote_policy: str, location: str | None = None) -> float:
    """Score remote/location flexibility (0-100)."""
    policy = remote_policy.lower() if remote_policy else "unknown"

    if policy == "remote":
        return 100.0

    if policy == "hybrid":
        return 60.0

    if policy == "onsite":
        if location:
            loc = location.lower()
            profile = _load_candidate_profile()
            preferred = profile.get("preferred_regions", [])
            if preferred and any(marker in loc for marker in preferred):
                return 40.0
            return 10.0
        return 25.0  # Unknown onsite location

    # unknown policy
    return 50.0


def _score_role_fit(description: str) -> dict[str, Any]:
    """Score role fit using Claude analysis against master profile."""
    if not description or len(description.strip()) < 50:
        return {"score": 50, "ai_scored": False, "rationale": "Insufficient job description for analysis."}

    profile = _load_candidate_profile()
    prompt = ROLE_FIT_PROMPT.replace(
        "{profile_json}", json.dumps(profile, indent=2)
    ).replace("{jd_text}", sanitize_prompt_input(description[:6000]))

    try:
        result = call_ai_json(prompt)
        validated = _validate_role_fit_result(result)
        validated["ai_scored"] = True
        return validated
    except Exception as e:
        logger.error("Role fit scoring failed: %s", e)
        return {"score": 50, "ai_scored": False, "rationale": f"Scoring failed: {e}"}


def _validate_role_fit_result(result: dict[str, Any]) -> dict[str, Any]:
    """Clamp and type-check AI-returned role fit results."""
    raw_score = result.get("score", 50)
    try:
        score = max(0, min(100, int(raw_score)))
    except (ValueError, TypeError):
        score = 50
    result["score"] = score

    for list_field in ("matching_skills", "missing_skills"):
        val = result.get(list_field)
        if not isinstance(val, list):
            result[list_field] = []
        else:
            result[list_field] = [str(s) for s in val if s]

    valid_ai = {"high", "medium", "low", "none"}
    if result.get("ai_relevance") not in valid_ai:
        result["ai_relevance"] = "unknown"

    valid_alignment = {"exact", "close", "adjacent", "weak"}
    if result.get("title_alignment") not in valid_alignment:
        result["title_alignment"] = "unknown"

    if not isinstance(result.get("rationale"), str):
        result["rationale"] = ""

    return result


def _score_company(job: dict[str, Any]) -> float:
    """Score company trajectory/stability (0-100).

    Uses Glassdoor rating, headcount trend, layoff signals,
    and extended intel (risk flags, culture) when available.
    """
    score = 50.0  # Neutral default when no data

    rating = job.get("company_glassdoor_rating")
    if rating is not None:
        try:
            rating_val = float(rating)
            score = max(0.0, min(100.0, (rating_val - 1) * 25))
        except (TypeError, ValueError):
            pass  # non-numeric rating (e.g. "N/A", "4.2/5") → keep neutral default

    trend = job.get("company_headcount_trend", "unknown")
    trend_adjustments = {
        "growing": 15,
        "stable": 5,
        "shrinking": -15,
        "unknown": 0,
    }
    score += trend_adjustments.get(trend, 0)

    if job.get("company_recent_layoffs"):
        score -= 20

    # Factor in extended intel from enrichment
    extended = _parse_extended_notes(job.get("company_notes"))
    if extended:
        risk_flags = extended.get("risk_flags", [])
        if risk_flags:
            score -= min(15, len(risk_flags) * 5)

        funding = extended.get("funding_stage", "")
        if funding:
            fl = funding.lower()
            if any(w in fl for w in ["public", "ipo"]):
                score += 5
            elif any(w in fl for w in ["series d", "series e", "series f"]):
                score += 8
            elif any(w in fl for w in ["series a", "series b"]):
                score -= 3  # earlier stage = more risk

        if extended.get("recent_funding"):
            score += 5

    return max(0.0, min(100.0, score))


def _parse_extended_notes(notes: Any) -> dict:
    """Parse company_notes JSON string into a dict."""
    if not notes or not isinstance(notes, str):
        return {}
    try:
        return json.loads(notes)
    except (json.JSONDecodeError, TypeError):
        return {}


def _score_comp(job: dict[str, Any]) -> float:
    """Score compensation relative to target range (0-100)."""
    # Use estimated TC first, then posted range, then return neutral
    tc = job.get("salary_estimated_tc")
    if tc is None:
        posted_max = job.get("salary_posted_max")
        posted_min = job.get("salary_posted_min")
        if posted_max and posted_min:
            tc = (posted_max + posted_min) // 2
        elif posted_max:
            tc = posted_max
        elif posted_min:
            tc = posted_min

    if tc is None:
        return 50.0  # No salary data = neutral

    # Read targets from config at call time so a settings change (which reloads
    # config) takes effect without restarting the scorer.
    floor = config.TARGET_COMP_FLOOR
    ceiling = config.TARGET_COMP_CEILING
    if tc >= ceiling:
        return 100.0
    elif tc >= floor:
        # Linear interpolation between floor and ceiling
        range_size = ceiling - floor
        above_floor = tc - floor
        return 60.0 + (above_floor / range_size) * 40.0
    elif tc >= floor * 0.8:
        # 30 at 80% of floor → 60 at floor (continuous with the band above)
        band = floor - floor * 0.8
        return 30.0 + ((tc - floor * 0.8) / band) * 30.0
    else:
        # 0 → 30 across [0, 80% of floor] (continuous with the band above)
        return max(0.0, (tc / (floor * 0.8)) * 30.0)
