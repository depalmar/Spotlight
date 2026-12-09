"""Pluggable ATS (Applicant Tracking System) adapters.

Each adapter fetches job listings from a specific ATS platform's API
and normalizes them into a common dict format.
"""

import logging
import os
from abc import ABC, abstractmethod
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)

# Feed URLs come from search_config.json, which the API can rewrite, so a feed
# may only point at the vendor's own API host over https. A leading "." matches
# any subdomain (Workday tenants live at <tenant>.wdN.myworkdayjobs.com).
ATS_FEED_HOSTS: dict[str, tuple[str, ...]] = {
    "greenhouse": ("boards-api.greenhouse.io", "api.greenhouse.io"),
    "lever": ("api.lever.co", "api.eu.lever.co"),
    "ashby": ("api.ashbyhq.com", "jobs.ashbyhq.com"),
    "workday": (".myworkdayjobs.com",),
}


def _extra_feed_hosts() -> tuple[str, ...]:
    """Extra hosts from SPOTLIGHT_ATS_EXTRA_HOSTS (comma-separated; ".example.com" = any subdomain)."""
    raw = os.getenv("SPOTLIGHT_ATS_EXTRA_HOSTS", "")
    return tuple(h.strip().lower() for h in raw.split(",") if h.strip())


def feed_url_problem(api_type: str, url: Any) -> str | None:
    """Why this feed URL must not be fetched, or None when it is acceptable."""
    if not isinstance(url, str) or not url.strip():
        return "missing URL"
    try:
        parts = urlsplit(url.strip())
        host = (parts.hostname or "").lower().rstrip(".")
        _ = parts.port  # raises ValueError on a malformed port
    except ValueError:
        return "malformed URL"
    if parts.scheme.lower() != "https":
        return "feed URLs must use https"
    if parts.username or parts.password:
        return "feed URLs must not contain credentials"
    allowed = ATS_FEED_HOSTS.get(str(api_type).lower(), ()) + _extra_feed_hosts()
    for entry in allowed:
        if entry.startswith("."):
            if host.endswith(entry) and host != entry[1:]:
                return None
        elif host == entry:
            return None
    return f"host {host or '(none)'!r} is not an allowed {api_type} feed host"


class ATSAdapter(ABC):
    """Interface for ATS platform adapters."""

    name: str

    @abstractmethod
    def fetch_jobs(self, api_url: str, company: str) -> list[dict[str, Any]]:
        """Fetch job listings from the ATS API.

        Args:
            api_url: The API endpoint URL.
            company: Company name for labeling.

        Returns:
            List of normalized job dicts.
        """


class GreenhouseAdapter(ATSAdapter):
    """Greenhouse job board API adapter."""

    name = "greenhouse"

    def fetch_jobs(self, api_url: str, company: str) -> list[dict[str, Any]]:
        try:
            response = httpx.get(api_url, params={"content": "true"}, timeout=15.0)
            response.raise_for_status()
            data = response.json()
        except Exception as e:
            logger.warning("Greenhouse API request failed: %s", e)
            return []

        postings = data.get("jobs", data) if isinstance(data, dict) else data
        if not isinstance(postings, list):
            logger.warning("Unexpected Greenhouse response format")
            return []

        logger.info("%s Greenhouse: %d total postings", company, len(postings))
        jobs_out: list[dict[str, Any]] = []

        for posting in postings:
            title = posting.get("title", "")
            location_obj = posting.get("location", {})
            location = location_obj.get("name", "") if isinstance(location_obj, dict) else str(location_obj)
            job_url = posting.get("absolute_url", "")

            desc_html = posting.get("content", "")
            desc_text = ""
            if desc_html:
                desc_text = BeautifulSoup(desc_html, "html.parser").get_text(separator="\n", strip=True)

            remote_policy = "unknown"
            loc_lower = location.lower()
            if "remote" in loc_lower:
                remote_policy = "remote"
            elif "hybrid" in loc_lower:
                remote_policy = "hybrid"

            jobs_out.append({
                "title": title,
                "company": company,
                "url": job_url,
                "location": location,
                "remote_policy": remote_policy,
                "description_raw": desc_text[:8000],
                "requirements": [],
                "tech_stack": [],
            })

        return jobs_out


class AshbyAdapter(ATSAdapter):
    """Ashby job board API adapter."""

    name = "ashby"

    def fetch_jobs(self, api_url: str, company: str) -> list[dict[str, Any]]:
        try:
            response = httpx.get(api_url, timeout=15.0)
            response.raise_for_status()
            data = response.json()
        except Exception as e:
            logger.warning("Ashby API request failed: %s", e)
            return []

        postings = data.get("jobs", [])
        logger.info("%s Ashby: %d total postings", company, len(postings))
        jobs_out: list[dict[str, Any]] = []

        for posting in postings:
            title = posting.get("title", "")
            location = posting.get("location", "")
            is_remote = posting.get("isRemote", False)
            job_url = posting.get("jobUrl", "") or posting.get("hostedUrl", "")
            desc_html = posting.get("descriptionHtml", "") or posting.get("descriptionPlain", "")

            desc_text = ""
            if desc_html:
                desc_text = BeautifulSoup(desc_html, "html.parser").get_text(separator="\n", strip=True)

            remote_policy = "remote" if is_remote else ("hybrid" if "hybrid" in location.lower() else "unknown")

            jobs_out.append({
                "title": title,
                "company": company,
                "url": job_url,
                "location": location or ("Remote" if is_remote else ""),
                "remote_policy": remote_policy,
                "description_raw": desc_text[:8000],
                "requirements": [],
                "tech_stack": [],
            })

        return jobs_out


