"""Populate the database with a few sample jobs for exploring the UI.

    python seed_demo.py           # add demo jobs (safe to re-run)
    python seed_demo.py --clear   # remove them again

These are obviously-fake placeholder roles tagged with a `demo_seed` source so
they're easy to remove. Nothing here is real personal data.
"""
import argparse

import db

DEMO_SOURCE = "demo_seed"

SAMPLE_JOBS = [
    dict(
        title="Senior Backend Engineer", company="Northwind Labs",
        url="https://demo.example/northwind/backend-1", location="Remote (US)",
        remote_policy="remote", description_raw="Own core payment services at scale.",
        requirements=["Python", "AWS", "PostgreSQL"], tech_stack=["Python", "FastAPI", "Postgres"],
        salary_posted_min=190000, salary_posted_max=240000, status="saved",
        score_total=88.0, score_remote=100.0, score_role_fit=85.0, score_company=72.0, score_comp=90.0,
    ),
    dict(
        title="Staff Software Engineer, Platform", company="Acme Cloud",
        url="https://demo.example/acme/staff-platform", location="San Francisco, CA",
        remote_policy="hybrid", description_raw="Lead platform architecture for multi-tenant infra.",
        requirements=["Go", "Kubernetes"], tech_stack=["Go", "Kubernetes", "Terraform"],
        salary_posted_min=210000, salary_posted_max=265000, status="applied",
        score_total=81.0, score_remote=60.0, score_role_fit=88.0, score_company=80.0, score_comp=95.0,
    ),
    dict(
        title="Security Engineer, Detection & Response", company="Sentinel Security",
        url="https://demo.example/sentinel/seceng", location="Remote",
        remote_policy="remote", description_raw="Build detections and run incident response.",
        requirements=["Python", "SIEM"], tech_stack=["Python", "Splunk"],
        salary_posted_min=175000, salary_posted_max=215000, status="screen",
        score_total=84.0, score_remote=100.0, score_role_fit=78.0, score_company=68.0, score_comp=80.0,
    ),
    dict(
        title="Engineering Manager", company="Bluebird Health",
        url="https://demo.example/bluebird/eng-manager", location="Seattle, WA",
        remote_policy="hybrid", description_raw="Lead a team of 6 across web and data.",
        requirements=["Leadership", "Python"], tech_stack=["Python", "React"],
        salary_posted_min=200000, salary_posted_max=250000, status="interview",
        score_total=76.0, score_remote=60.0, score_role_fit=82.0, score_company=75.0, score_comp=92.0,
    ),
    dict(
        title="Frontend Engineer", company="Pixelworks",
        url="https://demo.example/pixelworks/frontend", location="Onsite — Austin, TX",
        remote_policy="onsite", description_raw="Ship polished React experiences.",
        requirements=["React", "TypeScript"], tech_stack=["React", "TypeScript", "Vite"],
        salary_posted_min=140000, salary_posted_max=175000, status="saved",
        score_total=52.0, score_remote=25.0, score_role_fit=70.0, score_company=55.0, score_comp=60.0,
    ),
    dict(
        title="Data Platform Engineer", company="Quantum Freight",
        url="https://demo.example/quantum/data-platform", location="Remote (US)",
        remote_policy="remote", description_raw="Own the batch + streaming data platform.",
        requirements=["Python", "Spark"], tech_stack=["Python", "Spark", "Kafka"],
        salary_posted_min=180000, salary_posted_max=225000, status="rejected",
        score_total=69.0, score_remote=100.0, score_role_fit=64.0, score_company=60.0, score_comp=85.0,
    ),
]


def seed() -> tuple[int, int]:
    """Insert the demo jobs, skipping any whose URL already exists."""
    db.ensure_initialized()
    added = skipped = 0
    for job in SAMPLE_JOBS:
        if db.job_exists_by_url(job["url"]):
            skipped += 1
            continue
        db.create_job(source=DEMO_SOURCE, **job)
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
