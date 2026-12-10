"""Outbound-request guard (SSRF): which URLs the app may fetch for a job page.

Job URLs come from untrusted places (the ingest endpoint, search results, the
pages themselves through redirects and subresources), so every fetch is limited
to http(s) on hosts whose addresses are all globally routable, never to an
address of this machine, and never to the app's own ports.

Two rules keep the check and the connection about the same thing:

* The host name is put in the exact ASCII form httpx sends (IDNA 2008
  A-labels, ``canonical_host``) before it is resolved, so the guard and the
  HTTP client can never look up two different names.
* Connections go to an address that was just validated, never to the name:
  ``guarded_client`` (httpx) and ``EgressProxy`` (headless browser) resolve
  once, check every address, and connect to one of those addresses. TLS still
  uses the real name for SNI and certificate checks, and the Host header is
  unchanged. An ``AddressPinner`` keeps the first validated answer for each
  name for the life of one fetch or one browser render, so a page cannot
  re-point its own name at another address between connections.
"""

import ipaddress
import logging
import select
import socket
import socketserver
import threading
import time
from collections.abc import Iterable
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpcore
import httpx
import idna

logger = logging.getLogger(__name__)

# Vite dev server ports (the API and Streamlit ports come from config).
_DEV_UI_PORTS = (5173, 5174)
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
# IPv4-translated addresses (::ffff:0:a.b.c.d, RFC 2765).
_IPV4_TRANSLATED = ipaddress.ip_network("::ffff:0:0:0/96")

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address


def own_ports() -> frozenset[int]:
    """Ports this app listens on. Never fetched, whatever the host resolves to."""
    import config

    return frozenset({int(config.WEBHOOK_PORT), int(config.STREAMLIT_PORT), *_DEV_UI_PORTS})


def is_public_ip(ip: IPAddress) -> bool:
    """True only for globally routable unicast addresses.

    ``is_global`` is False for loopback, RFC 1918, link-local (169.254/16, the
    cloud metadata address), CGNAT 100.64/10, unique-local and unspecified
    ranges. IPv6 forms that embed an IPv4 address (IPv4-mapped, IPv4-compatible
    ``::a.b.c.d``, IPv4-translated, 6to4 and NAT64) are judged by the embedded
    address. Deprecated site-local (fec0::/10) and reserved IPv6 ranges are
    refused, because ``is_global`` alone lets them through.
    """
    if isinstance(ip, ipaddress.IPv6Address):
        embedded = ip.ipv4_mapped or ip.sixtofour
        if embedded is None and (ip in _NAT64 or ip in _IPV4_TRANSLATED or int(ip) >> 32 == 0):
            embedded = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if embedded is not None:
            ip = embedded
        elif ip.is_site_local or ip.is_reserved:
            return False
    return bool(ip.is_global) and not ip.is_multicast


def canonical_host(host: str) -> str:
    """The host name exactly as httpx puts it on the wire (lower-case ASCII).

    IP literals come back in their compressed form. Other names are lower-cased
    and, when not ASCII, converted with ``idna.encode`` (IDNA 2008, the codec
    httpx uses). ``socket.getaddrinfo`` would otherwise encode a Unicode name
    with IDNA 2003 ("faß" -> "fass"), which is a different name from the one
    httpx connects to ("xn--fa-hia").
    """
    name = (host or "").strip().strip("[]")
    if not name:
        raise ValueError("Empty host name")
    try:
        return ipaddress.ip_address(name).compressed
    except ValueError:
        pass
    if name.isascii():
        return name.lower()
    try:
        return idna.encode(name.lower()).decode("ascii")
    except idna.IDNAError as e:
        raise ValueError(f"Invalid international host name {host!r}: {e}") from e


# --- Addresses of this machine ----------------------------------------------

