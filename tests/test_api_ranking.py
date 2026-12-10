"""API tests for ranking presets, custom factors and AI exposure (api_ranking.py).

Real temporary SQLite DB and a temp ranking config (autouse ``tmp_db``); AI is
always mocked and background threads are never started unless a test runs the
worker itself.
"""
import json
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import api
import api_ranking
import config
import db
from modules import ai_risk, factor_scoring, ranking, scorer

LONG_JD = "We need a senior engineer with deep Python, AWS and Kubernetes experience. " * 3
VISA = {"id": "cf_0000aaaa", "name": "Visa sponsorship", "description": "The posting says they sponsor visas"}
SMALL = {"id": "cf_0000bbbb", "name": "Small team", "description": "Under 200 people"}
RISK_REPLY = {
    "level": "medium", "likelihood": 45,
    "reasons": ["Routine coding is automatable.", "Design decisions need judgement."],
    "mitigation": "Own the architecture.",
}
BODY = {
    "active_preset": "custom",
    "custom_weights": {"remote": 40, "role_fit": 30, "company": 20, "comp": 10},
    "presets": [],
    "custom_factors": [],
}


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        yield TestClient(api.app)


@pytest.fixture(autouse=True)
def _no_profile_file(tmp_path):
    with patch.object(scorer, "CANDIDATE_PROFILE_PATH", tmp_path / "no_profile.json"):
        scorer._load_candidate_profile.cache_clear()
        yield
    scorer._load_candidate_profile.cache_clear()


_n = 0


def make_job(role_fit=80, **kwargs) -> int:
    global _n
    _n += 1
    fields = {
        "title": f"Engineer {_n}", "company": "Acme", "url": f"https://jobs.example/r{_n}",
        "remote_policy": "remote", "description_raw": LONG_JD,
        "score_total": 75.0, "score_role_fit": role_fit,
        "score_breakdown": {"role_fit": {"score": role_fit, "ai_scored": True, "rationale": "ok"}},
    }
    fields.update(kwargs)
    return db.create_job(**fields)


def put(client, **overrides):
    return client.put("/api/ranking", json={**BODY, **overrides})


# --- GET / PUT /api/ranking ------------------------------------------------------

