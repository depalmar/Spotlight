"""API-level tests for the insights endpoints, against a real temporary SQLite DB.

The autouse ``tmp_db`` fixture points ``db.DB_PATH`` at a temp file; AI calls
are always mocked (``modules.scorer.call_ai_json`` / ``api.call_ai``).
"""
import json
import time
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import db
from modules import scorer

LONG_JD = "We need a senior engineer with deep Python, AWS and Kubernetes experience. " * 3
AI_RESULT = {
    "score": 82,
    "matching_skills": ["Python"],
    "missing_skills": ["K8s"],
    "ai_relevance": "high",
    "title_alignment": "close",
    "rationale": "Good match.",
}


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        from api import app
        yield TestClient(app)


@pytest.fixture(autouse=True)
def _no_profile_file(tmp_path):
    """Scoring must not read a real candidate_profile.json from the checkout."""
    with patch.object(scorer, "CANDIDATE_PROFILE_PATH", tmp_path / "no_profile.json"):
        scorer._load_candidate_profile.cache_clear()
        yield
    scorer._load_candidate_profile.cache_clear()


_n = 0


def make_job(**kwargs) -> int:
    global _n
    _n += 1
    fields = {"title": f"Engineer {_n}", "company": "Acme", "url": f"https://jobs.example/{_n}"}
    fields.update(kwargs)
    return db.create_job(**fields)


def scored_fields(role_fit=80, **extra):
    return {
        "score_total": 75.0,
        "score_role_fit": role_fit,
        "score_breakdown": {"role_fit": {
            "score": role_fit, "ai_scored": True, "matching_skills": ["Python"], "missing_skills": ["Kubernetes"],
        }},
        **extra,
    }


class TestStatusHistory:
    def test_patch_status_records_history_and_applied_date(self, client):
        job_id = make_job()
        before = client.get(f"/api/jobs/{job_id}").json()
        assert before["status_changed_at"] == before["created_at"]

        assert client.patch(f"/api/jobs/{job_id}", json={"status": "applied"}).status_code == 200
        rows = db.get_status_history(job_id)
        assert [(r["from_status"], r["to_status"]) for r in rows] == [("saved", "applied")]
        assert set(rows[0]) == {"id", "job_id", "from_status", "to_status", "changed_at"}

        job = client.get(f"/api/jobs/{job_id}").json()
        assert job["applied_date"] == db.today_iso()
        assert job["status_changed_at"] == rows[0]["changed_at"]

        client.patch(f"/api/jobs/{job_id}", json={"status": "screen"})
        rows = db.get_status_history(job_id)
        assert [(r["from_status"], r["to_status"]) for r in rows] == [("saved", "applied"), ("applied", "screen")]
        listed = next(j for j in client.get("/api/jobs").json() if j["id"] == job_id)
        assert listed["status_changed_at"] == rows[-1]["changed_at"]

    def test_same_status_and_other_fields_do_not_add_history(self, client):
        job_id = make_job()
        client.patch(f"/api/jobs/{job_id}", json={"status": "saved"})
        client.patch(f"/api/jobs/{job_id}", json={"interview_notes": "hi"})
        assert db.get_status_history(job_id) == []

    def test_non_api_status_change_is_recorded(self):
        job_id = make_job()
        db.update_job(job_id, status="interview")
        assert [r["to_status"] for r in db.get_status_history(job_id)] == ["interview"]

    def test_given_or_stored_applied_date_is_kept(self, client):
        given = make_job()
        client.patch(f"/api/jobs/{given}", json={"status": "applied", "applied_date": "2026-01-15"})
        assert db.get_job(given)["applied_date"] == "2026-01-15"

        stored = make_job(applied_date="2025-12-01")
        client.patch(f"/api/jobs/{stored}", json={"status": "applied"})
        assert db.get_job(stored)["applied_date"] == "2025-12-01"

    def test_dates_set_and_cleared_with_null(self, client):
        job_id = make_job()
        resp = client.patch(f"/api/jobs/{job_id}", json={
            "applied_date": "2026-02-01", "follow_up_date": "2026-02-08T10:00:00Z", "interview_notes": "keep",
        })
        assert resp.status_code == 200
        job = db.get_job(job_id)
        assert (job["applied_date"], job["follow_up_date"]) == ("2026-02-01", "2026-02-08")

        client.patch(f"/api/jobs/{job_id}", json={"applied_date": None, "follow_up_date": None})
        job = db.get_job(job_id)
        assert job["applied_date"] is None
        assert job["follow_up_date"] is None
        assert job["interview_notes"] == "keep"

    def test_null_status_is_ignored_and_bad_date_rejected(self, client):
        job_id = make_job()
        before = db.get_job(job_id)
        for body in ({"status": None}, {}):
            resp = client.patch(f"/api/jobs/{job_id}", json=body)
            assert resp.status_code == 200
            assert resp.json()["id"] == job_id  # no-op still returns the job object
        after = db.get_job(job_id)
        assert after["status"] == "saved"
        assert after["updated_at"] == before["updated_at"]
        assert client.patch(f"/api/jobs/{job_id}", json={"follow_up_date": "next week"}).status_code == 422

    def test_patch_returns_full_job_object(self, client):
        job_id = make_job(follow_up_date="2026-02-08")
        body = client.patch(f"/api/jobs/{job_id}", json={"status": "applied", "follow_up_date": None}).json()
        assert body["id"] == job_id
        assert body["status"] == "applied"
        assert body["follow_up_date"] is None
        assert body["applied_date"] == db.today_iso()
        assert body["status_changed_at"] == db.get_status_history(job_id)[-1]["changed_at"]
        assert set(body["score_confidence"]) == {"remote", "role_fit", "company", "comp"}
        assert body == client.get(f"/api/jobs/{job_id}").json()
        assert client.patch("/api/jobs/99999", json={"status": "applied"}).status_code == 404


