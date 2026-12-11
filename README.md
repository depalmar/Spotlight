<h1>
  <img src="docs/logo.svg" alt="" width="40" height="40" align="absmiddle">
  Spotlight
</h1>

AI-powered job search intelligence platform. Ingests job listings, scores them against your profile, and generates tailored resumes and cover letters.

## Features

- **React Frontend** -- Dashboard with dark (default), light and system themes, real-time filtering, multi-select company filter, bulk delete, and salary columns
- **AI-Powered Extraction** -- Paste a job URL or raw HTML and get structured job data automatically
- **Weighted Scoring** -- Jobs scored 0-100 based on remote policy, role fit, company health, and compensation
- **Your Own Ranking** -- Named presets (three built in, plus your own) that decide what Overall is made of: switch factors on or off, weight them, and add up to five custom factors the AI scores from the posting ("Visa sponsorship", "Small team"). Switching presets re-ranks from stored scores, with no AI calls
- **AI Exposure Estimate** -- On demand, an AI estimate of how exposed a role is to automation: a level, a likelihood and the reasons from the posting. An estimate, not a measurement; not part of Overall unless you switch it on
- **Company Intelligence** -- Automatic enrichment via web search (Brave / Tavily / Serper) with AI analysis (Glassdoor, headcount, funding, risk flags)
- **Resume Tailoring** -- AI generates tailored summaries, priority skills, talking points, and application strategy per job
- **Cover Letter Generation** -- AI-written cover letters personalized to each role and company
- **Interview Prep** -- AI-generated behavioral, technical, and company-fit questions based on the JD and your resume; copy them as Markdown or download them as `.md` or `.docx` (`GET /api/jobs/{id}/interview-prep.docx`, no AI)
- **Interview Practice** -- A mock interview for a chosen job, in the chat: the AI plays the interviewer, asks six questions one at a time, gives short feedback after each answer, then a summary with three things to practice
- **Interview Lessons Learned** -- After a real interview, note on the job's Interview prep tab what you were asked and how it went; on request the AI says what a strong answer to each question covers, comments on the answers you noted and gives 2-3 lessons. Chat's **Lessons learned** tab groups every lesson by theme, tracks which ones you have practiced, and **Practice this** starts a mock interview focused on them
- **Pipeline Chat** -- AI career strategist that answers questions about your pipeline, skill gaps, and next actions, with a library of saved prompts and a history of past conversations (kept in your browser, up to 50)
- **Weekly Goals and Check-in** -- Small weekly targets (applications, follow-ups, practice interviews) kept in your browser, with progress counted from your own pipeline, one honest encouragement line on the Dashboard and a weekly check-in chat with a supportive coach that ends in one to three next steps
- **Automated Polling** -- Scheduled job discovery via pluggable web search (Brave / Tavily / Serper) and direct ATS feeds (Greenhouse, Lever, Ashby, Workday)
- **AI-Powered Settings** -- Suggest target companies and search queries based on your profile
- **Chrome Extension** -- One-click job capture from any job posting page
- **Analytics** -- What to do next, an interactive pay vs. match score chart (filter, then click a dot to see its jobs), how much of each score is real data, skills and gaps across all jobs, pipeline with time in stage, search coverage
- **Multiple AI Providers** -- Anthropic Claude, Google Gemini, OpenAI GPT, Ollama (local)
- **Setup Wizard** -- Five guided steps (profile, résumé, AI connection, where to look, first search); Settings in tabs afterwards
- **ATS Check** -- Keyword coverage and format checks per job with no AI, plus suggested bullet rewrites you accept one at a time (guidance from the MIT-licensed ResumeSkills pack)
- **Board View and Saved Views** -- Move jobs between stages, track follow-ups, jump to top matches or jobs that need data
- **Files** -- Every document Spotlight generated (tailored résumés, cover letters, tailoring notes) in one list with its job, type, dates and size; filter, search, download, or delete with Undo

## See it in action

Recorded on the built-in demo data (`python seed_demo.py`). Click a title for the full-resolution video.

**[One-minute walkthrough](docs/videos/walkthrough.mp4)** (1920x1080): setup, scoring, the job page and ATS check, the board, interview lessons, analytics, career path, files and chat.

![Spotlight walkthrough](docs/videos/walkthrough.webp)

Feature clips (1920x1200):

**[Dashboard and board](docs/videos/dashboard.mp4)**: saved views, sort by role fit, move a job to Applied and set a follow-up.

![Dashboard and board](docs/videos/dashboard.webp)

