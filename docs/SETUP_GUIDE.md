# Spotlight — Setup & Tester Guide

A friendly, end-to-end walkthrough to **install, configure, run, monitor, tune, and adopt** Spotlight on your own machine. Everything runs **locally on `localhost`** — your jobs, resume, API keys, and database never leave your computer and are never committed to git.

You only do **Install** and **Configure** once. After that it's just **Run** and use.

---

## What you'll need

| Need | Why | Required? |
|------|-----|-----------|
| **Python 3.10+** | Runs the backend (API, scoring, tailoring) | ✅ Required |
| **One AI API key** — Anthropic, Google Gemini, **or** OpenAI | Scores jobs and writes tailored resumes/cover letters | ✅ Required (any one) |
| **Node.js 20.19+ or 22+** | Runs the polished React dashboard | Optional (a no-Node Streamlit UI is included) |
| **Google Chrome** | One-click "save this job" extension | Optional |
| **A web-search key** (Brave / Tavily / Serper) | Broader job discovery + company enrichment | Optional — free ATS feeds work with no key |
| **A Firecrawl key** | Reads job pages that need JavaScript or block simple requests | Optional — without it, a local headless browser (Playwright) is used |

Get an AI key from: [Anthropic](https://console.anthropic.com/) · [Google AI Studio](https://aistudio.google.com/) · [OpenAI](https://platform.openai.com/).

### Platform setup (macOS / Windows)

**macOS** — install prerequisites with [Homebrew](https://brew.sh): `brew install python node`.

**Windows — WSL (recommended)** — a clean Linux environment that matches what the app is tested on:
1. PowerShell (admin): `wsl --install` → reboot → open **Ubuntu**.
2. In WSL: `sudo apt update && sudo apt install -y python3 python3-pip python3-venv`, and install Node via [nvm](https://github.com/nvm-sh/nvm) → `nvm install 22`. Ubuntu ships `python3` (not `python`) — either work inside a venv (recommended; it gives you a `python`) or run `sudo apt install -y python-is-python3` so the docs' `python …` commands resolve. (`scripts/start.sh` auto-detects `python3`.)
3. **Clone inside the WSL home dir** (`~/Spotlight`), **not** under `/mnt/c/...`. Running Node from `/mnt/c` is slow and mixes Windows/Linux native binaries — the cause of the `@rolldown/binding-*` crash. Already cloned under `/mnt/c`? Just reinstall in WSL: `rm -rf frontend/node_modules && (cd frontend && npm install)`.

**Windows — native (PowerShell)** — install [Python](https://www.python.org/downloads/) (tick *Add to PATH*) and [Node 22](https://nodejs.org/). It works, but always install Node deps in the **same** shell you run from. A launcher is provided: `scripts\start.ps1`.

---

## 1. Install

```bash
git clone <repo-url> Spotlight
cd Spotlight

# Backend (Python) — a virtualenv keeps deps isolated (recommended)
python -m venv .venv
source .venv/bin/activate          # Windows PowerShell:  .venv\Scripts\Activate.ps1
pip install -r requirements.txt     # or: uv pip install -r requirements.txt

# (Optional) browser engine for scraping JavaScript-heavy job pages
# (can be skipped if you set FIRECRAWL_API_KEY, see 2f)
playwright install chromium

# (Optional) React dashboard
cd frontend && npm ci && cd ..
```

> No Node? Skip the `frontend` step and use the built-in **Streamlit** dashboard (covered in **Run**).

---

## 2. Configure

**Most people can skip this section.** Start the app (section 3) and open `http://localhost:5173`: the setup wizard asks for everything below and saves it for you. You can change it all later under **Settings**:

- **AI & keys:** paste one AI key, or choose Claude Console sign-in or a local Ollama. **Test** checks a key before you save it, and the cost guide shows roughly what each model costs per action.
- **Résumé:** upload a Word file, or fill in the form.
- **Profile:** core skills, target titles, preferred regions, work arrangement and role-fit criteria.
- **Scoring:** comp targets (the pay card can suggest them from your pipeline) and ranking.
- **Search:** an optional search key and Firecrawl key.

The rest of this section is the **advanced** way: setting the same things in files, for scripted installs, Docker, or if you prefer a text editor. The app reads and writes the same files, so the two ways mix freely.

### 2a. Copy the example files (one-time)

**Linux / macOS:**
```bash
cp .env.example .env
cp candidate_profile.example.json candidate_profile.json
cp master_resume.example.json master_resume.json
cp search_config.example.json search_config.json
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
Copy-Item candidate_profile.example.json candidate_profile.json
Copy-Item master_resume.example.json master_resume.json
Copy-Item search_config.example.json search_config.json
```

You can run the app immediately with the example data to explore the UI, then replace it with your own.

There is a fifth, optional file: `ranking_config.json` (your ranking presets and custom factors). Do not copy it; Spotlight writes it when you save the Ranking section in Settings, and without it your `SCORING_WEIGHTS` apply. `ranking_config.example.json` is there only to show the format.

### 2b. Add your AI key (`.env`)

Open **`.env`** and set **one** key, and point **`AI_PROVIDER`** at the matching provider:

```ini
AI_PROVIDER=anthropic            # anthropic | gemini | openai | ollama
ANTHROPIC_API_KEY=               # paste the key for the provider you chose
```

- Model defaults (`claude-sonnet-5-5`, `gemini-4-hydrogen`, `gpt-6-luna`) were last updated in Dec 2026. They're configurable in `.env` or **Settings**; the menu lives in `config.py` (`MODEL_OPTIONS`), and a saved model that's no longer listed falls back to the default.
- **No Anthropic key?** Sign in once with `ant auth login` (Claude Console account) and set `ANTHROPIC_AUTH=console`, or choose **Claude Console sign-in** in Settings. See the README section "Anthropic without an API key". A Claude Pro/Max subscription can't be used.
- If `AI_PROVIDER` and your key don't match, Spotlight falls back to whichever cloud provider **is** configured, so it still works. Ollama is the exception both ways: it is never a fallback, and when you choose it (`AI_PROVIDER=ollama`) nothing falls back to a cloud provider. With **no** key set it won't crash — it shows a clear "add an API key" message.

### 2c. Localhost note (you're already set)

By default the API binds to **`127.0.0.1`** (your machine only) and needs **no secret**. You can ignore `SPOTLIGHT_API_SECRET` entirely unless you later expose the API to other machines.

### 2d. Add your resume (`master_resume.json`)

This file is the **source of truth** for tailored resumes and cover letters. Three ways to build it:

- **Edit the file** — open `master_resume.json` and replace the placeholders, keeping the structure: `contact`, `summary`, `experience` (array of `{title, company, dates, bullets[]}`), `education` (array of `{degree, school, year}`), `certifications` (array), `skills` (`languages`/`frameworks`/`infrastructure`/`tools`).
- **Let an AI convert it** — paste your resume into Claude/ChatGPT with: *"Convert this resume into a JSON object with keys contact, summary, experience, education, certifications, skills (valid JSON only, no markdown)."* Save the result as `master_resume.json` (strip any ```` ```json ```` fences).
- **Use the Settings UI** — in the app, **Settings → Résumé**: upload a Word file (one AI call converts it), or fill in the form.

> Spotlight **reorders and selects** your bullets per job — it **never rewrites your wording**.

### 2e. Set your preferences (`candidate_profile.json`)

This drives **scoring** and the **Pipeline Chat**:

| Field | What to put |
|-------|-------------|
| `core_skills` | Your main technologies (e.g. Python, React, AWS) |
| `target_titles` | Titles you're aiming for (Senior/Staff/Principal Engineer…) |
| `preferred_regions` | Locations that count as a good fit — include `"remote"` and any cities/states (e.g. `"sf"`, `"ny"`, `"seattle"`) |
| `ai_ml_skills`, `platforms`, `languages_and_tools`, `leadership`, `certifications` | Sharpen role-fit and cover-letter differentiators |
| `role_fit_criteria` (optional) | What the AI weighs for role fit: a list of `{"criterion": "...", "weight": N}`. The example describes the demo candidate; write your own criteria (an entry that still contains `<placeholder>` text is ignored). Weights are scaled to 100. Omit it to use the default: core skills 50, title/seniority 25, leadership/scope 25. Also editable in **Settings**. |

### 2f. (Optional) Search & compensation

- **Compensation** (`.env`): set `TARGET_COMP_FLOOR` / `TARGET_COMP_CEILING` (annual USD) to your real targets.
- **Search** (`.env`): leave it off and Spotlight still pulls jobs from **free ATS feeds**. To broaden discovery, set `SEARCH_PROVIDER` (`brave` | `tavily` | `serper`) and the matching key.
- **Page fetching** (`.env` or Settings): set `FIRECRAWL_API_KEY` ([get a key](https://www.firecrawl.dev/app/api-keys)) to read job pages that need JavaScript or block simple requests. Spotlight tries a plain HTTP fetch first, then Firecrawl, then the local Playwright browser, so with a Firecrawl key `playwright install chromium` becomes optional. **Privacy:** with the key set, job URLs that the plain fetch can't read are sent to Firecrawl's servers; private/internal addresses are never sent. Leave it unset to keep all fetching local.

### 2g. Verify your setup (recommended)

Run the one-shot preflight check — it confirms your AI key, database, ports, and tooling and tells you exactly what to fix:

```bash
python doctor.py
```

Fix anything marked **FAIL**, then you're ready to run. (Warnings are fine — they just flag optional pieces like Node or a search key.)

---

## 3. Run (localhost)

Spotlight has two interchangeable dashboards over the same local database — pick one.

### One command (recommended) — starts everything

```bash
bash scripts/start.sh                                        # macOS / Linux / WSL
```
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start.ps1   # Windows (native)
```
Launches the **API** (`:8001`) and the **React dashboard** (`:5173`) together (falls back to Streamlit on `:8501` if Node isn't installed). Then open **http://localhost:5173**. `Ctrl+C` (or Enter, on Windows) stops both.

Prefer to run them yourself? Use the two-terminal setup below.

### Option A — React dashboard (recommended)

```bash
# Terminal 1: backend (API on :8001, also starts the Streamlit UI on :8501)
python run.py

# Terminal 2: React dashboard
cd frontend && npm run dev
```

Open **http://localhost:5173**. It talks to the API at `127.0.0.1:8001` out of the box.

### Option B — Streamlit only (no Node)

```bash
python run.py
```

Open **http://localhost:8501**.

> Keep the backend terminal running while you use Spotlight. Press **Ctrl+C** to stop.

### (Optional) Chrome extension — one-click "save job"

You don't need it: **Add job** in the dashboard takes a URL or pasted text. The extension only saves you the copy and paste. When you click its button, it sends the open tab's address, title and visible text to your local API. It does nothing until you click it, it can't see other tabs, your history or your cookies, and its only host permissions are `localhost` and `127.0.0.1`. The README's "Chrome extension (optional)" section has the full list of what it can and can't do.

1. Chrome → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the **`extension/`** folder.
2. It posts to `http://localhost:8001/ingest` by default. To change it, open the extension's **Options** and set the ingest URL.
3. On any job posting, click the Spotlight icon → **Save Job to Spotlight** → it appears in your dashboard, scored.

The extension's ID is always `pkikdlcabkanbbnobifogdhongbkmggg` (fixed by the `key` in `extension/manifest.json`), and the API only accepts that ID. If you change the key, add the new ID to `SPOTLIGHT_EXTENSION_IDS` in `.env`. The extension doesn't send `SPOTLIGHT_API_SECRET`, so it stops working if you set one.

---

## 4. Monitor (is it working?)

| Check | How |
|-------|-----|
| **API is up** | Visit **http://localhost:8001/health** → `{"status":"ok"}` |
| **What it's doing** | Watch the **backend terminal** (`run.py`) — it logs extraction, scoring, and polling activity |
| **Recent actions** | The dashboard's **Activity** feed (jobs added, status changes) |
| **Search progress** | After clicking **Find new jobs**, the dashboard follows the real search status and reports new and duplicate counts |
| **Your data** | SQLite DB at **`data/spotlight.db`**; generated resumes/cover letters in **`output/`**. Both are gitignored. |

If a job you saved never appears, check the backend terminal — extraction failures are logged there (and surfaced in the UI) instead of being silently swallowed.

---

## 5. Tune (make the scores fit you)

Spotlight gives every job a **Fit** score (how well the role matches you; the default sort) and an **Overall** score from **0–100**. Overall is a weighted blend you control. The default weighting (in `.env` as `SCORING_WEIGHTS=remote,role_fit,company,comp`):

| Factor | Weight | Tune via |
|--------|--------|----------|
| Remote policy | **40%** | `preferred_regions` in `candidate_profile.json`; the weight itself in `SCORING_WEIGHTS` |
| Role fit | **30%** | `role_fit_criteria` (what the AI weighs), `core_skills`, `target_titles`, … in `candidate_profile.json` |
| Company stability | **20%** | Improves automatically with enrichment (needs a search key) |
| Compensation | **10%** | `TARGET_COMP_FLOOR` / `TARGET_COMP_CEILING` in `.env` |

- **Re-weight** in **Settings → Scoring → Ranking**: pick a preset (Balanced, Pay first, Remote first, or your own), switch factors on or off and move the sliders. The weights are scaled to 100 for you, a preview shows how your top five jobs would reorder, and saving re-ranks every job from its stored scores, so no AI credits are spent. Editing `SCORING_WEIGHTS` in `.env` still works: it is the "Custom" preset until you save Custom in Settings.
- **Add your own factors** in the same place: up to five, each a short name plus one sentence saying what scores high (for example "Visa sponsorship: the posting says they sponsor visas"). New jobs are scored on them as part of the normal scoring call. For the jobs you already have, use **Score this factor for all jobs**; it shows a cost estimate first and makes one short AI call per job. Until a job is scored on a factor, the factor counts as a neutral 50.
- **AI exposure** (optional): on a job page, **Estimate AI exposure** asks the AI how exposed the role is to automation and shows a level, a likelihood and the reasons. It is an estimate, not a measurement, and it only runs when you ask (one AI call per job; Analytics has **Estimate for top matches** with a cost estimate first). To let it affect Overall, switch on the **AI exposure** factor in a ranking preset; a lower risk then ranks higher.
- **Resume** — keep `master_resume.json` accurate; the tailoring engine only reorders/selects from it.
- **Automated discovery** — edit `search_config.json`:
  - `search_queries` — phrases to search (needs a search key).
  - `direct_career_apis` — company ATS feeds (`{company, url, type}` for `greenhouse`/`lever`/`ashby`/`workday`) that work with **no** key. Add the companies you care about.
  - `role_keywords` / `level_keywords` — filters for what counts as relevant.
- **Turn polling on**: in `.env` set `POLLING_ENABLED=true` and `POLLING_INTERVAL_HOURS` (e.g. `6`), then run `python run.py`.
- **(Optional) Alerts**: set `NOTIFICATION_SCORE_THRESHOLD` and a `SLACK_WEBHOOK_URL` or SMTP settings to be pinged when a high-scoring job appears.

---

## 6. Adopt (your day-to-day flow)

> **Just exploring?** Run `python seed_demo.py` to populate the dashboard with a few sample jobs (and `python seed_demo.py --clear` to remove them).

1. **Capture** — save jobs as you browse with the Chrome extension, or paste a URL via **Add job** in the dashboard. (Optional: enable polling to auto-discover roles from `search_config.json`.)
2. **Review** — sort/filter by score; open a job and click **Format & Analyze** to get a clean, structured description.
3. **Tailor** — generate a **tailored resume** and **cover letter** (saved as `.docx` in `output/`), reordered to match the role.
4. **Track** — move each job through the pipeline (**Saved → Applied → Screen → Interview**), set **follow-up dates**, and keep interview notes.
5. **Ask** — use **Pipeline Chat** to ask things like "which of these should I prioritize?" or "where are my skill gaps for this role?" **New chat** starts another conversation and keeps the old ones under **History**, where you can reopen, rename or delete them. Conversations are stored in your browser only (up to 50; the oldest drop off), so they do not follow you to another browser or computer.
6. **Practice** — open a job and choose **More → Practice interview** (or the button on the **Interview prep** tab), or pick a job with **Practice interview** in Chat. The AI plays the interviewer for that role: six questions, one at a time, with short feedback after each answer. **End and get feedback** stops early and gives a summary: strengths, areas to work on, and three things to practice. Each turn sends the posting, your profile and résumé (without contact details) and the transcript so far to your chat AI provider; the transcript is saved only in your browser.
7. **Learn from real interviews** — after an interview, open the job's **Interview prep** tab and use **After the interview → Add a debrief**: the date and stage, the questions you were asked (with your answers where you remember them), how it went (1-5) and what you would do differently. Debriefs are saved in the local database. **Get feedback** (one AI call) says what a strong answer to each question covers, comments on the answers you noted and gives 2-3 short lessons. Chat's **Lessons learned** tab groups all lessons by theme; mark each one **Still working on it** or **Practiced**, and **Practice this** starts a mock interview focused on that lesson and its questions.

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| **`python: command not found`** (Ubuntu / WSL) | Ubuntu ships `python3`, not `python`. `scripts/start.sh` now auto-detects it; for the docs' `python …` commands either activate a venv, run `sudo apt install -y python-is-python3`, or substitute `python3`. |
| **"API error: Failed to fetch"** in the dashboard | The backend isn't running. Start it (`python run.py` or `bash scripts/start.sh`) — the React UI on `:5173` needs the API on `:8001`. |
| **`@rolldown/binding-…` (or esbuild) error on `npm run dev`** | Node deps were installed for a different OS (e.g. installed on Windows, run in WSL). Reinstall where you run: `rm -rf frontend/node_modules && (cd frontend && npm install)`. |
| **Huge diff / "62 files changed" on Windows** | CRLF line-ending churn. The repo ships `.gitattributes` (`* text=auto eol=lf`); run `git add --renormalize .`, optionally `git config --global core.autocrlf input`. |
| **Settings show an old model / old comp targets** | Stale clone or `.env`. Update code: `git fetch origin && git reset --hard origin/main`. A retired model id in your gitignored `.env` now falls back to the default automatically; pick a model in **Settings** and Save to clean it up. |
| **Port already in use (8001 / 8501 / 5173)** | Another instance is running, or change `WEBHOOK_PORT` / `STREAMLIT_PORT` in `.env`. `python doctor.py` flags busy ports. |
| **Not sure it's set up right** | Run **`python doctor.py`** — it checks your key, database, ports, and tooling and prints a green/red checklist. |

---

## Privacy & testers

- A fresh clone contains **no personal data** — only `*.example` files.
- Your `.env`, `data/` (database), `output/`, and your real `candidate_profile.json` / `master_resume.json` / `search_config.json` / `ranking_config.json` are all **gitignored**.
- **Never commit `.env` or your real config files.** See `.gitignore` for the full list.