class TestPatchRemotePolicy:
    def test_change_rescores_without_ai(self, client):
        import config
        weights = {"remote": 40, "role_fit": 30, "company": 20, "comp": 10}
        job_id = make_job(remote_policy="unknown", score_remote=50.0, **scored_fields(80))
        with patch.object(scorer, "call_ai_json") as ai, patch.object(config, "SCORING_WEIGHTS", weights):
            body = client.patch(f"/api/jobs/{job_id}", json={"remote_policy": "remote"}).json()
            assert body["remote_policy"] == "remote"
            assert body["score_remote"] == 100.0
            assert body["score_role_fit"] == 80
            assert body["score_total"] == 100 * 0.4 + 80 * 0.3 + 50 * 0.2 + 50 * 0.1
            assert body["score_confidence"]["remote"] is True
            assert body["score_confidence"]["role_fit"] is True
            assert body["score_breakdown"]["role_fit"]["missing_skills"] == ["Kubernetes"]

            # Back to unknown: neutral 50 again, confidence flips off.
            body = client.patch(f"/api/jobs/{job_id}", json={"remote_policy": "unknown"}).json()
            assert body["score_remote"] == 50.0
            assert body["score_confidence"]["remote"] is False
        ai.assert_not_called()
        assert db.get_job(job_id)["score_remote"] == 50.0

    def test_unchanged_policy_leaves_scores_alone(self, client):
        job_id = make_job(remote_policy="hybrid", score_remote=12.0, **scored_fields(80))
        body = client.patch(f"/api/jobs/{job_id}", json={"remote_policy": "hybrid", "remote_policy_x": 1}).json()
        assert body["score_remote"] == 12.0
        assert body["score_total"] == 75.0

    def test_unscored_job_stays_unscored(self, client):
        job_id = make_job(remote_policy=None)
        body = client.patch(f"/api/jobs/{job_id}", json={"remote_policy": "onsite"}).json()
        assert body["remote_policy"] == "onsite"
        assert body["score_confidence"] == {"remote": True, "role_fit": False, "company": False, "comp": False}

    @pytest.mark.parametrize("value", ["Remote", "wfh", "", 3])
    def test_invalid_value_is_422(self, client, value):
        job_id = make_job(remote_policy="hybrid")
        assert client.patch(f"/api/jobs/{job_id}", json={"remote_policy": value}).status_code == 422
        assert db.get_job(job_id)["remote_policy"] == "hybrid"

    def test_delete_removes_history(self, client):
        job_id = make_job()
        client.patch(f"/api/jobs/{job_id}", json={"status": "applied"})
        assert client.delete(f"/api/jobs/{job_id}").status_code == 200
        assert db.get_status_history(job_id) == []

    def test_migration_adds_table_to_an_existing_database(self):
        with db.get_db() as conn:
            conn.execute("DROP TABLE status_history")
        db.init_db()
        assert db.get_status_history() == []
        assert db.get_meta("schema_version") == str(db.SCHEMA_VERSION)


