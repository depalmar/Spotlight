"""Salary extraction from job-description text."""
import pytest

from modules.salary import apply_salary, extract_salary


@pytest.mark.parametrize(("text", "expected"), [
    ("Annual Salary: $280,000 - $320,000 USD", (280000, 320000)),
    # Double-escaped HTML, as delivered by ATS feeds.
    ("&lt;p&gt;Annual Salary:&lt;/p&gt;&lt;span&gt;$280,000&lt;/span&gt;&amp;mdash;&lt;span&gt;$320,000 USD&lt;/span&gt;", (280000, 320000)),
    ("<div>The base pay range is $180k to $220k per year.</div>", (180000, 220000)),
    ("Compensation: $150,000–200,000", (150000, 200000)),
    ("We raised $50,000,000 last year. Salary range: $140,000 - $175,000.", (140000, 175000)),
    ("The annual salary for this role is $165,000.", (165000, 165000)),
])
def test_extracts_annual_ranges(text, expected):
    got = extract_salary(text)
    assert (got["salary_posted_min"], got["salary_posted_max"]) == expected


@pytest.mark.parametrize("text", [
    "", None,
    "Great team, great snacks.",
    "Pay: $45 - $60 per hour",                     # hourly, not annual
    "Salary: C$150,000 - C$190,000",               # not USD
    "Salary: $150,000 - $190,000 CAD",
    "We serve 10,000 - 20,000 customers",          # no dollar sign
    "Series B of $40,000,000",                     # not a salary, out of range
    "Save $500 - $900 on your order",              # too small
    "Budget $200,000 for equipment",               # single figure without a salary cue
])
def test_ignores_non_salaries(text):
    assert extract_salary(text) == {}


def test_salary_cue_wins_over_an_earlier_bare_range():
    text = "Contracts worth $100,000 - $400,000 are common. Annual salary: $190,000 - $240,000."
    assert extract_salary(text) == {"salary_posted_min": 190000, "salary_posted_max": 240000}


def test_apply_salary_fills_but_never_overrides():
    job = {"description_raw": "Salary: $120,000 - $150,000"}
    assert apply_salary(job)["salary_posted_max"] == 150000
    kept = apply_salary({"salary_posted_min": 1, "description_raw": "Salary: $120,000 - $150,000"})
    assert kept["salary_posted_min"] == 1 and "salary_posted_max" not in kept
