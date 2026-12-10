"""Populate the database with sample jobs for exploring the UI.

    python seed_demo.py           # add demo jobs (safe to re-run)
    python seed_demo.py --clear   # remove them again

These are obviously-fake roles at made-up companies, tagged with a `demo_seed`
source so they're easy to remove. Nothing here is real personal data. They come
with scores, matched/missing skills, pipeline stages and dated status changes so
every screen (dashboard, board, analytics, ATS check) has something to show
without an AI key.
"""
import argparse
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
