"""Unit tests for scorer confidence / no-AI rescoring, dedupe grouping and modules/insights.py."""
from unittest.mock import patch

import config
from modules import insights, scorer
from modules.dedupe import find_duplicate_groups, normalize_key, normalize_url


def _scored(score=80, **extra):
    return {
        "score_total": 70.0,
        "score_role_fit": score,
        "status": "saved",
        "score_breakdown": {"role_fit": {"score": score, "ai_scored": True}},
        **extra,
    }


def _unscored(**extra):
    return {
        "score_total": 50.0,
        "score_role_fit": 50,
        "status": "saved",
        "score_breakdown": {"role_fit": {"score": 50, "ai_scored": False}},
        **extra,
    }


class TestScoreConfidence:
    def test_all_placeholder(self):
        job = {"remote_policy": "unknown", "company_headcount_trend": "unknown", "company_recent_layoffs": 0}
        assert scorer.score_confidence(job) == {
            "remote": False, "role_fit": False, "company": False, "comp": False,
        }

    def test_all_real(self):
        job = _scored(remote_policy="Hybrid", company_glassdoor_rating=3.0, salary_posted_max=150000)
        assert scorer.score_confidence(job) == {
            "remote": True, "role_fit": True, "company": True, "comp": True,
        }

    def test_real_data_that_scores_50_is_still_real(self):
        # Glassdoor 3.0 maps to exactly 50: real data, not the neutral fallback.
        job = {"company_glassdoor_rating": 3.0}
        assert scorer._score_company(job) == 50.0
        assert scorer.score_confidence(job)["company"] is True

    def test_company_signals(self):
        conf = scorer.score_confidence
        assert conf({"company_headcount_trend": "stable"})["company"] is True
        assert conf({"company_recent_layoffs": 1})["company"] is True
        assert conf({"company_notes": '{"risk_flags": ["lawsuit"]}'})["company"] is True
        assert conf({"company_notes": '{"funding_stage": "Series B"}'})["company"] is True
        assert conf({"company_notes": '{"recent_funding": true}'})["company"] is True
        # Notes without anything the scorer uses, unparseable notes, junk rating.
        assert conf({"company_notes": '{"culture": "nice"}'})["company"] is False
        assert conf({"company_notes": "free text"})["company"] is False
        assert conf({"company_notes": "[1, 2]"})["company"] is False
        assert conf({"company_glassdoor_rating": "N/A"})["company"] is False

    def test_comp_signals(self):
        conf = scorer.score_confidence
        assert conf({"salary_estimated_tc": 0})["comp"] is True
        assert conf({"salary_posted_min": 90000})["comp"] is True
        # _score_comp ignores the estimated min/max range, so it is still a placeholder.
        assert conf({"salary_estimated_min": 90000, "salary_estimated_max": 120000})["comp"] is False

    def test_role_fit_follows_is_ai_scored(self):
        assert scorer.score_confidence(_unscored())["role_fit"] is False
        legacy_failed = {"score_total": 50, "score_breakdown": {"role_fit": {"rationale": "Scoring failed: x"}}}
        assert scorer.score_confidence(legacy_failed)["role_fit"] is False


class TestRescoreWithoutAI:
    def test_reuses_stored_role_fit_and_never_calls_ai(self):
        job = _scored(90, remote_policy="remote", location="Remote")
        job["score_breakdown"]["role_fit"]["matching_skills"] = ["Python"]
        weights = {"remote": 40, "role_fit": 30, "company": 20, "comp": 10}
        with patch.object(scorer, "call_ai_json") as ai, patch.object(config, "SCORING_WEIGHTS", weights):
            out = scorer.rescore_without_ai(job)
        ai.assert_not_called()
        assert out["score_remote"] == 100.0
        assert out["score_role_fit"] == 90
        # 100*0.4 + 90*0.3 + 50*0.2 + 50*0.1
        assert out["score_total"] == 82.0
        role_fit = out["score_breakdown"]["role_fit"]
        assert role_fit["ai_scored"] is True
        assert role_fit["matching_skills"] == ["Python"]
        assert scorer.is_ai_scored({**job, **out})

    def test_never_scored_job_stays_unscored(self):
        with patch.object(scorer, "call_ai_json") as ai:
            out = scorer.rescore_without_ai({"remote_policy": "hybrid"})
        ai.assert_not_called()
        assert out["score_remote"] == 60.0
        assert out["score_breakdown"]["role_fit"]["ai_scored"] is False
        assert not scorer.is_ai_scored(out)

    def test_accepts_json_string_breakdown(self):
        job = {"remote_policy": "remote", "score_role_fit": 75.0,
               "score_breakdown": '{"role_fit": {"score": 75, "ai_scored": true}}'}
        out = scorer.rescore_without_ai(job)
        assert out["score_breakdown"]["role_fit"]["ai_scored"] is True

    def test_ai_call_failed(self):
        long_jd = "x" * 200
        with patch.object(scorer, "call_ai_json", side_effect=RuntimeError("All AI providers failed")):
            assert scorer.ai_call_failed(scorer.score_job({"description_raw": long_jd})) is True
        with patch.object(scorer, "call_ai_json") as ai:
            assert scorer.ai_call_failed(scorer.score_job({"description_raw": "short"})) is False
        ai.assert_not_called()
        with patch.object(scorer, "call_ai_json", return_value={"score": 80}):
            assert scorer.ai_call_failed(scorer.score_job({"description_raw": long_jd})) is False


