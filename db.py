"""SQLite database connection, schema management, and CRUD operations."""

import json
import logging
import sqlite3
from contextlib import contextmanager, suppress
from datetime import date, datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from config import DB_PATH

logger = logging.getLogger(__name__)


SCHEMA_VERSION = 6

# Columns stored as JSON text and parsed back into lists/dicts on read.
JSON_FIELDS: frozenset[str] = frozenset({"requirements", "tech_stack", "contacts", "score_breakdown", "ai_risk"})


def _now_iso() -> str:
    """Current time as a UTC ISO-8601 string (e.g. 2026-06-10T03:25:00.123456Z)."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


# Longest description_raw stored (the page text of a posting; the model only
# ever sees the first 8000 characters). Same limit as modules/extractor.py.
MAX_DESCRIPTION_CHARS = 50_000


def is_http_url(url: object) -> bool:
    """True for an http(s) URL with a host name (the only kind of job URL stored)."""
    if not isinstance(url, str):
        return False
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return False
    return parts.scheme.lower() in ("http", "https") and bool(parts.hostname)


def _cap_description(fields: dict[str, Any]) -> None:
    value = fields.get("description_raw")
    if isinstance(value, str) and len(value) > MAX_DESCRIPTION_CHARS:
        fields["description_raw"] = value[:MAX_DESCRIPTION_CHARS]


def _escape_like(text: str) -> str:
    """Escape LIKE wildcards (used with ESCAPE '\\')."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def today_iso() -> str:
    """Today's date (YYYY-MM-DD) in the machine's local timezone.

    Local, not UTC: applied/follow-up dates are calendar days the user picks.
    """
    return date.today().isoformat()

VALID_COLUMNS: frozenset[str] = frozenset({
    "title", "company", "location", "remote_policy", "url", "source",
    "description_raw", "requirements", "tech_stack",
    "salary_posted_min", "salary_posted_max",
    "salary_estimated_min", "salary_estimated_max", "salary_estimated_tc",
    "company_glassdoor_rating", "company_glassdoor_url",
    "company_headcount_trend", "company_recent_layoffs", "company_notes",
    "score_total", "score_remote", "score_role_fit", "score_company", "score_comp",
    "score_breakdown", "ai_risk",
    "tailored_resume_path", "cover_letter_path", "tailoring_notes",
    "status", "applied_date", "follow_up_date", "contacts",
    "interview_notes", "archived", "updated_at",
    "description_formatted",
})

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Core fields
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    location TEXT,
    remote_policy TEXT,  -- 'remote', 'hybrid', 'onsite', 'unknown'
    url TEXT UNIQUE,
    source TEXT,  -- 'indeed', 'linkedin', 'career_page', 'browser_extension', 'manual'

    -- JD Content
    description_raw TEXT,
    description_formatted TEXT,
    requirements TEXT,  -- JSON array
    tech_stack TEXT,  -- JSON array

    -- Salary
    salary_posted_min INTEGER,
    salary_posted_max INTEGER,
    salary_estimated_min INTEGER,
    salary_estimated_max INTEGER,
    salary_estimated_tc INTEGER,

    -- Company Intel
    company_glassdoor_rating REAL,
    company_glassdoor_url TEXT,
    company_headcount_trend TEXT,  -- 'growing', 'stable', 'shrinking', 'unknown'
    company_recent_layoffs BOOLEAN DEFAULT 0,
    company_notes TEXT,

    -- Scoring
    score_total REAL,
    score_remote REAL,
    score_role_fit REAL,
    score_company REAL,
    score_comp REAL,
    score_breakdown TEXT,  -- JSON
    ai_risk TEXT,  -- JSON: on-demand AI-exposure estimate (level, likelihood, reasons)

    -- Tailoring
    tailored_resume_path TEXT,
    cover_letter_path TEXT,
    tailoring_notes TEXT,

    -- Pipeline
    status TEXT DEFAULT 'saved',
    applied_date TEXT,
    follow_up_date TEXT,
    contacts TEXT,  -- JSON array
    interview_notes TEXT,

    -- Meta
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    archived BOOLEAN DEFAULT 0
);

CREATE TABLE IF NOT EXISTS activity_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER REFERENCES jobs(id),
    action TEXT,
    details TEXT,
    created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
"""


def _ensure_db_dir() -> None:
    """Create the data directory if it doesn't exist."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)


