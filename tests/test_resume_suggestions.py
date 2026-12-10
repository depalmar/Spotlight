"""Tests for AI generation that uses the vendored skills (AI always mocked)."""
from unittest.mock import patch

import pytest

import db
from modules import cover_letter, interview_prep, resume_skills, resume_suggestions, tailor
from modules.resume_suggestions import validate_suggestion, validate_suggestions

RESUME = {
    "contact": {"name": "Jane Doe", "email": "jane@example.com"},
    "summary": "Backend engineer with 8 years building distributed systems in Python.",
    "experience": [
        {
            "title": "Senior Software Engineer",
            "company": "Acme Corp",
            "dates": "Jan 2022 – Present",
            "bullets": [
                "Responsible for the backend team building microservices.",
                "Designed event-driven architecture reducing latency by 40%.",
                "Helped with customer escalations.",
            ],
        },
        {
            "title": "Software Engineer",
            "company": "StartupCo",
            "dates": "Jun 2018 – Dec 2021",
            "bullets": ["Built CI/CD pipeline with Terraform."],
        },
    ],
    "education": [{"degree": "B.S. Computer Science", "school": "State University", "year": "2018"}],
    "certifications": ["AWS Solutions Architect"],
    "skills": {"languages": ["Python", "Go", "SQL"], "infrastructure": ["AWS", "Docker", "Terraform"]},
}

JOB = {
    "id": 7,
    "title": "Senior Backend Engineer",
    "company": "Initech",
    "tech_stack": ["Python", "Kubernetes", "GraphQL"],
    "requirements": ["Python"],
    "description_raw": (
        "Initech needs a Senior Backend Engineer to run Python microservices on Kubernetes with GraphQL APIs. "
        "You will lead incident response and mentor engineers across the platform organisation."
    ),
}


def _s(ei, bi, text, **extra):
    return {"experience_index": ei, "bullet_index": bi, "suggestion": text, "reason": "Stronger verb.", **extra}


class TestValidator:
    def test_plain_rewording_is_kept_with_original_from_master(self):
        out = validate_suggestion(
            _s(0, 0, "Led the backend team building microservices.", original="MODEL LIED", needs_metric=True),
            RESUME, JOB,
        )
        assert out == {
            "experience_index": 0,
            "bullet_index": 0,
            "original": "Responsible for the backend team building microservices.",
            "suggestion": "Led the backend team building microservices.",
            "reason": "Stronger verb.",
            "needs_metric": False,  # computed, not trusted
        }

    def test_invented_number_is_dropped(self):
        assert validate_suggestion(_s(0, 0, "Led the backend team of 12 building microservices."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 2, "Resolved 50+ customer escalations weekly."), RESUME, JOB) is None

    def test_existing_number_may_be_kept_but_not_changed(self):
        ok = validate_suggestion(_s(0, 1, "Cut latency by 40% by designing event-driven architecture."), RESUME, JOB)
        assert ok and ok["needs_metric"] is False
        assert validate_suggestion(_s(0, 1, "Cut latency by 45% with event-driven architecture."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 1, "Cut latency by 400% with event-driven architecture."), RESUME, JOB) is None

    def test_number_from_another_bullet_does_not_count(self):
        # "40" exists in bullet (0, 1) but not in bullet (0, 2)
        assert validate_suggestion(_s(0, 2, "Resolved 40 customer escalations."), RESUME, JOB) is None

    def test_spelled_out_numbers_are_dropped(self):
        assert validate_suggestion(_s(0, 0, "Led the backend team of five building microservices."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 2, "Resolved dozens of customer escalations."), RESUME, JOB) is None

    def test_placeholder_sets_needs_metric(self):
        out = validate_suggestion(
            _s(0, 2, "Resolved customer escalations, improving satisfaction by [X%].", needs_metric=False),
            RESUME, JOB,
        )
        assert out and out["needs_metric"] is True

    def test_more_than_one_placeholder_is_dropped(self):
        two = _s(0, 2, "Resolved [N] customer escalations per week, improving satisfaction by [X%].")
        assert validate_suggestion(two, RESUME, JOB) is None

    def test_impact_wording_without_a_number_is_kept(self):
        out = validate_suggestion(
            _s(0, 2, "Resolved customer escalations quickly, measurably improving satisfaction."), RESUME, JOB,
        )
        assert out and out["needs_metric"] is False

    def test_digits_inside_a_placeholder_are_allowed_outside_are_not(self):
        assert validate_suggestion(_s(0, 2, "Resolved [10-20] customer escalations weekly."), RESUME, JOB)
        assert validate_suggestion(_s(0, 2, "Resolved [N] customer escalations in 30 days."), RESUME, JOB) is None

    def test_malformed_brackets_are_dropped(self):
        assert validate_suggestion(_s(0, 2, "Resolved [N customer escalations."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 2, "Resolved [" + "x" * 60 + "] customer escalations."), RESUME, JOB) is None

    def test_invented_tool_or_employer_is_dropped(self):
        assert validate_suggestion(_s(1, 0, "Built CI/CD pipeline with Terraform and Jenkins."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 2, "Handled customer escalations for Globex accounts."), RESUME, JOB) is None

    def test_tool_from_elsewhere_in_the_resume_is_allowed(self):
        assert validate_suggestion(_s(1, 0, "Built CI/CD pipeline with Terraform on AWS."), RESUME, JOB)

    def test_job_keyword_the_resume_lacks_is_dropped_even_in_lower_case(self):
        assert validate_suggestion(_s(0, 0, "Led the backend team building kubernetes microservices."), RESUME, JOB) is None
        assert validate_suggestion(_s(0, 0, "Led the backend team building graphql microservices."), RESUME, JOB) is None

    @pytest.mark.parametrize("item", [
        None, "text", {}, _s(9, 0, "x"), _s(0, 9, "x"), _s(-1, 0, "x"), _s("a", 0, "x"), _s(True, 0, "Led it."),
        _s(0, 0, ""), _s(0, 0, None), _s(0, 0, "Responsible for the backend team building microservices."),
        _s(0, 0, "Led " + "very " * 100 + "long."),
    ])
    def test_invalid_items_are_dropped(self, item):
        assert validate_suggestion(item, RESUME, JOB) is None

    def test_list_validation_dedupes_and_caps(self):
        raw = {"suggestions": [
            _s(0, 0, "Led the backend team building microservices."),
            _s(0, 0, "Directed the backend team building microservices."),
            _s(0, 2, "Resolved 99 customer escalations."),
            "junk",
        ]}
        out = validate_suggestions(raw, RESUME, JOB)
        assert [(s["experience_index"], s["bullet_index"]) for s in out] == [(0, 0)]
        assert validate_suggestions("nonsense", RESUME, JOB) == []
        assert validate_suggestions([_s(1, 0, "Automated CI/CD pipeline with Terraform.")], RESUME, JOB)  # bare list


