"""User-defined ranking: presets (a set of factors plus weights) and custom factors.

Overall = sum(factor score * weight) / 100 over the ACTIVE preset's factors.

* Built-in factors: ``remote``, ``role_fit``, ``company``, ``comp`` and
  ``ai_risk`` (AI exposure, 100 - likelihood; see ``modules/ai_risk.py``).
* Custom factors: up to ``MAX_CUSTOM_FACTORS`` user-written ``{id, name,
  description}`` entries scored 0-100 by AI (``modules/factor_scoring.py``).
* Presets: three read-only built-ins, the user's "Custom" preset and up to
  ``MAX_USER_PRESETS`` saved ones. A factor is "on" in a preset when its weight
  is above 0; weights are whole numbers that sum to 100.

Storage: ``ranking_config.json`` next to ``candidate_profile.json`` (gitignored,
``ranking_config.example.json`` documents the shape). It is user configuration,
like the profile and the search config, so it lives with them rather than in
the database: it survives a database reset and can be edited or backed up by
hand.

Backward compatibility: without the file (or without a saved "Custom" entry in
it) the Custom preset is ``SCORING_WEIGHTS`` from ``.env`` and it is the active
preset, which is exactly the old behaviour. A saved Custom entry remembers the
``SCORING_WEIGHTS`` value it was saved under; when that value changes later
(edited by hand or in the legacy dashboard) the ``.env`` value wins again.

Everything here is pure apart from ``load_config`` / ``save_config``; the path
is read from ``config.RANKING_CONFIG_PATH`` at call time so tests can patch it.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import re
import threading
from pathlib import Path
from typing import Any

import config
from modules.text_safety import strip_controls

logger = logging.getLogger(__name__)

CLASSIC_FACTORS: tuple[str, ...] = ("remote", "role_fit", "company", "comp")
BUILTIN_FACTORS: tuple[str, ...] = (*CLASSIC_FACTORS, "ai_risk")
FACTOR_LABELS: dict[str, str] = {
    "remote": "Remote",
    "role_fit": "Fit",
    "company": "Company",
    "comp": "Pay",
    "ai_risk": "AI exposure",
}
FACTOR_HINTS: dict[str, str] = {
    "remote": "Fully remote scores 100, hybrid 60, onsite lower.",
    "role_fit": "The AI's judgement of how well the job matches your profile.",
    "company": "Rating, headcount trend, layoffs and funding.",
    "comp": "Total pay against your target band.",
    "ai_risk": "An AI estimate of how exposed the role is to automation. Lower exposure scores higher.",
}

MAX_CUSTOM_FACTORS = 5
MAX_FACTOR_NAME = 40
MAX_FACTOR_DESCRIPTION = 200
MAX_USER_PRESETS = 12
MAX_PRESET_NAME = 40
CUSTOM_PRESET_ID = "custom"

CUSTOM_FACTOR_ID_RE = re.compile(r"cf_[0-9a-f]{8}")
USER_PRESET_ID_RE = re.compile(r"p_[0-9a-f]{8}")

BUILTIN_PRESETS: tuple[dict[str, Any], ...] = (
    {"id": "balanced", "name": "Balanced", "weights": {"remote": 25, "role_fit": 35, "company": 20, "comp": 20}},
    {"id": "pay_first", "name": "Pay first", "weights": {"remote": 10, "role_fit": 30, "company": 10, "comp": 50}},
    {"id": "remote_first", "name": "Remote first", "weights": {"remote": 60, "role_fit": 25, "company": 10, "comp": 5}},
)
_BUILTIN_PRESET_IDS = frozenset(p["id"] for p in BUILTIN_PRESETS)

# Same rule as PUT /api/settings/env ($ { }), plus markup and link syntax: the
# text is shown in the UI and placed in a prompt, so it stays plain.
_FORBIDDEN_TEXT = re.compile(r"[${}<>`\\]|://")


class RankingError(ValueError):
    """A ranking payload that cannot be saved; the message is safe to show the user."""


# --- Text and weights ----------------------------------------------------------


def clean_text(value: Any, max_len: int, what: str) -> str:
    """A name or description as plain single-line text, or raise ``RankingError``."""
    if not isinstance(value, str):
        raise RankingError(f"{what} must be text.")
    if "\n" in value or "\r" in value or strip_controls(value) != value:
        raise RankingError(f"{what} must be a single line without control characters.")
    text = " ".join(value.split())
    if not text:
        raise RankingError(f"{what} cannot be empty.")
    if len(text) > max_len:
        raise RankingError(f"{what} can be at most {max_len} characters.")
    if _FORBIDDEN_TEXT.search(text):
        raise RankingError(f"{what} must be plain text without $ {{ }} < > ` \\ or links.")
    return text


def _weight_value(value: Any) -> float | None:
    """A weight as a finite number from 0 to 100; None when it is anything else."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or number < 0 or number > 100:
        return None
    return number


