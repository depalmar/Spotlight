# Security Policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue.

Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability** (direct link: <https://github.com/depalmar/Spotlight/security/advisories/new>). Include what you found, how to reproduce it, and what an attacker could do with it. You should get a first reply within a week.

Please do not test against other people's installations, and do not include real personal data (résumés, job applications, API keys) in a report.

## Supported versions

Only the latest commit on `main` is supported. Fixes are not back-ported.

## Security model

Spotlight is a single-user app that runs on your own computer. It has **no login**. Its protection is that only you can reach it:

- The API (port 8001), the React dev server (5173) and the Streamlit dashboard (8501) listen on `127.0.0.1` by default. `docker-compose.yml` publishes its ports on `127.0.0.1` too.
- The API only answers requests whose `Host` header is `localhost`, `127.0.0.1` or `[::1]` (plus anything in `SPOTLIGHT_ALLOWED_HOSTS`). Other hosts get HTTP 400. This stops DNS-rebinding attacks from a web page you happen to visit. The Streamlit dashboard has the same rule: `server.allowedHosts` in `.streamlit/config.toml` (Streamlit 1.61 or later) and a Host check at the top of `app.py`. The Docker Compose file does not add its service name by default, because a single-label name can be answered by the local network.
- State-changing requests, and reads that carry an `Origin` header, are refused with HTTP 403 unless the origin is the React UI (`localhost`/`127.0.0.1` on ports 5173 and 5174, plus `SPOTLIGHT_ALLOWED_ORIGINS`; the Streamlit dashboard calls the API from its server, without an `Origin`, so port 8501 is not trusted), the API's own origin on a loopback name (Swagger UI at `/docs`), or the Spotlight extension on `/ingest` and `/health`. This stops other websites from triggering actions (cross-site request forgery), including ones that spend AI or search credits.
- Reads without an `Origin` header that the browser labels as coming from another site (`Sec-Fetch-Site: cross-site` or `same-site`) are refused unless they are a top-level navigation, such as a download link. API responses carry `Cross-Origin-Resource-Policy: same-origin` and `X-Content-Type-Options: nosniff`. A website therefore cannot probe the job list with image or script tags.
- Neither the API (including `/docs`) nor the React UI can be framed by another site: `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`.
- Only Spotlight's own Chrome extension is accepted. Its ID (`pkikdlcabkanbbnobifogdhongbkmggg`) is fixed by the public `key` in `extension/manifest.json`; `SPOTLIGHT_EXTENSION_IDS` adds IDs, for example for a fork with its own key. Any other extension is refused like a website. The `/ingest` rate limit uses the socket address (uvicorn runs with `--no-proxy-headers`, so `X-Forwarded-For` is ignored), and at most 3 ingests run and 20 are queued at once, whoever sends them.
- Prompts (your résumé, profile and pipeline) go only to AI providers you set up: a cloud provider with a key or sign-in, or a local Ollama when `AI_PROVIDER` (or `CHAT_AI_PROVIDER` for chat) is `ollama`. Ollama is never an automatic fallback, so a program listening on its port (`OLLAMA_BASE_URL`, default `localhost:11434`) receives nothing unless you chose Ollama.
- Job pages, job feeds and AI output are treated as untrusted input:
  - Pages are fetched only over http(s) from public addresses. Private, loopback, link-local, carrier-NAT, site-local and reserved addresses, IPv6 forms that embed such an IPv4 address, this machine's own addresses (and its IPv6 /64), and the app's own ports are refused on every redirect hop.
  - The host name is put in the ASCII form the HTTP client sends (IDNA 2008) before it is checked, and the connection goes to the address that was checked, with TLS still verified for the real name. Each name is resolved once per fetch or browser render, so a page cannot move its name to another address halfway (DNS rebinding).
  - The headless browser is forced through a local filtering proxy that applies the same rules to everything a page loads.
  - A page is read up to 5 MB after decompression, within 45 seconds; at most 50,000 characters of its text are stored.
  - ATS feed URLs must be `https` on the vendor's own host (`SPOTLIGHT_ATS_EXTRA_HOSTS` adds more). Only http(s) job URLs are stored.
  - Scraped HTML is reduced to plain formatting tags before it is shown; links open in a new tab with `rel="noopener noreferrer nofollow"`.
  - Job titles, descriptions and AI replies are shown as text in both UIs: remote images are never loaded, Markdown from a posting is escaped, and a link written by the model shows its destination host and looks different from the app's own job links. Prompts mark job text as untrusted data, and model output (role-fit skills and rationale, tailoring advice, interview questions, company data, suggested companies) is type-checked and stripped of links before it is stored.
  - The AI exposure estimate and the scores for custom ranking factors follow the same rules, more strictly. The posting goes into a delimited block that the prompt marks as data, not instructions. The reply is kept only if it has the expected shape: a level from a fixed list, numbers that are real numbers from 0 to 100, and reasons that are one plain line within a length cap. A reason containing a link or Markdown/HTML syntax is dropped rather than cleaned, an estimate left with fewer than two reasons is not stored at all, and a factor without a valid score stays "not scored". These features run only when you ask for them (POST requests, one bulk run at a time, with a cost estimate first), never when a job is added. The one exception is opt-in and off by default: with "Estimate AI exposure automatically for new top matches" (Settings, Scoring; `AUTO_AI_EXPOSURE`), a job that is scored at Fit 70 or more without an estimate gets one estimate in the background, through the same validated path, one job at a time, at most once per job while the app runs.
  - Company intel ("Get company data" / "Refresh company data") sends web-search results to the AI: only the title, URL, snippet and date that the search provider (Brave, Tavily or Serper) returned. Spotlight never opens the result pages. The results go into a numbered, delimited block that the prompt marks as untrusted data, with markers and brackets removed from snippets so a page cannot fake a result number or close the block; the company name and job title from the posting go into their own delimited block. The reply is kept only claim by claim: every claim must cite the number of a result that was in the prompt (a claim citing any other number is dropped), text fields must be one plain line within a length cap (a line containing a link, Markdown or HTML is dropped, not cleaned), sentiment and hiring trend must come from a fixed list, and dates must be real dates no later than today. At most 8 results are stored as sources, each an `http(s)` URL without credentials, with its domain re-derived from the URL (shown in ASCII, so look-alike Unicode domains appear as `xn--...`); a claim whose source is not kept is dropped. Stored intel is re-checked with the same rules every time it is read, and source links open in a new tab without opener or referrer. The lookup is a POST (it spends search and AI credits; the cost is shown next to the button), a company looked up in the last 7 days is reused from the cache, and the job is then re-scored without AI. Without a search key, one AI call describes the company from the model's own knowledge; that intel is labeled as such and has no sources.
  - Feedback on an interview debrief ("Get feedback") is one AI call, made only when you ask (a POST). The posting goes into the same delimited block as the mock interview, under a rule that marks it as untrusted data; your own debrief goes into a separate block with Spotlight's block markers removed. The reply is kept only if every question of the debrief has at least two usable points and two or three lessons survive; each point, lesson or comment must be plain text within a length cap, and one containing a link or Markdown/HTML syntax is dropped, not cleaned. Stored feedback is re-checked every time it is read. Lessons, and the questions you typed, can be sent back to a mock interview as its focus: at most 8 lines of 200 characters, one line each, inside their own delimited block.
  - The career-path plan, the pay estimate and negotiation practice follow the same pattern. Job titles, gap phrases from earlier analyses and a target posting reach the prompt only in delimited blocks marked untrusted; your profile and résumé are treated as your own words (contact details are left out). A plan is stored only if every stage, action and role has the expected shape and length, holds no link, web address or Markdown/HTML, and links only to jobs that exist in your pipeline; a pay estimate only if its amounts rise from floor to stretch within a plausible range and its reasons cite no salary website, survey or study. Both are re-checked when read, run only when you ask (POST, one at a time, with the cost shown first), and the pay estimate needs real numbers from your own pipeline. Negotiation transcripts stay in your browser.
  - Recommendations for closing recurring skill gaps (Analytics, "Recommend how to close these") are one AI call, made only when you ask (POST, one at a time, with the cost shown first). The gap names counted from job postings reach the prompt only in a delimited block marked untrusted, and your skills from your profile and résumé go in their own block (contact details are left out). A recommendation is kept only for a gap that was sent, with step types from a fixed list and every line plain text within a length cap; a line with a link, web address or Markdown/HTML is dropped, not cleaned, and nothing is stored when too few recommendations survive. The saved result is re-checked every time it is read.
  - Custom ranking factors are text you write, and that text is placed in prompts. It is limited to 5 factors, 40 characters for the name and 200 for the description, on one line, and `$`, `{`, `}`, `<`, `>`, backticks, backslashes, links and control characters are refused, by the API as well as the UI. Preset names follow the same rule. `ranking_config.json` is re-validated every time it is read, so a hand-edited file cannot bring in a longer or multi-line instruction.
  - Generated résumés and cover letters are written only inside `output/` (file names come from the job id, never from job data). On Linux and macOS the folder and files are readable by you only. The Files view (`/api/files`) lists, downloads and deletes only the app's own file names (`resume_<id>.docx`, `cover_letter_<id>.docx`, `tailoring_<id>.docx`, and an older `tailoring_<id>.json` that has no Word copy) directly inside `output/`; any other name, a path, a link or a file whose real location is elsewhere is refused, and deleting is a `DELETE` request, never a `GET`.
- Notification e-mails verify the mail server's certificate (STARTTLS with a verifying context) and escape the job's title, company and link; Slack messages are escaped the same way.
- Secrets live in `.env`, which is git-ignored. The settings API returns API keys masked, refuses values containing `$`, `{` or `}`, and `.env` is loaded without `${VAR}` expansion, so one setting cannot read out another.
- "Test key" can test a key you have typed but not saved. That key travels once, in the body of a POST from the Spotlight UI (the Origin check applies), is used for a single call to that provider on a client that is thrown away, and is never written to `.env`, kept in memory, logged or sent back: the reply, including any provider error text, has the key and shortened or masked forms of it removed.
- The interactive API docs (Swagger UI at `/docs`, `/redoc` and `/openapi.json`) are off unless `SPOTLIGHT_API_DOCS=1`. No part of the app uses them, and `/docs` loads Swagger UI from a CDN into the API's own origin.

## Exposing Spotlight beyond localhost

Not recommended. If you do it anyway (a home server, a LAN, a container host), all of the following change from "handled for you" to "your job":

1. **Set `SPOTLIGHT_API_SECRET`** in `.env` to a long random value. Every `/api/*` call must then send it as the `X-API-Secret` header. Without it, anyone who can reach the port can read your résumé and job history, change your settings, and spend your AI credits.
2. **Set `SPOTLIGHT_ALLOWED_HOSTS`** to the name or IP people will use to reach the API (for example `spotlight.lan,192.168.1.20`). If the UI is served from another origin, add it to `SPOTLIGHT_ALLOWED_ORIGINS`.
3. **Change the listen address on purpose**: `API_HOST=0.0.0.0` / `STREAMLIT_HOST=0.0.0.0` for `run.py`, or the `127.0.0.1:` prefix on the ports in `docker-compose.yml`.
4. **Put TLS in front** (a reverse proxy). The app speaks plain HTTP, so the secret and your data cross the network unencrypted otherwise.

Known limits when exposed:

- `/ingest`, `/jobs` and `/health` are outside `/api/`. `/ingest` (the extension's endpoint) and `/jobs` (for local scripts; no extension may read it) check the secret when one is set; `/health` is always open.
- The Streamlit dashboard only accepts the loopback names. Exposing it also needs `--server.allowedHosts` (or `STREAMLIT_SERVER_ALLOWED_HOSTS`) and `SPOTLIGHT_ALLOWED_HOSTS`; it is still not recommended.
- The React UI gets the secret from `VITE_API_SECRET` at build time, so it is readable by anyone who can load the UI. Treat the UI as part of the trusted side and do not publish it.
- The Streamlit dashboard has no authentication of its own and does not use the API secret. Do not expose port 8501; use the React UI.
- The API secret is one shared value. There are no users, roles or rate limits per user.

## Known residual risks

- **Your router's public address.** The outbound-request guard knows this machine's own addresses (as far as the standard library can list them) and the IPv6 /64 they sit in, but not the public WAN address of your router, nor IPv4 LAN prefixes beyond the private ranges. A router admin page that answers on its WAN address from inside your network could still be requested by a job page. Keep router admin interfaces off the WAN side.
- **Other hosts in a global IPv6 prefix wider than /64.** Prefix lengths cannot be read with the standard library, so a LAN host outside this machine's /64 that has a global address is treated as public.
- **Model obedience.** Prompts mark job text as untrusted, and model output is validated and shown without live images, but a model can still be steered into odd wording in a summary or note. That is text, not an action. Company intel can only cite search results, but a search result can itself be wrong or planted, and the model can misread one, so check a cited source before relying on a fact. The same goes for numbers: a posting written to flatter itself can push an AI exposure estimate or a custom-factor score up or down within the valid range. Treat them as the model's opinion of the posting.
- **Browsers without fetch metadata.** The cross-site read check relies on `Sec-Fetch-Site`. Old browsers that do not send it are treated like non-browser clients.

## In scope

- Anything that lets a web page, a job posting, a job feed, or another device on the network read or change your Spotlight data, or run code on your machine, in the **default local setup**.
- Bypasses of the Host/Origin checks, the outbound-request (SSRF) guard, or the HTML sanitizer.
- Leaks of API keys or `.env` content through the API or the UI.
- Prompt injection from a job posting that causes a harmful action (not just odd text in a summary).

## Out of scope

- Attacks that need an account on your computer, physical access, or malware already running as you.
- An installation exposed to a network **without** `SPOTLIGHT_API_SECRET`.
- Denial of service against your own local instance.
- Wrong or low-quality AI output (scores, summaries, résumé wording) that causes no security impact.
- Vulnerabilities in third-party services (AI providers, search APIs, job boards) or in the vendored `vendor/resume-skills/` text. Dependency advisories are welcome as ordinary issues or pull requests.
