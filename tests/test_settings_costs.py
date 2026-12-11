"""Settings: model defaults, the cost guide, testing a key before saving it,
per-job documents and the opt-in automatic AI exposure estimate.

AI is always mocked. Nothing writes the real .env: ``api.set_key`` is patched.
"""
import logging
import threading
import time
from datetime import date
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

import api
import config
import db
from modules import ai_client, ai_risk, ai_risk_auto, cost_guide, scorer

LONG_JD = "We need a senior engineer with deep Python, AWS and Kubernetes experience. " * 3
RISK_REPLY = {
    "level": "medium", "likelihood": 45,
    "reasons": ["Routine coding is automatable.", "Design decisions need judgement."],
}
ENV_BODY = {
    "AI_PROVIDER": "anthropic", "CHAT_AI_PROVIDER": "anthropic",
    "ANTHROPIC_API_KEY": "", "GOOGLE_API_KEY": "", "OPENAI_API_KEY": "",
}


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        yield TestClient(api.app)


@pytest.fixture(autouse=True)
def _no_profile_file(tmp_path):
    with patch.object(scorer, "CANDIDATE_PROFILE_PATH", tmp_path / "no_profile.json"), \
            patch("api.MASTER_RESUME_PATH", tmp_path / "no_resume.json"):
        scorer._load_candidate_profile.cache_clear()
        yield
    scorer._load_candidate_profile.cache_clear()


_n = 0


def make_job(role_fit=80, **kwargs) -> int:
    global _n
    _n += 1
    fields = {
        "title": f"Engineer {_n}", "company": "Acme", "url": f"https://jobs.example/c{_n}",
        "remote_policy": "remote", "description_raw": LONG_JD,
        "score_total": 75.0, "score_role_fit": role_fit,
        "score_breakdown": {"role_fit": {"score": role_fit, "ai_scored": True, "rationale": "ok"}},
    }
    fields.update(kwargs)
    return db.create_job(**fields)


# --- 1. Model defaults ---------------------------------------------------------------


class TestModelDefaults:
    def test_saved_model_has_no_fallback(self):
        assert config.saved_model("CLAUDE_MODEL", "claude-opus-5-5") == "claude-opus-5-5"
        assert config.saved_model("CLAUDE_MODEL", "") == ""
        assert config.saved_model("CLAUDE_MODEL", None) == ""
        assert config.saved_model("CLAUDE_MODEL", "claude-3-opus-20240229") == ""
        # AI calls still fall back to the recommended model while nothing is saved.
        assert config.resolve_model("CLAUDE_MODEL", "") == config.RECOMMENDED_MODELS["CLAUDE_MODEL"]

    def test_get_env_reports_unsaved_models_as_not_set(self, client):
        with patch("os.getenv") as getenv:
            getenv.side_effect = lambda key, default="": {"CLAUDE_MODEL": "claude-haiku-5-5"}.get(key, default)
            data = client.get("/api/settings/env").json()
        assert data["CLAUDE_MODEL"] == "claude-haiku-5-5"   # an existing choice is kept as it is
        assert data["GEMINI_MODEL"] == ""
        assert data["GPT_MODEL"] == ""

    def test_models_endpoint_names_the_recommended_model(self, client):
        data = client.get("/api/settings/models").json()
        assert data["recommended"] == config.RECOMMENDED_MODELS
        for key, model in data["recommended"].items():
            assert model in data["options"][key]

    def test_put_env_leaves_unset_models_untouched(self, client):
        with patch("api.set_key") as set_key, patch("importlib.reload"), patch("dotenv.load_dotenv"), \
                patch.object(config, "CLAUDE_MODEL", "claude-opus-5-5"), \
                patch.object(config, "GEMINI_MODEL", "gemini-4-hydrogen"), \
                patch.object(config, "GPT_MODEL", "gpt-6-luna"):
            assert client.put("/api/settings/env", json={**ENV_BODY, "GPT_MODEL": "gpt-6.2-sol"}).status_code == 200
            saved = {c.args[1]: c.args[2] for c in set_key.call_args_list}
            assert "CLAUDE_MODEL" not in saved and "GEMINI_MODEL" not in saved
            assert saved["GPT_MODEL"] == "gpt-6.2-sol"
            assert config.CLAUDE_MODEL == "claude-opus-5-5"   # a saved choice is never replaced by ""
            assert config.GPT_MODEL == "gpt-6.2-sol"

    def test_put_env_maps_a_retired_model_to_the_recommended_one(self, client):
        with patch("api.set_key") as set_key, patch("importlib.reload"), patch("dotenv.load_dotenv"), \
                patch.object(config, "CLAUDE_MODEL", "claude-opus-5-5"):
            client.put("/api/settings/env", json={**ENV_BODY, "CLAUDE_MODEL": "claude-3-opus-20240229"})
        saved = {c.args[1]: c.args[2] for c in set_key.call_args_list}
        assert saved["CLAUDE_MODEL"] == config.RECOMMENDED_MODELS["CLAUDE_MODEL"]

    def test_env_example_leaves_the_models_unset(self):
        lines = (config.BASE_DIR / ".env.example").read_text(encoding="utf-8").splitlines()
        for key in ("CLAUDE_MODEL", "GEMINI_MODEL", "GPT_MODEL"):
            assert f"{key}=" in lines, key


