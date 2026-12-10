"""Security hardening: Host/Origin validation, CSRF, single-flight runs, input checks."""
import base64
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import api
import db
from modules import request_guard

EVIL = "https://evil.example"
UI = "http://localhost:5173"
# Some other installed extension.
EXT_ID = "abcdefghijklmnopabcdefghijklmnop"
EXT = f"chrome-extension://{EXT_ID}"
# Spotlight's own extension (ID pinned by the key in extension/manifest.json).
SPOTLIGHT_EXT = "chrome-extension://" + next(iter(request_guard.DEFAULT_EXTENSION_IDS))

ENV_BODY = {
    "AI_PROVIDER": "gemini", "CHAT_AI_PROVIDER": "gemini",
    "ANTHROPIC_API_KEY": "", "GOOGLE_API_KEY": "", "OPENAI_API_KEY": "",
}


@pytest.fixture
def client():
    return TestClient(api.app)


@pytest.fixture
def no_threads():
    """Background runs never start, so a 'running' state stays put and nothing calls AI."""
    with patch("api.threading"):
        yield


# --- pure helpers -----------------------------------------------------------

class TestNormalizeHost:
    @pytest.mark.parametrize(("header", "expected"), [
        ("localhost", "localhost"), ("LOCALHOST:8001", "localhost"), ("127.0.0.1:8001", "127.0.0.1"),
        ("[::1]:8001", "::1"), ("[::1]", "::1"), ("::1", "::1"), ("example.com.", "example.com"),
    ])
    def test_valid(self, header, expected):
        assert request_guard.normalize_host(header) == expected

    @pytest.mark.parametrize("header", [
        None, "", " ", "localhost:abc", "localhost:", "[::1", "[::1]x", "user@localhost",
        "localhost/path", "localhost, evil.example", "evil.example localhost",
    ])
    def test_malformed(self, header):
        assert request_guard.normalize_host(header) is None


class TestAllowedHosts:
    def test_defaults_are_loopback_only(self):
        allowed = request_guard.load_allowed_hosts("")
        assert allowed == {"localhost", "127.0.0.1", "::1"}
        for header in ("localhost:8001", "127.0.0.1:8001", "[::1]:8001", "localhost"):
            assert request_guard.host_allowed(header, allowed)
        for header in ("evil.example", "localhost.evil.example", "127.0.0.1.evil.example:8001",
                       "testserver", "192.168.1.10:8001", "0.0.0.0:8001", None, ""):
            assert not request_guard.host_allowed(header, allowed)

    def test_env_adds_hosts(self):
        allowed = request_guard.load_allowed_hosts(" spotlight , 192.168.1.10:8001,,Jobs.Example.com ")
        assert request_guard.host_allowed("spotlight:8001", allowed)
        assert request_guard.host_allowed("192.168.1.10:9999", allowed)
        assert request_guard.host_allowed("jobs.example.com", allowed)
        assert not request_guard.host_allowed("evil.example", allowed)

    def test_extra_origins_from_env(self):
        origins = request_guard.load_allowed_origins(["http://localhost:5173"],
                                                     "https://jobs.example.com/, ftp://x, null, nonsense")
        assert origins == ["http://localhost:5173", "https://jobs.example.com"]


class TestSecretMatches:
    def test_compare(self):
        assert request_guard.secret_matches("s3cret", "s3cret")
        assert not request_guard.secret_matches("s3cres", "s3cret")
        assert not request_guard.secret_matches(None, "s3cret")
        assert not request_guard.secret_matches("", "")          # no secret configured: never "valid"
        assert not request_guard.secret_matches("anything", "")
        assert request_guard.secret_matches("pässword", "pässword")  # non-ASCII must not raise

    def test_uses_constant_time_compare(self):
        with patch("modules.request_guard.hmac.compare_digest", return_value=True) as cmp:
            assert request_guard.secret_matches("a", "b")
        cmp.assert_called_once()


