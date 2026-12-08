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
