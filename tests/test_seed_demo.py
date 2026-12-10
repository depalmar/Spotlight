"""Tests for seed_demo.py — opt-in demo data."""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import config
import db
import seed_demo
from modules import output_files

ROOT = Path(__file__).parent.parent


def _demo_files() -> list[str]:
    return sorted(f["name"] for f in output_files.list_files())


def test_seed_is_idempotent_and_clear_removes(tmp_db):
    added, skipped = seed_demo.seed()
    assert added == len(seed_demo.SAMPLE_JOBS)
    assert skipped == 0
    files = _demo_files()
    assert files

    # Re-running adds nothing (URLs already exist) and writes no more files.
    added2, skipped2 = seed_demo.seed()
    assert added2 == 0
    assert skipped2 == len(seed_demo.SAMPLE_JOBS)
    assert _demo_files() == files
    assert len(db.get_all_jobs()) == len(seed_demo.SAMPLE_JOBS)

    # Demo jobs are tagged and removable.
    jobs = db.get_all_jobs()
    assert all(j["source"] == seed_demo.DEMO_SOURCE for j in jobs if j["url"].startswith("https://demo.example"))

    removed = seed_demo.clear()
    assert removed == len(seed_demo.SAMPLE_JOBS)
    assert _demo_files() == []  # sample documents go too
    with db.get_db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM status_history").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM activity_log").fetchone()[0] == 0
    assert seed_demo.clear() == 0  # nothing left to remove


def test_main_clear_flag(tmp_db):
    seed_demo.main([])           # seed
    assert len(db.get_all_jobs()) == len(seed_demo.SAMPLE_JOBS)
    seed_demo.main(["--clear"])  # clear
    assert db.get_all_jobs() == []


def test_demo_data_fills_every_screen(tmp_db):
    """Scores, skills, stages and dated history, so analytics has something to show."""
    from modules import insights
    from modules.scorer import is_ai_scored, score_confidence

    seed_demo.seed()
    jobs = db.get_all_jobs()
    assert len(jobs) >= 28
    assert len({j["company"] for j in jobs}) >= 15
    assert all(is_ai_scored(j) for j in jobs)
    assert {j["status"] for j in jobs} >= {"saved", "applied", "screen", "interview", "offer", "rejected", "withdrawn"}
    assert {j["remote_policy"] for j in jobs} == {"remote", "hybrid", "onsite", "unknown"}
    fits = [j["score_role_fit"] for j in jobs]
    assert any(f >= 70 for f in fits) and any(55 <= f < 70 for f in fits) and any(f < 55 for f in fits)
    assert sum(1 for j in jobs if j.get("salary_posted_min")) >= 20
    assert any(not score_confidence(j)["remote"] for j in jobs)  # some placeholders to show "No data"
    with db.get_db() as conn:
        history = [dict(r) for r in conn.execute("SELECT * FROM status_history")]
    out = insights.build_insights(jobs, history, "2030-01-01")
    assert out["skills"]["matched"] and out["skills"]["gaps"]
    assert any(s["median_days"] is not None for s in out["funnel"]["stages"])
    assert out["funnel"]["response_rate"] is not None
    assert any(j.get("follow_up_date") for j in jobs) and any(j.get("applied_date") for j in jobs)

    # Dated sensibly: nothing in the future, and something happened this week.
    now = datetime.now(timezone.utc) + timedelta(minutes=1)
    stamps = [datetime.fromisoformat(h["changed_at"].replace("Z", "+00:00")) for h in history]
    assert stamps and all(s <= now for s in stamps)
    assert sum(1 for s in stamps if s >= now - timedelta(days=7)) >= 5
    today = datetime.now().date().isoformat()
    assert any(j["follow_up_date"] and j["follow_up_date"] < today for j in jobs)  # one overdue
    assert any(j["applied_date"] and j["applied_date"] >= (datetime.now().date() - timedelta(days=7)).isoformat() for j in jobs)


def test_demo_postings_are_full_and_marked(tmp_db):
    seed_demo.seed()
    for job in db.get_all_jobs():
        text = job["description_raw"]
        assert text.count("<p>") >= 3 and text.count("<li>") >= 4 and "<h3>" in text
        assert "Demo posting: made-up sample data" in text
        assert job["url"].startswith("https://demo.example/")
        rf = job["score_breakdown"]["role_fit"]
        assert rf["rationale"] and rf["matching_skills"]
        assert rf["title_alignment"] in {"exact", "close", "adjacent", "weak"}


