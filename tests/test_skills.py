"""Tests for modules/skills.py — skill phrase normalisation and aggregation."""
import pytest

from modules.skills import MAX_JOB_IDS, aggregate_skills, clean_skill, is_level_requirement, normalize_skill


@pytest.mark.parametrize(("raw", "expected"), [
    ("Kubernetes", "kubernetes"),
    ("  kubernetes   (EKS, GKE) ", "kubernetes"),
    ("K8s", "kubernetes"),
    ("k8s experience", "kubernetes"),
    ("Kubernetes expertise", "kubernetes"),
    ("RL", "reinforcement learning"),
    ("Reinforcement   Learning knowledge", "reinforcement learning"),
    ("Experience with Python", "python"),
    ("Strong knowledge of Terraform", "terraform"),
    ("5+ years of Go experience", "go"),
    ("Golang", "go"),
    ("Communication skills", "communication"),
    ("Deep Python expertise", "python"),
    ("Hands-on AWS experience.", "aws"),
    ("Experience", "experience"),  # only filler: kept, never stripped to nothing
    ("", ""),
    (None, ""),
])
def test_normalize_skill(raw, expected):
    assert normalize_skill(raw) == expected


def test_clean_skill_preserves_casing():
    assert clean_skill("Experience with PyTorch (v2)") == "PyTorch"


@pytest.mark.parametrize("raw", [
    "at Staff/Senior Staff level",
    "2+ years at Staff/Senior Staff level",  # cleaned to "at Staff/Senior Staff level" before this change
    "Experience at Staff/Senior Staff level",
    "Senior-level experience",
    "Staff level",
    "Staff-level",
    "staff+ level",
    "Senior or Staff-level experience",
    "Mid-to-senior level",
    "At or above the Principal level",
    "Staff level (L6)",
    "Director-level experience",
    "Staff seniority",
    "10+ years of experience",
    "10+ years",
    "5-7 years of relevant professional experience",
    "At least 8 years of industry experience",
    "Years of experience",
    "3+ years in a similar role",
])
def test_level_and_tenure_requirements_are_not_skills(raw):
    assert is_level_requirement(raw)
    assert normalize_skill(raw) == ""


@pytest.mark.parametrize(("raw", "expected"), [
    # A level qualifier next to a real skill keeps the phrase.
    ("Staff-level leadership", "staff-level leadership"),
    ("Senior stakeholder management", "senior stakeholder management"),
    ("Executive-level communication", "executive-level communication"),
    ("5+ years of Go experience", "go"),
    ("10 years of software engineering", "software engineering"),
    ("8+ years of Python", "python"),
    # Words that look like levels inside real skills.
    ("Principal component analysis", "principal component analysis"),
    ("Low-level systems programming", "low-level systems programming"),
    ("Kernel-level debugging", "kernel-level debugging"),
    ("Lead generation", "lead generation"),
    ("Staff augmentation", "staff augmentation"),
    ("Level 3 support", "level 3 support"),
    ("Tech lead", "tech lead"),
    # A bare level word or filler is not a stated requirement: unchanged behavior.
    ("Senior", "senior"),
    ("Seniority", "seniority"),
    ("Experience", "experience"),
])
def test_real_skills_near_level_words_are_kept(raw, expected):
    assert not is_level_requirement(raw)
    assert normalize_skill(raw) == expected


def test_level_requirements_are_left_out_of_the_gap_rows():
    jobs = [
        _job(missing=["Rust", "2+ years at Staff/Senior Staff level"], job_id=1, fit=80),
        _job(missing=["Rust", "Senior-level experience", "10+ years of experience"], job_id=2, fit=72),
        _job(missing=["Staff level", "Staff-level leadership"], job_id=3, fit=65),
    ]
    out = aggregate_skills(jobs)
    assert [r["skill"] for r in out["gaps"]] == ["Rust", "Staff-level leadership"]
    assert out["gaps"][0]["count"] == 2
    # Only skill phrasings are counted: rust (once, lowercased) and staff-level leadership.
    assert out["distinct_gap_phrases"] == 2


def _job(matching=None, missing=None, job_id=None, fit=None):
    job = {"score_breakdown": {"role_fit": {
        "matching_skills": matching or [], "missing_skills": missing or [],
    }}}
    if job_id is not None:
        job["id"] = job_id
    if fit is not None:
        job["score_role_fit"] = fit
    return job


