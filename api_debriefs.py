"""Interview debrief endpoints (mounted on the main app by ``api.py``).

Routes:
    GET    /api/jobs/{id}/debriefs                    a job's debriefs, newest interview first
    POST   /api/jobs/{id}/debriefs                    add one (validated; at most 20 per job)
    GET    /api/debriefs                              every debrief (the lessons overview groups their lessons)
    GET    /api/debriefs/{id}                         one debrief
    PUT    /api/debriefs/{id}                         replace its fields (stored feedback is kept, marked outdated)
    DELETE /api/debriefs/{id}                         delete it
    POST   /api/debriefs/{id}/feedback                AI feedback (ONE AI call; validated; stored with the debrief)
    PATCH  /api/debriefs/{id}/lessons/{lesson_id}     mark a lesson practiced / still working on it / neither

Only the feedback route spends AI credits, and it is POST. Rules and limits
live in ``modules/interview_debrief.py``.
"""

from __future__ import annotations

import logging
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator, model_validator

import db
from modules import ai_client
from modules import interview_debrief as debrief_rules

logger = logging.getLogger(__name__)

FEEDBACK_UNAVAILABLE = (
    "Could not get feedback: the AI provider is unavailable or its reply failed validation. "
    "Nothing was saved; check your AI settings and try again."
)
MAX_PROMPT_CHARS = 40_000
_FEEDBACK_MAX_TOKENS = 2500


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])

Stage = Literal["screen", "technical", "onsite", "final", "other"]


class DebriefQuestionIn(BaseModel):
    """One question they were asked, and how they answered it (optional)."""

    model_config = ConfigDict(extra="forbid")

    question: str = Field(max_length=debrief_rules.MAX_QUESTION_CHARS)
    answer: str = Field(default="", max_length=debrief_rules.MAX_ANSWER_CHARS)

    @field_validator("question", "answer")
    @classmethod
    def _clean(cls, value: str) -> str:
        return debrief_rules.clean_text(value)

    @field_validator("question")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("Each question needs some text")
        return value


class DebriefIn(BaseModel):
    """A debrief as the form sends it."""

    model_config = ConfigDict(extra="forbid")

    interview_date: str = Field(max_length=10)
    stage: Stage
    questions: list[DebriefQuestionIn] = Field(min_length=1, max_length=debrief_rules.MAX_QUESTIONS)
    answer_notes: str = Field(default="", max_length=debrief_rules.MAX_NOTES_CHARS)
    rating: StrictInt | None = Field(default=None, ge=1, le=5)
    do_differently: str = Field(default="", max_length=debrief_rules.MAX_DIFFERENTLY_CHARS)

    @field_validator("interview_date")
    @classmethod
    def _date(cls, value: str) -> str:
        problem = debrief_rules.date_problem(value)
        if problem:
            raise ValueError(problem)
        return value

    @field_validator("answer_notes", "do_differently")
    @classmethod
    def _clean(cls, value: str) -> str:
        return debrief_rules.clean_text(value)

    @model_validator(mode="after")
    def _total(self) -> DebriefIn:
        if debrief_rules.total_chars(self.fields()) > debrief_rules.MAX_TOTAL_CHARS:
            raise ValueError(f"The debrief is too long: at most {debrief_rules.MAX_TOTAL_CHARS:,} characters in total")
        return self

    def fields(self) -> dict[str, Any]:
        return {
            "interview_date": self.interview_date,
            "stage": self.stage,
            "questions": [{"question": q.question, "answer": q.answer} for q in self.questions],
            "answer_notes": self.answer_notes,
            "rating": self.rating,
            "do_differently": self.do_differently,
        }


class LessonStatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["working", "practiced"] | None


def _job_or_404(job_id: int) -> dict[str, Any]:
    job = db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


def _debrief_or_404(debrief_id: int) -> dict[str, Any]:
    row = db.get_debrief(debrief_id)
    if not row:
        raise HTTPException(status_code=404, detail="Debrief not found")
    return row


def _out(debrief_id: int) -> dict[str, Any]:
    return debrief_rules.debrief_out(_debrief_or_404(debrief_id))


def _stage_label(stage: str) -> str:
    return debrief_rules.STAGE_LABELS.get(stage, "Other")


@router.get("/api/jobs/{job_id}/debriefs")
def api_job_debriefs(job_id: int) -> list[dict[str, Any]]:
    """A job's debriefs, newest interview first."""
    _job_or_404(job_id)
    return [debrief_rules.debrief_out(r) for r in db.list_debriefs(job_id)]


