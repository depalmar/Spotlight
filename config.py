"""Application configuration loaded from environment variables."""

import os
import re
import sys
from pathlib import Path

from dotenv import load_dotenv

# interpolate=False: "${OTHER_VAR}" in a value stays literal text. Expansion
# would let a value saved through the settings API read out another secret.
load_dotenv(override=True, interpolate=False)

# Paths
BASE_DIR = Path(__file__).parent
DATA_DIR = BASE_DIR / "data"
OUTPUT_DIR = BASE_DIR / "output"
DB_PATH = DATA_DIR / "spotlight.db"
MASTER_RESUME_PATH = BASE_DIR / "master_resume.json"
CANDIDATE_PROFILE_PATH = BASE_DIR / "candidate_profile.json"
SEARCH_CONFIG_PATH = BASE_DIR / "search_config.json"
# Ranking presets and custom factors (modules/ranking.py). Optional: without it
# SCORING_WEIGHTS below is the active "Custom" preset. Unlike the files above
# the app writes this one, so SPOTLIGHT_RANKING_CONFIG can move it to a
# writable place (docker-compose.yml keeps it in the data volume).
RANKING_CONFIG_PATH = Path(os.getenv("SPOTLIGHT_RANKING_CONFIG", "").strip() or BASE_DIR / "ranking_config.json")

# AI Configuration
# Providers: anthropic, gemini, openai
AI_PROVIDER: str = os.getenv("AI_PROVIDER", "gemini")
CHAT_AI_PROVIDER: str = os.getenv("CHAT_AI_PROVIDER", AI_PROVIDER)

# Model menus offered in Settings (React + Streamlit). Last reviewed Dec 2026.
# The first entry is NOT special; defaults are set explicitly below. To use a
# model that isn't listed, add it here.
MODEL_OPTIONS: dict[str, list[str]] = {
    "CLAUDE_MODEL": ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
    "GEMINI_MODEL": ["gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.8-flash", "gemini-3.5-flash-lite"],
    "GPT_MODEL": ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra"],
}
# The recommended model per provider. Settings shows a provider's model as
# "Not set" until that provider has a key, then preselects this one, labelled
# "(recommended)". AI calls use it while no model is saved in .env, so an
# install that never picked a model keeps working exactly as before.
MODEL_DEFAULTS: dict[str, str] = {
    "CLAUDE_MODEL": "claude-sonnet-5-5",
    "GEMINI_MODEL": "gemini-4-hydrogen",
    "GPT_MODEL": "gpt-6-luna",
}
RECOMMENDED_MODELS = MODEL_DEFAULTS


def resolve_model(key: str, value: str | None) -> str:
    """Return ``value`` if it is a known model for ``key``, else the recommended one.

    Used for AI calls. Protects against a stale/retired model id saved in .env
    (e.g. from an older version of the app) breaking every AI call.
    """
    default = MODEL_DEFAULTS[key]
    value = (value or "").strip()
    if value in MODEL_OPTIONS[key]:
        return value
    if value:
        print(f"[config] {key}={value!r} is not a known model; using {default!r}.", file=sys.stderr)
    return default


def saved_model(key: str, value: str | None) -> str:
    """The model the user chose for ``key``: ``value`` if it is a known model, else "".

    Unlike ``resolve_model`` there is no fallback: "" means "not set", which
    Settings shows as such instead of silently showing the recommended model.
    """
    value = (value or "").strip()
    return value if value in MODEL_OPTIONS[key] else ""


def is_placeholder_key(val: str) -> bool:
    """True for empty or template-looking API key values (e.g. 'sk-ant-...', 'your-key-here')."""
    v = (val or "").strip()
    if not v:
        return True
    low = v.lower()
    return v.endswith("...") or v.endswith("…") or low.startswith("your-") or low.startswith("your_")         or low in {"changeme", "xxx", "none", "null"}