class TestDedupe:
    def test_normalize(self):
        assert normalize_key("  ACME  Corp ", "Senior   Engineer\n") == ("acme corp", "senior engineer")
        assert normalize_url("https://www.Example.com/jobs/1/?utm_source=x&gh_src=abc#apply") == "example.com/jobs/1"
        # A real identifying query param survives.
        assert normalize_url("http://example.com/careers?gh_jid=42") == "example.com/careers?gh_jid=42"
        assert normalize_url(None) == ""

    def test_groups_and_keep_rules(self):
        jobs = [
            # Non-saved status wins even with a lower score.
            {"id": 1, "company": "Acme", "title": "Engineer", "status": "saved", "score_total": 90},
            {"id": 2, "company": "ACME", "title": " engineer ", "status": "applied", "score_total": 40},
            # All saved: highest score wins.
            {"id": 3, "company": "Beta", "title": "Analyst", "status": "saved", "score_total": 60},
            {"id": 4, "company": "beta", "title": "Analyst", "status": "saved", "score_total": 75},
            # Tie on score: lowest id wins.
            {"id": 6, "company": "Gamma", "title": "PM", "status": "saved", "score_total": None},
            {"id": 5, "company": "Gamma", "title": "PM", "status": None, "score_total": None},
            # Not a duplicate.
            {"id": 7, "company": "Acme", "title": "Staff Engineer", "status": "saved"},
            {"id": 8, "company": "", "title": "", "status": "saved"},
            {"id": 9, "company": "", "title": "", "status": "saved"},
        ]
        groups = find_duplicate_groups(jobs)
        assert [(g["keep_id"], g["duplicate_ids"]) for g in groups] == [(2, [1]), (4, [3]), (5, [6])]
        assert groups[0]["company"] == "ACME"
        assert set(groups[0]) == {"company", "title", "keep_id", "duplicate_ids"}