# --- H1: Host header ---------------------------------------------------------

class TestHostValidation:
    @pytest.mark.parametrize("host", ["evil.example", "evil.example:8001", "localhost.evil.example", "169.254.169.254"])
    def test_unknown_host_is_rejected(self, client, host):
        for path in ("/health", "/api/jobs", "/docs"):
            assert client.get(path, headers={"host": host}).status_code == 400

    def test_unknown_host_is_rejected_for_writes_and_preflight(self, client, no_threads):
        assert client.post("/api/rescore-all", headers={"host": "evil.example"}).status_code == 400
        assert client.options("/api/jobs", headers={
            "host": "evil.example", "origin": UI, "access-control-request-method": "GET",
        }).status_code == 400

    @pytest.mark.parametrize("host", ["localhost:8001", "127.0.0.1:8001", "[::1]:8001", "localhost", "LOCALHOST:8001"])
    def test_loopback_hosts_are_accepted(self, client, host):
        assert client.get("/health", headers={"host": host}).status_code == 200

    def test_production_default_rejects_the_test_host(self, client):
        """`testserver` only passes because conftest sets SPOTLIGHT_ALLOWED_HOSTS."""
        with patch("api._ALLOWED_HOSTS", request_guard.load_allowed_hosts("")):
            assert client.get("/health").status_code == 400
            assert client.get("/health", headers={"host": "127.0.0.1:8001"}).status_code == 200

    def test_a_valid_secret_does_not_bypass_the_host_check(self, client):
        with patch("api.API_SECRET", "s3cret"):
            r = client.get("/api/jobs", headers={"host": "evil.example", "X-API-Secret": "s3cret"})
        assert r.status_code == 400


# --- H1/H2: Origin -----------------------------------------------------------

