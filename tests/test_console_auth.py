"""Claude Console sign-in (`ant auth login`) detection in config."""
from unittest.mock import patch

import config


def test_profile_name_validation():
    assert config.valid_profile_name("default")
    assert config.valid_profile_name("work-2.dev_x")
    assert not config.valid_profile_name("")
    assert not config.valid_profile_name("../etc")
    assert not config.valid_profile_name("a/b")
    assert not config.valid_profile_name("a\b")


def test_active_profile_and_sign_in_detection(tmp_path, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_CONFIG_DIR", str(tmp_path))
    with patch.object(config, "ANTHROPIC_CONSOLE_PROFILE", ""):
        assert config.console_profile_name() == "default"
        assert not config.console_signed_in()

        (tmp_path / "active_config").write_text("work\n", encoding="utf-8")
        assert config.console_profile_name() == "work"
        (tmp_path / "configs").mkdir()
        (tmp_path / "configs" / "work.json").write_text("{}", encoding="utf-8")
        assert config.console_signed_in()

        # A hostile pointer value falls back to 'default' instead of escaping the dir.
        (tmp_path / "active_config").write_text("../../evil", encoding="utf-8")
        assert config.console_profile_name() == "default"


def test_explicit_profile_wins(tmp_path, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_CONFIG_DIR", str(tmp_path))
    (tmp_path / "active_config").write_text("work", encoding="utf-8")
    with patch.object(config, "ANTHROPIC_CONSOLE_PROFILE", "personal"):
        assert config.console_profile_name() == "personal"


def test_anthropic_available_by_mode():
    with patch.object(config, "ANTHROPIC_AUTH", "api_key"), patch.object(config, "ANTHROPIC_API_KEY", ""):
        assert not config.anthropic_available()
    with patch.object(config, "ANTHROPIC_AUTH", "api_key"), patch.object(config, "ANTHROPIC_API_KEY", "sk-ant-x"):
        assert config.anthropic_available()
    with patch.object(config, "ANTHROPIC_AUTH", "console"), patch.object(config, "console_signed_in", return_value=True):
        assert config.anthropic_available()
