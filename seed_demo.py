"""Populate the database with sample jobs for exploring the UI.

    python seed_demo.py           # add demo jobs and sample documents (safe to re-run)
    python seed_demo.py --clear   # remove them again

These are obviously-fake roles at made-up companies, tagged with a `demo_seed`
source so they're easy to remove. Nothing here is real personal data. About 30
jobs at 16 companies come with full postings, scores, matched and missing
skills, role-fit analyses, pipeline stages with dated status changes and
follow-ups, so every screen (dashboard, board, analytics, ATS check) has
something to show without an AI key. Some jobs carry AI exposure estimates,
five companies carry made-up, sourced company intel (sources on the reserved
.example domain), and a few jobs further along the pipeline get interview prep
notes and sample documents in ``output/`` (a tailored résumé, a cover letter
and tailoring notes, built from the demo résumé in master_resume.example.json
with the app's own generators, no AI). An existing file is never overwritten.

The newer screens get records too, each passed through the validator the app
uses on a real AI reply: interview debriefs with feedback and lessons, a saved
career plan with progress, and gap recommendations (the last two only when the
database has none, and only while the demo jobs set the top gaps).
``demo_conversations()`` returns chat history for a recording browser.
"""
import argparse
import contextlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import db
from modules.ai_risk import level_for

DEMO_SOURCE = "demo_seed"
DEMO_RESUME_PATH = Path(__file__).resolve().parent / "master_resume.example.json"

_WEIGHTS = {"remote": 40, "role_fit": 30, "company": 20, "comp": 10}
_REMOTE_SCORE = {"remote": 100.0, "hybrid": 60.0, "onsite": 25.0, "unknown": 50.0}
_ARRANGEMENT = {
    "remote": "Fully remote within the listed region. The team meets in person twice a year.",
    "hybrid": "Hybrid: three days a week in the office, the rest from home.",
    "onsite": "On site five days a week.",
}

# Company paragraphs shared by every posting at that company (all made up).
_COMPANIES: dict[str, str] = {
    "Lumen Forge": "Lumen Forge builds testing and evaluation tools for teams that ship LLM features. Around 320 people work across the US and Canada.",
    "Wrenfield Payments": "Wrenfield Payments runs payment APIs for online marketplaces, handling around 10M requests a day for 6,000 businesses.",
    "Harbor AI": "Harbor AI runs a platform that executes long-running AI agents for enterprise teams, from data clean-up jobs to multi-day research tasks.",
    "Tamarack Cloud": "Tamarack Cloud offers managed Kubernetes and serverless hosting to mid-size software companies in North America and Europe.",
    "Lanternfish Security": "Lanternfish Security provides managed detection and response for cloud-native companies, watching more than 400,000 workloads.",
    "Bluebird Health": "Bluebird Health makes scheduling and care-coordination software used by 900 outpatient clinics.",
    "Lineweight": "Lineweight makes browser-based tools for illustrators and motion designers.",
    "Quantum Freight": "Quantum Freight is a digital freight broker that matches shippers with 30,000 carriers across North America.",
    "Orchard Systems": "Orchard Systems sells build, test and preview-environment tooling to engineering teams of 50 to 5,000 people.",
    "Granite Pay": "Granite Pay processes card payments for restaurants and shops, mostly through in-store terminals.",
    "Meridian Robotics": "Meridian Robotics builds autonomous mobile robots for warehouses and the software that coordinates them.",
    "Saltmarsh": "Saltmarsh provides messaging and notification APIs used by thousands of developers.",
    "Paperlane": "Paperlane is an early-stage startup that lets small firms send, sign and get paid for documents in one place.",
    "Cobalt Grid": "Cobalt Grid runs a trading and forecasting platform for renewable-energy producers in Europe and the US.",
    "Juniper & Sage": "Juniper & Sage connects 300 independent bookshops with one shared catalogue, online store and loyalty program.",
    "Tidewater Maps": "Tidewater Maps builds mapping, search and routing APIs for delivery and field-service companies.",
}


def _description(company: str, role: str, remote: str, do: list[str], need: list[str], nice: list[str],
                 salary: tuple[int, int] | None) -> str:
    """A full demo posting as simple HTML (the same tags a scraped page keeps)."""
    items = lambda xs: "".join(f"<li>{x}</li>" for x in xs)  # noqa: E731
    parts = [
        f"<p>{_COMPANIES[company]}</p>",
        f"<p>{role}</p>",
        f"<h3>What you'll do</h3><ul>{items(do)}</ul>",
        f"<h3>What we're looking for</h3><ul>{items(need)}</ul>",
    ]
    if nice:
        parts.append(f"<h3>Nice to have</h3><ul>{items(nice)}</ul>")
    if remote in _ARRANGEMENT:
        parts.append(f"<p><strong>Where you'll work:</strong> {_ARRANGEMENT[remote]}</p>")
    if salary:
        parts.append(f"<p><strong>Pay:</strong> the base salary range is ${salary[0]:,} to ${salary[1]:,}, "
                     "plus equity and benefits.</p>")
    parts.append(f"<p><em>Demo posting: made-up sample data from Spotlight. {company} is not a real company.</em></p>")
    return "".join(parts)


def _job(
    slug: str, title: str, company: str, location: str, remote: str, role_fit: float,
    matched: list[str], missing: list[str], *, role: str, do: list[str], need: list[str],
    nice: list[str] | None = None, why: str = "", title_alignment: str = "close", ai_relevance: str = "medium",
    status: str = "saved", salary: tuple[int, int] | None = None, company_score: float | None = None,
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
    rationale = why or (
        f"Demo analysis: strong overlap on {', '.join(matched[:3])}; "
        f"the main gaps are {', '.join(missing[:2]) or 'minor'}."
    )
    return {
        "title": title, "company": company, "url": f"https://demo.example/{slug}",
        "location": location, "remote_policy": remote,
        "description_raw": _description(company, role, remote, do, need, nice or [], salary),
        "requirements": matched[:3] + missing[:2], "tech_stack": matched[:5],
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
                "ai_relevance": ai_relevance, "title_alignment": title_alignment,
                "rationale": rationale,
            },
            "company": {"score": score_company, "weight": _WEIGHTS["company"]},
            "comp": {"score": round(score_comp, 1), "weight": _WEIGHTS["comp"]},
        },
        # Not database columns: consumed by seed() to backdate the job and its history.
        "_days_ago": days_ago, "_stage_days": stage_days or [], "_follow_up_in": follow_up_in,
    }


