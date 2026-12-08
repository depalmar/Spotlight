"""Tests for doctor.py — the preflight check."""
import json
from unittest.mock import patch

import config
import doctor


class TestChecks:
    def test_python_is_ok(self):
        assert doctor.check_python()[0] == "ok"

    def test_ai_provider_fails_with_no_keys(self):
        with patch.object(config, "ANTHROPIC_API_KEY", ""), \
             patch.object(config, "GOOGLE_API_KEY", ""), \
             patch.object(config, "OPENAI_API_KEY", ""):
            assert doctor.check_ai_provider()[0] == "fail"

    def test_ai_provider_ok_with_one_key(self):
        with patch.object(config, "ANTHROPIC_API_KEY", "sk-ant-x"), \
             patch.object(config, "GOOGLE_API_KEY", ""), \
             patch.object(config, "OPENAI_API_KEY", ""):
            level, msg = doctor.check_ai_provider()
        assert level == "ok"
        assert "anthropic" in msg

    def test_provider_match_warns_on_mismatch(self):
        with patch.object(config, "AI_PROVIDER", "anthropic"), \
             patch.object(config, "ANTHROPIC_API_KEY", ""), \
             patch.object(config, "GOOGLE_API_KEY", "g-key"), \
             patch.object(config, "OPENAI_API_KEY", ""):
            level, msg = doctor.check_provider_match()
        assert level == "warn"
        assert "gemini" in msg

    def test_search_ok_when_key_set(self):
        with patch.object(config, "SEARCH_PROVIDER", "tavily"), \
             patch.object(config, "TAVILY_API_KEY", "tvly-x"):
            assert doctor.check_search()[0] == "ok"

    def test_search_warns_without_key(self):
        with patch.object(config, "SEARCH_PROVIDER", "brave"), \
             patch.object(config, "BRAVE_API_KEY", ""):
            assert doctor.check_search()[0] == "warn"

    def test_master_resume_missing_is_warn(self, tmp_path):
        with patch.object(config, "MASTER_RESUME_PATH", tmp_path / "nope.json"):
            assert doctor.check_master_resume()[0] == "warn"

    def test_master_resume_valid_is_ok(self, tmp_path):
        p = tmp_path / "mr.json"
        p.write_text(json.dumps({"contact": {}, "experience": []}))
        with patch.object(config, "MASTER_RESUME_PATH", p):
            assert doctor.check_master_resume()[0] == "ok"


class TestMain:
    def test_returns_1_without_ai_key(self, capsys):
        with patch.object(config, "ANTHROPIC_API_KEY", ""), \
             patch.object(config, "GOOGLE_API_KEY", ""), \
             patch.object(config, "OPENAI_API_KEY", ""):
            code = doctor.main()
        assert code == 1
        assert "FAIL" in capsys.readouterr().out

    def test_returns_0_when_ai_key_present(self):
        with patch.object(config, "ANTHROPIC_API_KEY", "sk-ant-x"), \
             patch.object(config, "GOOGLE_API_KEY", ""), \
             patch.object(config, "OPENAI_API_KEY", ""), \
             patch.object(config, "AI_PROVIDER", "anthropic"):
            assert doctor.main() == 0
