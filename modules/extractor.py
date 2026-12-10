"""Job description extraction from URLs or raw HTML."""

import logging
import math
import os
import socket  # noqa: F401 - tests patch modules.extractor.socket.getaddrinfo
import time
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
from bs4 import BeautifulSoup

from modules import net_guard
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


def _assert_fetchable_url(url: str) -> str:
    """Reject non-HTTP(S) URLs, the app's own ports, and hosts with a non-public address.

    Guards the ingest path against SSRF, e.g. fetching the cloud metadata
    endpoint (169.254.169.254), the local API, or other internal services.
    The rules live in ``modules/net_guard.py``. Returns the URL with its host
    in the canonical ASCII form that was checked.
    """
    return net_guard.assert_fetchable_url(url)


# Limits for the plain-HTTP fetch of an untrusted page.
MAX_PAGE_BYTES = 5 * 1024 * 1024  # decompressed bytes read from one page
FETCH_DEADLINE_SECONDS = 45.0  # whole fetch, all redirect hops included
_FETCH_TIMEOUT = httpx.Timeout(15.0, connect=10.0)
# Longest page text kept as a job's description_raw (the model sees 8000 chars).
MAX_DESCRIPTION_CHARS = 50_000


def _make_client() -> httpx.Client:
    """httpx client that only connects to validated public addresses (``net_guard.guarded_client``)."""
    return net_guard.guarded_client(timeout=_FETCH_TIMEOUT)


def _read_capped(response: httpx.Response, deadline: float) -> str:
    """Read a streamed body up to MAX_PAGE_BYTES (after decompression) and decode it.

    A longer page is cut off at the limit (its start is what matters for a job
    posting); running past the overall deadline raises ``httpx.ReadTimeout``.
    """
    chunks: list[bytes] = []
    total = 0
    for chunk in response.iter_bytes():
        if time.monotonic() > deadline:
            raise httpx.ReadTimeout("Page fetch took too long")
        room = MAX_PAGE_BYTES - total
        if len(chunk) >= room:
            chunks.append(chunk[:room])
            logger.warning("Page larger than %d bytes, keeping the start: %s", MAX_PAGE_BYTES, response.url)
            break
        chunks.append(chunk)
        total += len(chunk)
    body = b"".join(chunks)
    try:
        return body.decode(response.encoding or "utf-8", errors="replace")
    except LookupError:
        return body.decode("utf-8", errors="replace")


def _get_following_redirects(url: str, headers: dict, max_redirects: int = 5) -> str:
    """GET a page and return its text, with every redirect hop SSRF-validated.

    The connection goes to an address that passed the guard (see
    ``net_guard.guarded_client``), the body is streamed with a byte cap, and
    the whole fetch has a deadline.
    """
    deadline = time.monotonic() + FETCH_DEADLINE_SECONDS
    current = _assert_fetchable_url(url)
    with _make_client() as client:
        for _ in range(max_redirects + 1):
            if time.monotonic() > deadline:
                raise httpx.ReadTimeout("Page fetch took too long")
            with client.stream("GET", current, headers=headers) as response:
                if response.is_redirect:
                    location = response.headers.get("location")
                    if not location:
                        break
                    current = _assert_fetchable_url(urljoin(str(response.url), location))
                    continue
                response.raise_for_status()
                return _read_capped(response, deadline)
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
        html = _get_following_redirects(url, headers)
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


_BROWSER_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
# Schemes that never leave the browser process (inline data, in-memory blobs).
_LOCAL_SCHEMES = ("data", "blob", "about")


def _make_route_guard() -> Any:
    """Handler for ``page.route("**/*")``: abort every request the SSRF guard refuses.

    Runs for the navigation and each subresource, iframe and fetch the page
    starts. Verdicts are cached per (scheme, host, port) for the life of one
    page so a page with many assets costs one DNS lookup per host. Redirect
    hops are not delivered to route handlers; the egress proxy covers those.
    """
    verdicts: dict[tuple[str, str, int | None], bool] = {}

    def guard(route: Any) -> None:
        url = route.request.url
        try:
            parts = urlsplit(url)
            key = (parts.scheme.lower(), parts.hostname or "", parts.port)
        except ValueError:
            route.abort("blockedbyclient")
            return
        if key[0] in _LOCAL_SCHEMES:
            route.continue_()
            return
        allowed = verdicts.get(key)
        if allowed is None:
            try:
                _assert_fetchable_url(url)
                allowed = True
            except ValueError as e:
                logger.warning("Headless browser request blocked: %s", e)
                allowed = False
            verdicts[key] = allowed
        if allowed:
            route.continue_()
        else:
            route.abort("blockedbyclient")

    return guard