@contextmanager
def get_db():
    """Context manager for database connections with Row factory."""
    _ensure_db_dir()
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _migrate(conn: sqlite3.Connection) -> None:
    """Add columns that were introduced after the initial schema."""
    existing = {row[1] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}
    migrations = [
        ("description_formatted", "TEXT"),
        # v4: AI-exposure estimate (JSON, validated by modules/ai_risk.py before it is stored).
        ("ai_risk", "TEXT"),
    ]
    for col, col_type in migrations:
        if col not in existing:
            conn.execute(f"ALTER TABLE jobs ADD COLUMN {col} {col_type}")
            logger.info("Migrated: added column jobs.%s", col)

    # v3: one row per status transition (funnel analytics, status_changed_at).
    conn.execute(
        "CREATE TABLE IF NOT EXISTS status_history ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT, "
        "job_id INTEGER NOT NULL REFERENCES jobs(id), "
        "from_status TEXT, "
        "to_status TEXT NOT NULL, "
        "changed_at TEXT NOT NULL)"
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_status_history_job ON status_history(job_id)")

    # Normalize legacy space-separated UTC timestamps ("2026-06-10 02:41:27")
    # to ISO-8601 ("2026-06-10T02:41:27Z"). Idempotent: only old-format rows
    # (which still contain a space) match the filter.
    for table in ("jobs", "activity_log"):
        conn.execute(
            f"UPDATE {table} SET created_at = REPLACE(created_at, ' ', 'T') || 'Z' "
            "WHERE created_at LIKE '% %'"
        )

    _migrate_resume_overrides(conn)  # per-job accepted résumé bullet rewrites (block at end of file)
    _migrate_interview_debriefs(conn)  # v5: interview debriefs (block at end of file)
    _migrate_career_plans(conn)  # v6: saved career-path plans with progress (block at end of file)


def init_db() -> None:
    """Initialize database schema if not already created."""
    with get_db() as conn:
        conn.executescript(SCHEMA_SQL)
        _migrate(conn)
        conn.execute(
            "INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)",
            ("schema_version", str(SCHEMA_VERSION)),
        )


def _filter_valid_columns(data: dict[str, Any]) -> dict[str, Any]:
    """Reject keys that aren't in the schema allowlist to prevent SQL injection."""
    invalid = set(data.keys()) - VALID_COLUMNS
    if invalid:
        logger.warning("Rejecting invalid column names: %s", invalid)
    return {k: v for k, v in data.items() if k in VALID_COLUMNS}


def create_job(
    title: str,
    company: str,
    url: str | None = None,
    source: str = "manual",
    **kwargs: Any,
) -> int:
    """Create a new job record. Returns the job ID.

    Raises ValueError when ``url`` is set but is not an http(s) URL with a
    host: job URLs come from feeds and model output, and are shown as links.
    """
    if url is not None and url != "" and not is_http_url(url):
        raise ValueError(f"Refusing a job URL that is not http(s): {url[:100]!r}")
    _cap_description(kwargs)
    fields = {"title": title, "company": company, "url": url, "source": source}
    json_fields = JSON_FIELDS
    for key, value in kwargs.items():
        if key in json_fields and isinstance(value, (list, dict)):
            fields[key] = json.dumps(value)
        elif isinstance(value, bool):
            fields[key] = int(value)  # SQLite has no bool type — store 0/1 explicitly
        else:
            fields[key] = value

    fields = _filter_valid_columns(fields)
    columns = ", ".join(fields.keys())
    placeholders = ", ".join(["?"] * len(fields))

    ensure_initialized()
    with get_db() as conn:
        cursor = conn.execute(
            f"INSERT INTO jobs ({columns}) VALUES ({placeholders})",
            list(fields.values()),
        )
        job_id = cursor.lastrowid
        log_activity(job_id, "created", f"Job '{title}' at {company} added", conn=conn)
        return job_id


def get_job(job_id: int) -> dict | None:
    """Fetch a single job by ID. Returns dict or None."""
    ensure_initialized()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return None
        return _row_to_dict(row)


def get_all_jobs(
    status: str | None = None,
    remote_only: bool = False,
    min_score: float | None = None,
    search: str | None = None,
    include_archived: bool = False,
) -> list[dict]:
    """Fetch all jobs with optional filters."""
    query = "SELECT * FROM jobs WHERE 1=1"
    params: list[Any] = []

    if not include_archived:
        query += " AND (archived = 0 OR archived IS NULL)"
    if status:
        query += " AND status = ?"
        params.append(status)
    if remote_only:
        query += " AND remote_policy IN ('remote', 'hybrid')"
    if min_score is not None:
        # COALESCE so a 0 floor doesn't silently drop not-yet-scored jobs.
        query += " AND COALESCE(score_total, 0) >= ?"
        params.append(min_score)
    if search:
        # A literal substring match: % and _ in the search text are not wildcards.
        pattern = "%" + _escape_like(search) + "%"
        query += " AND (title LIKE ? ESCAPE '\\' OR company LIKE ? ESCAPE '\\')"
        params.extend([pattern, pattern])

    # id DESC is a deterministic tie-breaker: created_at has only second
    # granularity, so a poll batch inserts many rows with identical timestamps.
    query += " ORDER BY created_at DESC, id DESC"

    ensure_initialized()
    with get_db() as conn:
        rows = conn.execute(query, params).fetchall()
        return [_row_to_dict(row) for row in rows]


def update_job(job_id: int, **kwargs: Any) -> None:
    """Update fields on a job record."""
    json_fields = JSON_FIELDS
    _cap_description(kwargs)
    updates = {}
    for key, value in kwargs.items():
        if key in json_fields and isinstance(value, (list, dict)):
            updates[key] = json.dumps(value)
        elif isinstance(value, bool):
            updates[key] = int(value)  # store booleans as 0/1, not Python bools
        else:
            updates[key] = value

    updates["updated_at"] = _now_iso()
    updates = _filter_valid_columns(updates)

    if not updates:
        return

    set_clause = ", ".join(f"{k} = ?" for k in updates)
    with get_db() as conn:
        previous = None
        if "status" in updates:
            previous = conn.execute("SELECT status FROM jobs WHERE id = ?", (job_id,)).fetchone()

        conn.execute(
            f"UPDATE jobs SET {set_clause} WHERE id = ?",
            [*updates.values(), job_id],
        )

        if "status" not in updates:
            return

        new_status = updates["status"]
        # Every status change goes through here, so this is the one place
        # that records history (PATCH /api/jobs/{id}, Streamlit, scripts).
        if previous is not None and (previous["status"] or "saved") != new_status:
            conn.execute(
                "INSERT INTO status_history (job_id, from_status, to_status, changed_at) "
                "VALUES (?, ?, ?, ?)",
                (job_id, previous["status"] or "saved", new_status, _now_iso()),
            )

        # Auto-set applied_date (ISO date) when a job becomes applied without one.
        if new_status == "applied":
            conn.execute(
                "UPDATE jobs SET applied_date = ? WHERE id = ? "
                "AND (applied_date IS NULL OR applied_date = '')",
                (today_iso(), job_id),
            )
        log_activity(job_id, "status_changed", f"Status changed to {new_status}", conn=conn)


def get_status_history(job_id: int | None = None) -> list[dict]:
    """Status transitions, oldest first (optionally for one job)."""
    query = "SELECT id, job_id, from_status, to_status, changed_at FROM status_history"
    params: list[Any] = []
    if job_id is not None:
        query += " WHERE job_id = ?"
        params.append(job_id)
    query += " ORDER BY changed_at, id"
    ensure_initialized()
    with get_db() as conn:
        return [dict(row) for row in conn.execute(query, params).fetchall()]


def get_status_changed_map() -> dict[int, str]:
    """Latest status-change timestamp per job id (jobs with no history are absent)."""
    ensure_initialized()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT job_id, MAX(changed_at) FROM status_history GROUP BY job_id"
        ).fetchall()
        return {row[0]: row[1] for row in rows}


