"""Resume tailoring engine — reorders bullets and rewrites summary per JD."""

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Inches, Pt

from config import MASTER_RESUME_PATH
from modules.ai_client import call_ai_json

TAILORING_PROMPT = """You are a resume tailoring assistant. Given a job description and a master resume (as JSON), your job is to:

1. Rewrite the professional summary (2-3 sentences) to align with this specific role. Keep it factual — only reference real experience from the master resume.
2. For each job in the experience section, reorder the bullets so the most relevant ones for this JD appear first. Do NOT add, remove, or rewrite bullets — only reorder them.
3. Return a JSON object with the same structure as the master resume, but with the summary rewritten and bullets reordered.

JOB DESCRIPTION:
{jd_text}

MASTER RESUME:
{master_resume_json}

Respond ONLY with valid JSON matching the master resume structure. No markdown, no preamble."""


def tailor_resume(job: dict[str, Any]) -> dict[str, Any]:
    """Generate a tailored resume for a specific job.

    Args:
        job: Job record dict with description_raw field.

    Returns:
        Tailored resume dict (same structure as master_resume.json).
    """
    master = _load_master_resume()
    jd_text = job.get("description_raw", "")

    if not jd_text or len(jd_text.strip()) < 50:
        # Not enough JD text to tailor — return master as-is
        return master

    prompt = TAILORING_PROMPT.replace(
        "{jd_text}", jd_text[:6000]
    ).replace(
        "{master_resume_json}", json.dumps(master, indent=2)
    )

    tailored = call_ai_json(prompt, max_tokens=8192)

    # Validate: ensure no bullets were added or removed
    tailored = _validate_tailored(tailored, master)

    return tailored


def generate_resume_docx(resume: dict[str, Any], output_path: str) -> None:
    """Generate a .docx resume from the tailored resume dict.

    Args:
        resume: Resume dict (same structure as master_resume.json).
        output_path: Path to save the .docx file.
    """
    doc = Document()

    # Set default font
    style = doc.styles["Normal"]
    font = style.font
    font.name = "Calibri"
    font.size = Pt(10)

    # Narrow margins
    for section in doc.sections:
        section.top_margin = Inches(0.5)
        section.bottom_margin = Inches(0.5)
        section.left_margin = Inches(0.7)
        section.right_margin = Inches(0.7)

    # Contact header
    contact = resume.get("contact", {})
    header = doc.add_paragraph()
    header.alignment = WD_ALIGN_PARAGRAPH.CENTER
    name_run = header.add_run(contact.get("name", ""))
    name_run.bold = True
    name_run.font.size = Pt(16)
    header.add_run("\n")
    contact_line = " | ".join(filter(None, [
        contact.get("location"),
        contact.get("email"),
        contact.get("linkedin"),
        contact.get("github"),
    ]))
    contact_run = header.add_run(contact_line)
    contact_run.font.size = Pt(9)

    # Professional Summary
    _add_section_heading(doc, "Professional Summary")
    summary_para = doc.add_paragraph(resume.get("summary", ""))
    summary_para.paragraph_format.space_after = Pt(6)

    # Experience
    _add_section_heading(doc, "Professional Experience")
    for exp in resume.get("experience", []):
        # Title and company line
        title_para = doc.add_paragraph()
        title_para.paragraph_format.space_before = Pt(6)
        title_para.paragraph_format.space_after = Pt(2)
        title_run = title_para.add_run(f"{exp.get('title', '')}")
        title_run.bold = True
        title_para.add_run(f" — {exp.get('company', '')}")

        # Dates
        dates_para = doc.add_paragraph()
        dates_para.paragraph_format.space_before = Pt(0)
        dates_para.paragraph_format.space_after = Pt(2)
        dates_run = dates_para.add_run(exp.get("dates", ""))
        dates_run.italic = True
        dates_run.font.size = Pt(9)

        # Bullets
        for bullet in exp.get("bullets", []):
            bullet_para = doc.add_paragraph(bullet, style="List Bullet")
            bullet_para.paragraph_format.space_before = Pt(0)
            bullet_para.paragraph_format.space_after = Pt(1)
            for run in bullet_para.runs:
                run.font.size = Pt(9.5)

    # Certifications
    certs = resume.get("certifications", [])
    if certs:
        _add_section_heading(doc, "Certifications")
        for cert in certs:
            doc.add_paragraph(cert, style="List Bullet")

    # Education (master_resume.json stores this as a list of entries)
    education = resume.get("education", [])
    if isinstance(education, dict):  # tolerate a legacy single-entry dict
        education = [education]
    if education:
        _add_section_heading(doc, "Education")
        for edu in education:
            edu_para = doc.add_paragraph()
            edu_run = edu_para.add_run(edu.get("degree", ""))
            edu_run.bold = True
            detail = ", ".join(
                filter(None, [edu.get("school", ""), str(edu.get("year", "")).strip()])
            )
            if detail:
                edu_para.add_run(f" — {detail}")

    # Skills
    skills = resume.get("skills", {})
    if skills:
        _add_section_heading(doc, "Skills")
        if isinstance(skills, dict):
            for category, items in skills.items():
                if not items:
                    continue
                values = ", ".join(items) if isinstance(items, list) else str(items)
                skill_para = doc.add_paragraph()
                label_run = skill_para.add_run(
                    f"{str(category).replace('_', ' ').title()}: "
                )
                label_run.bold = True
                skill_para.add_run(values)
        elif isinstance(skills, list):
            doc.add_paragraph(", ".join(str(s) for s in skills))

    # Awards
    awards = resume.get("awards", [])
    if awards:
        _add_section_heading(doc, "Awards")
        for award in awards:
            award_para = doc.add_paragraph()
            award_run = award_para.add_run(award.get("name", ""))
            award_run.bold = True
            award_para.add_run(f" — {award.get('org', '')}")

    # Ensure output directory exists
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    doc.save(output_path)


