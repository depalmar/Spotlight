"""Pluggable search backend interface with Brave Search implementation."""

import logging
import time
from abc import ABC, abstractmethod
from typing import Any

import httpx

import config

logger = logging.getLogger(__name__)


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
                {
                    "title": r.get("title", ""),
                    "url": r.get("url", ""),
                    "description": r.get("description", ""),
                }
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
                {
                    "title": r.get("title", ""),
                    "url": r.get("url", ""),
                    "description": r.get("content", ""),
                }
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
                {
                    "title": r.get("title", ""),
                    "url": r.get("link", ""),
                    "description": r.get("snippet", ""),
                }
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
