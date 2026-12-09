"""Tests for modules/ats.py — deterministic ATS report (no AI)."""
from unittest.mock import patch

from docx import Document

from modules import ats
from modules.tailor import generate_resume_docx

RESUME = {
    "contact": {
        "name": "Jane Doe",
        "location": "San Francisco, CA",
        "email": "jane.doe@example.com",
        "linkedin": "linkedin.com/in/janedoe",
    },
    "summary": "Backend engineer building distributed systems in Python.",
    "experience": [
        {
            "title": "Senior Software Engineer",
            "company": "Acme Corp",
            "dates": "Jan 2022 – Present",
            "bullets": [
                "Lead backend team of 5 engineers building microservices on Kubernetes.",
                "Designed event-driven architecture reducing latency by 40%.",
            ],
        },
        {
            "title": "Software Engineer",
            "company": "StartupCo",
            "dates": "Jun 2018 – Dec 2021",
            "bullets": ["Built CI/CD pipeline with Terraform on Amazon Web Services."],
        },
    ],
    "education": [{"degree": "B.S. Computer Science", "school": "State University", "year": "2018"}],
    "certifications": ["AWS Solutions Architect"],
    "skills": {"languages": ["Python", "Go", "JavaScript"], "tools": ["PostgreSQL", "Docker"]},
}

JOB = {
    "title": "Backend Engineer",
    "company": "Initech",
    "requirements": ["Python", "K8s", "5+ years of experience with distributed systems"],
    "tech_stack": ["Postgres", "GraphQL", "JS"],
    "description_raw": (
        "Initech is hiring a Backend Engineer. You will build services in Python and Rust on AWS. "
        "You will own incident response for the platform. Incident response experience is a plus. "
        "Strong communication skills required."
    ),
}


def _terms(job):
    return [k["term"] for k in ats.extract_keywords(job)]


class TestNormalisation:
    def test_aliases_and_plurals(self):
        hay = ats.normalize_text("We use K8s, Postgres and Amazon Web Services; many APIs. Node, JS.")
        for term in ["Kubernetes", "PostgreSQL", "AWS", "API", "Node.js", "JavaScript"]:
            assert ats.text_contains(hay, term), term

    def test_whole_word_matching(self):
        hay = ats.normalize_text("Experience with JavaScript and Golang")
        assert not ats.text_contains(hay, "Java")
        assert ats.text_contains(hay, "Go")
        assert not ats.text_contains(ats.normalize_text("good pythonic code"), "Python")

    def test_tech_punctuation_survives(self):
        hay = ats.normalize_text("C++, C#, CI/CD and .NET experience.")
        for term in ["C++", "C#", "CI/CD", ".NET"]:
            assert ats.text_contains(hay, term), term


class TestKeywords:
    def test_lists_come_first_and_long_requirements_are_not_keywords(self):
        terms = _terms(JOB)
        assert terms[:3] == ["Postgres", "GraphQL", "JS"]
        assert "Python" in terms and "K8s" in terms
        assert not any("5+ years" in t for t in terms)

    def test_description_terms(self):
        terms = _terms(JOB)
        assert "Rust" in terms and "AWS" in terms
        assert "incident response" in terms  # repeated two-word phrase
        lowered = {t.lower() for t in terms}
        assert not lowered & {"initech", "experience", "skills", "strong", "you", "backend", "engineer"}

    def test_ambiguous_words_need_a_capital_mid_sentence(self):
        job = {"description_raw": "We go fast and rest well. You will write Go services with a REST interface."}
        terms = _terms(job)
        assert terms.count("Go") == 1
        assert "REST" in terms
        assert "go" not in terms and "rest" not in terms

    def test_no_job_or_empty_job(self):
        assert ats.extract_keywords(None) == []
        assert ats.extract_keywords({"title": "x"}) == []

    def test_html_is_stripped(self):
        assert "div" not in {t.lower() for t in _terms({"description_raw": "<div class='x'>Python</div><div>Kafka</div>"})}

    def test_keyword_cap(self):
        job = {"tech_stack": [f"Tool{i}x" for i in range(80)]}
        assert len(ats.extract_keywords(job)) == ats.MAX_KEYWORDS


class TestCoverage:
    def test_matched_and_missing(self):
        cov = ats.keyword_coverage(RESUME, JOB)
        assert {"Postgres", "JS", "Python", "K8s", "AWS"} <= set(cov["matched"])
        assert {"GraphQL", "Rust", "incident response"} <= set(cov["missing"])
        assert cov["pct"] == round(100 * len(cov["matched"]) / (len(cov["matched"]) + len(cov["missing"])))

    def test_no_keywords(self):
        assert ats.keyword_coverage(RESUME, None) == {"matched": [], "missing": [], "pct": 0, "total": 0}