def normalize_weights(weights: dict[str, Any]) -> dict[str, int]:
    """Scale weights to whole numbers that sum to exactly 100 (largest remainder).

    Invalid values are dropped. When every weight is 0 the factors share 100
    equally. Factors that end at 0 are left out: a factor is on only while it
    carries weight. Returns {} when nothing valid was given.
    """
    valid: list[tuple[str, float]] = []
    for key, raw in weights.items():
        number = _weight_value(raw)
        if number is not None:
            valid.append((str(key), number))
    if not valid:
        return {}
    total = sum(w for _, w in valid)
    shares = [100 / len(valid)] * len(valid) if total <= 0 else [w * 100 / total for _, w in valid]
    ints = [math.floor(s) for s in shares]
    leftover = 100 - sum(ints)
    by_remainder = sorted(range(len(valid)), key=lambda i: shares[i] - ints[i], reverse=True)
    for i in by_remainder[:leftover]:
        ints[i] += 1
    return {key: ints[i] for i, (key, _) in enumerate(valid) if ints[i] > 0}


def factor_fingerprint(name: str, description: str) -> str:
    """Identifies one wording of a custom factor: a stored score counts only for
    the wording it was made for."""
    return hashlib.sha256(f"{name}\n{description}".encode()).hexdigest()[:12]


# --- .env compatibility --------------------------------------------------------


def env_weights() -> dict[str, int]:
    """``SCORING_WEIGHTS`` from config as raw whole numbers for the four classic factors."""
    raw = config.SCORING_WEIGHTS if isinstance(config.SCORING_WEIGHTS, dict) else {}
    out: dict[str, int] = {}
    for key in CLASSIC_FACTORS:
        value = raw.get(key, 0)
        out[key] = int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0 else 0
    return out


def env_stamp() -> str:
    """The current ``SCORING_WEIGHTS`` as "40,30,20,10" (marks which .env value a saved Custom preset replaced)."""
    weights = env_weights()
    return ",".join(str(weights[k]) for k in CLASSIC_FACTORS)


def _env_custom_weights() -> dict[str, int]:
    weights = env_weights()
    if sum(weights.values()) == 100:
        # The usual case: exactly what the user typed, zeros meaning "off".
        return {k: v for k, v in weights.items() if v > 0}
    return normalize_weights(dict(weights))


# --- Loading -------------------------------------------------------------------


def _valid_custom_factors(raw: Any) -> list[dict[str, str]]:
    """Custom factor definitions from stored JSON; invalid or duplicate entries are dropped."""
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        factor_id = item.get("id")
        if not isinstance(factor_id, str) or not CUSTOM_FACTOR_ID_RE.fullmatch(factor_id) or factor_id in seen:
            continue
        try:
            name = clean_text(item.get("name"), MAX_FACTOR_NAME, "Name")
            description = clean_text(item.get("description"), MAX_FACTOR_DESCRIPTION, "Description")
        except RankingError:
            continue
        seen.add(factor_id)
        out.append({"id": factor_id, "name": name, "description": description,
                    "fp": factor_fingerprint(name, description)})
        if len(out) >= MAX_CUSTOM_FACTORS:
            break
    return out


def _stored_weights(raw: Any, valid_keys: frozenset[str]) -> dict[str, int]:
    if not isinstance(raw, dict):
        return {}
    return normalize_weights({k: v for k, v in raw.items() if k in valid_keys})


def _build_config(raw: Any) -> dict[str, Any]:
    """The effective ranking configuration from the stored JSON (never raises)."""
    raw = raw if isinstance(raw, dict) else {}
    factors = _valid_custom_factors(raw.get("custom_factors"))
    valid_keys = frozenset(BUILTIN_FACTORS) | {f["id"] for f in factors}

    stored_custom = raw.get("custom") if isinstance(raw.get("custom"), dict) else {}
    custom_weights = (
        _stored_weights(stored_custom.get("weights"), valid_keys)
        if stored_custom.get("env_stamp") == env_stamp() else {}
    )
    presets: list[dict[str, Any]] = [{
        "id": CUSTOM_PRESET_ID, "name": "Custom", "builtin": False,
        "weights": custom_weights or _env_custom_weights() or dict(BUILTIN_PRESETS[0]["weights"]),
    }]
    presets += [{"id": p["id"], "name": p["name"], "builtin": True, "weights": dict(p["weights"])}
                for p in BUILTIN_PRESETS]

    names = {p["name"].casefold() for p in presets}
    ids = {p["id"] for p in presets}
    for item in raw.get("presets") if isinstance(raw.get("presets"), list) else []:
        if not isinstance(item, dict):
            continue
        preset_id = item.get("id")
        if not isinstance(preset_id, str) or not USER_PRESET_ID_RE.fullmatch(preset_id) or preset_id in ids:
            continue
        try:
            name = clean_text(item.get("name"), MAX_PRESET_NAME, "Preset name")
        except RankingError:
            continue
        weights = _stored_weights(item.get("weights"), valid_keys)
        if not weights or name.casefold() in names:
            continue
        ids.add(preset_id)
        names.add(name.casefold())
        presets.append({"id": preset_id, "name": name, "builtin": False, "weights": weights})
        if len(presets) - 1 - len(BUILTIN_PRESETS) >= MAX_USER_PRESETS:
            break

    active = raw.get("active_preset")
    return {
        "active_preset": active if active in ids else CUSTOM_PRESET_ID,
        "presets": presets,
        "custom_factors": factors,
    }


