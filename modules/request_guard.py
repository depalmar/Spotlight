"""Host and Origin validation for the local API (no framework imports; unit-testable).

Spotlight has no login: it relies on being reachable only from the user's own
machine. Two browser attacks defeat "it only listens on localhost":

* DNS rebinding: a page on ``evil.example`` re-points its own name at
  127.0.0.1 and then talks to the API same-origin. The browser still sends
  ``Host: evil.example``, so an allow-list on the Host header stops it.
* Cross-site requests (CSRF): any page can make the browser send a request to
  ``http://localhost:8001``. The browser labels those with an ``Origin`` header
  it does not let the page forge, so an allow-list on Origin stops it.
"""

import hmac
import os
from urllib.parse import urlsplit

DEFAULT_ALLOWED_HOSTS: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"})

# Endpoints the Chrome extension calls. Its origin (chrome-extension://<id>) is
# accepted here and nowhere else, so an unrelated installed extension cannot
# drive the rest of the API.
EXTENSION_PATHS: frozenset[str] = frozenset({"/ingest", "/jobs", "/health"})

SAFE_METHODS: frozenset[str] = frozenset({"GET", "HEAD", "OPTIONS"})


def _split_csv(value: str | None) -> list[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


def normalize_host(value: str | None) -> str | None:
    """Hostname from a Host header (or a config entry): lower-cased, without port.

    ``localhost:8001`` -> ``localhost``; ``[::1]:8001`` -> ``::1``. Returns None
    for anything that is not a plain ``host[:port]`` (empty, userinfo, paths,
    whitespace, a non-numeric port), so malformed headers are rejected.
    """
    host = (value or "").strip().lower()
    if not host or any(ch in host for ch in "/@\\?# \t,"):
        return None
    if host.startswith("["):
        end = host.find("]")
        if end == -1:
            return None
        name, rest = host[1:end], host[end + 1:]
    elif host.count(":") > 1:
        # A bare IPv6 literal in a config entry (a Host header always brackets it).
        name, rest = host, ""
    else:
        name, _, port = host.partition(":")
        rest = f":{port}" if port or host.endswith(":") else ""
    if rest and not (rest.startswith(":") and rest[1:].isdigit()):
        return None
    name = name.rstrip(".")
    return name or None


def load_allowed_hosts(env: str | None = None) -> frozenset[str]:
    """Loopback names plus the hosts listed in SPOTLIGHT_ALLOWED_HOSTS (comma-separated)."""
    raw = os.getenv("SPOTLIGHT_ALLOWED_HOSTS", "") if env is None else env
    extra = {h for h in (normalize_host(item) for item in _split_csv(raw)) if h}
    return DEFAULT_ALLOWED_HOSTS | extra


def host_allowed(host_header: str | None, allowed: frozenset[str]) -> bool:
    host = normalize_host(host_header)
    return host is not None and host in allowed


def normalize_origin(value: str | None) -> str | None:
    """``scheme://host[:port]`` lower-cased, or None when it is not a usable origin."""
    origin = (value or "").strip().lower().rstrip("/")
    if not origin or origin == "null":
        return None
    try:
        parts = urlsplit(origin)
    except ValueError:
        return None
    if not parts.scheme or not parts.netloc or parts.path or parts.query or parts.fragment:
        return None
    return origin


def load_allowed_origins(defaults: list[str], env: str | None = None) -> list[str]:
    """Built-in UI origins plus SPOTLIGHT_ALLOWED_ORIGINS (comma-separated, http/https only)."""
    raw = os.getenv("SPOTLIGHT_ALLOWED_ORIGINS", "") if env is None else env
    origins = list(defaults)
    for item in _split_csv(raw):
        origin = normalize_origin(item)
        if origin and origin.startswith(("http://", "https://")) and origin not in origins:
            origins.append(origin)
    return origins


def secret_matches(provided: str | None, expected: str) -> bool:
    """Constant-time comparison of the X-API-Secret header with the configured secret."""
    if not expected or provided is None:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def origin_verdict(
    *,
    method: str,
    path: str,
    origin: str | None,
    host_header: str | None,
    scheme: str,
    allowed_origins: frozenset[str],
    sec_fetch_site: str | None = None,
) -> str | None:
    """Why this request must be refused, or None when it may proceed.

    Applied to every state-changing request, and to reads when the browser
    says which site is asking (an Origin header is present).

    No Origin header:
      Browsers attach Origin to every cross-origin request made with a method
      other than GET/HEAD (form posts, fetch, XHR, sendBeacon), and send the
      literal "null" rather than nothing when the source is opaque (sandboxed
      frame, data: URL, a redirect chain). A cross-site page cannot remove the
      header. So a POST/PUT/PATCH/DELETE without Origin did not come from
      another site: it is curl, a script, the Streamlit server, or a test
      client, all of which already run as the local user. As a second signal,
      Sec-Fetch-Site (also set by the browser, also unforgeable) must not say
      "cross-site".
      A GET without Origin is a navigation, an <img>/<script> include, or a
      non-browser client. A cross-site page cannot read such a response (the
      same-origin policy, plus the Host allow-list against DNS rebinding), and
      no GET handler spends money or changes data, so these pass. This is what
      keeps download links (resume.docx) working.

    Origin present:
      It must be one of the configured UI origins, or the API's own origin
      (the request's scheme + validated Host: Swagger UI at /docs), or a
      chrome-extension:// origin on the extension's own endpoints. "null" and
      everything else is refused, including for GETs, so a foreign page gets
      neither side effects nor a response body.
    """
    method = method.upper()
    if method == "OPTIONS":
        # CORS preflight: never reaches a handler; CORSMiddleware answers it.
        return None
    if origin is None:
        if method not in SAFE_METHODS and (sec_fetch_site or "").strip().lower() == "cross-site":
            return "cross-site request"
        return None
    if method in ("GET", "HEAD") and path == "/health":
        return None  # no user data
    normalized = normalize_origin(origin)
    if normalized is None:
        return "origin not allowed"
    if normalized in allowed_origins:
        return None
    host = (host_header or "").strip().lower()
    if host and normalized == f"{scheme}://{host}":
        return None
    if normalized.startswith("chrome-extension://") and path in EXTENSION_PATHS:
        return None
    return "origin not allowed"
