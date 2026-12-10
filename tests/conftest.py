"""Shared pytest fixtures."""
import os
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

# Starlette's TestClient sends "Host: testserver". The API only answers to
# loopback names by default, so the test host is allowed here, through the same
# setting a real deployment uses, before api.py is imported and reads it.
os.environ["SPOTLIGHT_ALLOWED_HOSTS"] = "testserver"
os.environ.pop("SPOTLIGHT_ALLOWED_ORIGINS", None)

_job_counter = 0


@pytest.fixture(autouse=True)
def tmp_db(tmp_path):
    """Use a temporary database for every test."""
    db_path = tmp_path / "test.db"
    # Generated files (tailored resumes, tailoring_<id>.json) must never land in
    # the real output/ folder, where they could overwrite a user's saved work.
    # The ranking config (presets, custom factors) is user configuration too:
    # tests read and write a temp copy, never the real ranking_config.json.
    with patch("db.DB_PATH", db_path), patch("api.OUTPUT_DIR", tmp_path / "output"), \
            patch("config.OUTPUT_DIR", tmp_path / "output"), \
            patch("config.RANKING_CONFIG_PATH", tmp_path / "ranking_config.json"):
        import db
        db._initialized = False
        db.ensure_initialized()
        yield db_path


@pytest.fixture(autouse=True)
def _no_local_address_discovery():
    """The SSRF guard's list of this machine's addresses is environment-specific: empty in tests.

    Tests of the discovery itself call ``net_guard._discover_local_addresses``.
    """
    with patch("modules.net_guard.local_addresses", return_value=frozenset()):
        yield


@pytest.fixture(autouse=True)
def _reset_background_runs():
    """The single-flight guards read module state; start every test with no run in progress."""
    import api
    import api_ranking
    import config
    from modules import ai_risk_auto
    api_ranking._factor_state = {}
    api_ranking._risk_state = {}
    api._rescore_state = {}
    api._last_poll_result = {}
    api._enrich_state = {}
    api._ingest_pending = 0
    api._rate_store.clear()
    ai_risk_auto.reset()
    # Opt-in automatic AI exposure estimates stay off unless a test turns them on.
    with patch.object(config, "AUTO_AI_EXPOSURE", False):
        yield
    ai_risk_auto.reset()


@pytest.fixture
def sample_job():
    """A minimal job dict with a unique URL for each test."""
    global _job_counter
    _job_counter += 1
    return {
        "title": "Senior Software Engineer",
        "company": "TestCorp",
        "url": f"https://example.com/jobs/{_job_counter}",
        "source": "manual",
        "location": "Remote",
        "remote_policy": "remote",
        "description_raw": (
            "We are looking for a senior software engineer with 5+ years "
            "of Python experience. Must know AWS, Docker, and PostgreSQL."
        ),
        "requirements": ["Python", "AWS", "Docker"],
        "tech_stack": ["Python", "AWS", "PostgreSQL"],
        "salary_posted_min": 150000,
        "salary_posted_max": 200000,
    }
