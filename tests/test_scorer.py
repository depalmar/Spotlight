"""Tests for modules/scorer.py — scoring logic."""
from unittest.mock import patch

import pytest

import config
from modules.scorer import (
    DEFAULT_WORK_ARRANGEMENT,
    _score_comp,
    _score_company,
    _score_remote,
    _validate_role_fit_result,
    work_arrangement,
)


def _profile(**fields):
    return patch("modules.scorer._load_candidate_profile", return_value=fields)


class TestScoreRemote:
    """Default arrangement (remote or hybrid): the scores from before the setting existed."""

    def test_remote_is_100(self):
        with _profile():
            assert _score_remote("remote") == 100.0

    def test_hybrid_is_60(self):
        with _profile(preferred_regions=["boston"]):
            assert _score_remote("hybrid") == 60.0
            assert _score_remote("hybrid", "Boston, MA") == 60.0

    def test_onsite_no_location_is_25(self):
        with _profile():
            assert _score_remote("onsite", None) == 25.0

    def test_onsite_preferred_region(self):
        with _profile(preferred_regions=["boston", "ma"]):
            assert _score_remote("onsite", "Boston, MA") == 40.0

    def test_onsite_non_preferred_is_10(self):
        with _profile(preferred_regions=["boston"]):
            assert _score_remote("onsite", "San Francisco, CA") == 10.0

    def test_unknown_is_50(self):
        with _profile():
            assert _score_remote("unknown") == 50.0
            assert _score_remote("") == 50.0

    def test_region_match_ignores_case(self):
        # Regions typed in Settings keep their capitals; locations are matched case-insensitively.
        with _profile(preferred_regions=["New York", " "]):
            assert _score_remote("onsite", "new york, ny") == 40.0

    def test_explicit_default_matches_missing_field(self):
        with _profile(work_arrangement="remote_or_hybrid", preferred_regions=["boston"]):
            assert [_score_remote(p, "Boston") for p in ("remote", "hybrid", "onsite")] == [100.0, 60.0, 40.0]


class TestWorkArrangement:
    @pytest.mark.parametrize(("location", "regions"), [("Boston, MA", ["boston"]), ("Austin, TX", ["boston"]), (None, [])])
    def test_remote_only_scores_hybrid_15_and_onsite_0_anywhere(self, location, regions):
        with _profile(work_arrangement="remote_only", preferred_regions=regions):
            assert _score_remote("remote", location) == 100.0
            assert _score_remote("hybrid", location) == 15.0
            assert _score_remote("onsite", location) == 0.0
            assert _score_remote("unknown", location) == 50.0

    def test_any_lifts_hybrid_and_onsite_in_a_preferred_region(self):
        with _profile(work_arrangement="any", preferred_regions=["boston"]):
            assert _score_remote("hybrid", "Boston, MA") == 85.0
            assert _score_remote("onsite", "Boston, MA") == 80.0
            assert _score_remote("remote", "Boston, MA") == 100.0

    def test_any_elsewhere_keeps_the_default_scores(self):
        with _profile(work_arrangement="any", preferred_regions=["boston"]):
            assert _score_remote("hybrid", "Austin, TX") == 60.0
            assert _score_remote("onsite", "Austin, TX") == 10.0
            assert _score_remote("onsite", None) == 25.0
            assert _score_remote("hybrid", None) == 60.0
            assert _score_remote("unknown", "Boston") == 50.0

    @pytest.mark.parametrize("value", [None, "", "hybrid_only", 3, ["remote_only"]])
    def test_unknown_values_fall_back_to_the_default(self, value):
        assert work_arrangement({"work_arrangement": value}) == DEFAULT_WORK_ARRANGEMENT
        assert work_arrangement({}) == "remote_or_hybrid"
        assert work_arrangement("not a dict") == "remote_or_hybrid"

    def test_reads_the_cached_profile_by_default(self):
        with _profile(work_arrangement="any"):
            assert work_arrangement() == "any"

    def test_rescore_without_ai_follows_the_arrangement(self):
        from modules.scorer import rescore_without_ai

        job = {"remote_policy": "hybrid", "location": "Boston, MA", "score_role_fit": 80.0,
               "score_breakdown": {"role_fit": {"score": 80.0, "ai_scored": True}}}
        with _profile(work_arrangement="remote_only"):
            assert rescore_without_ai(job)["score_remote"] == 15.0
        with _profile(work_arrangement="any", preferred_regions=["boston"]):
            assert rescore_without_ai(job)["score_remote"] == 85.0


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