class TestDates:
    def test_format_date_range(self):
        assert ats.format_date_range("Jan 2022 – Present") == "01/2022 - Present"
        assert ats.format_date_range("June 2018 - Dec 2021") == "06/2018 - 12/2021"
        assert ats.format_date_range("2019-2021") == "2019 - 2021"
        assert ats.format_date_range("03/2020 to 2021-04") == "03/2020 - 04/2021"
        assert ats.format_date_range("Sept. 2020 — current") == "09/2020 - Present"

    def test_unparseable_dates_are_left_exactly_as_typed(self):
        for raw in ["Summer 2020", "13/2020 - 2021", "a while ago", ""]:
            assert ats.format_date_range(raw) == raw

    def test_mixed_notation_fails_the_check(self):
        resume = {**RESUME, "experience": [
            {**RESUME["experience"][0], "dates": "2022 - Present"},
            RESUME["experience"][1],
        ]}
        check = {c["id"]: c for c in ats.resume_format_checks(resume)}["date_format"]
        assert check["passed"] is False


class TestReport:
    def test_shape_and_score(self):
        report = ats.ats_report(RESUME, JOB)
        assert set(report) >= {"score", "keyword_coverage", "format_checks", "section_checks", "suggestions"}
        assert set(report["keyword_coverage"]) == {"matched", "missing", "pct"}
        for check in report["format_checks"] + report["section_checks"]:
            assert set(check) == {"id", "label", "passed", "detail"}
            assert isinstance(check["passed"], bool) and check["label"] and check["detail"]
        assert all(c["passed"] for c in report["format_checks"]), report["format_checks"]
        assert all(c["passed"] for c in report["section_checks"])
        # documented formula: 0.60 * keywords + 0.25 * format + 0.15 * sections
        pct = report["keyword_coverage"]["pct"]
        assert report["score"] == round(0.60 * pct + 0.25 * 100 + 0.15 * 100)
        assert 0 <= report["score"] <= 100
        assert any("only if it is true for you" in s for s in report["suggestions"])

    def test_generated_docx_is_checked(self):
        ids = {c["id"] for c in ats.ats_report(RESUME, JOB)["format_checks"]}
        assert {"docx_no_tables", "docx_no_text_boxes", "docx_no_header_footer", "docx_no_images",
                "docx_single_column", "docx_fonts", "docx_font_sizes"} <= ids
        assert "section_headings" in {c["id"] for c in ats.ats_report(RESUME, JOB)["section_checks"]}

    def test_no_job_uses_format_and_sections_only(self):
        report = ats.ats_report(RESUME, None)
        assert report["keyword_coverage"] == {"matched": [], "missing": [], "pct": 0}
        assert report["score"] == 100
        assert report["score_breakdown"]["keywords"] is None

    def test_problems_lower_the_score_and_produce_suggestions(self):
        bad = {
            "contact": {"name": "", "email": "not-an-email", "location": "12 Main Street, Springfield 12345",
                        "phone": "555-123-4567 / 555-987-6543"},
            "summary": "",
            "experience": [{"title": "Dev", "company": "", "dates": "sometime", "bullets": ["Did [X%] better ★"]}],
            "skills": {},
        }
        report = ats.ats_report(bad, None)
        failed = {c["id"] for c in report["format_checks"] + report["section_checks"] if not c["passed"]}
        assert {"contact_name", "contact_email", "contact_phone", "contact_location", "date_format",
                "plain_characters", "no_placeholders", "file_name", "section_summary", "section_experience",
                "section_education", "section_skills"} <= failed
        assert report["score"] < 60
        assert len(report["suggestions"]) >= len(failed)

    def test_job_without_text_falls_back_and_says_so(self):
        report = ats.ats_report(RESUME, {"title": "X", "company": "Y"})
        assert report["score"] == 100
        assert any("no description" in s for s in report["suggestions"])

    def test_no_ai_calls(self):
        with patch("modules.ai_client.call_ai", side_effect=AssertionError("AI must not be called")):
            ats.ats_report(RESUME, JOB)

    def test_garbage_input_does_not_crash(self):
        assert ats.ats_report({}, {})["score"] >= 0
        assert ats.ats_report({"experience": "nope", "skills": 3, "contact": []}, None)["score"] >= 0