def _plain(rows):
    """Rows without the per-fit fields, for tests about grouping and counting."""
    return [{"skill": r["skill"], "count": r["count"]} for r in rows]


def test_aggregate_groups_phrasings_and_counts_per_job():
    jobs = [
        _job(matching=["Python"], missing=["Kubernetes", "K8s experience"]),  # same skill twice: counts once
        _job(matching=["python experience"], missing=["kubernetes (EKS)", "Rust"]),
        _job(matching=["Python"], missing=["K8s"]),
    ]
    out = aggregate_skills(jobs)
    assert _plain(out["matched"]) == [{"skill": "Python", "count": 3}]
    assert _plain(out["gaps"])[0] == {"skill": "Kubernetes", "count": 3}
    assert _plain(out["gaps"])[1] == {"skill": "Rust", "count": 1}
    # Raw phrasings before grouping: kubernetes, k8s experience, kubernetes (eks), rust, k8s
    assert out["distinct_gap_phrases"] == 5


def test_aggregate_label_falls_back_to_alias_spelling():
    out = aggregate_skills([_job(missing=["K8s"]), _job(missing=["K8s"])])
    assert _plain(out["gaps"]) == [{"skill": "K8s", "count": 2}]


def test_aggregate_top_n_and_bad_data():
    jobs = [_job(missing=[f"Skill {i}" for i in range(15)])]
    jobs += [{"score_breakdown": None}, {"score_breakdown": {"role_fit": "bad"}}, {},
             {"score_breakdown": {"role_fit": {"missing_skills": [None, 3, "  "]}}}]
    out = aggregate_skills(jobs)
    assert len(out["gaps"]) == 10
    assert out["matched"] == []
    assert out["distinct_gap_phrases"] == 15


def test_aggregate_empty():
    assert aggregate_skills([]) == {"matched": [], "gaps": [], "distinct_gap_phrases": 0}


def test_rows_keep_skill_and_count_and_add_fit_bands():
    jobs = [
        _job(matching=["Python"], job_id=1, fit=85),
        _job(matching=["Python"], job_id=2, fit=70),    # 70 is strong (the Top matches threshold)
        _job(matching=["Python"], job_id=3, fit=69.9),  # just under: good
        _job(matching=["Python"], job_id=4, fit=60),
        _job(matching=["Python"], job_id=5, fit=59),
        _job(matching=["Python"], job_id=6),            # no fit score: weak
        _job(matching=["Python"], job_id=7, fit="n/a"),
    ]
    row = aggregate_skills(jobs)["matched"][0]
    assert row["skill"] == "Python"
    assert row["count"] == 7
    assert row["by_fit"] == {"strong": 2, "good": 2, "weak": 3}
    assert sum(row["by_fit"].values()) == row["count"]
    # Best fit first; ties keep id order.
    assert row["job_ids"] == [1, 2, 3, 4, 5, 6, 7]


def test_job_ids_skip_missing_ids_and_are_capped():
    jobs = [_job(missing=["Go"], job_id=i, fit=i % 100) for i in range(150)]
    jobs.append(_job(missing=["Go"], fit=99))  # no id: counted, not listed
    row = aggregate_skills(jobs)["gaps"][0]
    assert row["count"] == 151
    assert len(row["job_ids"]) == MAX_JOB_IDS
    assert row["job_ids"][:3] == [99, 98, 97]
    assert None not in row["job_ids"]


def test_strong_fit_skills_outside_the_top_are_kept():
    # Ten common gaps in weak-fit jobs, and one rarer gap that only strong fits list.
    jobs = [_job(missing=[f"Common {i}" for i in range(10)], job_id=i, fit=40) for i in range(5)]
    jobs += [_job(missing=["Rare"], job_id=100 + i, fit=80) for i in range(2)]
    gaps = aggregate_skills(jobs)["gaps"]
    assert len(gaps) == 11
    # The plain top-10 by count comes first, unchanged; the strong-fit row follows.
    assert [r["skill"] for r in gaps[:10]] == [f"Common {i}" for i in range(10)]
    assert gaps[10] == {"skill": "Rare", "count": 2, "by_fit": {"strong": 2, "good": 0, "weak": 0}, "job_ids": [100, 101]}


def test_no_strong_fits_adds_no_rows():
    jobs = [_job(missing=[f"Skill {i}" for i in range(12)], job_id=1, fit=65)]
    assert len(aggregate_skills(jobs)["gaps"]) == 10