class TestMissingSkillsGuard:
    """A "missing" skill the profile already lists is a model mistake and is dropped."""

    def test_listed_skills_are_dropped_from_missing(self):
        from modules import scorer
        profile = {"core_skills": ["Go", "PostgreSQL"], "target_titles": ["Kafka"]}
        reply = {"score": 80, "matching_skills": ["Python"], "missing_skills": ["Go", "postgresql", "Kafka", "Rust"]}
        with patch.object(scorer, "_load_candidate_profile", return_value=profile), \
             patch.object(scorer, "call_ai_json", return_value=reply):
            result = scorer._score_role_fit("x" * 200)
        # Target titles are not skills, so "Kafka" stays a gap.
        assert result["missing_skills"] == ["Kafka", "Rust"]
        assert result["matching_skills"] == ["Python"]

    def test_empty_profile_keeps_every_gap(self):
        from modules import scorer
        with patch.object(scorer, "_load_candidate_profile", return_value={}), \
             patch.object(scorer, "call_ai_json", return_value={"score": 60, "missing_skills": ["Go"]}):
            assert scorer._score_role_fit("x" * 200)["missing_skills"] == ["Go"]


JD = "We need a senior engineer to own our payments platform, mentor engineers, and ship Python services. " * 2


class TestRoleFitCriteria:
    def test_custom_criteria_in_prompt(self):
        from modules.scorer import build_role_fit_prompt
        profile = {
            "core_skills": ["Python"],
            "role_fit_criteria": [
                {"criterion": "Core skills match", "weight": 60},
                {"criterion": "Domain focus: fintech", "weight": 40},
            ],
        }
        prompt = build_role_fit_prompt(profile, JD)
        assert "- Core skills match (60%)" in prompt
        assert "- Domain focus: fintech (40%)" in prompt
        assert "security" not in prompt.lower()
        # Criteria are rendered once, not duplicated in the profile JSON.
        assert "role_fit_criteria" not in prompt
        assert '"Python"' in prompt
        assert "payments platform" in prompt

    def test_weights_normalised_to_100(self):
        from modules.scorer import normalize_role_fit_criteria
        out = normalize_role_fit_criteria([
            {"criterion": "A", "weight": 1},
            {"criterion": "B", "weight": 1},
            {"criterion": "C", "weight": 1},
        ])
        assert [c["weight"] for c in out] == [34, 33, 33]
        out = normalize_role_fit_criteria([
            {"criterion": "A", "weight": 20},
            {"criterion": "B", "weight": 30},
        ])
        assert [c["weight"] for c in out] == [40, 60]

    def test_all_zero_weights_split_equally(self):
        from modules.scorer import normalize_role_fit_criteria
        out = normalize_role_fit_criteria([
            {"criterion": "A", "weight": 0},
            {"criterion": "B", "weight": 0},
        ])
        assert [c["weight"] for c in out] == [50, 50]

    def test_invalid_entries_dropped(self):
        from modules.scorer import normalize_role_fit_criteria
        out = normalize_role_fit_criteria([
            {"criterion": "", "weight": 10},
            {"criterion": "   ", "weight": 10},
            {"criterion": "Neg", "weight": -5},
            {"criterion": "Str weight", "weight": "30"},
            {"criterion": "Bool", "weight": True},
            {"criterion": "NaN", "weight": float("nan")},
            {"criterion": 42, "weight": 10},
            "not a dict",
            {"criterion": "Domain focus: <describe your target domain>", "weight": 30},
            {"criterion": "  Keep   me ", "weight": 7},
        ])
        assert out == [{"criterion": "Keep me", "weight": 100}]

    def test_nothing_valid_returns_none(self):
        from modules.scorer import normalize_role_fit_criteria
        assert normalize_role_fit_criteria(None) is None
        assert normalize_role_fit_criteria("x") is None
        assert normalize_role_fit_criteria([]) is None
        assert normalize_role_fit_criteria([{"criterion": "", "weight": 5}]) is None

    def test_fallback_when_absent_is_generic(self):
        from modules.scorer import build_role_fit_prompt
        prompt = build_role_fit_prompt({"core_skills": ["Go"]}, JD)
        assert "core skills are required or preferred (50%)" in prompt
        assert "Title/seniority alignment with target titles (25%)" in prompt
        assert "Leadership/ownership scope alignment (25%)" in prompt
        assert "security" not in prompt.lower()
        assert "AI/ML" not in prompt

    def test_fallback_when_all_invalid(self):
        from modules.scorer import DEFAULT_ROLE_FIT_CRITERIA, get_role_fit_criteria
        crit = get_role_fit_criteria({"role_fit_criteria": [{"criterion": "", "weight": -1}]})
        assert crit == DEFAULT_ROLE_FIT_CRITERIA

    def test_example_profile_criteria_parse(self):
        import json
        from pathlib import Path

        from modules.scorer import normalize_role_fit_criteria
        example = json.loads((Path(__file__).parent.parent / "candidate_profile.example.json").read_text(encoding="utf-8"))
        out = normalize_role_fit_criteria(example["role_fit_criteria"])
        # The unfilled "<describe your target domain>" placeholder is skipped.
        assert all("<" not in c["criterion"] for c in out)
        assert sum(c["weight"] for c in out) == 100

    def test_score_job_uses_profile_criteria_with_mocked_ai(self):
        from modules import scorer
        profile = {"role_fit_criteria": [{"criterion": "Domain focus: healthcare", "weight": 1}]}
        with patch("modules.scorer._load_candidate_profile", return_value=profile), \
             patch("modules.scorer.call_ai_json", return_value={"score": 81}) as mock_ai:
            result = scorer.score_job({"description_raw": JD, "remote_policy": "remote"})
        prompt = mock_ai.call_args.args[0]
        assert "- Domain focus: healthcare (100%)" in prompt
        assert result["score_role_fit"] == 81
        assert result["score_breakdown"]["role_fit"]["ai_scored"] is True

    def test_existing_profile_without_field_still_scores(self):
        from modules import scorer
        with patch("modules.scorer._load_candidate_profile", return_value={"core_skills": ["Python"]}), \
             patch("modules.scorer.call_ai_json", return_value={"score": 70}) as mock_ai:
            result = scorer.score_job({"description_raw": JD, "remote_policy": "remote"})
        assert "(50%)" in mock_ai.call_args.args[0]
        assert result["score_role_fit"] == 70


class TestIsAiScored:
    def test_flag_true_and_false(self):
        from modules.scorer import is_ai_scored
        assert is_ai_scored({"score_total": 80, "score_breakdown": {"role_fit": {"ai_scored": True}}})
        assert not is_ai_scored({"score_total": 50, "score_breakdown": {"role_fit": {"ai_scored": False}}})

    def test_legacy_rows_judged_by_rationale(self):
        from modules.scorer import is_ai_scored
        assert not is_ai_scored({"score_total": 50, "score_breakdown": {"role_fit": {"rationale": "Scoring failed: x"}}})
        assert not is_ai_scored({"score_total": 50, "score_breakdown": {"role_fit": {"rationale": "Insufficient job description for analysis."}}})
        assert is_ai_scored({"score_total": 70, "score_breakdown": {"role_fit": {"rationale": "Strong match"}}})

    def test_missing_or_string_breakdown(self):
        from modules.scorer import is_ai_scored
        assert not is_ai_scored({"score_total": None})
        assert is_ai_scored({"score_total": 70})
        assert not is_ai_scored({"score_total": 50, "score_breakdown": '{"role_fit": {"ai_scored": false}}'})
        assert is_ai_scored({"score_total": 70, "score_breakdown": "not json"})
