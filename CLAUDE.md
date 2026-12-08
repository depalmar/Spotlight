# Spotlight — AI-Powered Job Search Platform

## Project Overview

AI-powered job intelligence and resume tailoring app that runs locally. Ingests job listings (URL/HTML, Chrome extension, web search, direct ATS feeds), scores them against your profile, and generates tailored resumes, cover letters and interview prep. Licensed under PolyForm Noncommercial 1.0.0 (see `LICENSE`): free for personal and noncommercial use; no commercial use.

## Architecture

```
URL/HTML / Chrome ext / Poller ──> FastAPI (api.py, :8001) ──> Extractor (AI) ──> Scorer ──> SQLite (db.py)
                                         ^
React frontend (frontend/, Vite, :5173) ─┘        Streamlit app.py (:8501) = legacy dashboard
```

## Stack

| Component | Detail |
|-----------|--------|
| Main UI | React 19 + Vite + Tailwind (`frontend/`), dev server on port 5173 |
| API | FastAPI + Uvicorn (`api.py`), port 8001 (`WEBHOOK_PORT`) |
| Legacy UI | Streamlit (`app.py`), port 8501 — kept working, no new features |
| AI | Anthropic, Google Gemini (`google-genai` SDK), OpenAI, Ollama — pluggable registry with fallback chain in `modules/ai_client.py`. Anthropic auth: API key or Claude Console sign-in (`ANTHROPIC_AUTH=console`, `ant auth login` profile passed as `Anthropic(profile=...)`); Opus/Sonnet 5.5 calls use server-side refusal fallbacks |
| Web search | Brave / Tavily / Serper via `modules/search.py` (`SEARCH_PROVIDER`), all optional |
| Page fetch | `modules/extractor.py`: httpx, then Firecrawl v2 scrape if `FIRECRAWL_API_KEY` is set (optional), then Playwright Chromium |
| ATS feeds | Greenhouse / Lever / Ashby / Workday adapters in `modules/ats_adapters.py` |
| Database | SQLite (`db.py`, `data/spotlight.db`) |
| Browser ext | Chrome extension (`extension/`) |

## Key Files

| File | Purpose |
|------|---------|
| `api.py` | All HTTP endpoints used by the React UI and extension |
| `app.py` | Streamlit dashboard (legacy) |
| `run.py` | Runs Streamlit + API (legacy launcher) |
| `scripts/start.sh`, `scripts/start.ps1` | Preferred launchers: API + React (falls back to Streamlit if `frontend/node_modules` is missing) |
| `config.py` | Env config, model menus (`MODEL_OPTIONS`/`MODEL_DEFAULTS`), placeholder-key detection |
| `doctor.py` | Preflight checklist (keys, DB, ports, tooling) |
| `seed_demo.py` | Adds/removes fake demo jobs (`--clear`) for trying the UI |
| `modules/` | extractor, scorer, enrichment, tailor, cover_letter, interview_prep, poller, notifications |
| `master_resume.json` | Resume source of truth (gitignored; copy from `.example`) |

## Running

```bash
pip install -r requirements.txt -r requirements-dev.txt   # or uv pip install ...
playwright install chromium
cd frontend && npm ci && cd ..
cp .env.example .env            # set one AI key
bash scripts/start.sh           # Windows: powershell -ExecutionPolicy Bypass -File scripts\start.ps1
```

## Testing and Linting

- Python: `pytest -q` (tests in `tests/`, `asyncio_mode = auto`), `ruff check .`
- Frontend: `cd frontend && npm test` (vitest), `npm run lint` (eslint)
- Tests must not call real AI providers or write the real `.env` — patch `config` attributes and `api.set_key`.

## Coding Standards

- Python 3.10+ with type hints on all functions
- All AI calls go through `modules/ai_client.call_ai` / `call_ai_json` — never call a provider SDK directly from feature code
- No hardcoded API keys — `.env` only; placeholder values (`sk-ant-...`, `your-...`) are treated as unset
- `master_resume.json` is the source of truth for resume content — never modify bullets, only reorder
- SQLite for local persistence — no external database dependencies
- Markdown-first for any generated output (cover letters, summaries)

## Privacy Notes

- Your personal job search data is stored locally — keep your configs in .gitignore
- Never commit real job applications, salary data, or personal contact info to git
- `.env` must be in `.gitignore`
- `data/` directory with SQLite DB should be in `.gitignore`

## Scoring Model

`modules/scorer.py` — total 0-100 = weighted sum (`SCORING_WEIGHTS`, default remote 40 / role fit 30 / company 20 / comp 10):
- Remote: remote 100, hybrid 60, onsite 40 (preferred region) / 10 / 25 (no location), unknown 50
- Role fit: AI score; prompt criteria come from `role_fit_criteria` in `candidate_profile.json` (`[{criterion, weight}]`, invalid entries and `<placeholder>` text dropped, weights normalised to 100 by `normalize_role_fit_criteria`). Absent/invalid => generic default: core skills 50, title/seniority 25, leadership/scope 25. Editable via GET/PUT `/api/settings/profile` and the Settings view.
- Company: Glassdoor rating, headcount trend, funding, risk flags (neutral 50 without data)
- Comp: salary vs `TARGET_COMP_FLOOR`/`TARGET_COMP_CEILING` (neutral 50 without data)
- `score_breakdown.role_fit.ai_scored == false` means role fit is a placeholder (no JD or AI call failed); a 50.0 total usually means every factor fell back to neutral.
