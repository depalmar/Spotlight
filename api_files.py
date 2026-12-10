"""Generated documents endpoints, for the Files view (mounted on the main app by ``api.py``).

Routes:
    GET    /api/files          every document Spotlight keeps in ``output/``, with its job
    GET    /api/files/{name}   download one (attachment)
    DELETE /api/files/{name}   delete one; clears the job's stored path when it pointed at it

Only the app's own file names are accepted (allow-list in
``modules/output_files.py``); links, folders and anything else in the folder
are ignored or refused. Nothing here calls AI or search.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse

import db
from modules import output_files

logger = logging.getLogger(__name__)

_NOT_FOUND = "No such file. It may have been deleted already."
_REFUSED = "That name is not a file Spotlight generated."


def _require_auth(request: Request) -> None:
    """Same check api.py uses (`_check_auth`), resolved lazily to avoid an import cycle."""
    import api

    api._check_auth(request)


router = APIRouter(dependencies=[Depends(_require_auth)])


def _jobs_by_id(ids: set[int]) -> dict[int, dict[str, Any]]:
    """Title, company, status and archived flag for the given job ids (one query)."""
    if not ids:
        return {}
    ordered = sorted(ids)
    marks = ",".join("?" * len(ordered))
    db.ensure_initialized()
    with db.get_db() as conn:
        rows = conn.execute(
            f"SELECT id, title, company, status, archived FROM jobs WHERE id IN ({marks})", ordered
        ).fetchall()
    return {
        int(r["id"]): {
            "id": int(r["id"]),
            "title": r["title"] or "",
            "company": r["company"] or "",
            "status": r["status"] or "saved",
            "archived": bool(r["archived"]),
        }
        for r in rows
    }


def _checked(name: str) -> tuple[Any, str, int]:
    try:
        return output_files.resolve(name)
    except output_files.FileRefused:
        raise HTTPException(status_code=404, detail=_REFUSED) from None
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND) from None


@router.get("/api/files")
def api_list_files() -> dict[str, Any]:
    """Every generated document, newest first, each with its job (or ``job: null`` when it was deleted)."""
    files = output_files.list_files()
    jobs = _jobs_by_id({f["job_id"] for f in files})
    for f in files:
        f["job"] = jobs.get(f["job_id"])
    return {
        "files": files,
        "kinds": output_files.kinds(),
        "total_size": sum(f["size"] for f in files),
    }


@router.get("/api/files/{name}")
def api_download_file(name: str) -> FileResponse:
    """Download one generated document as an attachment under its own name."""
    path, kind, _job_id = _checked(name)
    return FileResponse(path, filename=path.name, media_type=output_files.media_type(kind, path.name))


@router.delete("/api/files/{name}", status_code=204)
def api_delete_file(name: str) -> Response:
    """Delete one generated document. A job whose stored path pointed at it is updated."""
    path, kind, job_id = _checked(name)
    try:
        path.unlink()
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND) from None
    except OSError as e:
        logger.warning("Could not delete %s: %s", path.name, e)
        raise HTTPException(status_code=409, detail="The file could not be deleted. Is it open in another program?") from None
    other = output_files.companion(path, kind)
    if other is not None:
        try:
            checked, _kind, _id = output_files.resolve(other.name)
            checked.unlink()
        except (FileNotFoundError, output_files.FileRefused):
            pass
        except OSError as e:
            logger.warning("Could not delete %s: %s", other.name, e)
    column = output_files.PATH_COLUMNS.get(kind)
    if column:
        job = db.get_job(job_id)
        if job and output_files.points_at(job.get(column), path):
            db.update_job(job_id, **{column: None})
    return Response(status_code=204)