SAMPLE_JOBS: list[dict[str, Any]] = [
    # --- Lumen Forge (AI developer tools; company intel) ---
    _job("lumenforge/ai-devtools", "Staff Engineer, AI Developer Tools", "Lumen Forge", "Remote (US/Canada)", "remote", 91,
         ["Python", "TypeScript", "LLM integration", "Prompt engineering", "Kubernetes", "Model evaluation"],
         ["Evaluation harness design at scale"],
         role="You'll set the technical direction for the SDKs and CLI that engineers use to test LLM features before they ship.",
         do=["Design the next version of our Python and TypeScript SDKs with the product and research teams.",
             "Build the test runner that replays thousands of prompts against new model versions in minutes.",
             "Review designs across three teams and write the decision records that keep them consistent.",
             "Mentor senior engineers and help hire the next five."],
         need=["8+ years building developer-facing software, with at least 2 at staff level or equivalent scope.",
               "Strong Python and TypeScript; experience running services on Kubernetes.",
               "Hands-on experience shipping LLM features to production.",
               "Clear writing: you lead through design documents."],
         nice=["Open-source maintenance experience.", "Experience with model evaluation methods."],
         why=("Very strong fit. The posting asks for staff-level ownership of developer-facing Python and TypeScript tools, which "
              "matches the LLM gateway and the open-source replay tool on the résumé almost one to one. Kubernetes, prompt "
              "engineering and evaluation runs are all covered. The only gap is evaluation at the scale described here."),
         title_alignment="exact", ai_relevance="high", salary=(220_000, 280_000), days_ago=2),
    _job("lumenforge/eval-platform", "Senior Backend Engineer, Evaluation Platform", "Lumen Forge", "Remote (US/Canada)", "remote", 86,
         ["Python", "FastAPI", "PostgreSQL", "Kafka", "Model evaluation", "LLM integration"],
         ["ClickHouse"],
         role="Own the services that store and compare millions of evaluation results a day for Trace, our evaluation dashboard.",
         do=["Build the ingestion path for evaluation results, from the SDK to storage.",
             "Design APIs that let customers compare model versions across thousands of test cases.",
             "Keep the platform fast and affordable as usage grows ten times this year.",
             "Join the on-call rotation one week in six."],
         need=["5+ years building backend services in Python.", "Experience with PostgreSQL and an event stream such as Kafka.",
               "You have shipped or operated an LLM feature.", "Comfort owning services in production."],
         nice=["ClickHouse or another columnar store.", "Experience with experiment or evaluation tooling."],
         why=("Strong fit. Event ingestion with Kafka, FastAPI services and the LLM gateway's evaluation runs map directly onto "
              "this platform. Columnar storage (ClickHouse) is the one named tool missing from the résumé."),
         title_alignment="close", ai_relevance="high", status="interview", salary=(185_000, 225_000),
         days_ago=19, stage_days=[2, 6, 10], follow_up_in=2),
    _job("lumenforge/eng-manager", "Engineering Manager, Developer Platform", "Lumen Forge", "Remote (US/Canada)", "remote", 68,
         ["Mentoring", "System design", "Kubernetes", "Python"], ["People management", "Hiring at scale"],
         role="Lead the seven-person team that runs Lumen Forge's internal developer platform: CI, preview environments and release tooling.",
         do=["Run weekly one-to-ones, give feedback and grow engineers' careers.",
             "Set the quarterly roadmap with product and the other platform leads.",
             "Hire three engineers in the next six months.",
             "Stay close enough to the code to review designs."],
         need=["2+ years managing engineers, or a tech lead ready to move into management.",
               "A background in platform or infrastructure engineering.", "Experience with Kubernetes and CI/CD.",
               "A habit of written communication across time zones."],
         why=("Good fit on the platform side, weaker on management. The candidate leads a team of 8 and has mentored 6 engineers, "
              "but has no formal people-management title; the posting prefers 2+ years of it."),
         title_alignment="adjacent", ai_relevance="medium", status="applied", salary=(210_000, 250_000),
         days_ago=6, stage_days=[5], follow_up_in=6),
    # --- Wrenfield Payments (payments; company intel) ---
    _job("wrenfield/backend-1", "Senior Backend Engineer", "Wrenfield Payments", "Remote (US)", "remote", 88,
         ["Python", "FastAPI", "PostgreSQL", "AWS", "Kafka", "Incident response"], ["Card network certification"],
         role="Own the core payment services behind 10M daily requests, from authorization to settlement.",
         do=["Build and run the services that move money for 6,000 businesses.",
             "Improve reliability and latency of the authorization path.",
             "Work with risk and finance on reconciliation and reporting.",
             "Take part in an on-call rotation with clear runbooks."],
         need=["5+ years building backend services in Python or Go.", "Payments, ledger or other money-moving experience.",
               "PostgreSQL and Kafka in production.", "Calm, methodical incident handling."],
         nice=["Card network certification experience."],
         why=("Very strong fit. The payments API, the idempotent ledger and the on-call work at Marigold Commerce cover nearly "
              "every requirement. Card network certification is the only domain item not on the résumé."),
         title_alignment="exact", ai_relevance="low", salary=(190_000, 240_000), days_ago=9),
    _job("wrenfield/ledger", "Staff Engineer, Ledger", "Wrenfield Payments", "Chicago, IL", "hybrid", 84,
         ["Python", "PostgreSQL", "Kafka", "System design", "Mentoring"], ["Double-entry accounting at scale"],
         role="Lead the redesign of the ledger that records every cent Wrenfield Payments moves.",
         do=["Design the next ledger with finance, risk and the payments teams.",
             "Plan and run a migration with no downtime and no lost entries.",
             "Set standards for correctness testing across payments.",
             "Mentor the four engineers on the ledger team."],
         need=["8+ years of backend engineering with ownership of financial correctness.",
               "Deep PostgreSQL experience.", "Experience leading a large migration."],
         why=("Strong fit. The reconciliation service that cut payout errors to 0.02% and the monolith migration are exactly "
              "the experience asked for. The posting expects double-entry accounting at a larger scale than the résumé shows."),
         title_alignment="exact", ai_relevance="low", status="screen", salary=(225_000, 275_000),
         days_ago=14, stage_days=[3, 5], follow_up_in=1),
    # --- Harbor AI (agent infrastructure; company intel) ---
    _job("harbor/agent-platform", "Senior Software Engineer, Agent Platform", "Harbor AI", "New York, NY", "hybrid", 84,
         ["Python", "Go", "LLM integration", "Docker", "AWS", "Kubernetes"], ["Rust", "Agent evaluation"],
         role="Run the platform that executes long-running AI agents, with durable checkpoints and strict isolation between customers.",
         do=["Build the scheduler and checkpoint store that keep agents running for days.",
             "Isolate customer workloads on Kubernetes.",
             "Add tracing so customers can see what their agents did and why.",
             "Share on-call for the agent runtime."],
         need=["5+ years building distributed systems in Go, Python or Rust.", "Container and Kubernetes experience.",
               "Experience with LLM APIs in production."],
         nice=["Rust.", "Experience evaluating agent behavior."],
         why=("Strong fit. The multi-tenant Go job scheduler is close to Harbor's agent runtime, and the LLM gateway covers the "
              "model-facing side. Rust and agent evaluation are gaps worth preparing for."),
         title_alignment="exact", ai_relevance="high", status="interview", salary=(205_000, 255_000),
         days_ago=24, stage_days=[3, 7, 10], follow_up_in=0),
    _job("harbor/platform-reliability", "Platform Reliability Engineer", "Harbor AI", "Remote (US)", "remote", 69,
         ["Kubernetes", "Terraform", "AWS", "Incident response", "Go"], ["GPU scheduling"],
         role="Keep Harbor's agent runtime and model gateways reliable as customer usage triples.",
         do=["Own service-level objectives and error budgets for the runtime.",
             "Automate capacity planning across regions.", "Lead incident reviews and follow-ups."],
         need=["Experience running Kubernetes at scale.", "Terraform and AWS.", "Strong incident command."],
         nice=["GPU scheduling or inference serving."],
         title_alignment="close", ai_relevance="medium", days_ago=5),
    # --- Tamarack Cloud (cloud infrastructure; company intel) ---
    _job("tamarack/staff-platform", "Staff Software Engineer, Platform", "Tamarack Cloud", "San Francisco, CA", "hybrid", 81,
         ["Go", "Kubernetes", "Terraform", "AWS", "Mentoring", "System design"], ["Rust", "Multi-tenant networking"],
         role="Lead platform architecture for multi-tenant infrastructure that hosts 12,000 customer clusters.",
         do=["Set the architecture for the control plane that provisions customer clusters.",
             "Lead design reviews across four platform teams.",
             "Drive cost and reliability work with clear metrics.",
             "Coach senior engineers toward staff scope."],
         need=["10 years of software engineering, 3 in platform or infrastructure roles.", "Go and Kubernetes in depth.",
               "Terraform and AWS.", "Experience leading across teams without direct reports."],
         nice=["Rust.", "Multi-tenant networking (CNI, service mesh)."],
         why=("Strong fit. Staff platform scope, Go, Kubernetes and Terraform all match the Fernhill Analytics role, and the "
              "$1.2M cost work speaks to the cost focus. Multi-tenant networking is the main gap."),
         title_alignment="exact", ai_relevance="low", status="applied", salary=(210_000, 265_000),
         days_ago=16, stage_days=[5], follow_up_in=-1),
    _job("tamarack/sre", "Senior Site Reliability Engineer", "Tamarack Cloud", "Seattle, WA", "hybrid", 66,
         ["Kubernetes", "Terraform", "AWS", "Incident response"], ["Linux kernel tuning", "eBPF", "On-call leadership at scale"],
         role="Keep the hosting platform available for thousands of customer clusters.",
         do=["Run the incident process and lead reviews.", "Build automation that removes toil from on-call.",
             "Tune the fleet's kernels and networking for performance."],
         need=["5+ years in SRE or production engineering.", "Linux internals and networking.", "Kubernetes and Terraform."],
         title_alignment="adjacent", ai_relevance="low", status="rejected", salary=(175_000, 215_000),
         days_ago=30, stage_days=[4, 9, 11]),
    # --- Lanternfish Security (cybersecurity) ---
    _job("lanternfish/seceng", "Security Engineer, Detection & Response", "Lanternfish Security", "Remote", "remote", 78,
         ["Python", "Kubernetes", "AWS", "Incident response"], ["SIEM tuning", "Threat hunting"],
         role="Build detections and run incident response for a cloud-native fleet of 400,000 workloads.",
         do=["Write and tune detections for cloud and container threats.", "Lead customer incidents from first alert to report.",
             "Automate triage with Python.", "Share findings in short write-ups."],
         need=["3+ years in detection, incident response or a security-focused engineering role.",
               "Python for automation.", "AWS and Kubernetes internals."],
         nice=["SIEM tuning.", "Threat hunting experience."],
         why=("Mid-to-strong fit. Incident command, Python and cloud depth carry over well, but the posting centers on security "
              "detections and threat hunting, which the résumé does not show."),
         title_alignment="adjacent", ai_relevance="medium", status="screen", salary=(175_000, 215_000), company_score=68,
         days_ago=21, stage_days=[4, 8], follow_up_in=2),
    _job("lanternfish/threat-intel-backend", "Senior Backend Engineer, Threat Intelligence", "Lanternfish Security", "Remote", "remote", 66,
         ["Python", "Kafka", "Elasticsearch", "PostgreSQL"], ["Threat intelligence feeds"],
         role="Build the pipeline that turns millions of threat signals a day into intelligence analysts can act on.",
         do=["Build streaming enrichment with Kafka and Python.", "Design search over billions of indicators.",
             "Work closely with security analysts."],
         need=["5+ years of backend engineering.", "Kafka and Elasticsearch or similar.", "Python."],
         title_alignment="close", ai_relevance="medium", salary=(170_000, 210_000), company_score=68, days_ago=4),
    # --- Bluebird Health (healthcare) ---
    _job("bluebird/eng-manager", "Engineering Manager", "Bluebird Health", "Seattle, WA", "hybrid", 74,
         ["Mentoring", "Python", "React", "Code review", "System design"], ["People management", "Healthcare compliance"],
         role="Lead a team of six across web and data for the clinic scheduling product.",
         do=["Manage and grow six engineers.", "Own delivery of the scheduling roadmap with product.",
             "Keep the team's systems compliant and auditable.", "Hire two engineers this year."],
         need=["2+ years managing engineers.", "A background in web or backend engineering.",
               "Experience with regulated data (HIPAA or similar)."],
         why=("Good fit. Mentoring, design reviews and HIPAA-compliant scheduling APIs from Riverbend Health are relevant, "
              "but formal people management is the main gap."),
         title_alignment="adjacent", ai_relevance="low", status="interview", salary=(200_000, 250_000), company_score=75,
         days_ago=33, stage_days=[3, 7, 9], follow_up_in=4),
    _job("bluebird/data-engineer", "Senior Data Engineer", "Bluebird Health", "Seattle, WA", "onsite", 52,
         ["Python", "SQL", "PostgreSQL"], ["Spark", "Airflow", "dbt", "Snowflake"],
         role="Build the data warehouse that clinics use for reporting and the models that predict no-shows.",
         do=["Build batch pipelines with Airflow and dbt.", "Model data in Snowflake for reporting.",
             "Work with data scientists on the no-show model."],
         need=["4+ years of data engineering.", "Spark, Airflow and dbt.", "Strong SQL."],
         why=("Weak fit. SQL and Python transfer, but the role is built on a batch data stack (Spark, Airflow, dbt, Snowflake) "
              "that the résumé does not cover."),
         title_alignment="weak", ai_relevance="low", salary=(150_000, 180_000), company_score=75, days_ago=12),
    # --- Lineweight (creative software) ---
    _job("lineweight/frontend", "Frontend Engineer", "Lineweight", "Austin, TX", "onsite", 57,
         ["React", "TypeScript"], ["Design systems", "WebGL", "Canvas performance"],
         role="Ship polished React experiences for illustrators and motion designers.",
         do=["Build editor features in React and TypeScript.", "Profile and speed up rendering.",
             "Work side by side with designers."],
         need=["3+ years of frontend engineering.", "React and TypeScript.", "An eye for detail."],
         nice=["WebGL.", "A design system you helped build."],
         why=("Mid fit. React and TypeScript are on the résumé, but frontend is a small part of the candidate's experience and "
              "the posting's graphics work (WebGL, canvas performance) is new territory."),
         title_alignment="adjacent", ai_relevance="low", salary=(140_000, 175_000), company_score=55, days_ago=6),
    # --- Quantum Freight (logistics) ---
    _job("quantum/data-platform", "Data Platform Engineer", "Quantum Freight", "Remote (US)", "remote", 64,
         ["Python", "Kafka", "AWS"], ["Spark", "Airflow", "dbt"],
         role="Own the batch and streaming data platform for freight matching.",
         do=["Run Kafka and the stream processors on top of it.", "Build batch jobs for pricing models.",
             "Keep data quality high with tests and alerts."],
         need=["Kafka in production.", "Spark or another batch engine.", "Python."],
         title_alignment="close", ai_relevance="low", status="rejected", salary=(180_000, 225_000), company_score=60,
         days_ago=34, stage_days=[4, 10]),
    _job("quantum/routing", "Senior Backend Engineer, Routing", "Quantum Freight", "Remote (US)", "remote", 80,
         ["Python", "Go", "Kafka", "PostgreSQL", "AWS"], ["Optimization solvers"],
         role="Build the services that price and route 40,000 loads a week.",
         do=["Speed up the pricing and routing services.", "Stream carrier positions through Kafka.",
             "Run experiments on pricing changes with the data team."],
         need=["5+ years of backend engineering in Python or Go.", "Kafka and PostgreSQL.", "Logistics experience is a plus."],
         nice=["Optimization solvers (OR-Tools or similar)."],
         why=("Strong fit. The route-pricing rewrite and the Go and Kafka tracking pipeline at Tallgrass Logistics are directly "
              "relevant. Optimization solvers are the gap."),
         title_alignment="exact", ai_relevance="low", status="applied", salary=(175_000, 215_000), company_score=60,
         days_ago=7, stage_days=[2], follow_up_in=5),
    # --- Orchard Systems (developer tooling) ---
    _job("orchard/devex", "Developer Experience Engineer", "Orchard Systems", "Portland, OR", "hybrid", 73,
         ["TypeScript", "Node.js", "Docker", "Mentoring", "GitHub Actions"], ["Bazel"],
         role="Make builds, tests and local development fast for 200 engineers.",
         do=["Cut build and test times.", "Improve local development and preview environments.",
             "Measure developer experience and act on it."],
         need=["Experience improving CI/CD for a large team.", "TypeScript and Node.js.", "Docker."],
         nice=["Bazel."],
         title_alignment="close", ai_relevance="medium", salary=(170_000, 210_000), company_score=73, days_ago=8),
    _job("orchard/build-systems", "Staff Engineer, Build Systems", "Orchard Systems", "Portland, OR", "hybrid", 68,
         ["Go", "GitHub Actions", "Docker", "System design"], ["Bazel", "Remote build execution"],
         role="Lead the build system that compiles and tests customer monorepos in the cloud.",
         do=["Design remote build execution.", "Lead a team of five.", "Work with large customers on adoption."],
         need=["Deep build-system experience (Bazel, Buck or similar).", "Go.", "Staff-level scope."],
         title_alignment="close", ai_relevance="medium", status="withdrawn", salary=(215_000, 255_000), company_score=73,
         days_ago=28, stage_days=[4, 6, 8]),
    # --- Granite Pay (card processing) ---
    _job("granite/sre", "Site Reliability Engineer", "Granite Pay", "Chicago, IL", "onsite", 51,
         ["Kubernetes", "AWS", "Terraform"], ["Large-scale distributed systems", "On-call leadership", "Rust"],
         role="Keep a card-processing platform at four nines.",
         do=["Run the production platform.", "Automate failover.", "Join a weekly on-call rotation."],
         need=["Kubernetes, AWS and Terraform.", "Experience with payment or other critical systems."],
         title_alignment="adjacent", ai_relevance="low", salary=(160_000, 195_000), company_score=58, days_ago=14),
    _job("granite/disputes", "Backend Engineer, Disputes", "Granite Pay", "Chicago, IL", "onsite", 44,
         ["Python", "PostgreSQL", "Django"], ["Java", "Card network rules"],
         role="Build the tools merchants use to answer chargebacks.",
         do=["Build dispute workflows.", "Integrate card network APIs.", "Improve win rates with better evidence."],
         need=["3+ years of backend engineering, Java preferred.", "Payments experience."],
         title_alignment="weak", ai_relevance="low", salary=(135_000, 165_000), company_score=58, days_ago=3),
    # --- Meridian Robotics (robotics; company intel) ---
    _job("meridian/internal-tools", "Staff Engineer, Internal Tools", "Meridian Robotics", "Remote (US)", "remote", 82,
         ["Python", "React", "PostgreSQL", "LLM integration", "Mentoring"], ["Robotics domain"],
         role="Build the internal tools a robotics fleet team relies on every day, from deployment dashboards to an AI assistant for field technicians.",
         do=["Lead a team of four building fleet operations tools.", "Ship an assistant that answers technicians' questions from the manuals.",
             "Set standards for internal tool quality."],
         need=["8+ years of software engineering.", "Python and React.", "Experience building tools for operations teams.",
               "LLM features in production."],
         why=("Strong fit. Full-stack Python and React, the LLM gateway and mentoring all match; the candidate has no robotics "
              "background, which the posting calls a plus rather than a requirement."),
         title_alignment="exact", ai_relevance="high", status="offer", salary=(215_000, 260_000),
         days_ago=41, stage_days=[3, 6, 8, 21]),
    _job("meridian/fleet-data", "Senior Software Engineer, Fleet Data", "Meridian Robotics", "Pittsburgh, PA", "onsite", 63,
         ["Python", "Kafka", "PostgreSQL"], ["ROS", "Time-series databases", "C++"],
         role="Collect and analyze telemetry from 5,000 robots.",
         do=["Build telemetry ingestion.", "Store and query time-series data.", "Work with robotics engineers on diagnostics."],
         need=["Python and C++.", "Streaming systems.", "ROS experience is a plus."],
         title_alignment="close", ai_relevance="low", status="rejected", salary=(165_000, 200_000),
         days_ago=38, stage_days=[3, 6, 7, 7]),
    # --- Saltmarsh (communications APIs; company intel) ---
    _job("saltmarsh/api-platform", "Senior Engineer, API Platform", "Saltmarsh", "Remote", "remote", 86,
         ["Go", "Python", "Kafka", "AWS", "Code review", "gRPC"], ["API gateway design at scale"],
         role="Design the public API used by thousands of developers to send 2 billion messages a month.",
         do=["Design new endpoints and versioning rules.", "Improve the gateway's latency and reliability.",
             "Write the docs developers read first."],
         need=["5+ years of backend engineering in Go or Python.", "Public API design.", "Kafka and AWS."],
         why=("Strong fit. Go, Kafka and the public payments API cover the core; technical writing is a plus here. API gateway "
              "design at this scale is the gap."),
         title_alignment="exact", ai_relevance="medium", salary=(195_000, 245_000), days_ago=1),
    _job("saltmarsh/eng-manager-api", "Engineering Manager, API", "Saltmarsh", "Remote", "remote", 67,
         ["Mentoring", "Go", "System design", "Incident response"], ["People management"],
         role="Lead the team that owns Saltmarsh's public API and gateway.",
         do=["Manage six engineers.", "Own the API roadmap with product.", "Run the team's incident reviews."],
         need=["Management experience.", "An API or platform background."],
         title_alignment="adjacent", ai_relevance="medium", status="applied",
         days_ago=4, stage_days=[2], follow_up_in=9),
    # --- Paperlane (document SaaS) ---
    _job("paperlane/billing", "Backend Engineer, Billing", "Paperlane", "Remote (US)", "remote", 72,
         ["Python", "PostgreSQL", "FastAPI", "Code review"], ["Revenue recognition", "Tax engines"],
         role="Own invoicing and subscription billing for a document startup.",
         do=["Build subscription and usage billing.", "Integrate tax calculation.", "Work with finance on reporting."],
         need=["3+ years of backend engineering in Python.", "Billing or payments experience."],
         why="Good fit on billing and payments; the posting is more junior than the candidate's last two roles.",
         title_alignment="adjacent", ai_relevance="medium", status="applied", salary=(165_000, 200_000), company_score=62,
         days_ago=12, stage_days=[9], follow_up_in=5),
    # --- Cobalt Grid (energy trading) ---
    _job("cobalt/principal-sre", "Principal Engineer, Reliability", "Cobalt Grid", "Remote (EU/US)", "remote", 69,
         ["Kubernetes", "Terraform", "AWS", "Go"], ["Large-scale distributed systems", "Capacity planning"],
         role="Set the reliability strategy for an energy-trading platform.",
         do=["Define reliability goals with the trading desks.", "Lead capacity planning.", "Coach teams on resilient design."],
         need=["12+ years of experience.", "Reliability leadership.", "Kubernetes."],
         title_alignment="close", ai_relevance="low", salary=(230_000, 290_000), company_score=70, days_ago=11),
    _job("cobalt/platform", "Senior Platform Engineer", "Cobalt Grid", "Remote (EU/US)", "remote", 78,
         ["Kubernetes", "Terraform", "Python", "AWS", "GitHub Actions"], ["Azure"],
         role="Build the internal platform the forecasting and trading teams deploy to.",
         do=["Run Kubernetes clusters in two clouds.", "Build golden paths for new services.", "Automate compliance checks."],
         need=["Kubernetes and Terraform.", "Python.", "CI/CD."],
         nice=["Azure."],
         title_alignment="close", ai_relevance="low", status="offer", salary=(180_000, 215_000), company_score=70,
         days_ago=29, stage_days=[2, 5, 6, 8]),
    # --- Juniper & Sage (retail) ---
    _job("junipersage/fullstack", "Senior Full-Stack Engineer", "Juniper & Sage", "Denver, CO", "unknown", 65,
         ["TypeScript", "React", "Node.js", "PostgreSQL"], ["GraphQL"],
         role="Build the customer portal for an independent bookshop network.",
         do=["Build the shared online store.", "Improve search and recommendations.", "Help shops onboard."],
         need=["Full-stack TypeScript.", "PostgreSQL."], title_alignment="close", ai_relevance="low", days_ago=5),
    _job("junipersage/platform-lead", "Engineering Lead, Platform", "Juniper & Sage", "Denver, CO", "unknown", 62,
         ["AWS", "Terraform", "Mentoring", "Python"], ["Shopify"],
         role="Be the first platform hire and set up how a ten-person team builds and ships.",
         do=["Own AWS and deployments.", "Set up observability.", "Mentor the team."],
         need=["Platform or DevOps experience.", "Willingness to be hands-on."], title_alignment="adjacent", ai_relevance="low",
         salary=(150_000, 180_000), days_ago=2),
    # --- Tidewater Maps (mapping) ---
    _job("tidewater/ml-search", "Machine Learning Engineer, Search", "Tidewater Maps", "Boston, MA", "unknown", 46,
         ["Python", "Docker", "RAG pipelines"], ["Reinforcement learning", "Vector search", "PyTorch"],
         role="Improve ranking and retrieval for a mapping product.",
         do=["Train ranking models.", "Run search-quality experiments.", "Ship models to production."],
         need=["PyTorch.", "Search or ranking experience."], title_alignment="weak", ai_relevance="high",
         salary=(185_000, 235_000), days_ago=7),
    _job("tidewater/geocoding", "Senior Backend Engineer, Geocoding", "Tidewater Maps", "Boston, MA", "hybrid", 75,
         ["Go", "PostgreSQL", "Elasticsearch", "Kubernetes"], ["PostGIS"],
         role="Make address search fast and accurate for 50 countries.",
         do=["Build the geocoding API in Go.", "Tune search relevance with Elasticsearch.", "Scale to 3x traffic."],
         need=["Go.", "Search systems.", "PostgreSQL."], nice=["PostGIS."],
         title_alignment="close", ai_relevance="low", status="screen", salary=(170_000, 205_000), company_score=64,
         days_ago=9, stage_days=[3, 4], follow_up_in=3),
]

