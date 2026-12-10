"""Populate the database with sample jobs for exploring the UI.

    python seed_demo.py           # add demo jobs (safe to re-run)
    python seed_demo.py --clear   # remove them again

These are obviously-fake roles at made-up companies, tagged with a `demo_seed`
source so they're easy to remove. Nothing here is real personal data. They come
with scores, matched/missing skills, pipeline stages and dated status changes so
every screen (dashboard, board, analytics, ATS check) has something to show
without an AI key. Three demo companies also get made-up, sourced company intel
(sources on the reserved .example domain), so the Company intel tab has content.
"""
import argparse
import json
from datetime import datetime, timedelta, timezone
from typing import Any

import db
from modules.ai_risk import level_for

DEMO_SOURCE = "demo_seed"

_WEIGHTS = {"remote": 40, "role_fit": 30, "company": 20, "comp": 10}
_REMOTE_SCORE = {"remote": 100.0, "hybrid": 60.0, "onsite": 25.0, "unknown": 50.0}


def _job(
    title: str, company: str, slug: str, location: str, remote: str, role_fit: float,
    matched: list[str], missing: list[str], summary: str, status: str = "saved",
    salary: tuple[int, int] | None = None, company_score: float | None = None,
    days_ago: int = 3, stage_days: list[int] | None = None, follow_up_in: int | None = None,
) -> dict[str, Any]:
    """One demo job. `stage_days` = days spent in each stage before the current one."""
    score_remote = _REMOTE_SCORE[remote]
    score_company = company_score if company_score is not None else 50.0
    if salary:
        mid = sum(salary) / 2
        score_comp = max(0.0, min(100.0, 60 + (mid - 100_000) / 100_000 * 40))
    else:
        score_comp = 50.0
    total = round(
        (score_remote * _WEIGHTS["remote"] + role_fit * _WEIGHTS["role_fit"]
         + score_company * _WEIGHTS["company"] + score_comp * _WEIGHTS["comp"]) / 100, 1
    )
    skills = ", ".join(matched + missing)
    description = (
        f"<p>{summary}</p>"
        f"<p><strong>What you'll do:</strong> design, build and operate services with {', '.join(matched[:3])}; "
        "work with product and design from first prototype to production; mentor other engineers and review code.</p>"
        f"<p><strong>What we're looking for:</strong> experience with {skills}. "
        f"Strong written communication and ownership of systems in production.</p>"
    )
    return {
        "title": title, "company": company, "url": f"https://demo.example/{slug}",
        "location": location, "remote_policy": remote, "description_raw": description,
        "requirements": matched[:2] + missing[:1], "tech_stack": matched[:4],
        "salary_posted_min": salary[0] if salary else None, "salary_posted_max": salary[1] if salary else None,
        "company_glassdoor_rating": round(score_company / 20, 1) if company_score is not None else None,
        "company_headcount_trend": ("growing" if score_company >= 70 else "stable") if company_score is not None else None,
        "status": status, "score_total": total, "score_remote": score_remote, "score_role_fit": role_fit,
        "score_company": score_company, "score_comp": round(score_comp, 1),
        "score_breakdown": {
            "remote": {"score": score_remote, "weight": _WEIGHTS["remote"]},
            "role_fit": {
                "score": role_fit, "weight": _WEIGHTS["role_fit"], "ai_scored": True,
                "matching_skills": matched, "missing_skills": missing,
                "rationale": (
                    f"Demo analysis: strong overlap on {', '.join(matched[:3])}; "
                    f"the main gaps are {', '.join(missing[:2]) or 'minor'}."
                ),
            },
            "company": {"score": score_company, "weight": _WEIGHTS["company"]},
            "comp": {"score": round(score_comp, 1), "weight": _WEIGHTS["comp"]},
        },
        # Not database columns: consumed by seed() to backdate the job and its history.
        "_days_ago": days_ago, "_stage_days": stage_days or [], "_follow_up_in": follow_up_in,
    }


