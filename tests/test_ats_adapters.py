"""Tests for modules/ats_adapters.py — Greenhouse, Ashby, Lever, Workday."""
from unittest.mock import MagicMock, patch

from modules.ats_adapters import (
    get_adapter,
    list_adapters,
)


def _fake_response(payload):
    """Build a fake httpx response that returns ``payload`` from .json()."""
    resp = MagicMock()
    resp.raise_for_status.return_value = None
    resp.json.return_value = payload
    return resp


class TestRegistry:
    def test_all_adapters_registered(self):
        names = set(list_adapters())
        assert {"greenhouse", "ashby", "lever", "workday"} <= names

    def test_unknown_adapter_is_none(self):
        assert get_adapter("does-not-exist") is None


class TestGreenhouseAdapter:
    def test_parses_jobs(self):
        payload = {
            "jobs": [
                {
                    "title": "Senior Security Engineer",
                    "location": {"name": "Remote - US"},
                    "absolute_url": "https://boards.greenhouse.io/acme/jobs/1",
                    "content": "<p>Do detection &amp; response work.</p>",
                }
            ]
        }
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("greenhouse").fetch_jobs(
                "https://boards-api.greenhouse.io/v1/boards/acme/jobs", "Acme"
            )
        assert len(jobs) == 1
        job = jobs[0]
        assert job["title"] == "Senior Security Engineer"
        assert job["company"] == "Acme"
        assert job["remote_policy"] == "remote"
        assert job["url"] == "https://boards.greenhouse.io/acme/jobs/1"
        assert "detection" in job["description_raw"]

    def test_404_returns_empty(self):
        resp = MagicMock()
        resp.raise_for_status.side_effect = Exception("404 Not Found")
        with patch("modules.ats_adapters.httpx.get", return_value=resp):
            jobs = get_adapter("greenhouse").fetch_jobs(
                "https://boards-api.greenhouse.io/v1/boards/nope404/jobs", "Nope"
            )
        assert jobs == []


class TestAshbyAdapter:
    def test_parses_jobs(self):
        payload = {
            "jobs": [
                {
                    "title": "Staff Engineer",
                    "location": "Remote",
                    "isRemote": True,
                    "jobUrl": "https://jobs.ashbyhq.com/acme/1",
                    "descriptionHtml": "<p>Build platform tooling.</p>",
                }
            ]
        }
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("ashby").fetch_jobs("https://api.ashbyhq.com/x", "Acme")
        assert len(jobs) == 1
        job = jobs[0]
        assert job["title"] == "Staff Engineer"
        assert job["remote_policy"] == "remote"
        assert job["url"] == "https://jobs.ashbyhq.com/acme/1"
        assert "platform" in job["description_raw"]

    def test_error_returns_empty(self):
        resp = MagicMock()
        resp.raise_for_status.side_effect = Exception("boom")
        with patch("modules.ats_adapters.httpx.get", return_value=resp):
            assert get_adapter("ashby").fetch_jobs("https://api.ashbyhq.com/x", "Acme") == []


class TestLeverAdapter:
    def test_parses_jobs(self):
        # Lever returns a top-level JSON array
        payload = [
            {
                "text": "Principal Engineer",
                "hostedUrl": "https://jobs.lever.co/acme/1",
                "categories": {"location": "Remote", "commitment": "Full-time Remote"},
                "description": "<p>Lead the platform team.</p>",
            }
        ]
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("lever").fetch_jobs("https://api.lever.co/v0/postings/acme", "Acme")
        assert len(jobs) == 1
        job = jobs[0]
        assert job["title"] == "Principal Engineer"
        assert job["remote_policy"] == "remote"
        assert job["url"] == "https://jobs.lever.co/acme/1"
        assert "platform" in job["description_raw"]

    def test_error_returns_empty(self):
        resp = MagicMock()
        resp.raise_for_status.side_effect = Exception("boom")
        with patch("modules.ats_adapters.httpx.get", return_value=resp):
            assert get_adapter("lever").fetch_jobs("https://api.lever.co/v0/postings/acme", "Acme") == []

    def test_list_form_categories_does_not_crash(self):
        # Regression: some Lever boards return `categories` as a list, and the
        # adapter used to call categories.get("commitment") unconditionally.
        payload = [
            {
                "text": "Staff Engineer",
                "hostedUrl": "https://jobs.lever.co/acme/2",
                "categories": [
                    {"location": "Remote - US"},
                    {"commitment": "Full-time Remote"},
                ],
                "description": "Own the platform.",
            }
        ]
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("lever").fetch_jobs("https://api.lever.co/v0/postings/acme", "Acme")
        assert len(jobs) == 1
        assert jobs[0]["location"] == "Remote - US"
        assert jobs[0]["remote_policy"] == "remote"


class TestWorkdayAdapter:
    def test_parses_jobs(self):
        payload = {
            "jobPostings": [
                {
                    "title": "Lead DFIR Analyst",
                    "locationsText": "Remote, USA",
                    "externalUrlPath": "https://acme.wd1.myworkdayjobs.com/job/123",
                    "jobDescription": "Analyze incidents and hunt threats.",
                }
            ]
        }
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("workday").fetch_jobs("https://acme.wd1.myworkdayjobs.com/jobs", "Acme")
        assert len(jobs) == 1
        job = jobs[0]
        assert job["title"] == "Lead DFIR Analyst"
        assert job["url"] == "https://acme.wd1.myworkdayjobs.com/job/123"
        assert "incidents" in job["description_raw"]

    def test_error_returns_empty(self):
        resp = MagicMock()
        resp.raise_for_status.side_effect = Exception("boom")
        with patch("modules.ats_adapters.httpx.get", return_value=resp):
            assert get_adapter("workday").fetch_jobs("https://acme.wd1.myworkdayjobs.com/jobs", "Acme") == []

    def test_relative_external_url_is_resolved(self):
        payload = {
            "jobPostings": [
                {"title": "Engineer", "externalUrlPath": "/en-US/careers/job/abc",
                 "jobDescription": "Build."}
            ]
        }
        api = "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/External/jobs"
        with patch("modules.ats_adapters.httpx.get", return_value=_fake_response(payload)):
            jobs = get_adapter("workday").fetch_jobs(api, "Acme")
        assert jobs[0]["url"] == "https://acme.wd1.myworkdayjobs.com/en-US/careers/job/abc"

    def test_pagination_follows_total(self):
        page0 = _fake_response({
            "total": 3,
            "jobPostings": [
                {"title": "A", "externalUrlPath": "https://x/1"},
                {"title": "B", "externalUrlPath": "https://x/2"},
            ],
        })
        page1 = _fake_response({
            "total": 3,
            "jobPostings": [{"title": "C", "externalUrlPath": "https://x/3"}],
        })
        with patch("modules.ats_adapters.httpx.get", side_effect=[page0, page1]) as mock_get:
            jobs = get_adapter("workday").fetch_jobs("https://acme.wd1.myworkdayjobs.com/jobs", "Acme")
        assert [j["title"] for j in jobs] == ["A", "B", "C"]
        assert mock_get.call_count == 2  # stopped once offset reached total