class TestAiSetupProblem:
    def test_names_the_missing_key(self):
        with patch.object(config, "AI_PROVIDER", "gemini"), patch.object(config, "GOOGLE_API_KEY", ""), \
                patch.object(config, "OPENAI_API_KEY", ""), patch.object(config, "anthropic_available", return_value=False):
            assert "Google (Gemini) has no API key" in ai_client.ai_setup_problem()
            assert ai_client.ai_setup_problem("ollama") == ""

    def test_nothing_missing_with_a_key(self):
        with patch.object(config, "OPENAI_API_KEY", "sk-real"):
            assert ai_client.ai_setup_problem() == ""

    def test_tailor_says_what_is_missing(self, client, tmp_path):
        resume = tmp_path / "resume.json"
        resume.write_text('{"contact": {"name": "A"}}', encoding="utf-8")
        job_id = make_job()
        with patch("api.MASTER_RESUME_PATH", resume), \
                patch("api.call_ai_json", side_effect=RuntimeError("No AI provider is configured.")), \
                patch.object(ai_client, "ai_setup_problem", return_value="No AI provider is set up: add a key."):
            r = client.post(f"/api/jobs/{job_id}/tailor")
        assert r.status_code == 400 and "add a key" in r.json()["detail"]


# --- 2. Cost guide ---------------------------------------------------------------


