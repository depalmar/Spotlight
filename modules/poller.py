"""Scheduled polling for new job listings using search + ATS adapters."""

import json
import logging
import time
from typing import Any

from apscheduler.schedulers.background import BackgroundScheduler

import config
import db
from config import POLLING_ENABLED, POLLING_INTERVAL_HOURS, SEARCH_CONFIG_PATH
from modules.ai_client import call_ai_json, sanitize_prompt_input
from modules.ats_adapters import feed_url_problem, get_adapter
from modules.remote_detect import apply_remote_detection
from modules.salary import apply_salary
from modules.scorer import score_job, work_arrangement
from modules.search import brave_search as _brave_search_shared

logger = logging.getLogger(__name__)


def _load_search_config() -> dict:
    """Load search configuration from search_config.json (fresh each call).

    Read fresh (not cached) so edits to search_config.json — companies,
    queries, keywords — take effect on the next poll without a restart.
    """
    try:
        with open(SEARCH_CONFIG_PATH, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        logger.warning(
            "search_config.json not found at %s. "
            "Copy search_config.example.json and customize it.",
            SEARCH_CONFIG_PATH,
        )
        return {
            "search_queries": [],
            "direct_career_apis": [],
            "role_keywords": [],
            "level_keywords": [],
            "ai_keywords": [],
        }


JOB_EXTRACTION_PROMPT = """You are a strict job posting filter. Given web search results, extract ONLY real, individual job postings as a JSON array.

For each REAL job posting found, extract:
{{
  "title": "exact job title (must be a role like 'Senior Security Engineer', NOT a product name)",
  "company": "company name (the employer, NOT a product/platform name)",
  "url": "direct URL to the job posting or application page",
  "location": "location or 'Remote'",
  "remote_policy": "remote|hybrid|onsite|unknown",
  "salary_min": null or integer (annual USD),
  "salary_max": null or integer (annual USD),
  "requirements": ["key requirement 1", "key requirement 2"],
  "tech_stack": ["technology 1", "technology 2"],
  "description_summary": "2-3 sentence summary of the role"
}}

STRICT RULES:
- REJECT product pages, marketing pages, career index pages, blog posts, aggregator pages
- REJECT YouTube videos, LinkedIn company pages, login pages
- A real job title contains a human role (Engineer, Manager, Director, Analyst, Researcher, etc.)
- A real job URL points to an ATS or job board (greenhouse, lever, workday, indeed, linkedin/jobs/view)
- If the title sounds like a product or feature, it is NOT a job
- If salary is not mentioned, set salary fields to null
- Deduplicate: if the same job appears multiple times, include it only once

Respond ONLY with a JSON array. If no valid job postings found, return [].

Search results:
{search_results}"""

scheduler = BackgroundScheduler()


def start_polling(
    search_queries: list[str] | None = None,
    interval_hours: int | None = None,
) -> None:
    """Start the polling scheduler.

    Args:
        search_queries: List of search query strings.
        interval_hours: Polling interval in hours.
    """
    if not POLLING_ENABLED:
        logger.info("Polling is disabled. Set POLLING_ENABLED=true in .env to enable.")
        return

    cfg = _load_search_config()
    queries = search_queries or cfg.get("search_queries", [])
    interval = interval_hours or POLLING_INTERVAL_HOURS

    scheduler.add_job(
        _run_scheduled_poll,
        "interval",
        hours=interval,
        args=[queries],
        id="job_poller",
        replace_existing=True,
    )
    scheduler.start()
    logger.info("Started polling every %d hours.", interval)

    _run_scheduled_poll(queries)


def stop_polling() -> None:
    """Stop the polling scheduler."""
    if scheduler.running:
        scheduler.shutdown(wait=False)
        logger.info("Polling stopped.")


def poll_now(search_queries: list[str] | None = None) -> dict[str, Any]:
    """Run a single poll cycle immediately and return results summary.

    Args:
        search_queries: Optional override for search queries.

    Returns:
        Dict with counts of jobs found, added, and skipped.
    """
    cfg = _load_search_config()
    queries = search_queries or cfg.get("search_queries", [])
    return _poll_all(queries)


def _run_scheduled_poll(search_queries: list[str]) -> dict[str, Any]:
    """Scheduled-poll entry point. Refresh config from .env first so the
    long-running poller process picks up settings saved via the API (keys,
    search provider) without a restart, then run a normal poll cycle.
    """
    config.reload()
    return _poll_all(search_queries)


def _excluded_by_arrangement(job: dict[str, Any]) -> bool:
    """Remote only: a result that is clearly onsite is not added (and costs no AI call).

    Call after ``apply_remote_detection``. Hybrid and unknown results are kept;
    they score low or neutral instead.
    """
    return job.get("remote_policy") == "onsite" and work_arrangement() == "remote_only"


def _poll_all(search_queries: list[str]) -> dict[str, Any]:
    """Poll web-search queries (when a provider is configured) and direct ATS feeds."""
    from modules.search import search_is_configured

    logger.info("Starting poll cycle...")
    total_added = 0
    total_skipped = 0
    total_errors = 0

    # Web search is optional; the direct ATS feeds below run regardless.
    web_search_enabled = search_is_configured()
    if not web_search_enabled:
        logger.info("No web-search provider configured — polling direct ATS feeds only.")

    queries = search_queries if web_search_enabled else []
    for query in queries:
        try:
            results = _brave_search_shared(query, freshness="pw")
            if not results:
                logger.debug("No results for: %s", query)
                continue

            jobs = _extract_jobs_from_results(results)
            logger.info("'%s' -> %d job(s) extracted", query, len(jobs))

            for job in jobs:
                try:
                    url = job.get("url", "")
                    if not url or db.job_exists_by_url(url):
                        total_skipped += 1
                        continue
                    # Same posting already saved under a URL variant.
                    if db.find_duplicate_job(job.get("company"), job.get("title"), url) is not None:
                        total_skipped += 1
                        continue

                    apply_remote_detection(job)
                    if _excluded_by_arrangement(job):
                        total_skipped += 1
                        continue
                    scores = score_job(job)
                    job_id = db.create_job(
                        title=job.get("title", "Unknown Title"),
                        company=job.get("company", "Unknown Company"),
                        url=url,
                        source="brave_search",
                        location=job.get("location"),
                        remote_policy=job.get("remote_policy", "unknown"),
                        description_raw=job.get("description_summary", ""),
                        requirements=job.get("requirements", []),
                        tech_stack=job.get("tech_stack", []),
                        salary_posted_min=job.get("salary_min"),
                        salary_posted_max=job.get("salary_max"),
                        **scores,
                    )
                    total_added += 1
                    logger.info("  + %s at %s", job.get("title"), job.get("company"))
                    try:
                        from modules.notifications import notify_new_high_scoring_job
                        notify_new_high_scoring_job({**job, **scores})
                    except Exception as nerr:
                        logger.debug("Notification skip: %s", nerr)
                    _enrich_and_rescore(job_id)
                    _queue_auto_ai_exposure(job_id)

                except Exception as e:
                    total_errors += 1
                    logger.error("  Error processing job: %s", e)

        except Exception as e:
            total_errors += 1
            logger.error("Search failed for '%s': %s", query, e)

        time.sleep(1)

    cfg = _load_search_config()
    for source in cfg.get("direct_career_apis", []):
        try:
            added, skipped = _poll_career_api(source)
            total_added += added
            total_skipped += skipped
        except Exception as e:
            total_errors += 1
            logger.error("Career API failed for %s: %s", source["company"], e)

    summary = {
        "added": total_added,
        "skipped": total_skipped,
        "errors": total_errors,
        "queries_run": len(search_queries),
    }
    logger.info("Poll complete: %d added, %d skipped, %d errors", total_added, total_skipped, total_errors)
    return summary


def _extract_jobs_from_results(results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Use AI to extract structured job data from search results."""
    formatted = "\n\n".join(
        f"Title: {r['title']}\nURL: {r['url']}\nSnippet: {r['description']}"
        for r in results
    )

    prompt = JOB_EXTRACTION_PROMPT.replace("{search_results}", sanitize_prompt_input(formatted[:8000]))

    try:
        extracted = call_ai_json(prompt, max_tokens=4096)
        if isinstance(extracted, list):
            return [_normalize_job(j) for j in extracted if _is_valid_job(j)]
        if isinstance(extracted, dict) and "jobs" in extracted:
            return [_normalize_job(j) for j in extracted["jobs"] if _is_valid_job(j)]
        return []
    except Exception as e:
        logger.error("AI extraction failed: %s", e)
        return []


def _is_valid_job(job: dict) -> bool:
    """Check if an extracted job dict has minimum required fields and an http(s) URL."""
    return (
        isinstance(job, dict)
        and bool(job.get("title"))
        and bool(job.get("company"))
        and db.is_http_url(job.get("url"))
    )


def _normalize_job(job: dict[str, Any]) -> dict[str, Any]:
    """Normalize extracted job fields to standard types."""
    return {
        "title": str(job.get("title", "Unknown Title")),
        "company": str(job.get("company", "Unknown Company")),
        "url": str(job.get("url", "")),
        "location": job.get("location"),
        "remote_policy": str(job.get("remote_policy", "unknown")).lower(),
        "description_summary": job.get("description_summary", ""),
        "requirements": job.get("requirements", []),
        "tech_stack": job.get("tech_stack", []),
        "salary_min": _safe_int(job.get("salary_min")),
        "salary_max": _safe_int(job.get("salary_max")),
    }


def _poll_career_api(source: dict[str, str]) -> tuple[int, int]:
    """Poll a direct career page API using the appropriate ATS adapter.

    Returns:
        Tuple of (added_count, skipped_count).
    """
    company = source["company"]
    url = source["url"]
    api_type = source["type"]
    added = 0
    skipped = 0

    logger.info("Polling %s career API (%s)...", company, api_type)

    adapter = get_adapter(api_type)
    if adapter is None:
        logger.warning("Unknown ATS type: %s. Register an adapter via ats_adapters.register_adapter().", api_type)
        return 0, 0

    problem = feed_url_problem(api_type, url)
    if problem:
        logger.warning(
            "Skipping %s feed for %s: %s. Add the host to SPOTLIGHT_ATS_EXTRA_HOSTS if you trust it.",
            api_type, company, problem,
        )
        return 0, 0

    jobs = adapter.fetch_jobs(url, company)

    cfg = _load_search_config()
    role_keywords = cfg.get("role_keywords", ["security", "software", "engineer"])
    level_keywords = cfg.get("level_keywords", ["senior", "staff", "principal", "lead"])
    ai_keywords = cfg.get("ai_keywords", ["ai", "ml", "machine learning", "llm"])

    for job in jobs:
        title_lower = job.get("title", "").lower()
        has_role = any(kw in title_lower for kw in role_keywords)
        has_level = any(kw in title_lower for kw in level_keywords)
        has_ai = any(kw in title_lower for kw in ai_keywords)
        is_relevant = (
            (has_role and has_level)
            or (has_ai and "engineer" in title_lower)
            or (has_role and "engineer" in title_lower)
            or (has_role and "researcher" in title_lower)
        )
        if not is_relevant:
            continue

        job_url = job.get("url", "")
        if not db.is_http_url(job_url) or db.job_exists_by_url(job_url):
            skipped += 1
            continue
        if db.find_duplicate_job(company, job.get("title"), job_url) is not None:
            skipped += 1
            continue

        try:
            apply_remote_detection(job)
            if _excluded_by_arrangement(job):
                skipped += 1
                continue
            apply_salary(job)  # ATS feeds carry the salary only inside the description text
            scores = score_job(job)
            job_id = db.create_job(
                title=job["title"],
                company=company,
                url=job_url,
                source="career_api",
                salary_posted_min=job.get("salary_posted_min"),
                salary_posted_max=job.get("salary_posted_max"),
                location=job.get("location"),
                remote_policy=job.get("remote_policy", "unknown"),
                description_raw=job.get("description_raw", ""),
                requirements=job.get("requirements", []),
                tech_stack=job.get("tech_stack", []),
                **scores,
            )
            added += 1
            logger.info("  + %s at %s", job["title"], company)
            try:
                from modules.notifications import notify_new_high_scoring_job
                notify_new_high_scoring_job({**job, **scores})
            except Exception:
                pass
            _enrich_and_rescore(job_id)
            _queue_auto_ai_exposure(job_id)

        except Exception as e:
            logger.error("  Error adding %s: %s", job.get("title"), e)

    logger.info("  %s: %d added, %d skipped", company, added, skipped)
    return added, skipped


def _safe_int(val: Any) -> int | None:
    """Convert a value to int, returning None on failure."""
    if val is None:
        return None
    try:
        return int(val)
    except (ValueError, TypeError):
        return None


def _queue_auto_ai_exposure(job_id: int) -> None:
    """Opt-in (AUTO_AI_EXPOSURE, off by default): one AI exposure estimate for a new top match."""
    try:
        from modules import ai_risk_auto
        ai_risk_auto.queue([job_id])
    except Exception as e:
        logger.debug("Automatic AI exposure skipped: %s", e)


def _enrich_and_rescore(job_id: int) -> None:
    """Enrich a job with company intel, then re-score with the new data."""
    try:
        from modules.enrichment import enrich_job

        job = db.get_job(job_id)
        if not job:
            return

        enrichment = enrich_job(job)
        if not enrichment:
            return

        db.update_job(job_id, **enrichment)
        db.log_activity(job_id, "enriched", f"Auto-enriched {job['company']}")
        logger.info("    Enriched: %s", job["company"])

        updated_job = db.get_job(job_id)
        new_scores = score_job(updated_job)
        db.update_job(job_id, **new_scores)
        db.log_activity(job_id, "scored", f"Re-scored with company intel: {new_scores['score_total']}")
        logger.info("    Re-scored: %s", new_scores["score_total"])

    except Exception as e:
        logger.error("    Enrichment failed for job %d: %s", job_id, e)
