"""Read a posted annual salary range out of job-description text (no AI).

Job feeds deliver descriptions as HTML, often double-escaped
(``&lt;span&gt;$280,000&lt;/span&gt;&amp;mdash;...``), so the text is decoded and
stripped before matching. Only annual USD figures are returned: hourly rates,
other currencies and implausible numbers are ignored rather than guessed at.
"""
from __future__ import annotations

import html
import re
from typing import Any

_TAG_RE = re.compile(r"<[^>]{0,2000}>")
_NUM = r"\$\s?(\d{1,3}(?:,\d{3})+|\d{4,7}|\d{2,3}(?:\.\d)?\s?[kK])"
# "$280,000 - $320,000", "$180k to $220k", "$150,000–200,000"
_RANGE_RE = re.compile(
    _NUM + r"(?:\s?USD)?\s*(?:-|–|—|−|to|and)\s*" + _NUM.replace(r"\$\s?", r"\$?\s?", 1),
    re.IGNORECASE,
)
_SINGLE_RE = re.compile(_NUM, re.IGNORECASE)
_SALARY_CUE_RE = re.compile(r"salary|compensation|base pay|pay range|base range|\bOTE\b|per year|annual|/ ?yr", re.IGNORECASE)
# Cues that follow the figure directly ("$180k per year"); looked for in the next few words only.
_AFTER_CUE_RE = re.compile(r"^\W{0,3}(?:USD\W{0,3})?(?:per year|annually|a year|/ ?yr|/ ?year|\bOTE\b)", re.IGNORECASE)
_HOURLY_RE = re.compile(r"per hour|/ ?h(?:ou)?r\b|hourly|an hour", re.IGNORECASE)
_OTHER_CURRENCY_RE = re.compile(r"\b(?:CAD|AUD|NZD|SGD|HKD|MXN)\b|C\$|A\$|S\$", re.IGNORECASE)

MIN_ANNUAL = 30_000
MAX_ANNUAL = 900_000


def plain_text(text: str) -> str:
    """HTML (possibly escaped twice) -> plain text with single spaces."""
    text = html.unescape(html.unescape(text or "")).replace("\xa0", " ")
    return " ".join(_TAG_RE.sub(" ", text).split())


def _amount(raw: str) -> int | None:
    raw = raw.strip().lower().replace(",", "").replace(" ", "")
    try:
        value = float(raw[:-1]) * 1000 if raw.endswith("k") else float(raw)
    except ValueError:
        return None
    return int(value)


def extract_salary(text: str | None) -> dict[str, Any]:
    """Return ``{"salary_posted_min": lo, "salary_posted_max": hi}`` or ``{}``.

    A range next to a salary cue ("Annual Salary:", "compensation", "per year")
    wins over a bare range elsewhere in the text. A single figure is used only
    when it sits right beside a salary cue.
    """
    if not text:
        return {}
    cleaned = plain_text(text)

    best: tuple[int, int, int] | None = None  # (priority, lo, hi); lower priority value wins
    rejected: list[tuple[int, int]] = []  # spans of ranges that were looked at and turned down
    for m in _RANGE_RE.finditer(cleaned):
        lo, hi = _amount(m.group(1)), _amount(m.group(2))
        if lo is None or hi is None:
            continue
        before = cleaned[max(0, m.start() - 70): m.start()]
        after = cleaned[m.end(): m.end() + 24]
        foreign = _OTHER_CURRENCY_RE.search(cleaned[max(0, m.start() - 2): m.end() + 12])
        if _HOURLY_RE.search(after) or foreign or not (MIN_ANNUAL <= lo <= hi <= MAX_ANNUAL):
            rejected.append(m.span())
            continue
        priority = 0 if (_SALARY_CUE_RE.search(before) or _AFTER_CUE_RE.search(after)) else 1
        if best is None or priority < best[0]:
            best = (priority, lo, hi)
            if priority == 0:
                break
    if best:
        return {"salary_posted_min": best[1], "salary_posted_max": best[2]}

    for m in _SINGLE_RE.finditer(cleaned):
        if any(start <= m.start() < end for start, end in rejected):
            continue  # half of a range that was already turned down (hourly, other currency)
        value = _amount(m.group(1))
        before = cleaned[max(0, m.start() - 60): m.start()]
        after = cleaned[m.end(): m.end() + 24]
        if value is None or not (MIN_ANNUAL <= value <= MAX_ANNUAL):
            continue
        if _HOURLY_RE.search(after) or _OTHER_CURRENCY_RE.search(cleaned[max(0, m.start() - 2): m.end() + 12]):
            continue
        if _SALARY_CUE_RE.search(before) or _AFTER_CUE_RE.search(after):
            return {"salary_posted_min": value, "salary_posted_max": value}
    return {}


def apply_salary(job: dict[str, Any]) -> dict[str, Any]:
    """Fill ``salary_posted_min/max`` on a job dict from its description when missing.

    Never overrides a salary that is already present. Returns the same dict.
    """
    if job.get("salary_posted_min") or job.get("salary_posted_max"):
        return job
    found = extract_salary(job.get("description_raw") or job.get("description") or "")
    if found:
        job.update(found)
    return job
