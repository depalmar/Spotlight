"""Tests for config.py — compensation parsing and scoring weights."""
import os

import pytest

import config
from config import _parse_comp


class TestParseComp:
    def test_strips_currency_formatting(self):
        assert _parse_comp("$300,000", 0) == 300000
        assert _parse_comp("250 000", 0) == 250000

    def test_plain_number(self):
        assert _parse_comp("180000", 0) == 180000

    def test_empty_or_none_returns_default(self):
        assert _parse_comp("", 99) == 99
        assert _parse_comp(None, 99) == 99

    def test_non_numeric_returns_default(self):
        assert _parse_comp("competitive", 42) == 42


class TestScoringWeights:
    def test_has_all_four_keys(self):
        assert set(config.SCORING_WEIGHTS) == {"remote", "role_fit", "company", "comp"}

    def test_default_weights_sum_to_100(self):
        # Matches the documented model: remote 40 / role 30 / company 20 / comp 10.
        assert sum(config.SCORING_WEIGHTS.values()) == 100


class TestCompTargets:
    def test_defaults_are_neutral_placeholders(self):
        # Real targets belong in .env; the tracked defaults must not be personal.
        if os.getenv("TARGET_COMP_FLOOR") or os.getenv("TARGET_COMP_CEILING"):
            pytest.skip("comp targets overridden via environment")
        assert config.TARGET_COMP_FLOOR == 100000
        assert config.TARGET_COMP_CEILING == 200000

    def test_ceiling_above_floor(self):
        assert config.TARGET_COMP_CEILING > config.TARGET_COMP_FLOOR


class TestEnvInt:
    """OLLAMA_NUM_CTX / OLLAMA_TIMEOUT: a whole number in range, else the default."""

    @pytest.mark.parametrize("raw, expected", [
        ("900", 900), (" 30 ", 30), ("3600", 3600),
        ("29", 600), ("3601", 600), ("-5", 600), ("1.5", 600), ("abc", 600), ("", 600),
    ])
    def test_range_and_fallback(self, monkeypatch, raw, expected):
        monkeypatch.setenv("SPOTLIGHT_TEST_INT", raw)
        assert config._env_int("SPOTLIGHT_TEST_INT", 600, 30, 3600) == expected

    def test_unset_gives_default(self, monkeypatch):
        monkeypatch.delenv("SPOTLIGHT_TEST_INT", raising=False)
        assert config._env_int("SPOTLIGHT_TEST_INT", 8192, 2048, 131072) == 8192
