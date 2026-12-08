"""Tests for modules/tailor.py — resume tailoring and .docx generation."""
from docx import Document

from modules.tailor import _validate_tailored, generate_resume_docx

SAMPLE_MASTER = {
    "contact": {"name": "Jane Doe", "email": "jane.doe@example.com"},
    "summary": "Master summary written for nobody in particular.",
    "experience": [
        {
            "title": "Senior Software Engineer",
            "company": "Acme Corp",
            "dates": "Jan 2022 – Present",
            "bullets": ["Bullet A", "Bullet B", "Bullet C"],
        }
    ],
    # education is a LIST of entries — this is the real schema.
    "education": [
        {"degree": "B.S. Computer Science", "school": "State University", "year": "2018"}
    ],
    "certifications": ["AWS Solutions Architect"],
    "skills": {
        "languages": ["Python", "Go"],
        "infrastructure": ["AWS", "Docker"],
    },
}


def _docx_text(path) -> str:
    doc = Document(str(path))
    return "\n".join(p.text for p in doc.paragraphs)


class TestGenerateResumeDocx:
    def test_education_list_does_not_crash_and_renders(self, tmp_path):
        # Regression: education is a list, not a dict — this used to raise
        # AttributeError: 'list' object has no attribute 'get'.
        out = tmp_path / "resume.docx"
        generate_resume_docx(SAMPLE_MASTER, str(out))
        assert out.exists()
        text = _docx_text(out)
        assert "B.S. Computer Science" in text
        assert "State University" in text
        assert "2018" in text

    def test_skills_section_is_rendered(self, tmp_path):
        out = tmp_path / "resume.docx"
        generate_resume_docx(SAMPLE_MASTER, str(out))
        text = _docx_text(out)
        assert "SKILLS" in text  # headings are rendered upper-case
        assert "Python, Go" in text
        assert "Languages:" in text

    def test_legacy_single_dict_education_still_works(self, tmp_path):
        resume = {**SAMPLE_MASTER, "education": {"degree": "M.S.", "school": "MIT", "year": "2020"}}
        out = tmp_path / "resume.docx"
        generate_resume_docx(resume, str(out))
        assert "M.S." in _docx_text(out)


class TestValidateTailored:
    def test_added_bullet_is_reverted_to_master(self):
        tailored = {
            "experience": [
                {
                    "title": "x",
                    "company": "y",
                    "dates": "z",
                    "bullets": ["Bullet A", "Bullet B", "Bullet C", "FABRICATED"],
                }
            ]
        }
        result = _validate_tailored(tailored, SAMPLE_MASTER)
        assert result["experience"][0]["bullets"] == ["Bullet A", "Bullet B", "Bullet C"]

    def test_removed_bullet_is_reverted_to_master(self):
        tailored = {"experience": [{"bullets": ["Bullet A"]}]}
        result = _validate_tailored(tailored, SAMPLE_MASTER)
        assert result["experience"][0]["bullets"] == ["Bullet A", "Bullet B", "Bullet C"]

    def test_pure_reorder_is_preserved(self):
        reordered = ["Bullet C", "Bullet A", "Bullet B"]
        tailored = {"experience": [{"bullets": list(reordered)}]}
        result = _validate_tailored(tailored, SAMPLE_MASTER)
        assert result["experience"][0]["bullets"] == reordered

    def test_title_company_dates_forced_from_master(self):
        tailored = {
            "experience": [
                {"title": "HACKED", "company": "HACKED", "dates": "HACKED",
                 "bullets": ["Bullet A", "Bullet B", "Bullet C"]}
            ]
        }
        result = _validate_tailored(tailored, SAMPLE_MASTER)
        exp = result["experience"][0]
        assert exp["title"] == "Senior Software Engineer"
        assert exp["company"] == "Acme Corp"
        assert exp["dates"] == "Jan 2022 – Present"

    def test_skills_and_education_preserved_from_master(self):
        tailored = {"experience": [], "skills": {"languages": ["Fabricated"]}, "education": []}
        result = _validate_tailored(tailored, SAMPLE_MASTER)
        assert result["skills"] == SAMPLE_MASTER["skills"]
        assert result["education"] == SAMPLE_MASTER["education"]

    def test_blank_summary_falls_back_to_master(self):
        for bad in ("", "   ", None, 123):
            result = _validate_tailored({"experience": [], "summary": bad}, SAMPLE_MASTER)
            assert result["summary"] == SAMPLE_MASTER["summary"]

    def test_rewritten_summary_is_kept(self):
        result = _validate_tailored(
            {"experience": [], "summary": "Tailored for this specific role."}, SAMPLE_MASTER
        )
        assert result["summary"] == "Tailored for this specific role."