def test_demo_company_intel(tmp_db):
    """Five demo companies carry sourced (made-up) intel whose competitors are other demo jobs."""
    from modules import company_intel
    from modules.scorer import _score_company

    seed_demo.seed()
    jobs = db.get_all_jobs()
    with_intel = [j for j in jobs if j.get("company_notes")]
    assert {j["company"] for j in with_intel} == {
        "Harbor AI", "Lumen Forge", "Meridian Robotics", "Tamarack Cloud", "Wrenfield Payments",
    }
    # Intel is per company: every job at those companies has it.
    assert all(j.get("company_notes") for j in jobs if j["company"] in seed_demo._DEMO_INTEL)
    for job in with_intel:
        notes = json.loads(job["company_notes"])
        assert notes["version"] == 2 and notes["basis"] == "web_search"
        assert company_intel.validate_stored_notes(notes, company=job["company"]) == notes
        assert notes["company_summary"].startswith("Demo data, made up:")
        assert all(s["domain"].endswith(".demo.example") and "(demo)" in s["title"] for s in notes["sources"])
        assert job["score_company"] == round(_score_company(job), 1)  # derived from the intel
    lumen = next(j for j in with_intel if j["company"] == "Lumen Forge")
    view = company_intel.intel_view(lumen, jobs)
    linked = {c["name"] for c in view["competitors"] if c["pipeline_jobs"]}
    assert linked == {"Harbor AI", "Orchard Systems"}
    assert view["compare"][0]["company"] == "Lumen Forge" and len(view["compare"]) > 5


def test_demo_ai_risk_and_prep(tmp_db):
    seed_demo.seed()
    jobs = db.get_all_jobs()
    risk = [j for j in jobs if j.get("ai_risk")]
    assert len(risk) >= 10 and {j["ai_risk"]["level"] for j in risk} == {"low", "medium", "high"}
    interviewing = [j for j in jobs if j["status"] == "interview"]
    assert interviewing and all("## Interview prep" in (j.get("interview_notes") or "") for j in interviewing)


def test_demo_documents(tmp_db):
    """Sample résumés, cover letters and tailoring notes, built from the demo résumé and tied to demo jobs."""
    from docx import Document

    from modules.ats import inspect_docx

    seed_demo.seed()
    jobs = {j["id"]: j for j in db.get_all_jobs()}
    files = output_files.list_files()
    kinds = {f["kind"] for f in files}
    assert kinds == {"resume", "cover_letter", "tailoring"}
    assert all(f["job_id"] in jobs for f in files)
    resumes = [f for f in files if f["kind"] == "resume"]
    assert len(resumes) == len(seed_demo._DEMO_DOCS)
    for f in resumes:
        job = jobs[f["job_id"]]
        path = Path(config.OUTPUT_DIR) / f["name"]
        assert Path(job["tailored_resume_path"]).resolve() == path.resolve()
        assert "## Tailored for:" in job["tailoring_notes"]
        assert all(c["passed"] for c in inspect_docx(path)["checks"])
    for f in (f for f in files if f["kind"] == "cover_letter"):
        job = jobs[f["job_id"]]
        doc = Document(Path(config.OUTPUT_DIR) / f["name"])
        assert doc.paragraphs[0].text.startswith("Nora Halvorsen")  # the demo candidate, not the user's résumé
        assert "## Cover letter for" in job["interview_notes"]
    # Files lists the readable Word notes; the JSON beside each stays for the exports.
    tailoring = [f for f in files if f["kind"] == "tailoring"]
    assert tailoring and all(f["name"].endswith(".docx") for f in tailoring)
    for f in tailoring:
        doc = Document(Path(config.OUTPUT_DIR) / f["name"])
        assert doc.paragraphs[0].text == "Tailoring notes"
        data = json.loads((Path(config.OUTPUT_DIR) / f["name"].replace(".docx", ".json")).read_text(encoding="utf-8"))
        assert data["demo_seed"] is True and "tailored_summary" not in data

    # Every featured bullet is a real bullet of the demo résumé (tailoring only reorders).
    resume = json.loads((ROOT / "master_resume.example.json").read_text(encoding="utf-8"))
    bullets = {b for exp in resume["experience"] for b in exp["bullets"]}
    for doc in seed_demo._DEMO_DOCS.values():
        assert set(doc["featured"]) <= bullets