class TestScoreConfidence:
    def test_job_objects_carry_score_confidence(self, client):
        real = make_job(remote_policy="remote", salary_posted_max=150000, company_glassdoor_rating=4.1,
                        **scored_fields())
        bare = make_job(remote_policy="unknown")
        assert client.get(f"/api/jobs/{real}").json()["score_confidence"] == {
            "remote": True, "role_fit": True, "company": True, "comp": True,
        }
        listed = {j["id"]: j for j in client.get("/api/jobs").json()}
        assert listed[bare]["score_confidence"] == {
            "remote": False, "role_fit": False, "company": False, "comp": False,
        }


class TestRescore:
    def test_unknown_job_404(self, client):
        assert client.post("/api/jobs/99999/rescore").status_code == 404

    def test_rescore_returns_updated_job(self, client):
        job_id = make_job(description_raw=LONG_JD, remote_policy="remote")
        with patch.object(scorer, "call_ai_json", return_value=dict(AI_RESULT)) as ai:
            resp = client.post(f"/api/jobs/{job_id}/rescore")
        assert resp.status_code == 200
        ai.assert_called_once()
        job = resp.json()
        assert job["id"] == job_id
        assert job["score_role_fit"] == 82
        assert job["score_confidence"]["role_fit"] is True
        assert "status_changed_at" in job
        assert db.get_job(job_id)["score_breakdown"]["role_fit"]["ai_scored"] is True

    def test_all_providers_failing_is_502_and_fallback_is_saved(self, client):
        job_id = make_job(description_raw=LONG_JD)
        boom = RuntimeError("All AI providers failed. Errors: anthropic failed: secret-detail")
        with patch.object(scorer, "call_ai_json", side_effect=boom):
            resp = client.post(f"/api/jobs/{job_id}/rescore")
        assert resp.status_code == 502
        detail = resp.json()["detail"]
        assert "unavailable" in detail
        assert "secret-detail" not in detail
        saved = db.get_job(job_id)
        assert saved["score_total"] is not None
        assert saved["score_breakdown"]["role_fit"]["ai_scored"] is False

    def test_short_description_is_200_without_an_ai_call(self, client):
        job_id = make_job(description_raw="too short")
        with patch.object(scorer, "call_ai_json") as ai:
            resp = client.post(f"/api/jobs/{job_id}/rescore")
        ai.assert_not_called()
        assert resp.status_code == 200
        assert resp.json()["score_confidence"]["role_fit"] is False

    def _wait(self, client):
        for _ in range(200):
            state = client.get("/api/rescore-all/status").json()
            if state.get("status") == "complete":
                return state
            time.sleep(0.02)
        raise AssertionError("rescore-all did not finish")

    def test_rescore_all_only_unscored(self, client):
        scored = make_job(description_raw=LONG_JD, **scored_fields(91))
        unscored = make_job(description_raw=LONG_JD)
        with patch.object(scorer, "call_ai_json", return_value=dict(AI_RESULT)) as ai:
            resp = client.post("/api/rescore-all", json={"only_unscored": True})
            assert resp.json() == {"status": "started", "total": 1}
            assert self._wait(client)["rescored"] == 1
            assert ai.call_count == 1
        assert db.get_job(scored)["score_role_fit"] == 91
        assert db.get_job(unscored)["score_role_fit"] == 82

    def test_rescore_all_default_covers_everything(self, client):
        make_job(description_raw=LONG_JD, **scored_fields(91))
        make_job(description_raw=LONG_JD)
        with patch.object(scorer, "call_ai_json", return_value=dict(AI_RESULT)) as ai:
            for kwargs in ({}, {"json": {}}, {"json": {"only_unscored": False}}):
                resp = client.post("/api/rescore-all", **kwargs)
                assert resp.json()["total"] == 2
                self._wait(client)
            assert ai.call_count == 6