class LeverAdapter(ATSAdapter):
    """Lever job board API adapter. API: https://api.lever.co/v0/postings/{identifier}?mode=json"""

    name = "lever"

    def fetch_jobs(self, api_url: str, company: str) -> list[dict[str, Any]]:
        try:
            response = httpx.get(api_url, params={"mode": "json"}, timeout=15.0)
            response.raise_for_status()
            data = response.json()
        except Exception as e:
            logger.warning("Lever API request failed: %s", e)
            return []

        postings = data if isinstance(data, list) else data.get("postings", data.get("jobs", []))
        if not isinstance(postings, list):
            logger.warning("Unexpected Lever response format")
            return []

        logger.info("%s Lever: %d total postings", company, len(postings))
        jobs_out: list[dict[str, Any]] = []

        for posting in postings:
            title = posting.get("text") or posting.get("title", "")
            job_url = posting.get("hostedUrl") or posting.get("applyUrl", "")
            categories = posting.get("categories", {}) or {}
            location = ""
            if isinstance(categories, dict):
                location = categories.get("location", "") or categories.get("Location", "")
            elif isinstance(categories, list):
                for c in categories:
                    if isinstance(c, dict) and c.get("location"):
                        location = c.get("location", "")
                        break
            desc = posting.get("description", "") or posting.get("text", "")
            if isinstance(desc, list):
                desc = " ".join(str(x) for x in desc)
            # `categories` may be a dict or a list — never assume .get() exists.
            commitment = ""
            if isinstance(categories, dict):
                commitment = categories.get("commitment") or categories.get("Commitment") or ""
            elif isinstance(categories, list):
                for c in categories:
                    if isinstance(c, dict) and (c.get("commitment") or c.get("Commitment")):
                        commitment = c.get("commitment") or c.get("Commitment")
                        break
            commitment = commitment.lower()
            remote_policy = "remote" if "remote" in commitment else ("hybrid" if "hybrid" in commitment else "unknown")

            jobs_out.append({
                "title": title,
                "company": company,
                "url": job_url,
                "location": str(location),
                "remote_policy": remote_policy,
                "description_raw": (desc or "")[:8000],
                "requirements": [],
                "tech_stack": [],
            })

        return jobs_out


class WorkdayAdapter(ATSAdapter):
    """Workday-style job feed adapter. Expects JSON with jobPostings or similar array."""

    name = "workday"

    def fetch_jobs(self, api_url: str, company: str) -> list[dict[str, Any]]:
        jobs_out: list[dict[str, Any]] = []
        seen_urls: set[str] = set()
        offset = 0
        total: int | None = None
        max_pages = 25  # hard cap so a misbehaving feed can never loop forever

        for page in range(max_pages):
            params = {"offset": offset} if offset else {}
            try:
                response = httpx.get(api_url, params=params, timeout=15.0)
                response.raise_for_status()
                data = response.json()
            except Exception as e:
                logger.warning("Workday/feed API request failed: %s", e)
                break

            postings: Any = None
            if isinstance(data, list):
                postings = data
            elif isinstance(data, dict):
                postings = data.get("jobPostings") or data.get("positions") or data.get("jobs")
                if total is None and isinstance(data.get("total"), (int, float)):
                    total = int(data["total"])
            if not isinstance(postings, list):
                if page == 0:
                    logger.warning("No job list in response")
                break
            if not postings:
                break

            for posting in postings:
                if not isinstance(posting, dict):
                    continue
                info = posting.get("jobPostingInfo") or posting
                title = info.get("title") or info.get("jobTitle") or posting.get("title", "")
                loc = info.get("locationsText") or info.get("location") or posting.get("location", "")
                ext_path = info.get("externalUrlPath") or info.get("url") or posting.get("url", "")
                if ext_path and not str(ext_path).startswith("http"):
                    job_url = urljoin(api_url, str(ext_path))
                else:
                    job_url = str(ext_path or "")
                if job_url and job_url in seen_urls:
                    continue
                if job_url:
                    seen_urls.add(job_url)
                desc = info.get("jobDescription") or posting.get("description", "") or ""
                jobs_out.append({
                    "title": str(title),
                    "company": company,
                    "url": job_url,
                    "location": str(loc),
                    "remote_policy": "unknown",
                    "description_raw": (desc or "")[:8000],
                    "requirements": [],
                    "tech_stack": [],
                })

            offset += len(postings)
            # Stop once we've collected everything the feed reported. When the
            # response carries no `total`, treat it as a single, non-paginated page.
            if total is None or offset >= total:
                break

        logger.info("%s Workday/feed: %d total postings", company, len(jobs_out))
        return jobs_out


# ---------------------------------------------------------------------------
# Adapter registry
# ---------------------------------------------------------------------------

_ADAPTERS: dict[str, ATSAdapter] = {}


def register_adapter(adapter: ATSAdapter) -> None:
    """Register an ATS adapter by name."""
    _ADAPTERS[adapter.name] = adapter


def get_adapter(name: str) -> ATSAdapter | None:
    """Look up a registered adapter by name."""
    return _ADAPTERS.get(name)


def list_adapters() -> list[str]:
    """Return names of all registered adapters."""
    return list(_ADAPTERS.keys())


# Register built-in adapters
register_adapter(GreenhouseAdapter())
register_adapter(AshbyAdapter())
register_adapter(LeverAdapter())
register_adapter(WorkdayAdapter())