def get_meta(key: str) -> str | None:
    """Read a value from the schema_meta key-value table."""
    ensure_initialized()
    with get_db() as conn:
        row = conn.execute("SELECT value FROM schema_meta WHERE key = ?", (key,)).fetchone()
        return row[0] if row else None


def set_meta(key: str, value: str | None) -> None:
    """Write (or with ``None`` delete) a schema_meta key."""
    ensure_initialized()
    with get_db() as conn:
        if value is None:
            conn.execute("DELETE FROM schema_meta WHERE key = ?", (key,))
        else:
            conn.execute(
                "INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)", (key, value)
            )


def has_real_jobs(demo_source: str = "demo_seed") -> bool:
    """True when at least one job did not come from the demo seeder."""
    ensure_initialized()
    with get_db() as conn:
        row = conn.execute(
            "SELECT 1 FROM jobs WHERE source IS NULL OR source != ? LIMIT 1", (demo_source,)
        ).fetchone()
        return row is not None


def job_exists_by_url(url: str) -> bool:
    """Check if a job with this URL already exists (for dedup)."""
    with get_db() as conn:
        row = conn.execute("SELECT id FROM jobs WHERE url = ?", (url,)).fetchone()
        return row is not None


def find_duplicate_job(company: str | None, title: str | None, url: str | None) -> int | None:
    """Id of an existing job that is the same posting under a URL variant.

    Matches when the normalised (company, title) AND the normalised URL
    (tracking params, scheme, ``www.`` and trailing slash ignored) both match.
    The same title at the same company under a genuinely different URL is NOT a
    match: that is often a separate opening (another team or location).
    Archived rows count, so a de-duplicated job is not re-added by the poller.
    """
    from modules.dedupe import normalize_key, normalize_url

    key = normalize_key(company, title)
    target = normalize_url(url)
    if not key[0] or not key[1] or not target:
        return None
    ensure_initialized()
    with get_db() as conn:
        rows = conn.execute("SELECT id, company, title, url FROM jobs").fetchall()
    for row in rows:
        if normalize_key(row["company"], row["title"]) == key and normalize_url(row["url"]) == target:
            return row["id"]
    return None