def test_seed_never_overwrites_and_clear_keeps_other_files(tmp_db):
    out = Path(config.OUTPUT_DIR)
    out.mkdir(parents=True, exist_ok=True)
    # Left over from an earlier database whose ids the demo jobs will reuse.
    mine = {out / f"resume_{i}.docx": f"mine {i}".encode() for i in range(1, 60)}
    for path, data in mine.items():
        path.write_bytes(data)
    real = db.create_job(title="Real job", company="Real Co", url="https://example.com/real")
    real_letter = out / "cover_letter_999.docx"
    real_letter.write_bytes(b"real letter")
    db.update_job(real, cover_letter_path=str(real_letter))
    notes = out / "notes.txt"
    notes.write_text("mine", encoding="utf-8")

    seed_demo.seed()
    assert all(p.read_bytes() == data for p, data in mine.items())
    seed_demo.clear()
    assert all(p.read_bytes() == data for p, data in mine.items())
    assert real_letter.read_bytes() == b"real letter" and notes.exists()
    assert [j["title"] for j in db.get_all_jobs()] == ["Real job"]


def test_demo_resume_is_complete_and_fictional():
    from modules.ats import ats_report

    resume = json.loads((ROOT / "master_resume.example.json").read_text(encoding="utf-8"))
    assert set(resume) == {"contact", "summary", "experience", "education", "certifications", "skills"}
    assert resume["contact"]["name"] == "Nora Halvorsen"
    assert resume["contact"]["email"].endswith("@example.com")
    assert re.fullmatch(r"\(\d{3}\) 555-01\d{2}", resume["contact"]["phone"])  # reserved fictional range
    assert all(".example.com/" in resume["contact"][k] for k in ("linkedin", "github"))
    roles = resume["experience"][:4]
    assert all(set(r) == {"title", "company", "dates", "bullets"} for r in resume["experience"])
    assert all(4 <= len(r["bullets"]) <= 6 for r in roles)
    assert all(re.search(r"\d", b) for r in roles for b in r["bullets"])  # quantified
    assert resume["experience"][-1]["title"] == "Open-source and community projects"
    assert len(resume["skills"]) >= 4 and resume["education"] and resume["certifications"]
    report = ats_report(resume, None)
    assert all(c["passed"] for c in report["section_checks"] + report["format_checks"])

    # The example profile describes the same person.
    profile = json.loads((ROOT / "candidate_profile.example.json").read_text(encoding="utf-8"))
    resume_skills = {s.lower() for items in resume["skills"].values() for s in items}
    assert {s.lower() for s in profile["ai_ml_skills"]} <= resume_skills
    assert {"python", "go", "kubernetes", "kafka"} <= {s.lower() for s in profile["core_skills"]}
    assert all("<" not in c["criterion"] for c in profile["role_fit_criteria"])


# --- Records for the newer screens -------------------------------------------------------

def _example_profile():
    """The demo's gaps depend on the profile: use the example one, as a recording does."""
    from unittest.mock import patch

    return patch("config.CANDIDATE_PROFILE_PATH", ROOT / "candidate_profile.example.json")


