"""Outbound-request guard (SSRF): which URLs the app may fetch for a job page.

Job URLs come from untrusted places (the ingest endpoint, search results, the
pages themselves through redirects and subresources), so every fetch is limited
to http(s) on hosts whose addresses are all globally routable, and never to the
app's own ports.
"""

import ipaddress
import logging
import select
import socket
import socketserver
import threading
from urllib.parse import urlsplit, urlunsplit

logger = logging.getLogger(__name__)

# Vite dev server ports (the API and Streamlit ports come from config).
_DEV_UI_PORTS = (5173, 5174)
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def own_ports() -> frozenset[int]:
    """Ports this app listens on. Never fetched, whatever the host resolves to."""
    import config

    return frozenset({int(config.WEBHOOK_PORT), int(config.STREAMLIT_PORT), *_DEV_UI_PORTS})


def is_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """True only for globally routable unicast addresses.

    ``is_global`` is False for loopback, RFC 1918, link-local (169.254/16, the
    cloud metadata address), CGNAT 100.64/10, unique-local, reserved and
    unspecified ranges. IPv6 forms that embed an IPv4 address are judged by
    the embedded address.
    """
    if isinstance(ip, ipaddress.IPv6Address):
        embedded = ip.ipv4_mapped or ip.sixtofour
        if embedded is None and ip in _NAT64:
            embedded = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        if embedded is not None:
            ip = embedded
    return bool(ip.is_global) and not ip.is_multicast


def public_addresses(host: str, port: int) -> list[str]:
    """Resolve ``host`` (A and AAAA) and return its addresses.

    Raises ValueError when the port is one of the app's own, the name does not
    resolve, or ANY resolved address is not public (a name with one public and
    one internal record is refused outright).
    """
    if port in own_ports():
        raise ValueError(f"Refusing to fetch the app's own port {port}")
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
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise ValueError(f"Could not resolve host {host!r}")
    return addresses


def assert_fetchable_url(url: str) -> None:
    """Reject non-HTTP(S) URLs, the app's own ports, and hosts with a non-public address."""
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError as e:
        raise ValueError(f"Malformed URL: {url!r}") from e
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError(f"Refusing to fetch non-HTTP(S) URL: {url!r}")
    host = parsed.hostname
    if not host:
        raise ValueError(f"URL has no host: {url!r}")
    public_addresses(host, port or (443 if scheme == "https" else 80))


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
            addresses = public_addresses(host, port)
        except ValueError as e:
            logger.warning("Headless browser request blocked: %s", e)
            self.wfile.write(_REFUSED)
            return

        # Connect to the address that was just validated, not to the name: a
        # second lookup could return something else (DNS rebinding).
        upstream: socket.socket | None = None
        for address in addresses:
            try:
                upstream = socket.create_connection((address, port), timeout=15)
                break
            except OSError:
                continue
        if upstream is None:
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


class EgressProxy:
    """Loopback HTTP proxy that only connects to public addresses.

    The headless browser is pointed at it for all traffic, so the rule holds
    for everything the page can cause: the navigation, every redirect hop,
    scripts, images, XHR/fetch, iframes and WebSockets. (Playwright's
    ``page.route`` alone does not see redirect hops.) Use as a context manager.
    """

    def __init__(self) -> None:
        self._server = _ProxyServer(("127.0.0.1", 0), _ProxyHandler)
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
