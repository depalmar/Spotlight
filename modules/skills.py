"""Skill-phrase normalisation and aggregation for analytics.

AI role-fit results list skills as free text, so the same skill shows up under
many phrasings ("Kubernetes", "K8s experience", "kubernetes (EKS)"). This
module groups them so "top skill gaps" is a readable list.
"""

import re
from collections import Counter
from typing import Any

_PARENS_RE = re.compile(r"\([^)]*\)|\[[^\]]*\]")
_WS_RE = re.compile(r"\s+")
_YEARS_RE = re.compile(r"^\d+\+?\s*(?:-\s*\d+\s*)?(?:years?|yrs?)(?:['’]s?)?(?:\s+of)?\s+", re.IGNORECASE)
_ADJECTIVES = (
    r"(?:strong|deep|solid|proven|extensive|direct|hands[\s\-]on|working|advanced|basic|prior|demonstrated|formal)"
)
_NOUNS = r"(?:experience|expertise|proficiency|familiarity|knowledge|understanding|background|skills?)"
# "Strong experience with X" / "Knowledge of X" -> "X"
_LEADING_RE = re.compile(
    r"^(?:" + _ADJECTIVES + r"\s+)*" + _NOUNS + r"\s+(?:with|in|of|using)\s+", re.IGNORECASE
)
_LEADING_ADJ_RE = re.compile(r"^(?:" + _ADJECTIVES + r"\s+)+", re.IGNORECASE)
_TRAILING_RE = re.compile(r"(?:\s+" + _NOUNS + r")+$", re.IGNORECASE)
_EDGE_CHARS = " \t\r\n.,;:-"

# Lowercased cleaned phrase -> canonical key.
ALIASES: dict[str, str] = {
    "k8s": "kubernetes",
    "rl": "reinforcement learning",
    "ml": "machine learning",
    "dl": "deep learning",
    "nlp": "natural language processing",
    "llms": "llm",
    "large language models": "llm",
    "large language model": "llm",
    "js": "javascript",
    "ts": "typescript",
    "golang": "go",
    "postgres": "postgresql",
    "amazon web services": "aws",
    "gcp": "google cloud",
    "google cloud platform": "google cloud",
    "microsoft azure": "azure",
    "nodejs": "node.js",
    "node": "node.js",
    "reactjs": "react",
    "react.js": "react",
    "ci/cd pipelines": "ci/cd",
    "cicd": "ci/cd",
    "iac": "infrastructure as code",
}


def clean_skill(raw: Any) -> str:
    """Case-preserving clean-up: drop parentheticals and filler words.

    Never strips a phrase down to nothing: a phrase that is only filler
    (e.g. "Experience") is returned as-is.
    """
    text = _PARENS_RE.sub(" ", str(raw or ""))
    text = _WS_RE.sub(" ", text).strip(_EDGE_CHARS)
    for pattern in (_YEARS_RE, _LEADING_RE, _TRAILING_RE, _LEADING_ADJ_RE):
        text = pattern.sub("", text).strip(_EDGE_CHARS) or text
    return text


def normalize_skill(raw: Any) -> str:
    """Grouping key for a skill phrase ('' when nothing usable remains)."""
    key = clean_skill(raw).lower()
    return ALIASES.get(key, key)


def _top(groups: dict[str, set[int]], labels: dict[str, Counter], top: int) -> list[dict[str, Any]]:
    rows = []
    for key, job_indexes in groups.items():
        forms = labels[key]
        # Prefer a spelling of the canonical form itself over an alias ("K8s").
        canonical = {form: n for form, n in forms.items() if form.lower() == key}
        pool = canonical or dict(forms)
        label = max(pool.items(), key=lambda kv: kv[1])[0]
        rows.append({"skill": label, "count": len(job_indexes)})
    rows.sort(key=lambda r: (-r["count"], r["skill"].lower()))
    return rows[:top]


def aggregate_skills(jobs: list[dict[str, Any]], top: int = 10) -> dict[str, Any]:
    """Top matched skills and skill gaps across jobs' role-fit breakdowns.

    A skill counts once per job. ``distinct_gap_phrases`` is the number of
    distinct raw gap phrasings (case-insensitive) before grouping.
    """
    out: dict[str, Any] = {}
    raw_gap_phrases: set[str] = set()
    for field, label in (("matching_skills", "matched"), ("missing_skills", "gaps")):
        groups: dict[str, set[int]] = {}
        labels: dict[str, Counter] = {}
        for index, job in enumerate(jobs):
            breakdown = job.get("score_breakdown")
            role_fit = breakdown.get("role_fit") if isinstance(breakdown, dict) else None
            values = role_fit.get(field) if isinstance(role_fit, dict) else None
            if not isinstance(values, list):
                continue
            for raw in values:
                if not isinstance(raw, str) or not raw.strip():
                    continue
                if field == "missing_skills":
                    raw_gap_phrases.add(_WS_RE.sub(" ", raw).strip().lower())
                key = normalize_skill(raw)
                if not key:
                    continue
                groups.setdefault(key, set()).add(index)
                labels.setdefault(key, Counter())[clean_skill(raw)] += 1
        out[label] = _top(groups, labels, top)
    out["distinct_gap_phrases"] = len(raw_gap_phrases)
    return out
