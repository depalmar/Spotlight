# Spotlight — AI-Powered Job Search Platform

## Project Overview

AI-powered job intelligence and resume tailoring app that runs locally. Ingests job listings (URL/HTML, Chrome extension, web search, direct ATS feeds), scores them against your profile, and generates tailored resumes, cover letters and interview prep. Licensed under PolyForm Strict 1.0.0 (see `LICENSE`): source-available; noncommercial use only, no redistribution, no changes or new works. Outside code contributions are not accepted.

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
| `seed_demo.py` | Adds/removes fake demo jobs, intel, prep notes and sample documents in `output/` (`--clear`) for trying the UI; the demo résumé is `master_resume.example.json` |
| `modules/` | extractor, scorer, ranking, factor_scoring, ai_risk, enrichment, company_intel, tailor, cover_letter, interview_prep, poller, notifications |
| `api_ranking.py` | Ranking presets, custom factors and AI-exposure endpoints (an `APIRouter` included by `api.py`) |
| `api_files.py` | Files view: list / download / delete generated documents in `output/` (allow-list in `modules/output_files.py`) |
| `ranking_config.json` | Ranking presets + custom factors (gitignored, optional; written by `PUT /api/ranking`; shape in `.example`) |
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
- Frontend form helper text under a field goes through `components/FieldHint.jsx` (or `HINT_CLS` in `settingsApi.js`): `text-sm` with relaxed leading, never `text-xs`

## Privacy Notes

- Your personal job search data is stored locally — keep your configs in .gitignore
- Never commit real job applications, salary data, or personal contact info to git
- `.env` must be in `.gitignore`
- `data/` directory with SQLite DB should be in `.gitignore`

## Scoring Model

`modules/scorer.py` — total 0-100 = weighted sum over the ACTIVE ranking preset's factors (`modules/ranking.py`). Without `ranking_config.json` that is `SCORING_WEIGHTS` (default remote 40 / role fit 30 / company 20 / comp 10):
- Remote (`_score_remote`), by `work_arrangement` in `candidate_profile.json` (`scorer.work_arrangement()`; `remote_only` | `remote_or_hybrid` | `any`, missing/invalid => `remote_or_hybrid`): remote 100 and unknown 50 always. `remote_or_hybrid`: hybrid 60, onsite 40 (preferred region) / 10 / 25 (no location). `remote_only`: hybrid 15, onsite 0, wherever. `any`: hybrid 85 and onsite 80 in a preferred region, else as `remote_or_hybrid`. Regions match the location case-insensitively (substring). `PUT /api/settings/profile` validates the value (422) and, when the arrangement or the regions change, re-scores every job WITHOUT AI (`api_ranking.rescore_all_without_ai`) and returns `rescored`. Remote only: the poller skips results that are `onsite` after `apply_remote_detection` (before any AI), and the dashboard's "Remote only" filter starts on (`frontend/src/workArrangement.js`; turning it off is kept in sessionStorage).
- Role fit: AI score; prompt criteria come from `role_fit_criteria` in `candidate_profile.json` (`[{criterion, weight}]`, invalid entries and `<placeholder>` text dropped, weights normalised to 100 by `normalize_role_fit_criteria`). Absent/invalid => generic default: core skills 50, title/seniority 25, leadership/scope 25. Editable via GET/PUT `/api/settings/profile` and the Settings view.
- Company: Glassdoor rating, headcount trend, funding, risk flags (neutral 50 without data)
- Comp: salary vs `TARGET_COMP_FLOOR`/`TARGET_COMP_CEILING` (neutral 50 without data)
- `score_breakdown.role_fit.ai_scored == false` means role fit is a placeholder (no JD or AI call failed); a 50.0 total usually means every factor fell back to neutral.
- `scorer.score_confidence(job)` => `{remote, role_fit, company, comp}` booleans: real data vs neutral fallback, derived from the job's data (never from "score == 50"). It adds `ai_risk` and custom factor ids ONLY while they are in the active preset (false = no estimate / no score for the factor's current wording). `scorer.rescore_without_ai(job)` recomputes remote/company/comp + total and reuses the stored role fit, custom-factor scores and AI-exposure estimate.
- Ranking (`modules/ranking.py`, pure apart from `load_config`/`save_config`; path read from `config.RANKING_CONFIG_PATH` at call time, patched to a temp file by `tests/conftest.py`): factor keys are `remote`, `role_fit`, `company`, `comp`, `ai_risk` and custom ids `cf_` + 8 hex. Presets: 3 read-only built-ins (`balanced`, `pay_first`, `remote_first`), `custom`, and up to 12 saved (`p_` + 8 hex; ids are generated by the client). A factor is on when its weight is > 0; weights are normalised to integers summing to 100 (`normalize_weights`, largest remainder); at least one factor must stay on. Stored in a JSON file because it is user config like the profile and search config (survives a DB reset). Backward compatibility: no file, or no saved `custom` entry, => Custom = `SCORING_WEIGHTS` and it is active. A saved Custom entry carries `env_stamp` (the `SCORING_WEIGHTS` it was saved under); when `.env` changes later, `.env` wins again.
- Custom factors: max 5, name <= 40 chars, description <= 200, plain single-line text (`ranking.clean_text` refuses `$ { } < > \`` backslash, `://`, control characters). `score_job` scores ALL defined custom factors inside the role-fit call (`factor_scoring.prompt_section` appended to the role-fit prompt, reply field `custom_factors`), so switching presets never needs AI. `factor_scoring.score_custom_factors` is the stand-alone one-call-per-job version for backfills. A score is tied to the factor's wording by a fingerprint (`fp`); a reworded or unscored factor is a neutral 50 with `scored: false`.
- `score_breakdown` keeps `remote`, `role_fit`, `company`, `comp` (a factor that is off has `weight: 0`) and adds `ai_risk` (`{score, weight, estimated}`, present once estimated or weighted), `custom` (`{id: {score, reason, scored, name, fp, weight}}`) and `preset` (`{id, name}`).
- AI exposure (`modules/ai_risk.py`, column `jobs.ai_risk`, JSON, schema v4): `{level, likelihood, reasons[2-3], mitigation?, estimated_at, model}`. On demand only, never on ingest. `validate_ai_risk` is strict (enum level, numeric 0-100 likelihood, reasons plain one-liners <= 200 chars without URLs/Markdown, level derived from the likelihood band: <34 low, >=67 high); an invalid reply is not stored. As a ranking factor it scores `100 - likelihood`; it is NOT in Overall unless a preset weights `ai_risk`.
- UI: "Fit" stays the role-fit meter and default sort whatever the preset. Pure frontend logic lives in `frontend/src/ranking.js` (mirrors `normalize_weights`; `previewTop` reorders client-side from stored factor scores); the active preset reaches the views through `analytics.ranking`.

