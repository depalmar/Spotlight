"""Skill-phrase normalisation and aggregation for analytics.

AI role-fit results list skills as free text, so the same skill shows up under
many phrasings ("Kubernetes", "K8s experience", "kubernetes (EKS)"). This
module groups them so "top skill gaps" is a readable list. A phrase that only
states a seniority level or years of experience ("at Staff/Senior Staff level",
"10+ years of experience") is not a skill and is left out.

Each row also says how strong a fit the jobs behind it are (``by_fit``, by the
job's role-fit score: strong 70+, good 60-69, weak under 60, the Fit meter's
steps) and which jobs they are (``job_ids``, best fit first, capped).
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


# A role-fit "missing skill" is sometimes only the posting's seniority or tenure
# bar ("at Staff/Senior Staff level", "Senior-level experience", "10+ years of
# experience"). Those are not skills, so they are not counted as gaps. The test
# is deliberately narrow: EVERY word must come from the lists below, so a phrase
# that names anything else ("Staff-level leadership", "5+ years of Go",
# "Principal component analysis", "Low-level systems") is kept as a skill.
_LEVEL_WORDS = frozenset({
    "entry", "junior", "jr", "mid", "middle", "intermediate", "senior", "sr", "staff", "principal",
    "distinguished", "lead", "director", "executive", "vp",
})
_LEVEL_ANCHORS = frozenset({"level", "levels", "seniority"})
_YEAR_WORDS = frozenset({"year", "years", "yr", "yrs"})
_REQUIREMENT_FILLER = frozenset({
    # connectors: "at or above", "at least", "and up", "or equivalent"
    "a", "an", "the", "at", "or", "and", "to", "of", "in", "as", "with", "above", "higher", "beyond", "plus",
    "up", "least", "minimum", "min", "more", "over", "equivalent", "similar", "comparable",
    # filler nouns and adjectives (clean_skill strips most of them too)
    "experience", "expertise", "background", "scope", "professional", "industry", "relevant", "related", "work",
    "working", "overall", "total", "combined", "proven", "demonstrated", "prior", "extensive", "solid", "strong",
    "hands", "on",
    # what a level is a level of
    "role", "roles", "position", "positions", "title", "titles", "engineer", "engineers", "engineering",
    "individual", "contributor",
})
_LEVEL_CODE_RE = re.compile(r"(?:ic|l|e|p|m)\d{1,2}")  # "Staff level (L6)", "Senior (IC5) level"
_WORD_RE = re.compile(r"[^\W_]+")


def _requirement_words(text: str) -> bool:
    words = _WORD_RE.findall(text.casefold())
    if not words:
        return False

    def allowed(word: str, extra: frozenset[str]) -> bool:
        return word.isdigit() or word in _REQUIREMENT_FILLER or word in _YEAR_WORDS or word in extra

    if any(w in _LEVEL_ANCHORS for w in words) and any(w in _LEVEL_WORDS for w in words):
        return all(allowed(w, _LEVEL_WORDS | _LEVEL_ANCHORS) or _LEVEL_CODE_RE.fullmatch(w) for w in words)
    if any(w in _YEAR_WORDS for w in words):
        return all(allowed(w, frozenset()) for w in words)
    return False


def is_level_requirement(raw: Any) -> bool:
    """True for a phrase that only states a seniority level or years of experience.

    Checked on the raw phrase and on its ``clean_skill`` form, so a label and
    the phrase it came from always agree (``normalize_skill`` gives both '').
    """
    text = str(raw or "")
    return _requirement_words(text) or _requirement_words(clean_skill(text))


def normalize_skill(raw: Any) -> str:
    """Grouping key for a skill phrase ('' when nothing usable remains).

    A phrase that is only a seniority or tenure requirement (``is_level_requirement``)
    is not a skill and also gives ''.
    """
    if is_level_requirement(raw):
        return ""
    key = clean_skill(raw).lower()
    return ALIASES.get(key, key)


# Fit meter steps (frontend/src/meter.js): strong 70+, good 60-69, weak under 60.
STRONG_FIT = 70.0
GOOD_FIT = 60.0
MAX_JOB_IDS = 100


def _fit(job: dict[str, Any]) -> float:
    try:
        return float(job.get("score_role_fit") or 0)
    except (TypeError, ValueError):
        return 0.0


def _fit_band(job: dict[str, Any]) -> str:
    fit = _fit(job)
    return "strong" if fit >= STRONG_FIT else "good" if fit >= GOOD_FIT else "weak"


def _id_order(job: dict[str, Any]) -> tuple[int, int, str]:
    job_id = job.get("id")
    return (0, job_id, "") if isinstance(job_id, int) else (1, 0, str(job_id))


def _row(key: str, job_indexes: set[int], forms: Counter, jobs: list[dict[str, Any]]) -> dict[str, Any]:
    # Prefer a spelling of the canonical form itself over an alias ("K8s").
    canonical = {form: n for form, n in forms.items() if form.lower() == key}
    pool = canonical or dict(forms)
    label = max(pool.items(), key=lambda kv: kv[1])[0]
    by_fit = {"strong": 0, "good": 0, "weak": 0}
    for index in job_indexes:
        by_fit[_fit_band(jobs[index])] += 1
    ordered = sorted(job_indexes, key=lambda i: (-_fit(jobs[i]), _id_order(jobs[i])))
    job_ids = [jobs[i]["id"] for i in ordered if jobs[i].get("id") is not None][:MAX_JOB_IDS]
    return {"skill": label, "count": len(job_indexes), "by_fit": by_fit, "job_ids": job_ids}


def _top(
    groups: dict[str, set[int]], labels: dict[str, Counter], jobs: list[dict[str, Any]], top: int
) -> list[dict[str, Any]]:
    """The ``top`` rows by job count, plus any of the ``top`` rows by strong-fit
    count that missed the cut (so the UI can rank by strong fits too).

    Sorted by count, so the first ``top`` rows are always the plain top list.
    """
    rows = [_row(key, job_indexes, labels[key], jobs) for key, job_indexes in groups.items()]
    rows.sort(key=lambda r: (-r["count"], r["skill"].lower()))
    picked = rows[:top]
    by_strong = sorted(
        (r for r in rows if r["by_fit"]["strong"] > 0),
        key=lambda r: (-r["by_fit"]["strong"], -r["count"], r["skill"].lower()),
    )[:top]
    picked_ids = {id(r) for r in picked}
    extra = [r for r in by_strong if id(r) not in picked_ids]
    return sorted(picked + extra, key=lambda r: (-r["count"], r["skill"].lower()))


def aggregate_skills(jobs: list[dict[str, Any]], top: int = 10) -> dict[str, Any]:
    """Top matched skills and skill gaps across jobs' role-fit breakdowns.

    A skill counts once per job. Each row is ``{skill, count, by_fit, job_ids}``:
    ``by_fit`` counts those jobs by role-fit band (``strong``/``good``/``weak``)
    and ``job_ids`` lists their ids, best fit first, at most ``MAX_JOB_IDS``.
    ``distinct_gap_phrases`` is the number of distinct raw gap phrasings
    (case-insensitive) before grouping. Phrases that are only a seniority or
    tenure requirement (``is_level_requirement``) are neither rows nor counted.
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
                key = normalize_skill(raw)
                if not key:
                    continue  # nothing usable, or only a level / years requirement
                if field == "missing_skills":
                    raw_gap_phrases.add(_WS_RE.sub(" ", raw).strip().lower())
                groups.setdefault(key, set()).add(index)
                labels.setdefault(key, Counter())[clean_skill(raw)] += 1
        out[label] = _top(groups, labels, jobs, top)
    out["distinct_gap_phrases"] = len(raw_gap_phrases)
    return out


# Profile lists that are not skills (titles, places, companies, scoring criteria).
_NOT_SKILL_LISTS = frozenset({"target_titles", "preferred_regions", "preferred_companies", "role_fit_criteria"})


def profile_skills(profile: dict[str, Any] | None) -> dict[str, str]:
    """Grouping key -> the profile's own wording, for every skill-like list in the profile."""
    out: dict[str, str] = {}
    for field, values in (profile or {}).items():
        if field in _NOT_SKILL_LISTS or not isinstance(values, list):
            continue
        for value in values:
            if isinstance(value, str) and value.strip():
                key = normalize_skill(value)
                if key and key not in out:
                    out[key] = " ".join(value.split())[:80]
    return out