SAMPLE_JOBS: list[dict[str, Any]] = [
    _job("Senior Backend Engineer", "Northwind Labs", "northwind/backend-1", "Remote (US)", "remote", 88,
         ["Python", "FastAPI", "PostgreSQL", "AWS", "Kafka"], ["Payments domain"],
         "Own the core payment services behind 10M daily requests.", salary=(190_000, 240_000), company_score=72, days_ago=9),
    _job("Staff Software Engineer, Platform", "Acme Cloud", "acme/staff-platform", "San Francisco, CA", "hybrid", 81,
         ["Go", "Kubernetes", "Terraform", "AWS", "Mentoring"], ["Rust", "Multi-tenant networking"],
         "Lead platform architecture for multi-tenant infrastructure.", status="applied", salary=(210_000, 265_000),
         company_score=80, days_ago=16, stage_days=[5], follow_up_in=-1),
    _job("Security Engineer, Detection & Response", "Sentinel Security", "sentinel/seceng", "Remote", "remote", 78,
         ["Python", "Kubernetes", "AWS", "Incident response"], ["SIEM tuning", "Threat hunting"],
         "Build detections and run incident response for a cloud-native fleet.", status="screen", salary=(175_000, 215_000),
         company_score=68, days_ago=21, stage_days=[4, 6], follow_up_in=2),
    _job("Engineering Manager", "Bluebird Health", "bluebird/eng-manager", "Seattle, WA", "hybrid", 74,
         ["Mentoring", "Python", "React", "Code review"], ["People management", "Healthcare compliance"],
         "Lead a team of six across web and data.", status="interview", salary=(200_000, 250_000),
         company_score=75, days_ago=30, stage_days=[3, 7, 9], follow_up_in=4),
    _job("Frontend Engineer", "Pixelworks", "pixelworks/frontend", "Austin, TX", "onsite", 70,
         ["React", "TypeScript", "Vite"], ["Design systems", "WebGL"],
         "Ship polished React experiences for creative tools.", salary=(140_000, 175_000), company_score=55, days_ago=6),
    _job("Data Platform Engineer", "Quantum Freight", "quantum/data-platform", "Remote (US)", "remote", 64,
         ["Python", "Kafka", "AWS"], ["Spark", "Airflow", "dbt"],
         "Own the batch and streaming data platform for logistics.", status="rejected", salary=(180_000, 225_000),
         company_score=60, days_ago=34, stage_days=[4, 10]),
    _job("Staff Engineer, AI Developer Tools", "Lumen Forge", "lumenforge/ai-devtools", "Remote (US/Canada)", "remote", 91,
         ["Python", "TypeScript", "LLM integration", "Prompt engineering", "Kubernetes"], ["Evaluation harnesses"],
         "Build the tools engineers use to ship LLM features safely.", salary=(220_000, 280_000), company_score=84, days_ago=2),
    _job("Senior Software Engineer, Agent Platform", "Harbor AI", "harbor/agent-platform", "New York, NY", "hybrid", 84,
         ["Python", "Go", "LLM integration", "Docker", "AWS"], ["Rust", "Agent evaluation"],
         "Run the platform that executes long-running AI agents.", salary=(205_000, 255_000), company_score=78, days_ago=4),
    _job("Principal Engineer, Reliability", "Cobalt Grid", "cobalt/principal-sre", "Remote (EU/US)", "remote", 69,
         ["Kubernetes", "Terraform", "AWS", "Go"], ["Large-scale distributed systems", "Capacity planning"],
         "Set the reliability strategy for an energy-trading platform.", salary=(230_000, 290_000), company_score=70, days_ago=11),
    _job("Senior Full-Stack Engineer", "Juniper & Sage", "junipersage/fullstack", "Denver, CO", "unknown", 76,
         ["TypeScript", "React", "Node.js", "PostgreSQL"], ["GraphQL"],
         "Build the customer portal for an independent bookshop network.", days_ago=5),
    _job("Machine Learning Engineer, Search", "Tidewater Maps", "tidewater/ml-search", "Boston, MA", "unknown", 58,
         ["Python", "Machine learning", "Docker"], ["Reinforcement learning", "Vector search", "PyTorch"],
         "Improve ranking and retrieval for a mapping product.", salary=(185_000, 235_000), days_ago=7),
    _job("Backend Engineer, Billing", "Paperlane", "paperlane/billing", "Remote (US)", "remote", 72,
         ["Python", "PostgreSQL", "FastAPI", "Code review"], ["Payments domain", "Ledger design"],
         "Own invoicing and subscription billing for a document startup.", status="applied", salary=(165_000, 200_000),
         company_score=62, days_ago=12, stage_days=[2], follow_up_in=5),
    _job("Developer Experience Engineer", "Orchard Systems", "orchard/devex", "Portland, OR", "hybrid", 79,
         ["TypeScript", "Node.js", "Docker", "Mentoring"], ["Bazel"],
         "Make builds, tests and local development fast for 200 engineers.", salary=(170_000, 210_000), company_score=73, days_ago=8),
    _job("Site Reliability Engineer", "Granite Pay", "granite/sre", "Chicago, IL", "onsite", 55,
         ["Kubernetes", "AWS", "Terraform"], ["Large-scale distributed systems", "On-call leadership", "Rust"],
         "Keep a card-processing platform at four nines.", salary=(160_000, 195_000), company_score=58, days_ago=14),
    _job("Staff Engineer, Internal Tools", "Meridian Robotics", "meridian/internal-tools", "Remote (US)", "remote", 82,
         ["Python", "React", "PostgreSQL", "LLM integration"], ["Robotics domain"],
         "Build the internal tools a robotics fleet team relies on every day.", status="offer", salary=(215_000, 260_000),
         company_score=81, days_ago=41, stage_days=[3, 6, 8, 12]),
    _job("Senior Engineer, API Platform", "Saltmarsh", "saltmarsh/api-platform", "Remote", "remote", 86,
         ["Go", "Python", "Kafka", "AWS", "Code review"], ["gRPC"],
         "Design the public API used by thousands of developers.", salary=(195_000, 245_000), company_score=77, days_ago=1),
]