_cache_lock = threading.Lock()
_cache: tuple[tuple[Any, ...], dict[str, Any]] | None = None


def _path() -> Path:
    return Path(config.RANKING_CONFIG_PATH)


def load_config() -> dict[str, Any]:
    """The effective ranking configuration: ``{active_preset, presets, custom_factors}``.

    Never raises: a missing or unreadable file gives the ``.env`` behaviour.
    Cached on the file's mtime/size and the current ``SCORING_WEIGHTS``. Treat
    the result as read-only.
    """
    global _cache
    path = _path()
    try:
        stat = path.stat()
        signature: tuple[Any, ...] = (str(path), stat.st_mtime_ns, stat.st_size, env_stamp())
    except OSError:
        signature = (str(path), None, None, env_stamp())
    with _cache_lock:
        if _cache is not None and _cache[0] == signature:
            return _cache[1]
    raw: Any = {}
    if signature[1] is not None:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            logger.warning("Could not read %s (%s); using SCORING_WEIGHTS.", path.name, e)
    built = _build_config(raw)
    with _cache_lock:
        _cache = (signature, built)
    return built


# --- Saving --------------------------------------------------------------------


def _checked_weights(raw: Any, valid_keys: frozenset[str], what: str) -> dict[str, int]:
    if not isinstance(raw, dict):
        raise RankingError(f"{what}: weights must be an object of factor: weight.")
    for key, value in raw.items():
        if key not in valid_keys:
            raise RankingError(f"{what}: unknown factor {str(key)[:40]!r}.")
        if _weight_value(value) is None:
            raise RankingError(f"{what}: each weight must be a number from 0 to 100.")
    if not any(float(v) > 0 for v in raw.values()):
        raise RankingError(f"{what}: at least one factor must stay on.")
    return normalize_weights(raw)


def validate_payload(payload: Any) -> dict[str, Any]:
    """Check a ranking payload strictly and return the JSON to store.

    ``payload`` = ``{active_preset, custom_weights, presets: [{id, name,
    weights}], custom_factors: [{id, name, description}]}``; ids are generated
    by the client (``cf_`` / ``p_`` + 8 hex digits). Raises ``RankingError``.
    """
    if not isinstance(payload, dict):
        raise RankingError("The ranking settings must be an object.")

    raw_factors = payload.get("custom_factors", [])
    if not isinstance(raw_factors, list):
        raise RankingError("custom_factors must be a list.")
    if len(raw_factors) > MAX_CUSTOM_FACTORS:
        raise RankingError(f"You can have at most {MAX_CUSTOM_FACTORS} custom factors.")
    factors: list[dict[str, str]] = []
    factor_names: set[str] = set()
    for item in raw_factors:
        if not isinstance(item, dict):
            raise RankingError("Each custom factor must be an object.")
        factor_id = item.get("id")
        if not isinstance(factor_id, str) or not CUSTOM_FACTOR_ID_RE.fullmatch(factor_id):
            raise RankingError("A custom factor has an invalid id.")
        if any(f["id"] == factor_id for f in factors):
            raise RankingError("Two custom factors share an id.")
        name = clean_text(item.get("name"), MAX_FACTOR_NAME, "Factor name")
        description = clean_text(item.get("description"), MAX_FACTOR_DESCRIPTION, "Factor description")
        if name.casefold() in factor_names or name.casefold() in {v.casefold() for v in FACTOR_LABELS.values()}:
            raise RankingError(f"There is already a factor called {name!r}.")
        factor_names.add(name.casefold())
        factors.append({"id": factor_id, "name": name, "description": description})
    valid_keys = frozenset(BUILTIN_FACTORS) | {f["id"] for f in factors}

    custom_weights = _checked_weights(payload.get("custom_weights"), valid_keys, "Custom preset")

    raw_presets = payload.get("presets", [])
    if not isinstance(raw_presets, list):
        raise RankingError("presets must be a list.")
    if len(raw_presets) > MAX_USER_PRESETS:
        raise RankingError(f"You can save at most {MAX_USER_PRESETS} presets.")
    presets: list[dict[str, Any]] = []
    names = {"custom"} | {p["name"].casefold() for p in BUILTIN_PRESETS}
    ids = {CUSTOM_PRESET_ID} | set(_BUILTIN_PRESET_IDS)
    for item in raw_presets:
        if not isinstance(item, dict):
            raise RankingError("Each preset must be an object.")
        preset_id = item.get("id")
        if not isinstance(preset_id, str) or not USER_PRESET_ID_RE.fullmatch(preset_id) or preset_id in ids:
            raise RankingError("A preset has an invalid or repeated id.")
        name = clean_text(item.get("name"), MAX_PRESET_NAME, "Preset name")
        if name.casefold() in names:
            raise RankingError(f"There is already a preset called {name!r}.")
        ids.add(preset_id)
        names.add(name.casefold())
        presets.append({"id": preset_id, "name": name,
                        "weights": _checked_weights(item.get("weights"), valid_keys, f"Preset {name!r}")})

    active = payload.get("active_preset", CUSTOM_PRESET_ID)
    if active not in ids:
        raise RankingError("The active preset does not exist.")

    return {
        "version": 1,
        "active_preset": active,
        "custom": {"weights": custom_weights, "env_stamp": env_stamp()},
        "presets": presets,
        "custom_factors": factors,
    }


