"""Opt-in: estimate AI exposure automatically for new top matches.

Off unless ``AUTO_AI_EXPOSURE=true`` (Settings, Scoring). When it is on, code
that has just scored a job calls ``queue([job_id])``. A job that now has a real
Fit of 70 or more and no estimate gets ONE estimate, in the background, through
the same path as the "Estimate AI exposure" button (``ai_risk.estimate_ai_risk``
then ``store``). One worker thread at a time (single-flight); a job is tried at
most once per run of the app, so a failing provider is not called again and
again; a job that already has an estimate is never re-estimated here (only the
user's own request does that).

The bulk "top matches" run in ``api_ranking`` shares ``claim``/``release``, so the
two never estimate the same job at the same time.
"""

from __future__ import annotations

import logging
import threading
from collections import deque
from collections.abc import Iterable
from typing import Any

import db
from modules import ai_risk
from modules.scorer import is_ai_scored, rescore_without_ai

logger = logging.getLogger(__name__)

TOP_MATCH_ROLE_FIT = 70

_lock = threading.Lock()
_pending: deque[int] = deque()
_attempted: set[int] = set()   # tried by the automatic run (once per job per app run)
_in_flight: set[int] = set()   # being estimated right now, by either run
_worker: threading.Thread | None = None


def enabled() -> bool:
    """The setting, read at call time (Settings can change it while the app runs)."""
    import config
    return bool(getattr(config, "AUTO_AI_EXPOSURE", False))


def eligible(job: dict[str, Any] | None) -> bool:
    """A real Fit of 70+, not archived, enough text, and no estimate yet."""
    if not job or job.get("archived"):
        return False
    try:
        fit = float(job.get("score_role_fit") or 0)
    except (TypeError, ValueError):
        return False
    return (
        is_ai_scored(job)
        and fit >= TOP_MATCH_ROLE_FIT
        and ai_risk.stored_ai_risk(job) is None
        and ai_risk.can_estimate(job)
    )


def claim(job_id: int) -> bool:
    """Mark a job as being estimated; False when another run already has it."""
    with _lock:
        if job_id in _in_flight:
            return False
        _in_flight.add(job_id)
        return True


def release(job_id: int) -> None:
    with _lock:
        _in_flight.discard(job_id)


def store(job_id: int, record: dict[str, Any]) -> None:
    """Save a validated estimate and recompute the total (AI exposure may be a ranking factor)."""
    db.update_job(job_id, ai_risk=record)
    fresh = db.get_job(job_id)
    if fresh:
        db.update_job(job_id, **rescore_without_ai(fresh))


def queue(job_ids: Iterable[int | None]) -> int:
    """After scoring: queue the given jobs that qualify. Returns how many were queued.

    Does nothing (and reads nothing) while the setting is off. Never raises:
    scoring must not fail because of this optional step.
    """
    if not enabled():
        return 0
    added = 0
    try:
        for job_id in job_ids:
            if job_id is None:
                continue
            job_id = int(job_id)
            with _lock:
                if job_id in _attempted or job_id in _pending:
                    continue
            if not eligible(db.get_job(job_id)):
                continue
            with _lock:
                _pending.append(job_id)
            added += 1
        if added:
            _start_worker()
    except Exception as e:
        logger.warning("Could not queue automatic AI exposure estimates: %s", e)
    return added


def _start_worker() -> None:
    global _worker
    with _lock:
        if _worker is not None:
            return  # single flight: the running worker picks up the new jobs
        _worker = threading.Thread(target=_drain, name="ai-risk-auto", daemon=True)
        _worker.start()


def _next() -> int | None:
    """The next job to estimate; None ends the worker (cleared under the lock, so a
    job queued at the same moment starts a new worker instead of being missed)."""
    global _worker
    with _lock:
        while _pending:
            job_id = _pending.popleft()
            if job_id not in _attempted:
                _attempted.add(job_id)
                return job_id
        _worker = None
        return None


def _drain() -> None:
    """Estimate the queued jobs one at a time (the worker thread)."""
    while (job_id := _next()) is not None:
        if not enabled():
            continue  # switched off meanwhile: drop the rest, spend nothing
        if not claim(job_id):
            continue
        try:
            job = db.get_job(job_id)
            if not eligible(job):
                continue  # estimated meanwhile (button or bulk run), archived, or re-scored below 70
            record = ai_risk.estimate_ai_risk(job)
            store(job_id, record)
            db.log_activity(
                job_id, "ai_risk",
                f"AI exposure estimated automatically: {record['level']} ({record['likelihood']}%)",
            )
        except Exception as e:
            logger.warning("Automatic AI exposure estimate failed for job %s: %s", job_id, e)
        finally:
            release(job_id)


def wait(timeout: float = 5.0) -> None:
    """Block until the queue is drained (tests and shutdown)."""
    import time
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        worker = _worker
        if worker is None:
            return
        worker.join(max(0.0, deadline - time.monotonic()))


def reset() -> None:
    """Forget queued and attempted jobs (tests)."""
    global _worker
    wait()
    with _lock:
        _pending.clear()
        _attempted.clear()
        _in_flight.clear()
        _worker = None
