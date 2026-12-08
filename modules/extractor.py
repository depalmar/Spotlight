"""Job description extraction from URLs or raw HTML."""

import ipaddress
import logging
import socket
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from modules.ai_client import call_ai_json, sanitize_prompt_input

logger = logging.getLogger(__name__)

_JS_GATE_SIGNALS = [
    "you need to enable javascript",
    "please enable javascript",
    "javascript is required",
    "enable javascript to run this app",
]


EXTRACTION_PROMPT = """You are a job description parser. Given the following job posting text, extract these fields as JSON:

{
  "title": "exact job title",
  "company": "company name",
  "location": "location(s) listed",
  "remote_policy": "remote|hybrid|onsite|unknown",
  "salary_min": null or integer (annual USD),
  "salary_max": null or integer (annual USD),
  "requirements": ["list", "of", "requirements"],
  "tech_stack": ["list", "of", "technologies", "mentioned"],
  "experience_years": null or integer,
  "description_summary": "2-3 sentence summary of the role"
}

Respond ONLY with valid JSON. No markdown, no preamble.

Job posting text:
{jd_text}"""


def extract_job(url: str) -> dict[str, Any]:
    """Extract structured job data from a URL.

    Args:
        url: The job posting URL to fetch and parse.

    Returns:
        Dict with extracted job fields.

    Raises:
        RuntimeError: If the URL cannot be fetched or text is too short.
    """
    html = _fetch_url(url)
    result = extract_job_from_html(html)
    result["url"] = url
    return result


def extract_job_from_html(html: str) -> dict[str, Any]:
    """Extract structured job data from raw HTML.

    Args:
        html: Raw HTML content of a job posting page.

    Returns:
        Dict with extracted job fields.
    """
    text = _clean_html(html)
    if len(text.strip()) < 50:
        raise RuntimeError(
            "Extracted text is too short. The page may require JavaScript rendering. "
            "Try pasting the job description text directly."
        )

    prompt = EXTRACTION_PROMPT.replace("{jd_text}", sanitize_prompt_input(text[:8000]))
    data = call_ai_json(prompt)

    return _normalize_extracted(data, text)


def extract_job_from_text(text: str) -> dict[str, Any]:
    """Extract structured job data from plain text JD.

    Args:
        text: Plain text job description content.

    Returns:
        Dict with extracted job fields.
    """
    if len(text.strip()) < 50:
        raise ValueError("Job description text is too short to extract meaningful data.")

    prompt = EXTRACTION_PROMPT.replace("{jd_text}", sanitize_prompt_input(text[:8000]))
    data = call_ai_json(prompt)

    return _normalize_extracted(data, text)