class TestSuggestBulletRewrites:
    def test_calls_ai_with_guidance_and_hard_rules(self):
        reply = {"suggestions": [
            _s(0, 0, "Led the backend team building microservices."),
            _s(0, 2, "Resolved 50 customer escalations."),
        ]}
        with patch("modules.resume_suggestions.call_ai_json", return_value=reply) as mock_ai:
            out = resume_suggestions.suggest_bullet_rewrites(JOB, RESUME)
        assert len(out) == 1 and out[0]["suggestion"].startswith("Led")
        prompt = mock_ai.call_args.args[0]
        system = mock_ai.call_args.kwargs["system"]
        assert "Initech" in prompt and '"e": 0' in prompt and "Helped with customer escalations." in prompt
        assert system.startswith(resume_skills.GUIDANCE_BEGIN)
        for name in ("resume-bullet-writer", "resume-quantifier", "tech-resume-optimizer"):
            assert f"--- guidance: {name} ---" in system
        # the app's rules come after the reference block
        assert system.index(resume_skills.GUIDANCE_END) < system.index("APPLICATION RULES")
        assert "NEVER invent facts" in system and "[X%]" in system and "needs_metric" in system
        # impact wording first; a placeholder only when the number is the point, never two
        assert "Prefer wording that conveys impact without a number" in system
        assert "whole point of the bullet" in system and "Never more than one placeholder" in system
        assert "At most two placeholders" not in system

    def test_tech_guidance_only_for_technical_jobs(self):
        job = {"title": "Office Manager", "company": "X", "description_raw": "Manage the office."}
        assert resume_suggestions.is_technical_job(JOB) is True
        assert resume_suggestions.is_technical_job(job) is False
        with patch("modules.resume_suggestions.call_ai_json", return_value={"suggestions": []}) as mock_ai:
            resume_suggestions.suggest_bullet_rewrites(job, RESUME)
        assert "tech-resume-optimizer" not in mock_ai.call_args.kwargs["system"]

    def test_no_bullets_means_no_ai_call(self):
        with patch("modules.resume_suggestions.call_ai_json") as mock_ai:
            assert resume_suggestions.suggest_bullet_rewrites(JOB, {"experience": []}) == []
        mock_ai.assert_not_called()

    def test_ai_failure_propagates(self):
        with patch("modules.resume_suggestions.call_ai_json", side_effect=RuntimeError("no provider")), \
             pytest.raises(RuntimeError):
            resume_suggestions.suggest_bullet_rewrites(JOB, RESUME)