class TestOriginValidation:
    @pytest.mark.parametrize("path", [
        "/api/rescore-all", "/api/poll", "/api/jobs/1/tailor", "/api/jobs/enrich-all",
        "/api/analytics/insights", "/api/jobs/1/cover-letter", "/api/chat", "/ingest",
        "/api/jobs/1/interview-practice",
    ])
    def test_cross_site_post_is_rejected(self, client, path):
        """A cross-site form POST carries the attacker's Origin and no body."""
        with patch("api.threading") as threading, patch("api.call_ai") as ai, patch("api.call_ai_json") as ai_json:
            r = client.post(path, headers={"origin": EVIL})
        assert r.status_code == 403
        threading.Thread.assert_not_called()
        ai.assert_not_called()
        ai_json.assert_not_called()

    @pytest.mark.parametrize("method", ["put", "patch", "delete"])
    def test_cross_site_writes_are_rejected(self, client, sample_job, method):
        job_id = db.create_job(**sample_job)
        r = getattr(client, method)(f"/api/jobs/{job_id}", headers={"origin": EVIL})
        assert r.status_code == 403
        assert db.get_job(job_id) is not None

    @pytest.mark.parametrize("origin", ["null", "http://localhost:9999", "http://localhost.evil.example:5173",
                                        "https://localhost:5173", "file://", "garbage"])
    def test_other_untrusted_origins_are_rejected(self, client, no_threads, origin):
        assert client.post("/api/rescore-all", headers={"origin": origin}).status_code == 403

    @pytest.mark.parametrize("origin", [UI, "http://127.0.0.1:5173", "http://localhost:5174"])
    def test_ui_origins_are_accepted(self, client, no_threads, origin):
        r = client.post("/api/rescore-all", headers={"origin": origin})
        assert r.status_code == 200
        assert r.json()["status"] == "started"

    @pytest.mark.parametrize("origin", ["http://localhost:8501", "http://127.0.0.1:8501"])
    def test_streamlit_port_is_not_a_trusted_origin(self, client, no_threads, origin):
        """The Streamlit dashboard calls the API from its server (no Origin), never from the browser."""
        assert client.post("/api/rescore-all", headers={"origin": origin}).status_code == 403
        assert client.get("/api/settings/resume", headers={"origin": origin}).status_code == 403
        with patch("api._ALLOWED_ORIGINS", request_guard.load_allowed_origins(api._DEFAULT_ORIGINS, origin)):
            assert client.post("/api/rescore-all", headers={"origin": origin}).status_code == 200

    def test_no_origin_is_accepted(self, client, no_threads):
        """curl, scripts, the Streamlit server: browsers always label cross-site writes."""
        assert client.post("/api/rescore-all").status_code == 200

    def test_no_origin_but_cross_site_fetch_metadata_is_rejected(self, client, no_threads):
        r = client.post("/api/rescore-all", headers={"sec-fetch-site": "cross-site"})
        assert r.status_code == 403

    def test_same_origin_is_accepted(self, client, no_threads):
        """Swagger UI at /docs posts with the API's own origin."""
        r = client.post("/api/rescore-all", headers={"host": "127.0.0.1:8001", "origin": "http://127.0.0.1:8001"})
        assert r.status_code == 200
        r = client.post("/api/rescore-all", headers={"host": "127.0.0.1:8001", "origin": "http://localhost:8001"})
        assert r.status_code == 403

    def test_reads_with_a_foreign_origin_are_rejected(self, client):
        for path in ("/api/jobs", "/api/settings/env", "/api/settings/resume", "/api/stats", "/jobs"):
            assert client.get(path, headers={"origin": EVIL}).status_code == 403
        assert client.get("/api/jobs", headers={"origin": UI}).status_code == 200
        assert client.get("/api/jobs").status_code == 200

    def test_health_is_readable_from_anywhere(self, client):
        assert client.get("/health", headers={"origin": EVIL}).status_code == 200

    def test_extension_origin_only_on_extension_endpoints(self, client, no_threads):
        with patch("api.threading"):
            r = client.post("/ingest", json={"url": "https://example.com/job/9"}, headers={"origin": SPOTLIGHT_EXT})
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == SPOTLIGHT_EXT
        # The extension never reads the job list, so no extension may.
        assert client.get("/jobs", headers={"origin": SPOTLIGHT_EXT}).status_code == 403
        assert client.get("/api/jobs", headers={"origin": SPOTLIGHT_EXT}).status_code == 403
        assert client.post("/api/poll", headers={"origin": SPOTLIGHT_EXT}).status_code == 403
        assert client.post("/api/rescore-all", headers={"origin": SPOTLIGHT_EXT}).status_code == 403

    def test_other_extensions_are_refused(self, client, no_threads):
        with patch("api.threading") as threading:
            r = client.post("/ingest", json={"url": "https://example.com/job/9"}, headers={"origin": EXT})
        assert r.status_code == 403
        threading.Thread.assert_not_called()
        assert client.get("/jobs", headers={"origin": EXT}).status_code == 403
        preflight = client.options("/ingest", headers={"origin": EXT, "access-control-request-method": "POST"})
        assert "access-control-allow-origin" not in preflight.headers

    def test_configured_extension_ids(self):
        ids = request_guard.load_extension_ids(f" {EXT_ID.upper()} , not-an-id, abc ")
        assert ids == request_guard.DEFAULT_EXTENSION_IDS | {EXT_ID}
        regex = request_guard.extension_origin_regex(ids)
        assert re.match(regex, EXT) and re.match(regex, SPOTLIGHT_EXT)
        assert not re.match(regex, EXT + "x") and not re.match(regex, "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb")
        verdict = request_guard.origin_verdict(
            method="POST", path="/ingest", origin=EXT, host_header="localhost:8001", scheme="http",
            allowed_origins=frozenset(), allowed_extension_origins=request_guard.extension_origins(ids))
        assert verdict is None

    def test_manifest_key_gives_the_pinned_id(self):
        manifest = json.loads((Path(__file__).parent.parent / "extension" / "manifest.json").read_text(encoding="utf-8"))
        digest = hashlib.sha256(base64.b64decode(manifest["key"])).hexdigest()[:32]
        ext_id = "".join(chr(ord("a") + int(c, 16)) for c in digest)
        assert ext_id in request_guard.DEFAULT_EXTENSION_IDS

    def test_own_origin_only_for_loopback_hosts(self):
        """An extra allowed Host (e.g. a service name) does not make its origin trusted."""
        common = {"method": "POST", "path": "/api/poll", "scheme": "http", "allowed_origins": frozenset()}
        assert request_guard.origin_verdict(origin="http://localhost:8001", host_header="localhost:8001", **common) is None
        assert request_guard.origin_verdict(origin="http://[::1]:8001", host_header="[::1]:8001", **common) is None
        assert request_guard.origin_verdict(origin="http://spotlight:8001", host_header="spotlight:8001", **common)

    def test_secret_still_trusts_any_extension(self, client, no_threads):
        with patch("api.API_SECRET", "s3cret"), patch("api.threading"):
            r = client.post("/ingest", json={"url": "https://example.com/job/9"},
                            headers={"origin": EXT, "X-API-Secret": "s3cret"})
        assert r.status_code == 200