class TestRescoreEstimate:
    def test_anthropic_estimate(self, client):
        make_job(description_raw=LONG_JD, **scored_fields())
        make_job(description_raw=LONG_JD)
        make_job(description_raw="short")  # no AI call would be made for this one
        # Claude: ~3 characters per token (newer tokenizer) and 900 output tokens per job (thinking is billed).
        prompt_tokens = len(scorer.build_role_fit_prompt({}, LONG_JD)) // 3

        with patch("api.ai_client.active_model", return_value=("anthropic", "claude-sonnet-5-5")):
            data = client.get("/api/rescore-all/estimate").json()
            only = client.get("/api/rescore-all/estimate", params={"only_unscored": "true"}).json()

        assert set(data) == {"jobs", "model", "input_tokens_est", "output_tokens_est", "cost_usd_est", "note"}
        assert data["jobs"] == 3
        assert data["model"] == "claude-sonnet-5-5"
        assert data["input_tokens_est"] == 2 * prompt_tokens
        assert data["output_tokens_est"] == 1800
        assert data["cost_usd_est"] == round((2 * prompt_tokens * 2 + 1800 * 10) / 1_000_000, 4)
        assert "estimate" in data["note"].lower()

        assert only["jobs"] == 2
        assert only["input_tokens_est"] == prompt_tokens
        assert only["output_tokens_est"] == 900

    @pytest.mark.parametrize(("model", "per_mtok"), [
        ("claude-opus-5-5", (4, 20)), ("claude-sonnet-5-5", (2, 10)),
        ("claude-haiku-5-5", (0.10, 0.50)), ("claude-fable-5-2", (8, 40)),
    ])
    def test_price_table(self, model, per_mtok):
        from modules.ai_client import estimate_cost_usd
        assert estimate_cost_usd(model, 1_000_000, 1_000_000) == pytest.approx(sum(per_mtok))
        assert estimate_cost_usd("some-other-model", 10, 10) is None

    def test_model_without_price_data_has_no_cost(self, client):
        make_job(description_raw=LONG_JD)
        with patch("api.ai_client.active_model", return_value=("gemini", "gemini-x")):
            data = client.get("/api/rescore-all/estimate").json()
        assert data["model"] == "gemini-x"
        assert data["cost_usd_est"] is None
        assert data["input_tokens_est"] > 0
        assert "no price data" in data["note"]

    def test_gemini_and_openai_models_are_priced(self, client):
        make_job(description_raw=LONG_JD)
        prompt_tokens = len(scorer.build_role_fit_prompt({}, LONG_JD)) // 4
        with patch("api.ai_client.active_model", return_value=("gemini", "gemini-4-hydrogen")):
            data = client.get("/api/rescore-all/estimate").json()
        # 4 characters per token and 400 output tokens outside Claude; $1.50 / $7.50 per 1M.
        assert data["cost_usd_est"] == round((prompt_tokens * 1.5 + 400 * 7.5) / 1_000_000, 4)
        with patch("api.ai_client.active_model", return_value=("openai", "gpt-6-luna")):
            assert client.get("/api/rescore-all/estimate").json()["cost_usd_est"] is not None

    def test_no_provider(self, client):
        with patch("api.ai_client.active_model", return_value=("", "")):
            data = client.get("/api/rescore-all/estimate").json()
        assert data["jobs"] == 0
        assert data["model"] == ""
        assert data["cost_usd_est"] is None

    def test_active_model_follows_provider_chain(self):
        import config
        from modules import ai_client
        with patch.object(config, "AI_PROVIDER", "anthropic"), \
             patch.object(config, "anthropic_available", return_value=True), \
             patch.object(config, "CLAUDE_MODEL", "claude-haiku-5-5"):
            assert ai_client.active_model() == ("anthropic", "claude-haiku-5-5")
        # Primary not configured: falls through to the next available provider.
        with patch.object(config, "AI_PROVIDER", "anthropic"), \
             patch.object(config, "anthropic_available", return_value=False), \
             patch.object(config, "GOOGLE_API_KEY", "k"), \
             patch.object(config, "GEMINI_MODEL", "gemini-4-carbon"):
            assert ai_client.active_model() == ("gemini", "gemini-4-carbon")