def _add_section_heading(doc: Document, text: str) -> None:
    """Add a formatted section heading with a bottom border."""
    heading = doc.add_paragraph()
    heading.paragraph_format.space_before = Pt(10)
    heading.paragraph_format.space_after = Pt(4)
    run = heading.add_run(text.upper())
    run.bold = True
    run.font.size = Pt(11)


@lru_cache(maxsize=1)
def _load_master_resume() -> dict[str, Any]:
    """Load the master resume JSON file (cached after first read)."""
    with open(MASTER_RESUME_PATH, encoding="utf-8") as f:
        return json.load(f)


def _validate_tailored(tailored: dict[str, Any], master: dict[str, Any]) -> dict[str, Any]:
    """Validate that the tailored resume hasn't added/removed bullets.

    If validation fails, fall back to master bullets in original order.
    """
    master_exp = master.get("experience", [])
    tailored_exp = tailored.get("experience", [])

    for i, master_job in enumerate(master_exp):
        if i >= len(tailored_exp):
            # Tailored resume is missing experience entries — add them back
            tailored_exp.append(master_job)
            continue

        master_bullets = set(master_job.get("bullets", []))
        tailored_bullets = tailored_exp[i].get("bullets", [])
        tailored_set = set(tailored_bullets)

        if master_bullets != tailored_set:
            # Bullets were added or removed — revert to master bullets
            tailored_exp[i]["bullets"] = master_job["bullets"]

        # Preserve title/company/dates from master
        tailored_exp[i]["title"] = master_job["title"]
        tailored_exp[i]["company"] = master_job["company"]
        tailored_exp[i]["dates"] = master_job["dates"]

    tailored["experience"] = tailored_exp

    # Preserve contact, certifications, education, skills, awards from master
    tailored["contact"] = master.get("contact", {})
    tailored["certifications"] = master.get("certifications", [])
    tailored["education"] = master.get("education", [])
    tailored["skills"] = master.get("skills", {})
    tailored["awards"] = master.get("awards", [])

    # The summary may be rewritten for the role, but never blank or non-text —
    # fall back to the master summary if the model returned nothing usable.
    summary = tailored.get("summary")
    if not isinstance(summary, str) or not summary.strip():
        tailored["summary"] = master.get("summary", "")

    return tailored