# Sample AI-exposure estimates (made up, like the jobs) for some of the top
# matches, so the job page, the dashboard and the analytics panel have
# something to show. slug -> (likelihood, reasons, what would lower the risk).
_DEMO_AI_RISK: dict[str, tuple[int, list[str], str]] = {
    "northwind/backend-1": (
        38,
        ["Routine service code and tests are work that current AI already drafts well.",
         "Owning payment correctness, incidents and design trade-offs needs accountable human judgement."],
        "Lean into system design and on-call ownership rather than ticket-sized coding.",
    ),
    "acme/staff-platform": (
        24,
        ["Leading architecture across teams depends on trust, negotiation and context that is not written down.",
         "Infrastructure templates and reviews can be partly automated, but the decisions stay with the lead."],
        "Keep the role centred on cross-team direction and mentoring.",
    ),
    "sentinel/seceng": (
        31,
        ["Writing and tuning detections is increasingly assisted by AI.",
         "Running an incident means judgement under pressure and coordinating people.",
         "Attackers adapt, so the work keeps changing."],
        "Own incident command and adversary research, not only rule writing.",
    ),
    "bluebird/eng-manager": (
        15,
        ["Managing six people is relationship work: hiring, feedback and conflict.",
         "Status reporting and planning documents are easy to automate, but they are a small part of the role."],
        "Spend the time on people and priorities; let tools draft the reports.",
    ),
    "pixelworks/frontend": (
        62,
        ["Building standard React screens from a design is work AI tools already do quickly.",
         "Polish for creative tools needs taste and close work with designers, which is harder to automate."],
        "Move toward interaction design and performance work that needs a human eye.",
    ),
    "lumenforge/ai-devtools": (
        35,
        ["Much of the glue code around model calls can be generated.",
         "Deciding what is safe to ship and how to evaluate it is judgement the posting puts on this role."],
        "Own evaluation and safety decisions, the part the tools cannot sign off on.",
    ),
    "paperlane/billing": (
        71,
        ["Invoicing rules and subscription logic are well specified, repetitive and easy to test.",
         "The posting describes little work with customers or other teams."],
        "Take on ledger design and audit responsibility, where mistakes need an accountable owner.",
    ),
    "saltmarsh/api-platform": (
        42,
        ["Endpoint code and documentation are routine and automatable.",
         "Designing a public API is a long-lived commitment to thousands of developers and needs human judgement."],
        "Focus on API design and developer relationships.",
    ),
}
for _sample in SAMPLE_JOBS:
    _risk = _DEMO_AI_RISK.get(_sample["url"].removeprefix("https://demo.example/"))
    if _risk:
        _sample["ai_risk"] = {
            "level": level_for(_risk[0]), "likelihood": _risk[0], "reasons": _risk[1], "mitigation": _risk[2],
        }

