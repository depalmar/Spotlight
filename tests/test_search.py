"""Tests for modules/search.py — pluggable search providers + configuration."""
from unittest.mock import MagicMock, patch

import config
from modules import search


def _post_returning(payload):
    resp = MagicMock()
    resp.raise_for_status.return_value = None
    resp.json.return_value = payload
    return resp


class TestTavilyBackend:
    def test_parses_results(self):
        payload = {"results": [{"title": "Sec Eng", "url": "https://x/1", "content": "snippet text"}]}
        with patch.object(config, "TAVILY_API_KEY", "tvly-test"), \
             patch("modules.search.httpx.post", return_value=_post_returning(payload)):
            out = search.TavilySearchBackend().search("security engineer remote")
        assert out == [{"title": "Sec Eng", "url": "https://x/1", "description": "snippet text"}]

    def test_no_key_returns_empty(self):
        with patch.object(config, "TAVILY_API_KEY", ""):
            assert search.TavilySearchBackend().search("q") == []


class TestSerperBackend:
    def test_parses_results(self):
        payload = {"organic": [{"title": "Staff Eng", "link": "https://y/2", "snippet": "snip"}]}
        with patch.object(config, "SERPER_API_KEY", "serper-test"), \
             patch("modules.search.httpx.post", return_value=_post_returning(payload)):
            out = search.SerperSearchBackend().search("staff engineer")
        assert out == [{"title": "Staff Eng", "url": "https://y/2", "description": "snip"}]

    def test_error_returns_empty(self):
        resp = MagicMock()
        resp.raise_for_status.side_effect = Exception("boom")
        with patch.object(config, "SERPER_API_KEY", "serper-test"), \
             patch("modules.search.httpx.post", return_value=resp):
            assert search.SerperSearchBackend().search("q") == []


class TestProviderSelection:
    def test_search_is_configured_per_provider(self):
        with patch.object(config, "SEARCH_PROVIDER", "tavily"), patch.object(config, "TAVILY_API_KEY", "k"):
            assert search.search_is_configured() is True
        with patch.object(config, "SEARCH_PROVIDER", "tavily"), patch.object(config, "TAVILY_API_KEY", ""):
            assert search.search_is_configured() is False
        with patch.object(config, "SEARCH_PROVIDER", "brave"), patch.object(config, "BRAVE_API_KEY", "k"):
            assert search.search_is_configured() is True
        with patch.object(config, "SEARCH_PROVIDER", "brave"), patch.object(config, "BRAVE_API_KEY", ""):
            assert search.search_is_configured() is False

    def test_get_search_backend_selects_provider(self):
        search.set_search_backend(None)
        try:
            with patch.object(config, "SEARCH_PROVIDER", "serper"):
                assert search.get_search_backend().name == "serper"
            with patch.object(config, "SEARCH_PROVIDER", "tavily"):
                assert search.get_search_backend().name == "tavily"
            with patch.object(config, "SEARCH_PROVIDER", "unknown-provider"):
                assert search.get_search_backend().name == "brave"  # safe fallback
        finally:
            search.set_search_backend(None)

    def test_brave_search_routes_to_configured_provider(self):
        payload = {"results": [{"title": "T", "url": "https://routed/1", "content": "c"}]}
        search.set_search_backend(None)
        try:
            with patch.object(config, "SEARCH_PROVIDER", "tavily"), \
                 patch.object(config, "TAVILY_API_KEY", "tvly-test"), \
                 patch("modules.search.httpx.post", return_value=_post_returning(payload)):
                out = search.brave_search("some query")
            assert out and out[0]["url"] == "https://routed/1"
        finally:
            search.set_search_backend(None)