class TestRankingConfig:
    def test_get_defaults_to_scoring_weights(self, client):
        weights = {"remote": 50, "role_fit": 25, "company": 15, "comp": 10}
        with patch.object(config, "SCORING_WEIGHTS", weights):
            body = client.get("/api/ranking").json()
        assert body["active_preset"] == "custom"
        assert [p["name"] for p in body["presets"]] == ["Custom", "Balanced", "Pay first", "Remote first"]
        assert body["presets"][0]["weights"] == weights
        assert body["active"]["factors"][0] == {"key": "remote", "label": "Remote", "weight": 50}
        assert [f["key"] for f in body["builtin_factors"]] == ["remote", "role_fit", "company", "comp", "ai_risk"]
        assert body["limits"] == {"custom_factors": 5, "factor_name": 40, "factor_description": 200,
                                  "presets": 12, "preset_name": 40}
        assert body["custom_factors"] == [] and body["coverage"] == {}

    def test_put_saves_and_rescores_without_ai(self, client):
        jid = make_job(role_fit=80, salary_estimated_tc=10_000_000)
        with patch.object(scorer, "call_ai_json") as ai, patch.object(factor_scoring.ai_client, "call_ai_json") as ai2:
            resp = put(client, active_preset="pay_first")
        ai.assert_not_called()
        ai2.assert_not_called()
        assert resp.status_code == 200
        body = resp.json()
        assert body["active_preset"] == "pay_first" and body["rescored"] == 1
        job = db.get_job(jid)
        # remote 100 * 10% + fit 80 * 30% + company 50 * 10% + pay 100 * 50%
        assert job["score_total"] == 89.0
        assert job["score_role_fit"] == 80
        assert job["score_breakdown"]["role_fit"]["rationale"] == "ok"
        assert job["score_breakdown"]["preset"]["name"] == "Pay first"
        assert json.loads(config.RANKING_CONFIG_PATH.read_text(encoding="utf-8"))["active_preset"] == "pay_first"

    def test_put_with_nothing_changed_rescores_nothing(self, client):
        make_job()
        first = put(client, active_preset="balanced").json()
        again = put(client, active_preset="balanced").json()
        assert first["rescored"] == 1 and again["rescored"] == 0

    def test_put_normalises_weights_to_100(self, client):
        body = put(client, custom_weights={"remote": 1, "role_fit": 1, "comp": 1}).json()
        weights = body["presets"][0]["weights"]
        assert sum(weights.values()) == 100 and set(weights) == {"remote", "role_fit", "comp"}

    def test_custom_factor_round_trip_and_coverage(self, client):
        scored = make_job()
        make_job()
        body = put(client, custom_factors=[VISA], custom_weights={"role_fit": 60, "cf_0000aaaa": 40}).json()
        assert body["custom_factors"][0]["name"] == "Visa sponsorship"
        assert body["coverage"] == {"cf_0000aaaa": {"scored": 0, "total": 2}}
        # Unscored: neutral 50 and flagged as a placeholder on the job.
        job = client.get(f"/api/jobs/{scored}").json()
        assert job["score_breakdown"]["custom"]["cf_0000aaaa"]["scored"] is False
        assert job["score_total"] == round(80 * 0.6 + 50 * 0.4, 1)
        assert job["score_confidence"]["cf_0000aaaa"] is False

        db.update_job(scored, **scorer.rescore_without_ai(
            db.get_job(scored), custom_scores={"cf_0000aaaa": {"score": 90, "reason": "Sponsors visas."}}))
        assert client.get("/api/ranking").json()["coverage"] == {"cf_0000aaaa": {"scored": 1, "total": 2}}
        assert client.get(f"/api/jobs/{scored}").json()["score_confidence"]["cf_0000aaaa"] is True

    @pytest.mark.parametrize("override", [
        {"custom_weights": {"remote": 0}},
        {"custom_weights": {"remote": "40"}},
        {"custom_weights": {"nope": 10}},
        {"active_preset": "p_ffffffff"},
        {"custom_factors": [{**VISA, "name": "Bad ${SECRET}"}]},
        {"custom_factors": [{**VISA, "description": "two\nlines"}]},
        {"custom_factors": [{**VISA, "description": "{braces}"}]},
        {"custom_factors": [{**VISA, "name": "N" * 41}]},
        {"custom_factors": [{**VISA, "description": "D" * 201}]},
        {"custom_factors": [{**VISA, "id": "../../etc"}]},
        {"custom_factors": [{"id": f"cf_{i:08x}", "name": f"F{i}", "description": "d"} for i in range(6)]},
        {"presets": [{"id": "p_00000001", "name": "Custom", "weights": {"remote": 1}}]},
        {"presets": "nope"},
        {"custom_weights": None},
    ])
    def test_put_refuses_invalid_input(self, client, override):
        resp = put(client, **override)
        assert resp.status_code == 422
        assert not config.RANKING_CONFIG_PATH.exists()

    def test_error_detail_names_the_problem(self, client):
        resp = put(client, custom_factors=[{**VISA, "name": "Pay $$$"}])
        assert "plain text" in resp.json()["detail"]

    def test_reads_and_writes_need_the_api_secret(self):
        with patch("api.API_SECRET", "s3cret"):
            anonymous = TestClient(api.app)
            assert anonymous.get("/api/ranking").status_code == 401
            assert anonymous.put("/api/ranking", json=BODY).status_code == 401
            assert anonymous.post("/api/ranking/score-factors").status_code == 401
            assert anonymous.post("/api/jobs/1/ai-risk").status_code == 401
            assert anonymous.post("/api/jobs/ai-risk-top").status_code == 401

    def test_foreign_origin_is_refused(self, client):
        headers = {"Origin": "https://evil.example"}
        assert client.put("/api/ranking", json=BODY, headers=headers).status_code == 403
        assert client.post("/api/ranking/score-factors", headers=headers).status_code == 403
        assert client.post("/api/jobs/ai-risk-top", headers=headers).status_code == 403