class TestDetectRemote:
    def test_updates_unknown_jobs_and_rescores_without_ai(self, client):
        weights = {"remote": 40, "role_fit": 30, "company": 20, "comp": 10}
        detected = make_job(remote_policy="unknown", location="Remote (US)", score_remote=50.0,
                            **scored_fields(80))
        from_text = make_job(remote_policy=None, location="Austin, TX",
                             description_raw="This is a hybrid role with a great team.")
        negated = make_job(remote_policy="unknown", location="Austin, TX",
                           description_raw="No remote work is available for this position.")
        known = make_job(remote_policy="onsite", location="Remote")

        import config
        with patch.object(scorer, "call_ai_json") as ai, patch.object(config, "SCORING_WEIGHTS", weights):
            resp = client.post("/api/jobs/detect-remote")
        ai.assert_not_called()
        assert resp.json() == {"checked": 3, "updated": 2}

        job = db.get_job(detected)
        assert job["remote_policy"] == "remote"
        assert job["score_remote"] == 100.0
        assert job["score_role_fit"] == 80
        assert job["score_total"] == 100 * 0.4 + 80 * 0.3 + 50 * 0.2 + 50 * 0.1
        assert job["score_breakdown"]["role_fit"]["ai_scored"] is True
        assert job["score_breakdown"]["role_fit"]["missing_skills"] == ["Kubernetes"]

        assert db.get_job(from_text)["remote_policy"] == "hybrid"
        assert db.get_job(from_text)["score_remote"] == 60.0
        assert db.get_job(negated)["remote_policy"] == "unknown"
        assert db.get_job(known)["remote_policy"] == "onsite"

        # Second run: nothing left to update.
        assert client.post("/api/jobs/detect-remote").json() == {"checked": 1, "updated": 0}