class TestTailor:
    def _tailor(self, reply):
        with patch("modules.tailor._load_master_resume", return_value=RESUME), \
             patch("modules.tailor.call_ai_json", return_value=reply) as mock_ai:
            return tailor.tailor_resume(JOB), mock_ai

    def test_system_prompt_has_guidance_then_rules(self):
        _, mock_ai = self._tailor({"summary": "Backend engineer building Python microservices.", "experience": []})
        system = mock_ai.call_args.kwargs["system"]
        assert "--- guidance: resume-tailor ---" in system and "--- guidance: resume-ats-optimizer ---" in system
        assert system.index(resume_skills.GUIDANCE_END) < system.index("APPLICATION RULES")
        assert "REORDER" in mock_ai.call_args.args[0] or "reorder" in mock_ai.call_args.args[0]
        assert "priority_keywords" in mock_ai.call_args.args[0] and "skills_order" in mock_ai.call_args.args[0]

    def test_bullets_can_only_be_reordered(self):
        reordered = list(reversed(RESUME["experience"][0]["bullets"]))
        out, _ = self._tailor({
            "summary": "Backend engineer building Python microservices.",
            "experience": [
                {"bullets": reordered},
                {"bullets": ["Built CI/CD pipeline with Terraform and Kubernetes."]},  # reworded -> reverted
            ],
        })
        assert out["experience"][0]["bullets"] == reordered
        assert out["experience"][1]["bullets"] == RESUME["experience"][1]["bullets"]
        assert out["summary"] == "Backend engineer building Python microservices."

    def test_priority_keywords_limited_to_what_the_resume_supports(self):
        out, _ = self._tailor({
            "summary": RESUME["summary"], "experience": [],
            "priority_keywords": ["Python", "Kubernetes", "microservices", "GraphQL", "AWS", "Python", 5],
        })
        assert out["priority_keywords"] == ["Python", "microservices", "AWS"]

    def test_skills_are_reordered_never_added_or_removed(self):
        out, _ = self._tailor({
            "summary": RESUME["summary"], "experience": [],
            "skills_order": ["terraform", "Kubernetes", "SQL", "Python"],
        })
        assert out["skills_order"] == ["Terraform", "SQL", "Python", "Go", "AWS", "Docker"]
        assert out["skills"] == {"languages": ["SQL", "Python", "Go"], "infrastructure": ["Terraform", "AWS", "Docker"]}
        flat = [s for items in out["skills"].values() for s in items]
        assert sorted(flat) == sorted(s for items in RESUME["skills"].values() for s in items)
        assert RESUME["skills"]["languages"] == ["Python", "Go", "SQL"]  # master untouched

    def test_summary_with_unsupported_skill_or_number_is_reverted(self):
        out, _ = self._tailor({"summary": "Kubernetes expert running Python microservices.", "experience": []})
        assert out["summary"] == RESUME["summary"]
        out, _ = self._tailor({"summary": "Backend engineer with 12 years in Python.", "experience": []})
        assert out["summary"] == RESUME["summary"]
        out, _ = self._tailor({"summary": "Backend engineer with 8 years in Python and Go.", "experience": []})
        assert out["summary"] == "Backend engineer with 8 years in Python and Go."

    def test_non_dict_reply_falls_back_to_master_content(self):
        out, _ = self._tailor(["not", "a", "dict"])
        assert out["experience"][0]["bullets"] == RESUME["experience"][0]["bullets"]
        assert out["summary"] == RESUME["summary"]