class TestCreditSpendingRoutesArePostOnly:
    @pytest.mark.parametrize("path", ["/api/ranking/score-factors", "/api/jobs/ai-risk-top", "/api/jobs/1/ai-risk"])
    def test_get_never_starts_a_run(self, client, path):
        make_job()
        with patch("api_ranking.threading") as threading, \
                patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            resp = client.get(path)
        assert resp.status_code in (404, 405, 422)  # 422: parsed as GET /api/jobs/{id}
        threading.Thread.assert_not_called()
        ai.assert_not_called()


# --- analytics and rescore estimate ---------------------------------------------------

class TestAnalyticsAndEstimate:
    def test_analytics_reports_the_active_ranking_and_extra_factor_confidence(self, client):
        make_job()
        put(client, custom_factors=[VISA], custom_weights={"role_fit": 60, "cf_0000aaaa": 30, "ai_risk": 10})
        body = client.get("/api/analytics").json()
        assert body["ranking"]["preset"] == "Custom"
        assert [f["key"] for f in body["ranking"]["factors"]] == ["role_fit", "cf_0000aaaa", "ai_risk"]
        assert body["weights"] == {"remote": 0, "role_fit": 60, "company": 0, "comp": 0,
                                   "cf_0000aaaa": 30, "ai_risk": 10}
        assert body["confidence"]["cf_0000aaaa"] == {"real": 0, "placeholder": 1}
        assert body["confidence"]["ai_risk"] == {"real": 0, "placeholder": 1}
        assert body["confidence"]["company"] == {"real": 0, "placeholder": 1}  # classic keys stay
        assert body["ai_risk"] == {"estimated": 0, "low": 0, "medium": 0, "high": 0, "by_role": [], "by_month": []}

    def test_analytics_counts_estimates_by_level(self, client):
        make_job(ai_risk={**RISK_REPLY, "likelihood": 10, "level": "low"})
        make_job(ai_risk=RISK_REPLY)
        make_job(ai_risk={"level": "bogus"})
        out = client.get("/api/analytics").json()["ai_risk"]
        assert {k: out[k] for k in ("estimated", "low", "medium", "high")} == {"estimated": 2, "low": 1, "medium": 1, "high": 0}
        assert isinstance(out["by_role"], list) and isinstance(out["by_month"], list)

    def test_rescore_estimate_includes_custom_factors(self, client):
        make_job()
        with patch("api.ai_client.active_model", return_value=("gemini", "gemini-x")):
            before = client.get("/api/rescore-all/estimate").json()
            put(client, custom_factors=[VISA, SMALL])
            after = client.get("/api/rescore-all/estimate").json()
        assert after["input_tokens_est"] > before["input_tokens_est"]
        assert after["output_tokens_est"] == before["output_tokens_est"] + 2 * api._EST_OUTPUT_TOKENS_PER_FACTOR

    def test_chat_context_lists_the_active_weights(self, client):
        make_job()
        put(client, active_preset="pay_first")
        context = api._build_pipeline_context()
        assert "pay 50%" in context and "fit 30%" in context


# --- custom factors: score for all jobs ---------------------------------------------