class TestDuplicates:
    def test_list_and_dedupe(self, client):
        keep = make_job(title="Staff Engineer", company="Acme", status="applied")
        dupe_a = make_job(title="staff   engineer", company="ACME", score_total=90.0)
        dupe_b = make_job(title="Staff Engineer ", company="acme")
        other = make_job(title="Designer", company="Acme")

        groups = client.get("/api/jobs/duplicates").json()
        assert groups == [{
            "company": "Acme", "title": "Staff Engineer", "keep_id": keep, "duplicate_ids": [dupe_a, dupe_b],
        }]

        # Ids outside any duplicate group (and unknown ids) are ignored.
        resp = client.post("/api/jobs/dedupe", json={"duplicate_ids": [dupe_a, dupe_b, other, 424242]})
        assert resp.json() == {"removed": 2}
        remaining = {j["id"] for j in client.get("/api/jobs").json()}
        assert remaining == {keep, other}
        assert client.get("/api/jobs/duplicates").json() == []
        # Archived, not deleted: the URL stays known so a poll does not re-add it.
        assert db.get_job(dupe_a)["archived"] == 1
        assert db.job_exists_by_url(db.get_job(dupe_a)["url"])

    def test_dedupe_never_removes_a_whole_group(self, client):
        first = make_job(title="PM", company="Beta")
        second = make_job(title="PM", company="Beta")
        resp = client.post("/api/jobs/dedupe", json={"duplicate_ids": [first, second]})
        assert resp.json() == {"removed": 1}
        assert {j["id"] for j in client.get("/api/jobs").json()} == {first}

    def test_user_can_keep_a_different_job_than_suggested(self, client):
        first = make_job(title="PM", company="Beta")
        second = make_job(title="PM", company="Beta")
        assert client.get("/api/jobs/duplicates").json()[0]["keep_id"] == first
        assert client.post("/api/jobs/dedupe", json={"duplicate_ids": [first]}).json() == {"removed": 1}
        assert {j["id"] for j in client.get("/api/jobs").json()} == {second}

    def test_find_duplicate_job_needs_title_company_and_url_match(self):
        job_id = make_job(title="Data Engineer", company="Gamma", url="https://boards.example/gamma/jobs/7")
        find = db.find_duplicate_job
        assert find("GAMMA", " data  engineer", "https://www.boards.example/gamma/jobs/7/?utm_source=li") == job_id
        # Same title + company at a genuinely different URL is a separate opening.
        assert find("Gamma", "Data Engineer", "https://boards.example/gamma/jobs/8") is None
        # Same URL variant but a different title is not this check's business.
        assert find("Gamma", "ML Engineer", "https://boards.example/gamma/jobs/7?ref=x") is None
        assert find(None, None, None) is None

    def test_ingest_skips_url_variant_duplicate(self):
        import api
        make_job(title="Data Engineer", company="Gamma", url="https://boards.example/gamma/jobs/7")
        extracted = {"title": "Data Engineer", "company": "Gamma", "description_raw": LONG_JD}
        with patch("api.extract_job", return_value=extracted), patch("api.score_job") as score:
            api._process_job("https://boards.example/gamma/jobs/7?gh_src=abc", None, None)
        score.assert_not_called()
        assert len(db.get_all_jobs()) == 1

    def test_ingest_fills_unknown_remote_policy(self):
        import api
        extracted = {"title": "SRE", "company": "Delta", "location": "Remote (US)",
                     "remote_policy": "unknown", "description_raw": LONG_JD}
        with patch("api.extract_job", return_value=extracted), \
             patch.object(scorer, "call_ai_json", return_value=dict(AI_RESULT)):
            api._process_job("https://boards.example/delta/1", None, None)
        job = db.get_all_jobs()[0]
        assert job["remote_policy"] == "remote"
        assert job["score_remote"] == 100.0

    def test_poller_skips_duplicate_and_detects_remote(self):
        import config
        from modules import poller
        make_job(title="Data Engineer", company="Gamma", url="https://boards.example/gamma/jobs/7")
        found = [
            {"title": "data engineer", "company": "gamma", "url": "https://boards.example/gamma/jobs/7?utm_campaign=x",
             "remote_policy": "unknown"},
            {"title": "Platform Engineer", "company": "Gamma", "url": "https://boards.example/gamma/jobs/9",
             "remote_policy": "unknown", "location": "Remote - EMEA", "description_summary": "Infra role."},
        ]
        with patch.object(config, "BRAVE_API_KEY", "test-key"), \
             patch.object(config, "SEARCH_PROVIDER", "brave"), \
             patch.object(poller, "_brave_search_shared", return_value=[{"title": "t", "url": "u", "description": "d"}]), \
             patch.object(poller, "_extract_jobs_from_results", return_value=found), \
             patch.object(poller, "score_job", return_value={"score_total": 70.0}), \
             patch.object(poller, "_load_search_config", return_value={"direct_career_apis": []}), \
             patch.object(poller, "_enrich_and_rescore"), \
             patch("modules.notifications.notify_new_high_scoring_job"), \
             patch.object(poller.time, "sleep"):
            summary = poller._poll_all(["q"])
        assert (summary["added"], summary["skipped"]) == (1, 1)
        added = next(j for j in db.get_all_jobs() if j["title"] == "Platform Engineer")
        assert added["remote_policy"] == "remote"


