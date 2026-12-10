"""Tests for modules/poller.py — regression coverage for the enrich-the-right-job bug."""
import json
from unittest.mock import patch

import config
import db
from modules import poller


def test_poll_enriches_newly_created_job(tmp_db):
    """_poll_all must enrich the job it just created, not the oldest row.

    Regression: previously used db.get_all_jobs()[-1] (oldest, since the list is
    ordered created_at DESC), so polling enriched/re-scored the wrong job.
    """
    # Seed an older job first — the buggy [-1] index would pick THIS one.
    old_id = db.create_job(title="Old Engineer", company="OldCo", url="https://old.example/1")

    fake_job = {
        "title": "Senior Security Engineer",
        "company": "NewCo",
        "url": "https://new.example/2",
        "remote_policy": "remote",
        "description_summary": "Detection and response role.",
        "requirements": [],
        "tech_stack": [],
        "salary_min": None,
        "salary_max": None,
    }

    captured = {}

    def fake_enrich(job_id):
        captured["job_id"] = job_id

    with patch.object(config, "BRAVE_API_KEY", "test-key"), \
         patch.object(poller, "_brave_search_shared", return_value=[{"title": "t", "url": "u", "description": "d"}]), \
         patch.object(poller, "_extract_jobs_from_results", return_value=[fake_job]), \
         patch.object(poller, "score_job", return_value={"score_total": 80.0}), \
         patch.object(poller, "_load_search_config", return_value={"direct_career_apis": []}), \
         patch.object(poller, "_enrich_and_rescore", side_effect=fake_enrich), \
         patch.object(poller.time, "sleep"):
        summary = poller._poll_all(["some query"])

    assert summary["added"] == 1
    # The enriched job must be the one we just created (NewCo), not the seeded OldCo row.
    assert "job_id" in captured
    enriched = db.get_job(captured["job_id"])
    assert enriched is not None
    assert enriched["company"] == "NewCo"
    assert captured["job_id"] != old_id


def test_poll_runs_ats_feeds_without_search_key(tmp_db):
    """With no web-search provider configured, web search is skipped but the
    free direct ATS feeds still run (Brave is now optional)."""
    feeds = {"direct_career_apis": [{"company": "Acme", "url": "https://x", "type": "greenhouse"}]}
    with patch.object(config, "SEARCH_PROVIDER", "brave"), \
         patch.object(config, "BRAVE_API_KEY", ""), \
         patch.object(poller, "_load_search_config", return_value=feeds), \
         patch.object(poller, "_brave_search_shared") as web, \
         patch.object(poller, "_poll_career_api", return_value=(2, 1)) as career, \
         patch.object(poller.time, "sleep"):
        summary = poller._poll_all(["a query"])

    web.assert_not_called()       # no provider key -> web search skipped
    career.assert_called_once()   # direct ATS feed still polled
    assert summary["added"] == 2
    assert summary["skipped"] == 1


def test_load_search_config_reads_fresh_not_cached(tmp_path):
    """search_config.json edits must take effect without a restart (no lru_cache)."""
    f = tmp_path / "search_config.json"
    f.write_text(json.dumps({"search_queries": ["a"]}))
    with patch.object(poller, "SEARCH_CONFIG_PATH", f):
        first = poller._load_search_config()
        f.write_text(json.dumps({"search_queries": ["a", "b"]}))
        second = poller._load_search_config()
    assert first["search_queries"] == ["a"]
    assert second["search_queries"] == ["a", "b"]


def test_scheduled_poll_reloads_config_first(tmp_db):
    """The scheduled poller refreshes .env (config.reload) before each cycle."""
    with patch.object(config, "reload") as mock_reload, \
         patch.object(poller, "_poll_all", return_value={"added": 0}) as mock_poll:
        poller._run_scheduled_poll(["q"])
    mock_reload.assert_called_once()
    mock_poll.assert_called_once_with(["q"])


def _search_job(policy, n):
    return {
        "title": f"Engineer {n}", "company": f"Co{n}", "url": f"https://jobs.example/{n}",
        "remote_policy": policy, "location": "Boston, MA", "description_summary": "Role.",
        "requirements": [], "tech_stack": [], "salary_min": None, "salary_max": None,
    }


def _poll_search(results, arrangement):
    with patch.object(config, "BRAVE_API_KEY", "test-key"), \
         patch.object(poller, "work_arrangement", return_value=arrangement), \
         patch.object(poller, "_brave_search_shared", return_value=[{"title": "t", "url": "u", "description": "d"}]), \
         patch.object(poller, "_extract_jobs_from_results", return_value=results), \
         patch.object(poller, "score_job", return_value={"score_total": 80.0}) as score, \
         patch.object(poller, "_load_search_config", return_value={"direct_career_apis": []}), \
         patch.object(poller, "_enrich_and_rescore"), \
         patch.object(poller.time, "sleep"):
        return poller._poll_all(["q"]), score


def test_remote_only_skips_clearly_onsite_search_results(tmp_db):
    results = [_search_job("onsite", 1), _search_job("hybrid", 2), _search_job("remote", 3), _search_job("unknown", 4)]
    summary, score = _poll_search(results, "remote_only")
    assert summary["added"] == 3
    assert summary["skipped"] == 1
    assert score.call_count == 3  # no AI spent on the skipped onsite result
    assert not db.job_exists_by_url("https://jobs.example/1")
    assert db.job_exists_by_url("https://jobs.example/2")


def test_other_arrangements_keep_onsite_results(tmp_db):
    for arrangement in ("remote_or_hybrid", "any"):
        results = [_search_job("onsite", f"{arrangement}-1"), _search_job("remote", f"{arrangement}-2")]
        summary, _ = _poll_search(results, arrangement)
        assert summary["added"] == 2
        assert summary["skipped"] == 0


def test_remote_only_skips_onsite_ats_feed_jobs(tmp_db):
    feed_jobs = [
        {"title": "Senior Software Engineer", "url": "https://boards.example/1", "location": "Austin, TX (On-site)"},
        {"title": "Senior Software Engineer II", "url": "https://boards.example/2", "location": "Remote - US"},
    ]

    class Adapter:
        def fetch_jobs(self, url, company):
            return [dict(j) for j in feed_jobs]

    source = {"company": "Acme", "url": "https://boards.greenhouse.io/acme", "type": "greenhouse"}
    with patch.object(poller, "work_arrangement", return_value="remote_only"), \
         patch.object(poller, "get_adapter", return_value=Adapter()), \
         patch.object(poller, "feed_url_problem", return_value=None), \
         patch.object(poller, "_load_search_config", return_value={}), \
         patch.object(poller, "score_job", return_value={"score_total": 70.0}) as score, \
         patch.object(poller, "_enrich_and_rescore"):
        added, skipped = poller._poll_career_api(source)
    assert (added, skipped) == (1, 1)
    score.assert_called_once()
    assert db.job_exists_by_url("https://boards.example/2")
    assert not db.job_exists_by_url("https://boards.example/1")
