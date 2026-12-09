"""SSRF guard: address rules, the egress proxy, and the headless-browser wiring."""
import http.server
import ipaddress
import socket
import threading
from unittest.mock import MagicMock, patch

import httpx
import pytest

from modules import extractor, net_guard


def _dns(*addresses: str):
    return [(socket.AF_INET6 if ":" in a else socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, 443)) for a in addresses]


class TestIsPublicIp:
    @pytest.mark.parametrize("address", [
        "127.0.0.1", "10.0.0.5", "172.16.3.4", "192.168.1.1",
        "169.254.169.254",          # link-local / cloud metadata
        "100.64.0.1", "100.127.255.254",  # CGNAT
        "0.0.0.0", "224.0.0.1", "240.0.0.1", "255.255.255.255",
        "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1",
        "::ffff:127.0.0.1", "::ffff:10.0.0.1",   # IPv4-mapped
        "2002:7f00:1::",                          # 6to4 of 127.0.0.1
        "64:ff9b::a00:1",                         # NAT64 of 10.0.0.1
    ])
    def test_internal_addresses_are_not_public(self, address):
        assert net_guard.is_public_ip(ipaddress.ip_address(address)) is False

    @pytest.mark.parametrize("address", ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])
    def test_global_addresses_are_public(self, address):
        assert net_guard.is_public_ip(ipaddress.ip_address(address)) is True


class TestPublicAddresses:
    def test_returns_all_a_and_aaaa_records(self):
        with patch("socket.getaddrinfo", return_value=_dns("93.184.216.34", "2606:4700:4700::1111")):
            assert net_guard.public_addresses("example.com", 443) == ["93.184.216.34", "2606:4700:4700::1111"]

    @pytest.mark.parametrize("records", [
        ("93.184.216.34", "10.0.0.1"),            # public A + private A
        ("93.184.216.34", "::1"),                 # public A + loopback AAAA
        ("100.64.1.1",),
    ])
    def test_any_internal_record_refuses_the_host(self, records):
        with patch("socket.getaddrinfo", return_value=_dns(*records)), pytest.raises(ValueError):
            net_guard.public_addresses("mixed.example", 443)

    @pytest.mark.parametrize("port", [8001, 8501, 5173, 5174])
    def test_own_ports_are_refused_even_on_public_hosts(self, port):
        with patch("socket.getaddrinfo", return_value=_dns("93.184.216.34")) as dns, pytest.raises(ValueError):
            net_guard.public_addresses("example.com", port)
        dns.assert_not_called()

    def test_unresolvable_host(self):
        with patch("socket.getaddrinfo", side_effect=socket.gaierror("nope")), pytest.raises(ValueError):
            net_guard.public_addresses("nope.invalid", 443)


class TestAssertFetchableUrl:
    @pytest.mark.parametrize("url", [
        "file:///etc/passwd", "ftp://example.com/x", "javascript:alert(1)", "chrome://settings",
        "http://", "http://example.com:99999/",
    ])
    def test_rejects_non_http_and_malformed(self, url):
        with pytest.raises(ValueError):
            net_guard.assert_fetchable_url(url)

    def test_rejects_own_api_by_public_name(self):
        with patch("socket.getaddrinfo", return_value=_dns("93.184.216.34")), pytest.raises(ValueError):
            net_guard.assert_fetchable_url("http://my-public-name.example:8001/api/jobs")


class TestHttpxRedirects:
    def test_every_hop_is_validated(self):
        """A public URL that redirects to an internal one is refused before the second request."""
        def dns(host, *_a, **_k):
            return _dns("10.0.0.7" if host == "internal.example" else "93.184.216.34")

        first = httpx.Response(302, headers={"location": "http://internal.example/admin"},
                               request=httpx.Request("GET", "https://jobs.example/1"))
        with patch("socket.getaddrinfo", side_effect=dns), \
             patch("modules.extractor.httpx.get", return_value=first) as get, \
             pytest.raises(ValueError):
            extractor._get_following_redirects("https://jobs.example/1", {})
        assert get.call_count == 1


# --- Egress proxy -----------------------------------------------------------

class _Recorder(http.server.BaseHTTPRequestHandler):
    hits: list[str]
    routes: dict[str, tuple[int, dict[str, str], bytes]]

    def do_GET(self):  # noqa: N802 - http.server API
        type(self).hits.append(self.path)
        status, headers, body = type(self).routes.get(self.path, (404, {}, b"not found"))
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


def _serve(routes):
    handler = type("Handler", (_Recorder,), {"hits": [], "routes": routes})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, handler


