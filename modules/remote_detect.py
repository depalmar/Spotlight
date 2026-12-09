"""Rule-based remote-policy detection (no AI).

Classifies a posting as ``remote`` / ``hybrid`` / ``onsite`` / ``unknown`` from
its location and description text. The rules are deliberately conservative: a
wrong "remote" is worse than an honest "unknown", because remote carries the
largest scoring weight. Bare words like "remote" or "hybrid" in a description
are never enough on their own ("remote access", "hybrid cloud").
"""

import re
from typing import Any

KNOWN_POLICIES: frozenset[str] = frozenset({"remote", "hybrid", "onsite"})

_FLAGS = re.IGNORECASE

# Spans that say remote work is NOT offered. They are blanked out before any
# positive remote rule runs, so "no remote work" can never read as remote.
_NEGATED_REMOTE = [
    re.compile(
        r"\b(?:no|not|non|never|isn['’]?t|is\s+not|cannot\s+be|can['’]?t\s+be|"
        r"not\s+eligible\s+for|unable\s+to\s+(?:offer|support)|do(?:es)?\s+not\s+(?:offer|support|allow))"
        r"[\s\-]*(?:(?:a|an|the|be|fully|currently|offer(?:ing)?|support(?:ing)?|eligible|for|open|to|available)[\s\-]+)*"
        r"(?:100%\s+)?remote(?:ly)?(?:[\s\-]+(?:work|working|role|position|job|option|options|first|friendly|candidates))?",
        _FLAGS,
    ),
    re.compile(
        r"\bremote(?:\s+(?:work|working|option|options|employment|arrangements?))?\s+"
        r"(?:is|are)\s+(?:not|unavailable)(?:\s+(?:available|possible|offered|supported|an\s+option|permitted|allowed))?",
        _FLAGS,
    ),
]

_REGIONS = (
    r"(?:us|usa|u\.s\.a?\.?|united\s+states|canada|uk|united\s+kingdom|emea|apac|latam|europe|eu|"
    r"americas|north\s+america|global|worldwide|anywhere|nationwide)"
)

_REMOTE_DESC = [
    re.compile(r"\b(?:fully|100%|completely|entirely|permanently)[\s\-]+remote\b", _FLAGS),
    re.compile(r"(?<!\d)100%\s+remote\b", _FLAGS),
    re.compile(r"\bremote[\s\-]+(?:first|friendly)\b", _FLAGS),
    re.compile(r"\bremote[\s\-]+(?:role|position|opportunity|job)\b", _FLAGS),
    re.compile(r"\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:a\s+)?remote\b", _FLAGS),
    re.compile(r"\bwork\s+from\s+(?:home|anywhere)\b", _FLAGS),
    re.compile(r"\bremote\s*[\(\-–—,:/]\s*" + _REGIONS + r"(?![\w])", _FLAGS),
    re.compile(r"\b" + _REGIONS + r"\s*[\-–—/]\s*remote\b", _FLAGS),
    re.compile(r"\bremote\s+(?:within|across|in)\s+(?:the\s+)?" + _REGIONS + r"(?![\w])", _FLAGS),
    re.compile(r"\b(?:location|work\s+location|workplace(?:\s+type)?)\s*:\s*remote\b", _FLAGS),
]

_HYBRID = [
    re.compile(
        r"\bhybrid[\s\-]+(?:role|position|job|work|working|schedule|workplace|arrangement|policy|remote|setup|opportunity)\b",
        _FLAGS,
    ),
    re.compile(r"\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:a\s+)?hybrid\b", _FLAGS),
    re.compile(r"\b(?:location|work\s+location|workplace(?:\s+type)?)\s*:\s*hybrid\b", _FLAGS),
    re.compile(r"\bhybrid\s*[\(\-–—,:]\s*\d", _FLAGS),
]

# "in-office 3 days", "3 days a week in the office", "3 days per week on-site".
_OFFICE = r"(?:in[\s\-]?office|on[\s\-]?site|in\s+(?:the|our)\s+(?:\w+\s+)?office)"
_OFFICE_DAYS = [
    re.compile(r"\b" + _OFFICE + r"\s+(?:at\s+least\s+)?(\d)(?:\s*[\-–]\s*\d)?\s+days?\b", _FLAGS),
    re.compile(
        r"(?<![\d.])(\d)(?:\s*[\-–]\s*\d)?\s+days?\s+(?:a|per|each)\s+week\s+(?:(?:working|work)\s+)?" + _OFFICE + r"(?!\w)",
        _FLAGS,
    ),
    re.compile(r"(?<![\d.])(\d)(?:\s*[\-–]\s*\d)?\s+days?\s+" + _OFFICE + r"(?!\w)", _FLAGS),
]