class TestAnalytics:
    def test_payload_shape_and_values(self, client):
        strong = make_job(company="Acme", source="career_api", remote_policy="remote", **scored_fields(85))
        make_job(company="Acme", source="career_api", remote_policy="unknown", **scored_fields(30))
        applied = make_job(company="Beta", source="manual", remote_policy="hybrid", follow_up_date="2020-01-01",
                           **scored_fields(90))
        client.patch(f"/api/jobs/{applied}", json={"status": "applied"})
        make_job(company="Beta", source="manual")  # never scored
        rejected = make_job(company="Zeta", follow_up_date="2020-01-01")
        client.patch(f"/api/jobs/{rejected}", json={"status": "rejected"})

        data = client.get("/api/analytics").json()
        # Existing keys are still there.
        assert data["total"] == 5
        assert data["unscored"] == 2
        assert data["status_counts"] == {"saved": 3, "applied": 1, "rejected": 1}
        assert set(data["score_buckets"]) == {"0-39", "40-59", "60-79", "80-100"}

        assert data["next_actions"] == {
            "strong_unapplied": 1, "follow_ups_due": 1, "unscored": 2, "unknown_remote": 3,
        }
        assert data["confidence"] == {
            "scored": 3,
            "role_fit": {"real": 3, "placeholder": 0},
            "remote": {"real": 2, "placeholder": 1},
            "company": {"real": 0, "placeholder": 3},
            "comp": {"real": 0, "placeholder": 3},
        }
        assert data["role_fit_buckets"] == {"0-19": 0, "20-39": 1, "40-59": 0, "60-79": 0, "80-100": 2}
        skills = data["skills"]
        assert skills["distinct_gap_phrases"] == 1
        assert [(r["skill"], r["count"]) for r in skills["matched"]] == [("Python", 3)]
        assert [(r["skill"], r["count"]) for r in skills["gaps"]] == [("Kubernetes", 3)]
        # Per-fit bands and job ids (best fit first) for the three scored jobs: fits 85, 30 and 90.
        gap = skills["gaps"][0]
        assert gap["by_fit"] == {"strong": 2, "good": 0, "weak": 1}
        assert gap["job_ids"] == [applied, strong, strong + 1]
        assert data["coverage"]["companies"] == [
            {"company": "Acme", "count": 2}, {"company": "Beta", "count": 2}, {"company": "Zeta", "count": 1},
        ]
        assert {"source": "career_api", "count": 2} in data["coverage"]["sources"]
        assert data["coverage"]["remote"] == {"remote": 1, "hybrid": 1, "onsite": 0, "unknown": 3}

        stages = {s["stage"]: s for s in data["funnel"]["stages"]}
        assert list(stages) == ["saved", "applied", "screen", "interview", "offer"]
        assert stages["saved"]["reached"] == 5
        assert stages["applied"] == {"stage": "applied", "count": 1, "median_days": None, "reached": 1}
        assert stages["saved"]["median_days"] is not None
        assert data["funnel"]["exits"] == {"rejected": 1, "withdrawn": 0}
        assert data["funnel"]["response_rate"] == 0.0

        assert data["top_matches"] == [{
            "id": strong, "title": db.get_job(strong)["title"], "company": "Acme",
            "score_role_fit": 85, "score_total": 75.0, "remote_policy": "remote", "status": "saved",
        }, {
            "id": strong + 1, "title": db.get_job(strong + 1)["title"], "company": "Acme",
            "score_role_fit": 30, "score_total": 75.0, "remote_policy": "unknown", "status": "saved",
        }]

    def test_empty_database(self, client):
        data = client.get("/api/analytics").json()
        assert data["total"] == 0
        assert data["funnel"]["response_rate"] is None
        assert data["top_matches"] == []
        assert data["skills"] == {"matched": [], "gaps": [], "distinct_gap_phrases": 0}

    def test_stats_follow_ups_due(self, client):
        make_job(follow_up_date="2020-01-01")
        make_job(follow_up_date="2999-01-01")
        closed = make_job(follow_up_date="2020-01-01")
        client.patch(f"/api/jobs/{closed}", json={"status": "withdrawn"})
        stats = client.get("/api/stats").json()
        assert stats["follow_ups_due"] == 1
        assert stats["follow_ups"] == 2  # legacy key keeps its meaning (any status)


class TestChatJobLinks:
    def test_context_has_ids_and_unscored_wording(self):
        import api
        scored = make_job(title="Security Lead", **scored_fields())
        unscored = make_job(title="Mystery Role")
        db.update_job(unscored, status="applied")
        context = api._build_pipeline_context()
        assert f"- id {scored} | Security Lead" in context
        assert f"- id {unscored} | Mystery Role | Acme | not scored" in context
        assert f"- id {unscored} | Mystery Role at Acme — status: applied, score: not scored" in context

    def test_system_prompt_requests_job_links(self, client):
        make_job(title="Security Lead")
        with patch("api.call_ai", return_value="ok") as ai:
            assert client.post("/api/chat", json={"message": "what next?"}).json() == {"reply": "ok"}
        system = ai.call_args.kwargs["system"]
        assert "[Job title](job:ID)" in system
        assert "- id " in system


