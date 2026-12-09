"""Shared pytest fixtures."""
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

_job_counter = 0


@pytest.fixture(autouse=True)
def tmp_db(tmp_path):
    """Use a temporary database for every test."""
    db_path = tmp_path / "test.db"
    # Generated files (tailored resumes, tailoring_<id>.json) must never land in
    # the real output/ folder, where they could overwrite a user's saved work.
    with patch("db.DB_PATH", db_path), patch("api.OUTPUT_DIR", tmp_path / "output"):
        import db
        db._initialized = False
        db.ensure_initialized()
        yield db_path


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
