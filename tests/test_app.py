"""Tests for app.py pure helper functions (no Streamlit runtime needed)."""
import app


class TestScoreColor:
    def test_high_is_green(self):
        assert app._score_color(80) == "#10B981"
        assert app._score_color(65) == "#10B981"

    def test_mid_is_amber(self):
        assert app._score_color(50) == "#F59E0B"
        assert app._score_color(40) == "#F59E0B"

    def test_low_is_red(self):
        assert app._score_color(39) == "#EF4444"
        assert app._score_color(0) == "#EF4444"


class TestHexToRgb:
    def test_converts_with_hash(self):
        assert app._hex_to_rgb("#10B981") == "16,185,129"

    def test_tolerates_missing_hash(self):
        assert app._hex_to_rgb("FFFFFF") == "255,255,255"


class TestFormatSalary:
    def test_both_bounds(self):
        assert app._format_salary(100000, 200000) == "$100,000 – $200,000"

    def test_min_only(self):
        assert app._format_salary(150000, None) == "$150,000+"

    def test_max_only(self):
        assert app._format_salary(None, 180000) == "Up to $180,000"

    def test_neither(self):
        assert app._format_salary(None, None) == "Not specified"


class TestFormatTimestamps:
    def test_iso_renders_month_day(self):
        assert app._format_date_short("2026-06-10T03:25:00") == "Jun 10"

    def test_invalid_date_falls_back(self):
        assert app._format_date_short("") == "—"

    def test_ts_renders(self):
        assert app._format_ts("2026-06-10T03:25:00").startswith("Jun 10")


class TestParseCompanyNotes:
    def test_valid_json_string(self):
        job = {"company_notes": '{"funding_stage": "Series C"}'}
        assert app._parse_company_notes(job) == {"funding_stage": "Series C"}

    def test_dict_passthrough(self):
        notes = {"risk_flags": ["layoffs"]}
        assert app._parse_company_notes({"company_notes": notes}) == notes

    def test_invalid_json_returns_empty(self):
        assert app._parse_company_notes({"company_notes": "not json"}) == {}

    def test_missing_returns_empty(self):
        assert app._parse_company_notes({}) == {}


class TestFormatJdText:
    def test_escapes_dollar_signs(self):
        # Streamlit markdown treats $ as math; the helper escapes it.
        assert "\\$200,000" in app._format_jd_text("Compensation is $200,000 per year")

    def test_converts_bullets(self):
        out = app._format_jd_text("• First point\n• Second point")
        assert "- First point" in out
        assert "- Second point" in out

    def test_strips_html(self):
        out = app._format_jd_text("<p>Hello</p><div>World</div>")
        assert "<p>" not in out
        assert "Hello" in out and "World" in out