## API Notes (insights)

Everything under `/api/*` is covered by the `_require_api_secret` middleware. Every request also passes `_guard_host_and_origin` (rules in `modules/request_guard.py`): unknown `Host` => 400 (`SPOTLIGHT_ALLOWED_HOSTS` adds names; tests allow `testserver` in `tests/conftest.py`), foreign `Origin` => 403 (`SPOTLIGHT_ALLOWED_ORIGINS` adds origins; the API's own origin counts only on a loopback Host; the extension origin only for the pinned ID `pkikdlcabkanbbnobifogdhongbkmggg` from the `key` in `extension/manifest.json` plus `SPOTLIGHT_EXTENSION_IDS`, and only on `/ingest` and `/health`). Origin-less reads labelled `Sec-Fetch-Site: cross-site|same-site` => 403 unless a top-level navigation. Every response carries `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `CORP: same-origin`, `nosniff` (`_security_headers`, the outermost middleware). Anything that spends AI or search credits must be POST, never GET (`POST /api/analytics/insights`). `rescore-all`, `poll`, `enrich-all`, `ranking/score-factors` and `jobs/ai-risk-top` are single-flight; `/ingest` runs at most 3 jobs at once and queues 20 (429 beyond). uvicorn must run with `--no-proxy-headers` in every launcher. Outbound fetches of job pages go through `modules/net_guard.py`: `assert_fetchable_url` returns the canonical (IDNA 2008) URL to fetch, `guarded_client()` connects only to validated, pinned addresses (5 MB / 45 s caps in `extractor`), Playwright runs behind `EgressProxy` (one pin per host per render); this machine's own addresses are refused (tests patch `net_guard.local_addresses` to empty in `conftest.py`). ATS feed URLs are checked by `ats_adapters.feed_url_problem`; `db.create_job` refuses non-http(s) URLs and caps `description_raw` at 50,000 chars. See `SECURITY.md`.
- Untrusted text: `modules/text_safety.py` (`escape_markdown`, `one_line`, `inline_field`, `safe_model_markdown`, `prompt_field`). Use it for every Streamlit Markdown sink and widget label that shows job fields or model output, for job fields written into notes, and for job fields placed in prompts (inside a delimited block marked untrusted). Validate model output before storing it (`_validate_tailor_strategy`, `scorer._validate_role_fit_result`, `enrichment.typed_extended_intel`, `company_intel.from_model` / `validate_stored_notes`, `api._valid_company_suggestions`, `ai_risk.validate_ai_risk`, `factor_scoring.validate_custom_scores`). Generated files go through `modules/output_paths.py` (inside `OUTPUT_DIR` or the temp folder only).
- `PUT /api/settings/env` validates comp targets, weights and polling values and refuses `$`, `{`, `}`; `.env` is always loaded with `interpolate=False`; `GET` returns parsed values. Aggregation logic lives in pure modules (`modules/insights.py`, `skills.py`, `dedupe.py`, `remote_detect.py`), not in `api.py`.

- Job objects (`GET /api/jobs`, `GET /api/jobs/{id}`, and the responses of `PATCH /api/jobs/{id}` and `POST /api/jobs/{id}/rescore`) carry `status_changed_at` and `score_confidence`.
- `PATCH /api/jobs/{id}` returns the full updated job. `applied_date` / `follow_up_date` take an ISO date; explicit `null` clears them (omitted = untouched). `remote_policy` (remote|hybrid|onsite|unknown) triggers a no-AI rescore when it changes.
- Status history: `db.update_job` is the single place that writes `status_history` rows and auto-sets `applied_date` (local date) on `applied`. Schema changes go in `db._migrate` and bump `SCHEMA_VERSION`.
- `POST /api/jobs/{id}/rescore` (sync; 502 + fallback saved when all providers fail), `POST /api/rescore-all` (optional `{"only_unscored": true}`), `GET /api/rescore-all/estimate` (chars/4 estimate; cost only for Anthropic models, table in `ai_client.ANTHROPIC_PRICES_PER_MTOK`).
- Ranking (`api_ranking.py`): `GET /api/ranking` (presets, custom factors, `active`, `limits`, per-factor `coverage`); `PUT /api/ranking` (`{active_preset, custom_weights, presets, custom_factors}`; 422 with a readable `detail` on any rule; then re-scores every job WITHOUT AI when the active preset or a factor wording changed, returns `rescored`). `GET /api/ranking/score-factors/estimate[?factor_id=]`, `POST /api/ranking/score-factors` (`{factor_ids?}`; background, single-flight, one call per job covering all of that job's unscored custom factors, active jobs only), `GET .../status`.
- AI exposure: `POST /api/jobs/{id}/ai-risk` (sync; 422 posting too short, 502 provider failure or invalid reply with nothing stored; returns the job, which now carries `ai_risk`). `GET /api/jobs/ai-risk-top/estimate`, `POST /api/jobs/ai-risk-top` (Fit >= 70, AI-scored, not archived, no estimate yet; at most `AI_RISK_BULK_MAX` = 100 per run, best fit first; single-flight), `GET .../status`.
- Company intel (`modules/enrichment.py` runs the lookup, `modules/company_intel.py` is pure): one lookup = `enrichment.SEARCHES_PER_COMPANY` (6) searches from `search_plan` (overview, competitors, news and signals with `freshness="py"`, reviews, interview) + 1 per-role salary search when the posting has no salary (never in the bulk run) + ONE `call_ai_json` call; cached per company for 7 days. Results reach the prompt only via `company_intel.prompt_results`/`build_prompt` (numbered `<<<SEARCH_RESULTS>>>` block, job fields in `<<<JOB>>>`); result pages are never fetched. `company_intel.from_model` keeps a claim only if it cites a 1-based result number that was in the prompt, then keeps <= 8 `sources` (most cited) and drops claims citing the rest. `company_notes` v2 = `{version: 2, basis: web_search|model_memory, updated_at, sources[{title, domain, url, date?}], company_summary + summary_sources, flat facts (employee_count, funding_stage, recent_funding, headquarters, industry, ceo, founded_year, culture_notes) + fact_sources{field: i}, competitors[{name, comparison?, source}], recent_news[{headline<=140, date?, sentiment, source}] newest first, risk_flags[{text, source}], signals{hiring{trend growing|steady|shrinking, evidence?, source}, layoffs[{text, date?, scale?, source}], leadership[...], launches[...]}, interview{values[], process?, questions[3]}}`; indexes are 0-based into `sources`. Flat facts keep their old names and string types so `scorer._score_company` reads old and new records. Records without `version` are the older string-only shape (`typed_extended_intel` legacy path). `validate_stored_notes` re-checks v2 on every read (cache, API).
- `POST /api/jobs/{id}/enrich[?refresh=true]` (refresh skips the cache and needs a search key, else 400; re-scores WITHOUT AI; returns `{status, job}`), `GET /api/jobs/{id}/company-intel` (free; `company_intel.intel_view`: validated intel, `pipeline_jobs` per competitor matched on `company_key`, `compare` rows, `refresh_cost`). UI: `frontend/src/components/job/CompanyIntel.jsx`, `CompanyCompare.jsx`, pure helpers in `intelData.js`.
- `POST /api/jobs/detect-remote`: regex-only remote detection for unknown policies; never overrides a known value. Also applied on ingest/poll.
- `GET /api/jobs/duplicates`, `POST /api/jobs/dedupe` (archives, so the URL stays known and polls don't re-add). Ingest/poll skip a job whose normalised (company, title) and normalised URL both match an existing row.
- `GET /api/analytics` adds `next_actions`, `confidence`, `role_fit_buckets`, `skills`, `coverage`, `funnel`, `top_matches`, `weights` (classic four always, 0 = off, plus active extras), `ranking` (`{preset, factors: [{key, label, weight}]}`) and `ai_risk` (`{estimated, low, medium, high}`); `GET /api/stats` adds `follow_ups_due`.
- `GET /api/onboarding/status`, `POST /api/onboarding/dismiss|reset` (dismissed flag stored in `schema_meta`).
- Files (`api_files.py`, pure checks in `modules/output_files.py`): `GET /api/files` (`{files: [{name, kind, label, job_id, job|null, size, created_at, modified_at}], kinds, total_size}`, newest first; `job: null` = job deleted), `GET /api/files/{name}` (attachment), `DELETE /api/files/{name}` (204; clears the job's `tailored_resume_path` / `cover_letter_path` when it pointed there). Only `resume_<id>.docx`, `cover_letter_<id>.docx`, `tailoring_<id>.json` directly in `OUTPUT_DIR`; links, reparse points, non-regular files and anything resolving elsewhere are refused (404). A new generated file type needs its pattern added to `output_files.KINDS`. ATS résumé and interview prep exports are temp files and never listed.
- Chat context lists job ids; the system prompt asks for `[Job title](job:ID)` links. The context line that explains the total score lists the active preset's weights (`ranking.describe_active()`).
- Chat history is browser-only: `frontend/src/chatStorage.js`, localStorage key `spotlight.chats.v2` (`{version, activeId, conversations}`; each conversation `{id, type: chat|interview|check-in, title, createdAt, updatedAt, messages, job?, ended?, week?}`; `week` = the check-in's Monday), 50 conversations and 50 messages each, oldest dropped; the old `spotlight.chat.v1` array is migrated into the first conversation. The server stores no transcripts.
- Interview prep export: the prep tab and a finished mock interview offer Copy (Markdown) and Download .md (`frontend/src/markdownExport.js`; file names `interview-prep-<company>-<title>.md`, parts limited to `[a-z0-9-]`). `GET /api/jobs/{id}/interview-prep.docx` (no AI; 404 without notes) renders `interview_notes` with `modules/notes_docx.notes_to_docx` in a temp folder, named `interview-prep-<id>.docx`.
- `POST /api/jobs/{id}/interview-practice` (sync; chat provider): body `{history: [{role: user|assistant, content}], end: bool}`, at most 40 messages, 6,000 chars each, 60,000 in total (422 beyond); 404 unknown job; 400 when the last message is not an answer and `end` is false; 502 when the provider fails. Returns `{reply, finished, question_number, total_questions}`; the closing summary comes after 6 answers or with `end`. Prompts are built in `modules/interview_practice.py`: job fields appear only inside `<<<JOB_POSTING>>>` (via `prompt_field`, description capped at 6,000 chars), the candidate block leaves out contact details, and the reply goes through `safe_model_markdown`. Nothing is written to the database.
- `POST /api/chat/check-in` (sync; chat provider): the weekly check-in coach. Body `{progress, history}`; `progress` = `{week_start (a Monday), day_of_week 1-7, applications: {done, target}, follow_ups: {done, target, due_now}, practice: {done, target}}` computed in the browser, validated strictly (`StrictInt`, done/due_now 0-500, target 0-100 where 0 = off, no extra fields; 422). `history` at most 20 messages, 4,000 chars each, 20,000 in total (422); 400 when the last message is not the user's; 502 when the provider fails or replies empty. Prompts in `modules/checkin.py`: the numbers in `<<<WEEK_PROGRESS>>>`, then `_build_pipeline_context()` with `_PIPELINE_DATA_RULE` (the chat's untrusted-data handling); under 180 words, ends with 1-3 next steps linking `[title](job:ID)`. `checkin.clean_reply` keeps only links to known job ids and runs the rest through `safe_model_markdown`. Nothing is stored.
- Weekly goals are browser-only (`frontend/src/goals.js`, pure + tested; `useWeeklyGoals.js` is called once in `App.jsx` and feeds the Sidebar tile, the Dashboard's "This week" card in `components/goals/` and Chat). localStorage `spotlight.goals.v1` `{version, targets: {applications, followUps: 'due'|n, practice}, collapsed, followUps: {week, seen, done}, metWeeks}` (0 = off; `normalizeGoalState` migrates a bare targets object, strings, 'all') and `spotlight.milestones.v1` (once-only notes; the first run records what is already reached as seen). Weeks run Monday to Sunday in local time. Applications = `applied_date` in the week; practice = interview conversations with an answer whose `updatedAt` (local day) is in the week; follow-ups: the server keeps no history of `follow_up_date`, so the client notes each follow-up that falls due this week when it first sees it and counts it done once the date is cleared or moved past Sunday (`trackFollowUps`). The stores are `useSyncExternalStore` stores (`createLocalStore`); effects only write to them. ChatView fires `spotlight-chats-saved` after each save so practice counts update.
- Work arrangement colours: `frontend/src/policyHues.js` maps remote/hybrid/onsite/unknown to `series-1`/`-2`/`-3`/`series-other`, the same tokens as the Analytics "Remote policy" split (`analyticsData.splitCategories` reads them). Show a job's policy with `components/WorkArrangement.jsx` (hue on the pin only; `variant="tag"` adds an 8% tint; label in text colour).
- Light theme (`index.css`): canvas `#e9edf2`, surfaces `#f7f8fa` / `#eff2f6` / `#e4e9f0`. Text tokens keep 4.5:1 on every surface, the row wash and the 12% tints over surface and canvas; marks (focus, status dots, nav icons, series, meter good/strong) 3:1. Re-check numerically when changing a light token; dark mode is separate.


## ATS Résumé Builder

- `vendor/resume-skills/` is a pinned, unmodified copy of github.com/Paramchoudhary/ResumeSkills (MIT; licence file kept alongside; the files stay MIT). Do not edit it; update with `python scripts/update_resume_skills.py` and review the diff, because the text goes into system prompts.
- `modules/resume_skills.py`: `load_skill(name)` (name must match the directory listing), `list_skills()`, `skill_guidance(*names, max_chars=)` returns a delimited reference block for a SYSTEM prompt; app rules go after it. Agent-only sections, number-estimation advice and unsourced statistics are stripped. Never show such statistics in the UI.
- `modules/ats.py`: `ats_report(resume, job)` is deterministic (no AI). Score = 0.60 keywords + 0.25 format + 0.15 sections (0.60 format + 0.40 sections without job keywords). It also renders the résumé with `generate_resume_docx` and inspects that file.
- `modules/tailor.py`: auto-tailoring rewrites the summary and REORDERS bullets and skills only; `_validate_tailored` enforces it (also filters `priority_keywords`, validates `skills_order`, and reverts a summary that adds a number or job skill the master résumé lacks). `generate_resume_docx` must keep passing `ats.inspect_docx` (no tables, headers/footers, images, text boxes; standard fonts).
- `modules/resume_suggestions.py`: suggestions are never applied automatically. The prompt prefers impact wording without a number and allows a `[placeholder]` only when the number is the point of the bullet. `validate_suggestion` drops anything with more than one placeholder (`MAX_PLACEHOLDERS`), a number not in the original bullet (outside a `[placeholder]`), a new capitalised/tech-shaped term, or a job skill the résumé lacks.
- Accepted rewrites are per job: table `resume_overrides` (functions at the end of `db.py`), applied by `tailor.apply_overrides`; never write them to `master_resume.json`. `PUT /resume-overrides` refuses text with `[` or `]` (422), so accepted wording never holds a placeholder; an older stored row that does still blocks .docx export (`PlaceholderError` / HTTP 409). The UI (`SuggestionCard`) renders each token as an inline input whose value replaces the whole token; "Use without a number" is `atsHelpers.dropPlaceholders` (removes the token and a dangling article/preposition, `ok: false` when the result would not read cleanly).
- Endpoints live in `api_resume.py` (an `APIRouter` included by `api.py`): `/api/jobs/{id}/ats`, `/resume-suggestions`, `/resume-overrides`, `/ats-resume.docx`, `/api/resume/ats`, `/api/resume-skills`.
- UI: `frontend/src/components/resume/` (`AtsPanel`, `ResumeAtsCard`, pure helpers in `atsHelpers.js`).
