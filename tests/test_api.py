"""Tests for api.py — FastAPI webhook endpoints."""
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client():
    """Create a test client for the FastAPI app."""
    with patch("api.API_SECRET", ""):
        from api import app
        return TestClient(app)


SAMPLE_JOB = {
    "id": 1,
    "title": "Security Engineer",
    "company": "TestCorp",
    "url": "https://example.com/job/1",
    "status": "saved",
    "description_raw": "We need a security engineer with 5+ years experience.",
    "remote_policy": "remote",
    "score_total": 85.0,
    "interview_notes": "",
    "tailoring_notes": "",
    "salary_posted_min": None,
    "salary_posted_max": None,
}


class TestHealthEndpoint:
    def test_health_returns_ok(self, client):
        response = client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"


class TestIngestEndpoint:
    def test_ingest_requires_url(self, client):
        response = client.post("/ingest", json={"title": "Engineer"})
        assert response.status_code == 422

    def test_ingest_valid_job(self, client):
        with patch("api.db") as mock_db, \
             patch("api.threading"):
            mock_db.job_exists_by_url.return_value = False
            response = client.post("/ingest", json={
                "url": "https://example.com/job/1",
                "title": "Engineer",
            })
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "queued"

    def test_ingest_duplicate_url(self, client):
        with patch("api.db") as mock_db:
            mock_db.job_exists_by_url.return_value = True
            response = client.post("/ingest", json={
                "url": "https://example.com/job/1",
            })
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "duplicate"


