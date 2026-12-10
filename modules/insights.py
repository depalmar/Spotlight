"""Pure aggregation helpers behind GET /api/analytics (no DB, no AI).

Everything here takes plain job dicts (as returned by ``db.get_all_jobs``) and
status-history rows, so it can be unit-tested without a database.
"""

import re
from collections import Counter
from datetime import datetime, timezone
from statistics import median
from typing import Any

from modules import ranking
from modules.ai_risk import stored_ai_risk
from modules.scorer import is_ai_scored, score_confidence
from modules.skills import aggregate_skills

_CLASSIC_ORDER: tuple[str, ...] = ("role_fit", "remote", "company", "comp")

FUNNEL_STAGES: tuple[str, ...] = ("saved", "applied", "screen", "interview", "offer")
EXIT_STATUSES: tuple[str, ...] = ("rejected", "withdrawn")
# A follow-up on a closed-out application is not something to act on.
_NO_FOLLOW_UP_STATUSES = frozenset({"rejected", "withdrawn", "offer"})
_REMOTE_KEYS: tuple[str, ...] = ("remote", "hybrid", "onsite", "unknown")
_ROLE_FIT_BUCKETS: tuple[tuple[str, float], ...] = (
    ("0-19", 20), ("20-39", 40), ("40-59", 60), ("60-79", 80), ("80-100", float("inf")),
)
STRONG_ROLE_FIT = 70


def _status(job: dict[str, Any]) -> str:
    return str(job.get("status") or "saved").strip().lower()


def _remote(job: dict[str, Any]) -> str:
    policy = str(job.get("remote_policy") or "").strip().lower()
    return policy if policy in ("remote", "hybrid", "onsite") else "unknown"


def _role_fit(job: dict[str, Any]) -> float:
    try:
        return float(job.get("score_role_fit") or 0)
    except (TypeError, ValueError):
        return 0.0


def _parse_ts(value: Any) -> datetime | None:
    """Parse the ISO timestamps stored by db.py (UTC, 'Z' suffix)."""
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00").replace(" ", "T"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def count_follow_ups_due(jobs: list[dict[str, Any]], today: str) -> int:
    """Jobs whose follow_up_date is today or earlier and that are still live."""
    due = 0
    for job in jobs:
        follow_up = job.get("follow_up_date")
        if not isinstance(follow_up, str) or not follow_up.strip():
            continue
        if follow_up.strip()[:10] <= today and _status(job) not in _NO_FOLLOW_UP_STATUSES:
            due += 1
    return due


def next_actions(jobs: list[dict[str, Any]], today: str) -> dict[str, int]:
    """Counts behind the "what should I do next" cards."""
    return {
        "strong_unapplied": sum(
            1 for j in jobs
            if _status(j) == "saved" and is_ai_scored(j) and _role_fit(j) >= STRONG_ROLE_FIT
        ),
        "follow_ups_due": count_follow_ups_due(jobs, today),
        "unscored": sum(1 for j in jobs if not is_ai_scored(j)),
        "unknown_remote": sum(1 for j in jobs if _remote(j) == "unknown"),
    }


def confidence_summary(scored_jobs: list[dict[str, Any]]) -> dict[str, Any]:
    """How many AI-scored jobs have real vs placeholder data per score factor.

    Always the four classic factors, plus AI exposure and custom factors while
    they are part of the active ranking preset (keyed like ``score_confidence``).
    """
    cfg = ranking.load_config()
    out: dict[str, Any] = {"scored": len(scored_jobs)}
    flags = [score_confidence(j, cfg) for j in scored_jobs]
    extras = [key for key in ranking.active_weights(cfg) if key not in _CLASSIC_ORDER]
    for factor in (*_CLASSIC_ORDER, *extras):
        real = sum(1 for f in flags if f.get(factor))
        out[factor] = {"real": real, "placeholder": len(flags) - real}
    return out


# Kinds of role, checked in this order; the first whose words appear in the
# title wins. Deterministic and local: a title is matched on whole words.
ROLE_FAMILIES: list[tuple[str, tuple[str, ...]]] = [
    ("Engineering management", ("manager", "director", "head of", "vp", "vice president")),
    ("Security", ("security", "cybersecurity", "detection", "threat", "safeguards", "grc", "trust and safety", "incident response")),
    ("AI and machine learning", ("machine learning", "ml", "ai", "agent", "agents", "inference", "model", "models", "llm", "research")),
    ("Data", ("data", "analytics")),
    ("Infrastructure and platform", ("infrastructure", "platform", "reliability", "sre", "devops", "cloud", "distributed systems", "systems")),
    ("Product and front end", ("frontend", "front end", "front-end", "fullstack", "full stack", "full-stack", "product", "ui")),
    ("Software engineering", ("engineer", "developer", "programmer")),
]
OTHER_FAMILY = "Other roles"
# A breakdown row needs at least this many estimates to be shown.
MIN_FAMILY_ESTIMATES = 2