_ONSITE_DESC = [
    re.compile(r"\b(?:fully|entirely)[\s\-]+(?:on[\s\-]?site|in[\s\-]office|in[\s\-]person)\b", _FLAGS),
    re.compile(r"(?<!\d)100%\s+(?:on[\s\-]?site|in[\s\-]office|in[\s\-]person)\b", _FLAGS),
    re.compile(r"\bon[\s\-]?site[\s\-]+(?:role|position|job|only|required|presence\s+(?:is\s+)?required)\b", _FLAGS),
    re.compile(r"\bin[\s\-]person[\s\-]+(?:role|position|job)\b", _FLAGS),
    re.compile(
        r"\b(?:this|the)\s+(?:role|position|job)\s+is\s+(?:an?\s+)?(?:fully\s+)?(?:on[\s\-]?site|in[\s\-]office|in[\s\-]person)\b",
        _FLAGS,
    ),
    re.compile(r"\bmust\s+(?:be|work)\s+(?:on[\s\-]?site|in\s+(?:the|our)\s+office|in[\s\-]office)\b", _FLAGS),
    re.compile(r"\b(?:location|work\s+location|workplace(?:\s+type)?)\s*:\s*on[\s\-]?site\b", _FLAGS),
]

_LOC_REMOTE = re.compile(r"\bremote\b", _FLAGS)
_LOC_HYBRID = re.compile(r"\bhybrid\b", _FLAGS)
_LOC_ONSITE = re.compile(r"\b(?:on[\s\-]?site|in[\s\-]office|in[\s\-]person)\b", _FLAGS)


def _strip_negated_remote(text: str) -> str:
    for pattern in _NEGATED_REMOTE:
        text = pattern.sub(" ", text)
    return text


def _office_days(text: str) -> int | None:
    """Largest "N days in the office" figure mentioned, if any."""
    found = [int(m.group(1)) for p in _OFFICE_DAYS for m in p.finditer(text)]
    return max(found) if found else None


def detect_remote_policy(location: str | None, description: str | None = None) -> str:
    """Classify remote policy from location + description text.

    Returns ``remote``, ``hybrid``, ``onsite`` or ``unknown``. The location
    field is trusted first (it is short and structured); the description is
    only consulted through specific phrases. Conflicting signals => ``unknown``.
    """
    loc = _strip_negated_remote(str(location or ""))
    if loc.strip():
        if _LOC_HYBRID.search(loc):
            return "hybrid"
        if _LOC_REMOTE.search(loc):
            return "remote"
        if _LOC_ONSITE.search(loc):
            return "onsite"

    text = _strip_negated_remote(str(description or ""))
    if not text.strip():
        return "unknown"

    days = _office_days(text)
    hybrid = any(p.search(text) for p in _HYBRID) or (days is not None and 1 <= days < 5)
    remote = any(p.search(text) for p in _REMOTE_DESC)
    onsite = any(p.search(text) for p in _ONSITE_DESC) or (days is not None and days >= 5)

    if hybrid:
        return "hybrid"
    if remote and onsite:
        return "unknown"
    if remote:
        return "remote"
    if onsite:
        return "onsite"
    return "unknown"


def is_known(policy: Any) -> bool:
    """True when ``policy`` is one of remote / hybrid / onsite."""
    return isinstance(policy, str) and policy.strip().lower() in KNOWN_POLICIES


def resolve_remote_policy(current: Any, location: str | None, description: str | None = None) -> str:
    """Keep a known policy as-is; otherwise fall back to rule-based detection."""
    if is_known(current):
        return str(current).strip().lower()
    return detect_remote_policy(location, description)


def apply_remote_detection(job: dict[str, Any]) -> dict[str, Any]:
    """Fill ``job['remote_policy']`` in place when the extractor left it unknown."""
    if not is_known(job.get("remote_policy")):
        description = job.get("description_raw") or job.get("description_summary") or ""
        job["remote_policy"] = detect_remote_policy(job.get("location"), description)
    return job
