"""Export master_resume.json to a recruiter-friendly .docx file."""

from __future__ import annotations

import json
import re
from pathlib import Path

from docx import Document  # type: ignore[import-not-found]

ROOT = Path(__file__).resolve().parents[1]
INPUT_PATH = ROOT / "master_resume.json"
OUTPUT_DIR = ROOT / "output"  # gitignored


def output_path_for(name: str) -> Path:
    """e.g. 'Nora Halvorsen' -> output/Nora_Halvorsen_Full_Resume.docx; falls back to Full_Resume.docx."""
    slug = re.sub(r"[^A-Za-z0-9]+", "_", name or "").strip("_")
    return OUTPUT_DIR / (f"{slug}_Full_Resume.docx" if slug else "Full_Resume.docx")


def add_heading_line(document: Document, name: str, contact_parts: list[str]) -> None:
    heading = document.add_paragraph()
    run = heading.add_run(name)
    run.bold = True
    run.font.size = run.font.size
    heading.alignment = 1  # center

    contact = document.add_paragraph(" | ".join(contact_parts))
    contact.alignment = 1  # center


def add_section_title(document: Document, title: str) -> None:
    paragraph = document.add_paragraph()
    run = paragraph.add_run(title.upper())
    run.bold = True


def add_bullets(document: Document, bullets: list[str]) -> None:
    for bullet in bullets:
        document.add_paragraph(bullet, style="List Bullet")


def main() -> None:
    data = json.loads(INPUT_PATH.read_text(encoding="utf-8"))
    doc = Document()

    contact = data.get("contact", {})
    name = contact.get("name", "Resume")
    contact_parts = [
        contact.get("location", ""),
        contact.get("email", ""),
        contact.get("linkedin", ""),
        contact.get("github", ""),
    ]
    contact_parts = [part for part in contact_parts if part]

    add_heading_line(doc, name, contact_parts)

    summary = data.get("summary")
    if summary:
        add_section_title(doc, "Summary")
        doc.add_paragraph(summary)

    experience = data.get("experience", [])
    if experience:
        add_section_title(doc, "Experience")
        for role in experience:
            title = role.get("title", "")
            company = role.get("company", "")
            dates = role.get("dates", "")
            role_line = " | ".join([part for part in [title, company, dates] if part])
            line = doc.add_paragraph()
            run = line.add_run(role_line)
            run.bold = True
            add_bullets(doc, role.get("bullets", []))

    projects = data.get("projects", [])
    if projects:
        add_section_title(doc, "Projects")
        for project in projects:
            line = doc.add_paragraph()
            run = line.add_run(project.get("name", "Project"))
            run.bold = True
            url = project.get("url")
            if url:
                line.add_run(f" — {url}")
            description = project.get("description")
            if description:
                doc.add_paragraph(description, style="List Bullet")
            stack = project.get("stack", [])
            if stack:
                doc.add_paragraph(f"Stack: {', '.join(stack)}", style="List Bullet")

    publications = data.get("publications", [])
    if publications:
        add_section_title(doc, "Publications")
        for publication in publications:
            line = doc.add_paragraph()
            title_run = line.add_run(publication.get("title", "Publication"))
            title_run.bold = True
            publisher = publication.get("publisher")
            date = publication.get("date")
            tail = " | ".join([part for part in [publisher, date] if part])
            if tail:
                line.add_run(f" — {tail}")
            url = publication.get("url")
            if url:
                doc.add_paragraph(url, style="List Bullet")
            highlights = publication.get("highlights", [])
            add_bullets(doc, highlights)

    education = data.get("education", [])
    if education:
        add_section_title(doc, "Education")
        for entry in education:
            parts = [entry.get("degree", ""), entry.get("school", ""), entry.get("year", "")]
            doc.add_paragraph(" | ".join([part for part in parts if part]))

    certifications = data.get("certifications", [])
    if certifications:
        add_section_title(doc, "Certifications")
        for cert in certifications:
            doc.add_paragraph(cert, style="List Bullet")

    awards = data.get("awards", [])
    if awards:
        add_section_title(doc, "Awards")
        for award in awards:
            doc.add_paragraph(award, style="List Bullet")

    skills = data.get("skills", {})
    if skills:
        add_section_title(doc, "Skills")
        for category, values in skills.items():
            if not values:
                continue
            line = doc.add_paragraph()
            run = line.add_run(f"{category.capitalize()}: ")
            run.bold = True
            line.add_run(", ".join(values))

    output_path = output_path_for(contact.get("name", ""))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(output_path)
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