def role_family(title: Any) -> str:
    """The kind of role a job title names (ROLE_FAMILIES), or "Other roles"."""
    text = " " + re.sub(r"[^a-z0-9+]+", " ", str(title or "").lower()) + " "
    for family, words in ROLE_FAMILIES:
        if any(f" {w.replace('-', ' ')} " in text for w in words):
            return family
    return OTHER_FAMILY


def ai_risk_summary(jobs: list[dict[str, Any]]) -> dict[str, Any]:
    """How many jobs have an AI-exposure estimate, by level, plus two trends from
    the user's own estimates (never market data):

    - ``by_role``: per kind of role (``role_family``) with at least
      ``MIN_FAMILY_ESTIMATES`` estimates: count, average likelihood and levels,
      most estimates first;
    - ``by_month``: per calendar month the estimates were made (``estimated_at``),
      oldest first, only when they span two months or more.
    """
    out: dict[str, Any] = {"estimated": 0, "low": 0, "medium": 0, "high": 0}
    families: dict[str, dict[str, Any]] = {}
    months: dict[str, list[float]] = {}
    for job in jobs:
        risk = stored_ai_risk(job)
        if risk is None:
            continue
        out["estimated"] += 1
        out[risk["level"]] += 1
        likelihood = float(risk["likelihood"])
        fam = families.setdefault(role_family(job.get("title")), {"likelihoods": [], "low": 0, "medium": 0, "high": 0})
        fam["likelihoods"].append(likelihood)
        fam[risk["level"]] += 1
        month = str(risk.get("estimated_at") or "")[:7]
        if re.fullmatch(r"\d{4}-\d{2}", month):
            months.setdefault(month, []).append(likelihood)
    out["by_role"] = sorted(
        (
            {
                "family": name,
                "count": len(f["likelihoods"]),
                "avg_likelihood": round(sum(f["likelihoods"]) / len(f["likelihoods"])),
                "low": f["low"], "medium": f["medium"], "high": f["high"],
            }
            for name, f in families.items()
            if len(f["likelihoods"]) >= MIN_FAMILY_ESTIMATES
        ),
        key=lambda r: (-r["count"], r["family"]),
    )
    out["by_month"] = (
        [{"month": m, "count": len(v), "avg_likelihood": round(sum(v) / len(v))} for m, v in sorted(months.items())]
        if len(months) >= 2 else []
    )
    return out


def role_fit_buckets(scored_jobs: list[dict[str, Any]]) -> dict[str, int]:
    """Histogram of role-fit scores over AI-scored jobs."""
    buckets = {label: 0 for label, _ in _ROLE_FIT_BUCKETS}
    for job in scored_jobs:
        score = _role_fit(job)
        for label, upper in _ROLE_FIT_BUCKETS:
            if score < upper:
                buckets[label] += 1
                break
    return buckets


