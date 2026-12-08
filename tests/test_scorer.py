"""Tests for modules/scorer.py — scoring logic."""
from unittest.mock import patch

import config
from modules.scorer import (
    _score_comp,
    _score_company,
    _score_remote,
    _validate_role_fit_result,
)


class TestScoreRemote:
    def test_remote_is_100(self):
        assert _score_remote("remote") == 100.0

    def test_hybrid_is_60(self):
        assert _score_remote("hybrid") == 60.0

    def test_onsite_no_location_is_25(self):
        assert _score_remote("onsite", None) == 25.0

    def test_onsite_preferred_region(self):
        with patch("modules.scorer._load_candidate_profile") as mock:
            mock.return_value = {"preferred_regions": ["boston", "ma"]}
            score = _score_remote("onsite", "Boston, MA")
            assert score == 40.0

    def test_onsite_non_preferred_is_10(self):
        with patch("modules.scorer._load_candidate_profile") as mock:
            mock.return_value = {"preferred_regions": ["boston"]}
            score = _score_remote("onsite", "San Francisco, CA")
            assert score == 10.0

    def test_unknown_is_50(self):
        assert _score_remote("unknown") == 50.0
        assert _score_remote("") == 50.0


class TestScoreComp:
    @patch("config.TARGET_COMP_CEILING", 200000)
    @patch("config.TARGET_COMP_FLOOR", 100000)
    def test_above_ceiling(self):
        assert _score_comp({"salary_estimated_tc": 250000}) == 100.0

    @patch("config.TARGET_COMP_CEILING", 200000)
    @patch("config.TARGET_COMP_FLOOR", 100000)
    def test_at_floor(self):
        assert _score_comp({"salary_estimated_tc": 100000}) == 60.0

    @patch("config.TARGET_COMP_CEILING", 200000)
    @patch("config.TARGET_COMP_FLOOR", 100000)
    def test_no_salary_is_neutral(self):
        assert _score_comp({}) == 50.0

    @patch("config.TARGET_COMP_CEILING", 200000)
    @patch("config.TARGET_COMP_FLOOR", 100000)
    def test_uses_posted_range_when_no_tc(self):
        job = {"salary_posted_min": 150000, "salary_posted_max": 190000}
        score = _score_comp(job)
        assert 60.0 <= score <= 100.0


class TestScoreCompany:
    def test_default_no_data(self):
        assert _score_company({}) == 50.0

    def test_high_rating_boosts(self):
        assert _score_company({"company_glassdoor_rating": 4.5}) > 50

    def test_layoffs_penalize(self):
        base = _score_company({"company_glassdoor_rating": 4.0})
        with_layoffs = _score_company({
            "company_glassdoor_rating": 4.0,
            "company_recent_layoffs": True,
        })
        assert with_layoffs < base

    def test_score_clamped_0_100(self):
        job = {
            "company_glassdoor_rating": 1.0,
            "company_recent_layoffs": True,
            "company_headcount_trend": "shrinking",
        }
        score = _score_company(job)
        assert 0 <= score <= 100


class TestValidateRoleFit:
    def test_clamps_high_score(self):
        result = _validate_role_fit_result({"score": 150})
        assert result["score"] == 100

    def test_clamps_negative_score(self):
        result = _validate_role_fit_result({"score": -10})
        assert result["score"] == 0

    def test_invalid_score_defaults_50(self):
        result = _validate_role_fit_result({"score": "not_a_number"})
        assert result["score"] == 50

    def test_normalizes_list_fields(self):
        result = _validate_role_fit_result({
            "score": 70,
            "matching_skills": "not_a_list",
            "missing_skills": None,
        })
        assert result["matching_skills"] == []
        assert result["missing_skills"] == []

    def test_validates_ai_relevance(self):
        result = _validate_role_fit_result({"score": 70, "ai_relevance": "invalid"})
        assert result["ai_relevance"] == "unknown"

    def test_valid_result_passes_through(self):
        result = _validate_role_fit_result({
            "score": 85,
            "matching_skills": ["Python", "AWS"],
            "missing_skills": ["Go"],
            "ai_relevance": "high",
            "title_alignment": "close",
            "rationale": "Good match",
        })
        assert result["score"] == 85
        assert result["ai_relevance"] == "high"
        assert result["matching_skills"] == ["Python", "AWS"]


class TestScoreCompanyRating:
    def test_string_rating_does_not_crash(self):
        # Enrichment can persist the rating as a string ("4.2"); scoring must
        # not raise TypeError on (rating - 1).
        assert _score_company({"company_glassdoor_rating": "4.2"}) == \
            _score_company({"company_glassdoor_rating": 4.2})

    def test_numeric_rating_scores_as_expected(self):
        # (4.2 - 1) * 25 = 80, trend unknown adds 0.
        assert _score_company({"company_glassdoor_rating": 4.2}) == 80.0

    def test_unparseable_rating_is_neutral(self):
        assert _score_company({"company_glassdoor_rating": "N/A"}) == 50.0


class TestScoreCompContinuity:
    def test_no_discontinuity_at_80pct_floor(self):
        with patch.object(config, "TARGET_COMP_FLOOR", 100000), \
             patch.object(config, "TARGET_COMP_CEILING", 200000):
            just_below = _score_comp({"salary_estimated_tc": 79999})
            at_boundary = _score_comp({"salary_estimated_tc": 80000})
        # Used to jump ~24 -> ~54 (a 30-point cliff for a $1 difference).
        assert abs(at_boundary - just_below) < 1.0

    def test_monotonic_ramp(self):
        with patch.object(config, "TARGET_COMP_FLOOR", 100000), \
             patch.object(config, "TARGET_COMP_CEILING", 200000):
            scores = [
                _score_comp({"salary_estimated_tc": tc})
                for tc in (0, 40000, 80000, 100000, 150000, 200000, 250000)
            ]
        assert scores == sorted(scores)
        assert scores[0] == 0.0
        assert scores[3] == 60.0    # exactly at the floor
        assert scores[-1] == 100.0  # at/above the ceiling


class TestAiScoredFlag:
    """score_breakdown.role_fit.ai_scored tells the UI whether the total is a real assessment."""

    def _job(self):
        return {"description_raw": "x" * 200, "remote_policy": "unknown"}

    def test_ai_failure_marks_unscored_and_yields_neutral_50(self):
        from modules import scorer
        with patch.object(scorer, "call_ai_json", side_effect=RuntimeError("no provider")):
            result = scorer.score_job(self._job())
        assert result["score_breakdown"]["role_fit"]["ai_scored"] is False
        assert result["score_total"] == 50.0  # every component fell back to neutral 50

    def test_ai_success_marks_scored(self):
        from modules import scorer
        with patch.object(scorer, "call_ai_json", return_value={"score": 80}):
            result = scorer.score_job(self._job())
        assert result["score_breakdown"]["role_fit"]["ai_scored"] is True

    def test_short_description_marks_unscored(self):
        from modules import scorer
        result = scorer.score_job({"description_raw": "", "remote_policy": "remote"})
        assert result["score_breakdown"]["role_fit"]["ai_scored"] is False