class TestOnboarding:
    @pytest.fixture
    def files(self, tmp_path):
        """Point every config file (and the example dir) at an empty temp dir."""
        for name in ("candidate_profile", "master_resume", "search_config"):
            (tmp_path / f"{name}.example.json").write_text(json.dumps({"example": name}), encoding="utf-8")
        with patch("api.BASE_DIR", tmp_path), \
             patch("api.CANDIDATE_PROFILE_PATH", tmp_path / "candidate_profile.json"), \
             patch("api.MASTER_RESUME_PATH", tmp_path / "master_resume.json"), \
             patch("api.SEARCH_CONFIG_PATH", tmp_path / "search_config.json"):
            yield tmp_path

    def test_fresh_install(self, client, files):
        with patch("api.ai_client._has_configured_provider", return_value=False):
            data = client.get("/api/onboarding/status").json()
        assert data == {
            "profile_customized": False, "resume_customized": False, "ai_connected": False,
            "search_configured": False, "has_jobs": False, "complete": False, "dismissed": False, "finished": False,
        }

    def test_copy_of_example_and_bad_json_are_not_customized(self, client, files):
        (files / "candidate_profile.json").write_text(json.dumps({"example": "candidate_profile"}), encoding="utf-8")
        (files / "master_resume.json").write_text("{not json", encoding="utf-8")
        (files / "search_config.json").write_text(json.dumps({"search_queries": ["x"]}), encoding="utf-8")
        with patch("api.ai_client._has_configured_provider", return_value=True):
            data = client.get("/api/onboarding/status").json()
        assert data["profile_customized"] is False
        assert data["resume_customized"] is False
        assert data["search_configured"] is True
        assert data["ai_connected"] is True
        assert data["complete"] is False

    def test_demo_jobs_do_not_count_and_complete(self, client, files):
        for name in ("candidate_profile", "master_resume", "search_config"):
            (files / f"{name}.json").write_text(json.dumps({"mine": True}), encoding="utf-8")
        make_job(source="demo_seed")
        with patch("api.ai_client._has_configured_provider", return_value=True):
            assert client.get("/api/onboarding/status").json()["has_jobs"] is False
            make_job(source="manual")
            data = client.get("/api/onboarding/status").json()
        assert data["has_jobs"] is True
        assert data["complete"] is True

    def test_dismiss_and_reset_persist(self, client, files):
        with patch("api.ai_client._has_configured_provider", return_value=False):
            assert client.post("/api/onboarding/dismiss").json()["dismissed"] is True
            assert client.get("/api/onboarding/status").json()["dismissed"] is True
            assert db.get_meta("onboarding_dismissed") == "1"
            # Survives a schema re-init (init_db rewrites schema_version only).
            db.init_db()
            assert client.get("/api/onboarding/status").json()["dismissed"] is True
            assert client.post("/api/onboarding/reset").json()["dismissed"] is False
            assert client.get("/api/onboarding/status").json()["dismissed"] is False


class TestAuth:
    @pytest.mark.parametrize(("method", "path"), [
        ("get", "/api/jobs/duplicates"),
        ("post", "/api/jobs/dedupe"),
        ("post", "/api/jobs/detect-remote"),
        ("post", "/api/jobs/1/rescore"),
        ("get", "/api/rescore-all/estimate"),
        ("get", "/api/onboarding/status"),
        ("post", "/api/onboarding/dismiss"),
        ("post", "/api/onboarding/reset"),
    ])
    def test_new_endpoints_require_the_api_secret(self, method, path):
        with patch("api.API_SECRET", "s3cret"):
            from api import app
            resp = getattr(TestClient(app), method)(path)
        assert resp.status_code == 401

    def test_rescore_is_sync_def(self):
        """AI-calling endpoints must be plain ``def`` so FastAPI runs them in a threadpool."""
        import inspect

        import api
        assert not inspect.iscoroutinefunction(api.api_rescore_job)


class TestOnboardingFinish:
    def test_finish_ends_setup_even_with_example_data(self, client):
        before = client.get("/api/onboarding/status").json()
        assert before["finished"] is False
        after = client.post("/api/onboarding/finish").json()
        assert after["finished"] is True and after["dismissed"] is True
        assert client.get("/api/onboarding/status").json()["finished"] is True

    def test_dismiss_is_not_finish_and_reset_clears_both(self, client):
        assert client.post("/api/onboarding/dismiss").json()["finished"] is False
        client.post("/api/onboarding/finish")
        reset = client.post("/api/onboarding/reset").json()
        assert reset["finished"] is False and reset["dismissed"] is False
