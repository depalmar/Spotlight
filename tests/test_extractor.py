"""Tests for modules/extractor.py — SSRF guard and the page-fetch chain."""
import contextlib
import gzip
from unittest.mock import patch

import httpx
import pytest

import config
from modules import extractor
from modules.extractor import _assert_fetchable_url


class TestAssertFetchableUrl:
    @pytest.mark.parametrize("url", [
        "http://169.254.169.254/latest/meta-data/",  # cloud metadata (link-local)
        "http://127.0.0.1:8001/api/jobs",            # loopback (numeric)
        "http://localhost/admin",                    # loopback (by name)
        "http://10.0.0.5/internal",                  # private
        "http://192.168.1.10/",                      # private
        "http://[::1]/",                             # IPv6 loopback
    ])
    def test_rejects_internal_addresses(self, url):
        with pytest.raises(ValueError):
            _assert_fetchable_url(url)

    @pytest.mark.parametrize("url", [
        "ftp://example.com/file",
        "file:///etc/passwd",
        "gopher://example.com/",
        "https:///no-host",
    ])
    def test_rejects_non_http_or_hostless(self, url):
        with pytest.raises(ValueError):
            _assert_fetchable_url(url)

    def test_allows_public_url(self):
        # Mock DNS so the test doesn't depend on network; 93.184.216.34 is public.
        with patch(
            "modules.extractor.socket.getaddrinfo",
            return_value=[(2, 1, 6, "", ("93.184.216.34", 443))],
        ):
            _assert_fetchable_url("https://boards.greenhouse.io/acme/jobs/1")  # must not raise


# --- Fetch chain: httpx -> Firecrawl (optional) -> Playwright ---------------
# All network I/O is mocked; the real Firecrawl API is never called.

_PUBLIC_DNS = [(2, 1, 6, "", ("93.184.216.34", 443))]
_GOOD_HTML = (
    "<html><body><h1>Senior Engineer</h1><p>" + ("Real job description text. " * 30) + "</p></body></html>"
)
_GATED_HTML = "<html><body><div id='root'>Please enable JavaScript to run this app.</div></body></html>"
_JOB_URL = "https://jobs.example.com/acme/123"


def _resp(status: int, *, text: str = "", json_body: dict | None = None, url: str = _JOB_URL) -> httpx.Response:
    request = httpx.Request("GET", url)
    if json_body is not None:
        return httpx.Response(status, json=json_body, request=request)
    return httpx.Response(status, text=text, request=request)


def _firecrawl_ok(html: str = _GOOD_HTML) -> httpx.Response:
    return _resp(
        200,
        json_body={"success": True, "data": {"html": html, "metadata": {"statusCode": 200}}},
        url=extractor.FIRECRAWL_SCRAPE_URL,
    )


@contextlib.contextmanager
def _page(response: httpx.Response | None = None, *, error: Exception | None = None):
    """Serve every plain-HTTP page fetch from ``response`` (or raise ``error``).

    Replaces the guarded client with an httpx MockTransport; yields the list of
    URLs that were requested.
    """
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        if error is not None:
            raise error
        assert response is not None
        return httpx.Response(response.status_code, headers=response.headers, content=response.content)

    def make_client() -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False)

    with patch("modules.extractor._make_client", side_effect=make_client):
        yield requested


@pytest.fixture
def public_dns():
    with patch("modules.extractor.socket.getaddrinfo", return_value=_PUBLIC_DNS):
        yield