def _launch_chromium(playwright: Any, proxy_url: str) -> Any:
    """Launch headless Chromium behind the egress proxy, sandboxed when the OS allows it.

    Playwright starts Chromium with its sandbox off by default. The page being
    rendered is untrusted, so the sandbox is tried first; where it cannot start
    (a container under Docker's default seccomp profile, some Linux hosts that
    restrict user namespaces) the launch fails immediately and is retried
    without it. SPOTLIGHT_CHROMIUM_SANDBOX=0 skips the attempt.
    """
    options: dict[str, Any] = {
        "headless": True,
        # "<-loopback>" removes Chromium's built-in "localhost bypasses the
        # proxy" rule, so loopback URLs reach the proxy and are refused there.
        "proxy": {"server": proxy_url, "bypass": "<-loopback>"},
        # WebRTC could otherwise send UDP around the proxy.
        "args": ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    }
    if os.getenv("SPOTLIGHT_CHROMIUM_SANDBOX", "1").strip().lower() not in ("0", "false", "no", "off"):
        try:
            return playwright.chromium.launch(chromium_sandbox=True, **options)
        except Exception as e:  # noqa: BLE001 - any launch failure means "no sandbox here"
            logger.warning("Chromium sandbox unavailable (%s); launching without it", type(e).__name__)
    return playwright.chromium.launch(**options)


def _fetch_url_with_playwright(url: str) -> str:
    """Render a JS-heavy page with headless Chromium and return the HTML.

    The page is untrusted, so two layers keep it away from internal addresses:
    ``page.route`` aborts refused requests before they start, and all browser
    traffic goes through ``net_guard.EgressProxy``, which re-checks every
    connection (including redirect hops and WebSockets) and connects to the
    address it validated.

    Runs in a dedicated thread to avoid event-loop conflicts with Streamlit.
    """
    import concurrent.futures

    _assert_fetchable_url(url)

    def _run() -> str:
        from playwright.sync_api import sync_playwright
        with net_guard.EgressProxy() as proxy, sync_playwright() as p:
            browser = _launch_chromium(p, proxy.url)
            try:
                # Service workers can answer requests without the route handler seeing them.
                context = browser.new_context(user_agent=_BROWSER_UA, service_workers="block")
                page = context.new_page()
                page.route("**/*", _make_route_guard())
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


# Plausible annual salary bounds (USD); anything outside is model noise.
_SALARY_MIN = 1_000
_SALARY_MAX = 10_000_000
_REMOTE_POLICIES = frozenset({"remote", "hybrid", "onsite", "unknown"})


def normalize_salary(value: Any) -> int | None:
    """A salary from model output as a whole number in a plausible range, else None.

    Accepts ints, finite floats and plain digit strings ("150000", "150,000");
    rejects booleans, NaN/infinity, text such as "$150k", and out-of-range values.
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        cleaned = value.strip().replace(",", "").replace("_", "")
        if not cleaned.isdigit():
            return None
        value = int(cleaned)
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        value = round(value)
    if not isinstance(value, int):
        return None
    return value if _SALARY_MIN <= value <= _SALARY_MAX else None


def _text_field(value: Any, default: str | None, max_len: int) -> str | None:
    """A model-returned scalar as a single-line string (capped), or the default."""
    if value is None or isinstance(value, (dict, list, bool)):
        return default
    text = " ".join(str(value).split())
    return text[:max_len] if text else default


def _str_list(value: Any, max_items: int = 50, max_len: int = 200) -> list[str]:
    if not isinstance(value, list):
        return []
    items = [" ".join(str(v).split())[:max_len] for v in value if isinstance(v, (str, int, float)) and not isinstance(v, bool)]
    return [i for i in items if i][:max_items]


def _normalize_extracted(data: dict[str, Any], raw_text: str) -> dict[str, Any]:
    """Normalize extracted data into the standard job record format.

    Model output is untrusted: fields are coerced to the expected types,
    salaries must be plausible whole numbers, and the stored page text is
    capped at MAX_DESCRIPTION_CHARS.
    """
    if not isinstance(data, dict):
        data = {}
    remote_policy = str(data.get("remote_policy") or "unknown").strip().lower()
    return {
        # A missing key gets the placeholder; an explicit null stays empty so a
        # caller-supplied title (the extension's tab title) can fill it in.
        "title": _text_field(data.get("title"), None, 300) if "title" in data else "Unknown Title",
        "company": _text_field(data.get("company"), None, 200) if "company" in data else "Unknown Company",
        "location": _text_field(data.get("location"), None, 300),
        "remote_policy": remote_policy if remote_policy in _REMOTE_POLICIES else "unknown",
        "description_raw": raw_text[:MAX_DESCRIPTION_CHARS],
        "requirements": _str_list(data.get("requirements")),
        "tech_stack": _str_list(data.get("tech_stack")),
        "salary_posted_min": normalize_salary(data.get("salary_min")),
        "salary_posted_max": normalize_salary(data.get("salary_max")),
    }