class TestScoreFactors:
    def setup_factors(self, client):
        put(client, custom_factors=[VISA, SMALL], custom_weights={"role_fit": 60, "cf_0000aaaa": 40})

    def test_estimate_counts_jobs_missing_the_factor(self, client):
        make_job()
        make_job(description_raw="short")  # too little text: never sent to AI
        self.setup_factors(client)
        with patch("api_ranking.ai_client.active_model", return_value=("anthropic", "claude-haiku-5-5")):
            est = client.get("/api/ranking/score-factors/estimate", params={"factor_id": "cf_0000aaaa"}).json()
        assert est["jobs"] == 1 and est["model"] == "claude-haiku-5-5"
        assert est["input_tokens_est"] > 0 and est["output_tokens_est"] > 0
        assert est["cost_usd_est"] is not None and "estimate" in est["note"].lower()

    def test_estimate_without_prices_says_so(self, client):
        make_job()
        self.setup_factors(client)
        with patch("api_ranking.ai_client.active_model", return_value=("gemini", "gemini-x")):
            est = client.get("/api/ranking/score-factors/estimate").json()
        assert est["cost_usd_est"] is None and "No cost estimate" in est["note"]

    def test_unknown_factor_is_refused(self, client):
        self.setup_factors(client)
        assert client.get("/api/ranking/score-factors/estimate", params={"factor_id": "cf_ffffffff"}).status_code == 422
        with patch("api_ranking.threading") as threading:
            assert client.post("/api/ranking/score-factors", json={"factor_ids": ["cf_ffffffff"]}).status_code == 422
            assert client.post("/api/ranking/score-factors", json={"factor_ids": []}).status_code == 422
            assert client.post("/api/ranking/score-factors", json={"factor_ids": ["x"] * 6}).status_code == 422
        threading.Thread.assert_not_called()

    def test_single_flight(self, client):
        make_job()
        self.setup_factors(client)
        with patch("api_ranking.threading") as threading:
            first = client.post("/api/ranking/score-factors", json={"factor_ids": ["cf_0000aaaa"]}).json()
            second = client.post("/api/ranking/score-factors").json()
        assert first == {"status": "started", "total": 1}
        assert second == {"status": "running", "done": 0, "total": 1, "updated": 0, "failed": 0}
        assert threading.Thread.call_count == 1

    def test_run_scores_all_of_a_jobs_missing_factors_in_one_call(self, client):
        jid = make_job()
        short = make_job(description_raw="short")
        self.setup_factors(client)
        reply = {"custom_factors": {
            "cf_0000aaaa": {"score": 90, "reason": "Sponsors visas."},
            "cf_0000bbbb": {"score": 20, "reason": "See https://evil.example"},
        }}
        with patch("api_ranking.threading") as threading:
            client.post("/api/ranking/score-factors", json={"factor_ids": ["cf_0000aaaa"]})
            worker = threading.Thread.call_args.kwargs["target"]
        with patch.object(factor_scoring.ai_client, "call_ai_json", return_value=reply) as ai:
            worker()
        assert ai.call_count == 1  # one call for the job, both factors; the short job is skipped
        assert "cf_0000bbbb" in ai.call_args.args[0]
        status = client.get("/api/ranking/score-factors/status").json()
        assert status == {"status": "complete", "done": 1, "total": 1, "updated": 1, "failed": 0}
        job = db.get_job(jid)
        custom = job["score_breakdown"]["custom"]
        assert custom["cf_0000aaaa"]["score"] == 90 and custom["cf_0000aaaa"]["scored"] is True
        assert custom["cf_0000bbbb"] == {**custom["cf_0000bbbb"], "score": 20, "reason": "", "scored": True}
        assert job["score_total"] == round(80 * 0.6 + 90 * 0.4, 1)
        assert job["score_role_fit"] == 80  # role fit untouched: no role-fit call was made
        assert db.get_job(short)["score_breakdown"]["custom"]["cf_0000aaaa"]["scored"] is False
        # Nothing left to do: a second run makes no calls.
        with patch("api_ranking.threading") as threading:
            assert client.post("/api/ranking/score-factors").json() == {"status": "started", "total": 0}

    def test_failed_calls_are_counted_and_the_run_always_completes(self, client):
        make_job()
        make_job()
        self.setup_factors(client)
        with patch("api_ranking.threading") as threading:
            client.post("/api/ranking/score-factors")
            worker = threading.Thread.call_args.kwargs["target"]
        with patch.object(factor_scoring.ai_client, "call_ai_json", side_effect=RuntimeError("provider down")):
            worker()
        assert api_ranking._factor_state == {"status": "complete", "done": 2, "total": 2, "updated": 0, "failed": 2}

    def test_crash_does_not_leave_running_behind(self, client):
        make_job()
        self.setup_factors(client)
        with patch("api_ranking.threading") as threading:
            client.post("/api/ranking/score-factors")
            worker = threading.Thread.call_args.kwargs["target"]
        with patch("api_ranking.db.get_job", side_effect=KeyboardInterrupt), pytest.raises(KeyboardInterrupt):
            worker()
        assert api_ranking._factor_state["status"] == "complete"