class TestOverrides:
    def test_apply_by_master_text_survives_reordering(self):
        tailored = {**RESUME, "experience": [
            {**RESUME["experience"][0], "bullets": list(reversed(RESUME["experience"][0]["bullets"]))},
            RESUME["experience"][1],
        ]}
        out = tailor.apply_overrides(
            tailored, RESUME, [{"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."}]
        )
        assert out["experience"][0]["bullets"] == [
            "Helped with customer escalations.",
            "Designed event-driven architecture reducing latency by 40%.",
            "Led the backend team.",
        ]
        assert RESUME["experience"][0]["bullets"][0].startswith("Responsible")  # master untouched
        assert tailored["experience"][0]["bullets"][2].startswith("Responsible")  # input untouched

    def test_stale_or_invalid_overrides_are_skipped(self):
        overrides = [
            {"experience_index": 0, "bullet_index": 0, "text": "New", "original": "something else"},
            {"experience_index": 5, "bullet_index": 0, "text": "New"},
            {"experience_index": 0, "bullet_index": 9, "text": "New"},
            {"experience_index": 0, "bullet_index": 1, "text": "  "},
            {"bullet_index": 1, "text": "New"},
        ]
        assert tailor.apply_overrides(RESUME, RESUME, overrides)["experience"] == RESUME["experience"]

    def test_job_docx_applies_overrides_and_blocks_placeholders(self, tmp_path):
        job_id = db.create_job(title="Engineer", company="Initech", url="https://example.com/ov1")
        db.set_resume_override(job_id, 0, 2, "Resolved [N] customer escalations per week.", RESUME["experience"][0]["bullets"][2])
        out = tmp_path / "r.docx"
        with pytest.raises(tailor.PlaceholderError) as err:
            tailor.generate_job_resume_docx(job_id, str(out), master=RESUME)
        assert "role 1, bullet 3" in str(err.value) and "[N]" in str(err.value)
        assert not out.exists()

        db.set_resume_override(job_id, 0, 2, "Resolved 15 customer escalations per week.", RESUME["experience"][0]["bullets"][2])
        resume = tailor.generate_job_resume_docx(job_id, str(out), master=RESUME)
        assert out.exists()
        assert resume["experience"][0]["bullets"][2] == "Resolved 15 customer escalations per week."
        from docx import Document
        assert "Resolved 15 customer escalations per week." in "\n".join(p.text for p in Document(str(out)).paragraphs)

    def test_db_roundtrip_and_cascade(self):
        job_id = db.create_job(title="Engineer", company="Initech", url="https://example.com/ov2")
        other = db.create_job(title="Engineer", company="Other", url="https://example.com/ov3")
        db.set_resume_override(job_id, 0, 1, " First ", "orig")
        db.set_resume_override(job_id, 0, 1, "Second", "orig")
        db.set_resume_override(job_id, 1, 0, "Third")
        rows = db.get_resume_overrides(job_id)
        assert [(r["experience_index"], r["bullet_index"], r["text"], r["original"]) for r in rows] == [
            (0, 1, "Second", "orig"), (1, 0, "Third", None),
        ]
        assert rows[0]["updated_at"]
        assert db.get_resume_overrides(other) == []
        db.set_resume_override(job_id, 1, 0, "")  # empty text deletes
        assert len(db.get_resume_overrides(job_id)) == 1
        db.delete_job(job_id)
        assert db.get_resume_overrides(job_id) == []


class TestCoverLetterAndInterviewPrep:
    def test_cover_letter_gets_guidance_and_keeps_plain_text_output(self):
        job = {**JOB, "description_raw": JOB["description_raw"]}
        with patch("modules.cover_letter._load_master_resume", return_value=RESUME), \
             patch("modules.cover_letter._load_candidate_profile", return_value={}), \
             patch("modules.cover_letter.call_ai", return_value="Letter body.") as mock_ai:
            assert cover_letter.generate_cover_letter(job) == "Letter body."
        system = mock_ai.call_args.kwargs["system"]
        assert "--- guidance: cover-letter-generator ---" in system
        assert system.index(resume_skills.GUIDANCE_END) < system.index("APPLICATION RULES")
        assert "Never invent" in system

    def test_interview_prep_gets_guidance_and_keeps_shape(self):
        reply = {"behavioral": ["q1"], "technical": ["q2", ""], "company_fit": "oops", "extra": ["x"]}
        with patch("modules.interview_prep._load_profile", return_value={}), \
             patch("modules.interview_prep.call_ai_json", return_value=reply) as mock_ai:
            out = interview_prep.generate_interview_questions(JOB)
        assert out == {"behavioral": ["q1"], "technical": ["q2"], "company_fit": [], "questions_to_ask": []}
        system = mock_ai.call_args.kwargs["system"]
        assert "--- guidance: interview-prep-generator ---" in system
        assert system.index(resume_skills.GUIDANCE_END) < system.index("APPLICATION RULES")

    def test_generation_still_works_without_the_vendored_files(self, tmp_path):
        caches = (resume_skills._skill_names, resume_skills._read_raw, resume_skills.load_skill)
        with patch.object(resume_skills, "SKILLS_DIR", tmp_path / "missing"):
            for cache in caches:
                cache.cache_clear()
            try:
                assert interview_prep._interview_prep_system_prompt() == interview_prep.INTERVIEW_PREP_RULES
                assert tailor._tailoring_system_prompt() == tailor.TAILORING_RULES
            finally:
                for cache in caches:
                    cache.cache_clear()
