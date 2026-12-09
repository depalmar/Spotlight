"""Tests for modules/skills.py — skill phrase normalisation and aggregation."""
import pytest

from modules.skills import aggregate_skills, clean_skill, normalize_skill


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


def _job(matching=None, missing=None):
    return {"score_breakdown": {"role_fit": {
        "matching_skills": matching or [], "missing_skills": missing or [],
    }}}


def test_aggregate_groups_phrasings_and_counts_per_job():
    jobs = [
        _job(matching=["Python"], missing=["Kubernetes", "K8s experience"]),  # same skill twice: counts once
        _job(matching=["python experience"], missing=["kubernetes (EKS)", "Rust"]),
        _job(matching=["Python"], missing=["K8s"]),
    ]
    out = aggregate_skills(jobs)
    assert out["matched"] == [{"skill": "Python", "count": 3}]
    assert out["gaps"][0] == {"skill": "Kubernetes", "count": 3}
    assert out["gaps"][1] == {"skill": "Rust", "count": 1}
    # Raw phrasings before grouping: kubernetes, k8s experience, kubernetes (eks), rust, k8s
    assert out["distinct_gap_phrases"] == 5


def test_aggregate_label_falls_back_to_alias_spelling():
    out = aggregate_skills([_job(missing=["K8s"]), _job(missing=["K8s"])])
    assert out["gaps"] == [{"skill": "K8s", "count": 2}]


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
