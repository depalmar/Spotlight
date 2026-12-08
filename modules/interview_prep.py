"""AI-powered interview preparation question generator."""

import json
import logging
from typing import Any

from config import CANDIDATE_PROFILE_PATH
from modules.ai_client import call_ai_json, sanitize_prompt_input

logger = logging.getLogger(__name__)


def _load_profile() -> dict[str, Any]:
    try:
        with open(CANDIDATE_PROFILE_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


PREP_PROMPT = """You are an expert interview coach. Given the job description and candidate profile below, generate targeted interview preparation questions.

JOB:
Title: {title}
Company: {company}
Description: {description}

CANDIDATE PROFILE:
{profile}

Generate 12-15 specific, thoughtful interview questions organized into these categories:
1. **Behavioral** (4-5 questions) — STAR-format questions about leadership, conflict, failure, collaboration that relate to this specific role
2. **Technical** (4-5 questions) — Deep technical questions based on the job requirements and tech stack
3. **Company Fit** (2-3 questions) — Questions about why this company, culture alignment, mission fit
4. **Questions to Ask** (2-3 questions) — Smart questions the candidate should ask the interviewer

Return ONLY valid JSON:
{{
  "behavioral": ["question1", "question2", ...],
  "technical": ["question1", "question2", ...],
  "company_fit": ["question1", "question2", ...],
  "questions_to_ask": ["question1", "question2", ...]
}}

Make questions SPECIFIC to this role at {company} — not generic. Reference actual requirements from the JD."""


def generate_interview_questions(job: dict[str, Any]) -> dict[str, list[str]]:
    """Generate tailored interview prep questions for a job.

    Args:
        job: Job record dict with title, company, description_raw fields.

    Returns:
        Dict with category keys mapping to lists of question strings.
    """
    profile = _load_profile()
    description = job.get("description_raw") or job.get("description") or ""

    prompt = (
        PREP_PROMPT
        .replace("{title}", sanitize_prompt_input(job.get("title", "")))
        .replace("{company}", sanitize_prompt_input(job.get("company", "")))
        .replace("{description}", sanitize_prompt_input(description[:6000]))
        .replace("{profile}", json.dumps(profile, indent=2)[:3000])
    )

    # Let failures propagate so callers surface a real error instead of
    # persisting a fake "Generation failed" question. Both api.py and app.py
    # wrap this call in their own try/except.
    result = call_ai_json(prompt, max_tokens=4096)

    validated: dict[str, list[str]] = {}
    for key in ["behavioral", "technical", "company_fit", "questions_to_ask"]:
        items = result.get(key, [])
        if isinstance(items, list):
            validated[key] = [str(q) for q in items if q]
        else:
            validated[key] = []

    return validated
