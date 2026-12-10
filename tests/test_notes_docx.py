"""Tests for the interview prep .docx export (modules/notes_docx.py and its route). No AI."""
import io
from pathlib import Path
from unittest.mock import patch

import pytest
from docx import Document
from fastapi.testclient import TestClient

import db
from modules.notes_docx import notes_to_docx

NOTES = """## Interview prep

### Behavioral
- Tell me about a time you **led** an incident.
- How do you handle `on-call` load?

### Questions to ask
1. What does success look like in 90 days?

A closing paragraph
over two lines."""


def _paragraphs(path):
    return [(p.style.name, p.text) for p in Document(str(path)).paragraphs]


class TestNotesToDocx:
    def test_headings_lists_and_paragraphs(self, tmp_path):
        out = notes_to_docx(NOTES, tmp_path / "prep.docx", title="Interview prep: Staff Engineer at Acme")
        paras = _paragraphs(out)
        assert paras[0] == ("Heading 1", "Interview prep: Staff Engineer at Acme")
        assert ("Heading 2", "Interview prep") in paras
        assert ("Heading 3", "Behavioral") in paras
        assert ("List Bullet", "Tell me about a time you led an incident.") in paras
        assert ("List Bullet", "How do you handle on-call load?") in paras
        assert ("List Number", "What does success look like in 90 days?") in paras
        assert ("Normal", "A closing paragraph over two lines.") in paras

    def test_bold_is_a_bold_run(self, tmp_path):
        doc = Document(str(notes_to_docx("- Tell me about **leading** it.", tmp_path / "b.docx")))
        runs = [(r.text, bool(r.bold)) for r in doc.paragraphs[0].runs]
        assert ("leading", True) in runs

    def test_legacy_markers_read_like_on_screen(self, tmp_path):
        legacy = "=== AI Interview Prep ===\n** Technical **\n  → Explain eventual consistency."
        paras = _paragraphs(notes_to_docx(legacy, tmp_path / "l.docx"))
        assert ("Heading 2", "AI Interview Prep") in paras
        assert ("Heading 3", "Technical") in paras
        assert ("List Bullet", "Explain eventual consistency.") in paras

    def test_control_characters_are_dropped(self, tmp_path):
        paras = _paragraphs(notes_to_docx("Odd\x00 text\x1b here", tmp_path / "c.docx"))
        assert paras == [("Normal", "Odd text here")]

    def test_refuses_a_path_outside_output_or_temp(self):
        with pytest.raises(ValueError):
            notes_to_docx("x", Path.home() / "not-allowed" / "prep.docx")


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        from api import app

        yield TestClient(app)


class TestInterviewPrepDocxRoute:
    def test_streams_a_docx_named_from_the_job_id(self, client):
        job_id = db.create_job(title="Staff Engineer", company="Acme / Co", url="https://example.com/prep-1",
                               interview_notes=NOTES)
        with patch("modules.ai_client.call_ai", side_effect=AssertionError("no AI")):
            res = client.get(f"/api/jobs/{job_id}/interview-prep.docx")
        assert res.status_code == 200
        assert f'filename="interview-prep-{job_id}.docx"' in res.headers["content-disposition"]
        assert "Acme" not in res.headers["content-disposition"]
        assert res.headers["content-type"].startswith("application/vnd.openxmlformats")
        doc = Document(io.BytesIO(res.content))
        assert doc.paragraphs[0].text == "Interview prep: Staff Engineer at Acme / Co"
        assert any(p.text == "What does success look like in 90 days?" for p in doc.paragraphs)

    def test_404_without_notes_or_job(self, client):
        job_id = db.create_job(title="X", company="Y", url="https://example.com/prep-2")
        res = client.get(f"/api/jobs/{job_id}/interview-prep.docx")
        assert res.status_code == 404
        assert "Generate questions" in res.json()["detail"]
        assert client.get("/api/jobs/99999/interview-prep.docx").status_code == 404