_LOCAL_TTL = 60.0
_local_cache: tuple[float, frozenset[IPAddress]] = (0.0, frozenset())
_local_lock = threading.Lock()
# Probe targets for "which source address would this machine use". connect()
# on a UDP socket only picks a route and sends nothing. Documentation ranges.
_ROUTE_PROBES = ((socket.AF_INET, "192.0.2.1"), (socket.AF_INET6, "2001:db8::1"))


def _discover_local_addresses() -> frozenset[IPAddress]:
    """Addresses assigned to this machine, as far as the standard library can list them.

    Uses the addresses the host name resolves to (on most systems every
    interface address) and the source address the OS would pick for an
    outbound IPv4 and IPv6 route. Prefix lengths are not available, so another
    LAN host is only caught when it shares this machine's IPv6 /64 (see
    ``is_own_address``); the router's public WAN address cannot be known.
    """
    found: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None):
            found.add(str(info[4][0]))
    except (OSError, UnicodeError):
        pass
    for family, target in _ROUTE_PROBES:
        try:
            with socket.socket(family, socket.SOCK_DGRAM) as probe:
                probe.connect((target, 53))
                found.add(str(probe.getsockname()[0]))
        except OSError:
            continue
    addresses: set[IPAddress] = set()
    for address in found:
        try:
            addresses.add(ipaddress.ip_address(address.split("%", 1)[0]))
        except ValueError:
            continue
    return frozenset(addresses)


def local_addresses() -> frozenset[IPAddress]:
    """``_discover_local_addresses``, cached for a minute."""
    global _local_cache
    with _local_lock:
        stamp, cached = _local_cache
        if stamp and time.monotonic() - stamp < _LOCAL_TTL:
            return cached
    fresh = _discover_local_addresses()
    with _local_lock:
        _local_cache = (time.monotonic(), fresh)
    return fresh


def is_own_address(ip: IPAddress, local: Iterable[IPAddress] | None = None) -> bool:
    """True when ``ip`` is an address of this machine, or in the /64 of one of its global IPv6 addresses."""
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    for own in local_addresses() if local is None else local:
        if ip == own:
            return True
        if (
            isinstance(ip, ipaddress.IPv6Address)
            and isinstance(own, ipaddress.IPv6Address)
            and own.is_global
            and ip in ipaddress.ip_network(f"{own}/64", strict=False)
        ):
            return True
    return False


def public_addresses(host: str, port: int) -> list[str]:
    """Resolve ``host`` (A and AAAA) and return its addresses.

    Raises ValueError when the port is one of the app's own, the name does not
    resolve, or ANY resolved address is not public or belongs to this machine
    (a name with one public and one internal record is refused outright). The
    name is looked up in its canonical ASCII form (``canonical_host``).
    """
    if port in own_ports():
        raise ValueError(f"Refusing to fetch the app's own port {port}")
    host = canonical_host(host)
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError) as e:
        raise ValueError(f"Could not resolve host {host!r}: {e}") from e
    addresses: list[str] = []
    for info in infos:
        address = str(info[4][0])
        try:
            ip = ipaddress.ip_address(address.split("%", 1)[0])
        except ValueError as e:
            raise ValueError(f"Unusable address {address!r} for host {host!r}") from e
        if not is_public_ip(ip):
            raise ValueError(f"Refusing to fetch internal address {ip} for host {host!r}")
        if is_own_address(ip):
            raise ValueError(f"Refusing to fetch an address of this machine ({ip}) for host {host!r}")
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise ValueError(f"Could not resolve host {host!r}")
    return addresses


def canonical_url(url: str) -> tuple[str, str, int]:
    """``(url, host, port)`` with the host in canonical ASCII form.

    Raises ValueError for non-HTTP(S), host-less or malformed URLs.
    """
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError as e:
        raise ValueError(f"Malformed URL: {url!r}") from e
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError(f"Refusing to fetch non-HTTP(S) URL: {url!r}")
    if not parsed.hostname:
        raise ValueError(f"URL has no host: {url!r}")
    host = canonical_host(parsed.hostname)
    netloc = f"[{host}]" if ":" in host else host
    if port is not None:
        netloc += f":{port}"
    userinfo = parsed.netloc.rpartition("@")[0]
    if userinfo:
        netloc = f"{userinfo}@{netloc}"
    rebuilt = urlunsplit((scheme, netloc, parsed.path, parsed.query, parsed.fragment))
    return rebuilt, host, port or (443 if scheme == "https" else 80)