def coverage(jobs: list[dict[str, Any]], top_companies: int = 8) -> dict[str, Any]:
    """Where the pipeline's jobs come from: companies, sources, remote policy."""
    company_counts: Counter = Counter()
    company_labels: dict[str, str] = {}
    for job in jobs:
        name = " ".join(str(job.get("company") or "Unknown").split())
        key = name.lower()
        company_counts[key] += 1
        company_labels.setdefault(key, name)
    ranked = sorted(company_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    companies = [{"company": company_labels[k], "count": n} for k, n in ranked[:top_companies]]
    other = sum(n for _, n in ranked[top_companies:])
    if other:
        companies.append({"company": "Other", "count": other})

    source_counts = Counter(str(j.get("source") or "unknown") for j in jobs)
    sources = [
        {"source": s, "count": n}
        for s, n in sorted(source_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    remote = {key: 0 for key in _REMOTE_KEYS}
    for job in jobs:
        remote[_remote(job)] += 1
    return {"companies": companies, "sources": sources, "remote": remote}


def funnel(
    jobs: list[dict[str, Any]], history: list[dict[str, Any]]
) -> dict[str, Any]:
    """Pipeline funnel from current statuses plus recorded status history.

    ``reached`` treats the stages as ordered: a job seen at "interview" also
    reached "applied" and "screen", even if those transitions were never
    recorded (jobs that predate status history).
    """
    by_job: dict[Any, list[dict[str, Any]]] = {}
    for row in history:
        by_job.setdefault(row.get("job_id"), []).append(row)

    stage_index = {stage: i for i, stage in enumerate(FUNNEL_STAGES)}
    current = Counter(_status(j) for j in jobs)
    reached = [0] * len(FUNNEL_STAGES)
    durations: dict[str, list[float]] = {stage: [] for stage in FUNNEL_STAGES}
    applied_total = 0
    responded = 0

    for job in jobs:
        rows = sorted(
            by_job.get(job.get("id"), []),
            key=lambda r: (str(r.get("changed_at") or ""), r.get("id") or 0),
        )
        seen = {_status(job)}
        for row in rows:
            seen.add(str(row.get("from_status") or "saved").lower())
            seen.add(str(row.get("to_status") or "").lower())
        if job.get("applied_date"):
            seen.add("applied")

        furthest = max((stage_index[s] for s in seen if s in stage_index), default=0)
        for i in range(furthest + 1):
            reached[i] += 1
        if furthest >= stage_index["applied"]:
            applied_total += 1
            if furthest >= stage_index["screen"] or "rejected" in seen:
                responded += 1

        # Time spent in a stage = gap between entering it and the next change.
        entered = _parse_ts(job.get("created_at"))
        for row in rows:
            changed = _parse_ts(row.get("changed_at"))
            stage = str(row.get("from_status") or "saved").lower()
            if entered is not None and changed is not None and stage in durations:
                durations[stage].append(max(0.0, (changed - entered).total_seconds() / 86400))
            if changed is not None:
                entered = changed

    stages = [
        {
            "stage": stage,
            "count": current.get(stage, 0),
            "median_days": round(median(durations[stage]), 1) if durations[stage] else None,
            "reached": reached[i],
        }
        for i, stage in enumerate(FUNNEL_STAGES)
    ]
    return {
        "stages": stages,
        "exits": {status: current.get(status, 0) for status in EXIT_STATUSES},
        "response_rate": round(responded / applied_total, 3) if applied_total else None,
    }


def top_matches(jobs: list[dict[str, Any]], limit: int = 8) -> list[dict[str, Any]]:
    """Best not-yet-applied jobs by AI role fit."""
    candidates = [j for j in jobs if _status(j) == "saved" and is_ai_scored(j)]
    candidates.sort(key=lambda j: (-_role_fit(j), -float(j.get("score_total") or 0), j.get("id") or 0))
    return [
        {
            "id": j.get("id"),
            "title": j.get("title"),
            "company": j.get("company"),
            "score_role_fit": j.get("score_role_fit"),
            "score_total": j.get("score_total"),
            "remote_policy": _remote(j),
            "status": _status(j),
        }
        for j in candidates[:limit]
    ]


def _weights() -> dict[str, int]:
    """The active preset's weights, so the UI never hard-codes the defaults.

    The four classic factors are always present (0 when switched off); AI
    exposure and custom factors appear while they are on.
    """
    active = ranking.active_weights()
    return {**{k: active.get(k, 0) for k in ranking.CLASSIC_FACTORS},
            **{k: w for k, w in active.items() if k not in ranking.CLASSIC_FACTORS}}


def _ranking() -> dict[str, Any]:
    """The active preset's name and its factors (``[{key, label, weight}]``, heaviest first)."""
    cfg = ranking.load_config()
    return {"preset": ranking.active_preset(cfg)["name"], "factors": ranking.active_factors(cfg)}


def build_insights(
    jobs: list[dict[str, Any]], history: list[dict[str, Any]], today: str
) -> dict[str, Any]:
    """All the added /api/analytics sections for a job list."""
    scored = [j for j in jobs if is_ai_scored(j)]
    return {
        "next_actions": next_actions(jobs, today),
        "confidence": confidence_summary(scored),
        "role_fit_buckets": role_fit_buckets(scored),
        "skills": aggregate_skills(scored),
        "coverage": coverage(jobs),
        "funnel": funnel(jobs, history),
        "top_matches": top_matches(jobs),
        "weights": _weights(),
        "ranking": _ranking(),
        "ai_risk": ai_risk_summary(jobs),
    }