def log_activity(
    job_id: int | None,
    action: str,
    details: str = "",
    conn: sqlite3.Connection | None = None,
) -> None:
    """Log an activity event. ``job_id`` may be None for system-level events."""
    def _insert(c: sqlite3.Connection) -> None:
        c.execute(
            "INSERT INTO activity_log (job_id, action, details) VALUES (?, ?, ?)",
            (job_id, action, details),
        )

    if conn is not None:
        _insert(conn)
    else:
        with get_db() as c:
            _insert(c)


def activity_counts_since(since: str, actions: list[str], details_prefix: dict[str, str] | None = None,
                          exclude_source: str | None = None) -> dict[str, int]:
    """How many activity entries of each action were logged at or after ``since`` (UTC ISO, ``YYYY-MM-DDTHH:MM:SS.000Z``, the column's format).

    ``details_prefix`` narrows an action to entries whose details start with a
    prefix (``{"scored": "Re-scored:"}`` counts AI re-scores, not the no-AI
    re-score after company data). ``exclude_source`` leaves out entries for jobs
    from that source (the demo seeder's ``demo_seed`` jobs cost no AI).
    """
    prefixes = details_prefix or {}
    out: dict[str, int] = {}
    with get_db() as conn:
        for action in actions:
            query = "SELECT COUNT(*) FROM activity_log WHERE action = ? AND created_at >= ?"
            params: list[Any] = [action, since]
            prefix = prefixes.get(action)
            if prefix:
                query += " AND details LIKE ? || '%'"
                params.append(prefix)
            if exclude_source:
                query += " AND (job_id IS NULL OR job_id NOT IN (SELECT id FROM jobs WHERE source = ?))"
                params.append(exclude_source)
            out[action] = int(conn.execute(query, params).fetchone()[0] or 0)
    return out


def get_activity_log(job_id: int | None = None, limit: int = 50) -> list[dict]:
    """Fetch activity log entries, optionally filtered by job."""
    query = "SELECT * FROM activity_log"
    params: list[Any] = []
    if job_id is not None:
        query += " WHERE job_id = ?"
        params.append(job_id)
    query += " ORDER BY created_at DESC LIMIT ?"
    params.append(limit)

    with get_db() as conn:
        rows = conn.execute(query, params).fetchall()
        return [dict(row) for row in rows]


def delete_job(job_id: int) -> None:
    """Permanently delete a job and its activity log."""
    with get_db() as conn:
        conn.execute("DELETE FROM activity_log WHERE job_id = ?", (job_id,))
        conn.execute("DELETE FROM status_history WHERE job_id = ?", (job_id,))
        conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))


def _row_to_dict(row: sqlite3.Row) -> dict:
    """Convert a Row to a dict, parsing JSON fields."""
    d = dict(row)
    json_fields = JSON_FIELDS
    for field in json_fields:
        if d.get(field) and isinstance(d[field], str):
            with suppress(json.JSONDecodeError, TypeError):
                d[field] = json.loads(d[field])
    return d