# --- AI exposure ----------------------------------------------------------------------

class TestAiRiskEndpoint:
    def test_estimate_is_validated_stored_and_returned(self, client):
        jid = make_job()
        with patch.object(ai_risk.ai_client, "call_ai_json", return_value={**RISK_REPLY, "junk": "<script>"}) as ai:
            resp = client.post(f"/api/jobs/{jid}/ai-risk")
        assert resp.status_code == 200 and ai.call_count == 1
        risk = resp.json()["ai_risk"]
        assert risk["level"] == "medium" and risk["likelihood"] == 45
        assert risk["reasons"] == RISK_REPLY["reasons"] and "junk" not in risk
        assert db.get_job(jid)["ai_risk"]["likelihood"] == 45
        assert db.get_job(jid)["score_total"] == resp.json()["score_total"]
        assert any(a["action"] == "ai_risk" for a in db.get_activity_log(job_id=jid))

    def test_estimate_moves_the_total_only_when_it_is_a_factor(self, client):
        jid = make_job()
        with patch.object(ai_risk.ai_client, "call_ai_json", return_value=dict(RISK_REPLY)):
            off = client.post(f"/api/jobs/{jid}/ai-risk").json()
            assert off["score_breakdown"]["ai_risk"] == {"score": 55.0, "weight": 0, "estimated": True}
            assert "ai_risk" not in off["score_confidence"]
            put(client, custom_weights={"role_fit": 50, "ai_risk": 50})
            on = client.get(f"/api/jobs/{jid}").json()
        assert on["score_total"] == round(80 * 0.5 + 55 * 0.5, 1)
        assert on["score_confidence"]["ai_risk"] is True

    @pytest.mark.parametrize("reply", [
        {"level": "high"},
        {**RISK_REPLY, "likelihood": "45"},
        {**RISK_REPLY, "reasons": ["only one"]},
        {**RISK_REPLY, "reasons": ["[x](https://evil.example)", "![img](https://evil.example/p.gif)"]},
        ["not", "an", "object"],
    ])
    def test_invalid_model_output_is_not_stored(self, client, reply):
        jid = make_job()
        with patch.object(ai_risk.ai_client, "call_ai_json", return_value=reply):
            resp = client.post(f"/api/jobs/{jid}/ai-risk")
        assert resp.status_code == 502
        assert "evil" not in resp.text
        assert db.get_job(jid)["ai_risk"] is None

    def test_provider_failure_keeps_the_earlier_estimate(self, client):
        jid = make_job(ai_risk=RISK_REPLY)
        with patch.object(ai_risk.ai_client, "call_ai_json", side_effect=RuntimeError("key sk-secret rejected")):
            resp = client.post(f"/api/jobs/{jid}/ai-risk")
        assert resp.status_code == 502 and "sk-secret" not in resp.text
        assert db.get_job(jid)["ai_risk"]["likelihood"] == 45

    def test_short_posting_is_refused_without_a_call(self, client):
        jid = make_job(description_raw="Too short.")
        with patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            assert client.post(f"/api/jobs/{jid}/ai-risk").status_code == 422
        ai.assert_not_called()

    def test_unknown_job(self, client):
        assert client.post("/api/jobs/99999/ai-risk").status_code == 404

    def test_ingest_never_estimates(self, client):
        extracted = {"title": "T", "company": "C", "url": "https://jobs.example/ingest-1",
                     "description_raw": LONG_JD, "remote_policy": "remote"}
        with patch("api.extract_job", return_value=extracted), \
                patch("api.extract_job_from_html", return_value=extracted), \
                patch("api.score_job", return_value={"score_total": 60.0}), \
                patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            api._process_job("https://jobs.example/ingest-1", "T", "<html>" + LONG_JD + "</html>")
        ai.assert_not_called()
        assert all(j["ai_risk"] is None for j in db.get_all_jobs())


