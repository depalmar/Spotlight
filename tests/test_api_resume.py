"""Tests for api_resume.py — ATS résumé builder endpoints."""
import io
import json
from unittest.mock import patch

import pytest
from docx import Document
from fastapi.testclient import TestClient

import db

MASTER = {
    "contact": {"name": "Jane Doe", "location": "San Francisco, CA", "email": "jane.doe@example.com"},
    "summary": "Backend engineer with 8 years building distributed systems in Python.",
    "experience": [
        {
            "title": "Senior Software Engineer",
            "company": "Acme Corp",
            "dates": "Jan 2022 – Present",
            "bullets": [
                "Responsible for the backend team building microservices.",
                "Designed event-driven architecture reducing latency by 40%.",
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
    "skills": {"languages": ["Python", "Go"], "infrastructure": ["AWS", "Terraform"]},
}


@pytest.fixture
def master_path(tmp_path):
    path = tmp_path / "master_resume.json"
    path.write_text(json.dumps(MASTER), encoding="utf-8")
    return path


@pytest.fixture
def client(master_path):
    with patch("api.API_SECRET", ""), patch("api.MASTER_RESUME_PATH", master_path):
        from api import app

        yield TestClient(app)


@pytest.fixture
def job_id():
    return db.create_job(
        title="Senior Backend Engineer",
        company="Initech",
        url="https://example.com/jobs/ats-1",
        description_raw=(
            "Initech needs a Senior Backend Engineer to run Python microservices on Kubernetes with GraphQL. "
            "Terraform and AWS experience required."
        ),
        requirements=["Python", "Kubernetes"],
        tech_stack=["Python", "GraphQL", "Terraform"],
    )


def _put(client, job_id, *items):
    return client.put(f"/api/jobs/{job_id}/resume-overrides", json={"overrides": list(items)})


class TestAtsEndpoints:
    def test_job_report(self, client, job_id):
        res = client.get(f"/api/jobs/{job_id}/ats")
        assert res.status_code == 200
        data = res.json()
        assert set(data["keyword_coverage"]) == {"matched", "missing", "pct"}
        assert "Python" in data["keyword_coverage"]["matched"]
        assert "Kubernetes" in data["keyword_coverage"]["missing"]
        assert 0 <= data["score"] <= 100
        assert data["format_checks"] and data["section_checks"]
        assert data["attribution"] == "ATS guidance adapted from ResumeSkills (MIT)"

    def test_job_report_makes_no_ai_call(self, client, job_id):
        with patch("modules.ai_client.call_ai", side_effect=AssertionError("no AI")):
            assert client.get(f"/api/jobs/{job_id}/ats").status_code == 200

    def test_job_report_reflects_accepted_overrides(self, client, job_id):
        before = client.get(f"/api/jobs/{job_id}/ats").json()
        # A row saved before accepted wording had to be bracket-free (PUT now refuses brackets).
        db.set_resume_override(job_id, 0, 0, "Led the backend team running Kubernetes microservices for [N users].",
                               MASTER["experience"][0]["bullets"][0])
        after = client.get(f"/api/jobs/{job_id}/ats").json()
        assert "Kubernetes" in after["keyword_coverage"]["matched"]
        assert after["keyword_coverage"]["pct"] > before["keyword_coverage"]["pct"]
        failed = {c["id"] for c in after["format_checks"] if not c["passed"]}
        assert failed == {"no_placeholders"}

    def test_master_report_has_no_keywords(self, client):
        data = client.get("/api/resume/ats").json()
        assert data["keyword_coverage"] == {"matched": [], "missing": [], "pct": 0}
        assert data["score"] == 100

    def test_404_and_missing_master(self, client, job_id, tmp_path):
        assert client.get("/api/jobs/99999/ats").status_code == 404
        with patch("api.MASTER_RESUME_PATH", tmp_path / "nope.json"):
            assert client.get(f"/api/jobs/{job_id}/ats").status_code == 400
            assert client.get("/api/resume/ats").status_code == 400

    def test_tailored_summary_from_notes_is_used_when_supported(self, client, job_id):
        notes = (
            "=== Tailored for: Senior Backend Engineer at Initech ===\n\n📋 TAILORED SUMMARY\n"
            "Backend engineer building Python microservices with Terraform.\n\n🎯 PRIORITY SKILLS (1)\nPython\n\n"
            "📌 BULLETS TO FEATURE\n  → Designed event-driven architecture reducing latency by 40%.\n"
        )
        db.update_job(job_id, tailoring_notes=notes)
        res = client.get(f"/api/jobs/{job_id}/ats-resume.docx")
        text = "\n".join(p.text for p in Document(io.BytesIO(res.content)).paragraphs)
        assert "Backend engineer building Python microservices with Terraform." in text
        assert text.index("Designed event-driven") < text.index("Responsible for the backend team")


class TestSuggestionsEndpoint:
    def test_returns_validated_suggestions(self, client, job_id):
        reply = {"suggestions": [
            {"experience_index": 0, "bullet_index": 0, "suggestion": "Led the backend team building microservices for [N users].",
             "reason": "Active verb.", "needs_metric": False},
            {"experience_index": 0, "bullet_index": 1, "suggestion": "Cut latency by 60% with event-driven design.",
             "reason": "Invented."},
        ]}
        with patch("modules.resume_suggestions.call_ai_json", return_value=reply):
            res = client.post(f"/api/jobs/{job_id}/resume-suggestions")
        assert res.status_code == 200
        suggestions = res.json()["suggestions"]
        assert len(suggestions) == 1
        assert suggestions[0]["needs_metric"] is True
        assert suggestions[0]["original"] == MASTER["experience"][0]["bullets"][0]
        assert db.get_resume_overrides(job_id) == []  # never applied automatically

    def test_502_with_public_message_when_ai_unavailable(self, client, job_id):
        with patch("modules.resume_suggestions.call_ai_json", side_effect=RuntimeError("secret provider detail")):
            res = client.post(f"/api/jobs/{job_id}/resume-suggestions")
        assert res.status_code == 502
        assert "unavailable" in res.json()["detail"]
        assert "secret provider detail" not in res.text

    def test_404(self, client):
        assert client.post("/api/jobs/99999/resume-suggestions").status_code == 404


class TestOverridesEndpoints:
    def test_put_get_delete_roundtrip(self, client, job_id, master_path):
        res = _put(client, job_id,
                   {"experience_index": 0, "bullet_index": 0, "text": "  Led the backend\n team. "},
                   {"experience_index": 1, "bullet_index": 0, "text": "Automated CI/CD with Terraform for 12 services."})
        assert res.status_code == 200
        items = res.json()["overrides"]
        assert [(i["experience_index"], i["bullet_index"], i["text"], i["needs_metric"], i["stale"]) for i in items] == [
            (0, 0, "Led the backend team.", False, False),
            (1, 0, "Automated CI/CD with Terraform for 12 services.", False, False),
        ]
        assert items[0]["original"] == MASTER["experience"][0]["bullets"][0]
        assert client.get(f"/api/jobs/{job_id}/resume-overrides").json()["overrides"] == items

        res = _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": ""})  # empty deletes
        assert [i["experience_index"] for i in res.json()["overrides"]] == [1]
        # the master résumé file is never written
        assert json.loads(master_path.read_text(encoding="utf-8")) == MASTER

    @pytest.mark.parametrize("text", [
        "Automated CI/CD with Terraform for [N] services.", "Cut deploy time by [X%", "Cut deploy time by 20%]",
    ])
    def test_brackets_are_refused_and_nothing_is_stored(self, client, job_id, text):
        res = _put(client, job_id,
                   {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."},
                   {"experience_index": 1, "bullet_index": 0, "text": text})
        assert res.status_code == 422
        assert "placeholder" in res.json()["detail"]
        assert db.get_resume_overrides(job_id) == []

    def test_legacy_placeholder_row_is_flagged(self, client, job_id):
        db.set_resume_override(job_id, 1, 0, "Automated CI/CD with Terraform for [N] services.",
                               MASTER["experience"][1]["bullets"][0])
        item = client.get(f"/api/jobs/{job_id}/resume-overrides").json()["overrides"][0]
        assert item["needs_metric"] is True
        # Undo (empty text) still clears it.
        assert _put(client, job_id, {"experience_index": 1, "bullet_index": 0, "text": ""}).json() == {"overrides": []}

    def test_overrides_are_per_job(self, client, job_id):
        other = db.create_job(title="X", company="Y", url="https://example.com/jobs/ats-2")
        _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."})
        assert client.get(f"/api/jobs/{other}/resume-overrides").json() == {"overrides": []}

    def test_index_validation_is_all_or_nothing(self, client, job_id):
        res = _put(client, job_id,
                   {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."},
                   {"experience_index": 0, "bullet_index": 7, "text": "Nope."})
        assert res.status_code == 422
        assert db.get_resume_overrides(job_id) == []
        assert _put(client, job_id, {"experience_index": 9, "bullet_index": 0, "text": "x"}).status_code == 422
        assert _put(client, job_id, {"experience_index": -1, "bullet_index": 0, "text": "x"}).status_code == 422

    def test_text_length_is_capped(self, client, job_id):
        res = _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": "x" * 601})
        assert res.status_code == 422
        assert client.put(f"/api/jobs/{job_id}/resume-overrides", json={}).status_code == 422

    def test_text_equal_to_master_removes_the_override(self, client, job_id):
        _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."})
        res = _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": MASTER["experience"][0]["bullets"][0]})
        assert res.json() == {"overrides": []}

    def test_stale_override_is_flagged_and_not_applied(self, client, job_id, master_path):
        _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team."})
        changed = json.loads(json.dumps(MASTER))
        changed["experience"][0]["bullets"][0] = "Completely different bullet."
        master_path.write_text(json.dumps(changed), encoding="utf-8")
        item = client.get(f"/api/jobs/{job_id}/resume-overrides").json()["overrides"][0]
        assert item["stale"] is True
        docx = client.get(f"/api/jobs/{job_id}/ats-resume.docx")
        text = "\n".join(p.text for p in Document(io.BytesIO(docx.content)).paragraphs)
        assert "Completely different bullet." in text and "Led the backend team." not in text

    def test_404(self, client):
        assert client.get("/api/jobs/99999/resume-overrides").status_code == 404
        assert _put(client, 99999, {"experience_index": 0, "bullet_index": 0, "text": "x"}).status_code == 404


class TestDocxExport:
    def test_export_applies_overrides_and_names_the_file(self, client, job_id):
        _put(client, job_id, {"experience_index": 0, "bullet_index": 0, "text": "Led the backend team building microservices."})
        res = client.get(f"/api/jobs/{job_id}/ats-resume.docx")
        assert res.status_code == 200
        assert "Jane_Doe_Resume.docx" in res.headers["content-disposition"]
        doc = Document(io.BytesIO(res.content))
        text = "\n".join(p.text for p in doc.paragraphs)
        assert "Led the backend team building microservices." in text
        assert "Responsible for the backend team" not in text
        assert not doc.tables

    def test_placeholder_blocks_export_and_lists_bullets(self, client, job_id):
        # Rows saved before PUT refused brackets can still hold a placeholder.
        db.set_resume_override(job_id, 1, 0, "Cut deploy time by [X%] with Terraform.", MASTER["experience"][1]["bullets"][0])
        res = client.get(f"/api/jobs/{job_id}/ats-resume.docx")
        assert res.status_code == 409
        detail = res.json()["detail"]
        assert "real numbers" in detail["message"]
        assert detail["bullets"] == [{
            "experience_index": 1, "bullet_index": 0,
            "text": "Cut deploy time by [X%] with Terraform.", "placeholders": ["[X%]"],
        }]


class TestSkillsEndpoint:
    def test_lists_skills_with_source(self, client):
        data = client.get("/api/resume-skills").json()
        assert {"name": "resume-ats-optimizer", "title": "Resume ATS Optimizer"} in data["skills"]
        assert set(data["skills"][0]) == {"name", "title"}
        assert data["source"]["license"] == "MIT"
        assert len(data["source"]["commit"]) == 40
        assert data["source"]["url"] == "https://github.com/Paramchoudhary/ResumeSkills"


class TestAuth:
    def test_secret_is_enforced(self, master_path, job_id):
        with patch("api.API_SECRET", "s3cret"), patch("api.MASTER_RESUME_PATH", master_path):
            from api import app

            c = TestClient(app)
            for method, path in [
                ("get", f"/api/jobs/{job_id}/ats"), ("post", f"/api/jobs/{job_id}/resume-suggestions"),
                ("get", f"/api/jobs/{job_id}/resume-overrides"), ("get", f"/api/jobs/{job_id}/ats-resume.docx"),
                ("get", "/api/resume/ats"), ("get", "/api/resume-skills"),
            ]:
                assert getattr(c, method)(path).status_code == 401, path
            assert c.get("/api/resume/ats", headers={"X-API-Secret": "s3cret"}).status_code == 200


class TestTailoringFile:
    def test_structured_tailoring_file_wins_over_notes(self, client, job_id):
        import api

        api.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
        (api.OUTPUT_DIR / f"tailoring_{job_id}.json").write_text(
            '{"tailored_summary": "Backend engineer building Python microservices with Terraform.", '
            '"bullets_to_emphasize": ["Designed event-driven architecture reducing latency by 40%."]}',
            encoding="utf-8",
        )
        db.update_job(job_id, tailoring_notes="=== Tailored for: X ===\n\n📋 TAILORED SUMMARY\nSomething older.\n")
        res = client.get(f"/api/jobs/{job_id}/ats-resume.docx")
        text = "\n".join(p.text for p in Document(io.BytesIO(res.content)).paragraphs)
        assert "Backend engineer building Python microservices with Terraform." in text
        assert "Something older." not in text
        assert text.index("Designed event-driven") < text.index("Responsible for the backend team")

    def test_tests_never_write_to_the_real_output_folder(self):
        import api
        import config

        real_output = config.BASE_DIR / "output"
        assert real_output != api.OUTPUT_DIR
        assert real_output != config.OUTPUT_DIR  # the generators' allowed folder is the test one too


def test_tailoring_notes_parser_reads_both_formats():
    from api_resume import _tailoring_from_notes

    old = ("=== Tailored for: X at Y ===\n\n📋 TAILORED SUMMARY\nOld summary here.\n\n"
           "📌 BULLETS TO FEATURE\n  → First bullet.\n  → Second bullet.\n")
    new = ("## Tailored for: X at Y\n\n### Tailored summary\nNew summary here.\n\n### Priority skills (1)\nPython\n\n"
           "### Bullets to feature\n- First bullet.\n- Second bullet.\n\n### Gaps to prepare for\n- A gap, not a bullet.\n")
    assert _tailoring_from_notes(old) == ("Old summary here.", ["First bullet.", "Second bullet."])
    assert _tailoring_from_notes(new) == ("New summary here.", ["First bullet.", "Second bullet."])
    assert _tailoring_from_notes("") == (None, [])
