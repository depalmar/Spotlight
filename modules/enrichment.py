"""Company enrichment engine — AI-powered company research via Brave Search."""

import contextlib
import json
import logging
from datetime import datetime, timedelta
from typing import Any

import db
from modules.ai_client import call_ai_json, sanitize_prompt_input
from modules.search import brave_search as _brave_search_shared
from modules.search import search_is_configured

logger = logging.getLogger(__name__)

CACHE_TTL_DAYS = 7

_SALARY_FIELDS = {"salary_estimated_min", "salary_estimated_max", "salary_estimated_tc"}
_cache_table_ready = False

CACHE_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS company_cache (
    company TEXT PRIMARY KEY,
    data TEXT,
    fetched_at TEXT DEFAULT (datetime('now'))
);
"""

ENRICHMENT_PROMPT = """You are a company research analyst. Given the following web search results about "{company}", extract intelligence relevant to a job seeker evaluating this company.

Search results:
{search_results}

The job title being evaluated is: {title}

Return a JSON object with these fields (use null for anything you can't determine):
{{
  "glassdoor_rating": null or float (1.0-5.0),
  "glassdoor_url": null or string,
  "headcount_trend": "growing" | "stable" | "shrinking" | "unknown",
  "recent_layoffs": true | false | null,
  "employee_count": null or string (e.g. "5,000-10,000"),
  "funding_stage": null or string (e.g. "Series D", "Public", "IPO 2021"),
  "recent_funding": null or string (e.g. "$300M Series E in Jan 2026"),
  "headquarters": null or string,
  "industry": null or string,
  "founded_year": null or integer,
  "ceo": null or string,
  "salary_min": null or integer (annual USD for this role level),
  "salary_max": null or integer (annual USD for this role level),
  "salary_tc": null or integer (estimated total comp),
  "competitors": [] or list of strings (2-5 main competitors),
  "recent_news": [] or list of strings (2-4 brief recent news items),
  "company_summary": null or string (2-3 sentence overview),
  "culture_notes": null or string (1-2 sentences on culture/work-life from reviews),
  "risk_flags": [] or list of strings (any red flags: layoffs, lawsuits, leadership turnover)
}}

Respond ONLY with valid JSON. Be factual — only include information supported by the search results."""


def enrich_job(job: dict[str, Any]) -> dict[str, Any]:
    """Enrich a job with AI-analyzed company intelligence from Brave Search.

    Args:
        job: Job record dict with company and title fields.

    Returns:
        Dict of enrichment fields to update on the job record.
    """
    company = job.get("company", "")
    title = job.get("title", "")

    if not company:
        return {}

    # Use cached company-level data (excludes per-role salary)
    cached = _get_cached(company)
    if cached:
        # Salary is per-role, not cached — strip it from cache hits
        cached.pop("salary_estimated_min", None)
        cached.pop("salary_estimated_max", None)
        cached.pop("salary_estimated_tc", None)
        return cached

    if not search_is_configured():
        return _fallback_enrich(company, title)

    enrichment: dict[str, Any] = {}

    # Run multiple Brave searches for comprehensive coverage
    queries = [
        f"{company} glassdoor rating reviews employee culture",
        f"{company} {title} salary total compensation levels.fyi",
        f"{company} layoffs hiring funding news 2025 2026",
        f"{company} company overview headquarters employees founded",
    ]

    all_results = []
    for query in queries:
        results = _brave_search_shared(query, count=5)
        all_results.extend(results)

    if not all_results:
        return {}

    # Feed all results to AI for structured extraction
    formatted = "\n\n".join(
        f"Title: {r['title']}\nURL: {r['url']}\nSnippet: {r['description']}"
        for r in all_results
    )

    prompt = ENRICHMENT_PROMPT.replace("{company}", sanitize_prompt_input(company)).replace(
        "{title}", sanitize_prompt_input(title)
    ).replace("{search_results}", sanitize_prompt_input(formatted[:10000]))

    try:
        data = call_ai_json(prompt, max_tokens=4096)
    except Exception as e:
        logger.error("AI extraction failed for %s: %s", company, e)
        return {}

    # call_ai_json may return a list for array-shaped responses; enrichment
    # expects an object, so coerce anything else to an empty mapping.
    if not isinstance(data, dict):
        data = {}

    # Map AI response to DB fields. Ignore non-numeric ratings rather than
    # persisting a value that later crashes scoring.
    raw_rating = data.get("glassdoor_rating")
    if raw_rating is not None:
        with contextlib.suppress(TypeError, ValueError):
            enrichment["company_glassdoor_rating"] = float(raw_rating)
    if data.get("glassdoor_url"):
        enrichment["company_glassdoor_url"] = data["glassdoor_url"]
    if data.get("headcount_trend"):
        enrichment["company_headcount_trend"] = data["headcount_trend"]
    if data.get("recent_layoffs") is not None:
        enrichment["company_recent_layoffs"] = data["recent_layoffs"]

    # Salary estimates — only apply if they look reasonable for the role
    # (not cached at company level; these are per-role estimates)
    sal_min = data.get("salary_min")
    sal_max = data.get("salary_max")
    sal_tc = data.get("salary_tc")
    if sal_tc and isinstance(sal_tc, (int, float)) and 50000 <= sal_tc <= 700000:
        enrichment["salary_estimated_tc"] = int(sal_tc)
    if sal_min and isinstance(sal_min, (int, float)) and 50000 <= sal_min <= 700000:
        enrichment["salary_estimated_min"] = int(sal_min)
    if sal_max and isinstance(sal_max, (int, float)) and 50000 <= sal_max <= 700000:
        enrichment["salary_estimated_max"] = int(sal_max)

    # Store extended intel as JSON in company_notes
    extended = {}
    for field in [
        "employee_count", "funding_stage", "recent_funding", "headquarters",
        "industry", "founded_year", "ceo", "competitors", "recent_news",
        "company_summary", "culture_notes", "risk_flags",
    ]:
        if data.get(field):
            extended[field] = data[field]

    if extended:
        enrichment["company_notes"] = json.dumps(extended)

    if enrichment:
        cache_data = {k: v for k, v in enrichment.items() if k not in _SALARY_FIELDS}
        if cache_data:
            _set_cached(company, cache_data)

    return enrichment


def _fallback_enrich(company: str, title: str) -> dict[str, Any]:
    """Minimal enrichment when no Brave API key is available."""
    try:
        prompt = (
            f"What do you know about {company}? Provide a brief summary relevant to "
            f"someone evaluating a job there as '{title}'. Return JSON with: "
            f"company_summary (2-3 sentences), headcount_trend (growing/stable/shrinking/unknown), "
            f"industry (string). Only use your existing knowledge, be honest about uncertainty."
        )
        data = call_ai_json(prompt, max_tokens=512)
        result = {}
        if data.get("headcount_trend"):
            result["company_headcount_trend"] = data["headcount_trend"]
        extended = {}
        for field in ["company_summary", "industry"]:
            if data.get(field):
                extended[field] = data[field]
        if extended:
            result["company_notes"] = json.dumps(extended)
        return result
    except Exception:
        return {}


def _get_cached(company: str) -> dict[str, Any] | None:
    """Get cached enrichment data for a company, respecting TTL."""
    try:
        _ensure_cache_table()
        with db.get_db() as conn:
            row = conn.execute(
                "SELECT data, fetched_at FROM company_cache WHERE company = ?",
                (company,),
            ).fetchone()
            if row:
                fetched = row["fetched_at"]
                if fetched:
                    try:
                        fetched_dt = datetime.fromisoformat(fetched)
                        if datetime.now() - fetched_dt > timedelta(days=CACHE_TTL_DAYS):
                            conn.execute(
                                "DELETE FROM company_cache WHERE company = ?",
                                (company,),
                            )
                            return None
                    except (ValueError, TypeError):
                        pass
                return json.loads(row["data"])
    except Exception:
        pass
    return None


def _set_cached(company: str, data: dict[str, Any]) -> None:
    """Cache enrichment data for a company."""
    try:
        _ensure_cache_table()
        with db.get_db() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO company_cache (company, data) VALUES (?, ?)",
                (company, json.dumps(data)),
            )
    except Exception as e:
        logger.warning("Failed to cache data for %s: %s", company, e)


def _ensure_cache_table() -> None:
    """Create the company cache table once per process."""
    global _cache_table_ready
    if _cache_table_ready:
        return
    with db.get_db() as conn:
        conn.executescript(CACHE_TABLE_SQL)
    _cache_table_ready = True