class TestListEndpoint:
    def test_list_returns_array(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_all_jobs.return_value = []
            response = client.get("/jobs")
            assert response.status_code == 200
            assert isinstance(response.json(), list)


class TestRateLimiting:
    def test_rate_limit_enforced(self):
        """Rate limiting rejects requests exceeding the threshold."""
        from fastapi import HTTPException

        from api import _check_rate_limit, _rate_store

        _rate_store.clear()
        with patch("api._RATE_LIMIT", 2):
            _check_rate_limit("test-ip")
            _check_rate_limit("test-ip")
            with pytest.raises(HTTPException) as exc_info:
                _check_rate_limit("test-ip")
            assert exc_info.value.status_code == 429
        _rate_store.clear()


class TestJobsAPI:
    def test_list_jobs(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_all_jobs.return_value = [SAMPLE_JOB]
            mock_db.get_status_changed_map.return_value = {}
            response = client.get("/api/jobs")
            assert response.status_code == 200
            assert len(response.json()) == 1

    def test_get_job(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            mock_db.get_status_changed_map.return_value = {}
            response = client.get("/api/jobs/1")
            assert response.status_code == 200
            assert response.json()["title"] == "Security Engineer"

    def test_get_job_not_found(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = None
            response = client.get("/api/jobs/999")
            assert response.status_code == 404

    def test_update_job(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            mock_db.get_status_changed_map.return_value = {}
            response = client.patch("/api/jobs/1", json={"status": "applied"})
            assert response.status_code == 200
            mock_db.update_job.assert_called_once_with(1, status="applied")
            assert response.json()["title"] == "Security Engineer"

    def test_delete_job(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            response = client.delete("/api/jobs/1")
            assert response.status_code == 200
            mock_db.delete_job.assert_called_once_with(1)


class TestBulkDelete:
    def test_bulk_delete_empty(self, client):
        response = client.post("/api/jobs/bulk-delete", json={"job_ids": []})
        assert response.status_code == 200
        assert response.json()["deleted"] == 0

    def test_bulk_delete_multiple(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            response = client.post("/api/jobs/bulk-delete", json={"job_ids": [1, 2, 3]})
            assert response.status_code == 200
            assert response.json()["deleted"] == 3


class TestTailorResume:
    def test_tailor_success(self, client):
        with patch("api.db") as mock_db, \
             patch("api.call_ai_json") as mock_ai:
            mock_db.get_job.return_value = SAMPLE_JOB
            mock_ai.return_value = {
                "tailored_summary": "A strong security candidate.",
                "priority_skills": ["Python", "Threat Hunting"],
                "talking_points": ["Point 1", "Point 2"],
                "bullets_to_emphasize": ["Bullet 1"],
                "gaps_to_address": ["Gap 1"],
                "application_strategy": "Apply directly.",
            }
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={"contact": {"name": "Test"}, "summary": "Test"}):
                response = client.post("/api/jobs/1/tailor")
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "success"
            assert "notes" in data

    def test_tailor_writes_readable_notes_beside_the_json(self, client, tmp_path):
        import json as _json
        import zipfile

        import config

        resume_file = tmp_path / "master_resume.json"
        resume_file.write_text(_json.dumps({"contact": {"name": "Test"}, "summary": "Test", "experience": []}), encoding="utf-8")
        out = Path(config.OUTPUT_DIR)
        with patch("api.db") as mock_db, patch("api.call_ai_json") as mock_ai, \
             patch("api.MASTER_RESUME_PATH", resume_file):
            mock_db.get_job.return_value = SAMPLE_JOB
            mock_ai.return_value = {
                "tailored_summary": "A strong security candidate.",
                "priority_skills": ["Python"],
                "talking_points": ["Point 1"],
                "bullets_to_emphasize": [],
                "gaps_to_address": ["Gap 1"],
                "application_strategy": "Apply directly.",
            }
            assert client.post("/api/jobs/1/tailor").status_code == 200
        notes = out / "tailoring_1.docx"
        assert notes.is_file() and (out / "tailoring_1.json").is_file()
        with zipfile.ZipFile(notes) as z:
            body = z.read("word/document.xml").decode("utf-8")
        assert "Tailoring notes" in body and "Talking points" in body and "Point 1" in body

    def test_tailor_provider_failure_is_a_502_with_the_reason(self, client, tmp_path):
        import json as _json

        import config
        from modules.ai_client import AIProviderError

        resume_file = tmp_path / "master_resume.json"
        resume_file.write_text(_json.dumps({"contact": {"name": "Test"}, "summary": "Test", "experience": []}), encoding="utf-8")
        reason = "Ollama did not answer within 600 seconds. Try a smaller model."
        boom = AIProviderError("All AI providers failed. Errors: ollama failed: timed out", public=reason)
        with patch("api.db") as mock_db, patch("api.call_ai_json", side_effect=boom), \
             patch("api.MASTER_RESUME_PATH", resume_file), patch.object(config, "AI_PROVIDER", "ollama"):
            mock_db.get_job.return_value = SAMPLE_JOB
            response = client.post("/api/jobs/1/tailor")
        assert response.status_code == 502
        assert response.json()["detail"] == reason

    def test_tailor_other_failure_stays_generic(self, client, tmp_path):
        import json as _json

        import config

        resume_file = tmp_path / "master_resume.json"
        resume_file.write_text(_json.dumps({"contact": {"name": "Test"}, "summary": "Test", "experience": []}), encoding="utf-8")
        with patch("api.db") as mock_db, patch("api.call_ai_json", side_effect=RuntimeError("secret-detail")), \
             patch("api.MASTER_RESUME_PATH", resume_file), patch.object(config, "AI_PROVIDER", "ollama"):
            mock_db.get_job.return_value = SAMPLE_JOB
            response = client.post("/api/jobs/1/tailor")
        assert response.status_code == 500
        assert "secret-detail" not in response.text

    def test_tailor_job_not_found(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = None
            response = client.post("/api/jobs/999/tailor")
            assert response.status_code == 404


class TestCoverLetter:
    def test_cover_letter_success(self, client):
        with patch("api.db") as mock_db, \
             patch("api.call_ai") as mock_ai:
            mock_db.get_job.return_value = SAMPLE_JOB
            mock_ai.return_value = "Dear Hiring Manager, I am excited..."
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={"contact": {"name": "Test"}, "summary": "Test", "skills": {}, "experience": []}):
                response = client.post("/api/jobs/1/cover-letter")
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "success"
            assert "letter" in data

    def test_cover_letter_not_found(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = None
            response = client.post("/api/jobs/999/cover-letter")
            assert response.status_code == 404


class TestInterviewPrep:
    def test_interview_prep_success(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            with patch("modules.interview_prep.generate_interview_questions") as mock_gen:
                mock_gen.return_value = {
                    "behavioral": ["Tell me about a time..."],
                    "technical": ["How would you design..."],
                    "company_fit": ["Why this company?"],
                    "questions_to_ask": ["What does success look like?"],
                }
                response = client.post("/api/jobs/1/interview-prep")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "success"
        assert "new_notes" in data

    def test_interview_prep_failure_returns_error_and_persists_nothing(self, client):
        """Bug B: an AI failure must surface as an error — not a fake 'success'
        with the failure text saved into the job's interview notes."""
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = SAMPLE_JOB
            with patch(
                "modules.interview_prep.generate_interview_questions",
                side_effect=RuntimeError("No AI provider is configured"),
            ):
                response = client.post("/api/jobs/1/interview-prep")
        assert response.status_code == 500
        mock_db.update_job.assert_not_called()


class TestPoll:
    def test_poll_starts(self, client):
        with patch("api.threading"), patch("config.BRAVE_API_KEY", "test-key"):
            response = client.post("/api/poll")
            assert response.status_code == 200
            assert response.json()["status"] == "started"

    def test_poll_no_source_configured(self, client):
        """No search provider key AND no direct ATS feeds -> graceful error."""
        with patch("config.BRAVE_API_KEY", ""), \
             patch("config.SEARCH_PROVIDER", "brave"), \
             patch("api.SEARCH_CONFIG_PATH", "/nonexistent/search_config.json"):
            response = client.post("/api/poll")
        assert response.status_code == 200
        assert response.json()["status"] == "error"

    def test_poll_ats_feeds_only_starts(self, client):
        """No search key but direct ATS feeds present -> poll starts (Brave optional)."""
        feeds = {"direct_career_apis": [{"company": "Acme", "url": "https://x", "type": "greenhouse"}]}
        with patch("api.threading"), \
             patch("config.BRAVE_API_KEY", ""), \
             patch("config.SEARCH_PROVIDER", "brave"), \
             patch("builtins.open", MagicMock()), \
             patch("json.load", return_value=feeds):
            response = client.post("/api/poll")
        assert response.status_code == 200
        assert response.json()["status"] == "started"

    def test_poll_status(self, client):
        response = client.get("/api/poll/status")
        assert response.status_code == 200


class TestEnvSettings:
    def test_get_env_masks_keys(self, client):
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {
                "AI_PROVIDER": "gemini",
                "CHAT_AI_PROVIDER": "gemini",
                "ANTHROPIC_API_KEY": "sk-ant-api03-realkey12345",
                "GOOGLE_API_KEY": "AIzaSyRealKey67890",
                "OPENAI_API_KEY": "sk-proj-realkey",
                "BRAVE_API_KEY": "BSArealkey123",
                "GEMINI_MODEL": "gemini-4-hydrogen",
                "CLAUDE_MODEL": "claude-sonnet-5-5",
                "GPT_MODEL": "gpt-6-luna",
                "TARGET_COMP_FLOOR": "300000",
                "TARGET_COMP_CEILING": "450000",
                "SCORING_WEIGHTS": "40,30,20,10",
                "POLLING_ENABLED": "false",
                "POLLING_INTERVAL_HOURS": "6",
            }.get(key, default)
            response = client.get("/api/settings/env")
            assert response.status_code == 200
            data = response.json()
            assert "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022" in data["ANTHROPIC_API_KEY"]
            assert data["AI_PROVIDER"] == "gemini"

    def test_get_env_unset_chat_provider_follows_ai_provider(self, client):
        """An Ollama user who never set CHAT_AI_PROVIDER must not see (and then save) gemini."""
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {"AI_PROVIDER": "ollama"}.get(key, default)
            data = client.get("/api/settings/env").json()
        assert data["AI_PROVIDER"] == "ollama"
        assert data["CHAT_AI_PROVIDER"] == "ollama"

    def test_put_env_skips_masked(self, client):
        import config
        from api import _MASK
        # Patch api.set_key (the name the handler actually calls) so nothing
        # writes a real .env, and protect mutated config attrs from leaking.
        with patch("api.set_key") as mock_set, \
             patch("importlib.reload"), \
             patch("dotenv.load_dotenv"), \
             patch.object(config, "AI_PROVIDER", config.AI_PROVIDER), \
             patch.object(config, "CHAT_AI_PROVIDER", config.CHAT_AI_PROVIDER), \
             patch.object(config, "SEARCH_PROVIDER", config.SEARCH_PROVIDER), \
             patch.object(config, "GOOGLE_API_KEY", config.GOOGLE_API_KEY):
            response = client.put("/api/settings/env", json={
                "AI_PROVIDER": "gemini",
                "CHAT_AI_PROVIDER": "gemini",
                "ANTHROPIC_API_KEY": f"sk-a{_MASK}ey12",
                "GOOGLE_API_KEY": "AIzaNewRealKey",
                "OPENAI_API_KEY": "",
                "BRAVE_API_KEY": "",
                "GEMINI_MODEL": "gemini-4-hydrogen",
                "CLAUDE_MODEL": "claude-sonnet-5-5",
                "GPT_MODEL": "gpt-6-luna",
                "TARGET_COMP_FLOOR": "100000",
                "TARGET_COMP_CEILING": "200000",
                "SCORING_WEIGHTS": "40,30,20,10",
                "POLLING_ENABLED": "false",
                "POLLING_INTERVAL_HOURS": "6",
            })
        assert response.status_code == 200
        calls = [str(c) for c in mock_set.call_args_list]
        # The masked Anthropic key is NOT persisted; the real Google key IS.
        assert not any("ANTHROPIC_API_KEY" in c for c in calls), "Masked key should not be saved"
        assert any("GOOGLE_API_KEY" in c for c in calls), "Real key should be saved"

    def test_get_env_retired_model_and_placeholder_key_fall_back(self, client):
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {
                "ANTHROPIC_API_KEY": "sk-ant-...",
                "GOOGLE_API_KEY": "your-google-key",
                "GEMINI_MODEL": "gemini-1.5-pro",
                "CLAUDE_MODEL": "claude-3-opus-20240229",
                "GPT_MODEL": "gpt-4o-mini",
            }.get(key, default)
            data = client.get("/api/settings/env").json()
        # Template placeholders and retired model ids read as "not set" (Settings then
        # preselects the recommended model once the provider has a key).
        assert data["ANTHROPIC_API_KEY"] == ""
        assert data["GOOGLE_API_KEY"] == ""
        assert data["GEMINI_MODEL"] == ""
        assert data["CLAUDE_MODEL"] == ""
        assert data["GPT_MODEL"] == ""

    def test_get_models_lists_options_and_defaults(self, client):
        data = client.get("/api/settings/models").json()
        for key, default in data["defaults"].items():
            assert default in data["options"][key]

    def test_get_env_includes_masked_search_keys(self, client):
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {
                "SEARCH_PROVIDER": "serper",
                "TAVILY_API_KEY": "tvly-secretkey-7777",
                "SERPER_API_KEY": "serper-secretkey-8888",
            }.get(key, default)
            data = client.get("/api/settings/env").json()
        assert data["SEARCH_PROVIDER"] == "serper"
        assert "••••••••" in data["TAVILY_API_KEY"]
        assert "secretkey" not in data["TAVILY_API_KEY"]
        assert "••••••••" in data["SERPER_API_KEY"]

    def test_put_env_persists_search_settings(self, client):
        import config
        with patch("api.set_key") as mock_set, \
             patch("importlib.reload"), \
             patch("dotenv.load_dotenv"), \
             patch.object(config, "SEARCH_PROVIDER", "brave"), \
             patch.object(config, "TAVILY_API_KEY", ""), \
             patch.object(config, "SERPER_API_KEY", ""):
            resp = client.put("/api/settings/env", json={
                "AI_PROVIDER": "gemini", "CHAT_AI_PROVIDER": "gemini",
                "ANTHROPIC_API_KEY": "", "GOOGLE_API_KEY": "", "OPENAI_API_KEY": "",
                "SEARCH_PROVIDER": "tavily", "TAVILY_API_KEY": "tvly-realkey", "SERPER_API_KEY": "",
            })
        assert resp.status_code == 200
        calls = [str(c) for c in mock_set.call_args_list]
        assert any("SEARCH_PROVIDER" in c and "tavily" in c for c in calls)
        assert any("TAVILY_API_KEY" in c for c in calls)
        assert not any("SERPER_API_KEY" in c for c in calls)  # empty key not saved

    def test_get_env_masks_firecrawl_key(self, client):
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {
                "FIRECRAWL_API_KEY": "fc-secretvalue-1234",
            }.get(key, default)
            data = client.get("/api/settings/env").json()
        assert "••••••••" in data["FIRECRAWL_API_KEY"]
        assert "secretvalue" not in data["FIRECRAWL_API_KEY"]

    def test_get_env_firecrawl_placeholder_is_unset(self, client):
        with patch("os.getenv") as mock_env:
            mock_env.side_effect = lambda key, default="": {
                "FIRECRAWL_API_KEY": "your-firecrawl-key",
            }.get(key, default)
            data = client.get("/api/settings/env").json()
        assert data["FIRECRAWL_API_KEY"] == ""

    def test_put_env_persists_firecrawl_key_but_not_mask(self, client):
        import config
        base = {
            "AI_PROVIDER": "gemini", "CHAT_AI_PROVIDER": "gemini",
            "ANTHROPIC_API_KEY": "", "GOOGLE_API_KEY": "", "OPENAI_API_KEY": "",
        }
        with patch("api.set_key") as mock_set, \
             patch("importlib.reload"), \
             patch("dotenv.load_dotenv"), \
             patch.object(config, "FIRECRAWL_API_KEY", ""):
            assert client.put("/api/settings/env", json={**base, "FIRECRAWL_API_KEY": "fc-realkey"}).status_code == 200
            saved = [c for c in mock_set.call_args_list if c.args[1] == "FIRECRAWL_API_KEY"]
            assert len(saved) == 1 and saved[0].args[2] == "fc-realkey"
            assert config.FIRECRAWL_API_KEY == "fc-realkey"
            mock_set.reset_mock()
            client.put("/api/settings/env", json={**base, "FIRECRAWL_API_KEY": "fc-r••••••••key1"})
            assert not any(c.args[1] == "FIRECRAWL_API_KEY" for c in mock_set.call_args_list)


class TestSuggestEndpoints:
    def test_suggest_companies(self, client):
        with patch("api.db") as mock_db, \
             patch("api.call_ai_json") as mock_ai:
            mock_db.get_all_jobs.return_value = []
            mock_ai.return_value = {"companies": [{"name": "TestCo", "reason": "Good fit"}]}
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={"core_skills": [], "target_titles": []}):
                response = client.post("/api/settings/suggest-companies")
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "success"
            assert len(data["companies"]) >= 1

    def test_suggest_queries(self, client):
        with patch("api.call_ai_json") as mock_ai:
            mock_ai.return_value = {"queries": ["query1", "query2"]}
            with patch("builtins.open", MagicMock()), patch("json.load", return_value={"core_skills": [], "search_queries": []}):
                response = client.post("/api/settings/suggest-queries")
            assert response.status_code == 200
            data = response.json()
            assert data["status"] == "success"
            assert len(data["queries"]) >= 1


class TestSalaryBackfill:
    def test_backfill_stores_salary_and_rescores_pay_without_ai(self, client):
        import db

        job_id = db.create_job(
            title="Engineer", company="Acme", url="https://example.com/salary-1", source="manual",
            description_raw="&lt;p&gt;Annual Salary:&lt;/p&gt;&lt;span&gt;$300,000&lt;/span&gt;&amp;mdash;&lt;span&gt;$405,000 USD&lt;/span&gt;",
            remote_policy="remote", score_total=60.0, score_remote=100.0, score_role_fit=40.0,
            score_company=50.0, score_comp=50.0,
        )
        untouched = db.create_job(title="No pay", company="Acme", url="https://example.com/salary-2",
                                  source="manual", description_raw="Great team.")
        with patch("modules.ai_client.call_ai_json", side_effect=AssertionError("no AI call expected")):
            data = client.post("/api/jobs/backfill-salary").json()
        assert data["updated"] == 1
        job = db.get_job(job_id)
        assert (job["salary_posted_min"], job["salary_posted_max"]) == (300000, 405000)
        assert job["score_comp"] != 50.0
        assert job["score_role_fit"] == 40.0
        assert db.get_job(untouched)["salary_posted_min"] is None


class TestApiAuth:
    def test_api_requires_secret_when_configured(self):
        with patch("api.API_SECRET", "topsecret"):
            from api import app
            c = TestClient(app)
            assert c.get("/api/jobs").status_code == 401
            assert c.get("/api/jobs", headers={"X-API-Secret": "topsecret"}).status_code == 200

    def test_api_open_when_no_secret(self, client):
        # The default fixture sets API_SECRET="" \u2192 /api/* stays open for local use.
        assert client.get("/api/jobs").status_code == 200


class TestBodySizeLimit:
    def test_oversized_body_is_rejected(self, client):
        with patch("api._MAX_BODY_BYTES", 5):
            response = client.post("/ingest", json={"url": "https://example.com/x"})
        assert response.status_code == 413


class TestIngestDedupRace:
    def test_duplicate_insert_is_not_logged_as_failure(self):
        import sqlite3

        import api
        with patch("api.extract_job", return_value={"title": "T", "company": "C"}), \
             patch("api.score_job", return_value={}), \
             patch("api.db") as mock_db:
            mock_db.find_duplicate_job.return_value = None
            mock_db.create_job.side_effect = sqlite3.IntegrityError("UNIQUE constraint failed")
            api._process_job("https://example.com/dup", None, None)  # must not raise
        mock_db.create_job.assert_called_once()
        assert all(
            "ingest_failed" not in str(call)
            for call in mock_db.log_activity.call_args_list
        )


class TestAsyncOffload:
    def test_blocking_ai_handlers_are_sync(self):
        # Sync `def` path operations run in FastAPI's threadpool; if any of these
        # slips back to `async def` it would block the event loop on a slow AI call.
        import asyncio

        import api
        handlers = [
            api.api_enrich_job, api.api_generate_interview_prep, api.api_format_description,
            api.api_tailor_resume, api.api_generate_cover_letter, api.api_suggest_queries,
            api.api_suggest_companies, api.api_chat, api.api_analytics_insights, api.api_upload_docx,
            api.api_interview_practice,
        ]
        for fn in handlers:
            assert not asyncio.iscoroutinefunction(fn), (
                f"{fn.__name__} must be a sync def so FastAPI offloads it to a threadpool"
            )


class TestRateLimiterEviction:
    def test_stale_buckets_are_evicted(self):
        import time as _t

        import api
        api._rate_store.clear()
        stale = _t.time() - api._RATE_WINDOW - 10
        for i in range(1100):  # exceed the 1024 eviction threshold
            api._rate_store[f"10.{i // 65536}.{(i // 256) % 256}.{i % 256}"] = [stale]
        try:
            api._check_rate_limit("1.2.3.4")  # triggers a sweep of stale buckets
            assert len(api._rate_store) < 1100  # the 1100 stale buckets were purged
        finally:
            api._rate_store.clear()


class TestRescoreAndProfile:
    def test_rescore_all_runs_in_background(self, client):
        import time as _t
        with patch("api.db") as mock_db, \
             patch("api.score_job", return_value={"score_total": 77.0}) as mock_score:
            mock_db.get_all_jobs.return_value = [{"id": 1}, {"id": 2}]
            resp = client.post("/api/rescore-all")
            assert resp.status_code == 200
            assert resp.json()["total"] == 2
            st = {}
            for _ in range(100):
                st = client.get("/api/rescore-all/status").json()
                if st.get("status") == "complete":
                    break
                _t.sleep(0.02)
        assert st.get("status") == "complete"
        assert st.get("rescored") == 2
        assert mock_score.call_count == 2
        assert mock_db.update_job.call_count == 2

    def test_put_profile_clears_scorer_cache(self, client, tmp_path):
        import modules.scorer as scorer
        with patch("api.CANDIDATE_PROFILE_PATH", tmp_path / "p.json"), \
             patch.object(scorer._load_candidate_profile, "cache_clear") as mock_clear:
            resp = client.put("/api/settings/profile", json={"core_skills": ["Python"]})
        assert resp.status_code == 200
        mock_clear.assert_called_once()


class TestKeyTesting:
    def test_unknown_provider_is_400(self, client):
        assert client.post("/api/settings/test-key", json={"provider": "nope"}).status_code == 400

    def test_ai_provider_without_key_reports_error(self, client):
        import config
        with patch.object(config, "ANTHROPIC_API_KEY", ""):
            data = client.post("/api/settings/test-key", json={"provider": "anthropic"}).json()
        assert data["status"] == "error"
        assert "No key to test" in data["message"]

    def test_ai_provider_success_round_trip(self, client):
        fake = MagicMock()
        fake.is_available.return_value = True
        fake.call.return_value = "OK"
        with patch("modules.ai_client.get_provider", return_value=fake):
            data = client.post("/api/settings/test-key", json={"provider": "anthropic"}).json()
        assert data["status"] == "ok"
        assert "OK" in data["message"]
        fake.call.assert_called_once()

    def test_ai_provider_failure_surfaces_provider_error(self, client):
        fake = MagicMock()
        fake.is_available.return_value = True
        fake.call.side_effect = RuntimeError("401 invalid x-api-key")
        with patch("modules.ai_client.get_provider", return_value=fake):
            data = client.post("/api/settings/test-key", json={"provider": "gemini"}).json()
        assert data["status"] == "error"
        assert "invalid x-api-key" in data["message"]

    def test_search_provider_rejected_key(self, client):
        import config
        resp = MagicMock(status_code=401, text="unauthorized")
        with patch.object(config, "BRAVE_API_KEY", "bad-key"), \
             patch("httpx.get", return_value=resp):
            data = client.post("/api/settings/test-key", json={"provider": "brave"}).json()
        assert data["status"] == "error"
        assert "HTTP 401" in data["message"]

    def test_firecrawl_without_key_reports_error(self, client):
        import config
        with patch.object(config, "FIRECRAWL_API_KEY", ""), patch("httpx.get") as get:
            data = client.post("/api/settings/test-key", json={"provider": "firecrawl"}).json()
        assert data["status"] == "error"
        assert "No key to test" in data["message"]
        get.assert_not_called()

    def test_firecrawl_key_uses_free_credit_check(self, client):
        import config
        resp = MagicMock(status_code=200, text="{}")
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-good"), \
             patch("httpx.get", return_value=resp) as get:
            data = client.post("/api/settings/test-key", json={"provider": "firecrawl"}).json()
        assert data["status"] == "ok"
        assert get.call_args.args[0] == "https://api.firecrawl.dev/v2/team/credit-usage"
        assert get.call_args.kwargs["headers"]["Authorization"] == "Bearer fc-good"

    def test_firecrawl_rejected_key(self, client):
        import config
        resp = MagicMock(status_code=401, text="Unauthorized")
        with patch.object(config, "FIRECRAWL_API_KEY", "fc-bad"), patch("httpx.get", return_value=resp):
            data = client.post("/api/settings/test-key", json={"provider": "firecrawl"}).json()
        assert data["status"] == "error"
        assert "HTTP 401" in data["message"]

    def test_search_provider_accepted_key(self, client):
        import config
        resp = MagicMock(status_code=200, text="{}")
        with patch.object(config, "TAVILY_API_KEY", "tvly-good"), \
             patch("httpx.post", return_value=resp):
            data = client.post("/api/settings/test-key", json={"provider": "tavily"}).json()
        assert data["status"] == "ok"


class TestDocDownloads:
    def test_resume_download_404_when_not_generated(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = {"id": 1, "tailored_resume_path": None}
            assert client.get("/api/jobs/1/resume.docx").status_code == 404

    def test_resume_download_serves_file(self, client, tmp_path):
        f = tmp_path / "r.docx"
        f.write_bytes(b"PK\x03\x04 fake docx")
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = {"id": 1, "tailored_resume_path": str(f)}
            resp = client.get("/api/jobs/1/resume.docx")
        assert resp.status_code == 200
        assert resp.content == b"PK\x03\x04 fake docx"
        assert "attachment" in resp.headers.get("content-disposition", "")

    def test_cover_letter_download_serves_file(self, client, tmp_path):
        f = tmp_path / "c.docx"
        f.write_bytes(b"PK cover")
        with patch("api.db") as mock_db:
            mock_db.get_job.return_value = {"id": 2, "cover_letter_path": str(f)}
            resp = client.get("/api/jobs/2/cover-letter.docx")
        assert resp.status_code == 200
        assert resp.content == b"PK cover"


class TestProfileRoleFitCriteria:
    def test_round_trip_and_preserves_other_fields(self, client, tmp_path):
        import json
        path = tmp_path / "p.json"
        path.write_text(json.dumps({"core_skills": ["Old"], "ai_ml_skills": ["LLM"], "leadership": ["Lead"]}))
        body = {
            "core_skills": ["Python"],
            "target_titles": ["Staff Engineer"],
            "role_fit_criteria": [
                {"criterion": "  Core skills match ", "weight": 60},
                {"criterion": "Domain focus: fintech", "weight": 25.5},
                {"criterion": "", "weight": 10},
            ],
        }
        with patch("api.CANDIDATE_PROFILE_PATH", path):
            assert client.put("/api/settings/profile", json=body).status_code == 200
            got = client.get("/api/settings/profile").json()
        assert got["core_skills"] == ["Python"]
        assert got["ai_ml_skills"] == ["LLM"]
        assert got["leadership"] == ["Lead"]
        assert got["role_fit_criteria"] == [
            {"criterion": "Core skills match", "weight": 60},
            {"criterion": "Domain focus: fintech", "weight": 25.5},
        ]

    def test_omitted_keeps_saved_criteria_and_empty_clears(self, client, tmp_path):
        import json
        path = tmp_path / "p.json"
        saved = [{"criterion": "Core skills match", "weight": 100}]
        path.write_text(json.dumps({"role_fit_criteria": saved}))
        with patch("api.CANDIDATE_PROFILE_PATH", path):
            client.put("/api/settings/profile", json={"core_skills": ["Go"]})
            assert client.get("/api/settings/profile").json()["role_fit_criteria"] == saved
            client.put("/api/settings/profile", json={"role_fit_criteria": []})
            assert "role_fit_criteria" not in client.get("/api/settings/profile").json()

    def test_negative_weight_rejected(self, client, tmp_path):
        with patch("api.CANDIDATE_PROFILE_PATH", tmp_path / "p.json"):
            resp = client.put("/api/settings/profile",
                              json={"role_fit_criteria": [{"criterion": "X", "weight": -1}]})
        assert resp.status_code == 422


class TestProfileWorkArrangement:
    """``work_arrangement`` in the profile, and the no-AI re-score when it changes."""

    @pytest.fixture
    def profile_path(self, tmp_path):
        import json

        import modules.scorer as scorer

        path = tmp_path / "p.json"
        path.write_text(json.dumps({"core_skills": ["Python"], "preferred_regions": ["boston"]}))
        # The scorer reads the same file in production; point both at the temp copy.
        with patch("api.CANDIDATE_PROFILE_PATH", path), patch("modules.scorer.CANDIDATE_PROFILE_PATH", path):
            scorer._load_candidate_profile.cache_clear()
            yield path
        scorer._load_candidate_profile.cache_clear()

    @staticmethod
    def _job(policy, location="Boston, MA"):
        import db
        breakdown = {"role_fit": {"score": 80.0, "ai_scored": True, "rationale": "Good."}}
        return db.create_job(title=f"{policy} job", company="Acme", url=f"https://example.com/{policy}",
                             remote_policy=policy, location=location, score_role_fit=80.0,
                             score_breakdown=breakdown)

    def test_round_trip_and_omitted_keeps_saved(self, client, profile_path):
        body = {"core_skills": ["Python"], "preferred_regions": ["boston"], "work_arrangement": "remote_only"}
        assert client.put("/api/settings/profile", json=body).status_code == 200
        assert client.get("/api/settings/profile").json()["work_arrangement"] == "remote_only"
        client.put("/api/settings/profile", json={"core_skills": ["Go"], "preferred_regions": ["boston"]})
        got = client.get("/api/settings/profile").json()
        assert got["work_arrangement"] == "remote_only"
        assert got["core_skills"] == ["Go"]

    @pytest.mark.parametrize("value", ["onsite_only", "", "REMOTE_ONLY", 1])
    def test_invalid_value_is_422_and_nothing_is_written(self, client, profile_path, value):
        before = profile_path.read_text()
        resp = client.put("/api/settings/profile", json={"work_arrangement": value})
        assert resp.status_code == 422
        assert profile_path.read_text() == before

    def test_change_rescores_every_job_without_ai(self, client, profile_path):
        import db
        hybrid, onsite, remote = self._job("hybrid"), self._job("onsite"), self._job("remote")
        with patch("modules.ai_client.call_ai", side_effect=AssertionError("no AI")), \
             patch("modules.ai_client.call_ai_json", side_effect=AssertionError("no AI")):
            resp = client.put("/api/settings/profile", json={
                "core_skills": ["Python"], "preferred_regions": ["boston"], "work_arrangement": "remote_only"})
            assert resp.status_code == 200
            assert resp.json()["rescored"] >= 2
            assert db.get_job(hybrid)["score_remote"] == 15.0
            assert db.get_job(onsite)["score_remote"] == 0.0
            assert db.get_job(remote)["score_remote"] == 100.0
            # the stored role fit is reused, never recomputed
            assert db.get_job(hybrid)["score_role_fit"] == 80.0

            client.put("/api/settings/profile", json={
                "core_skills": ["Python"], "preferred_regions": ["boston"], "work_arrangement": "any"})
            assert db.get_job(hybrid)["score_remote"] == 85.0
            assert db.get_job(onsite)["score_remote"] == 80.0

    def test_region_change_rescores_too(self, client, profile_path):
        import db
        onsite = self._job("onsite", "Austin, TX")
        resp = client.put("/api/settings/profile", json={"preferred_regions": ["boston", "Austin"]})
        assert resp.json()["rescored"] >= 1
        assert db.get_job(onsite)["score_remote"] == 40.0

    def test_no_rescore_when_remote_inputs_are_unchanged(self, client, profile_path):
        self._job("hybrid")
        with patch("api_ranking.rescore_all_without_ai") as rescore:
            resp = client.put("/api/settings/profile", json={"core_skills": ["Go"], "preferred_regions": ["Boston "]})
        assert resp.json() == {"status": "ok", "rescored": 0}
        rescore.assert_not_called()


class TestUnscoredJobsExcludedFromAnalytics:
    """Fallback totals (AI scoring failed) must not count as real match scores."""

    SCORED = {**SAMPLE_JOB, "id": 10, "score_total": 90.0,
              "score_breakdown": {"role_fit": {"score": 90, "ai_scored": True}}}
    FAILED = {**SAMPLE_JOB, "id": 11, "score_total": 50.0,
              "score_breakdown": {"role_fit": {"score": 50, "ai_scored": False}}}
    LEGACY_FAILED = {**SAMPLE_JOB, "id": 12, "score_total": 50.0,
                     "score_breakdown": {"role_fit": {"rationale": "Scoring failed: All AI providers failed"}}}

    def _jobs(self):
        return [self.SCORED, self.FAILED, self.LEGACY_FAILED]

    def test_stats_average_ignores_unscored(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job_stats.return_value = {"total": 3, "active": 0, "follow_ups": 0}
            mock_db.today_iso.return_value = "2026-01-01"
            mock_db.get_all_jobs.return_value = self._jobs()
            data = client.get("/api/stats").json()
        assert data["avg_score"] == 90.0
        assert data["scored"] == 1
        assert data["unscored"] == 2

    def test_analytics_buckets_skip_unscored(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_all_jobs.return_value = self._jobs()
            mock_db.get_status_history.return_value = []
            mock_db.today_iso.return_value = "2026-01-01"
            data = client.get("/api/analytics").json()
        assert data["score_buckets"] == {"0-39": 0, "40-59": 0, "60-79": 0, "80-100": 1}
        assert data["unscored"] == 2
        assert data["total"] == 3

    def test_stats_with_no_scored_jobs(self, client):
        with patch("api.db") as mock_db:
            mock_db.get_job_stats.return_value = {"total": 1, "active": 0, "follow_ups": 0}
            mock_db.today_iso.return_value = "2026-01-01"
            mock_db.get_all_jobs.return_value = [self.FAILED]
            data = client.get("/api/stats").json()
        assert data["avg_score"] == 0.0
        assert data["scored"] == 0


class TestConsoleSignInSettings:
    BASE = {
        "AI_PROVIDER": "anthropic", "CHAT_AI_PROVIDER": "anthropic",
        "ANTHROPIC_API_KEY": "", "GOOGLE_API_KEY": "", "OPENAI_API_KEY": "",
    }

    def test_get_env_reports_console_status(self, client):
        import config
        with patch.object(config, "console_signed_in", return_value=True), \
             patch.object(config, "console_profile_name", return_value="work"):
            data = client.get("/api/settings/env").json()
        assert data["ANTHROPIC_CONSOLE_SIGNED_IN"] == "true"
        assert data["ANTHROPIC_CONSOLE_ACTIVE_PROFILE"] == "work"
        assert data["ANTHROPIC_AUTH"] in {"api_key", "console"}

    def test_put_env_saves_console_mode(self, client):
        import config
        with patch("api.set_key") as mock_set, patch("importlib.reload"), patch("dotenv.load_dotenv"), \
             patch.object(config, "ANTHROPIC_AUTH", "api_key"), \
             patch.object(config, "ANTHROPIC_CONSOLE_PROFILE", ""):
            resp = client.put("/api/settings/env", json={
                **self.BASE, "ANTHROPIC_AUTH": "console", "ANTHROPIC_CONSOLE_PROFILE": "work",
            })
            assert resp.status_code == 200
            saved = {c.args[1]: c.args[2] for c in mock_set.call_args_list}
            assert saved["ANTHROPIC_AUTH"] == "console"
            assert saved["ANTHROPIC_CONSOLE_PROFILE"] == "work"
            assert config.ANTHROPIC_AUTH == "console"

    def test_put_env_rejects_bad_auth_mode_and_profile(self, client):
        with patch("api.set_key") as mock_set, patch("importlib.reload"), patch("dotenv.load_dotenv"):
            assert client.put("/api/settings/env", json={**self.BASE, "ANTHROPIC_AUTH": "subscription"}).status_code == 422
            assert client.put("/api/settings/env", json={
                **self.BASE, "ANTHROPIC_AUTH": "console", "ANTHROPIC_CONSOLE_PROFILE": "../evil",
            }).status_code == 422
            mock_set.assert_not_called()

    def test_test_key_explains_missing_sign_in(self, client):
        import config
        with patch.object(config, "ANTHROPIC_AUTH", "console"), \
             patch.object(config, "console_signed_in", return_value=False), \
             patch.object(config, "console_profile_name", return_value="default"):
            data = client.post("/api/settings/test-key", json={"provider": "anthropic"}).json()
        assert data["status"] == "error"
        assert "ant auth login" in data["message"]