# Sample company intel (made up, like the jobs and companies) for three demo
# companies, so the Company intel tab shows sources, competitors that are also
# in the demo pipeline, news, signals and interview notes. Every source is on
# the reserved .example domain and marked "(demo)"; every summary says it is
# made up. slug -> (days since the lookup, column fields, v2 record without
# version/basis/updated_at). The record must pass company_intel's validator
# unchanged (checked when seeding).
_D = "demo.example"


def _src(title: str, host: str, path: str, when: str | None = None) -> dict[str, Any]:
    src: dict[str, Any] = {"title": f"{title} (demo)", "domain": f"{host}.{_D}", "url": f"https://{host}.{_D}/{path}"}
    if when:
        src["date"] = when
    return src


_DEMO_INTEL: dict[str, tuple[int, dict[str, Any], dict[str, Any]]] = {
    "lumenforge/ai-devtools": (2, {"company_glassdoor_rating": 4.2, "company_headcount_trend": "growing",
                                   "company_recent_layoffs": False}, {
        "sources": [
            _src("Lumen Forge raises Series C for its evaluation platform", "news", "lumen-forge-series-c", "2026-09-16"),
            _src("Lumen Forge company profile", "companies", "lumen-forge"),
            _src("Lumen Forge employee reviews", "reviews", "lumen-forge", "2026-11-02"),
            _src("AI developer tools: Lumen Forge, Harbor AI and others", "analysis", "ai-devtools-landscape", "2026-10-05"),
            _src("Lumen Forge careers: how we hire", "careers", "lumen-forge/how-we-hire"),
            _src("Lumen Forge launches Trace, an evaluation dashboard", "news", "lumen-forge-trace", "2026-11-18"),
        ],
        "company_summary": ("Demo data, made up: Lumen Forge builds testing and evaluation tools for teams that "
                            "ship LLM features. About 320 people, Series C, remote across the US and Canada."),
        "summary_sources": [1, 0],
        "employee_count": "about 320", "funding_stage": "Series C",
        "recent_funding": "$85M Series C in September 2026", "headquarters": "Toronto, Canada",
        "industry": "AI developer tools", "founded_year": 2019,
        "culture_notes": "Reviewers describe a written, async culture with a lot of autonomy; some mention long launch weeks.",
        "fact_sources": {"employee_count": 1, "funding_stage": 0, "recent_funding": 0, "headquarters": 1,
                         "industry": 1, "founded_year": 1, "culture_notes": 2, "glassdoor_rating": 2},
        "competitors": [
            {"name": "Harbor AI", "comparison": "Smaller, Series B; runs AI agents in production rather than testing them.", "source": 3},
            {"name": "Orchard Systems", "comparison": "Developer-experience tooling without an LLM focus; similar headcount.", "source": 3},
            {"name": "Brightwell Evals", "comparison": "Seed stage, about 40 people; evaluation only, no test runner.", "source": 3},
            {"name": "Quillstone AI", "comparison": "Open-source agent framework with a hosted tier; earlier stage.", "source": 3},
        ],
        "recent_news": [
            {"headline": "Lumen Forge launches Trace, a dashboard for LLM evaluation runs", "date": "2026-11-18",
             "sentiment": "positive", "source": 5},
            {"headline": "Reviewers flag long hours around quarterly launches", "date": "2026-11-02",
             "sentiment": "negative", "source": 2},
            {"headline": "Analysts group Lumen Forge with Harbor AI among fast-growing AI tooling firms",
             "date": "2026-10-05", "sentiment": "neutral", "source": 3},
            {"headline": "Lumen Forge raises $85M Series C", "date": "2026-09-16", "sentiment": "positive", "source": 0},
        ],
        "risk_flags": [{"text": "Reviews mention crunch around quarterly launches.", "source": 2}],
        "signals": {
            "hiring": {"trend": "growing", "evidence": "The careers page lists 38 open roles, up from about 20 in the spring.",
                       "source": 4},
            "leadership": [{"text": "Hired a VP of Engineering from a large cloud provider.", "date": "2026-07", "source": 0}],
            "launches": [{"text": "Trace, an evaluation dashboard, reached general availability.", "date": "2026-11", "source": 5}],
        },
        "interview": {
            "values": [{"text": "Write it down: designs and decisions are documented.", "source": 4},
                       {"text": "Ship small, measure, then expand.", "source": 4}],
            "process": {"text": "Recruiter call, a take-home evaluation exercise, then a four-person panel with a design review.",
                        "source": 4},
            "questions": [
                {"text": "How will the Series C change the evaluation roadmap over the next year?", "source": 0},
                {"text": "How do teams protect focus time around the quarterly launches reviewers mention?", "source": 2},
                {"text": "Where does Trace sit next to agent platforms such as Harbor AI for customers?", "source": 3},
            ],
        },
    }),
    "northwind/backend-1": (5, {"company_glassdoor_rating": 3.6, "company_headcount_trend": "stable",
                                "company_recent_layoffs": True}, {
        "sources": [
            _src("Northwind Labs company profile", "companies", "northwind-labs"),
            _src("Northwind Labs trims operations as it automates support", "news", "northwind-labs-restructure", "2026-06-12"),
            _src("Northwind Labs employee reviews", "reviews", "northwind-labs", "2026-10-20"),
            _src("Payments infrastructure: who competes with Northwind Labs", "analysis", "payments-infra", "2026-08-30"),
            _src("Northwind Labs names a new CFO", "news", "northwind-labs-cfo", "2026-10-28"),
            _src("Interviewing at Northwind Labs", "careers", "northwind-labs/interviews"),
        ],
        "company_summary": ("Demo data, made up: Northwind Labs runs payment APIs for online marketplaces. About "
                            "900 people, late-stage private, handling around 10M requests a day."),
        "summary_sources": [0],
        "employee_count": "about 900", "funding_stage": "Series E",
        "recent_funding": "$140M Series E in February 2026", "headquarters": "Chicago, United States",
        "industry": "Payments infrastructure", "founded_year": 2014,
        "culture_notes": "Reviewers praise engineering standards and on-call support; several mention slow promotions.",
        "fact_sources": {"employee_count": 0, "funding_stage": 0, "recent_funding": 0, "headquarters": 0,
                         "industry": 0, "founded_year": 0, "culture_notes": 2, "glassdoor_rating": 2},
        "competitors": [
            {"name": "Granite Pay", "comparison": "Smaller card processor, about 400 people, focused on in-store payments.", "source": 3},
            {"name": "Paperlane", "comparison": "Early-stage billing startup; overlaps on subscription invoicing only.", "source": 3},
            {"name": "Ledgerline", "comparison": "Larger and public; broader banking-as-a-service focus.", "source": 3},
            {"name": "Copperfield Payments", "comparison": "Similar size, Series D, stronger in Europe.", "source": 3},
        ],
        "recent_news": [
            {"headline": "Northwind Labs names a new CFO as IPO talk grows", "date": "2026-10-28",
             "sentiment": "neutral", "source": 4},
            {"headline": "Northwind Labs ranked among the top payment APIs by volume", "date": "2026-08-30",
             "sentiment": "positive", "source": 3},
            {"headline": "Northwind Labs cuts 60 operations roles as support is automated", "date": "2026-06-12",
             "sentiment": "negative", "source": 1},
        ],
        "risk_flags": [
            {"text": "Layoffs in operations in June 2026.", "source": 1},
            {"text": "IPO preparation may bring a hiring freeze or a reorganisation.", "source": 4},
        ],
        "signals": {
            "hiring": {"trend": "steady", "evidence": "Engineering postings flat since spring; operations roles closed.",
                       "source": 1},
            "layoffs": [{"text": "Cut operations roles while automating customer support.", "date": "2026-06",
                         "scale": "about 60 roles (7%)", "source": 1}],
            "leadership": [{"text": "New CFO hired from a public fintech.", "date": "2026-10", "source": 4}],
        },
        "interview": {
            "values": [{"text": "Correctness over speed when money moves.", "source": 5}],
            "process": {"text": "Recruiter screen, a design interview on a payment flow, a coding round, then a values interview.",
                        "source": 5},
            "questions": [
                {"text": "How did the June operations cuts change engineering priorities?", "source": 1},
                {"text": "What would an IPO mean for the payments platform roadmap?", "source": 4},
                {"text": "How is on-call load shared across the payment services?", "source": 2},
            ],
        },
    }),
    "harbor/agent-platform": (1, {"company_glassdoor_rating": 3.9, "company_headcount_trend": "growing",
                                  "company_recent_layoffs": False}, {
        "sources": [
            _src("Harbor AI company profile", "companies", "harbor-ai"),
            _src("Harbor AI raises Series B for its agent runtime", "news", "harbor-ai-series-b", "2026-04-22"),
            _src("Harbor AI employee reviews", "reviews", "harbor-ai", "2026-09-14"),
            _src("Agent platforms compared", "analysis", "agent-platforms", "2026-10-05"),
            _src("Harbor AI interview guide", "careers", "harbor-ai/interviews"),
        ],
        "company_summary": ("Demo data, made up: Harbor AI runs a platform that executes long-running AI agents "
                            "for enterprise teams. About 250 people, Series B, New York and remote."),
        "summary_sources": [0],
        "employee_count": "about 250", "funding_stage": "Series B", "recent_funding": "$60M Series B in April 2026",
        "headquarters": "New York, United States", "industry": "AI agent infrastructure", "founded_year": 2021,
        "fact_sources": {"employee_count": 0, "funding_stage": 0, "recent_funding": 1, "headquarters": 0,
                         "industry": 0, "founded_year": 0, "glassdoor_rating": 2},
        "competitors": [
            {"name": "Lumen Forge", "comparison": "Larger, Series C; tests and evaluates LLM features rather than running agents.", "source": 3},
            {"name": "Quillstone AI", "comparison": "Seed stage; open-source agent framework with a hosted tier.", "source": 3},
            {"name": "Brightwell Evals", "comparison": "Smaller, evaluation-only tooling often used alongside agent platforms.", "source": 3},
        ],
        "recent_news": [
            {"headline": "Analysts list Harbor AI among three leading agent platforms", "date": "2026-10-05",
             "sentiment": "positive", "source": 3},
            {"headline": "Harbor AI raises $60M Series B for its agent runtime", "date": "2026-04-22",
             "sentiment": "positive", "source": 1},
        ],
        "risk_flags": [{"text": "Young company with about two years of revenue history.", "source": 0}],
        "signals": {
            "hiring": {"trend": "growing", "evidence": "Open roles doubled since the Series B, mostly platform engineering.",
                       "source": 0},
            "launches": [{"text": "Durable checkpoints for agents that run for days.", "date": "2026-09", "source": 3}],
        },
        "interview": {
            "values": [{"text": "A customer's agent never loses work.", "source": 4}],
            "process": {"text": "Recruiter call, pair programming on a small agent task, system design, then a founder conversation.",
                        "source": 4},
            "questions": [
                {"text": "How is the Series B split between platform reliability and new features?", "source": 1},
                {"text": "What do customers run on Harbor AI that they could not run elsewhere?", "source": 3},
                {"text": "How does on-call work for agents that run for days?", "source": 3},
            ],
        },
    }),
}