def env_api_key(name: str) -> str:
    """Read an API key from the environment, treating placeholder values as unset."""
    val = os.getenv(name, "")
    return "" if is_placeholder_key(val) else val.strip()


ANTHROPIC_API_KEY: str = env_api_key("ANTHROPIC_API_KEY")

# How Spotlight authenticates to Anthropic:
#   "api_key" - ANTHROPIC_API_KEY from .env (default)
#   "console" - a Claude Console sign-in made with `ant auth login`; the
#               Anthropic SDK reads and refreshes the stored token itself.
# Both are pay-as-you-go API billing. A Claude Pro/Max (claude.ai) subscription
# cannot be used by third-party apps such as Spotlight.
ANTHROPIC_AUTH: str = (os.getenv("ANTHROPIC_AUTH", "api_key").strip().lower() or "api_key")
if ANTHROPIC_AUTH not in {"api_key", "console"}:
    ANTHROPIC_AUTH = "api_key"
# Profile created by `ant auth login --profile <name>`; blank = the active profile.
ANTHROPIC_CONSOLE_PROFILE: str = os.getenv("ANTHROPIC_CONSOLE_PROFILE", "").strip()

_PROFILE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$")


def valid_profile_name(name: str) -> bool:
    """Profile names become file names; reject anything that could escape the config dir."""
    return bool(_PROFILE_NAME_RE.match(name or "")) and ".." not in name


def anthropic_config_dir() -> Path:
    """Where `ant auth login` stores profiles (same rules as the Anthropic SDK)."""
    env = os.environ.get("ANTHROPIC_CONFIG_DIR")
    if env:
        return Path(env)
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        return (Path(appdata) if appdata else Path.home() / "AppData" / "Roaming") / "Anthropic"
    return Path.home() / ".config" / "anthropic"


def console_profile_name() -> str:
    """The Console profile to use: the configured one, else the active one, else 'default'."""
    name = ANTHROPIC_CONSOLE_PROFILE
    if not name:
        try:
            name = (anthropic_config_dir() / "active_config").read_text(encoding="utf-8").strip()
        except OSError:
            name = ""
    name = name or "default"
    return name if valid_profile_name(name) else "default"


def console_signed_in() -> bool:
    """True if a Console profile exists. Checks only the non-secret profile config
    file; the credentials file is never opened here."""
    try:
        return (anthropic_config_dir() / "configs" / f"{console_profile_name()}.json").is_file()
    except OSError:
        return False


def anthropic_available() -> bool:
    """Whether the Anthropic provider has usable credentials in the selected mode."""
    if ANTHROPIC_AUTH == "console":
        return console_signed_in()
    return bool(ANTHROPIC_API_KEY)
CLAUDE_MODEL: str = resolve_model("CLAUDE_MODEL", os.getenv("CLAUDE_MODEL"))

GOOGLE_API_KEY: str = env_api_key("GOOGLE_API_KEY")
GEMINI_MODEL: str = resolve_model("GEMINI_MODEL", os.getenv("GEMINI_MODEL"))

OPENAI_API_KEY: str = env_api_key("OPENAI_API_KEY")
GPT_MODEL: str = resolve_model("GPT_MODEL", os.getenv("GPT_MODEL"))

BRAVE_API_KEY: str = env_api_key("BRAVE_API_KEY")

# Web search provider for job discovery + company enrichment (all OPTIONAL).
# The app also pulls jobs directly from ATS feeds (Greenhouse/Lever/Ashby/
# Workday) with no search key at all. Provider: brave (default), tavily, serper.
SEARCH_PROVIDER: str = os.getenv("SEARCH_PROVIDER", "brave")
TAVILY_API_KEY: str = env_api_key("TAVILY_API_KEY")
SERPER_API_KEY: str = env_api_key("SERPER_API_KEY")

# Optional page fetcher for job-posting URLs that need JavaScript or block simple
# requests. When set, extraction tries Firecrawl before the local Playwright
# browser (job URLs are then sent to Firecrawl). Unset = local-only, as before.
FIRECRAWL_API_KEY: str = env_api_key("FIRECRAWL_API_KEY")