class TestInsights:
    def test_follow_ups_due(self):
        jobs = [
            {"follow_up_date": "2026-03-01", "status": "applied"},      # due
            {"follow_up_date": "2026-03-10", "status": "applied"},      # due today
            {"follow_up_date": "2026-03-10T09:00:00Z", "status": None},  # due (timestamp form)
            {"follow_up_date": "2026-03-11", "status": "applied"},      # future
            {"follow_up_date": "2026-03-01", "status": "rejected"},
            {"follow_up_date": "2026-03-01", "status": "withdrawn"},
            {"follow_up_date": "2026-03-01", "status": "offer"},
            {"follow_up_date": None, "status": "applied"},
            {"follow_up_date": "", "status": "applied"},
        ]
        assert insights.count_follow_ups_due(jobs, "2026-03-10") == 3

    def test_next_actions(self):
        jobs = [
            _scored(70, remote_policy="remote"),                    # strong + unapplied
            _scored(69, remote_policy="unknown"),                   # below threshold
            _scored(95, status="applied", remote_policy="hybrid"),  # already applied
            _unscored(score_role_fit=99, remote_policy=None),       # placeholder never counts
        ]
        assert insights.next_actions(jobs, "2026-03-10") == {
            "strong_unapplied": 1, "follow_ups_due": 0, "unscored": 1, "unknown_remote": 2,
        }

    def test_confidence_and_buckets(self):
        scored = [
            _scored(0), _scored(19), _scored(20), _scored(59.9), _scored(60), _scored(80),
            _scored(100, remote_policy="remote", salary_posted_max=1),
        ]
        assert insights.role_fit_buckets(scored) == {"0-19": 2, "20-39": 1, "40-59": 1, "60-79": 1, "80-100": 2}
        conf = insights.confidence_summary(scored)
        assert conf == {
            "scored": 7,
            "role_fit": {"real": 7, "placeholder": 0},
            "remote": {"real": 1, "placeholder": 6},
            "company": {"real": 0, "placeholder": 7},
            "comp": {"real": 1, "placeholder": 6},
        }

    def test_coverage(self):
        jobs = [{"company": f"Co{i}", "source": "career_api", "remote_policy": "remote"} for i in range(9)]
        jobs += [{"company": "co0", "source": None, "remote_policy": "weird"},
                 {"company": "Zed", "source": "manual", "remote_policy": "onsite"}]
        cov = insights.coverage(jobs)
        assert cov["companies"][0] == {"company": "Co0", "count": 2}
        assert len(cov["companies"]) == 9
        assert cov["companies"][-1] == {"company": "Other", "count": 2}
        assert cov["sources"] == [
            {"source": "career_api", "count": 9}, {"source": "manual", "count": 1}, {"source": "unknown", "count": 1},
        ]
        assert cov["remote"] == {"remote": 9, "hybrid": 0, "onsite": 1, "unknown": 1}

    def test_coverage_no_other_row_when_few_companies(self):
        assert insights.coverage([{"company": "A"}])["companies"] == [{"company": "A", "count": 1}]

    def test_funnel(self):
        jobs = [
            {"id": 1, "status": "saved", "created_at": "2026-01-01T00:00:00.000Z"},
            # Full history: saved 2d -> applied 4d -> screen (still there).
            {"id": 2, "status": "screen", "created_at": "2026-01-01T00:00:00.000Z", "applied_date": "2026-01-03"},
            # Applied then rejected: a response.
            {"id": 3, "status": "rejected", "created_at": "2026-01-01T00:00:00.000Z"},
            # Legacy job with no history: interview implies applied + screen were reached.
            {"id": 4, "status": "interview", "created_at": "2026-01-01T00:00:00.000Z"},
            # Applied, no reply yet (only applied_date, no history).
            {"id": 5, "status": "applied", "created_at": "2026-01-01T00:00:00.000Z", "applied_date": "2026-01-02"},
            # Withdrawn before applying: never reached applied.
            {"id": 6, "status": "withdrawn", "created_at": "2026-01-01T00:00:00.000Z"},
        ]
        history = [
            {"id": 1, "job_id": 2, "from_status": "saved", "to_status": "applied",
             "changed_at": "2026-01-03T00:00:00.000000Z"},
            {"id": 2, "job_id": 2, "from_status": "applied", "to_status": "screen",
             "changed_at": "2026-01-07T00:00:00.000000Z"},
            {"id": 3, "job_id": 3, "from_status": "saved", "to_status": "applied",
             "changed_at": "2026-01-05T00:00:00.000000Z"},
            {"id": 4, "job_id": 3, "from_status": "applied", "to_status": "rejected",
             "changed_at": "2026-01-06T00:00:00.000000Z"},
            {"id": 5, "job_id": 6, "from_status": "saved", "to_status": "withdrawn",
             "changed_at": "2026-01-02T12:00:00.000000Z"},
            {"id": 6, "job_id": 999, "from_status": "saved", "to_status": "offer",
             "changed_at": "2026-01-02T00:00:00.000000Z"},  # job not in the list: ignored
        ]
        out = insights.funnel(jobs, history)
        by_stage = {s["stage"]: s for s in out["stages"]}
        assert [s["stage"] for s in out["stages"]] == ["saved", "applied", "screen", "interview", "offer"]
        assert {k: v["count"] for k, v in by_stage.items()} == {
            "saved": 1, "applied": 1, "screen": 1, "interview": 1, "offer": 0,
        }
        assert {k: v["reached"] for k, v in by_stage.items()} == {
            "saved": 6, "applied": 4, "screen": 2, "interview": 1, "offer": 0,
        }
        # saved durations: 2d, 4d, 1.5d -> median 2.0; applied: 4d, 1d -> 2.5
        assert by_stage["saved"]["median_days"] == 2.0
        assert by_stage["applied"]["median_days"] == 2.5
        assert by_stage["screen"]["median_days"] is None
        assert out["exits"] == {"rejected": 1, "withdrawn": 1}
        # Reached applied: 2, 3, 4, 5. Responded: 2 (screen), 3 (rejected), 4 (interview).
        assert out["response_rate"] == 0.75

    def test_funnel_empty(self):
        out = insights.funnel([], [])
        assert out["response_rate"] is None
        assert all(s["median_days"] is None and s["reached"] == 0 for s in out["stages"])

    def test_top_matches(self):
        jobs = [_scored(60 + i, id=i, title=f"T{i}", company="C", remote_policy="remote") for i in range(10)]
        jobs.append(_scored(99, id=50, status="applied"))
        jobs.append(_unscored(id=51, score_role_fit=100))
        top = insights.top_matches(jobs)
        assert [t["id"] for t in top] == [9, 8, 7, 6, 5, 4, 3, 2]
        assert set(top[0]) == {"id", "title", "company", "score_role_fit", "score_total", "remote_policy", "status"}

    def test_build_insights_keys(self):
        out = insights.build_insights([], [], "2026-03-10")
        assert set(out) == {
            "next_actions", "confidence", "role_fit_buckets", "skills", "coverage", "funnel", "top_matches", "weights",
            "ranking", "ai_risk",
        }