# Sample AI-exposure estimates (made up, like the jobs) for some of the jobs, so
# the job page, the dashboard and the analytics panel have something to show.
# slug -> (likelihood, reasons, what would lower the risk).
_DEMO_AI_RISK: dict[str, tuple[int, list[str], str]] = {
    "wrenfield/backend-1": (
        38,
        ["Routine service code and tests are work that current AI already drafts well.",
         "Owning payment correctness, incidents and design trade-offs needs accountable human judgment."],
        "Lean into system design and on-call ownership rather than ticket-sized coding.",
    ),
    "tamarack/staff-platform": (
        24,
        ["Leading architecture across teams depends on trust, negotiation and context that is not written down.",
         "Infrastructure templates and reviews can be partly automated, but the decisions stay with the lead."],
        "Keep the role centered on cross-team direction and mentoring.",
    ),
    "lanternfish/seceng": (
        31,
        ["Writing and tuning detections is increasingly assisted by AI.",
         "Running an incident means judgment under pressure and coordinating people.",
         "Attackers adapt, so the work keeps changing."],
        "Own incident command and adversary research, not only rule writing.",
    ),
    "bluebird/eng-manager": (
        15,
        ["Managing six people is relationship work: hiring, feedback and conflict.",
         "Status reporting and planning documents are easy to automate, but they are a small part of the role."],
        "Spend the time on people and priorities; let tools draft the reports.",
    ),
    "lineweight/frontend": (
        62,
        ["Building standard React screens from a design is work AI tools already do quickly.",
         "Polish for creative tools needs taste and close work with designers, which is harder to automate."],
        "Move toward interaction design and performance work that needs a human eye.",
    ),
    "lumenforge/ai-devtools": (
        35,
        ["Much of the glue code around model calls can be generated.",
         "Deciding what is safe to ship and how to evaluate it is judgment the posting puts on this role."],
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
         "Designing a public API is a long-lived commitment to thousands of developers and needs human judgment."],
        "Focus on API design and developer relationships.",
    ),
    "harbor/agent-platform": (
        29,
        ["Running other people's agents safely is new work with few patterns for tools to copy.",
         "Isolation and recovery design carry customer trust and need an accountable engineer."],
        "Stay on the reliability and isolation side rather than feature glue code.",
    ),
    "meridian/internal-tools": (
        48,
        ["Internal dashboards and forms are among the easiest software for AI tools to generate.",
         "Leading the team and deciding what technicians actually need is human work."],
        "Spend more time with the operations teams and less on routine screens.",
    ),
    "granite/disputes": (
        74,
        ["Dispute workflows follow fixed card network rules that are easy to encode and test.",
         "Evidence gathering for chargebacks is already being automated across the industry."],
        "Move toward fraud strategy or merchant-facing work.",
    ),
    "lumenforge/eng-manager": (
        18,
        ["Hiring, coaching and unblocking a team of eight is people work that tools do not do.",
         "Planning documents and status updates are easy to draft with AI, but they are a small part of the job."],
        "Keep the time on people and priorities, and let tools draft the reports.",
    ),
    "lanternfish/threat-intel-backend": (
        39,
        ["Parsing and enriching threat feeds is repetitive pipeline work that AI tools already help write.",
         "Deciding which signals are trustworthy, and why, needs analysts and engineers who know the adversaries."],
        "Own the data quality and scoring decisions rather than the feed connectors.",
    ),
    "bluebird/data-engineer": (
        57,
        ["Standard pipelines and SQL transformations are increasingly generated from a description.",
         "Health data adds privacy and audit rules where an accountable engineer has to sign off."],
        "Lean into data governance and the privacy side of the platform.",
    ),
    "quantum/data-platform": (
        52,
        ["Batch jobs and warehouse models follow well-known patterns that tools can write and test.",
         "Choosing what to store and how long, under cost limits, is a judgment call for the team."],
        "Move toward platform ownership and cost decisions.",
    ),
    "junipersage/fullstack": (
        64,
        ["Product screens and CRUD endpoints are work AI tools build quickly from a short description.",
         "Shaping a feature with customers and designers is still human work."],
        "Spend more time on product discovery and the hard parts of the user experience.",
    ),
    "quantum/routing": (
        44,
        ["Pricing and routing code is well specified and testable.",
         "Choosing trade-offs between cost, speed and carrier relationships needs judgment."],
        "Own the experiments and the business decisions they inform.",
    ),
}
for _sample in SAMPLE_JOBS:
    _risk = _DEMO_AI_RISK.get(_sample["url"].removeprefix("https://demo.example/"))
    if _risk:
        _sample["ai_risk"] = {
            "level": level_for(_risk[0]), "likelihood": _risk[0], "reasons": _risk[1], "mitigation": _risk[2],
        }