def _assert_fetchable_url(url: str) -> None:
    """Reject non-HTTP(S) URLs and hosts that resolve to private/internal IPs.

    Guards the (unauthenticated) ingest path against SSRF — e.g. fetching the
    cloud metadata endpoint (169.254.169.254) or internal services.
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Refusing to fetch non-HTTP(S) URL: {url!r}")
    host = parsed.hostname
    if not host:
        raise ValueError(f"URL has no host: {url!r}")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as e:
        raise ValueError(f"Could not resolve host {host!r}: {e}") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (
            ip.is_private or ip.is_loopback or ip.is_link_local
            or ip.is_reserved or ip.is_multicast or ip.is_unspecified
        ):
            raise ValueError(f"Refusing to fetch internal address {ip} for host {host!r}")


def _get_following_redirects(url: str, headers: dict, max_redirects: int = 5) -> httpx.Response:
    """GET with manual redirect handling so every hop is SSRF-validated."""
    current = url
    for _ in range(max_redirects + 1):
        response = httpx.get(current, headers=headers, follow_redirects=False, timeout=30.0)
        if response.is_redirect:
            location = response.headers.get("location")
            if not location:
                break
            current = urljoin(str(response.url), location)
            _assert_fetchable_url(current)
            continue
        response.raise_for_status()
        return response
    raise httpx.RequestError(f"Too many redirects for {url}")


def _fetch_url(url: str) -> str:
    """Fetch a URL and return its HTML content.

    Tries plain httpx first (fast). If that fails or the page looks JS-gated
    (SPA job boards like Ashby, Greenhouse, Lever), falls back to Firecrawl
    when FIRECRAWL_API_KEY is set, then to Playwright headless Chromium.
    """
    _assert_fetchable_url(url)
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        )
    }
    try:
        response = _get_following_redirects(url, headers)
        html = response.text
    except (httpx.HTTPStatusError, httpx.RequestError) as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        logger.warning("httpx failed (%s): %s", status or "network error", url)
        firecrawl_html = _try_firecrawl(url)
        if firecrawl_html is not None:
            return firecrawl_html
        logger.info("Trying Playwright: %s", url)
        try:
            html = _fetch_url_with_playwright(url)
        except Exception as pw_err:
            raise RuntimeError(
                f"Could not fetch URL (HTTP {status or 'error'}, Playwright also failed): {url}"
            ) from pw_err
        logger.info("Fetched with Playwright: %s", url)
        return html

    if _is_js_gated(html):
        logger.info("JS-gated page detected: %s", url)
        firecrawl_html = _try_firecrawl(url)
        if firecrawl_html is not None:
            return firecrawl_html
        logger.info("Retrying with Playwright: %s", url)
        html = _fetch_url_with_playwright(url)
        logger.info("Fetched with Playwright: %s", url)
        return html

    logger.info("Fetched with httpx: %s", url)
    return html


# Firecrawl scrape API (v2). Docs: https://docs.firecrawl.dev/api-reference/endpoint/scrape
# POST {"url", "formats": ["html"], "onlyMainContent", "timeout" (ms)} with
# "Authorization: Bearer <key>"; 200 -> {"success": true, "data": {"html": ...,
# "metadata": {"statusCode": ...}}}. Errors: 400/402/403/408/429/5xx.
FIRECRAWL_SCRAPE_URL = "https://api.firecrawl.dev/v2/scrape"
_FIRECRAWL_TIMEOUT_MS = 30000  # server-side scrape budget
_FIRECRAWL_HTTP_TIMEOUT = 45.0  # client-side ceiling, includes queueing


def _firecrawl_key() -> str:
    """Current Firecrawl key (read at call time so Settings changes apply live)."""
    import config
    return getattr(config, "FIRECRAWL_API_KEY", "") or ""


def _try_firecrawl(url: str) -> str | None:
    """Return usable HTML from Firecrawl, or None if unset/failed/unusable.

    Never raises: any Firecrawl problem falls through to Playwright.
    """
    if not _firecrawl_key():
        return None
    try:
        html = _fetch_url_with_firecrawl(url)
    except Exception as e:  # noqa: BLE001 - any failure means "fall back"
        logger.warning("Firecrawl failed (%s) — falling back to Playwright: %s", type(e).__name__, url)
        return None
    if _is_js_gated(html):
        logger.warning("Firecrawl returned an unusable page — falling back to Playwright: %s", url)
        return None
    logger.info("Fetched with Firecrawl: %s", url)
    return html


def _fetch_url_with_firecrawl(url: str) -> str:
    """Fetch rendered HTML for ``url`` via the Firecrawl scrape API.

    The URL is re-validated with the same SSRF guard as the local fetchers, so
    non-HTTP(S) or private/internal URLs are never sent to Firecrawl.
    """
    _assert_fetchable_url(url)
    key = _firecrawl_key()
    if not key:
        raise RuntimeError("FIRECRAWL_API_KEY is not set")
    response = httpx.post(
        FIRECRAWL_SCRAPE_URL,
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        json={
            "url": url,
            "formats": ["html"],
            # Keep the full page; _clean_html does its own boilerplate removal.
            "onlyMainContent": False,
            "timeout": _FIRECRAWL_TIMEOUT_MS,
        },
        timeout=_FIRECRAWL_HTTP_TIMEOUT,
    )
    if response.status_code != 200:
        raise RuntimeError(f"Firecrawl HTTP {response.status_code}")
    payload = response.json()
    if not payload.get("success"):
        raise RuntimeError("Firecrawl reported failure")
    data = payload.get("data") or {}
    target_status = (data.get("metadata") or {}).get("statusCode")
    if isinstance(target_status, int) and target_status >= 400:
        raise RuntimeError(f"Target page returned HTTP {target_status} via Firecrawl")
    html = data.get("html") or ""
    if not html.strip():
        raise RuntimeError("Firecrawl returned no HTML")
    return html


def _is_js_gated(html: str) -> bool:
    """Return True if the page content signals a JS-only render."""
    sample = html[:3000].lower()
    if any(signal in sample for signal in _JS_GATE_SIGNALS):
        return True
    # Also catch very thin responses (less than 500 chars of actual text)
    text = BeautifulSoup(html, "html.parser").get_text(strip=True)
    return len(text) < 300


def _fetch_url_with_playwright(url: str) -> str:
    """Render a JS-heavy page with headless Chromium and return the HTML.

    Runs in a dedicated thread to avoid event-loop conflicts with Streamlit.
    """
    import concurrent.futures

    def _run() -> str:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            try:
                page = browser.new_page(
                    user_agent=(
                        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
                    )
                )
                page.goto(url, wait_until="networkidle", timeout=30000)
                html = page.content()
            finally:
                browser.close()
        return html

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
        return executor.submit(_run).result(timeout=45)


def _clean_html(html: str) -> str:
    """Extract readable text from HTML, removing scripts, styles, and nav elements."""
    soup = BeautifulSoup(html, "html.parser")

    # Remove non-content elements
    for tag in soup(["script", "style", "nav", "footer", "header", "aside", "iframe"]):
        tag.decompose()

    text = soup.get_text(separator="\n", strip=True)

    # Collapse multiple newlines
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return "\n".join(lines)


def _normalize_extracted(data: dict[str, Any], raw_text: str) -> dict[str, Any]:
    """Normalize extracted data into the standard job record format."""
    return {
        "title": data.get("title", "Unknown Title"),
        "company": data.get("company", "Unknown Company"),
        "location": data.get("location"),
        "remote_policy": data.get("remote_policy", "unknown"),
        "description_raw": raw_text,
        "requirements": data.get("requirements", []),
        "tech_stack": data.get("tech_stack", []),
        "salary_posted_min": data.get("salary_min"),
        "salary_posted_max": data.get("salary_max"),
    }