class TestFetchMetadataOnReads:
    @pytest.mark.parametrize("site", ["cross-site", "same-site"])
    @pytest.mark.parametrize("dest", ["image", "script", "object", "iframe", "empty"])
    def test_cross_site_subresource_reads_are_refused(self, client, site, dest):
        mode = "no-cors" if dest != "iframe" else "navigate"
        r = client.get("/api/jobs?search=acme", headers={
            "sec-fetch-site": site, "sec-fetch-mode": mode, "sec-fetch-dest": dest})
        assert r.status_code == 403

    @pytest.mark.parametrize("dest", ["document", "empty"])
    def test_top_level_navigation_passes(self, client, dest):
        """Download links (résumé .docx) are navigations."""
        r = client.get("/health", headers={"sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate",
                                           "sec-fetch-dest": dest})
        assert r.status_code == 200

    def test_same_origin_and_unlabelled_reads_pass(self, client):
        assert client.get("/api/jobs", headers={"sec-fetch-site": "same-origin", "sec-fetch-mode": "no-cors",
                                                "sec-fetch-dest": "image"}).status_code == 200
        assert client.get("/api/jobs").status_code == 200  # curl, scripts, the Streamlit server

    def test_search_wildcards_are_literal(self, sample_job):
        db.create_job(**{**sample_job, "title": "Staff Engineer"})
        assert db.get_all_jobs(search="%") == []
        assert db.get_all_jobs(search="S_aff") == []
        assert len(db.get_all_jobs(search="Staff")) == 1
        db.create_job(**{**sample_job, "url": sample_job["url"] + "/2", "title": "100% Remote_Lead"})
        assert [j["title"] for j in db.get_all_jobs(search="100% Remote_")] == ["100% Remote_Lead"]


class TestSecurityHeaders:
    @pytest.mark.parametrize("path", ["/health", "/api/jobs", "/docs", "/openapi.json"])
    def test_every_response_has_the_headers(self, client, path):
        r = client.get(path)
        assert r.headers["x-frame-options"] == "DENY"
        assert r.headers["content-security-policy"] == "frame-ancestors 'none'"
        assert r.headers["cross-origin-resource-policy"] == "same-origin"
        assert r.headers["x-content-type-options"] == "nosniff"

    def test_refusals_have_the_headers_too(self, client):
        r = client.get("/api/jobs", headers={"origin": EVIL})
        assert r.status_code == 403
        assert r.headers["x-frame-options"] == "DENY"


