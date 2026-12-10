"""Bulk company data: POST /api/jobs/enrich-all and friends."""
import time
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import db


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        import api
        api._enrich_state = {}
        return TestClient(api.app)


def _job(company: str, n: int) -> int:
    return db.create_job(
        title=f"Engineer {n}", company=company, url=f"https://example.com/{company}/{n}",
        source="manual", description_raw="x" * 80, remote_policy="remote",
        score_total=60.0, score_remote=100.0, score_role_fit=40.0, score_company=50.0, score_comp=50.0,
    )


def _wait(client) -> dict:
    for _ in range(100):
        state = client.get("/api/jobs/enrich-all/status").json()
        if state["status"] == "complete":
            return state
        time.sleep(0.05)
    raise AssertionError("bulk run did not finish")


def test_needs_a_search_key(client):
    _job("Acme", 1)
    with patch("modules.search.search_is_configured", return_value=False):
        res = client.post("/api/jobs/enrich-all")
    assert res.status_code == 400
    assert "search key" in res.json()["detail"]


def test_enriches_jobs_without_company_data_and_rescores_without_ai(client):
    ids = [_job("Acme", 1), _job("Acme", 2), _job("Globex", 3)]
    calls: list[str] = []

    def fake_enrich(job, **kwargs):
        # The bulk run keeps company fields only, so it never asks for a salary search.
        assert kwargs == {"salary": False}
        calls.append(job["company"])
        # A salary estimate for one role must not be applied by the bulk run.
        return {"company_glassdoor_rating": 4.5, "company_headcount_trend": "growing", "salary_estimated_tc": 300000}

    with patch("modules.search.search_is_configured", return_value=True), \
         patch("modules.enrichment.enrich_job", side_effect=fake_enrich), \
         patch("modules.ai_client.call_ai_json", side_effect=AssertionError("no AI call expected")):
        assert client.post("/api/jobs/enrich-all").json() == {"status": "started", "total": 3}
        state = _wait(client)
    assert state["updated"] == 3 and state["failed"] == 0
    assert sorted(calls) == ["Acme", "Acme", "Globex"]
    for job_id in ids:
        job = db.get_job(job_id)
        assert job["company_glassdoor_rating"] == 4.5
        assert job["salary_estimated_tc"] is None
        assert job["score_company"] != 50.0          # recomputed from the new data
        assert job["score_role_fit"] == 40.0         # stored role fit reused

    # Nothing left to do on a second run.
    with patch("modules.search.search_is_configured", return_value=True):
        assert client.get("/api/jobs/enrich-all/estimate").json()["jobs"] == 0


def test_estimate_counts_companies_not_jobs(client):
    _job("Acme", 1), _job("Acme", 2), _job("Globex", 3)
    with patch("modules.search.search_is_configured", return_value=True):
        est = client.get("/api/jobs/enrich-all/estimate").json()
    assert est["jobs"] == 3 and est["companies"] == 2
    assert est["companies_to_look_up"] == 2 and est["ai_calls_est"] == 2 and est["searches_est"] == 12  # 6 per company
    assert est["search_configured"] is True


def test_one_failure_does_not_stop_the_run(client):
    _job("Acme", 1), _job("Globex", 2)

    def flaky(job, **_kwargs):
        if job["company"] == "Acme":
            raise RuntimeError("search down")
        return {"company_glassdoor_rating": 4.0}

    with patch("modules.search.search_is_configured", return_value=True), \
         patch("modules.enrichment.enrich_job", side_effect=flaky):
        client.post("/api/jobs/enrich-all")
        state = _wait(client)
    assert state["updated"] == 1 and state["failed"] == 1 and state["done"] == 2


def test_demo_jobs_are_skipped(client):
    _job("Acme", 1)
    db.create_job(title="Demo role", company="Made Up Co", url="https://demo.example/x", source="demo_seed",
                  description_raw="x" * 80, score_total=50.0)
    with patch("modules.search.search_is_configured", return_value=True):
        est = client.get("/api/jobs/enrich-all/estimate").json()
    assert est["jobs"] == 1 and est["companies"] == 1