_initialized = False


def ensure_initialized() -> None:
    """Lazily initialize the DB schema (safe to call multiple times)."""
    global _initialized
    if not _initialized:
        init_db()
        _initialized = True


def get_job_stats() -> dict[str, int]:
    """Lightweight job counts without fetching all rows."""
    ensure_initialized()
    with get_db() as conn:
        total = conn.execute(
            "SELECT COUNT(*) FROM jobs WHERE archived = 0 OR archived IS NULL"
        ).fetchone()[0]
        active = conn.execute(
            "SELECT COUNT(*) FROM jobs WHERE status IN ('applied', 'screen', 'interview') "
            "AND (archived = 0 OR archived IS NULL)"
        ).fetchone()[0]
        today = today_iso()
        follow_ups = conn.execute(
            "SELECT COUNT(*) FROM jobs WHERE follow_up_date IS NOT NULL "
            "AND substr(follow_up_date, 1, 10) <= ? AND (archived = 0 OR archived IS NULL)",
            (today,),
        ).fetchone()[0]
    return {"total": total, "active": active, "follow_ups": follow_ups}


# ===========================================================================
# Résumé overrides (ATS résumé builder)
#
# Bullet rewrites the user explicitly accepted for ONE job. They are applied
# when that job's résumé is built/exported and are never written back to
# master_resume.json. Indices refer to the master résumé; ``original_text`` is
# the master bullet at the time of acceptance, so a later edit of the master
# résumé makes the override stale instead of landing on the wrong bullet.
# ===========================================================================

RESUME_OVERRIDES_SQL = """
CREATE TABLE IF NOT EXISTS resume_overrides (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    experience_index INTEGER NOT NULL,
    bullet_index INTEGER NOT NULL,
    text TEXT NOT NULL,
    original_text TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (job_id, experience_index, bullet_index)
)
"""


def _migrate_resume_overrides(conn: sqlite3.Connection) -> None:
    """Migration step: create the resume_overrides table (idempotent)."""
    conn.execute(RESUME_OVERRIDES_SQL)


def get_resume_overrides(job_id: int) -> list[dict[str, Any]]:
    """Accepted bullet rewrites for a job, ordered by position."""
    ensure_initialized()
    with get_db() as conn:
        rows = conn.execute(
            "SELECT experience_index, bullet_index, text, original_text, updated_at "
            "FROM resume_overrides WHERE job_id = ? ORDER BY experience_index, bullet_index",
            (job_id,),
        ).fetchall()
    return [
        {
            "experience_index": r["experience_index"],
            "bullet_index": r["bullet_index"],
            "text": r["text"],
            "original": r["original_text"],
            "updated_at": r["updated_at"],
        }
        for r in rows
    ]


def set_resume_override(
    job_id: int, experience_index: int, bullet_index: int, text: str, original: str | None = None
) -> None:
    """Insert or replace one accepted rewrite. Empty ``text`` deletes it."""
    if not text or not text.strip():
        delete_resume_override(job_id, experience_index, bullet_index)
        return
    ensure_initialized()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO resume_overrides "
            "(job_id, experience_index, bullet_index, text, original_text, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(job_id, experience_index, bullet_index) DO UPDATE SET "
            "text = excluded.text, original_text = excluded.original_text, updated_at = excluded.updated_at",
            (job_id, experience_index, bullet_index, text.strip(), original, _now_iso()),
        )


def delete_resume_override(job_id: int, experience_index: int, bullet_index: int) -> None:
    """Remove one accepted rewrite (no-op if absent)."""
    ensure_initialized()
    with get_db() as conn:
        conn.execute(
            "DELETE FROM resume_overrides WHERE job_id = ? AND experience_index = ? AND bullet_index = ?",
            (job_id, experience_index, bullet_index),
        )


# ===========================================================================
# Interview debriefs (schema v5)
#
# What the user noted after a REAL interview for a job: date, stage, the
# questions asked (with their answers where noted), a 1-5 rating and what they
# would do differently. Several per job. ``feedback`` holds the AI feedback as
# JSON, validated by ``modules/interview_debrief.py`` before it is stored and
# again on every read. Rows go when their job is deleted (ON DELETE CASCADE).
# ===========================================================================