class TestIngestCap:
    def test_pending_ingests_are_capped(self, client, no_threads):
        api._ingest_pending = api._INGEST_MAX_PENDING
        r = client.post("/ingest", json={"url": "https://example.com/job/cap"})
        assert r.status_code == 429

    def test_slot_is_released_after_processing(self):
        api._ingest_pending = 1
        with patch("api._process_job", side_effect=RuntimeError("boom")), pytest.raises(RuntimeError):
            api._run_ingest("https://example.com/x", None, None)
        assert api._ingest_pending == 0
        assert api._ingest_slots.acquire(blocking=False)
        api._ingest_slots.release()

    def test_launchers_ignore_proxy_headers(self):
        root = Path(__file__).parent.parent
        for name in ("run.py", "scripts/start.sh", "scripts/start.ps1"):
            assert "no-proxy-headers" in (root / name).read_text(encoding="utf-8"), name

    def test_compose_does_not_allow_the_service_name_by_default(self):
        compose = (Path(__file__).parent.parent / "docker-compose.yml").read_text(encoding="utf-8")
        line = next(ln for ln in compose.splitlines() if "SPOTLIGHT_ALLOWED_HOSTS:" in ln and not ln.strip().startswith("#"))
        assert "spotlight" not in line.split(":-", 1)[1]

    def test_valid_secret_allows_any_origin(self, client, no_threads):
        with patch("api.API_SECRET", "s3cret"):
            ok = client.post("/api/rescore-all", headers={"origin": EVIL, "X-API-Secret": "s3cret"})
            wrong = client.post("/api/rescore-all", headers={"origin": EVIL, "X-API-Secret": "nope"})
            missing_but_trusted_origin = client.post("/api/rescore-all", headers={"origin": UI})
        assert ok.status_code == 200
        assert wrong.status_code == 403
        assert missing_but_trusted_origin.status_code == 401

    def test_preflight_still_works_for_the_ui(self, client):
        r = client.options("/api/rescore-all", headers={
            "origin": UI, "access-control-request-method": "POST",
            "access-control-request-headers": "content-type",
        })
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == UI

    def test_configured_extra_origin(self, client, no_threads):
        with patch("api._ALLOWED_ORIGINS", [*api._ALLOWED_ORIGINS, "https://jobs.example.com"]):
            r = client.post("/api/rescore-all", headers={"origin": "https://jobs.example.com"})
        assert r.status_code == 200


# --- H2: single flight, insights, content type --------------------------------

class TestSingleFlight:
    def test_rescore_all_does_not_start_twice(self, client, sample_job):
        db.create_job(**sample_job)
        with patch("api.threading") as threading:
            first = client.post("/api/rescore-all").json()
            api._rescore_state = {"status": "running", "rescored": 0, "total": 1}
            second = client.post("/api/rescore-all").json()
        assert first == {"status": "started", "total": 1}
        assert second == {"status": "running", "rescored": 0, "total": 1}
        assert threading.Thread.call_count == 1

    def test_rescore_all_can_run_again_after_completion(self, client, sample_job):
        db.create_job(**sample_job)
        api._rescore_state = {"status": "complete", "rescored": 1, "total": 1}
        with patch("api.threading") as threading:
            assert client.post("/api/rescore-all").json()["status"] == "started"
        assert threading.Thread.call_count == 1

    def test_rescore_run_always_leaves_running_state(self, client, sample_job):
        """A crash in the worker must not leave 'running' behind and block later runs."""
        db.create_job(**sample_job)
        with patch("api.score_job", return_value={"score_total": 61.0}), patch("api.threading") as threading:
            client.post("/api/rescore-all")
            worker = threading.Thread.call_args.kwargs["target"]
        with patch("api.db.update_job", side_effect=KeyboardInterrupt), pytest.raises(KeyboardInterrupt):
            worker()
        assert api._rescore_state["status"] == "complete"

    def test_poll_does_not_start_twice(self, client):
        with patch("api.threading") as threading, patch("modules.search.search_is_configured", return_value=True):
            first = client.post("/api/poll").json()
            second = client.post("/api/poll").json()
        assert first == {"status": "started"}
        assert second == {"status": "running"}
        assert threading.Thread.call_count == 1

    def test_poll_failure_message_is_generic(self, client):
        # The handler imports poll_now when the request arrives, so patch it for the request too.
        with patch("api.threading") as threading, patch("modules.search.search_is_configured", return_value=True), \
             patch("modules.poller.poll_now", side_effect=RuntimeError("secret path C:/Users/me/.env")):
            client.post("/api/poll")
            threading.Thread.call_args.kwargs["target"]()
        status = client.get("/api/poll/status").json()
        assert status["status"] == "error"
        assert "secret path" not in status["message"]