class TestCostGuide:
    def test_actions_use_the_real_job_count_and_prices(self, client):
        for _ in range(3):
            make_job()
        make_job(description_raw="short")   # counted, but never sent to AI
        data = client.get("/api/settings/cost-guide", params={"model": "claude-sonnet-5-5"}).json()
        assert data["model"] == "claude-sonnet-5-5" and data["provider"] == "anthropic"
        assert data["priced"] and data["price_per_mtok"] == {"input": 2.0, "output": 10.0}
        ids = [a["id"] for a in data["actions"]]
        assert ids == ["score_job", "tailor", "cover_letter", "interview_practice", "insights", "rescore_all", "ai_risk"]
        by_id = {a["id"]: a for a in data["actions"]}
        assert by_id["rescore_all"]["label"] == "Re-score all 4 jobs"
        assert by_id["rescore_all"]["calls"] == 3
        assert by_id["interview_practice"]["calls"] == 7
        for action in data["actions"]:
            assert action["input_tokens"] > 0 and action["output_tokens"] > 0
            expected = round((action["input_tokens"] * 2 + action["output_tokens"] * 10) / 1_000_000, 4)
            assert action["cost_usd"] == expected
        assert "estimate" in data["note"].lower()

    def test_score_one_job_matches_the_role_fit_prompt(self, client):
        make_job()
        data = client.get("/api/settings/cost-guide", params={"model": "gpt-6-luna"}).json()
        chars = len(scorer.build_role_fit_prompt({}, LONG_JD, [])) + len(scorer.ROLE_FIT_SYSTEM)
        score = data["actions"][0]
        assert score["input_tokens"] == chars // 4      # 4 characters per token outside Claude
        assert score["output_tokens"] == 400
        assert data["price_per_mtok"] == {"input": 0.10, "output": 0.50}

    def test_without_jobs_a_typical_posting_is_used(self, client):
        data = client.get("/api/settings/cost-guide", params={"model": "gemini-4-hydrogen"}).json()
        assert data["jobs"] == 0 and data["actions"][0]["input_tokens"] > 500
        assert data["actions"][5]["label"] == "Re-score all 0 jobs" and data["actions"][5]["cost_usd"] == 0

    def test_usage_counts_the_last_30_days_and_prices_the_month(self, client):
        ai = {"role_fit": {"score": 80, "ai_scored": True}}
        recent = make_job(score_breakdown=ai)
        make_job(score_breakdown={"role_fit": {"score": 50, "ai_scored": False}})  # no AI call
        old = make_job(score_breakdown=ai)
        demo = make_job(score_breakdown=ai, source="demo_seed")  # the demo seeder never calls AI
        with db.get_db() as conn:
            conn.execute("UPDATE jobs SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", (old,))
        db.log_activity(recent, "tailored", "Resume tailored")
        db.log_activity(recent, "scored", "Re-scored: 71")
        db.log_activity(recent, "scored", "Re-scored with intel: 72")  # no AI: not counted
        db.log_activity(demo, "tailored", "Resume tailored")            # a demo job: not counted
        data = client.get("/api/settings/cost-guide", params={"model": "claude-sonnet-5-5", "practice": 2}).json()
        usage = data["usage"]
        assert usage["days"] == 30
        assert usage["counts"] == {"score_job": 2, "tailor": 1, "cover_letter": 0, "ai_risk": 0, "interview_practice": 2}
        by_id = {a["id"]: a["cost_usd"] for a in data["actions"]}
        expected = 2 * by_id["score_job"] + by_id["tailor"] + 2 * by_id["interview_practice"]
        assert usage["cost_usd"] == pytest.approx(expected, abs=1e-4)

    def test_compare_lists_priced_models_cheapest_first(self, client):
        make_job(score_breakdown={"role_fit": {"score": 80, "ai_scored": True}})
        data = client.get("/api/settings/cost-guide", params={"model": "claude-sonnet-5-5"}).json()
        rows = data["compare"]
        monthly = [r["monthly_usd"] for r in rows]
        assert monthly == sorted(monthly)
        current = [r for r in rows if r["current"]]
        assert [r["model"] for r in current] == ["claude-sonnet-5-5"]
        assert {r["model"] for r in rows if r["recommended"]} == set(config.RECOMMENDED_MODELS.values())
        assert "one model per provider" in data["recommendation"]

    @pytest.mark.parametrize("practice", [-1, 1001, "lots"])
    def test_practice_count_is_validated(self, client, practice):
        assert client.get("/api/settings/cost-guide", params={"practice": practice}).status_code == 422

    def test_model_without_price_data(self, client):
        with patch.dict(ai_client.PRICES_PER_MTOK, clear=True):
            data = client.get("/api/settings/cost-guide", params={"model": "claude-opus-5-5"}).json()
        assert data["priced"] is False and data["price_per_mtok"] is None
        assert all(a["cost_usd"] is None for a in data["actions"])

    def test_unknown_model_is_refused(self, client):
        assert client.get("/api/settings/cost-guide", params={"model": "gpt-2"}).status_code == 422

    def test_defaults_to_the_active_model(self, client):
        with patch("api.ai_client.active_model", return_value=("anthropic", "claude-haiku-5-5")):
            data = client.get("/api/settings/cost-guide").json()
        assert data["model"] == "claude-haiku-5-5" and data["ready"] is True

    def test_without_a_provider_shows_the_recommended_model(self, client):
        with patch("api.ai_client.active_model", return_value=("", "")), patch.object(config, "AI_PROVIDER", "openai"):
            data = client.get("/api/settings/cost-guide").json()
        assert data["ready"] is False
        assert data["model"] == config.RECOMMENDED_MODELS["GPT_MODEL"]

    def test_an_unchosen_ollama_is_not_set_up(self, client):
        # No key and Gemini chosen: Ollama is never a fallback (F101), so nothing is set up.
        with patch.object(config, "ANTHROPIC_API_KEY", ""), patch.object(config, "GOOGLE_API_KEY", ""), \
                patch.object(config, "OPENAI_API_KEY", ""), patch.object(config, "ANTHROPIC_AUTH", "api_key"), \
                patch.object(config, "AI_PROVIDER", "gemini"):
            data = client.get("/api/settings/cost-guide").json()
        assert data["ready"] is False and data["local"] is False
        assert data["model"] == config.RECOMMENDED_MODELS["GEMINI_MODEL"] and data["priced"] is True

    def test_ollama_is_local(self, client):
        with patch("api.ai_client.active_model", return_value=("ollama", "llama3.1")), \
                patch.object(config, "AI_PROVIDER", "ollama"):
            data = client.get("/api/settings/cost-guide").json()
        assert data["local"] is True and data["priced"] is False

    def test_claude_bills_thinking_as_output(self):
        sizes = cost_guide.PromptSizes(3000, 0, 1, 1, 3000, 9000, 6000, 5000, 4000, 2000)
        claude = cost_guide.build_guide("anthropic", "claude-sonnet-5-5", sizes)
        gpt = cost_guide.build_guide("openai", "gpt-6-luna", sizes)
        assert claude["actions"][0]["output_tokens"] == 900 and gpt["actions"][0]["output_tokens"] == 400
        assert claude["actions"][0]["input_tokens"] == 1000 and gpt["actions"][0]["input_tokens"] == 750

    def test_published_price_change_applies_from_its_date(self):
        assert ai_client.price_per_mtok("gemini-3.8-flash", date(2026, 12, 31)) == (0.75, 3.75)
        assert ai_client.price_per_mtok("gemini-3.8-flash", date(2027, 1, 1)) == (1.50, 7.50)
        assert ai_client.price_per_mtok("not-a-model") is None

    def test_every_menu_model_has_a_price(self):
        for options in config.MODEL_OPTIONS.values():
            for model in options:
                assert ai_client.price_per_mtok(model) is not None, model


