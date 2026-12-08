"""Spotlight preflight check — run `python doctor.py` to verify your setup.

Prints a checklist of everything Spotlight needs (AI key, database, ports,
optional tooling) so a first-time tester can fix problems before starting the
app. Exits non-zero if a *blocking* issue is found.
"""

import json
import shutil
import socket
import sys
from pathlib import Path

import config

# level -> (exit-blocking?, label)
_LABELS = {"ok": "OK  ", "warn": "WARN", "fail": "FAIL"}


def check_python() -> tuple[str, str]:
    major, minor = sys.version_info.major, sys.version_info.minor
    if (major, minor) < (3, 10):
        return "fail", f"Python {major}.{minor} found — Spotlight needs 3.10+"
    return "ok", f"Python {major}.{minor}"


def check_ai_provider() -> tuple[str, str]:
    configured = [
        name for name, key in (
            ("anthropic", config.anthropic_available()),
            ("gemini", config.GOOGLE_API_KEY),
            ("openai", config.OPENAI_API_KEY),
        ) if key
    ]
    if not configured:
        if config.ANTHROPIC_AUTH == "console":
            return "fail", (
                "ANTHROPIC_AUTH=console but no Claude Console sign-in found for profile "
                f"'{config.console_profile_name()}' — run `ant auth login`"
            )
        return "fail", (
            "No AI key set — add ANTHROPIC_API_KEY, GOOGLE_API_KEY, or "
            "OPENAI_API_KEY to .env (any one), or sign in with `ant auth login` "
            "and set ANTHROPIC_AUTH=console"
        )
    return "ok", f"AI key configured: {', '.join(configured)}"


def check_provider_match() -> tuple[str, str]:
    provider = config.AI_PROVIDER.lower()
    key_for = {
        "anthropic": config.anthropic_available(),
        "gemini": config.GOOGLE_API_KEY,
        "openai": config.OPENAI_API_KEY,
    }
    if provider in key_for and not key_for[provider]:
        fallbacks = [name for name, key in key_for.items() if key]
        if fallbacks:
            return "warn", (
                f"AI_PROVIDER={provider} has no key — will fall back to "
                f"{fallbacks[0]}"
            )
    return "ok", f"AI_PROVIDER={config.AI_PROVIDER}"


def check_database() -> tuple[str, str]:
    try:
        import db
        db.ensure_initialized()
        return "ok", f"Database ready ({config.DB_PATH})"
    except Exception as e:  # noqa: BLE001 - report any failure to the user
        return "fail", f"Database not writable: {e}"


def check_master_resume() -> tuple[str, str]:
    path = Path(config.MASTER_RESUME_PATH)
    if not path.exists():
        return "warn", (
            "master_resume.json missing — copy master_resume.example.json "
            "(needed for resume tailoring)"
        )
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError) as e:
        return "warn", f"master_resume.json is not valid JSON: {e}"
    missing = [k for k in ("contact", "experience") if k not in data]
    if missing:
        return "warn", f"master_resume.json is missing keys: {', '.join(missing)}"
    return "ok", "master_resume.json present and valid"


def check_candidate_profile() -> tuple[str, str]:
    if not Path(config.CANDIDATE_PROFILE_PATH).exists():
        return "warn", (
            "candidate_profile.json missing — scoring uses defaults; copy "
            "candidate_profile.example.json"
        )
    return "ok", "candidate_profile.json present"


def _port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


def check_ports() -> tuple[str, str]:
    busy = [p for p in (config.WEBHOOK_PORT, config.STREAMLIT_PORT) if _port_in_use(p)]
    if busy:
        ports = ", ".join(str(p) for p in busy)
        return "warn", f"Port(s) {ports} in use — Spotlight may already be running"
    return "ok", f"Ports {config.WEBHOOK_PORT}/{config.STREAMLIT_PORT} are free"


def check_node() -> tuple[str, str]:
    node = shutil.which("node")
    if not node:
        return "warn", (
            "Node.js not found — only needed for the React dashboard; the "
            "Streamlit UI works without it"
        )
    return "ok", f"Node.js found ({node})"


def check_search() -> tuple[str, str]:
    provider = config.SEARCH_PROVIDER.lower()
    key_for = {
        "brave": config.BRAVE_API_KEY,
        "tavily": config.TAVILY_API_KEY,
        "serper": config.SERPER_API_KEY,
    }
    if key_for.get(provider):
        return "ok", f"Search provider '{provider}' is configured"
    return "warn", (
        f"No '{provider}' search key — discovery falls back to the free ATS "
        "feeds in search_config.json"
    )


def run_checks() -> list[tuple[str, tuple[str, str]]]:
    return [
        ("Python version", check_python()),
        ("AI provider key", check_ai_provider()),
        ("Provider/key match", check_provider_match()),
        ("Database", check_database()),
        ("Master resume", check_master_resume()),
        ("Candidate profile", check_candidate_profile()),
        ("Ports", check_ports()),
        ("Node.js (React UI)", check_node()),
        ("Search provider", check_search()),
    ]


def main() -> int:
    print("Spotlight preflight check\n")
    failures = 0
    for name, (level, msg) in run_checks():
        print(f"  [{_LABELS[level]}] {name}: {msg}")
        if level == "fail":
            failures += 1
    print()
    if failures:
        print(f"{failures} blocking issue(s). Fix the FAIL items above, then re-run: python doctor.py")
        return 1
    print("All required checks passed. Start Spotlight with: python run.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