def test_demo_extras_pass_the_app_checks_and_clear_removes_them(tmp_db):
    from modules import career_path, gap_plan, insights, interview_debrief

    with _example_profile():
        seed_demo.seed()
        seed_demo.seed()  # a re-run adds nothing twice
        debriefs = db.list_debriefs()
        assert len(debriefs) == sum(len(v) for v in seed_demo._DEMO_DEBRIEFS.values())
        out = [interview_debrief.debrief_out(d) for d in debriefs]
        reviewed = [d for d in out if d.get("feedback")]
        assert len(reviewed) == len(out) - 1  # the newest still waits for "Get feedback"
        assert not any(d.get("feedback_outdated") for d in out)
        assert {lesson["status"] for d in reviewed for lesson in d["feedback"]["lessons"]} == {
            "working", "practiced", None}
        jobs = {j["id"]: j for j in db.get_all_jobs()}
        assert all(jobs[d["job_id"]]["status"] in ("screen", "interview", "offer") for d in debriefs)

        plan = db.get_latest_career_plan()
        assert (plan["target"], plan["target_kind"], plan["months"]) == ("Engineering Manager", "title", 6)
        stored = career_path.stored_plan(plan["plan"], plan["months"], plan["baseline"].get("gaps"))
        assert len(stored["stages"]) == 3
        assert career_path.clean_progress(plan["progress"], stored) == seed_demo._DEMO_PLAN_PROGRESS
        linked = {r["job_id"] for st in stored["stages"] for r in st["roles"] if "job_id" in r}
        assert {jobs[i]["title"] for i in linked} == {"Engineering Manager, API",
                                                     "Engineering Manager, Developer Platform"}

        profile = json.loads((ROOT / "candidate_profile.example.json").read_text(encoding="utf-8"))
        gaps = gap_plan.top_gaps(db.get_all_jobs(), profile)
        view = gap_plan.view(db.get_meta(gap_plan.META_KEY), gaps, cost={}, running=False, problem="")
        assert len(view["recommendations"]["items"]) == len(gaps) and not view["outdated"]

        summary = insights.ai_risk_summary(db.get_all_jobs())
        assert len(summary["by_month"]) >= 2
        assert len(summary["by_role"]) >= 6

    assert seed_demo.clear() == len(seed_demo.SAMPLE_JOBS)
    assert db.list_debriefs() == []
    assert db.get_latest_career_plan() is None
    assert db.get_meta(gap_plan.META_KEY) is None
    assert db.get_meta(seed_demo.DEMO_RECORDS_KEY) is None


def test_demo_extras_never_replace_or_remove_the_users_own(tmp_db):
    from modules import gap_plan

    mine = {"version": 1, "items": [], "note": "made by the user"}
    db.set_meta(gap_plan.META_KEY, json.dumps(mine))
    plan_id = db.create_career_plan(target="Principal Engineer", target_kind="custom", target_job_id=None,
                                    months=12, current_role=None, plan={"stages": []}, baseline={}, model=None)
    with _example_profile():
        seed_demo.seed()
    assert db.get_latest_career_plan()["id"] == plan_id
    assert json.loads(db.get_meta(gap_plan.META_KEY)) == mine
    seed_demo.clear()
    assert db.get_career_plan(plan_id) is not None
    assert json.loads(db.get_meta(gap_plan.META_KEY)) == mine


def test_clear_keeps_recommendations_made_after_seeding(tmp_db):
    from modules import gap_plan

    with _example_profile():
        seed_demo.seed()
    real = json.loads(db.get_meta(gap_plan.META_KEY))
    real["generated_at"] = "2030-01-01T00:00:00Z"  # a real run since replaced the seeded ones
    db.set_meta(gap_plan.META_KEY, json.dumps(real))
    seed_demo.clear()
    assert json.loads(db.get_meta(gap_plan.META_KEY))["generated_at"] == "2030-01-01T00:00:00Z"


def test_demo_conversations_link_seeded_jobs(tmp_db):
    with _example_profile():
        seed_demo.seed()
    state = seed_demo.demo_conversations()
    assert state["version"] == 2 and state["activeId"] == "demo-offers"
    ids = {j["id"] for j in db.get_all_jobs()}
    convs = {c["id"]: c for c in state["conversations"]}
    assert convs["demo-offers"]["pinned"] is True
    links = {int(n) for n in re.findall(r"\(job:(\d+)\)", convs["demo-offers"]["messages"][1]["content"])}
    assert len(links) == 2 and links <= ids
    practice = convs["demo-practice"]
    assert practice["type"] == "interview" and practice["job"]["id"] in ids
    assert sum(m["role"] == "user" for m in practice["messages"]) == 2
    for conv in state["conversations"]:
        assert conv["messages"] and all(m["role"] in ("user", "assistant") and m["content"] for m in conv["messages"])
    seed_demo.clear()
    assert seed_demo.demo_conversations()["conversations"] == []