OLLAMA_BASE_URL: str = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL: str = os.getenv("OLLAMA_MODEL", "llama3.1")


def _env_int(name: str, default: int, low: int, high: int) -> int:
    """A whole number from the environment within [low, high]; anything else gives the default."""
    raw = os.getenv(name, "").strip()
    return int(raw) if raw.isdigit() and low <= int(raw) <= high else default


# Context window sent with every Ollama call, in tokens. Ollama's own default
# can be as small as 4,096, which silently cuts the start off a tailoring
# prompt. One fixed size: changing it between calls makes Ollama reload the model.
OLLAMA_NUM_CTX: int = _env_int("OLLAMA_NUM_CTX", 8192, 2048, 131072)
# Seconds to wait for one Ollama reply. A local model on a CPU can take
# minutes to tailor a résumé; a timeout is not retried (it would start over).
OLLAMA_TIMEOUT: int = _env_int("OLLAMA_TIMEOUT", 600, 30, 3600)

# Scoring Weights (remote, role_fit, company, comp)
_WEIGHT_KEYS = ["remote", "role_fit", "company", "comp"]
_weights_raw = os.getenv("SCORING_WEIGHTS", "40,30,20,10")
try:
    _weight_parts = [int(w.strip()) for w in _weights_raw.split(",") if w.strip()]
    if len(_weight_parts) != 4:
        _weight_parts = [40, 30, 20, 10]
except Exception:
    _weight_parts = [40, 30, 20, 10]
SCORING_WEIGHTS: dict[str, int] = dict(zip(_WEIGHT_KEYS, _weight_parts, strict=False))

# Compensation Targets
def _parse_comp(val: str, default: int) -> int:
    try:
        if not val:
            return default
        # Remove commas, $ signs, spaces
        clean_val = "".join(c for c in str(val) if c.isdigit())
        return int(clean_val) if clean_val else default
    except Exception:
        return default

# Neutral placeholders only — set your real targets in .env, never in tracked code.
TARGET_COMP_FLOOR: int = _parse_comp(os.getenv("TARGET_COMP_FLOOR", "100000"), 100000)
TARGET_COMP_CEILING: int = _parse_comp(os.getenv("TARGET_COMP_CEILING", "200000"), 200000)
if TARGET_COMP_FLOOR >= TARGET_COMP_CEILING:
    # Just auto-fix it rather than crashing the whole app
    TARGET_COMP_CEILING = TARGET_COMP_FLOOR + 50000

# Opt-in: after a job is scored and reaches Fit 70+ without an AI exposure
# estimate, make one estimate in the background (modules/ai_risk_auto.py).
# Off by default: every estimate is a paid AI call.
AUTO_AI_EXPOSURE: bool = os.getenv("AUTO_AI_EXPOSURE", "false").strip().lower() == "true"

# Polling
POLLING_ENABLED: bool = os.getenv("POLLING_ENABLED", "false").lower() == "true"
_interval_raw = os.getenv("POLLING_INTERVAL_HOURS", "6").strip()
POLLING_INTERVAL_HOURS: int = int(_interval_raw) if _interval_raw.isdigit() and 1 <= int(_interval_raw) <= 168 else 6

# FastAPI
WEBHOOK_PORT: int = int(os.getenv("WEBHOOK_PORT", "8001"))
STREAMLIT_PORT: int = int(os.getenv("STREAMLIT_PORT", "8501"))


def reload() -> None:
    """Re-read .env and refresh this module's settings in place.

    Long-running processes (e.g. the scheduled poller) can call this to pick up
    settings saved to .env by the API process without a restart. Code that reads
    ``config.X`` attributes sees the refreshed value; modules that did
    ``from config import X`` keep their imported copy until their next start.
    """
    import importlib
    importlib.reload(sys.modules[__name__])
