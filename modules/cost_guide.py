"""Cost guide: rough token counts and dollar costs of typical AI actions with one model.

Pure: the caller (``api.py``) builds the real prompts Spotlight would send and
passes their sizes in ``PromptSizes``; nothing here reads files or the database
or calls AI. The result is an ESTIMATE for the Settings page, never a quote:
tokens are approximated from characters, replies from typical lengths.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from modules import ai_client

CHARS_PER_TOKEN = 4
# Newer Claude models use a tokenizer that makes roughly 30% more tokens for the
# same text (Anthropic's pricing page), so ~3 characters per token, not 4.
CHARS_PER_TOKEN_CLAUDE = 3
# Claude models bill their thinking as output tokens (same ratio the re-score
# estimate uses: 400 visible tokens per job -> 900 billed).
CLAUDE_OUTPUT_FACTOR = 2.25

# Typical visible reply per call, in tokens, before the Claude factor.
OUTPUT_TOKENS: dict[str, int] = {
    "score_job": 400,         # role-fit JSON
    "per_custom_factor": 50,  # each custom ranking factor adds a score and a one-line reason
    "tailor": 1200,           # tailoring strategy JSON
    "cover_letter": 600,      # 3-4 paragraphs
    "practice_turn": 300,     # feedback + next question, under 200 words
    "practice_summary": 450,  # closing summary, under 250 words
    "insights": 600,          # five sections of short bullets
    "ai_risk": 250,           # small JSON
}
# A mock interview: the opening question, five "feedback + next question" turns
# and the closing summary. Every call resends the transcript so far.
PRACTICE_QUESTIONS = 6
PRACTICE_INTERVIEWER_CHARS = 1200  # one interviewer turn as it reappears in the transcript
PRACTICE_ANSWER_CHARS = 700        # one spoken-length answer (~120 words)
PRACTICE_TASK_CHARS = 400          # the "YOUR TURN" instruction

NOTE = (
    "Estimates only. Token counts are approximated from the prompts Spotlight would send "
    "(characters divided by {cpt}) plus typical reply lengths{thinking}. Your provider's bill is the real figure."
)


@dataclass(frozen=True)
class PromptSizes:
    """Prompt sizes in characters (system prompt included), from the real prompt builders."""

    score_chars: int                # one typical job's role-fit prompt
    custom_factors: int             # custom ranking factors scored in the same call
    rescore_jobs: int               # jobs "Re-score all" would process
    rescore_ai_jobs: int            # of those, jobs with enough text to send to AI
    rescore_chars: int              # all their role-fit prompts together
    tailor_chars: int
    cover_letter_chars: int
    practice_system_chars: int      # the interviewer's system prompt for a typical job
    insights_chars: int
    ai_risk_chars: int


def _tokens(chars: int, cpt: int) -> int:
    return max(0, int(chars)) // cpt


def _action(action_id: str, label: str, calls: int, input_tokens: int, output_tokens: int, model: str) -> dict[str, Any]:
    return {
        "id": action_id,
        "label": label,
        "calls": calls,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "cost_usd": ai_client.estimate_cost_usd(model, input_tokens, output_tokens) if model else None,
    }


def practice_input_chars(system_chars: int) -> int:
    """All input characters of one mock interview (7 calls, each with the transcript so far)."""
    pair = PRACTICE_INTERVIEWER_CHARS + PRACTICE_ANSWER_CHARS
    return sum(system_chars + PRACTICE_TASK_CHARS + turn * pair for turn in range(PRACTICE_QUESTIONS + 1))


# Actions whose use the server can count (the activity log and the jobs table).
# Chat and the pipeline analysis are not logged, and a mock interview lives in
# the browser, so the UI adds practice sessions from its own history.
USAGE_ACTIONS = ("score_job", "tailor", "cover_letter", "ai_risk", "interview_practice")
USAGE_DAYS = 30

RECOMMENDATION = (
    "Spotlight uses one model per provider for every action. The recommended model is the balance "
    "for the writing tasks that most affect your results (tailoring, cover letters, interview practice). "
    "A smaller model costs less for scoring large batches, but writes weaker cover letters and practice feedback."
)


def usage_cost(actions: list[dict[str, Any]], counts: dict[str, int]) -> float | None:
    """What ``counts`` uses of each action would cost, from a guide's per-action costs; None without prices."""
    by_id = {a["id"]: a for a in actions}
    total = 0.0
    for action_id, n in counts.items():
        if not n:
            continue
        cost = by_id.get(action_id, {}).get("cost_usd")
        if cost is None:
            return None
        total += cost * n
    return round(total, 4)