def _with_demo_intel(slug: str, fields: dict[str, Any], now: datetime) -> dict[str, Any]:
    """Add the sample company intel for ``slug`` (if any) and re-derive the company score from it."""
    from modules import company_intel
    from modules.scorer import _score_company

    entry = _DEMO_INTEL.get(slug)
    if not entry:
        return fields
    days, columns, record = entry
    notes = {"version": company_intel.VERSION, "basis": "web_search",
             "updated_at": _iso((now - timedelta(days=days)).replace(microsecond=0)), **record}
    checked = company_intel.validate_stored_notes(json.loads(json.dumps(notes)), company=fields["company"])
    if checked != notes:
        raise ValueError(f"demo company intel for {slug} does not pass validation")
    fields = {**fields, **columns, "company_notes": json.dumps(notes)}
    company = round(_score_company(fields), 1)
    breakdown = {**fields["score_breakdown"], "company": {"score": company, "weight": _WEIGHTS["company"]}}
    total = round(
        (fields["score_remote"] * _WEIGHTS["remote"] + fields["score_role_fit"] * _WEIGHTS["role_fit"]
         + company * _WEIGHTS["company"] + fields["score_comp"] * _WEIGHTS["comp"]) / 100, 1
    )
    return {**fields, "score_company": company, "score_total": total, "score_breakdown": breakdown}


