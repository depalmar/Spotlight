"""Pluggable search backend interface with Brave Search implementation.

Every backend returns ``[{"title", "url", "description", "date"}]``. ``date``
is the page's publication date as ``YYYY-MM-DD`` when the provider reports one
(Brave ``page_age``/``age``, Tavily ``published_date``, Serper ``date``), else
``None``. It is the provider's claim, not verified.
"""

import logging
import re
import time
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any

import httpx

import config

logger = logging.getLogger(__name__)

_ISO_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")
_RELATIVE = re.compile(r"^(\d{1,3})\s+(minute|hour|day|week)s?\s+ago$", re.IGNORECASE)
_RELATIVE_UNITS = {"minute": timedelta(minutes=1), "hour": timedelta(hours=1), "day": timedelta(days=1), "week": timedelta(weeks=1)}
_TEXT_FORMATS = ("%b %d, %Y", "%B %d, %Y", "%d %b %Y", "%d %B %Y")


def normalize_result_date(value: Any, now: datetime | None = None) -> str | None:
    """A provider's date for a result as ``YYYY-MM-DD``, or None.

    Accepts ISO timestamps, RFC 2822 dates, "Mar 3, 2025" and "3 days ago"
    (minutes, hours, days or weeks; months and years are too vague). Dates
    before 1990 or in the future are refused.
    """
    if not isinstance(value, str) or not value.strip() or len(value) > 64:
        return None
    text = " ".join(value.split())
    now = now or datetime.now(timezone.utc)
    parsed: datetime | None = None
    iso = _ISO_DATE.match(text)
    rel = _RELATIVE.match(text)
    if iso:
        try:
            parsed = datetime(int(iso.group(1)), int(iso.group(2)), int(iso.group(3)), tzinfo=timezone.utc)
        except ValueError:
            return None
    elif rel:
        parsed = now - int(rel.group(1)) * _RELATIVE_UNITS[rel.group(2).lower()]
    else:
        try:
            parsed = parsedate_to_datetime(text)
        except (TypeError, ValueError, IndexError):
            parsed = None
        if parsed is None:
            for fmt in _TEXT_FORMATS:
                try:
                    parsed = datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
                    break
                except ValueError:
                    continue
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    if parsed.year < 1990 or parsed > now + timedelta(days=1):
        return None
    return parsed.date().isoformat()


def _result(title: Any, url: Any, description: Any, date: str | None) -> dict[str, Any]:
    """One search result; ``date`` is present only when the provider reported one."""
    item: dict[str, Any] = {"title": title, "url": url, "description": description}
    if date:
        item["date"] = date
    return item


class SearchBackend(ABC):
    """Interface for search backends."""

    name: str

    @abstractmethod
    def search(
        self,
        query: str,
        count: int = 10,
        freshness: str | None = None,
    ) -> list[dict[str, Any]]:
        """Execute a search query and return results.

        Args:
            query: Search query string.
            count: Number of results to request.
            freshness: Optional freshness filter.

        Returns:
            List of result dicts with title, url, description fields.
        """


class BraveSearchBackend(SearchBackend):
    """Brave Search API implementation."""

    name = "brave"
    SEARCH_URL = "https://api.search.brave.com/res/v1/web/search"

    def __init__(self, api_key: str | None = None, min_interval: float = 0.5) -> None:
        self._explicit_api_key = api_key
        self._min_interval = min_interval
        self._last_call_ts: float = 0.0

    @property
    def _api_key(self) -> str:
        return self._explicit_api_key or config.BRAVE_API_KEY

    def search(
        self,
        query: str,
        count: int = 10,
        freshness: str | None = None,
    ) -> list[dict[str, Any]]:
        if not self._api_key:
            return []

        elapsed = time.time() - self._last_call_ts
        if elapsed < self._min_interval:
            time.sleep(self._min_interval - elapsed)

        headers = {
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
            "X-Subscription-Token": self._api_key,
        }
        params: dict[str, Any] = {"q": query, "count": count}
        if freshness:
            params["freshness"] = freshness

        try:
            response = httpx.get(
                self.SEARCH_URL,
                headers=headers,
                params=params,
                timeout=15.0,
            )
            response.raise_for_status()
            self._last_call_ts = time.time()

            data = response.json()
            return [
                _result(
                    r.get("title", ""), r.get("url", ""), r.get("description", ""),
                    normalize_result_date(r.get("page_age")) or normalize_result_date(r.get("age")),
                )
                for r in data.get("web", {}).get("results", [])
            ]
        except Exception as e:
            logger.warning("Brave search failed for '%s': %s", query, e)
            return []