class TestInsights:
    def test_get_is_not_allowed(self, client):
        with patch("api.call_ai") as ai:
            assert client.get("/api/analytics/insights").status_code == 405
        ai.assert_not_called()

    def test_post_returns_insights(self, client):
        with patch("modules.ai_client.call_ai", return_value="• one"):
            r = client.post("/api/analytics/insights")
        assert r.status_code == 200
        assert r.json() == {"insights": "• one"}

    def test_failure_does_not_leak_exception_text(self, client):
        with patch("modules.ai_client.call_ai", side_effect=RuntimeError("key sk-live-123 rejected at /srv/app")):
            r = client.post("/api/analytics/insights")
        assert r.status_code == 200
        assert "sk-live-123" not in r.text
        assert "/srv/app" not in r.text
        assert "failed" in r.json()["insights"].lower()


class TestJsonContentType:
    def test_json_sent_as_text_plain_is_not_parsed(self, client, sample_job):
        """A cross-site form can send text/plain without a preflight; it must not count as JSON."""
        job_id = db.create_job(**sample_job)
        r = client.post("/api/jobs/bulk-delete", content=json.dumps({"job_ids": [job_id]}),
                        headers={"content-type": "text/plain"})
        assert r.status_code == 422
        assert db.get_job(job_id) is not None

    def test_requirements_floor_enforces_strict_content_type(self):
        from pathlib import Path

        line = next(ln for ln in Path(api.BASE_DIR, "requirements.txt").read_text(encoding="utf-8").splitlines()
                    if ln.startswith("fastapi"))
        floor = tuple(int(n) for n in line.split(">=")[1].split()[0].split("."))
        assert floor >= (0, 132, 0)  # strict_content_type arrived in FastAPI 0.132.0


# --- LOW: input validation ------------------------------------------------------

class TestIngestUrl:
    @pytest.mark.parametrize("url", ["file:///etc/passwd", "javascript:alert(1)", "ftp://example.com/x",
                                     "chrome-extension://abc/page.html", "not a url", "//example.com/x", "http://"])
    def test_non_http_urls_are_rejected(self, client, url):
        with patch("api.threading") as threading:
            r = client.post("/ingest", json={"url": url, "html": "<p>x</p>"})
        assert r.status_code == 422
        threading.Thread.assert_not_called()

    def test_http_urls_are_accepted(self, client):
        with patch("api.threading"):
            assert client.post("/ingest", json={"url": "https://example.com/job/1"}).status_code == 200


