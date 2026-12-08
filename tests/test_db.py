"""Tests for db.py — CRUD, column allowlist, dedup."""
import pytest

import db


class TestCreateJob:
    def test_create_and_get(self, sample_job):
        job_id = db.create_job(**sample_job)
        assert job_id > 0
        job = db.get_job(job_id)
        assert job is not None
        assert job["title"] == "Senior Software Engineer"
        assert job["company"] == "TestCorp"

    def test_create_returns_incremented_ids(self):
        id1 = db.create_job(title="Job A", company="Co A")
        id2 = db.create_job(title="Job B", company="Co B")
        assert id2 > id1

    def test_json_fields_round_trip(self):
        reqs = ["Python", "AWS"]
        job_id = db.create_job(title="Dev", company="Co", requirements=reqs)
        job = db.get_job(job_id)
        assert job["requirements"] == reqs


class TestColumnAllowlist:
    def test_valid_columns_accepted(self):
        job_id = db.create_job(title="Dev", company="Co", location="NYC")
        job = db.get_job(job_id)
        assert job["location"] == "NYC"

    def test_invalid_columns_rejected(self):
        job_id = db.create_job(
            title="Dev", company="Co",
            evil_column="DROP TABLE", malicious="1=1",
        )
        job = db.get_job(job_id)
        assert "evil_column" not in job
        assert "malicious" not in job


class TestDedup:
    def test_job_exists_by_url(self, sample_job):
        url = sample_job["url"]
        db.create_job(**sample_job)
        assert db.job_exists_by_url(url) is True
        assert db.job_exists_by_url("https://example.com/jobs/nonexistent") is False

    def test_duplicate_url_raises(self, sample_job):
        db.create_job(**sample_job)
        with pytest.raises((ValueError, Exception)):
            db.create_job(**sample_job)


class TestUpdateJob:
    def test_update_fields(self, sample_job):
        job_id = db.create_job(**sample_job)
        db.update_job(job_id, status="applied", location="NYC")
        job = db.get_job(job_id)
        assert job["status"] == "applied"
        assert job["location"] == "NYC"

    def test_update_rejects_invalid_columns(self, sample_job):
        job_id = db.create_job(**sample_job)
        db.update_job(job_id, evil_col="bad")
        job = db.get_job(job_id)
        assert "evil_col" not in job


class TestGetAllJobs:
    def test_filters_by_status(self):
        db.create_job(title="A", company="Co")
        id2 = db.create_job(title="B", company="Co")
        db.update_job(id2, status="applied")
        results = db.get_all_jobs(status="applied")
        assert len(results) == 1
        assert results[0]["title"] == "B"

    def test_excludes_archived_by_default(self):
        db.create_job(title="Active", company="Co")
        id2 = db.create_job(title="Archived", company="Co")
        db.update_job(id2, archived=True)
        results = db.get_all_jobs()
        titles = [j["title"] for j in results]
        assert "Active" in titles
        assert "Archived" not in titles


class TestDeleteJob:
    def test_delete_removes_job(self, sample_job):
        job_id = db.create_job(**sample_job)
        db.delete_job(job_id)
        assert db.get_job(job_id) is None


class TestJobStats:
    def test_stats_counts(self):
        db.create_job(title="A", company="Co")
        id2 = db.create_job(title="B", company="Co")
        db.update_job(id2, status="applied")
        stats = db.get_job_stats()
        assert stats["total"] == 2
        assert stats["active"] == 1


class TestFiltersAndActivity:
    def test_min_score_zero_keeps_unscored_jobs(self):
        # COALESCE: a not-yet-scored job (score_total NULL) must still appear
        # at min_score=0 rather than being silently dropped.
        db.create_job(title="Unscored", company="Co", url="https://x/unscored")
        jobs = db.get_all_jobs(min_score=0)
        assert any(j["url"] == "https://x/unscored" for j in jobs)

    def test_min_score_threshold_excludes_unscored(self):
        db.create_job(title="Unscored", company="Co", url="https://x/u2")
        jobs = db.get_all_jobs(min_score=50)
        assert all(j["url"] != "https://x/u2" for j in jobs)

    def test_log_activity_accepts_none_job_id(self):
        # System-level events have no job; this must not raise an FK error.
        db.log_activity(None, "ingest_failed", "no job here")
        rows = db.get_activity_log()
        assert any(r["action"] == "ingest_failed" for r in rows)

    def test_archived_bool_is_stored_as_int_and_filtered(self):
        jid = db.create_job(title="Arch", company="Co", url="https://x/arch")
        db.update_job(jid, archived=True)
        assert db.get_job(jid)["archived"] == 1
        # archived jobs are excluded from the default (non-archived) listing
        assert all(j["id"] != jid for j in db.get_all_jobs())


class TestTimestamps:
    def test_created_at_is_utc_iso(self):
        created = db.get_job(db.create_job(title="T", company="C", url="https://x/ts"))["created_at"]
        assert "T" in created and created.endswith("Z")

    def test_updated_at_is_utc_iso(self):
        jid = db.create_job(title="T", company="C", url="https://x/ts2")
        db.update_job(jid, status="applied")
        updated = db.get_job(jid)["updated_at"]
        assert "T" in updated and updated.endswith("Z")

    def test_legacy_space_timestamp_is_migrated_to_iso(self):
        jid = db.create_job(title="Old", company="C", url="https://x/old")
        with db.get_db() as conn:
            conn.execute("UPDATE jobs SET created_at = '2026-01-02 03:04:05' WHERE id = ?", (jid,))
            db._migrate(conn)
        assert db.get_job(jid)["created_at"] == "2026-01-02T03:04:05Z"