def save_config(payload: Any) -> dict[str, Any]:
    """Validate and store a ranking payload; returns the new effective configuration."""
    global _cache
    stored = validate_payload(payload)
    path = _path()
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(stored, indent=2) + "\n", encoding="utf-8", newline="\n")
    os.replace(tmp, path)
    with _cache_lock:
        _cache = None  # two saves can share an mtime; never serve the older one
    return load_config()


# --- Reading the effective configuration ---------------------------------------


def active_preset(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    cfg = cfg or load_config()
    return next(p for p in cfg["presets"] if p["id"] == cfg["active_preset"])


def active_weights(cfg: dict[str, Any] | None = None) -> dict[str, int]:
    """``{factor key: weight}`` of the active preset: only factors that are on, summing to 100."""
    return dict(active_preset(cfg)["weights"])


def custom_factors(cfg: dict[str, Any] | None = None) -> list[dict[str, str]]:
    """Every defined custom factor (``{id, name, description, fp}``), in or out of the active preset."""
    return list((cfg or load_config())["custom_factors"])


def factor_label(key: str, cfg: dict[str, Any] | None = None) -> str:
    if key in FACTOR_LABELS:
        return FACTOR_LABELS[key]
    for factor in custom_factors(cfg):
        if factor["id"] == key:
            return factor["name"]
    return key


def active_factors(cfg: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """``[{key, label, weight}]`` for the active preset, heaviest first."""
    cfg = cfg or load_config()
    weights = active_weights(cfg)
    ordered = sorted(weights.items(), key=lambda kv: -kv[1])
    return [{"key": k, "label": factor_label(k, cfg), "weight": w} for k, w in ordered]


_SENTENCE_NAMES: dict[str, str] = {
    "remote": "remote", "role_fit": "fit", "company": "company", "comp": "pay", "ai_risk": "AI exposure",
}


def describe_active(cfg: dict[str, Any] | None = None) -> str:
    """One line for prompts and help text: "remote 40%, fit 30%". A custom
    factor keeps the name the user gave it."""
    return ", ".join(
        f"{_SENTENCE_NAMES.get(f['key'], f['label'])} {f['weight']}%" for f in active_factors(cfg)
    )


def public_config(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    """The configuration as served by ``GET /api/ranking``."""
    cfg = cfg or load_config()
    return {
        "active_preset": cfg["active_preset"],
        "presets": [dict(p, weights=dict(p["weights"])) for p in cfg["presets"]],
        "custom_factors": [dict(f) for f in cfg["custom_factors"]],
        "builtin_factors": [
            {"key": k, "label": FACTOR_LABELS[k], "hint": FACTOR_HINTS[k]} for k in BUILTIN_FACTORS
        ],
        "active": {"name": active_preset(cfg)["name"], "factors": active_factors(cfg)},
        "limits": {
            "custom_factors": MAX_CUSTOM_FACTORS, "factor_name": MAX_FACTOR_NAME,
            "factor_description": MAX_FACTOR_DESCRIPTION, "presets": MAX_USER_PRESETS,
            "preset_name": MAX_PRESET_NAME,
        },
    }
