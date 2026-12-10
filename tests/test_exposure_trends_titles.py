"""AI exposure trends (modules/insights) and Career path's "Add a target title"."""
import json
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from modules import insights


def _job(title, likelihood, level, when="2026-12-01T10:00:00Z"):
    return {"title": title, "ai_risk": {
        "level": level, "likelihood": likelihood, "reasons": ["Routine work.", "Needs judgment."],
        "estimated_at": when, "model": "m",
    }}


class TestRoleFamily:
    @pytest.mark.parametrize("title, family", [
        ("Engineering Manager, Agent Runtime", "Engineering management"),
        ("Staff+ Software Engineer, Cybersecurity Products", "Security"),
        ("Security Engineer, Detection & Response", "Security"),
        ("Staff Software Engineer, Multi-Agent Systems", "AI and machine learning"),
        ("Senior Data Engineer", "Data"),
        ("Site Reliability Engineer", "Infrastructure and platform"),
        ("Senior Frontend Engineer", "Product and front end"),
        ("Software Engineer", "Software engineering"),
        ("Technical Writer", "Other roles"),
        (None, "Other roles"),
    ])
    def test_titles_map_to_a_kind_of_role(self, title, family):
        assert insights.role_family(title) == family


class TestExposureTrends:
    def test_by_role_needs_two_estimates_and_by_month_needs_two_months(self):
        jobs = [
            _job("Security Engineer", 20, "low", "2026-11-03T10:00:00Z"),
            _job("Detection Engineer", 40, "medium"),
            _job("Data Engineer", 70, "high"),          # alone in its family: not shown
            {"title": "Not estimated"},
        ]
        out = insights.ai_risk_summary(jobs)
        assert out["estimated"] == 3 and out["low"] == 1 and out["medium"] == 1 and out["high"] == 1
        assert out["by_role"] == [{"family": "Security", "count": 2, "avg_likelihood": 30, "low": 1, "medium": 1, "high": 0}]
        assert out["by_month"] == [
            {"month": "2026-11", "count": 1, "avg_likelihood": 20},
            {"month": "2026-12", "count": 2, "avg_likelihood": 55},
        ]

    def test_one_month_gives_no_time_trend(self):
        out = insights.ai_risk_summary([_job("Security Engineer", 20, "low"), _job("Security Analyst", 30, "low")])
        assert out["by_month"] == [] and out["by_role"][0]["count"] == 2


@pytest.fixture
def client(tmp_path):
    profile = tmp_path / "profile.json"
    profile.write_text(json.dumps({"target_titles": ["Staff Engineer"], "core_skills": ["Python"]}), encoding="utf-8")
    with patch("api.API_SECRET", ""), patch("api.CANDIDATE_PROFILE_PATH", profile):
        from api import app
        yield TestClient(app), profile


class TestAddTargetTitle:
    def test_adds_once_and_keeps_the_rest_of_the_profile(self, client):
        c, profile = client
        res = c.post("/api/settings/profile/target-titles", json={"title": "  Principal   Engineer "})
        assert res.status_code == 200
        assert res.json() == {"status": "ok", "title": "Principal Engineer", "target_titles": ["Staff Engineer", "Principal Engineer"]}
        again = c.post("/api/settings/profile/target-titles", json={"title": "principal engineer"}).json()
        assert again["title"] == "Principal Engineer" and again["target_titles"] == ["Staff Engineer", "Principal Engineer"]
        saved = json.loads(profile.read_text(encoding="utf-8"))
        assert saved["core_skills"] == ["Python"] and saved["target_titles"] == ["Staff Engineer", "Principal Engineer"]

    @pytest.mark.parametrize("title", ["", "https://evil.example", "Engineer ${HOME}", "<b>Lead</b>", "x" * 81])
    def test_refuses_links_symbols_and_long_titles(self, client, title):
        c, profile = client
        assert c.post("/api/settings/profile/target-titles", json={"title": title}).status_code == 422
        assert json.loads(profile.read_text(encoding="utf-8"))["target_titles"] == ["Staff Engineer"]

    def test_stops_at_twenty_titles(self, client):
        c, profile = client
        profile.write_text(json.dumps({"target_titles": [f"Title {i}" for i in range(20)]}), encoding="utf-8")
        assert c.post("/api/settings/profile/target-titles", json={"title": "One more"}).status_code == 422