def assert_fetchable_url(url: str) -> str:
    """Reject non-HTTP(S) URLs, the app's own ports, and hosts with a non-public address.

    Returns the URL with its host in canonical ASCII form. Fetch that string,
    so the name that was checked is the name that is requested.
    """
    rebuilt, host, port = canonical_url(url)
    public_addresses(host, port)
    return rebuilt


class AddressPinner:
    """Validated addresses per host name, kept for the life of one fetch or render.

    The first lookup of a name is validated with ``public_addresses`` and the
    answer is reused for every later connection to that name, so DNS
    rebinding between connections has no effect. The own-port rule is checked
    on every call, because the port can differ per connection.
    """

    def __init__(self) -> None:
        self._pins: dict[str, list[str]] = {}
        self._lock = threading.Lock()

    def addresses_for(self, host: str, port: int) -> list[str]:
        if port in own_ports():
            raise ValueError(f"Refusing to fetch the app's own port {port}")
        name = canonical_host(host)
        with self._lock:
            pinned = self._pins.get(name)
        if pinned is not None:
            return list(pinned)
        addresses = public_addresses(name, port)
        with self._lock:
            return list(self._pins.setdefault(name, addresses))


def connect_pinned(pinner: AddressPinner, host: str, port: int, timeout: float | None = 15) -> socket.socket:
    """Open a TCP connection to one of the validated addresses of ``host``."""
    last_error: OSError | None = None
    for address in pinner.addresses_for(host, port):
        try:
            return socket.create_connection((address, port), timeout=timeout)
        except OSError as e:
            last_error = e
    raise last_error or OSError(f"Could not connect to {host!r}")


# ---------------------------------------------------------------------------
# httpx client that connects only to validated addresses
# ---------------------------------------------------------------------------