# Sample company intel (made up, like the jobs and companies) for five demo
# companies, so the Company intel tab shows sources, competitors that are also
# in the demo pipeline, news, signals and interview notes. Every source is on
# the reserved .example domain and marked "(demo)"; every summary says it is
# made up. company -> (days since the lookup, column fields, v2 record without
# version/basis/updated_at). Every job at that company gets it. The record must
# pass company_intel's validator unchanged (checked when seeding).
_D = "demo.example"


def _src(title: str, host: str, path: str, when: str | None = None) -> dict[str, Any]:
    src: dict[str, Any] = {"title": f"{title} (demo)", "domain": f"{host}.{_D}", "url": f"https://{host}.{_D}/{path}"}
    if when:
        src["date"] = when
    return src


_DEMO_INTEL: dict[str, tuple[int, dict[str, Any], dict[str, Any]]] = {
    "Lumen Forge": (2, {"company_glassdoor_rating": 4.2, "company_headcount_trend": "growing",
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
    "Wrenfield Payments": (5, {"company_glassdoor_rating": 3.6, "company_headcount_trend": "stable",
                           "company_recent_layoffs": True}, {
        "sources": [
            _src("Wrenfield Payments company profile", "companies", "wrenfield-payments"),
            _src("Wrenfield Payments trims operations as it automates support", "news", "wrenfield-payments-restructure", "2026-06-12"),
            _src("Wrenfield Payments employee reviews", "reviews", "wrenfield-payments", "2026-10-20"),
            _src("Payments infrastructure: who competes with Wrenfield Payments", "analysis", "payments-infra", "2026-08-30"),
            _src("Wrenfield Payments names a new CFO", "news", "wrenfield-payments-cfo", "2026-10-28"),
            _src("Interviewing at Wrenfield Payments", "careers", "wrenfield-payments/interviews"),
        ],
        "company_summary": ("Demo data, made up: Wrenfield Payments runs payment APIs for online marketplaces. About "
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
            {"headline": "Wrenfield Payments names a new CFO as IPO talk grows", "date": "2026-10-28",
             "sentiment": "neutral", "source": 4},
            {"headline": "Wrenfield Payments ranked among the top payment APIs by volume", "date": "2026-08-30",
             "sentiment": "positive", "source": 3},
            {"headline": "Wrenfield Payments cuts 60 operations roles as support is automated", "date": "2026-06-12",
             "sentiment": "negative", "source": 1},
        ],
        "risk_flags": [
            {"text": "Layoffs in operations in June 2026.", "source": 1},
            {"text": "IPO preparation may bring a hiring freeze or a reorganization.", "source": 4},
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
    "Harbor AI": (1, {"company_glassdoor_rating": 3.9, "company_headcount_trend": "growing",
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
    "Tamarack Cloud": (3, {"company_glassdoor_rating": 4.0, "company_headcount_trend": "stable",
                       "company_recent_layoffs": False}, {
        "sources": [
            _src("Tamarack Cloud company profile", "companies", "tamarack-cloud"),
            _src("Tamarack Cloud passes 12,000 managed clusters", "news", "tamarack-cloud-12000-clusters", "2026-10-14"),
            _src("Tamarack Cloud employee reviews", "reviews", "tamarack-cloud", "2026-11-09"),
            _src("Managed Kubernetes providers compared", "analysis", "managed-kubernetes", "2026-09-01"),
            _src("Tamarack Cloud engineering interviews", "careers", "tamarack-cloud/interviews"),
            _src("Tamarack Cloud opens a Frankfurt region", "news", "tamarack-cloud-frankfurt", "2026-07-20"),
        ],
        "company_summary": ("Demo data, made up: Tamarack Cloud offers managed Kubernetes and serverless hosting to mid-size "
                            "software companies. About 1,400 people, profitable, offices in San Francisco and Seattle."),
        "summary_sources": [0, 1],
        "employee_count": "about 1,400", "funding_stage": "Late-stage private",
        "recent_funding": "No new funding since 2024; profitable", "headquarters": "San Francisco, United States",
        "industry": "Cloud infrastructure", "founded_year": 2013,
        "culture_notes": "Reviewers mention strong technical peers and sensible on-call; some say decisions are slow.",
        "fact_sources": {"employee_count": 0, "funding_stage": 0, "recent_funding": 0, "headquarters": 0,
                         "industry": 0, "founded_year": 0, "culture_notes": 2, "glassdoor_rating": 2},
        "competitors": [
            {"name": "Stratus Works", "comparison": "Larger and public; broader cloud offering with less Kubernetes focus.", "source": 3},
            {"name": "Nimbusly", "comparison": "Smaller, Series B; serverless only.", "source": 3},
            {"name": "Orchard Systems", "comparison": "Sells preview environments that run on providers like Tamarack Cloud.", "source": 3},
        ],
        "recent_news": [
            {"headline": "Tamarack Cloud passes 12,000 managed clusters", "date": "2026-10-14", "sentiment": "positive", "source": 1},
            {"headline": "Tamarack Cloud opens a Frankfurt region for EU customers", "date": "2026-07-20",
             "sentiment": "positive", "source": 5},
        ],
        "risk_flags": [{"text": "Reviewers describe slow decision-making in platform architecture.", "source": 2}],
        "signals": {
            "hiring": {"trend": "steady", "evidence": "Platform roles open in San Francisco and Seattle; few elsewhere.",
                       "source": 4},
            "launches": [{"text": "Frankfurt region for EU data residency.", "date": "2026-07", "source": 5}],
        },
        "interview": {
            "values": [{"text": "Boring technology, carefully run.", "source": 4}],
            "process": {"text": "Recruiter screen, a systems design interview, a coding interview in Go, then a cross-team panel.",
                        "source": 4},
            "questions": [
                {"text": "What limits the control plane as clusters grow past 12,000?", "source": 1},
                {"text": "How are architecture decisions made across the four platform teams?", "source": 2},
                {"text": "What did the Frankfurt launch change for multi-tenant networking?", "source": 5},
            ],
        },
    }),
    "Meridian Robotics": (4, {"company_glassdoor_rating": 4.3, "company_headcount_trend": "growing",
                              "company_recent_layoffs": False}, {
        "sources": [
            _src("Meridian Robotics company profile", "companies", "meridian-robotics"),
            _src("Meridian Robotics raises Series D to expand its warehouse fleet", "news", "meridian-series-d", "2026-08-05"),
            _src("Meridian Robotics employee reviews", "reviews", "meridian-robotics", "2026-11-12"),
            _src("Warehouse robotics vendors compared", "analysis", "warehouse-robotics", "2026-09-22"),
            _src("Meridian Robotics careers", "careers", "meridian-robotics"),
        ],
        "company_summary": ("Demo data, made up: Meridian Robotics builds autonomous mobile robots for warehouses and "
                            "the software that runs them. About 600 people, Series D, 5,000 robots in the field."),
        "summary_sources": [0, 1],
        "employee_count": "about 600", "funding_stage": "Series D",
        "recent_funding": "$120M Series D in August 2026", "headquarters": "Pittsburgh, United States",
        "industry": "Warehouse robotics", "founded_year": 2017,
        "culture_notes": "Reviewers praise the mission and hands-on hardware access; field deployments can mean travel.",
        "fact_sources": {"employee_count": 0, "funding_stage": 1, "recent_funding": 1, "headquarters": 0,
                         "industry": 0, "founded_year": 0, "culture_notes": 2, "glassdoor_rating": 2},
        "competitors": [
            {"name": "Brightfield Automation", "comparison": "Larger; fixed conveyor systems rather than mobile robots.", "source": 3},
            {"name": "Sprocket Dynamics", "comparison": "Smaller, Series B; robots for retail back rooms.", "source": 3},
        ],
        "recent_news": [
            {"headline": "Analysts rank Meridian Robotics first for fleet uptime", "date": "2026-09-22",
             "sentiment": "positive", "source": 3},
            {"headline": "Meridian Robotics raises $120M Series D to expand its warehouse fleet", "date": "2026-08-05",
             "sentiment": "positive", "source": 1},
        ],
        "risk_flags": [{"text": "Field deployments can require short-notice travel.", "source": 2}],
        "signals": {
            "hiring": {"trend": "growing", "evidence": "Software headcount to grow by a third after the Series D.", "source": 1},
            "leadership": [{"text": "New Chief Technology Officer from an automotive software company.", "date": "2026-09",
                            "source": 4}],
        },
        "interview": {
            "values": [{"text": "The robot on the floor is the customer.", "source": 4}],
            "process": {"text": "Recruiter call, a practical exercise on a fleet dashboard, a design interview, then a site visit.",
                        "source": 4},
            "questions": [
                {"text": "How will the Series D change the internal tools roadmap?", "source": 1},
                {"text": "What do field technicians struggle with most today?", "source": 2},
                {"text": "How much travel does the internal tools team do?", "source": 2},
            ],
        },
    }),
}


def _with_demo_intel(fields: dict[str, Any], now: datetime) -> dict[str, Any]:
    """Add the sample company intel for the job's company (if any) and re-derive the company score from it."""
    from modules import company_intel
    from modules.scorer import _score_company

    entry = _DEMO_INTEL.get(fields["company"])
    if not entry:
        return fields
    days, columns, record = entry
    notes = {"version": company_intel.VERSION, "basis": "web_search",
             "updated_at": _iso((now - timedelta(days=days)).replace(microsecond=0)), **record}
    checked = company_intel.validate_stored_notes(json.loads(json.dumps(notes)), company=fields["company"])
    if checked != notes:
        raise ValueError(f"demo company intel for {fields['company']} does not pass validation")
    fields = {**fields, **columns, "company_notes": json.dumps(notes)}
    company = round(_score_company(fields), 1)
    breakdown = {**fields["score_breakdown"], "company": {"score": company, "weight": _WEIGHTS["company"]}}
    total = round(
        (fields["score_remote"] * _WEIGHTS["remote"] + fields["score_role_fit"] * _WEIGHTS["role_fit"]
         + company * _WEIGHTS["company"] + fields["score_comp"] * _WEIGHTS["comp"]) / 100, 1
    )
    return {**fields, "score_company": company, "score_total": total, "score_breakdown": breakdown}


# Interview prep notes (the same Markdown the Interview prep action writes) for
# the jobs at the interview stage. slug -> {section: [questions]}.
_DEMO_PREP: dict[str, dict[str, list[str]]] = {
    "harbor/agent-platform": {
        "Behavioral": [
            "Tell us about a time a long-running job failed halfway. How did you make sure no work was lost?",
            "Describe a design decision you pushed back on. What happened?",
            "How do you decide when an incident review needs a follow-up project?",
        ],
        "Technical": [
            "Design a checkpoint store for agents that run for days and must survive a node restart.",
            "How would you isolate two customers' agents on the same Kubernetes cluster?",
            "Walk through how you would trace one agent run across services and model calls.",
        ],
        "Company fit": ["Why agent infrastructure rather than application work?"],
        "Questions to ask": [
            "How is on-call shared for agents that run across a weekend?",
            "What share of the roadmap goes to reliability after the Series B?",
        ],
    },
    "lumenforge/eval-platform": {
        "Behavioral": [
            "Tell us about a service you scaled ten times. What broke first?",
            "How have you worked with researchers or data scientists on a shared system?",
        ],
        "Technical": [
            "Design storage for millions of evaluation results a day that customers compare across model versions.",
            "How would you keep ingestion cheap when one customer sends 100 times the usual volume?",
            "What would you measure to know an evaluation run is trustworthy?",
        ],
        "Company fit": ["What have you learned from shipping LLM features that you would bring to Trace?"],
        "Questions to ask": ["How do customers use Trace alongside their own test suites?"],
    },
    "bluebird/eng-manager": {
        "Behavioral": [
            "Tell us about an engineer you helped through a difficult stretch.",
            "How do you handle a deadline the team thinks is unrealistic?",
            "Describe a time you changed how a team worked. How did you bring people along?",
        ],
        "Technical": [
            "How would you keep an audit trail for every change to a patient's appointment?",
            "What would you review first in a scheduling system with frequent double bookings?",
        ],
        "Company fit": ["Why healthcare, and why management now?"],
        "Questions to ask": ["How does the team balance compliance work with roadmap work?"],
    },
}


def _prep_notes(sections: dict[str, list[str]]) -> str:
    lines = ["## Interview prep", ""]
    for title, questions in sections.items():
        lines.append(f"### {title}")
        lines.extend(f"- {q}" for q in questions)
        lines.append("")
    return "\n".join(lines).strip()


# Sample documents in output/ for jobs further along the pipeline, built from
# the demo résumé without AI. slug -> tailoring result (the shape the Tailor
# action saves, without a tailored summary so nothing from the demo résumé can
# replace a real master résumé's summary) and an optional cover letter text.
_DEMO_DOCS: dict[str, dict[str, Any]] = {
    "tamarack/staff-platform": {
        "featured": ["Designed a multi-tenant job scheduler in Go that replaced 3 legacy queues and cut p99 job start "
                     "latency from 40 seconds to 4 seconds.",
                     "Cut AWS spend by $1.2M a year through rightsizing, a Graviton migration and new autoscaling "
                     "policies, without missing a service-level objective."],
        "skills": ["Go", "Kubernetes", "Terraform", "AWS", "System design", "Mentoring"],
        "points": ["Has run the same kind of multi-tenant platform at Fernhill Analytics, at 140 services.",
                   "Cost work with clear numbers fits Tamarack Cloud's focus on efficiency.",
                   "Leads through written design reviews, as the posting asks."],
        "gaps": ["Multi-tenant networking (CNI, service mesh) is not on the résumé; prepare an honest answer."],
        "strategy": "Lead with the scheduler and the cost work; show cross-team leadership through design reviews.",
        "letter": ("Tamarack Cloud's control plane now provisions 12,000 customer clusters, and the posting is clear that the next "
                   "step is architecture that four teams can build on. That is the work I have been doing at Fernhill "
                   "Analytics, where I lead the platform team that runs Kubernetes and Kafka for 140 services.\n\n"
                   "Two pieces of that work map closely to this role. I designed a multi-tenant job scheduler in Go that "
                   "replaced three legacy queues and cut job start latency from 40 seconds to 4. And I led the cost work that "
                   "saved $1.2M a year without missing a service-level objective.\n\n"
                   "I lead mostly through writing: design reviews, decision records and incident reviews that turn into "
                   "lasting fixes. I would welcome the chance to talk about how that could help Tamarack Cloud's platform teams."),
    },
    "lumenforge/eval-platform": {
        "featured": ["Built an internal LLM gateway in Python and FastAPI with prompt versioning, evaluation runs and "
                     "per-team cost tracking, adopted by 12 product teams within 6 months."],
        "skills": ["Python", "FastAPI", "Kafka", "PostgreSQL", "Model evaluation", "LLM integration"],
        "points": ["Built evaluation runs into an LLM gateway used by 12 teams.",
                   "Has streamed millions of events a day through Kafka.",
                   "Comfortable owning services on call."],
        "gaps": ["No ClickHouse or columnar store experience."],
        "strategy": "Open with the LLM gateway; connect it to Trace's customers.",
        "letter": ("Trace is the tool I wished for while building an LLM gateway for twelve product teams at Fernhill "
                   "Analytics. We added prompt versioning and evaluation runs because teams could not tell whether a new "
                   "model was better or just different.\n\n"
                   "Before that I built payment and tracking pipelines on Kafka and PostgreSQL that handled millions of "
                   "events a day, and I have carried the pager for them. I would bring both sides to the evaluation "
                   "platform: an understanding of what customers need from the results, and the habits that keep an "
                   "ingestion path fast and cheap as it grows.\n\n"
                   "I would be glad to talk about the platform's next year."),
    },
    "harbor/agent-platform": {
        "featured": ["Designed a multi-tenant job scheduler in Go that replaced 3 legacy queues and cut p99 job start "
                     "latency from 40 seconds to 4 seconds."],
        "skills": ["Go", "Python", "Kubernetes", "LLM integration", "Docker", "AWS"],
        "points": ["Scheduler design maps to the agent runtime.", "LLM gateway covers the model side."],
        "gaps": ["Rust", "Agent evaluation"],
        "strategy": "Focus on durability and isolation; be ready for a design question on checkpoints.",
    },
    "meridian/internal-tools": {
        "featured": ["Built an internal LLM gateway in Python and FastAPI with prompt versioning, evaluation runs and "
                     "per-team cost tracking, adopted by 12 product teams within 6 months.",
                     "Mentored 6 engineers, 3 of whom were promoted to senior engineer."],
        "skills": ["Python", "React", "PostgreSQL", "LLM integration", "Mentoring"],
        "points": ["Internal tools adopted by 12 teams.", "Leads and mentors a team."],
        "gaps": ["No robotics background."],
        "strategy": "Show empathy for operations users; propose a first-90-days plan for the technician assistant.",
        "letter": ("Meridian Robotics' technicians keep 5,000 robots running, and the tools they use decide how fast a robot "
                   "gets back to work. Building internal tools that people choose to use is what I enjoy most: the LLM "
                   "gateway I built at Fernhill Analytics was adopted by twelve product teams within six months.\n\n"
                   "I would bring the same approach to the technician assistant: start from the questions technicians "
                   "actually ask, measure answers with evaluation runs, and ship small improvements every week.\n\n"
                   "Thank you for considering my application."),
    },
    "paperlane/billing": {
        "featured": ["Designed an idempotent ledger and reconciliation service that brought payout errors down from 0.8% "
                     "to 0.02%."],
        "skills": ["Python", "PostgreSQL", "FastAPI"],
        "points": ["Ledger and payments experience at Marigold Commerce."],
        "gaps": ["Revenue recognition", "Tax engines"],
        "strategy": "Emphasise correctness and the payments API; ask about scope for growth.",
    },
    "lanternfish/seceng": {
        "featured": ["Introduced written design reviews and a blameless incident process; Sev-1 incidents fell 45% year "
                     "over year."],
        "skills": ["Python", "AWS", "Kubernetes", "Incident response"],
        "points": ["Incident command experience.", "Cloud and container depth."],
        "gaps": ["SIEM tuning", "Threat hunting"],
        "strategy": "Frame incident leadership as the bridge into detection and response.",
    },
}

_STAGES = ["saved", "applied", "screen", "interview", "offer"]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _backdate(job_id: int, job: dict[str, Any], now: datetime) -> datetime:
    """Give the job a realistic created date, applied/follow-up dates, stage history and activity.

    Returns when the job reached its current stage.
    """
    created = now - timedelta(days=job["_days_ago"])
    status = job["status"]
    # Stages passed through, ending at the current status (rejected/withdrawn exit early).
    exited_early = _STAGES[: len(job["_stage_days"])] + [status]
    path = _STAGES[: _STAGES.index(status) + 1] if status in _STAGES else exited_early
    with db.get_db() as conn:
        conn.execute("DELETE FROM status_history WHERE job_id = ?", (job_id,))
        conn.execute("DELETE FROM activity_log WHERE job_id = ?", (job_id,))
        conn.execute("INSERT INTO activity_log (job_id, action, details, created_at) VALUES (?, ?, ?, ?)",
                     (job_id, "created", f"Job '{job['title']}' at {job['company']} added", _iso(created)))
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
            conn.execute("INSERT INTO activity_log (job_id, action, details, created_at) VALUES (?, ?, ?, ?)",
                         (job_id, "status_changed", f"Status changed to {path[i]}", _iso(at)))
        if applied_at is None and "applied" in path[:-1]:
            applied_at = created + timedelta(days=job["_stage_days"][0] if job["_stage_days"] else 1)
        follow_up = (now + timedelta(days=job["_follow_up_in"])).date().isoformat() if job["_follow_up_in"] is not None else None
        conn.execute(
            "UPDATE jobs SET created_at = ?, updated_at = ?, applied_date = ?, follow_up_date = ? WHERE id = ?",
            (_iso(created), _iso(at), applied_at.date().isoformat() if applied_at else None, follow_up, job_id),
        )
    return at


def _load_demo_resume() -> dict[str, Any] | None:
    try:
        data = json.loads(DEMO_RESUME_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


def _tailoring_notes(job: dict[str, Any], doc: dict[str, Any]) -> str:
    """The Markdown the Tailor action appends to ``tailoring_notes`` (without a tailored summary)."""
    from modules.text_safety import inline_field

    lines = [f"## Tailored for: {inline_field(job['title'])} at {inline_field(job['company'])}", "",
             f"### Priority skills ({len(doc['skills'])})", ", ".join(doc["skills"]), "", "### Talking points"]
    lines += [f"{i}. {p}" for i, p in enumerate(doc["points"], 1)]
    lines += ["", "### Bullets to feature"] + [f"- {b}" for b in doc["featured"]]
    lines += ["", "### Gaps to prepare for"] + [f"- {g}" for g in doc["gaps"]]
    lines += ["", "### Application strategy", doc["strategy"]]
    return "\n".join(lines)


def _write_demo_docs(job_id: int, job: dict[str, Any], doc: dict[str, Any], resume: dict[str, Any],
                     when: datetime) -> dict[str, Any]:
    """Write the job's sample documents (never over an existing file). Returns the job fields to store."""
    import config
    from modules.cover_letter import generate_cover_letter_docx
    from modules.output_paths import prepare_output_file, restrict
    from modules.tailor import generate_resume_docx

    out = Path(config.OUTPUT_DIR)
    resume_path = out / f"resume_{job_id}.docx"
    letter_path = out / f"cover_letter_{job_id}.docx"
    strategy_path = out / f"tailoring_{job_id}.json"
    targets = [resume_path, strategy_path] + ([letter_path] if doc.get("letter") else [])
    if any(p.exists() for p in targets):
        return {}  # a file left from an earlier database: leave it alone
    wanted = set(doc["featured"])
    tailored = {**resume, "experience": [
        {**exp, "bullets": [b for b in exp.get("bullets", []) if b in wanted]
         + [b for b in exp.get("bullets", []) if b not in wanted]}
        for exp in resume.get("experience", []) if isinstance(exp, dict)
    ]}
    generate_resume_docx(tailored, str(resume_path))
    strategy = {
        "demo_seed": True, "priority_skills": doc["skills"], "talking_points": doc["points"],
        "bullets_to_emphasize": doc["featured"], "gaps_to_address": doc["gaps"],
        "application_strategy": doc["strategy"],
    }
    target = prepare_output_file(strategy_path)
    target.write_text(json.dumps(strategy, indent=2, ensure_ascii=False), encoding="utf-8")
    restrict(target)
    notes = _tailoring_notes(job, doc)
    # The readable copy the Tailor action writes beside the JSON (Files lists it).
    from modules.notes_docx import notes_to_docx
    notes_target = prepare_output_file(out / f"tailoring_{job_id}.docx")
    notes_to_docx(notes, notes_target, title="Tailoring notes")
    restrict(notes_target)
    fields: dict[str, Any] = {"tailored_resume_path": str(resume_path), "tailoring_notes": notes}
    with db.get_db() as conn:
        conn.execute("INSERT INTO activity_log (job_id, action, details, created_at) VALUES (?, ?, ?, ?)",
                     (job_id, "tailored", f"Resume tailored for {job['title']} at {job['company']}", _iso(when)))
    if doc.get("letter"):
        generate_cover_letter_docx(doc["letter"], str(letter_path), contact=resume.get("contact") or {})
        fields["cover_letter_path"] = str(letter_path)
        with db.get_db() as conn:
            conn.execute("INSERT INTO activity_log (job_id, action, details, created_at) VALUES (?, ?, ?, ?)",
                         (job_id, "cover_letter", f"Cover letter generated for {job['title']} at {job['company']}",
                          _iso(when + timedelta(minutes=20))))
    return fields


# ---------------------------------------------------------------------------
# Records for the newer screens: interview debriefs with AI feedback and
# lessons, a saved career plan with progress, and gap recommendations. Each one
# is written as the app would write it after an AI reply, and goes through the
# same validator first (``feedback_record``, ``validate_plan``,
# ``validate_recommendations``), so a seeded record cannot hold anything a real
# reply could not. No AI is called. The plan and the recommendations are not
# tied to a job, so what the seeder made is noted in ``schema_meta`` under
# ``DEMO_RECORDS_KEY`` and ``--clear`` removes exactly that; debriefs go with
# their demo job.
# ---------------------------------------------------------------------------

DEMO_RECORDS_KEY = "demo_seed_records"

# slug -> debriefs. ``days_ago`` falls after the job reached that stage.
# ``feedback`` is the model reply as the debrief endpoint would receive it;
# ``lesson_status`` marks lessons the user has worked on (lesson id -> status).
_DEMO_DEBRIEFS: dict[str, list[dict[str, Any]]] = {
    "harbor/agent-platform": [
        {
            "days_ago": 13, "stage": "screen", "rating": 4,
            "questions": [
                ("Why agent infrastructure rather than application work?",
                 "Said I like owning the layer other teams build on, and used the internal LLM gateway at Fernhill "
                 "as the example."),
                ("Tell us about a time a long-running job failed halfway. How did you make sure no work was lost?",
                 "Walked through the nightly export failure: idempotent steps, a checkpoint after each partition, "
                 "replay from the last good one. Forgot to give the recovery time until the very end."),
                ("What does your on-call look like today?",
                 "Explained the weekly rotation and the runbook clean-up I led."),
            ],
            "answer_notes": "Recruiter screen; the hiring manager joined for the last ten minutes. They care most "
                            "about reliability for agents that run for days.",
            "do_differently": "Lead with the result and a number, then the story. I buried the recovery time.",
            "feedback": {
                "questions": [
                    {"number": 1, "strong_answer": [
                        "Name the layer you own and who depends on it",
                        "Tie it to this team's users: engineers shipping agents",
                        "Close with what you want to learn on the platform"],
                     "feedback": "A specific, relevant example. Say up front why the platform layer suits you "
                                 "instead of leaving them to infer it."},
                    {"number": 2, "strong_answer": [
                        "Open with what failed and what it cost",
                        "Explain the checkpoint design in two sentences",
                        "Give the measured result, such as the recovery time",
                        "Say what you changed so it could not happen again"],
                     "feedback": "The design was right, but the result came last. Lead with the recovery time "
                                 "and the fix that followed."},
                    {"number": 3, "strong_answer": [
                        "Describe the rotation and the page load in numbers",
                        "Show one improvement you drove and its effect"],
                     "feedback": "Solid. Add how much the runbook work cut time to recovery."},
                ],
                "overall_feedback": "A strong screen with examples that match what the team needs. The main gap is "
                                    "structure: results and numbers arrived late or not at all.",
                "lessons": [
                    "Open each story with the result and one number",
                    "Explain a design in two sentences before the details",
                    "Prepare one metric for every project on the résumé",
                ],
            },
            "lesson_status": {"l1": "practiced", "l3": "working"},
        },
        {
            "days_ago": 3, "stage": "technical", "rating": 3,
            "questions": [
                ("Design a checkpoint store for agents that run for days and must survive a node restart.",
                 "Proposed an append-only log in Postgres with periodic snapshots to object storage. Spent too "
                 "long on the schema and ran short on failure cases."),
                ("How would you isolate two customers' agents on the same Kubernetes cluster?",
                 "Namespaces per customer, network policies and separate service accounts. Did not cover noisy "
                 "neighbors or quotas."),
                ("Walk through how you would trace one agent run across services and model calls.", ""),
            ],
            "answer_notes": "Two interviewers, 60 minutes, shared drawing board.",
            "do_differently": "Agree on scale and recovery targets before drawing anything, and leave time for "
                              "failure modes.",
            "feedback": {
                "questions": [
                    {"number": 1, "strong_answer": [
                        "Confirm scale and recovery targets before designing",
                        "Separate the write path from snapshots and say why",
                        "Cover partial writes, duplicate steps and restore time",
                        "Say how you would test a restore"],
                     "feedback": "The design was sound, but failure cases are what this team asked about most. "
                                 "Keep the last third of the time for them."},
                    {"number": 2, "strong_answer": [
                        "Start with the isolation boundary: namespace, node pool or cluster",
                        "Cover resource quotas and noisy neighbors",
                        "Mention secrets and network egress per customer"],
                     "feedback": "Good security basics. Add resource isolation: on an agent platform, one "
                                 "customer's spike is the likelier problem."},
                    {"number": 3, "strong_answer": [
                        "Carry one trace id from the API through every model call",
                        "Record each step's inputs, outputs and cost on its span",
                        "Explain how you would sample without losing failed runs"]},
                ],
                "overall_feedback": "You know the building blocks. Frame design answers with requirements first "
                                    "and failure modes last, and keep time for both.",
                "lessons": [
                    "Ask about scale and recovery targets before designing",
                    "Save the last third of a design answer for failure modes",
                    "Cover noisy neighbors whenever isolation comes up",
                ],
            },
            "lesson_status": {"l1": "working"},
        },
    ],
    "meridian/internal-tools": [
        {
            "days_ago": 20, "stage": "onsite", "rating": 4,
            "questions": [
                ("Tell us about a tool you built that other engineers adopted without being told to.",
                 "The LLM gateway: it started as a script for one team and twelve teams adopted it in six months. "
                 "Explained how I ran the feedback loop with early users."),
                ("How would you replace a homegrown admin panel used by 200 people without a freeze?",
                 "Replace it page by page behind feature flags, with shadow traffic for the risky writes."),
                ("Describe a time you disagreed with a product manager.",
                 "The audit log scope. We agreed to ship reads first. I could have been clearer about the "
                 "trade-off I gave up."),
            ],
            "answer_notes": "Four rounds. The team lead asked twice who the technicians are and what slows them down.",
            "do_differently": "Ask who the users are before answering a design question.",
            "feedback": {
                "questions": [
                    {"number": 1, "strong_answer": [
                        "Show the adoption curve with one or two numbers",
                        "Explain what made teams choose it without a mandate",
                        "Name what you would do differently next time"],
                     "feedback": "A strong example with real adoption numbers. Say more about why teams chose it."},
                    {"number": 2, "strong_answer": [
                        "Start from the people who use the panel and their worst pain",
                        "Replace it in slices behind flags, risky writes last",
                        "Describe how you would roll back a slice"],
                     "feedback": "A good migration plan. Starting from the users would have answered the "
                                 "question they asked twice."},
                    {"number": 3, "strong_answer": [
                        "State both positions fairly",
                        "Explain the trade-off you accepted and why",
                        "Show the outcome and what you learned"],
                     "feedback": "Clear and honest. Name the trade-off you accepted in one sentence."},
                ],
                "overall_feedback": "A convincing onsite. Lead with the people who use the tool, and state "
                                    "trade-offs outright.",
                "lessons": [
                    "Name the users and their pain before proposing a design",
                    "State the trade-off you accepted in every disagreement story",
                ],
            },
            "lesson_status": {"l1": "practiced", "l2": "practiced"},
        },
    ],
    "bluebird/eng-manager": [
        {
            "days_ago": 22, "stage": "screen", "rating": 3,
            "questions": [
                ("Why healthcare, and why management now?",
                 "Talked about mentoring six engineers and leading the platform team, and about wanting work "
                 "with a direct effect on patients."),
                ("How do you handle a deadline the team thinks is unrealistic?",
                 "Split the scope, showed the trade-offs to the product lead and agreed on a smaller first release."),
            ],
            "answer_notes": "Thirty minutes with the director of engineering.",
            "do_differently": "Have a crisper answer to why management now. It sounded like a fallback.",
            "feedback": {
                "questions": [
                    {"number": 1, "strong_answer": [
                        "Give one clear reason for moving into management",
                        "Back it with an example of growing someone",
                        "Connect healthcare to something specific you want to work on"],
                     "feedback": "The mentoring example is strong, but the reason for management came across as "
                                 "general. Make it one sentence you could not say about any job."},
                    {"number": 2, "strong_answer": [
                        "Show how you protected the team while negotiating scope",
                        "Explain how you made the trade-offs visible",
                        "Say what shipped and when"],
                     "feedback": "A good, practical answer. Add how the team felt about the outcome."},
                ],
                "overall_feedback": "Solid for a first manager screen. Sharpen the why-management story; it is "
                                    "the question every manager interview will ask.",
                "lessons": [
                    "Give one clear reason for moving into management, with an example",
                    "Show how you protect the team when you negotiate scope",
                ],
            },
            "lesson_status": {},
        },
    ],
    # The newest interview has no feedback yet, so its "Get feedback" button shows.
    "lumenforge/eval-platform": [
        {
            "days_ago": 1, "stage": "technical", "rating": 4,
            "questions": [
                ("Design storage for millions of evaluation results a day that customers compare across model "
                 "versions.",
                 "A columnar store partitioned by customer and day, with a small rollup table for the comparison "
                 "view."),
                ("How would you keep ingestion cheap when one customer sends 100 times the usual volume?",
                 "Per-customer queues with backpressure, and a separate ingestion tier for the largest accounts."),
            ],
            "answer_notes": "",
            "do_differently": "",
        },
    ],
}

# The gap recommendations, keyed by the gap they answer. Only gaps that are
# among the top recurring gaps when seeding are written, so on a database with
# other jobs the recommendations are simply skipped.
_DEMO_GAP_STEPS: dict[str, tuple[str, list[tuple[str, str, str]]]] = {
    "people management": (
        "Three of your good-fit jobs are manager roles, and this is the gap they share.",
        [("practice", "Run weekly one-on-ones for two engineers",
          "Agree with your lead to mentor two engineers formally for a quarter, with goals you review together "
          "each month."),
         ("reading", "The Manager's Path by Camille Fournier",
          "Read the chapters on managing a team and on hiring, and pick one practice to try with your mentees."),
         ("project", "Lead one planning cycle end to end",
          "Own your team's next quarterly plan: gather input, set priorities and present the trade-offs.")],
    ),
    "rust": (
        "Two strong fits list Rust for performance-critical services you would own.",
        [("course", "The Rust Programming Language, chapters 1 to 16",
          "Work through the core chapters of the official book and finish each chapter's exercises."),
         ("project", "Rewrite one small Go service in Rust",
          "Port a self-contained service such as a rate limiter, then compare latency and memory with the "
          "original.")],
    ),
    "bazel": (
        "Two good-fit platform roles expect experience with large build systems.",
        [("project", "Move one repository's build to Bazel",
          "Convert a mid-sized service and its tests, then measure clean and cached build times before and after."),
         ("reading", "Software Engineering at Google, the build system chapters",
          "Read how artifact-based builds work and why remote caching matters at scale.")],
    ),
    "agent evaluation": (
        "A strong fit at Harbor AI asks for it, and it is a growing part of AI platform work.",
        [("project", "Build a small evaluation harness for an agent",
          "Write test tasks with expected outcomes, run an agent against them nightly and track pass rates by "
          "version."),
         ("practice", "Review failed agent runs each week",
          "Label why each failed run went wrong, to learn the common failure modes and what catches them.")],
    ),
    "api gateway design at scale": (
        "The Saltmarsh API platform role, a strong fit, centers on it.",
        [("project", "Design a rate-limited gateway for three services",
          "Write a short design covering routing, authentication, per-customer limits and how a bad deploy is "
          "rolled back."),
         ("reading", "Designing Data-Intensive Applications, partitioning and replication",
          "Use these chapters to reason about how a gateway shares its state across regions.")],
    ),
    "azure": (
        "One strong fit runs on Azure, and your cloud experience is on AWS.",
        [("certification", "Microsoft Certified: Azure Administrator Associate",
          "Map the AWS services you know to their Azure equivalents while studying, then sit the exam."),
         ("project", "Run one service on Azure Kubernetes Service",
          "Deploy an existing containerized service with its own monitoring, and note what differed from EKS.")],
    ),
}

# The saved career plan: the model reply the plan endpoint would validate.
# ``{job:slug}`` in a role is replaced with that demo job's id.
_DEMO_PLAN_TARGET = "Engineering Manager"
_DEMO_PLAN_MONTHS = 6
_DEMO_PLAN_DAYS_AGO = 18
_DEMO_PLAN_PROGRESS = {"s1a1": "done", "s1a2": "done", "s2a1": "in_progress"}
_DEMO_PLAN: dict[str, Any] = {
    "summary": "Move from staff engineer to engineering manager in six months: lead people formally, build "
               "hiring experience, then apply to the manager roles already in your pipeline.",
    "translation": {
        "summary": "Hiring managers will read your team lead and mentoring work as early management, so lead with "
                   "people outcomes rather than systems.",
        "points": [
            {"from": "Lead a platform team of 8 engineers",
             "to": "Managed priorities, delivery and growth for a team of eight engineers"},
            {"from": "Mentored 6 engineers, 3 of whom were promoted to senior",
             "to": "Grew three engineers into senior roles through coaching and clear growth plans"},
            {"from": "Introduced design reviews and a blameless incident process",
             "to": "Set team practices that cut Sev-1 incidents by 45 percent year over year"},
        ],
    },
    "stages": [
        {
            "title": "Lead without the title", "start_month": 1, "end_month": 2,
            "goal": "Take on the people side of your current team so you have management examples to point to.",
            "skills": ["People management", "Mentoring"],
            "actions": [
                {"type": "experience", "title": "Run one-on-ones for two engineers",
                 "detail": "Agree with your manager to hold weekly one-on-ones and growth plans for two engineers.",
                 "resume": "Coached two engineers through quarterly growth plans with weekly one-on-ones."},
                {"type": "project", "title": "Lead the next quarterly plan",
                 "detail": "Gather input, set priorities and present the trade-offs to leadership.",
                 "resume": "Led quarterly planning for an eight-person platform team."},
                {"type": "course", "title": "A course on feedback and difficult conversations",
                 "detail": "Pick a short course and practice its approach in your one-on-ones.",
                 "resume": "Not for the résumé; use it in interview stories about feedback."},
            ],
            "roles": [],
        },
        {
            "title": "Build hiring experience", "start_month": 3, "end_month": 4,
            "goal": "Run hiring loops so you can answer the hiring questions every manager interview asks.",
            "skills": ["Hiring at scale", "People management"],
            "actions": [
                {"type": "experience", "title": "Lead the interview panel for one open role",
                 "detail": "Write the scorecard, brief the panel and run the debriefs for one hire.",
                 "resume": "Led the hiring loop for a senior engineer, from scorecard to offer."},
                {"type": "course", "title": "Structured interviewing for hiring managers",
                 "detail": "Learn to write consistent questions and score them against a rubric.",
                 "resume": "Introduced structured interview scorecards for the platform team."},
            ],
            "roles": [
                {"job_id": "{job:saltmarsh/eng-manager-api}", "title": None,
                 "why": "A first-line manager role on an API team, close to the platform work you lead today."},
            ],
        },
        {
            "title": "Apply and interview as a manager", "start_month": 5, "end_month": 6,
            "goal": "Apply to manager roles with management stories ready for every interview round.",
            "skills": ["People management"],
            "actions": [
                {"type": "project", "title": "Write a 90-day plan for a new team",
                 "detail": "Draft how you would learn the team, set goals and earn trust in your first three months.",
                 "resume": "Not for the résumé; bring it to final-round interviews."},
                {"type": "experience", "title": "Stand in as manager for two weeks",
                 "detail": "Cover your manager's duties during leave, including one-on-ones and planning.",
                 "resume": "Acted as engineering manager for the platform team during a two-week leave."},
            ],
            "roles": [
                {"job_id": "{job:lumenforge/eng-manager}", "title": None,
                 "why": "Leads the developer platform team, which matches your platform background."},
                {"job_id": None, "title": "Engineering Manager, Infrastructure",
                 "why": "Infrastructure teams value managers who have run on-call and incident reviews."},
            ],
        },
    ],
}


def _stamp(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _demo_profile() -> dict[str, Any]:
    """The profile the app reads now (the example one when there is none)."""
    from config import CANDIDATE_PROFILE_PATH

    for path in (CANDIDATE_PROFILE_PATH, Path(__file__).resolve().parent / "candidate_profile.example.json"):
        with contextlib.suppress(OSError, ValueError):
            data = json.loads(Path(path).read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    return {}


def _demo_records() -> dict[str, Any]:
    raw = db.get_meta(DEMO_RECORDS_KEY)
    with contextlib.suppress(TypeError, ValueError):
        data = json.loads(raw) if raw else {}
        if isinstance(data, dict):
            return data
    return {}


def _seed_debriefs(ids: dict[str, int], now: datetime) -> int:
    """Debriefs (with validated feedback and lesson progress) for demo jobs added in this run."""
    from modules import interview_debrief as rules

    added = 0
    for slug, debriefs in _DEMO_DEBRIEFS.items():
        job_id = ids.get(slug)
        if job_id is None:
            continue
        for spec in debriefs:
            when = now - timedelta(days=spec["days_ago"])
            fields = {
                "interview_date": when.date().isoformat(), "stage": spec["stage"],
                "questions": [{"question": q, "answer": a} for q, a in spec["questions"]],
                "answer_notes": spec["answer_notes"], "rating": spec["rating"],
                "do_differently": spec["do_differently"],
            }
            if rules.date_problem(fields["interview_date"]) or spec["stage"] not in rules.STAGE_LABELS:
                raise ValueError(f"Demo debrief for {slug} has a bad date or stage")
            debrief_id = db.create_debrief(job_id, fields)
            stamp = _iso(when + timedelta(hours=5))
            with db.get_db() as conn:
                conn.execute("UPDATE interview_debriefs SET created_at = ?, updated_at = ? WHERE id = ?",
                             (stamp, stamp, debrief_id))
            if spec.get("feedback"):
                record = rules.feedback_record(spec["feedback"], db.get_debrief(debrief_id))
                record["generated_at"] = _stamp(when + timedelta(hours=6))
                for lesson_id, status in spec.get("lesson_status", {}).items():
                    if not rules.set_lesson_status(record, lesson_id, status):
                        raise ValueError(f"Demo debrief for {slug} marks an unknown lesson {lesson_id}")
                db.set_debrief_feedback(debrief_id, record)
            added += 1
    return added


def _seed_gap_recommendations(now: datetime, records: dict[str, Any]) -> bool:
    """Saved gap recommendations, when none are saved and the top gaps are the demo's."""
    from modules import gap_plan

    if db.get_meta(gap_plan.META_KEY):
        return False
    gaps = gap_plan.top_gaps(db.get_all_jobs(), _demo_profile())
    labels = gap_plan.gap_labels(gaps)
    reply = {"items": [
        {"gap": labels[key], "why": why, "steps": [{"type": t, "title": ti, "detail": de} for t, ti, de in steps]}
        for key, (why, steps) in _DEMO_GAP_STEPS.items() if key in labels
    ]}
    try:
        items = gap_plan.validate_recommendations(reply, labels)
    except ValueError:
        return False  # other jobs in the database: their gaps are not the demo's
    rec = gap_plan.record(items, model="", input_fp=gap_plan.input_fingerprint(gaps))
    rec["generated_at"] = _stamp(now - timedelta(days=2, hours=3))
    db.set_meta(gap_plan.META_KEY, json.dumps(rec))
    records["gap_recommendations"] = rec["generated_at"]
    return True


def _resolve_job_refs(value: Any, ids: dict[str, int]) -> Any:
    if isinstance(value, str) and value.startswith("{job:") and value.endswith("}"):
        return ids.get(value[5:-1])
    if isinstance(value, dict):
        return {k: _resolve_job_refs(v, ids) for k, v in value.items()}
    if isinstance(value, list):
        return [_resolve_job_refs(v, ids) for v in value]
    return value


def _seed_career_plan(ids: dict[str, int], now: datetime, records: dict[str, Any]) -> bool:
    """A saved six-month plan toward Engineering Manager, with three actions under way."""
    from modules import career_path

    if records.get("career_plan") or db.get_latest_career_plan():
        return False
    if any(slug not in ids for slug in ("saltmarsh/eng-manager-api", "lumenforge/eng-manager")):
        return False
    profile, resume = _demo_profile(), _load_demo_resume() or {}
    jobs = db.get_all_jobs()
    analysis = career_path.analyse(jobs, profile, _DEMO_PLAN_TARGET)
    try:
        plan = career_path.validate_plan(
            _resolve_job_refs(_DEMO_PLAN, ids), months=_DEMO_PLAN_MONTHS,
            gap_labels={g["key"]: g["skill"] for g in analysis["gaps"] if not g["closed"]},
            job_ids={j["id"] for j in jobs if j.get("id") is not None},
        )
    except ValueError:
        return False  # other jobs or another profile: the plan's gaps are not there
    role = career_path.current_role(resume)
    known = {t.lower() for t in career_path.target_titles(profile)}
    plan_id = db.create_career_plan(
        target=_DEMO_PLAN_TARGET, target_kind="title" if _DEMO_PLAN_TARGET.lower() in known else "custom",
        target_job_id=None, months=_DEMO_PLAN_MONTHS,
        current_role=(f"{role['title']} at {role['company']}" if role and role.get("company")
                      else role["title"] if role else None),
        plan=plan, baseline=career_path.baseline(analysis), model=None,
    )
    for action_id, state in _DEMO_PLAN_PROGRESS.items():
        db.set_career_plan_progress(plan_id, action_id, state)
    with db.get_db() as conn:
        conn.execute("UPDATE career_plans SET created_at = ?, updated_at = ? WHERE id = ?",
                     (_iso(now - timedelta(days=_DEMO_PLAN_DAYS_AGO)), _iso(now - timedelta(days=2)), plan_id))
    records["career_plan"] = plan_id
    return True


def _seed_extras(ids: dict[str, int], now: datetime) -> str:
    """Debriefs for the demo jobs added in this run, then the plan and the recommendations (once)."""
    records = _demo_records()
    debriefs = _seed_debriefs(ids, now)
    plan = _seed_career_plan(ids, now, records)
    recs = _seed_gap_recommendations(now, records)
    if plan or recs:
        db.set_meta(DEMO_RECORDS_KEY, json.dumps(records))
    parts = [f"{debriefs} interview debrief(s)"]
    if plan:
        parts.append("a career plan")
    if recs:
        parts.append("gap recommendations")
    return ", ".join(parts)


def _clear_extras(conn: Any) -> int:
    """Remove the career plan and gap recommendations the seeder made (debriefs go with their jobs).

    Gap recommendations are removed only while they are still the seeded ones:
    a real run made since replaced them and stays.
    """
    from modules import gap_plan

    row = conn.execute("SELECT value FROM schema_meta WHERE key = ?", (DEMO_RECORDS_KEY,)).fetchone()
    records: Any = {}
    with contextlib.suppress(TypeError, ValueError):
        records = json.loads(row["value"]) if row else {}
    if not isinstance(records, dict):
        records = {}
    removed = 0
    plan_id = records.get("career_plan")
    if isinstance(plan_id, int):
        removed += conn.execute("DELETE FROM career_plans WHERE id = ?", (plan_id,)).rowcount
    made = records.get("gap_recommendations")
    saved = conn.execute("SELECT value FROM schema_meta WHERE key = ?", (gap_plan.META_KEY,)).fetchone()
    if isinstance(made, str) and saved:
        with contextlib.suppress(TypeError, ValueError, AttributeError):
            if json.loads(saved["value"]).get("generated_at") == made:
                removed += conn.execute("DELETE FROM schema_meta WHERE key = ?", (gap_plan.META_KEY,)).rowcount
    conn.execute("DELETE FROM schema_meta WHERE key = ?", (DEMO_RECORDS_KEY,))
    return removed


# --- Browser data for recordings ------------------------------------------------

def demo_conversations() -> dict[str, Any]:
    """Chat history for the browser's ``spotlight.chats.v2`` key: a pinned chat about the
    two offers, a thank-you note and an interview practice in progress, built from the
    seeded jobs (no conversations when they are missing). ``scripts/record_demo.py`` puts
    it in the recording browser. Nothing here is sent to an AI."""
    with db.get_db() as conn:
        rows = conn.execute("SELECT id, url, title, company, remote_policy FROM jobs WHERE source = ?",
                            (DEMO_SOURCE,)).fetchall()
    jobs = {r["url"].removeprefix("https://demo.example/"): dict(r) for r in rows}
    need = ("cobalt/platform", "meridian/internal-tools", "harbor/agent-platform")
    if any(slug not in jobs for slug in need):
        return {"version": 2, "activeId": None, "conversations": []}
    cobalt, meridian, harbor = (jobs[s] for s in need)

    def link(job: dict[str, Any]) -> str:
        return f"[{job['title']}](job:{job['id']})"

    def where(job: dict[str, Any]) -> str:
        return {"remote": "Remote", "hybrid": "Hybrid", "onsite": "On-site"}.get(job["remote_policy"] or "", "Not stated")

    now = datetime.now(timezone.utc)

    def ago(**kw: float) -> str:
        return _iso(now - timedelta(**kw))

    offers = {
        "id": "demo-offers", "type": "chat", "title": "", "pinned": True,
        "createdAt": ago(days=2, hours=4), "updatedAt": ago(days=2, hours=3),
        "messages": [
            {"role": "user", "content": "Which of my offers should I prioritize, and what should I ask each "
                                        "company before deciding?"},
            {"role": "assistant", "content": (
                "You have two offers. Here is how they compare on what your profile weighs most:\n\n"
                "| Offer | Company | Work | Why it stands out |\n|---|---|---|---|\n"
                f"| {link(cobalt)} | {cobalt['company']} | {where(cobalt)} | Platform scope that matches your "
                "Kubernetes and Kafka work |\n"
                f"| {link(meridian)} | {meridian['company']} | {where(meridian)} | A staff title and a team to "
                "lead |\n\n"
                "**Ask before deciding**\n\n"
                f"- {cobalt['company']}: how on-call is shared, and what the first-year scope looks like.\n"
                f"- {meridian['company']}: how the role grows into people management, and who you would report "
                "to.\n\n"
                "Your saved career plan points at engineering management, so the Meridian role is closer to that "
                "path; if you would rather stay hands-on, Cobalt Grid's platform scope is the better fit.")},
        ],
    }
    thanks = {
        "id": "demo-thanks", "type": "chat", "title": "",
        "createdAt": ago(days=3, hours=1), "updatedAt": ago(days=3),
        "messages": [
            {"role": "user", "content": f"Draft a short thank-you note after my technical interview for "
                                        f"{harbor['title']} at {harbor['company']}."},
            {"role": "assistant", "content": (
                "Here is a short note you can adapt:\n\n"
                "> Thank you both for the time today. I enjoyed working through the checkpoint store design, and "
                "your question about isolating customers on one cluster stayed with me. On reflection I would add "
                "per-customer resource quotas so one busy customer cannot slow the others. I'm excited about "
                "building reliable infrastructure for agents that run for days, and I look forward to hearing "
                "about next steps.\n\n"
                "Keep it to one specific point from the conversation; the quota detail shows you kept thinking "
                "about their problem.")},
        ],
    }
    practice = {
        "id": "demo-practice", "type": "interview", "title": "",
        "job": {"id": harbor["id"], "title": harbor["title"], "company": harbor["company"]},
        "ended": False, "createdAt": ago(days=1, hours=5), "updatedAt": ago(days=1, hours=4),
        "messages": [
            {"role": "assistant", "content": (
                f"Hi, I'm on the {harbor['company']} platform team. Thanks for making the time.\n\n"
                "**Question 1 of 6**\n\nTell me about a time a long-running job failed halfway. How did you make "
                "sure no work was lost?")},
            {"role": "user", "content": (
                "Our nightly export at Fernhill failed after 25 of 40 partitions. Recovery took four hours "
                "instead of a full rerun of twelve, because every step was idempotent and we checkpointed after "
                "each partition. Afterwards I added an alert on checkpoint lag, so the next failure was caught "
                "within minutes.")},
            {"role": "assistant", "content": (
                "- Good: you opened with the failure and the recovery time.\n"
                "- Say what the four hours meant for the people waiting on the export.\n"
                "- The checkpoint-lag alert is a strong close.\n\n"
                "**Question 2 of 6**\n\nHow would you isolate two customers' agents on the same Kubernetes "
                "cluster?")},
            {"role": "user", "content": (
                "A namespace per customer with network policies and its own service account, resource quotas so "
                "one customer's spike can't starve the other, and secrets scoped to the namespace. The largest "
                "customers get dedicated node pools.")},
            {"role": "assistant", "content": (
                "- Strong: you covered noisy neighbors, which is easy to miss.\n"
                "- Mention egress controls for agents that call outside services.\n"
                "- One sentence on how you would test the isolation would round it out.\n\n"
                "**Question 3 of 6**\n\nWalk through how you would trace one agent run across services and model "
                "calls.")},
        ],
    }
    return {"version": 2, "activeId": "demo-offers", "conversations": [offers, practice, thanks]}


def seed() -> tuple[int, int]:
    """Insert the demo jobs, skipping any whose URL already exists."""
    from modules.text_safety import inline_field

    db.ensure_initialized()
    now = datetime.now(timezone.utc)
    resume = _load_demo_resume()
    added = skipped = 0
    ids: dict[str, int] = {}
    for job in SAMPLE_JOBS:
        if db.job_exists_by_url(job["url"]):
            skipped += 1
            continue
        slug = job["url"].removeprefix("https://demo.example/")
        fields = {k: v for k, v in job.items() if not k.startswith("_") and v is not None}
        fields = _with_demo_intel(fields, now)
        if isinstance(fields.get("ai_risk"), dict):  # estimated the day after the job was added
            estimated = min(now - timedelta(days=job["_days_ago"] - 1, hours=-2), now - timedelta(hours=1))
            fields["ai_risk"] = {**fields["ai_risk"], "estimated_at": _stamp(estimated)}
        job_id = db.create_job(source=DEMO_SOURCE, **fields)
        ids[slug] = job_id
        _backdate(job_id, job, now)
        extra: dict[str, Any] = {}
        notes: list[str] = []
        if slug in _DEMO_PREP:
            notes.append(_prep_notes(_DEMO_PREP[slug]))
        doc = _DEMO_DOCS.get(slug)
        if doc and resume:
            # Documents were made the day before the application (or a day after the job was added).
            created = now - timedelta(days=job["_days_ago"])
            when = created + timedelta(days=max(0, (job["_stage_days"] or [1])[0] - 1), hours=2)
            extra = _write_demo_docs(job_id, job, doc, resume, when)
            if extra.get("cover_letter_path"):
                notes.append(f"## Cover letter for {inline_field(job['company'])}\n\n{doc['letter']}")
        if notes:
            extra["interview_notes"] = "\n\n".join(notes)
        if extra:
            with db.get_db() as conn:
                updated = conn.execute("SELECT updated_at FROM jobs WHERE id = ?", (job_id,)).fetchone()["updated_at"]
            db.update_job(job_id, **extra)
            with db.get_db() as conn:  # keep the backdated "last changed" time
                conn.execute("UPDATE jobs SET updated_at = ? WHERE id = ?", (updated, job_id))
        added += 1
    extras = _seed_extras(ids, now)
    print(f"Demo data: {added} added, {skipped} already present; {extras}.")
    return added, skipped


def _remove_demo_files(conn: Any) -> int:
    """Delete the documents in output/ that belong to demo jobs. Returns how many were removed.

    A résumé or cover letter goes when a demo job's stored path points at it; the
    tailoring notes go when they carry the seeder's marker or belong to a demo job
    with a tailored résumé. Only the app's own file names directly inside
    ``OUTPUT_DIR`` are touched.
    """
    from modules import output_files

    removed = 0
    rows = conn.execute(
        "SELECT id, tailored_resume_path, cover_letter_path FROM jobs WHERE source = ?", (DEMO_SOURCE,)
    ).fetchall()
    for row in rows:
        names: list[str] = []
        for kind, column in output_files.PATH_COLUMNS.items():
            stored = row[column]
            name = f"{kind}_{row['id']}.docx"
            with contextlib.suppress(output_files.FileRefused, FileNotFoundError):
                path, _kind, _id = output_files.resolve(name)
                if output_files.points_at(stored, path):
                    names.append(name)
        strategy = f"tailoring_{row['id']}.json"
        with contextlib.suppress(output_files.FileRefused, FileNotFoundError):
            path, _kind, _id = output_files.resolve(strategy)
            marked = False
            with contextlib.suppress(OSError, ValueError):
                data = json.loads(path.read_text(encoding="utf-8"))
                marked = isinstance(data, dict) and data.get("demo_seed") is True
            if marked or row["tailored_resume_path"]:
                names.append(strategy)
                names.append(f"tailoring_{row['id']}.docx")  # its readable copy
        for name in names:
            with contextlib.suppress(output_files.FileRefused, FileNotFoundError, OSError):
                path, _kind, _id = output_files.resolve(name)
                path.unlink()
                removed += 1
    return removed


def clear() -> int:
    """Remove every demo-seeded job and its sample documents."""
    db.ensure_initialized()
    with db.get_db() as conn:
        files = _remove_demo_files(conn)
        records = _clear_extras(conn)
        conn.execute("DELETE FROM activity_log WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)", (DEMO_SOURCE,))
        conn.execute("DELETE FROM status_history WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)", (DEMO_SOURCE,))
        conn.execute("DELETE FROM resume_overrides WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)", (DEMO_SOURCE,))
        conn.execute("DELETE FROM interview_debriefs WHERE job_id IN (SELECT id FROM jobs WHERE source = ?)",
                     (DEMO_SOURCE,))
        cur = conn.execute("DELETE FROM jobs WHERE source = ?", (DEMO_SOURCE,))
        removed = cur.rowcount
    print(f"Removed {removed} demo job(s), {files} sample document(s) and {records} other demo record(s).")
    return removed


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Seed or clear demo jobs for exploring the UI.")
    parser.add_argument("--clear", action="store_true", help="remove demo jobs and their sample documents instead of adding them")
    args = parser.parse_args(argv)
    clear() if args.clear else seed()


if __name__ == "__main__":
    main()