class TestInspectDocx:
    def test_flags_tables_headers_and_odd_fonts(self, tmp_path):
        doc = Document()
        doc.add_table(rows=1, cols=2)
        doc.sections[0].header.paragraphs[0].text = "Jane Doe | jane@example.com"
        run = doc.add_paragraph().add_run("Fancy")
        run.font.name = "Papyrus"
        path = tmp_path / "bad.docx"
        doc.save(str(path))
        checks = {c["id"]: c for c in ats.inspect_docx(path)["checks"]}
        assert checks["docx_no_tables"]["passed"] is False
        assert checks["docx_no_header_footer"]["passed"] is False
        assert checks["docx_fonts"]["passed"] is False and "Papyrus" in checks["docx_fonts"]["detail"]

    def test_external_docx_path_is_used(self, tmp_path):
        doc = Document()
        doc.add_table(rows=1, cols=1)
        path = tmp_path / "t.docx"
        doc.save(str(path))
        report = ats.ats_report(RESUME, None, docx_path=path)
        assert {c["id"]: c for c in report["format_checks"]}["docx_no_tables"]["passed"] is False


class TestGeneratedDocxFollowsChecklist:
    def _doc(self, tmp_path, resume=RESUME):
        out = tmp_path / "r.docx"
        generate_resume_docx(resume, str(out))
        return Document(str(out)), out

    def test_passes_every_docx_check(self, tmp_path):
        _, out = self._doc(tmp_path)
        result = ats.inspect_docx(out)
        assert all(c["passed"] for c in result["checks"]), result["checks"]
        assert result["headings"] == [
            "PROFESSIONAL SUMMARY", "PROFESSIONAL EXPERIENCE", "CERTIFICATIONS", "EDUCATION", "SKILLS",
        ]

    def test_contact_is_in_body_not_header(self, tmp_path):
        doc, _ = self._doc(tmp_path)
        assert doc.paragraphs[0].text == "Jane Doe"
        assert doc.paragraphs[1].text == "jane.doe@example.com | San Francisco, CA | linkedin.com/in/janedoe"
        assert "\n" not in doc.paragraphs[0].text

    def test_dates_and_separators_are_plain_and_consistent(self, tmp_path):
        doc, _ = self._doc(tmp_path)
        text = "\n".join(p.text for p in doc.paragraphs)
        assert "01/2022 - Present" in text and "06/2018 - 12/2021" in text
        assert "Senior Software Engineer | Acme Corp" in text
        assert "—" not in text and "–" not in text

    def test_phone_is_included_when_present(self, tmp_path):
        resume = {**RESUME, "contact": {**RESUME["contact"], "phone": "(555) 123-4567"}}
        doc, _ = self._doc(tmp_path, resume)
        assert "(555) 123-4567" in doc.paragraphs[1].text


class TestFilename:
    def test_first_last_resume(self):
        assert ats.resume_filename(RESUME) == "Jane_Doe_Resume.docx"
        assert ats.resume_filename({"contact": {"name": "José Álvarez-Smith"}}) == "Jose_Alvarez_Smith_Resume.docx"

    def test_no_path_characters(self):
        name = ats.resume_filename({"contact": {"name": "../../etc/passwd\\x"}})
        assert "/" not in name and "\\" not in name and ".." not in name
        assert ats.resume_filename({}) == "Resume.docx"


class TestKeywordNoise:
    JOB = {
        "title": "Staff Engineer", "company": "Anthropic", "location": "Los Angeles, CA",
        "description_raw": (
            "&lt;p&gt;Build agent harnesses in Python and Kubernetes.&amp;nbsp;You will own Terraform modules.&lt;/p&gt;"
            "&lt;p&gt;Visit anthropic.com to learn more. Kubernetes experience matters.&lt;/p&gt;"
            "&lt;p&gt;The annual salary range is $300,000 OTE.&lt;/p&gt;"
            "&lt;p&gt;We consider applicants under the Los Angeles Fair Chance Ordinance. Fair chance hiring.&lt;/p&gt;"
        ),
        "score_breakdown": {"role_fit": {"ai_scored": True, "matching_skills": ["Python"],
                                         "missing_skills": ["Rust", "MCP proficiency (not in profile)",
                                                            "Large-scale distributed infrastructure operations and on-call"]}},
    }

    def test_boilerplate_entities_and_domains_are_not_keywords(self):
        from modules.ats import extract_keywords

        terms = {k["term"].lower() for k in extract_keywords(self.JOB)}
        for junk in ("nbsp", "anthropic.com", "ote", "fair chance", "chance ordinance", "los angeles", "salary"):
            assert junk not in terms, junk
        assert {"python", "kubernetes", "terraform"} <= terms

    def test_ai_analysis_skills_are_used_when_short(self):
        from modules.ats import extract_keywords

        terms = [k["term"] for k in extract_keywords(self.JOB)]
        assert "Rust" in terms and "MCP proficiency" in terms
        assert not any("on-call" in t for t in terms)