_STAGES = ["saved", "applied", "screen", "interview", "offer"]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _backdate(job_id: int, job: dict[str, Any], now: datetime) -> None:
    """Give the job a realistic created date, applied/follow-up dates and stage history."""
    created = now - timedelta(days=job["_days_ago"])
    status = job["status"]
    # Stages passed through, ending at the current status (rejected/withdrawn exit early).
    exited_early = _STAGES[: len(job["_stage_days"])] + [status]
    path = _STAGES[: _STAGES.index(status) + 1] if status in _STAGES else exited_early
    with db.get_db() as conn:
        conn.execute("DELETE FROM status_history WHERE job_id = ?", (job_id,))
        at = created
        applied_at: datetime | None = None
        for i in range(1, len(path)):
            stay = job["_stage_days"][i - 1] if i - 1 < len(job["_stage_days"]) else 1
            at = at + timedelta(days=stay)
            if path[i] == "applied":
                applied_at = at
            conn.execute(
                "INSERT INTO status_history (job_id, from_status, to_status, changed_at) VALUES (?, ?, ?, ?)",
                (job_id, path[i - 1], path[i], _iso(at)),
            )
        if applied_at is None and "applied" in path[:-1]:
            applied_at = created + timedelta(days=job["_stage_days"][0] if job["_stage_days"] else 1)
        follow_up = (now + timedelta(days=job["_follow_up_in"])).date().isoformat() if job["_follow_up_in"] is not None else None
        conn.execute(
            "UPDATE jobs SET created_at = ?, updated_at = ?, applied_date = ?, follow_up_date = ? WHERE id = ?",
            (_iso(created), _iso(at), applied_at.date().isoformat() if applied_at else None, follow_up, job_id),
        )