# --- 3. Testing a key before saving it ----------------------------------------------------

TYPED = "sk-ant-api03-TYPEDsecretVALUE-1234567890wxyz"


def _assert_not_leaked(response_text: str, caplog) -> None:
    assert TYPED not in response_text
    assert TYPED[-4:] not in response_text
    for record in caplog.records:
        assert TYPED not in record.getMessage()


class TestTypedKey:
    def test_typed_anthropic_key_is_used_once_and_not_kept(self, client, caplog):
        caplog.set_level(logging.DEBUG)
        provider = ai_client.get_provider("anthropic")
        cached = provider._client
        fake_client = MagicMock()
        fake_client.beta.messages.create.return_value = MagicMock(
            stop_reason="end_turn", content=[MagicMock(type="text", text="OK")])
        with patch("modules.ai_client.Anthropic", return_value=fake_client) as anthropic_cls, \
                patch("api.set_key") as set_key, patch.object(config, "ANTHROPIC_API_KEY", ""):
            r = client.post("/api/settings/test-key", json={"provider": "anthropic", "key": TYPED})
            assert config.ANTHROPIC_API_KEY == ""            # not put in config
        assert r.json()["status"] == "ok"
        assert anthropic_cls.call_args.kwargs["api_key"] == TYPED
        set_key.assert_not_called()                           # not written to .env
        assert provider._client is cached                     # not cached on the provider
        _assert_not_leaked(r.text, caplog)

    def test_provider_error_echoing_the_key_is_redacted(self, client, caplog):
        caplog.set_level(logging.DEBUG)
        masked = f"{TYPED[:7]}****{TYPED[-4:]}"
        fake_client = MagicMock()
        fake_client.beta.messages.create.side_effect = RuntimeError(
            f"401 Incorrect API key provided: {masked}. Full: {TYPED}")
        with patch("modules.ai_client.Anthropic", return_value=fake_client), patch("api.set_key") as set_key:
            r = client.post("/api/settings/test-key", json={"provider": "anthropic", "key": TYPED})
        body = r.json()
        assert body["status"] == "error" and "Incorrect API key" in body["message"]
        assert "[key hidden]" in body["message"] and masked not in body["message"]
        set_key.assert_not_called()
        _assert_not_leaked(r.text, caplog)

    def test_typed_openai_and_gemini_keys(self, client, caplog):
        caplog.set_level(logging.DEBUG)
        reply = MagicMock()
        reply.choices = [MagicMock(message=MagicMock(content="OK"))]
        gemini_client = MagicMock()
        gemini_client.models.generate_content.return_value = MagicMock(text="OK")
        with patch.object(ai_client.openai, "OpenAI") as openai_cls, \
                patch.object(ai_client.GeminiProvider, "_new_client", return_value=gemini_client) as new_client, \
                patch("api.set_key") as set_key:
            openai_cls.return_value.chat.completions.create.return_value = reply
            a = client.post("/api/settings/test-key", json={"provider": "openai", "key": TYPED, "model": "gpt-6.2-sol"})
            b = client.post("/api/settings/test-key", json={"provider": "gemini", "key": TYPED})
        assert a.json() == {"status": "ok", "message": "gpt-6.2-sol responded: OK"}
        assert openai_cls.call_args.kwargs["api_key"] == TYPED
        assert openai_cls.return_value.chat.completions.create.call_args.kwargs["model"] == "gpt-6.2-sol"
        assert b.json()["status"] == "ok" and new_client.call_args.args[0] == TYPED
        set_key.assert_not_called()
        _assert_not_leaked(a.text + b.text, caplog)

    @pytest.mark.parametrize("provider", ["brave", "serper", "tavily", "firecrawl"])
    def test_typed_search_and_firecrawl_keys(self, client, caplog, provider):
        caplog.set_level(logging.DEBUG)
        rejected = MagicMock(status_code=401, text=f'{{"error": "bad key {TYPED}"}}')
        with patch("httpx.get", return_value=rejected) as get, patch("httpx.post", return_value=rejected) as post, \
                patch("api.set_key") as set_key, \
                patch.object(config, "BRAVE_API_KEY", "saved"), patch.object(config, "SERPER_API_KEY", "saved"), \
                patch.object(config, "TAVILY_API_KEY", "saved"), patch.object(config, "FIRECRAWL_API_KEY", "saved"):
            r = client.post("/api/settings/test-key", json={"provider": provider, "key": TYPED})
            assert config.BRAVE_API_KEY == "saved" and config.FIRECRAWL_API_KEY == "saved"
        call = (get if get.called else post).call_args
        sent = str(call.kwargs.get("headers")) + str(call.kwargs.get("json"))
        assert TYPED in sent and "saved" not in sent           # the typed key went to the provider
        assert r.json()["status"] == "error" and "HTTP 401" in r.json()["message"]
        set_key.assert_not_called()
        _assert_not_leaked(r.text, caplog)

    def test_masked_value_tests_the_saved_key(self, client):
        ok = MagicMock(status_code=200, text="{}")
        with patch("httpx.get", return_value=ok) as get, patch.object(config, "FIRECRAWL_API_KEY", "fc-saved"):
            r = client.post("/api/settings/test-key", json={"provider": "firecrawl", "key": f"fc-s{api._MASK}aved"})
        assert r.json()["status"] == "ok"
        assert get.call_args.kwargs["headers"]["Authorization"] == "Bearer fc-saved"

    def test_placeholder_and_oversized_keys_are_refused_without_a_call(self, client):
        with patch("httpx.get") as get, patch("modules.ai_client.Anthropic") as anthropic_cls:
            a = client.post("/api/settings/test-key", json={"provider": "firecrawl", "key": "your-key-here"}).json()
            long_key = "x" * 600
            b = client.post("/api/settings/test-key", json={"provider": "anthropic", "key": long_key})
        assert a["status"] == "error" and "placeholder" in a["message"]
        assert b.json()["status"] == "error" and long_key not in b.text
        get.assert_not_called()
        anthropic_cls.assert_not_called()

    def test_redaction_helper(self):
        text = f"bad key {TYPED}; also sk-ant****wxyz and {TYPED[:9]}…"
        out = api._redact_secret(text, TYPED)
        assert TYPED not in out and "wxyz" not in out and TYPED[:9] not in out
        assert api._redact_secret("plain", "") == "plain"


