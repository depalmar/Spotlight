"""Tests for seed_demo.py — opt-in demo data."""
import db
import seed_demo


def test_seed_is_idempotent_and_clear_removes(tmp_db):
    added, skipped = seed_demo.seed()
    assert added == len(seed_demo.SAMPLE_JOBS)
    assert skipped == 0

    # Re-running adds nothing (URLs already exist).
    added2, skipped2 = seed_demo.seed()
    assert added2 == 0
    assert skipped2 == len(seed_demo.SAMPLE_JOBS)

    # Demo jobs are tagged and removable.
    jobs = db.get_all_jobs()
    assert all(j["source"] == seed_demo.DEMO_SOURCE for j in jobs if j["url"].startswith("https://demo.example"))

    removed = seed_demo.clear()
    assert removed == len(seed_demo.SAMPLE_JOBS)
    assert seed_demo.clear() == 0  # nothing left to remove


def test_main_clear_flag(tmp_db):
    seed_demo.main([])           # seed
    assert len(db.get_all_jobs()) == len(seed_demo.SAMPLE_JOBS)
    seed_demo.main(["--clear"])  # clear
    assert db.get_all_jobs() == []


def test_demo_data_fills_every_screen(tmp_db):
    """Scores, skills, stages and dated history, so analytics has something to show."""
    from modules import insights
    from modules.scorer import is_ai_scored, score_confidence

    seed_demo.seed()
    jobs = db.get_all_jobs()
    assert len(jobs) >= 12
    assert all(is_ai_scored(j) for j in jobs)
    assert {j["status"] for j in jobs} >= {"saved", "applied", "screen", "interview", "offer", "rejected"}
    assert any(not score_confidence(j)["remote"] for j in jobs)  # some placeholders to show "No data"
    with db.get_db() as conn:
        history = [dict(r) for r in conn.execute("SELECT * FROM status_history")]
    out = insights.build_insights(jobs, history, "2030-01-01")
    assert out["skills"]["matched"] and out["skills"]["gaps"]
    assert any(s["median_days"] is not None for s in out["funnel"]["stages"])
    assert out["funnel"]["response_rate"] is not None
    assert any(j.get("follow_up_date") for j in jobs) and any(j.get("applied_date") for j in jobs)


def test_demo_company_intel(tmp_db):
    """Three demo companies carry sourced (made-up) intel whose competitors are other demo jobs."""
    import json

    from modules import company_intel
    from modules.scorer import _score_company

    seed_demo.seed()
    jobs = db.get_all_jobs()
    with_intel = [j for j in jobs if j.get("company_notes")]
    assert sorted(j["company"] for j in with_intel) == ["Harbor AI", "Lumen Forge", "Northwind Labs"]
    for job in with_intel:
        notes = json.loads(job["company_notes"])
        assert notes["version"] == 2 and notes["basis"] == "web_search"
        assert company_intel.validate_stored_notes(notes, company=job["company"]) == notes
        assert notes["company_summary"].startswith("Demo data, made up:")
        assert all(s["domain"].endswith(".demo.example") and "(demo)" in s["title"] for s in notes["sources"])
        assert job["score_company"] == round(_score_company(job), 1)  # derived from the intel
    lumen = next(j for j in with_intel if j["company"] == "Lumen Forge")
    view = company_intel.intel_view(lumen, jobs)
    linked = {c["name"] for c in view["competitors"] if c["pipeline_jobs"]}
    assert linked == {"Harbor AI", "Orchard Systems"}
    assert view["compare"][0]["company"] == "Lumen Forge" and len(view["compare"]) > 5