class _GuardedBackend(httpcore.SyncBackend):
    """httpcore network backend: validate the host, then connect to a validated address.

    httpcore calls ``connect_tcp`` with the host exactly as httpx encoded it
    and then starts TLS with that same name as SNI, so the certificate check
    and the Host header use the real name while the socket goes to an address
    that passed the guard.
    """

    def __init__(self, pinner: AddressPinner) -> None:
        self._pinner = pinner

    def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.NetworkStream:
        last_error: Exception | None = None
        for address in self._pinner.addresses_for(host, port):
            try:
                return super().connect_tcp(
                    address, port, timeout=timeout, local_address=local_address, socket_options=socket_options
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as e:
                last_error = e
        raise last_error or httpcore.ConnectError(f"Could not connect to {host!r}")


class GuardedTransport(httpx.HTTPTransport):
    """``httpx.HTTPTransport`` whose connections go through ``_GuardedBackend``."""

    def __init__(self, pinner: AddressPinner | None = None) -> None:
        super().__init__(trust_env=False)
        self._pool = httpcore.ConnectionPool(
            ssl_context=httpx.create_ssl_context(),
            max_connections=10,
            max_keepalive_connections=5,
            keepalive_expiry=5.0,
            network_backend=_GuardedBackend(pinner or AddressPinner()),
        )


def guarded_client(timeout: httpx.Timeout | float = 15.0) -> httpx.Client:
    """An httpx client for untrusted URLs: no proxies from the environment, no
    automatic redirects, and connections only to validated, pinned addresses.

    Callers still validate each URL (and each redirect target) with
    ``assert_fetchable_url`` first, for the scheme check and a clear error; the
    transport repeats the address check when it connects.
    """
    return httpx.Client(transport=GuardedTransport(), trust_env=False, follow_redirects=False, timeout=timeout)


# ---------------------------------------------------------------------------
# Egress proxy for the headless browser
# ---------------------------------------------------------------------------

_REFUSED = b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
_BAD_GATEWAY = b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
_MAX_LINE = 16384
_MAX_HEADERS = 200
_HOP_HEADERS = (b"proxy-connection:", b"proxy-authorization:", b"connection:", b"keep-alive:")


def _relay(client: socket.socket, upstream: socket.socket, idle_timeout: float = 60.0) -> None:
    """Copy bytes both ways until either side closes or the tunnel goes idle."""
    pair = [client, upstream]
    while True:
        readable, _, _ = select.select(pair, [], [], idle_timeout)
        if not readable:
            return
        for sock in readable:
            data = sock.recv(65536)
            if not data:
                return
            (upstream if sock is client else client).sendall(data)


class _ProxyHandler(socketserver.StreamRequestHandler):
    rbufsize = 0  # unbuffered: bytes after the request head must stay on the socket for _relay
    timeout = 30

    def handle(self) -> None:
        try:
            self._serve()
        except (OSError, ValueError) as e:
            logger.debug("Egress proxy connection ended: %s", e)

    def _serve(self) -> None:
        pinner: AddressPinner = getattr(self.server, "pinner", None) or AddressPinner()
        try:
            method, target, _version = self.rfile.readline(_MAX_LINE).decode("latin-1").strip().split(" ", 2)
            headers: list[bytes] = []
            while True:
                line = self.rfile.readline(_MAX_LINE)
                if line in (b"\r\n", b"\n", b""):
                    break
                headers.append(line)
                if len(headers) > _MAX_HEADERS:
                    raise ValueError("too many headers")
            tunnel = method.upper() == "CONNECT"
            if tunnel:
                host, _, port_text = target.rpartition(":")
                host, port, path = host.strip("[]"), int(port_text), ""
            else:
                parts = urlsplit(target)
                if parts.scheme.lower() != "http" or not parts.hostname:
                    raise ValueError(f"unsupported proxy target {target!r}")
                host, port = parts.hostname, parts.port or 80
                path = urlunsplit(("", "", parts.path or "/", parts.query, ""))
            pinner.addresses_for(host, port)
        except ValueError as e:
            logger.warning("Headless browser request blocked: %s", e)
            self.wfile.write(_REFUSED)
            return

        # Connect to an address that was validated (and pinned for this render),
        # not to the name: a second lookup could return something else (DNS rebinding).
        try:
            upstream = connect_pinned(pinner, host, port)
        except (OSError, ValueError):
            self.wfile.write(_BAD_GATEWAY)
            return
        with upstream:
            upstream.settimeout(None)
            self.connection.settimeout(None)
            if tunnel:
                self.wfile.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
            else:
                # One request per connection, so a kept-alive socket can never
                # be reused for a host that was not checked.
                kept = [h for h in headers if not h.lower().startswith(_HOP_HEADERS)]
                head = f"{method} {path} HTTP/1.1\r\n".encode("latin-1") + b"".join(kept) + b"Connection: close\r\n\r\n"
                upstream.sendall(head)
            _relay(self.connection, upstream)


class _ProxyServer(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = False
    pinner: AddressPinner


class EgressProxy:
    """Loopback HTTP proxy that only connects to public addresses.

    The headless browser is pointed at it for all traffic, so the rule holds
    for everything the page can cause: the navigation, every redirect hop,
    scripts, images, XHR/fetch, iframes and WebSockets. (Playwright's
    ``page.route`` alone does not see redirect hops.) Each host name is
    resolved once per proxy, that is once per render, and pinned to the
    addresses that passed the check. Use as a context manager.
    """

    def __init__(self) -> None:
        self._server = _ProxyServer(("127.0.0.1", 0), _ProxyHandler)
        self._server.pinner = AddressPinner()
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def __enter__(self) -> "EgressProxy":
        self._thread.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._server.shutdown()
        self._server.server_close()