**[Analytics](docs/videos/analytics.mp4)**: what to do next, pay against role fit with a click through to the jobs, how much of each score is real, skills and gaps, pipeline, search coverage.

![Analytics](docs/videos/analytics.webp)

**[Job page and ATS check](docs/videos/job.mp4)**: score breakdown, keyword coverage, format checks, suggested bullet rewrites you accept one at a time.

![Job page and ATS check](docs/videos/job.webp)

More: [setup wizard](docs/videos/setup.mp4) ([preview](docs/videos/setup.webp)), [interview lessons](docs/videos/interview.mp4) ([preview](docs/videos/interview.webp)), [career path](docs/videos/career.mp4) ([preview](docs/videos/career.webp)), [files](docs/videos/files.mp4) ([preview](docs/videos/files.webp)) and [pipeline chat](docs/videos/chat.mp4) ([preview](docs/videos/chat.webp)).

To re-record after UI changes, stop the app and run `python scripts/record_demo.py --session` (needs `ffmpeg`). It moves your own database, files, résumé and profile aside, records on fresh demo data, then puts yours back and checks them. `--no-ai` skips the two steps that call the AI, and `--restore` recovers an interrupted run. Then `python scripts/brand_video.py` builds the walkthrough from the clips; if a clip's timing changed, adjust the stretches in its `CHAPTERS` list.

## Architecture

```
URL/HTML -> Extractor (AI) -> Scorer -> SQLite DB -> React Frontend (port 5173)
   |                                        |                |
   |                             Tailoring / Cover Letter     |
   |                             Interview Prep / Chat        |
   |                                                          |
Chrome Extension -> FastAPI (port 8001) <-------- API --------+
                         |
                    Web Search -> Poller -> New Jobs
```

| Component | Technology |
|-----------|------------|
| Frontend | React 19 + Vite + Tailwind CSS |
| Legacy Dashboard | Streamlit |
| API Server | FastAPI + Uvicorn |
| Database | SQLite |
| AI | Anthropic Claude, Google Gemini, OpenAI GPT, Ollama |
| Search | Pluggable: Brave / Tavily / Serper |
| Browser Ext | Chrome Extension |

## Quick Start

Full walkthrough: **[docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md)**. The repo contains **no personal data**; your jobs, resume and API keys stay on your machine (all gitignored).

### Prerequisites

