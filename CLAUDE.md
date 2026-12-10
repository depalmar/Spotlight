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
- `scorer.score_confidence(job)` => `{remote, role_fit, company, comp}` booleans: real data vs neutral fallback, derived from the job's data (never from "score == 50"). `scorer.rescore_without_ai(job)` recomputes remote/company/comp + total and reuses the stored role fit.

## API Notes (insights)

Everything under `/api/*` is covered by the `_require_api_secret` middleware. Every request also passes `_guard_host_and_origin` (rules in `modules/request_guard.py`): unknown `Host` => 400 (`SPOTLIGHT_ALLOWED_HOSTS` adds names; tests allow `testserver` in `tests/conftest.py`), foreign `Origin` => 403 (`SPOTLIGHT_ALLOWED_ORIGINS` adds origins; the API's own origin counts only on a loopback Host; the extension origin only for the pinned ID `pkikdlcabkanbbnobifogdhongbkmggg` from the `key` in `extension/manifest.json` plus `SPOTLIGHT_EXTENSION_IDS`, and only on `/ingest` and `/health`). Origin-less reads labelled `Sec-Fetch-Site: cross-site|same-site` => 403 unless a top-level navigation. Every response carries `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `CORP: same-origin`, `nosniff` (`_security_headers`, the outermost middleware). Anything that spends AI or search credits must be POST, never GET (`POST /api/analytics/insights`). `rescore-all`, `poll` and `enrich-all` are single-flight; `/ingest` runs at most 3 jobs at once and queues 20 (429 beyond). uvicorn must run with `--no-proxy-headers` in every launcher. Outbound fetches of job pages go through `modules/net_guard.py`: `assert_fetchable_url` returns the canonical (IDNA 2008) URL to fetch, `guarded_client()` connects only to validated, pinned addresses (5 MB / 45 s caps in `extractor`), Playwright runs behind `EgressProxy` (one pin per host per render); this machine's own addresses are refused (tests patch `net_guard.local_addresses` to empty in `conftest.py`). ATS feed URLs are checked by `ats_adapters.feed_url_problem`; `db.create_job` refuses non-http(s) URLs and caps `description_raw` at 50,000 chars. See `SECURITY.md`.
- Untrusted text: `modules/text_safety.py` (`escape_markdown`, `one_line`, `inline_field`, `safe_model_markdown`, `prompt_field`). Use it for every Streamlit Markdown sink and widget label that shows job fields or model output, for job fields written into notes, and for job fields placed in prompts (inside a delimited block marked untrusted). Validate model output before storing it (`_validate_tailor_strategy`, `scorer._validate_role_fit_result`, `enrichment.typed_extended_intel`, `api._valid_company_suggestions`). Generated files go through `modules/output_paths.py` (inside `OUTPUT_DIR` or the temp folder only).
- `PUT /api/settings/env` validates comp targets, weights and polling values and refuses `$`, `{`, `}`; `.env` is always loaded with `interpolate=False`; `GET` returns parsed values. Aggregation logic lives in pure modules (`modules/insights.py`, `skills.py`, `dedupe.py`, `remote_detect.py`), not in `api.py`.

- Job objects (`GET /api/jobs`, `GET /api/jobs/{id}`, and the responses of `PATCH /api/jobs/{id}` and `POST /api/jobs/{id}/rescore`) carry `status_changed_at` and `score_confidence`.
- `PATCH /api/jobs/{id}` returns the full updated job. `applied_date` / `follow_up_date` take an ISO date; explicit `null` clears them (omitted = untouched). `remote_policy` (remote|hybrid|onsite|unknown) triggers a no-AI rescore when it changes.
- Status history: `db.update_job` is the single place that writes `status_history` rows and auto-sets `applied_date` (local date) on `applied`. Schema changes go in `db._migrate` and bump `SCHEMA_VERSION`.
- `POST /api/jobs/{id}/rescore` (sync; 502 + fallback saved when all providers fail), `POST /api/rescore-all` (optional `{"only_unscored": true}`), `GET /api/rescore-all/estimate` (chars/4 estimate; cost only for Anthropic models, table in `ai_client.ANTHROPIC_PRICES_PER_MTOK`).
- `POST /api/jobs/detect-remote`: regex-only remote detection for unknown policies; never overrides a known value. Also applied on ingest/poll.
- `GET /api/jobs/duplicates`, `POST /api/jobs/dedupe` (archives, so the URL stays known and polls don't re-add). Ingest/poll skip a job whose normalised (company, title) and normalised URL both match an existing row.
- `GET /api/analytics` adds `next_actions`, `confidence`, `role_fit_buckets`, `skills`, `coverage`, `funnel`, `top_matches`; `GET /api/stats` adds `follow_ups_due`.
- `GET /api/onboarding/status`, `POST /api/onboarding/dismiss|reset` (dismissed flag stored in `schema_meta`).
- Chat context lists job ids; the system prompt asks for `[Job title](job:ID)` links.
- Chat history is browser-only: `frontend/src/chatStorage.js`, localStorage key `spotlight.chats.v2` (`{version, activeId, conversations}`; each conversation `{id, type: chat|interview, title, createdAt, updatedAt, messages, job?, ended?}`), 50 conversations and 50 messages each, oldest dropped; the old `spotlight.chat.v1` array is migrated into the first conversation. The server stores no transcripts.
- `POST /api/jobs/{id}/interview-practice` (sync; chat provider): body `{history: [{role: user|assistant, content}], end: bool}`, at most 40 messages, 6,000 chars each, 60,000 in total (422 beyond); 404 unknown job; 400 when the last message is not an answer and `end` is false; 502 when the provider fails. Returns `{reply, finished, question_number, total_questions}`; the closing summary comes after 6 answers or with `end`. Prompts are built in `modules/interview_practice.py`: job fields appear only inside `<<<JOB_POSTING>>>` (via `prompt_field`, description capped at 6,000 chars), the candidate block leaves out contact details, and the reply goes through `safe_model_markdown`. Nothing is written to the database.


## ATS Résumé Builder

- `vendor/resume-skills/` is a pinned, unmodified copy of github.com/Paramchoudhary/ResumeSkills (MIT; licence file kept alongside; the files stay MIT). Do not edit it; update with `python scripts/update_resume_skills.py` and review the diff, because the text goes into system prompts.
- `modules/resume_skills.py`: `load_skill(name)` (name must match the directory listing), `list_skills()`, `skill_guidance(*names, max_chars=)` returns a delimited reference block for a SYSTEM prompt; app rules go after it. Agent-only sections, number-estimation advice and unsourced statistics are stripped. Never show such statistics in the UI.
- `modules/ats.py`: `ats_report(resume, job)` is deterministic (no AI). Score = 0.60 keywords + 0.25 format + 0.15 sections (0.60 format + 0.40 sections without job keywords). It also renders the résumé with `generate_resume_docx` and inspects that file.
- `modules/tailor.py`: auto-tailoring rewrites the summary and REORDERS bullets and skills only; `_validate_tailored` enforces it (also filters `priority_keywords`, validates `skills_order`, and reverts a summary that adds a number or job skill the master résumé lacks). `generate_resume_docx` must keep passing `ats.inspect_docx` (no tables, headers/footers, images, text boxes; standard fonts).
- `modules/resume_suggestions.py`: suggestions are never applied automatically. `validate_suggestion` drops anything with a number not in the original bullet (outside a `[placeholder]`), a new capitalised/tech-shaped term, or a job skill the résumé lacks.
- Accepted rewrites are per job: table `resume_overrides` (functions at the end of `db.py`), applied by `tailor.apply_overrides`; never write them to `master_resume.json`. A remaining `[placeholder]` blocks .docx export (`PlaceholderError` / HTTP 409).
- Endpoints live in `api_resume.py` (an `APIRouter` included by `api.py`): `/api/jobs/{id}/ats`, `/resume-suggestions`, `/resume-overrides`, `/ats-resume.docx`, `/api/resume/ats`, `/api/resume-skills`.
- UI: `frontend/src/components/resume/` (`AtsPanel`, `ResumeAtsCard`, pure helpers in `atsHelpers.js`).