class TestEnvValidation:
    @pytest.mark.parametrize(("field", "value"), [
        ("GOOGLE_API_KEY", "AIzaKey\nSPOTLIGHT_API_SECRET=owned"),
        ("TARGET_COMP_FLOOR", "100000\r\nAI_PROVIDER=evil"),
        ("ANTHROPIC_CONSOLE_PROFILE", "work\n"),
        ("SCORING_WEIGHTS", "40,30,20,10\r"),
    ])
    def test_line_breaks_are_rejected(self, client, field, value):
        with patch("api.set_key") as set_key:
            r = client.put("/api/settings/env", json={**ENV_BODY, field: value})
        assert r.status_code == 422
        set_key.assert_not_called()

    @pytest.mark.parametrize(("field", "value"), [
        ("AI_PROVIDER", "evil"), ("CHAT_AI_PROVIDER", "gpt"), ("SEARCH_PROVIDER", "google"), ("AI_PROVIDER", ""),
    ])
    def test_unknown_providers_are_rejected(self, client, field, value):
        with patch("api.set_key") as set_key:
            r = client.put("/api/settings/env", json={**ENV_BODY, field: value})
        assert r.status_code == 422
        set_key.assert_not_called()

    def test_known_providers_are_saved(self, client):
        import config

        with patch("api.set_key") as set_key, patch("importlib.reload"), patch("dotenv.load_dotenv"), \
             patch.object(config, "AI_PROVIDER", config.AI_PROVIDER), \
             patch.object(config, "CHAT_AI_PROVIDER", config.CHAT_AI_PROVIDER), \
             patch.object(config, "SEARCH_PROVIDER", config.SEARCH_PROVIDER), \
             patch.object(config, "ANTHROPIC_AUTH", config.ANTHROPIC_AUTH), \
             patch.object(config, "ANTHROPIC_CONSOLE_PROFILE", config.ANTHROPIC_CONSOLE_PROFILE), \
             patch.object(config, "GEMINI_MODEL", config.GEMINI_MODEL), \
             patch.object(config, "CLAUDE_MODEL", config.CLAUDE_MODEL), \
             patch.object(config, "GPT_MODEL", config.GPT_MODEL):
            r = client.put("/api/settings/env", json={
                **ENV_BODY, "AI_PROVIDER": "Anthropic", "CHAT_AI_PROVIDER": "", "SEARCH_PROVIDER": "tavily",
            })
        assert r.status_code == 200
        saved = {c.args[1]: c.args[2] for c in set_key.call_args_list}
        assert saved["AI_PROVIDER"] == "anthropic"
        assert saved["CHAT_AI_PROVIDER"] == "anthropic"   # blank follows the main provider
        assert saved["SEARCH_PROVIDER"] == "tavily"


def _zip_b64(entries: dict[str, bytes], compression: int = zipfile.ZIP_DEFLATED) -> str:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return base64.b64encode(buf.getvalue()).decode()


class TestDocxUpload:
    def _post(self, client, b64):
        with patch("api.docx.Document") as document, patch("api.call_ai_json") as ai:
            r = client.post("/api/settings/resume/docx", json={"base64_data": b64})
        return r, document, ai

    def test_zip_bomb_is_rejected_before_parsing(self, client):
        bomb = _zip_b64({"word/document.xml": b"\0" * (21 * 1024 * 1024)})
        assert len(bomb) < 100_000  # tiny upload, huge once inflated
        r, document, ai = self._post(client, bomb)
        assert r.status_code == 413
        document.assert_not_called()
        ai.assert_not_called()

    def test_too_many_entries_is_rejected(self, client):
        many = _zip_b64({f"part{i}.xml": b"" for i in range(2001)}, zipfile.ZIP_STORED)
        r, document, _ = self._post(client, many)
        assert r.status_code == 413
        document.assert_not_called()

    def test_not_a_zip_is_rejected(self, client):
        r, document, _ = self._post(client, base64.b64encode(b"this is not a docx").decode())
        assert r.status_code == 422
        document.assert_not_called()

    def test_normal_docx_is_imported(self, client, tmp_path):
        import docx as docx_lib

        buf = io.BytesIO()
        document = docx_lib.Document()
        document.add_paragraph("Jane Doe, engineer")
        document.save(buf)
        with patch("api.call_ai_json", return_value={"summary": "ok"}), \
             patch("api.MASTER_RESUME_PATH", tmp_path / "master_resume.json"):
            r = client.post("/api/settings/resume/docx",
                            json={"base64_data": base64.b64encode(buf.getvalue()).decode()})
        assert r.status_code == 200
        assert json.loads((tmp_path / "master_resume.json").read_text(encoding="utf-8")) == {"summary": "ok"}