- Python 3.10+ and Node 22 (Node is only needed for the React UI)
- One AI provider key: Anthropic, Google Gemini, or OpenAI (or a local Ollama)
- Optional: a Brave / Tavily / Serper key for web-search job discovery and company enrichment
- Optional: a [Firecrawl](https://www.firecrawl.dev/app/api-keys) key for reading job pages that need JavaScript or block simple requests

### 1. Install

```bash
git clone https://github.com/depalmar/Spotlight.git
cd Spotlight
python -m venv .venv
source .venv/bin/activate              # PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt        # or: uv pip install -r requirements.txt
playwright install chromium            # browser engine for JavaScript-heavy job pages
cd frontend && npm ci && cd ..         # React UI
```

`playwright install chromium` is a one-time download; without it, extracting jobs from pages that render with JavaScript fails (plain-HTML pages still work). If you set `FIRECRAWL_API_KEY`, Firecrawl handles those pages and the Playwright/Chromium install becomes optional (it is still used as a last-resort fallback when present).

### 2. Run

```bash
bash scripts/start.sh                                        # Linux / macOS / WSL
powershell -ExecutionPolicy Bypass -File scripts\start.ps1   # Windows
```

Both scripts start the FastAPI backend on `http://localhost:8001` and the React dashboard on **`http://localhost:5173`** (open this). If `frontend/node_modules` is missing they fall back to the legacy Streamlit dashboard on `:8501`.

### 3. Set up in the app

Open `http://localhost:5173`. The setup wizard walks you through the rest, so you don't need to edit any files. You can change everything later under **Settings**.

- **AI & keys:** paste one AI key (Anthropic, Google Gemini or OpenAI), or use [Claude Console sign-in](#anthropic-without-an-api-key) or a local Ollama. **Test** checks a key before you save it. The cost guide shows roughly what each model costs per action. Spotlight writes your choices to `.env` for you.
- **Résumé:** upload your résumé as a Word file (one AI call turns it into `master_resume.json`), or edit it in place.
- **Profile:** core skills, target titles, preferred regions and work arrangement (remote only, remote or hybrid, or any).
- **Search (optional):** a Brave, Tavily or Serper key for finding jobs and company data, and a Firecrawl key for job pages that need JavaScript.

Run `python doctor.py` at any time to check keys, the database, ports and tooling.

#### Advanced: configure with files

For scripted installs, Docker, or if you prefer a text editor, set the same things in files instead. The app reads and writes these files, so the two ways mix freely.

```bash
cp .env.example .env
cp candidate_profile.example.json candidate_profile.json
cp master_resume.example.json master_resume.json
cp search_config.example.json search_config.json
```

On PowerShell, use `Copy-Item` instead of `cp`. Then edit `.env`: set one key (`ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` or `OPENAI_API_KEY`), or use Claude Console sign-in instead of an Anthropic key, and point `AI_PROVIDER` at it. [Configuration](#configuration) lists every file and setting.

### Try it with demo data

To learn the app, or to record a demo, load made-up sample data before configuring anything real:

```bash
python seed_demo.py           # add the demo jobs and sample documents (safe to run twice)
python seed_demo.py --clear   # remove all of it again
```

This adds about 30 fictional jobs at 16 made-up companies, with full postings, scores and role-fit notes, a pipeline with dated stage changes and follow-ups (some applied, in screening, interviewing, with an offer, rejected or withdrawn), AI exposure estimates, company intel for five companies and interview prep for the jobs at the interview stage. A few jobs further along also get sample documents in `output/` (a tailored résumé, a cover letter and tailoring notes), so the **Files** view has something to show. No AI key is needed and nothing is sent anywhere. Everything is tagged `demo_seed`; `--clear` removes those jobs, their history and the sample documents, and leaves your own jobs and files alone.

Then open `http://localhost:5173` and click **Finish later** on the setup wizard to look around. The wizard stays in the sidebar under **Setup** for when you are ready to add your own details.

The demo candidate is **Nora Halvorsen**, a fictional staff engineer in Oakland, CA, whose two-page résumé is `master_resume.example.json` (summary, four roles over ten years with quantified bullets, projects, education, certifications and grouped skills; contact details on `example.com` and a fictional 555-01xx phone number). `candidate_profile.example.json` describes the same person. Copy both (see [Advanced: configure with files](#advanced-configure-with-files)) to try tailoring, cover letters and interview practice on her material, then replace them with your own; the setup wizard keeps reminding you until you do.

The **Streamlit dashboard** (`streamlit run app.py`, or `python run.py` for Streamlit + API) is the legacy UI; new features land in the React frontend.

### Docker

Docker Compose mounts `.env` and the three JSON files from [Advanced: configure with files](#advanced-configure-with-files), so create them first and set one AI key in `.env`:

```bash
cp .env.example .env
cp candidate_profile.example.json candidate_profile.json
cp master_resume.example.json master_resume.json
cp search_config.example.json search_config.json
docker compose up --build
```

Without `.env`, Compose stops with `env file ... not found`. Without the JSON files, Docker creates empty folders with those names; delete the folders, copy the files and start again. The container reads the JSON files read-only and takes `.env` as its environment, so change settings in these files on your machine rather than in the app, and run `docker compose up -d --force-recreate` after editing `.env`.

The image runs the Streamlit dashboard at `http://localhost:8501` and the API at `http://localhost:8001` (the React UI is not in the image). To load the demo data, run `docker compose exec spotlight python seed_demo.py`. Both ports are published on `127.0.0.1` only, and the container runs as an unprivileged user (uid 1000; build with `--build-arg APP_UID=$(id -u)` if your user id differs and `./data` is not writable).

## Configuration

### Anthropic without an API key

Spotlight can use a **Claude Console** sign-in instead of a pasted key. It's the same pay-as-you-go API billing, just with no key to copy or rotate.

1. Install Anthropic's `ant` CLI: on Windows download a zip from the [releases page](https://github.com/anthropics/anthropic-cli/releases); on macOS `brew install anthropics/tap/ant`; or, with Go, `go install github.com/anthropics/anthropic-cli/v2/cmd/ant@latest`.
2. Run `ant auth login` and sign in in the browser.
3. In **Settings → AI Providers & API Keys**, choose **Claude Console sign-in**, save, and click **Test sign-in**. (Or set `ANTHROPIC_AUTH=console` in `.env`.)

The Anthropic SDK reads and refreshes the stored token itself; Spotlight only checks that the profile exists and never reads the token. If a working sign-in starts failing, run `ant auth login` again.

**Claude subscriptions:** Anthropic doesn't allow third-party apps to use claude.ai sign-in or subscription limits, so Spotlight can't run directly on a Pro or Max plan. Max, Ultra and Team plans do include monthly Claude API credits ($100 on Max, as of Dec 2026) that Spotlight can use: link a Claude Console organization under Settings > Billing on claude.ai, then use an API key or Console sign-in from that organization. See [API credits for Max, Ultra, and Team plans](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers). Pro plans aren't eligible.

### API Keys (`.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | One of these | Anthropic Claude API key |
| `ANTHROPIC_AUTH=console` | One of these | Use Anthropic without a key: sign in once with `ant auth login` ([Claude Console sign-in](#anthropic-without-an-api-key)). Optional `ANTHROPIC_CONSOLE_PROFILE` picks a profile. |
| `GOOGLE_API_KEY`  | One of these | Google Gemini API key |
| `OPENAI_API_KEY`  | One of these | OpenAI GPT API key |
| `SEARCH_PROVIDER` / `BRAVE_API_KEY` / `TAVILY_API_KEY` / `SERPER_API_KEY` | Optional | Web search backend (`brave`, `tavily`, `serper`) for job discovery and company enrichment |
| `FIRECRAWL_API_KEY` | Optional | Reads job pages that need JavaScript or block simple requests. Fetch order: plain HTTP, then Firecrawl, then local Playwright. **Privacy:** when set, job-posting URLs that plain HTTP can't read are sent to Firecrawl. Private/internal URLs are never sent. |
| `AI_PROVIDER`     | No | `anthropic`, `gemini`, `openai`, or `ollama` (default: gemini) |
| `CHAT_AI_PROVIDER` | No | Provider for pipeline chat (default: same as AI_PROVIDER) |
| `GEMINI_MODEL`    | No | Gemini model (recommended: gemini-4-hydrogen) |
| `CLAUDE_MODEL`    | No | Claude model (recommended: claude-sonnet-5-5) |
| `GPT_MODEL`       | No | OpenAI model (recommended: gpt-6-luna) |
| `AUTO_AI_EXPOSURE` | No | `true` estimates AI exposure once, in the background, for each job scored at Fit 70+ without an estimate (default: false). Settings, Scoring shows the cost per job. |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | No | Local Ollama server and model (defaults: `http://localhost:11434`, `llama3.1`). Used only when `AI_PROVIDER` (or `CHAT_AI_PROVIDER` for chat) is `ollama`, never as an automatic fallback. With `AI_PROVIDER=ollama`, nothing falls back to a cloud provider either, even with a key saved. |
| `OLLAMA_NUM_CTX` | No | Context window sent to Ollama, in tokens (default: 8192, range 2048 to 131072). Ollama's own default can be too small for the résumé-tailoring prompt. |
| `OLLAMA_TIMEOUT` | No | Seconds to wait for one Ollama reply (default: 600, range 30 to 3600). A local model on a CPU can take minutes; a timeout is not retried. |
| `POLLING_ENABLED` | No | Enable automated polling (default: false) |
| `POLLING_INTERVAL_HOURS` | No | Hours between poll cycles (default: 6) |

Model menus were last updated in Dec 2026. Leave the model lines blank to choose in **Settings → AI & keys**: a provider's model shows "Not set" until that provider has a key, then the recommended model is preselected and labeled "(recommended)". While no model is saved, AI calls use the recommended one, and a model you saved earlier is kept. The choices live in `config.py` (`MODEL_OPTIONS`; recommended ones in `MODEL_DEFAULTS`); a saved model id that is no longer listed falls back to the recommended one. Next to the models, a cost guide estimates what typical actions cost with each model (scoring a job, tailoring a résumé, a cover letter, an interview practice session, the AI pipeline analysis, re-scoring all your jobs), from the prompts Spotlight would send for your own jobs. It is an estimate; your provider's bill is the real figure.

### Candidate Profile (`candidate_profile.json`)

Defines your skills, target titles, preferred regions and work arrangement for scoring. See `candidate_profile.example.json` for the full schema. `work_arrangement` is `remote_only`, `remote_or_hybrid` (the default, also used when the field is missing) or `any`; set it under **Settings → Profile** or in the setup wizard.

### Ranking (`ranking_config.json`, optional)

Your ranking presets and custom factors. You do not need to create it: without it the "Custom" preset is `SCORING_WEIGHTS` from `.env`, as before. It is written when you save the Ranking section in **Settings → Scoring**, and it is gitignored like the other personal config. `ranking_config.example.json` shows the shape (`active_preset`, `custom`, `presets`, `custom_factors`).

### Master Resume (`master_resume.json`)

Your resume in structured JSON. Used for tailoring and cover letter generation. The AI reorders bullets to match each job but never modifies the content.

### Search Config (`search_config.json`)

Configures automated job discovery:
- `search_queries` -- web search queries for job discovery (uses `SEARCH_PROVIDER`)
- `direct_career_apis` -- Direct ATS API endpoints (Greenhouse, Lever, Ashby, Workday). URLs must be `https` on the vendor's own host (`boards-api.greenhouse.io`, `api.lever.co`, `api.ashbyhq.com`, `*.myworkdayjobs.com`); add others with `SPOTLIGHT_ATS_EXTRA_HOSTS`
- `role_keywords` / `level_keywords` -- Filters for relevant roles

## Security

Spotlight is a single-user local app with no login. The short version:

- **It listens on localhost only.** The API, the React dev server, Streamlit and the Docker port mappings all bind to `127.0.0.1`. The API and the Streamlit dashboard reject requests with an unknown `Host` header, and the API refuses cross-site browser requests (HTTP 403), so a web page you visit cannot drive it. Neither the API nor the React UI can be framed by another site.
- **Only Spotlight's own extension is trusted.** Its ID is fixed by the key in `extension/manifest.json`, and the API accepts that ID only, on `/ingest` and `/health`. Other installed extensions are refused like websites. At most 20 ingests can be queued at once.
- **Before exposing it to other machines**, set `SPOTLIGHT_API_SECRET` (required as the `X-API-Secret` header on `/api/*`) and `SPOTLIGHT_ALLOWED_HOSTS` (the name or IP used to reach it), then change the listen address. Put TLS in front. Do not expose the Streamlit port.
- **Job pages are untrusted input.** They are fetched only from public http(s) addresses, never from your own machine, your network or the app's own ports, and the connection goes to the exact address that was checked. Pages are read up to 5 MB and stored up to 50,000 characters. Their HTML is stripped to plain formatting before display, and job text and AI output are shown as text (no remote images, no hidden links) in both UIs. Treat AI summaries of a posting with the same care as the posting.

| Variable | Default | Purpose |
|----------|---------|---------|
| `SPOTLIGHT_API_SECRET` | unset | Shared secret for `/api/*` (`X-API-Secret` header). The React UI sends `VITE_API_SECRET`. |
| `SPOTLIGHT_ALLOWED_HOSTS` | unset | Extra `Host` names the API answers to, comma-separated. `localhost`, `127.0.0.1` and `[::1]` are always allowed. An extra name does not make its origin trusted for writes; add it to `SPOTLIGHT_ALLOWED_ORIGINS` or use the secret. |
| `SPOTLIGHT_ALLOWED_ORIGINS` | unset | Extra browser origins allowed to call the API, comma-separated. |
| `SPOTLIGHT_EXTENSION_IDS` | unset | Extra Chrome extension IDs allowed on `/ingest`, comma-separated (32 letters a-p). The bundled extension's ID is always allowed. |
| `SPOTLIGHT_ATS_EXTRA_HOSTS` | unset | Extra hosts for ATS feed URLs. Feeds must be `https` on the vendor's host; others are skipped with a log line. |
| `API_HOST` / `STREAMLIT_HOST` | `127.0.0.1` | Listen address for `run.py` (Streamlit also in the start scripts). The Docker image sets `0.0.0.0` inside the container. |
| `SPOTLIGHT_CHROMIUM_SANDBOX` | `1` | `0` launches the headless browser without Chromium's sandbox. |
| `SPOTLIGHT_RANKING_CONFIG` | `ranking_config.json` in the app folder | Where ranking presets and custom factors are saved. Docker Compose puts it in the data volume. |

Settings saved from the UI are checked before they are written to `.env`: the pay targets must be whole numbers, the weights four numbers from 0 to 100, polling `true`/`false` and an interval of 1 to 168 hours, and no value may contain `$`, `{` or `}`. `.env` is read without `${VAR}` expansion. Ranking presets and custom factors get the same treatment before they are written to `ranking_config.json`: at most 5 custom factors, a name of up to 40 characters and a one-sentence description of up to 200, plain single-line text only.

Details, the threat model and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## Chrome extension (optional)

Spotlight works fully without the extension. It adds a one-click **Save Job to Spotlight** button for the job posting you have open, so you don't have to copy the URL into **Add job**.

**What it does:** when you click its button, it reads the open tab's address, title and visible text, and sends them to your own Spotlight API (`http://localhost:8001/ingest` by default; you can change the address in the extension's options). That is all it does.

**What it can't do:**
- It does nothing until you click it. It has no background script and no script that runs on the pages you visit.
- It can't see your other tabs, your browsing history or your cookies. The `activeTab` permission gives it the open tab only, and only at the moment you click; on that tab it reads the visible text, not form fields.
- Its only host permissions are `localhost` and `127.0.0.1`, and it sends nothing anywhere except the address above. Nothing goes to Spotlight's authors.
- The API accepts it on `/ingest` (and `/health`) only, and refuses it on every other endpoint.
- It doesn't send `SPOTLIGHT_API_SECRET`. If you set a secret, the extension stops working; use **Add job** instead.

To install it:

1. Open `chrome://extensions/`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Open a job posting and click the Spotlight icon.

The whole extension is a few short files in `extension/` (`manifest.json`, `popup.js`, `options.js`, their two HTML pages and the icons), so you can read it before you load it.

The extension's ID is always `pkikdlcabkanbbnobifogdhongbkmggg`. Chrome derives an extension's ID from the public `key` in its `manifest.json`, so every unpacked copy of this folder gets the same ID, and the API accepts requests from that ID only. You can check it on `chrome://extensions/` (the ID shows under the extension's name).

If you change or remove the `key` (for example to publish your own build, or because a fork uses its own key), the ID changes and the API refuses the extension with HTTP 403. Add the new ID to `SPOTLIGHT_EXTENSION_IDS` in `.env` and restart the API. The extension only calls `/ingest`; the API refuses every other extension and every other endpoint for extension origins.

## Scoring Model

Every job gets two numbers. **Fit** is the AI's judgment of how well the role matches your profile; it is the match meter and the default sort. **Overall** is a weighted blend of factors that you choose. Out of the box:

| Factor | Default Weight | Description |
|-------|----------------|-------------|
| Remote Policy | 40% | Remote > hybrid > onsite, set by your work arrangement (table below) |
| Role Fit | 30% | AI-analyzed skill match against your profile |
| Company Health | 20% | Glassdoor rating, headcount trend, funding |
| Compensation | 10% | Salary relative to your target range |

The remote score depends on the **work arrangement** in your profile (**Settings → Profile**):

| Job is | Remote or hybrid (default) | Remote only | Any |
|--------|----------------------------|-------------|-----|
| Remote | 100 | 100 | 100 |
| Hybrid in a preferred region | 60 | 15 | 85 |
| Hybrid elsewhere | 60 | 15 | 60 |
| Onsite in a preferred region | 40 | 0 | 80 |
| Onsite elsewhere | 10 | 0 | 10 |
| Onsite, location unknown | 25 | 0 | 25 |
| Remote policy unknown | 50 | 50 | 50 |

Preferred regions are matched case-insensitively against the job's location and are not used with Remote only. Remote only also turns the dashboard's "Remote only" filter on by default (you can still turn it off), and polling skips new results that are clearly onsite, so no AI is spent on them. Changing the arrangement or your regions re-scores every job without AI.

Role fit is an AI score weighed by the `role_fit_criteria` list in `candidate_profile.json` (editable under **Settings → Profile & Role Preferences → Role Fit Criteria**): each entry is a criterion plus a weight, and weights are scaled to sum to 100. Without that field the generic default is core skills 50%, title/seniority 25%, leadership/scope 25%. Any factor without data scores a neutral 50; if the AI call fails, `score_breakdown.role_fit.ai_scored` is `false` and the job is effectively unscored.

Each job returned by the API also carries `score_confidence` (`remote`, `role_fit`, `company`, `comp`): `true` when that factor was computed from real data, `false` when it is the neutral fallback. To fill gaps without spending AI tokens, `POST /api/jobs/detect-remote` classifies unknown remote policies from the location and description text with conservative rules. `POST /api/jobs/{id}/rescore` re-scores one job, `POST /api/rescore-all` accepts `{"only_unscored": true}`, and `GET /api/rescore-all/estimate` gives a rough token and cost estimate first (cost for Anthropic models only; it is an estimate, not a quote).

### Ranking presets and custom factors

**Settings → Scoring → Ranking** decides what Overall is made of. A preset is a set of factors plus weights:

- **Presets.** Three are built in and read-only (Balanced, Pay first, Remote first). "Custom" starts as your `SCORING_WEIGHTS`, and you can save up to 12 more, rename them and delete them.
- **Factors.** Remote, Fit, Company, Pay and AI exposure can each be switched on or off and weighted. At least one stays on. Weights are relative: they are scaled to whole percentages that sum to 100.
- **Custom factors.** Up to five, each a name (40 characters) and one sentence saying what scores high (200 characters), for example "Visa sponsorship: the posting says they sponsor visas". The AI scores each one 0-100 per job with a one-line reason.
- **Preview.** Before you save, the section shows how your top five jobs would reorder. It is computed in the browser from the factor scores each job already has.

What a change costs:

| Action | AI calls |
|--------|----------|
| Switch preset, change weights, switch a factor on or off | None. Saving recomputes every job's Overall from its stored factor scores (`PUT /api/ranking`). |
| Add or reword a custom factor | None until you ask. The factor counts as a neutral 50 (flagged as a placeholder) until it is scored. "Score this factor for all jobs" shows a cost estimate, then makes one short call per job that covers all of that job's unscored custom factors (`POST /api/ranking/score-factors`). |
| Score or re-score a job | One call, as before: custom factors are scored inside the role-fit call. |

Per-job factor scores live in `score_breakdown`: the four original keys are unchanged, and `ai_risk`, `custom` (by factor id, with `score`, `reason`, `scored`) and `preset` are added. `score_confidence` gains a key for AI exposure and for each custom factor while it is part of the active preset.

`SCORING_WEIGHTS` keeps working. With no `ranking_config.json`, or before you save the Custom preset in Settings, Custom is exactly those four weights (a `0` switches that factor off). After you save Custom in Settings the saved version is used; if you later edit `SCORING_WEIGHTS` by hand, the `.env` value takes over again.

### AI exposure

The job page has an **AI exposure** block: an AI estimate of how exposed the role is to automation, with a level (low, medium, high), a 0-100 likelihood, two or three reasons taken from the posting (which tasks are routine or automatable, which need judgment, people or physical presence) and, when the model offers one, a line on what would lower the risk. It is an estimate, not a measurement, and the UI says so wherever it appears.

- It runs only when you ask: **Estimate AI exposure** on a job (`POST /api/jobs/{id}/ai-risk`), or **Estimate for top matches** in Analytics for jobs with a Fit of 70 or more (`GET /api/jobs/ai-risk-top/estimate` for the cost first, then `POST /api/jobs/ai-risk-top`; at most 100 jobs per run, one run at a time). It never runs when a job is added.
- The reply is checked before it is stored: level, a numeric likelihood from 0 to 100, at least two reasons, each one plain line of at most 200 characters with no links or Markdown. A reply that fails is not stored.
- It is not part of Overall by default. Switch on the **AI exposure** factor in a ranking preset to count it; the factor scores `100 - likelihood`, so a lower risk ranks higher.
- The Dashboard shows it as small text under the job title, and Analytics shows the spread once five jobs have an estimate.

### Pipeline insights

`GET /api/analytics` reports next actions, score confidence, role-fit distribution, top matched skills and skill gaps (similar phrasings are grouped), coverage by company, source and remote policy, a status funnel built from recorded status changes, and top matches. `GET /api/jobs/duplicates` lists jobs sharing a company and title, and `POST /api/jobs/dedupe` archives the ones you pick. `GET /api/onboarding/status` drives the first-run checklist.

## Project Structure

```
Spotlight/
|-- api.py                 # FastAPI server (all endpoints)
|-- app.py                 # Streamlit dashboard (legacy)
|-- run.py                 # Launcher for both servers
|-- config.py              # Configuration management
|-- db.py                  # SQLite database layer
|-- modules/
|   |-- ai_client.py       # Multi-provider AI interface
|   |-- extractor.py       # Job description extraction
|   |-- scorer.py          # Weighted job scoring
|   |-- ranking.py         # Ranking presets, custom factors, weights
|   |-- factor_scoring.py  # AI scoring of custom ranking factors
|   |-- ai_risk.py         # On-demand AI-exposure estimate
|   |-- enrichment.py      # Company intelligence via web search
|   |-- interview_prep.py  # AI interview question generator
|   |-- poller.py          # Automated job discovery
|   |-- search.py          # Pluggable search backend
|   |-- ats_adapters.py    # ATS platform adapters (Greenhouse, Lever, Ashby, Workday)
|   |-- ats.py             # ATS keyword and format checks (no AI)
|   |-- insights.py        # Analytics: next actions, funnel, coverage
|   |-- salary.py          # Posted salary ranges from description text
|   |-- request_guard.py   # Host and Origin checks for the local API
|   |-- net_guard.py       # Outbound fetch rules (public addresses only)
|-- frontend/              # React + Vite + Tailwind frontend
|   |-- src/App.jsx        # Main application component
|   |-- package.json       # Node dependencies
|   |-- vite.config.js     # Vite configuration
|-- extension/             # Chrome extension
|-- scripts/               # Utility scripts
|-- data/                  # SQLite DB (gitignored)
|-- output/                # Generated documents (listed in the Files view)
```

## Extending

### Adding an AI Provider

Implement the `AIProvider` interface in `modules/ai_client.py` and register it:

```python
from modules.ai_client import AIProvider, register_provider

class MyProvider(AIProvider):
    name = "my_provider"

    def is_available(self) -> bool:
        return bool(os.getenv("MY_PROVIDER_KEY"))

    def call(self, prompt, system, max_tokens) -> str:
        # Your API call here
        ...

register_provider(MyProvider())
```

### Adding an ATS Adapter

Implement the `ATSAdapter` interface in `modules/ats_adapters.py`:

```python
from modules.ats_adapters import ATSAdapter, register_adapter

class LeverAdapter(ATSAdapter):
    name = "lever"

    def fetch_jobs(self, api_url, company) -> list[dict]:
        # Fetch and normalize jobs from Lever API
        ...

register_adapter(LeverAdapter())
```

Then add entries to `search_config.json`:

```json
{ "company": "Acme", "url": "https://api.lever.co/v0/postings/acme", "type": "lever" }
```

## ATS résumé builder

Each job has an ATS check and an optional "stronger bullets" pass.

- **ATS check (no AI).** `GET /api/jobs/{id}/ats` compares the résumé for that job with the posting and returns a 0-100 score, the posting keywords found and not found in the résumé, and pass/fail format and section checks. `GET /api/resume/ats` runs the format and section checks on the master résumé alone.
- **Score.** `round(0.60 x keyword match + 0.25 x format checks passed + 0.15 x section checks passed)`. With no job description the keyword part is dropped: `round(0.60 x format + 0.40 x sections)`. Keywords come from the job's `tech_stack` and short `requirements` entries plus skill-like and repeated terms in the description; a keyword counts when it (or a known alias such as `k8s` for `Kubernetes`) appears as whole words in the résumé. The score is Spotlight's own checklist, not a prediction of any employer's system. Details: `modules/ats.py`.
- **.docx output.** The generated résumé is a single column of plain paragraphs: no tables, text boxes, images, page header or footer; contact details in the body; Calibri 10 pt (headings 12 pt, name 16 pt); standard section headings; dates written as `MM/YYYY`. `GET /api/jobs/{id}/ats-resume.docx` downloads it as `First_Last_Resume.docx`.
- **Stronger bullets (AI, opt-in).** `POST /api/jobs/{id}/resume-suggestions` proposes rewordings of existing bullets. The model may not add facts; a validator drops any suggestion that introduces a number, tool or name that is not already in your résumé. The model prefers wording that conveys impact without a number ("cut triage time noticeably"); only when a number is the point of the bullet does it leave one placeholder such as `[X%]` (a suggestion with two or more is dropped). On the job page each placeholder is a small input inside the bullet: what you type replaces the whole token, brackets included, or "Use without a number" removes it with the article or preposition in front of it. Nothing is applied until you accept it; accepted wording is stored per job (`resume_overrides` table, `GET`/`PUT /api/jobs/{id}/resume-overrides`), never contains square brackets (the `PUT` refuses them) and is never written to `master_resume.json`. Export is blocked while an older accepted rewrite still holds a placeholder.
- **Tailoring** still only rewrites the summary and reorders existing bullets and skills.

ATS guidance adapted from [ResumeSkills](https://github.com/Paramchoudhary/ResumeSkills) (MIT). The skill files are vendored unmodified in `vendor/resume-skills/` at a pinned commit together with their MIT licence, and stay MIT; update them with `python scripts/update_resume_skills.py`. They are used as reference text inside AI system prompts, below which Spotlight's own rules take precedence.

## Contributing

Bug reports and feature suggestions are welcome as issues. Code contributions (pull requests) are not accepted at the moment; see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately: see [SECURITY.md](SECURITY.md).

## License

[PolyForm Strict 1.0.0](LICENSE). This is source-available software, not open source: the code is public so you can read it, run it and check what it does with your data, but the licence is restrictive.

- **You may** download and use Spotlight for personal, educational and other noncommercial purposes (charities, schools and public bodies included).
- **You may not** use it commercially, redistribute it (including modified or repackaged copies), or make changes or new works based on it.

For commercial use or any other permission, contact the author through GitHub ([@depalmar](https://github.com/depalmar)). The vendored files in `vendor/resume-skills/` keep their own MIT licence.