@pytest.fixture
def two_servers():
    """A 'public' server and an 'internal' one; the guard is patched to tell them apart by port."""
    internal, internal_handler = _serve({"/secret": (200, {}, b"TOP SECRET")})
    internal_port = internal.server_address[1]
    text = "<p>" + ("Senior engineer role with a long description. " * 20) + "</p>"
    public_routes = {
        "/job": (200, {"Content-Type": "text/html"},
                 f"<html><body>{text}<img src='http://127.0.0.1:{internal_port}/secret'></body></html>".encode()),
        "/redirect": (302, {"Location": f"http://127.0.0.1:{internal_port}/secret"}, b""),
        "/sub": (200, {"Content-Type": "text/html"},
                 f"<html><body>{text}<img src='/hop'></body></html>".encode()),
        "/hop": (302, {"Location": f"http://127.0.0.1:{internal_port}/secret"}, b""),
    }
    public, public_handler = _serve(public_routes)
    public_port = public.server_address[1]

    def fake_public_addresses(host, port):
        if port == public_port:
            return ["127.0.0.1"]
        raise ValueError(f"Refusing to fetch internal address for host {host!r}")

    with patch.object(net_guard, "public_addresses", side_effect=fake_public_addresses):
        yield public_port, public_handler, internal_port, internal_handler
    public.shutdown()
    internal.shutdown()


def _via_proxy(proxy_url: str, request: bytes) -> bytes:
    host, port = proxy_url.removeprefix("http://").split(":")
    with socket.create_connection((host, int(port)), timeout=10) as sock:
        sock.sendall(request)
        sock.settimeout(10)
        chunks = []
        while True:
            data = sock.recv(65536)
            if not data:
                break
            chunks.append(data)
    return b"".join(chunks)


class TestEgressProxy:
    def test_relays_plain_http_to_an_allowed_host(self, two_servers):
        public_port, public_handler, _, _ = two_servers
        with net_guard.EgressProxy() as proxy:
            reply = _via_proxy(proxy.url, (
                f"GET http://127.0.0.1:{public_port}/job HTTP/1.1\r\nHost: 127.0.0.1:{public_port}\r\n"
                "Proxy-Connection: keep-alive\r\n\r\n").encode())
        assert reply.startswith(b"HTTP/1.0 200") or reply.startswith(b"HTTP/1.1 200")
        assert b"Senior engineer role" in reply
        assert public_handler.hits == ["/job"]

    def test_refuses_plain_http_to_an_internal_host(self, two_servers):
        _, _, internal_port, internal_handler = two_servers
        with net_guard.EgressProxy() as proxy:
            reply = _via_proxy(proxy.url, (
                f"GET http://127.0.0.1:{internal_port}/secret HTTP/1.1\r\nHost: x\r\n\r\n").encode())
        assert reply.startswith(b"HTTP/1.1 403")
        assert internal_handler.hits == []

    def test_refuses_connect_tunnel_to_an_internal_host(self, two_servers):
        _, _, internal_port, internal_handler = two_servers
        with net_guard.EgressProxy() as proxy:
            reply = _via_proxy(proxy.url, f"CONNECT 127.0.0.1:{internal_port} HTTP/1.1\r\n\r\n".encode())
        assert reply.startswith(b"HTTP/1.1 403")
        assert internal_handler.hits == []

    def test_connect_tunnel_to_an_allowed_host(self, two_servers):
        public_port, public_handler, _, _ = two_servers
        with net_guard.EgressProxy() as proxy:
            host, port = proxy.url.removeprefix("http://").split(":")
            with socket.create_connection((host, int(port)), timeout=10) as sock:
                sock.sendall(f"CONNECT 127.0.0.1:{public_port} HTTP/1.1\r\n\r\n".encode())
                assert sock.recv(4096).startswith(b"HTTP/1.1 200")
                sock.sendall(b"GET /job HTTP/1.0\r\n\r\n")
                sock.settimeout(10)
                assert b"200" in sock.recv(4096)
        assert public_handler.hits == ["/job"]

    @pytest.mark.parametrize("request_line", [
        b"GET ftp://example.com/ HTTP/1.1\r\n\r\n",
        b"GET /relative HTTP/1.1\r\n\r\n",
        b"CONNECT nonsense HTTP/1.1\r\n\r\n",
        b"garbage\r\n\r\n",
    ])
    def test_refuses_malformed_requests(self, request_line):
        with net_guard.EgressProxy() as proxy:
            assert _via_proxy(proxy.url, request_line).startswith(b"HTTP/1.1 403")


# --- page.route guard (no browser needed) -----------------------------------