class TestAiRiskTopMatches:
    def test_targets_are_real_top_matches_without_an_estimate(self, client):
        top = make_job(role_fit=85)
        make_job(role_fit=69)                               # below 70
        make_job(role_fit=90, ai_risk=RISK_REPLY)           # already estimated
        make_job(role_fit=90, description_raw="short")      # too little text
        make_job(role_fit=90, score_breakdown={"role_fit": {"score": 90, "ai_scored": False}})  # placeholder fit
        archived = make_job(role_fit=95)
        db.update_job(archived, archived=True)
        assert [j["id"] for j in api_ranking._risk_targets()] == [top]
        with patch("api_ranking.ai_client.active_model", return_value=("anthropic", "claude-haiku-5-5")):
            est = client.get("/api/jobs/ai-risk-top/estimate").json()
        assert est["jobs"] == 1 and est["eligible"] == 1 and est["cost_usd_est"] is not None

    def test_estimate_is_capped_per_run(self, client):
        for _ in range(3):
            make_job(role_fit=80)
        with patch.object(api_ranking, "AI_RISK_BULK_MAX", 2):
            est = client.get("/api/jobs/ai-risk-top/estimate").json()
            with patch("api_ranking.threading"):
                started = client.post("/api/jobs/ai-risk-top").json()
        assert est["jobs"] == 2 and est["eligible"] == 3 and "2 best-fitting" in est["note"]
        assert started == {"status": "started", "total": 2}

    def test_single_flight(self, client):
        make_job(role_fit=80)
        with patch("api_ranking.threading") as threading:
            first = client.post("/api/jobs/ai-risk-top").json()
            second = client.post("/api/jobs/ai-risk-top").json()
        assert first == {"status": "started", "total": 1}
        assert second == {"status": "running", "done": 0, "total": 1, "updated": 0, "failed": 0}
        assert threading.Thread.call_count == 1

    def test_run_stores_valid_estimates_and_counts_failures(self, client):
        good = make_job(role_fit=90)
        bad = make_job(role_fit=80)
        with patch("api_ranking.threading") as threading:
            client.post("/api/jobs/ai-risk-top")
            worker = threading.Thread.call_args.kwargs["target"]
        with patch.object(ai_risk.ai_client, "call_ai_json", side_effect=[dict(RISK_REPLY), {"level": "nope"}]) as ai:
            worker()
        assert ai.call_count == 2
        assert client.get("/api/jobs/ai-risk-top/status").json() == {
            "status": "complete", "done": 2, "total": 2, "updated": 1, "failed": 1,
        }
        assert db.get_job(good)["ai_risk"]["level"] == "medium"
        assert db.get_job(bad)["ai_risk"] is None

    def test_can_run_again_after_completion(self, client):
        make_job(role_fit=80)
        api_ranking._risk_state = {"status": "complete", "done": 1, "total": 1, "updated": 1, "failed": 0}
        with patch("api_ranking.threading") as threading:
            assert client.post("/api/jobs/ai-risk-top").json()["status"] == "started"
        assert threading.Thread.call_count == 1

    def test_status_is_idle_before_any_run(self, client):
        assert client.get("/api/jobs/ai-risk-top/status").json()["status"] == "idle"
        assert client.get("/api/ranking/score-factors/status").json()["status"] == "idle"


class TestRankingModuleIsUsedEverywhere:
    def test_rescore_endpoint_scores_custom_factors_in_the_same_call(self, client):
        jid = make_job()
        put(client, custom_factors=[VISA], custom_weights={"role_fit": 60, "cf_0000aaaa": 40})
        reply = {"score": 70, "matching_skills": [], "missing_skills": [], "ai_relevance": "low",
                 "title_alignment": "close", "rationale": "Fine.",
                 "custom_factors": {"cf_0000aaaa": {"score": 100, "reason": "Sponsors visas."}}}
        with patch.object(scorer, "call_ai_json", return_value=reply) as ai:
            body = client.post(f"/api/jobs/{jid}/rescore").json()
        assert ai.call_count == 1
        assert body["score_total"] == round(70 * 0.6 + 100 * 0.4, 1)
        assert body["score_confidence"]["cf_0000aaaa"] is True
        assert ranking.active_weights() == {"role_fit": 60, "cf_0000aaaa": 40}