@router.post("/api/jobs/{job_id}/debriefs", status_code=201)
def api_create_debrief(job_id: int, payload: DebriefIn) -> dict[str, Any]:
    """Add a debrief for a real interview. No AI call."""
    _job_or_404(job_id)
    if db.count_debriefs(job_id) >= debrief_rules.MAX_DEBRIEFS_PER_JOB:
        raise HTTPException(
            status_code=422,
            detail=f"A job can have at most {debrief_rules.MAX_DEBRIEFS_PER_JOB} debriefs. Delete an old one first.",
        )
    fields = payload.fields()
    debrief_id = db.create_debrief(job_id, fields)
    db.log_activity(job_id, "debrief", f"Interview debrief added: {_stage_label(fields['stage'])}, {fields['interview_date']}")
    return _out(debrief_id)


@router.get("/api/debriefs")
def api_all_debriefs() -> list[dict[str, Any]]:
    """Every debrief, newest interview first, with its job's title and company."""
    return [debrief_rules.debrief_out(r) for r in db.list_debriefs()]


@router.get("/api/debriefs/{debrief_id}")
def api_debrief(debrief_id: int) -> dict[str, Any]:
    return _out(debrief_id)


@router.put("/api/debriefs/{debrief_id}")
def api_update_debrief(debrief_id: int, payload: DebriefIn) -> dict[str, Any]:
    """Replace a debrief's fields. Stored feedback stays and is reported as outdated when the inputs changed."""
    _debrief_or_404(debrief_id)
    db.update_debrief(debrief_id, payload.fields())
    return _out(debrief_id)


@router.delete("/api/debriefs/{debrief_id}")
def api_delete_debrief(debrief_id: int) -> dict[str, str]:
    row = _debrief_or_404(debrief_id)
    db.delete_debrief(debrief_id)
    db.log_activity(row["job_id"], "debrief", f"Interview debrief deleted: {_stage_label(row.get('stage', ''))}, "
                                              f"{row.get('interview_date')}")
    return {"status": "ok"}


@router.post("/api/debriefs/{debrief_id}/feedback")
def api_debrief_feedback(debrief_id: int) -> dict[str, Any]:
    """AI feedback on a debrief: per question what a strong answer covers, feedback on noted answers, 2-3 lessons.

    One AI call. The reply is validated strictly; on a provider failure or an
    invalid reply nothing is stored (502) and earlier feedback is kept.
    Lessons whose text is unchanged keep their practiced / working status.
    """
    row = _debrief_or_404(debrief_id)
    job = _job_or_404(row["job_id"])
    current = debrief_rules.debrief_out(row)
    prompt = debrief_rules.build_feedback_prompt(job, current)
    if len(prompt) > MAX_PROMPT_CHARS:
        raise HTTPException(status_code=422, detail="This debrief is too long to send for feedback. Shorten the answers.")
    try:
        result = ai_client.call_ai_json(prompt, system=debrief_rules.FEEDBACK_SYSTEM, max_tokens=_FEEDBACK_MAX_TOKENS)
        _, model = ai_client.active_model()
        record = debrief_rules.feedback_record(result, current, model or "")
    except Exception as e:
        logger.warning("Debrief feedback failed for debrief %s: %s", debrief_id, e)
        raise HTTPException(status_code=502, detail=FEEDBACK_UNAVAILABLE) from e
    previous = {
        lesson["text"].lower(): lesson["status"]
        for lesson in (current.get("feedback") or {}).get("lessons", [])
    }
    for lesson in record["lessons"]:
        lesson["status"] = previous.get(lesson["text"].lower())
    db.set_debrief_feedback(debrief_id, record)
    db.log_activity(row["job_id"], "debrief", "Interview feedback generated")
    return _out(debrief_id)


@router.patch("/api/debriefs/{debrief_id}/lessons/{lesson_id}")
def api_lesson_status(debrief_id: int, lesson_id: str, payload: LessonStatusIn) -> dict[str, Any]:
    """Mark one lesson "practiced", "working" (still working on it) or neither (null)."""
    row = _debrief_or_404(debrief_id)
    feedback = debrief_rules.stored_feedback(row.get("feedback"))
    if not feedback or not debrief_rules.set_lesson_status(feedback, lesson_id, payload.status):
        raise HTTPException(status_code=404, detail="Lesson not found")
    db.set_debrief_feedback(debrief_id, feedback)
    return _out(debrief_id)