class TavilySearchBackend(SearchBackend):
    """Tavily Search API — purpose-built for LLM/agent use (generous free tier)."""

    name = "tavily"
    SEARCH_URL = "https://api.tavily.com/search"

    def __init__(self, api_key: str | None = None) -> None:
        self._explicit_api_key = api_key

    @property
    def _api_key(self) -> str:
        return self._explicit_api_key or config.TAVILY_API_KEY

    def search(
        self,
        query: str,
        count: int = 10,
        freshness: str | None = None,
    ) -> list[dict[str, Any]]:
        if not self._api_key:
            return []
        payload: dict[str, Any] = {
            "api_key": self._api_key,
            "query": query,
            "max_results": count,
        }
        days = {"pd": 1, "pw": 7, "pm": 30, "py": 365}.get(freshness or "")
        if days:
            payload["days"] = days
        try:
            response = httpx.post(self.SEARCH_URL, json=payload, timeout=15.0)
            response.raise_for_status()
            data = response.json()
            return [
                _result(r.get("title", ""), r.get("url", ""), r.get("content", ""), normalize_result_date(r.get("published_date")))
                for r in data.get("results", [])
            ]
        except Exception as e:
            logger.warning("Tavily search failed for '%s': %s", query, e)
            return []


class SerperSearchBackend(SearchBackend):
    """Serper.dev — Google SERP results at low cost."""

    name = "serper"
    SEARCH_URL = "https://google.serper.dev/search"

    def __init__(self, api_key: str | None = None) -> None:
        self._explicit_api_key = api_key

    @property
    def _api_key(self) -> str:
        return self._explicit_api_key or config.SERPER_API_KEY

    def search(
        self,
        query: str,
        count: int = 10,
        freshness: str | None = None,
    ) -> list[dict[str, Any]]:
        if not self._api_key:
            return []
        payload: dict[str, Any] = {"q": query, "num": count}
        tbs = {"pd": "qdr:d", "pw": "qdr:w", "pm": "qdr:m", "py": "qdr:y"}.get(freshness or "")
        if tbs:
            payload["tbs"] = tbs
        headers = {"X-API-KEY": self._api_key, "Content-Type": "application/json"}
        try:
            response = httpx.post(self.SEARCH_URL, headers=headers, json=payload, timeout=15.0)
            response.raise_for_status()
            data = response.json()
            return [
                _result(r.get("title", ""), r.get("link", ""), r.get("snippet", ""), normalize_result_date(r.get("date")))
                for r in data.get("organic", [])
            ]
        except Exception as e:
            logger.warning("Serper search failed for '%s': %s", query, e)
            return []


# ---------------------------------------------------------------------------
# Provider selection and convenience function
# ---------------------------------------------------------------------------

_BACKEND_CLASSES: dict[str, type[SearchBackend]] = {
    "brave": BraveSearchBackend,
    "tavily": TavilySearchBackend,
    "serper": SerperSearchBackend,
}
_instances: dict[str, SearchBackend] = {}
_override_backend: SearchBackend | None = None


def set_search_backend(backend: SearchBackend | None) -> None:
    """Force a specific backend (mainly for tests). Pass None to use config."""
    global _override_backend
    _override_backend = backend


def get_search_backend() -> SearchBackend:
    """Return the backend for the configured SEARCH_PROVIDER (cached per provider)."""
    if _override_backend is not None:
        return _override_backend
    name = (config.SEARCH_PROVIDER or "brave").lower()
    if name not in _BACKEND_CLASSES:
        name = "brave"
    if name not in _instances:
        _instances[name] = _BACKEND_CLASSES[name]()
    return _instances[name]


def search_is_configured() -> bool:
    """True if the configured search provider has an API key set."""
    name = (config.SEARCH_PROVIDER or "brave").lower()
    if name == "tavily":
        return bool(config.TAVILY_API_KEY)
    if name == "serper":
        return bool(config.SERPER_API_KEY)
    return bool(config.BRAVE_API_KEY)


def brave_search(
    query: str,
    count: int = 10,
    freshness: str | None = None,
    api_key: str | None = None,
) -> list[dict[str, Any]]:
    """Run a web search via the configured provider.

    Name kept for backward compatibility. An explicit ``api_key`` forces the
    Brave backend (legacy callers that pass a Brave key directly).
    """
    if api_key:
        return BraveSearchBackend(api_key=api_key).search(query, count, freshness)
    return get_search_backend().search(query, count, freshness)