INTERVIEW_DEBRIEFS_SQL = """
CREATE TABLE IF NOT EXISTS interview_debriefs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    interview_date TEXT NOT NULL,
    stage TEXT NOT NULL,
    questions TEXT NOT NULL,
    answer_notes TEXT NOT NULL DEFAULT '',
    rating INTEGER,
    do_differently TEXT NOT NULL DEFAULT '',
    feedback TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
)
"""

_DEBRIEF_FIELDS = ("interview_date", "stage", "questions", "answer_notes", "rating", "do_differently")


def _migrate_interview_debriefs(conn: sqlite3.Connection) -> None:
    """Migration step: create the interview_debriefs table and its index (idempotent)."""
    conn.execute(INTERVIEW_DEBRIEFS_SQL)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_interview_debriefs_job ON interview_debriefs(job_id)")


def _debrief_row(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    for field in ("questions", "feedback"):
        value = d.get(field)
        if isinstance(value, str):
            try:
                d[field] = json.loads(value)
            except (json.JSONDecodeError, TypeError):
                d[field] = None
    if not isinstance(d.get("questions"), list):
        d["questions"] = []
    return d


_DEBRIEF_SELECT = (
    "SELECT d.*, j.title AS job_title, j.company AS job_company, j.status AS job_status "
    "FROM interview_debriefs d JOIN jobs j ON j.id = d.job_id"
)


def count_debriefs(job_id: int) -> int:
    """How many debriefs a job has."""
    ensure_initialized()
    with get_db() as conn:
        return conn.execute("SELECT COUNT(*) FROM interview_debriefs WHERE job_id = ?", (job_id,)).fetchone()[0]


def list_debriefs(job_id: int | None = None) -> list[dict[str, Any]]:
    """Debriefs for one job (or all), newest interview first, with the job's title and company."""
    ensure_initialized()
    query = _DEBRIEF_SELECT
    params: list[Any] = []
    if job_id is not None:
        query += " WHERE d.job_id = ?"
        params.append(job_id)
    query += " ORDER BY d.interview_date DESC, d.id DESC"
    with get_db() as conn:
        return [_debrief_row(r) for r in conn.execute(query, params).fetchall()]


def get_debrief(debrief_id: int) -> dict[str, Any] | None:
    """One debrief with its job's title and company, or None."""
    ensure_initialized()
    with get_db() as conn:
        row = conn.execute(_DEBRIEF_SELECT + " WHERE d.id = ?", (debrief_id,)).fetchone()
    return _debrief_row(row) if row else None


def create_debrief(job_id: int, fields: dict[str, Any]) -> int:
    """Insert a debrief (fields already validated) and return its id."""
    ensure_initialized()
    now = _now_iso()
    v = {k: fields.get(k) for k in _DEBRIEF_FIELDS}
    with get_db() as conn:
        cur = conn.execute(
            "INSERT INTO interview_debriefs (job_id, interview_date, stage, questions, answer_notes, rating, "
            "do_differently, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (job_id, v["interview_date"], v["stage"], json.dumps(v["questions"] or [], ensure_ascii=False),
             v["answer_notes"] or "", v["rating"], v["do_differently"] or "", now, now),
        )
        return int(cur.lastrowid)


def update_debrief(debrief_id: int, fields: dict[str, Any]) -> None:
    """Replace a debrief's own fields (validated). Its stored feedback is kept."""
    ensure_initialized()
    v = {k: fields.get(k) for k in _DEBRIEF_FIELDS}
    with get_db() as conn:
        conn.execute(
            "UPDATE interview_debriefs SET interview_date = ?, stage = ?, questions = ?, answer_notes = ?, "
            "rating = ?, do_differently = ?, updated_at = ? WHERE id = ?",
            (v["interview_date"], v["stage"], json.dumps(v["questions"] or [], ensure_ascii=False),
             v["answer_notes"] or "", v["rating"], v["do_differently"] or "", _now_iso(), debrief_id),
        )


def set_debrief_feedback(debrief_id: int, feedback: dict[str, Any] | None) -> None:
    """Store (or clear) a debrief's validated feedback. ``updated_at`` is left alone."""
    ensure_initialized()
    with get_db() as conn:
        conn.execute(
            "UPDATE interview_debriefs SET feedback = ? WHERE id = ?",
            (json.dumps(feedback, ensure_ascii=False) if feedback is not None else None, debrief_id),
        )