# --- 4. Documents ---------------------------------------------------------------------


class TestDocuments:
    def test_lists_existing_documents_with_dates_and_text(self, client, tmp_path):
        import docx
        letter = tmp_path / "cover.docx"
        document = docx.Document()
        document.add_paragraph("Dear team,")
        document.add_paragraph("I would like to join.")
        document.save(str(letter))
        resume = tmp_path / "resume.docx"
        resume.write_bytes(b"PK fake")
        job_id = make_job(tailored_resume_path=str(resume), cover_letter_path=str(letter))
        docs = client.get(f"/api/jobs/{job_id}/documents").json()["documents"]
        assert [d["kind"] for d in docs] == ["resume", "cover_letter"]
        assert docs[0]["download"] == f"/api/jobs/{job_id}/ats-resume.docx" and "text" not in docs[0]
        assert docs[1]["download"] == f"/api/jobs/{job_id}/cover-letter.docx"
        assert docs[1]["text"] == "Dear team,\n\nI would like to join."
        assert docs[0]["generated_at"].endswith("Z")

    def test_missing_files_are_left_out(self, client, tmp_path):
        job_id = make_job(tailored_resume_path=str(tmp_path / "gone.docx"))
        assert client.get(f"/api/jobs/{job_id}/documents").json() == {"documents": []}
        assert client.get("/api/jobs/999999/documents").status_code == 404


