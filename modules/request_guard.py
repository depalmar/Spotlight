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
import re
from urllib.parse import urlsplit

DEFAULT_ALLOWED_HOSTS: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"})

# Endpoints the Chrome extension calls (it only POSTs /ingest; /health is a
# harmless status check). Only the Spotlight extension's own origin is accepted,
# and only here, so another installed extension can neither read data nor
# queue paid ingests.
EXTENSION_PATHS: frozenset[str] = frozenset({"/ingest", "/health"})

# The ID Chrome gives the bundled extension: fixed by the public "key" in
# extension/manifest.json (the ID is derived from that key). Other IDs, such as
# a fork packed with a different key, are added with SPOTLIGHT_EXTENSION_IDS.
DEFAULT_EXTENSION_IDS: frozenset[str] = frozenset({"pkikdlcabkanbbnobifogdhongbkmggg"})
_EXTENSION_ID = re.compile(r"^[a-p]{32}$")

# Fetch metadata for a top-level navigation (a link, a typed URL, a download).
_NAVIGATION_DESTS: frozenset[str] = frozenset({"document", "empty"})

SAFE_METHODS: frozenset[str] = frozenset({"GET", "HEAD", "OPTIONS"})


def _split_csv(value: str | None) -> list[str]:
    return [part.strip() for part in (value or "").split(",") if part.strip()]


def load_extension_ids(env: str | None = None) -> frozenset[str]:
    """The bundled extension's ID plus valid IDs from SPOTLIGHT_EXTENSION_IDS (comma-separated)."""
    raw = os.getenv("SPOTLIGHT_EXTENSION_IDS", "") if env is None else env
    extra = {item.lower() for item in _split_csv(raw) if _EXTENSION_ID.match(item.lower())}
    return DEFAULT_EXTENSION_IDS | extra


def extension_origins(ids: frozenset[str]) -> frozenset[str]:
    return frozenset(f"chrome-extension://{ext_id}" for ext_id in ids)


def extension_origin_regex(ids: frozenset[str]) -> str:
    """CORS allow_origin_regex matching exactly these extension origins."""
    return r"^chrome-extension://(?:" + "|".join(sorted(re.escape(i) for i in ids)) + r")$"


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
    sec_fetch_mode: str | None = None,
    sec_fetch_dest: str | None = None,
    allowed_extension_origins: frozenset[str] | None = None,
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
      A GET without Origin is a navigation, an <img>/<script>/no-cors include,
      or a non-browser client. A cross-site page cannot read such a response,
      but it can time it or watch load/error events (an XS-search oracle over
      the job list). So when the browser says the request comes from another
      site (Sec-Fetch-Site: cross-site or same-site), only a top-level
      navigation passes (Sec-Fetch-Mode: navigate with Sec-Fetch-Dest:
      document, or empty for a download), which is what keeps the résumé
      download links working. Requests without Sec-Fetch-Site (curl, scripts,
      the Streamlit server, old browsers) still pass.

    Origin present:
      It must be one of the configured UI origins, the API's own origin when
      the Host is a built-in loopback name (Swagger UI at /docs; an extra name
      in SPOTLIGHT_ALLOWED_HOSTS does not make its origin trusted), or the
      Spotlight extension's own origin on the extension's endpoints. "null"
      and everything else is refused, including for GETs, so a foreign page
      gets neither side effects nor a response body.
    """
    method = method.upper()
    if method == "OPTIONS":
        # CORS preflight: never reaches a handler; CORSMiddleware answers it.
        return None
    if origin is None:
        site = (sec_fetch_site or "").strip().lower()
        if method not in SAFE_METHODS:
            return "cross-site request" if site == "cross-site" else None
        if site in ("cross-site", "same-site"):
            mode = (sec_fetch_mode or "").strip().lower()
            dest = (sec_fetch_dest or "").strip().lower()
            if not (mode == "navigate" and dest in _NAVIGATION_DESTS):
                return "cross-site subresource request"
        return None
    if method in ("GET", "HEAD") and path == "/health":
        return None  # no user data
    normalized = normalize_origin(origin)
    if normalized is None:
        return "origin not allowed"
    if normalized in allowed_origins:
        return None
    host = normalize_host(host_header)
    raw_host = (host_header or "").strip().lower()
    if host in DEFAULT_ALLOWED_HOSTS and normalized == f"{scheme}://{raw_host}":
        return None
    if allowed_extension_origins is None:
        allowed_extension_origins = extension_origins(DEFAULT_EXTENSION_IDS)
    if normalized in allowed_extension_origins and path in EXTENSION_PATHS:
        return None
    return "origin not allowed"