class TestRouteGuard:
    def _route(self, url):
        route = MagicMock()
        route.request.url = url
        return route

    @pytest.mark.parametrize("url", [
        "http://127.0.0.1:8001/api/jobs", "http://localhost/", "http://169.254.169.254/latest/meta-data/",
        "http://[::1]/", "http://10.0.0.1/", "file:///etc/passwd", "ftp://example.com/", "chrome://version",
    ])
    def test_aborts_internal_and_non_http(self, url):
        route = self._route(url)
        extractor._make_route_guard()(route)
        route.abort.assert_called_once()
        route.continue_.assert_not_called()

    def test_continues_public_requests_and_caches_the_lookup(self):
        guard = extractor._make_route_guard()
        with patch("socket.getaddrinfo", return_value=_dns("93.184.216.34")) as dns:
            for path in ("a.js", "b.css"):
                route = self._route(f"https://cdn.example/{path}")
                guard(route)
                route.continue_.assert_called_once()
                route.abort.assert_not_called()
        assert dns.call_count == 1

    @pytest.mark.parametrize("url", ["data:image/png;base64,AAAA", "blob:https://example.com/1234", "about:blank"])
    def test_in_process_schemes_pass(self, url):
        route = self._route(url)
        extractor._make_route_guard()(route)
        route.continue_.assert_called_once()

    def test_playwright_fetch_validates_the_url_first(self):
        with pytest.raises(ValueError):
            extractor._fetch_url_with_playwright("http://127.0.0.1:8001/health")


class TestLaunchChromium:
    def _playwright(self, *results):
        pw = MagicMock()
        pw.chromium.launch.side_effect = list(results)
        return pw

    def test_uses_proxy_for_everything_and_tries_the_sandbox(self, monkeypatch):
        monkeypatch.delenv("SPOTLIGHT_CHROMIUM_SANDBOX", raising=False)
        pw = self._playwright("browser")
        assert extractor._launch_chromium(pw, "http://127.0.0.1:9") == "browser"
        kwargs = pw.chromium.launch.call_args.kwargs
        assert kwargs["proxy"] == {"server": "http://127.0.0.1:9", "bypass": "<-loopback>"}
        assert kwargs["chromium_sandbox"] is True

    def test_falls_back_when_the_sandbox_cannot_start(self, monkeypatch):
        monkeypatch.delenv("SPOTLIGHT_CHROMIUM_SANDBOX", raising=False)
        pw = self._playwright(RuntimeError("No usable sandbox"), "browser")
        assert extractor._launch_chromium(pw, "http://127.0.0.1:9") == "browser"
        assert "chromium_sandbox" not in pw.chromium.launch.call_args.kwargs
        assert pw.chromium.launch.call_args.kwargs["proxy"]["bypass"] == "<-loopback>"

    def test_env_opt_out_skips_the_sandbox_attempt(self, monkeypatch):
        monkeypatch.setenv("SPOTLIGHT_CHROMIUM_SANDBOX", "0")
        pw = self._playwright("browser")
        extractor._launch_chromium(pw, "http://127.0.0.1:9")
        assert pw.chromium.launch.call_count == 1
        assert "chromium_sandbox" not in pw.chromium.launch.call_args.kwargs


# --- Real Chromium (skipped where the browser is not installed, e.g. CI) -----

def _chromium_installed() -> bool:
    try:
        import os

        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            return os.path.exists(p.chromium.executable_path)
    except Exception:
        return False


@pytest.mark.skipif(not _chromium_installed(), reason="Playwright Chromium is not installed")
class TestRealBrowser:
    def test_page_renders_and_internal_subresource_is_never_requested(self, two_servers):
        public_port, public_handler, _, internal_handler = two_servers
        html = extractor._fetch_url_with_playwright(f"http://127.0.0.1:{public_port}/job")
        assert "Senior engineer role" in html
        assert "/job" in public_handler.hits
        assert internal_handler.hits == []

    def test_navigation_redirect_to_internal_host_is_blocked(self, two_servers):
        public_port, public_handler, _, internal_handler = two_servers
        # The proxy answers the redirected hop with an empty 403, so the page is blank.
        html = extractor._fetch_url_with_playwright(f"http://127.0.0.1:{public_port}/redirect")
        assert "TOP SECRET" not in html
        assert public_handler.hits == ["/redirect"]
        assert internal_handler.hits == []

    def test_subresource_redirect_to_internal_host_is_blocked(self, two_servers):
        public_port, public_handler, _, internal_handler = two_servers
        html = extractor._fetch_url_with_playwright(f"http://127.0.0.1:{public_port}/sub")
        assert "Senior engineer role" in html
        assert "/hop" in public_handler.hits
        assert internal_handler.hits == []