def seed() -> tuple[int, int]:
    """Insert the demo jobs, skipping any whose URL already exists."""
    db.ensure_initialized()
    now = datetime.now(timezone.utc)
    added = skipped = 0
    for job in SAMPLE_JOBS:
        if db.job_exists_by_url(job["url"]):
            skipped += 1
            continue
        fields = {k: v for k, v in job.items() if not k.startswith("_") and v is not None}
        fields = _with_demo_intel(job["url"].removeprefix("https://demo.example/"), fields, now)
        job_id = db.create_job(source=DEMO_SOURCE, **fields)
        _backdate(job_id, job, now)
        added += 1
    print(f"Demo data: {added} added, {skipped} already present.")
    return added, skipped


def clear() -> int:
    """Remove every demo-seeded job."""
    db.ensure_initialized()
    with db.get_db() as conn:
        conn.execute("DELETE FROM activity_log WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)", (DEMO_SOURCE,))
        conn.execute("DELETE FROM status_history WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)", (DEMO_SOURCE,))
        cur = conn.execute("DELETE FROM jobs WHERE source = ?", (DEMO_SOURCE,))
        removed = cur.rowcount
    print(f"Removed {removed} demo job(s).")
    return removed


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Seed or clear demo jobs for exploring the UI.")
    parser.add_argument("--clear", action="store_true", help="remove demo jobs instead of adding them")
    args = parser.parse_args(argv)
    clear() if args.clear else seed()


if __name__ == "__main__":
    main()