def delete_debrief(debrief_id: int) -> bool:
    """Delete one debrief; False when it did not exist."""
    ensure_initialized()
    with get_db() as conn:
        return conn.execute("DELETE FROM interview_debriefs WHERE id = ?", (debrief_id,)).rowcount > 0


# ===========================================================================
# Career-path plans (schema v6)
#
# One row per AI plan the user asked for. A table, not a JSON column on jobs:
# a plan belongs to the user rather than to one job, it keeps a baseline of the
# gap counts it was made from (for Re-check), and progress changes one action
# at a time. ``plan`` and ``baseline`` are JSON validated by
# modules/career_path.py before they are written and again when read;
# ``progress`` maps action ids (s1a2) to in_progress | done. Only the newest
# ``MAX_CAREER_PLANS`` rows are kept.
# ===========================================================================

MAX_CAREER_PLANS = 10

CAREER_PLANS_SQL = """
CREATE TABLE IF NOT EXISTS career_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    target_job_id INTEGER,
    months INTEGER NOT NULL,
    current_role TEXT,
    plan TEXT NOT NULL,
    baseline TEXT NOT NULL,
    progress TEXT NOT NULL DEFAULT '{}',
    model TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
)
"""


def _migrate_career_plans(conn: sqlite3.Connection) -> None:
    """Migration step: create the career_plans table (idempotent)."""
    conn.execute(CAREER_PLANS_SQL)


def _career_plan_row(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    for field in ("plan", "baseline", "progress"):
        with suppress(json.JSONDecodeError, TypeError):
            d[field] = json.loads(d[field]) if isinstance(d[field], str) else d[field]
    return d


def create_career_plan(
    *, target: str, target_kind: str, target_job_id: int | None, months: int, current_role: str | None,
    plan: dict[str, Any], baseline: dict[str, Any], model: str | None,
) -> int:
    """Store a validated plan; returns its id. Older plans beyond ``MAX_CAREER_PLANS`` are removed."""
    ensure_initialized()
    now = _now_iso()
    with get_db() as conn:
        cursor = conn.execute(
            "INSERT INTO career_plans (target, target_kind, target_job_id, months, current_role, plan, baseline, "
            "progress, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)",
            (target, target_kind, target_job_id, months, current_role, json.dumps(plan), json.dumps(baseline),
             model, now, now),
        )
        plan_id = cursor.lastrowid
        conn.execute(
            "DELETE FROM career_plans WHERE id NOT IN (SELECT id FROM career_plans ORDER BY id DESC LIMIT ?)",
            (MAX_CAREER_PLANS,),
        )
        return plan_id


def get_career_plan(plan_id: int) -> dict[str, Any] | None:
    ensure_initialized()
    with get_db() as conn:
        return _career_plan_row(conn.execute("SELECT * FROM career_plans WHERE id = ?", (plan_id,)).fetchone())


def get_latest_career_plan() -> dict[str, Any] | None:
    ensure_initialized()
    with get_db() as conn:
        return _career_plan_row(conn.execute("SELECT * FROM career_plans ORDER BY id DESC LIMIT 1").fetchone())


def set_career_plan_progress(plan_id: int, action_id: str, state: str) -> dict[str, Any] | None:
    """Set one action's state (``not_started`` removes it). Returns the updated row, None if unknown.

    Read-modify-write inside one IMMEDIATE transaction, so two quick clicks
    cannot overwrite each other.
    """
    ensure_initialized()
    with get_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT progress FROM career_plans WHERE id = ?", (plan_id,)).fetchone()
        if row is None:
            return None
        try:
            progress = json.loads(row["progress"] or "{}")
        except (json.JSONDecodeError, TypeError):
            progress = {}
        if not isinstance(progress, dict):
            progress = {}
        if state == "not_started":
            progress.pop(action_id, None)
        else:
            progress[action_id] = state
        conn.execute(
            "UPDATE career_plans SET progress = ?, updated_at = ? WHERE id = ?",
            (json.dumps(progress), _now_iso(), plan_id),
        )
        return _career_plan_row(conn.execute("SELECT * FROM career_plans WHERE id = ?", (plan_id,)).fetchone())


def delete_career_plan(plan_id: int) -> bool:
    """Remove a plan; False when there was none with that id."""
    ensure_initialized()
    with get_db() as conn:
        return conn.execute("DELETE FROM career_plans WHERE id = ?", (plan_id,)).rowcount > 0
