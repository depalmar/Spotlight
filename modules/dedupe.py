"""Duplicate-job detection: same company + same title, normalised."""

import re
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit

_WS_RE = re.compile(r"\s+")
_TRACKING_PARAMS = frozenset({
    "gh_src", "source", "src", "ref", "referrer", "referer", "lever-source", "lever-origin",
    "trk", "trackingid", "refid", "fbclid", "gclid", "mc_cid", "mc_eid", "utm",
})


def normalize_text(value: Any) -> str:
    """Lowercase and collapse whitespace."""
    return _WS_RE.sub(" ", str(value or "")).strip().lower()


def normalize_key(company: Any, title: Any) -> tuple[str, str]:
    """Grouping key: case-insensitive company + whitespace/case-normalised title."""
    return normalize_text(company), normalize_text(title)


def normalize_url(url: Any) -> str:
    """URL with scheme, ``www.``, tracking params, fragment and trailing slash removed."""
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        parts = urlsplit(raw)
    except ValueError:
        return raw.lower()
    host = parts.netloc.lower().removeprefix("www.")
    query = [
        (k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if k.lower() not in _TRACKING_PARAMS and not k.lower().startswith("utm_")
    ]
    path = parts.path.rstrip("/")
    return f"{host}{path}" + (f"?{urlencode(sorted(query))}" if query else "")


def _keep_rank(job: dict[str, Any]) -> tuple[int, float, int]:
    """Sort key: non-saved status first, then highest score, then lowest id."""
    status = (job.get("status") or "saved").lower()
    try:
        score = float(job.get("score_total") or 0)
    except (TypeError, ValueError):
        score = 0.0
    return (0 if status != "saved" else 1, -score, int(job.get("id") or 0))


def find_duplicate_groups(jobs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group jobs sharing a normalised (company, title).

    Returns ``[{"company", "title", "keep_id", "duplicate_ids"}]`` for groups of
    two or more, ordered by ``keep_id``.
    """
    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for job in jobs:
        key = normalize_key(job.get("company"), job.get("title"))
        if not key[0] or not key[1]:
            continue
        groups.setdefault(key, []).append(job)

    out = []
    for members in groups.values():
        if len(members) < 2:
            continue
        ranked = sorted(members, key=_keep_rank)
        keep = ranked[0]
        out.append({
            "company": str(keep.get("company") or ""),
            "title": str(keep.get("title") or ""),
            "keep_id": keep["id"],
            "duplicate_ids": sorted(j["id"] for j in ranked[1:]),
        })
    out.sort(key=lambda g: g["keep_id"])
    return out