def compare_models(models: list[tuple[str, str]], sizes: PromptSizes, counts: dict[str, int],
                   recommended: set[str], current: str) -> list[dict[str, Any]]:
    """Monthly cost of ``counts`` with each priced (provider, model), cheapest first."""
    rows = []
    for provider, model in models:
        if ai_client.price_per_mtok(model) is None:
            continue
        guide = build_guide(provider, model, sizes)
        rows.append({
            "provider": provider,
            "provider_label": ai_client.PROVIDER_LABELS.get(provider, provider),
            "model": model,
            "monthly_usd": usage_cost(guide["actions"], counts),
            "per_100_scored_usd": round(next(a["cost_usd"] for a in guide["actions"] if a["id"] == "score_job") * 100, 4),
            "recommended": model in recommended,
            "current": model == current,
        })
    rows.sort(key=lambda r: (r["monthly_usd"] if r["monthly_usd"] is not None else float("inf"), r["model"]))
    return rows


def build_guide(provider: str, model: str, sizes: PromptSizes) -> dict[str, Any]:
    """Estimated tokens and cost per typical action for ``model``.

    ``cost_usd`` is None for every action when the model has no price data.
    """
    is_claude = provider == "anthropic"
    cpt = CHARS_PER_TOKEN_CLAUDE if is_claude else CHARS_PER_TOKEN
    factor = CLAUDE_OUTPUT_FACTOR if is_claude else 1.0

    def out(key: str, extra: int = 0) -> int:
        return int((OUTPUT_TOKENS[key] + extra) * factor)

    per_job_out = out("score_job", OUTPUT_TOKENS["per_custom_factor"] * max(0, sizes.custom_factors))
    practice_out = out("practice_turn") * PRACTICE_QUESTIONS + out("practice_summary")
    jobs = sizes.rescore_jobs
    actions = [
        _action("score_job", "Score one job", 1, _tokens(sizes.score_chars, cpt), per_job_out, model),
        _action("tailor", "Tailor a résumé", 1, _tokens(sizes.tailor_chars, cpt), out("tailor"), model),
        _action("cover_letter", "Write a cover letter", 1, _tokens(sizes.cover_letter_chars, cpt), out("cover_letter"), model),
        _action(
            "interview_practice", "Interview practice session", PRACTICE_QUESTIONS + 1,
            _tokens(practice_input_chars(sizes.practice_system_chars), cpt), practice_out, model,
        ),
        _action("insights", "AI pipeline analysis", 1, _tokens(sizes.insights_chars, cpt), out("insights"), model),
        _action(
            "rescore_all", f"Re-score all {jobs} job{'' if jobs == 1 else 's'}", sizes.rescore_ai_jobs,
            _tokens(sizes.rescore_chars, cpt), per_job_out * sizes.rescore_ai_jobs, model,
        ),
        _action("ai_risk", "Estimate AI exposure for one job", 1, _tokens(sizes.ai_risk_chars, cpt), out("ai_risk"), model),
    ]
    price = ai_client.price_per_mtok(model) if model else None
    return {
        "provider": provider,
        "provider_label": ai_client.PROVIDER_LABELS.get(provider, provider),
        "model": model,
        "priced": price is not None,
        "price_per_mtok": {"input": price[0], "output": price[1]} if price else None,
        "jobs": jobs,
        "actions": actions,
        "note": NOTE.format(cpt=cpt, thinking=", with thinking billed as output" if is_claude else ""),
    }
