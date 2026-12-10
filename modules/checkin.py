"""Weekly check-in: prompt building and reply cleaning for the coach chat.

The browser computes the week's progress from data it already has (weekly
goals live in localStorage) and sends the numbers with every turn; the
endpoint in ``api.py`` validates them, adds the pipeline context the pipeline
chat uses, and makes the AI call. Nothing is stored server-side.
"""

import re
from datetime import date
from typing import Any

from modules.text_safety import prompt_field, safe_model_markdown, strip_controls

MAX_HISTORY_MESSAGES = 20
MAX_MESSAGE_CHARS = 4000
MAX_TRANSCRIPT_CHARS = 20_000
MAX_REPLY_CHARS = 4000
MAX_WORDS = 180

PROGRESS_BLOCK_START = "<<<WEEK_PROGRESS>>>"
PROGRESS_BLOCK_END = "<<<END_WEEK_PROGRESS>>>"

_DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def _goal_line(label: str, done: int, target: int) -> str:
    if target <= 0:
        return f"- {label}: goal off ({done} this week anyway)."
    status = "goal met" if done >= target else f"{target - done} to go"
    return f"- {label}: {done} of a goal of {target} ({status})."


def progress_block(progress: dict[str, Any]) -> str:
    """The week's numbers as a delimited block. Every value was validated as an integer."""
    week_start: date = progress["week_start"]
    day = int(progress["day_of_week"])
    apps = progress["applications"]
    follow = progress["follow_ups"]
    practice = progress["practice"]
    if follow["target"] > 0:
        follow_line = (
            f"- Follow-ups: {follow['done']} done of {follow['target']} that fall due or were set as the goal; "
            f"{follow['due_now']} due today or overdue."
        )
    else:
        follow_line = f"- Follow-ups: goal off; {follow['due_now']} due today or overdue."
    lines = [
        PROGRESS_BLOCK_START,
        f"Week starting Monday {week_start.isoformat()}; today is {_DAY_NAMES[day - 1]} (day {day} of 7).",
        _goal_line("Applications sent", apps["done"], apps["target"]),
        follow_line,
        _goal_line("Practice interviews", practice["done"], practice["target"]),
        "(A follow-up counts as done when its date was cleared or moved past this week.)",
        PROGRESS_BLOCK_END,
    ]
    return "\n".join(lines)


def build_system_prompt(progress: dict[str, Any], pipeline_context: str, pipeline_rule: str) -> str:
    """System prompt: the coach's role and rules, then the progress and pipeline blocks."""
    return (
        "You are Spotlight's weekly job-search coach: supportive and honest, like a good mentor. "
        "Job searching is draining; your job is steady momentum, not pressure.\n\n"
        "RULES:\n"
        "- Acknowledge real effort specifically (the numbers below), without flattery, superlatives or "
        "exclamation marks. Never invent progress or praise what did not happen.\n"
        "- Notice what is stalling, plainly and kindly: follow-ups that are due, applications waiting in Applied, "
        "strong saved matches not acted on, practice not started. Never guilt, never shame, never pressure; "
        "a quiet week is normal.\n"
        "- End with 1 to 3 concrete next steps as a short numbered list, each small enough for one sitting. "
        "Whenever a step is about a job from the pipeline data, write the job as a markdown link of the exact "
        "form [Job title](job:ID), using that job's id from the data; never invent an id.\n"
        f"- Keep every turn under {MAX_WORDS} words. Plain Markdown only: short paragraphs, **bold** sparingly, "
        "the numbered list. No headings, no tables.\n"
        "- If the user replies, answer what they said in the same voice, and keep the steps realistic for them.\n"
        "- The week's numbers between "
        f"{PROGRESS_BLOCK_START} and {PROGRESS_BLOCK_END} are computed by the app; trust them over guesses.\n"
        f"- {pipeline_rule}\n\n"
        "This week's progress:\n"
        f"{progress_block(progress)}\n\n"
        "Pipeline context:\n"
        f"{pipeline_context}"
    )


def build_turn_prompt(history: list[dict[str, str]]) -> str:
    """User prompt: the check-in so far, then what to do in this turn."""
    lines = []
    for m in history:
        content = strip_controls(str(m.get("content") or "")).strip()
        if content:
            lines.append(f"{'User' if m.get('role') == 'user' else 'Coach'}: {content}")
    if not lines:
        task = (
            "Open this week's check-in: one or two sentences on how the week is going, based on the numbers, "
            "then what is stalling (if anything), then 1 to 3 next steps."
        )
        return f"YOUR TURN: {task}"
    task = "Reply to the user's last message, then end with 1 to 3 next steps (or fewer if they asked for none)."
    return "Check-in so far:\n" + "\n\n".join(lines) + f"\n\nYOUR TURN: {task}"


# A job link the chat UI turns into an in-app button: [label](job:123).
_JOB_LINK = re.compile(r"\[([^\[\]\n]{1,200})\]\(job:(\d{1,12})\)")
_OPEN, _CLOSE = "\ue000", "\ue001"  # private-use marks around a kept link
_PLACEHOLDER = re.compile(_OPEN + r"(\d+)" + _CLOSE)
# Any job-link target left after that (odd labels such as nested brackets).
_LEFTOVER_JOB_TARGET = re.compile(r"\]\(\s*job:[^)\n]*\)", re.IGNORECASE)


def clean_reply(reply: object, known_ids: set[int]) -> str:
    """Model output for the chat: no images, outside links, HTML or live URLs.

    Links to jobs that exist (``[title](job:ID)`` with a known id) are kept so
    the UI can open them; a link to an unknown id becomes its plain label.
    """
    text = strip_controls(str(reply or "")).replace(_OPEN, "").replace(_CLOSE, "")
    kept: list[str] = []

    def stash(m: re.Match[str]) -> str:
        label = prompt_field(m.group(1), 120) or "this job"
        if int(m.group(2)) not in known_ids:
            return label
        kept.append(f"[{label}](job:{int(m.group(2))})")
        return f"{_OPEN}{len(kept) - 1}{_CLOSE}"

    text = _LEFTOVER_JOB_TARGET.sub("]", _JOB_LINK.sub(stash, text))
    text = safe_model_markdown(text).strip()
    text = _PLACEHOLDER.sub(lambda m: kept[int(m.group(1))], text)
    return text[:MAX_REPLY_CHARS]