class TestJobStatusValidation:
    @pytest.mark.parametrize("status", ["<script>alert(1)</script>", "hired", "", "APPLIED"])
    def test_unknown_status_is_rejected(self, client, sample_job, status):
        job_id = db.create_job(**sample_job)
        assert client.patch(f"/api/jobs/{job_id}", json={"status": status}).status_code == 422
        assert db.get_job(job_id)["status"] == "saved"

    @pytest.mark.parametrize("status", ["saved", "applied", "screen", "interview", "offer", "rejected", "withdrawn"])
    def test_known_statuses_are_accepted(self, client, sample_job, status):
        job_id = db.create_job(**sample_job)
        r = client.patch(f"/api/jobs/{job_id}", json={"status": status})
        assert r.status_code == 200
        assert r.json()["status"] == status

    def test_statuses_match_the_streamlit_list(self):
        import typing

        import app

        literal = typing.get_args(api.JobUpdateRequest.model_fields["status"].annotation)[0]
        assert set(typing.get_args(literal)) == set(app.ALL_STATUSES)

    def test_streamlit_status_pill_escapes_html(self):
        import app

        html = app._status_pill_html('"><img src=x onerror=alert(1)>')
        assert "<img" not in html
        assert "&lt;img" in html
        assert 'aria-label="Status: &quot;&gt;' in html


class TestLegacyTailorSummary:
    MASTER = {
        "contact": {"name": "Jane Doe"},
        "summary": "Engineer with Python experience.",
        "experience": [{"title": "Engineer", "company": "Acme", "bullets": ["Built Python services"]}],
        "skills": {"languages": ["Python"]},
    }

    def _tailor(self, client, tmp_path, sample_job, ai_summary):
        master_path = tmp_path / "master_resume.json"
        master_path.write_text(json.dumps(self.MASTER), encoding="utf-8")
        job_id = db.create_job(**sample_job)
        written = {}

        def fake_docx(resume, path):
            written.update(resume)

        with patch("api.MASTER_RESUME_PATH", master_path), \
             patch("api.call_ai_json", return_value={"tailored_summary": ai_summary}), \
             patch("modules.tailor.generate_resume_docx", side_effect=fake_docx):
            r = client.post(f"/api/jobs/{job_id}/tailor")
        assert r.status_code == 200
        return written

    def test_unsupported_summary_falls_back_to_master(self, client, tmp_path, sample_job):
        written = self._tailor(client, tmp_path, sample_job,
                               "Engineer with 12 years of Python and 40% cost savings.")
        assert written["summary"] == self.MASTER["summary"]

    def test_supported_summary_is_used(self, client, tmp_path, sample_job):
        written = self._tailor(client, tmp_path, sample_job, "Python engineer who builds services.")
        assert written["summary"] == "Python engineer who builds services."


# --- uvicorn root path (--root-path / UVICORN_ROOT_PATH) ---------------------

class TestRootPath:
    """uvicorn puts its root path in front of the request path and Starlette strips
    it again before routing, so the path-based checks must strip it too."""

    @pytest.fixture
    def mounted(self):
        # As under uvicorn: the request path already carries the root path.
        return TestClient(api.app, root_path="/spotlight")

    def test_secret_is_still_required(self, mounted):
        with patch("api.API_SECRET", "s3cret"):
            missing = mounted.get("/spotlight/api/jobs")
            wrong = mounted.get("/spotlight/api/stats", headers={"X-API-Secret": "nope"})
            ok = mounted.get("/spotlight/api/jobs", headers={"X-API-Secret": "s3cret"})
        assert missing.status_code == 401
        assert wrong.status_code == 401
        assert ok.status_code == 200

    def test_extension_and_health_rules_still_apply(self, mounted):
        with patch("api.API_SECRET", ""):
            assert mounted.get("/spotlight/health", headers={"origin": SPOTLIGHT_EXT}).status_code == 200
            assert mounted.get("/spotlight/api/jobs", headers={"origin": SPOTLIGHT_EXT}).status_code == 403