# --- 5. Automatic AI exposure for new top matches -------------------------------------------


def _ai_scores(fit):
    return {
        "score_total": 70.0, "score_role_fit": fit, "score_remote": 100.0, "score_company": 50.0, "score_comp": 50.0,
        "score_breakdown": {"role_fit": {"score": fit, "ai_scored": True, "rationale": "ok"}},
    }


class TestAutoAiExposure:
    def test_off_by_default(self, client):
        job_id = make_job(role_fit=40)
        assert config.AUTO_AI_EXPOSURE is False
        with patch("api.score_job", return_value=_ai_scores(85)), \
                patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            assert client.post(f"/api/jobs/{job_id}/rescore").status_code == 200
            ai_risk_auto.wait()
        ai.assert_not_called()
        assert db.get_job(job_id)["ai_risk"] is None

    def test_get_and_put_the_setting(self, client):
        with patch("os.getenv", side_effect=lambda k, d="": {"AUTO_AI_EXPOSURE": "true"}.get(k, d)):
            assert client.get("/api/settings/env").json()["AUTO_AI_EXPOSURE"] == "true"
        assert client.get("/api/settings/env").json()["AUTO_AI_EXPOSURE"] in ("true", "false")
        with patch("api.set_key") as set_key, patch("importlib.reload"), patch("dotenv.load_dotenv"):
            assert client.put("/api/settings/env", json={**ENV_BODY, "AUTO_AI_EXPOSURE": "true"}).status_code == 200
            assert config.AUTO_AI_EXPOSURE is True
            saved = {c.args[1]: c.args[2] for c in set_key.call_args_list}
            assert saved["AUTO_AI_EXPOSURE"] == "true"
            set_key.reset_mock()
            # An older client that does not send the setting leaves it as it is.
            client.put("/api/settings/env", json=ENV_BODY)
            assert "AUTO_AI_EXPOSURE" not in {c.args[1] for c in set_key.call_args_list}
            assert client.put("/api/settings/env", json={**ENV_BODY, "AUTO_AI_EXPOSURE": "yes"}).status_code == 422

    def test_new_top_match_is_estimated_once(self, client):
        job_id = make_job(role_fit=40)
        with patch.object(config, "AUTO_AI_EXPOSURE", True), \
                patch("api.score_job", return_value=_ai_scores(85)), \
                patch.object(ai_risk.ai_client, "call_ai_json", return_value=dict(RISK_REPLY)) as ai:
            client.post(f"/api/jobs/{job_id}/rescore")
            ai_risk_auto.wait()
            client.post(f"/api/jobs/{job_id}/rescore")     # has an estimate now: never re-run
            ai_risk_auto.wait()
        assert ai.call_count == 1
        assert db.get_job(job_id)["ai_risk"]["level"] == "medium"
        actions = [a["details"] for a in db.get_activity_log(job_id=job_id)]
        assert any("estimated automatically" in d for d in actions)

    def test_only_real_top_matches_without_an_estimate(self):
        low = make_job(role_fit=69)
        done = make_job(role_fit=90, ai_risk=dict(RISK_REPLY, estimated_at="2026-01-01T00:00:00Z", model="m"))
        placeholder = make_job(role_fit=90, score_breakdown={"role_fit": {"score": 90, "ai_scored": False}})
        short = make_job(role_fit=90, description_raw="short")
        archived = make_job(role_fit=95)
        db.update_job(archived, archived=True)
        with patch.object(config, "AUTO_AI_EXPOSURE", True), patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            assert ai_risk_auto.queue([low, done, placeholder, short, archived, None]) == 0
            ai_risk_auto.wait()
        ai.assert_not_called()

    def test_single_flight_one_call_at_a_time(self):
        ids = [make_job(role_fit=90) for _ in range(4)]
        running = {"now": 0, "max": 0}
        guard = threading.Lock()

        def slow_reply(*_a, **_k):
            with guard:
                running["now"] += 1
                running["max"] = max(running["max"], running["now"])
            time.sleep(0.02)
            with guard:
                running["now"] -= 1
            return dict(RISK_REPLY)

        with patch.object(config, "AUTO_AI_EXPOSURE", True), \
                patch.object(ai_risk.ai_client, "call_ai_json", side_effect=slow_reply) as ai:
            assert ai_risk_auto.queue(ids[:2]) == 2
            assert ai_risk_auto.queue(ids) == 2          # the first two are already queued
            ai_risk_auto.wait()
        assert ai.call_count == 4 and running["max"] == 1
        assert all(db.get_job(i)["ai_risk"] for i in ids)

    def test_a_failure_is_not_retried(self):
        job_id = make_job(role_fit=90)
        with patch.object(config, "AUTO_AI_EXPOSURE", True), \
                patch.object(ai_risk.ai_client, "call_ai_json", side_effect=RuntimeError("down")) as ai:
            ai_risk_auto.queue([job_id])
            ai_risk_auto.wait()
            ai_risk_auto.queue([job_id])
            ai_risk_auto.wait()
        assert ai.call_count == 1 and db.get_job(job_id)["ai_risk"] is None

    def test_bulk_run_and_auto_never_estimate_the_same_job_together(self):
        job_id = make_job(role_fit=90)
        assert ai_risk_auto.claim(job_id)
        assert not ai_risk_auto.claim(job_id)
        with patch.object(config, "AUTO_AI_EXPOSURE", True), patch.object(ai_risk.ai_client, "call_ai_json") as ai:
            ai_risk_auto.queue([job_id])
            ai_risk_auto.wait()
        ai.assert_not_called()   # the other run holds it
        ai_risk_auto.release(job_id)
        assert ai_risk_auto.claim(job_id)
        ai_risk_auto.release(job_id)