class TestFetchChain:
    def test_no_key_js_gated_uses_playwright_and_never_calls_firecrawl(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", ""), \
             _page(_resp(200, text=_GATED_HTML)), \
             patch("modules.extractor.httpx.post") as fc_post, \
             patch("modules.extractor._fetch_url_with_playwright", return_value=_GOOD_HTML) as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        fc_post.assert_not_called()
        pw.assert_called_once_with(_JOB_URL)

    def test_no_key_httpx_error_uses_playwright(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", ""), \
             _page(_resp(403, text="blocked")), \
             patch("modules.extractor.httpx.post") as fc_post, \
             patch("modules.extractor._fetch_url_with_playwright", return_value=_GOOD_HTML) as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        fc_post.assert_not_called()
        pw.assert_called_once()

    def test_no_key_both_fail_raises_runtime_error(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", ""), \
             _page(_resp(403, text="blocked")), \
             patch("modules.extractor._fetch_url_with_playwright", side_effect=RuntimeError("no chromium")), \
             pytest.raises(RuntimeError, match="Playwright also failed"):
            extractor._fetch_url(_JOB_URL)

    def test_usable_httpx_page_skips_firecrawl_even_with_key(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(_resp(200, text=_GOOD_HTML)), \
             patch("modules.extractor.httpx.post") as fc_post, \
             patch("modules.extractor._fetch_url_with_playwright") as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        fc_post.assert_not_called()
        pw.assert_not_called()

    def test_firecrawl_success_on_js_gated_page(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(_resp(200, text=_GATED_HTML)), \
             patch("modules.extractor.httpx.post", return_value=_firecrawl_ok()) as fc_post, \
             patch("modules.extractor._fetch_url_with_playwright") as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        pw.assert_not_called()
        args, kwargs = fc_post.call_args
        assert args[0] == "https://api.firecrawl.dev/v2/scrape"
        assert kwargs["headers"]["Authorization"] == "Bearer fc-test"
        assert kwargs["json"]["url"] == _JOB_URL
        assert kwargs["json"]["formats"] == ["html"]
        assert kwargs["timeout"] <= 45

    def test_firecrawl_success_after_httpx_error(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(error=httpx.ConnectError("boom")), \
             patch("modules.extractor.httpx.post", return_value=_firecrawl_ok()), \
             patch("modules.extractor._fetch_url_with_playwright") as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        pw.assert_not_called()

    @pytest.mark.parametrize("fc_response", [
        _resp(402, json_body={"success": False, "error": "Payment required"}),
        _resp(429, json_body={"success": False, "error": "Rate limited"}),
        _resp(200, json_body={"success": False, "error": "failed"}),
        _resp(200, json_body={"success": True, "data": {"html": "", "metadata": {}}}),
        _resp(200, json_body={"success": True, "data": {"html": _GOOD_HTML, "metadata": {"statusCode": 404}}}),
        _resp(200, json_body={"success": True, "data": {"html": _GATED_HTML, "metadata": {"statusCode": 200}}}),
    ])
    def test_firecrawl_failure_falls_back_to_playwright(self, public_dns, fc_response):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(_resp(200, text=_GATED_HTML)), \
             patch("modules.extractor.httpx.post", return_value=fc_response), \
             patch("modules.extractor._fetch_url_with_playwright", return_value=_GOOD_HTML) as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        pw.assert_called_once()

    def test_firecrawl_network_error_falls_back_to_playwright(self, public_dns):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(_resp(503, text="down")), \
             patch("modules.extractor.httpx.post", side_effect=httpx.ReadTimeout("slow")), \
             patch("modules.extractor._fetch_url_with_playwright", return_value=_GOOD_HTML) as pw:
            assert extractor._fetch_url(_JOB_URL) == _GOOD_HTML
        pw.assert_called_once()

    def test_key_not_logged(self, public_dns, caplog):
        caplog.set_level("DEBUG", logger="modules.extractor")
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-supersecret"), \
             _page(_resp(200, text=_GATED_HTML)), \
             patch("modules.extractor.httpx.post", return_value=_resp(401, json_body={"success": False})), \
             patch("modules.extractor._fetch_url_with_playwright", return_value=_GOOD_HTML):
            extractor._fetch_url(_JOB_URL)
        assert "fc-supersecret" not in caplog.text
        assert "Firecrawl failed" in caplog.text
        assert "Fetched with Playwright" in caplog.text

    @pytest.mark.parametrize("url", [
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1:8001/api/jobs",
        "http://10.0.0.5/internal",
        "file:///etc/passwd",
    ])
    def test_private_or_non_http_url_never_sent_to_firecrawl(self, url):
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             patch("modules.extractor._make_client") as make_client, \
             patch("modules.extractor.httpx.post") as fc_post:
            with pytest.raises(ValueError):
                extractor._fetch_url(url)
            with pytest.raises(ValueError):
                extractor._fetch_url_with_firecrawl(url)
        make_client.assert_not_called()
        fc_post.assert_not_called()

    def test_redirect_to_private_address_never_sent_to_firecrawl(self):
        def dns(host, *a, **k):
            ip = "10.0.0.9" if host == "internal.example" else "93.184.216.34"
            return [(2, 1, 6, "", (ip, 443))]

        redirect = httpx.Response(302, headers={"location": "http://internal.example/admin"})
        with patch("modules.extractor.socket.getaddrinfo", side_effect=dns), \
             patch.object(config, "FIRECRAWL_API_KEY", "fc-test"), \
             _page(redirect) as requested, \
             patch("modules.extractor.httpx.post") as fc_post, \
             pytest.raises(ValueError):
            extractor._fetch_url(_JOB_URL)
        fc_post.assert_not_called()
        assert requested == [_JOB_URL]


# --- Plain-HTTP fetch: limits, canonical host, pinned address ----------------

class TestGuardedFetch:
    def test_body_is_capped_after_decompression(self, public_dns, monkeypatch):
        monkeypatch.setattr(extractor, "MAX_PAGE_BYTES", 1000)
        body = gzip.compress(b"<p>" + b"a" * 50_000 + b"</p>")

        def handler(request):
            return httpx.Response(200, headers={"content-encoding": "gzip", "content-type": "text/html"},
                                  stream=httpx.ByteStream(body))

        with patch("modules.extractor._make_client",
                   side_effect=lambda: httpx.Client(transport=httpx.MockTransport(handler))):
            text = extractor._get_following_redirects(_JOB_URL, {})
        assert len(text) == 1000
        assert len(body) < 1000  # the small compressed body was not what the cap measured

    def test_deadline_stops_a_slow_page(self, public_dns, monkeypatch):
        monkeypatch.setattr(extractor, "FETCH_DEADLINE_SECONDS", -1)
        with _page(_resp(200, text=_GOOD_HTML)), pytest.raises(httpx.ReadTimeout):
            extractor._get_following_redirects(_JOB_URL, {})

    def test_non_ascii_host_is_checked_and_fetched_as_the_same_a_label(self):
        looked_up: list[str] = []

        def dns(host, *a, **k):
            looked_up.append(host)
            return _PUBLIC_DNS

        with patch("socket.getaddrinfo", side_effect=dns), _page(_resp(200, text=_GOOD_HTML)) as requested:
            extractor._get_following_redirects("http://faß.example/job", {})
        # IDNA 2008, as httpx encodes it; the stdlib codec would have said "fass.example".
        assert looked_up == ["xn--fa-hia.example"]
        assert requested == ["http://xn--fa-hia.example/job"]

    def test_redirect_to_non_ascii_host_is_checked_as_its_a_label(self):
        def dns(host, *a, **k):
            # One zone pointing the IDNA 2003 and IDNA 2008 forms at different places.
            return [(2, 1, 6, "", ("127.0.0.1" if host == "xn--fa-hia.evil.example" else "93.184.216.34", 80))]

        redirect = httpx.Response(302, headers=[(b"location", "http://faß.evil.example:9200/_search".encode())])
        with patch("socket.getaddrinfo", side_effect=dns), _page(redirect) as requested, \
             pytest.raises(ValueError):
            extractor._get_following_redirects(_JOB_URL, {})
        assert requested == [_JOB_URL]

    def test_extracted_fields_are_typed_and_description_capped(self):
        data = {"title": "Eng\nineer", "company": ["x"], "salary_min": "$150k", "salary_max": float("nan"),
                "remote_policy": "REMOTE", "requirements": ["a", {"b": 1}, 3], "tech_stack": "python"}
        out = extractor._normalize_extracted(data, "x" * (extractor.MAX_DESCRIPTION_CHARS + 10))
        assert out["title"] == "Eng ineer"
        assert out["company"] is None
        assert out["salary_posted_min"] is None and out["salary_posted_max"] is None
        assert out["remote_policy"] == "remote"
        assert out["requirements"] == ["a", "3"]
        assert out["tech_stack"] == []
        assert len(out["description_raw"]) == extractor.MAX_DESCRIPTION_CHARS

    @pytest.mark.parametrize(("value", "expected"), [
        (150000, 150000), (150000.4, 150000), ("150,000", 150000), ("$150k", None), (True, None),
        (float("inf"), None), (5, None), (10**9, None), (None, None), ([1], None),
    ])
    def test_normalize_salary(self, value, expected):
        assert extractor.normalize_salary(value) == expected
