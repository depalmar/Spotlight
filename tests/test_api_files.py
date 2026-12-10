"""Tests for api_files.py and modules/output_files.py — the Files view backend."""
import os
import stat
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import config
import db
from modules import output_files


@pytest.fixture
def client():
    with patch("api.API_SECRET", ""):
        from api import app

        yield TestClient(app)


@pytest.fixture
def out_dir() -> Path:
    path = Path(config.OUTPUT_DIR)  # a temp folder (tests/conftest.py)
    path.mkdir(parents=True, exist_ok=True)
    return path


def _job(n: int, **fields) -> int:
    return db.create_job(title=f"Engineer {n}", company=f"Company {n}", url=f"https://example.com/jobs/files-{n}", **fields)


def _write(path: Path, data: bytes = b"PK\x03\x04 docx bytes", mtime: float | None = None) -> Path:
    path.write_bytes(data)
    if mtime is not None:
        os.utime(path, (mtime, mtime))
    return path


def _symlink_or_skip(link: Path, target: Path) -> None:
    try:
        os.symlink(target, link, target_is_directory=target.is_dir())
    except (OSError, NotImplementedError) as e:  # Windows without the symlink privilege
        pytest.skip(f"cannot create symlinks here: {e}")


class TestClassify:
    @pytest.mark.parametrize("name, expected", [
        ("resume_12.docx", ("resume", 12)),
        ("cover_letter_3.docx", ("cover_letter", 3)),
        ("tailoring_45.json", ("tailoring", 45)),
        ("tailoring_45.docx", ("tailoring", 45)),
    ])
    def test_own_names(self, name, expected):
        assert output_files.classify(name) == expected

    @pytest.mark.parametrize("name", [
        "", "notes.txt", "resume.docx", "resume_0.docx", "resume_01.docx", "resume_-1.docx", "resume_1.docx.exe",
        "resume_1.pdf", "RESUME_1.DOCX", "resume_12345678901.docx", "../resume_1.docx", "..\\resume_1.docx",
        "sub/resume_1.docx", "resume_1.docx/", "resume_1.docx ", " resume_1.docx", "resume_1.docx\x00",
        "cover-letter_1.docx", "tailoring_1.pdf", "interview-prep-1.docx", "Jane_Doe_Full_Resume.docx", None, 7,
    ])
    def test_everything_else_is_refused(self, name):
        assert output_files.classify(name) is None

    @pytest.mark.parametrize("name", ["../resume_1.docx", "..%2Fresume_1.docx", "/etc/passwd", "C:\\Windows\\win.ini"])
    def test_resolve_refuses_traversal(self, name, out_dir):
        with pytest.raises(output_files.FileRefused):
            output_files.resolve(name)


class TestList:
    def test_lists_only_own_files_newest_first_with_jobs(self, client, out_dir):
        a, b = _job(1), _job(2)
        db.update_job(b, archived=True)
        _write(out_dir / f"resume_{a}.docx", b"x" * 100, mtime=1_700_000_000)
        _write(out_dir / f"cover_letter_{a}.docx", b"y" * 50, mtime=1_700_000_500)
        _write(out_dir / f"tailoring_{b}.json", b'{"tailored_summary": "s"}', mtime=1_700_000_200)
        _write(out_dir / "resume_999.docx", mtime=1_700_000_100)  # its job was deleted
        # Not the app's own: ignored.
        _write(out_dir / "notes.txt")
        _write(out_dir / "resume_01.docx")
        _write(out_dir / "Jane_Doe_Full_Resume.docx")
        (out_dir / "resume_77.docx").mkdir()

        res = client.get("/api/files")
        assert res.status_code == 200
        data = res.json()
        assert [f["name"] for f in data["files"]] == [
            f"cover_letter_{a}.docx", f"tailoring_{b}.json", "resume_999.docx", f"resume_{a}.docx",
        ]
        by_name = {f["name"]: f for f in data["files"]}
        first = by_name[f"resume_{a}.docx"]
        assert first["kind"] == "resume" and first["label"] == "Tailored résumé"
        assert first["job_id"] == a and first["size"] == 100
        assert first["job"] == {"id": a, "title": "Engineer 1", "company": "Company 1", "status": "saved", "archived": False}
        assert first["modified_at"].endswith("Z") and first["created_at"].endswith("Z")
        assert by_name[f"tailoring_{b}.json"]["job"]["archived"] is True
        assert by_name["resume_999.docx"]["job"] is None  # "Job removed"
        assert data["total_size"] == sum(f["size"] for f in data["files"])
        assert [k["kind"] for k in data["kinds"]] == ["resume", "cover_letter", "tailoring"]

    def test_tailoring_notes_list_the_word_copy_and_hide_its_json(self, client, out_dir):
        a, b = _job(11), _job(12)
        _write(out_dir / f"tailoring_{a}.docx", mtime=1_700_000_300)
        _write(out_dir / f"tailoring_{a}.json", b'{"a": 1}', mtime=1_700_000_300)
        _write(out_dir / f"tailoring_{b}.json", b'{"b": 1}', mtime=1_700_000_100)  # an older run, no Word copy
        names = [f["name"] for f in client.get("/api/files").json()["files"]]
        assert names == [f"tailoring_{a}.docx", f"tailoring_{b}.json"]
        res = client.get(f"/api/files/tailoring_{a}.docx")
        assert res.status_code == 200 and res.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument")

    def test_missing_folder_is_an_empty_list(self, client):
        assert client.get("/api/files").json()["files"] == []

    def test_symlinks_are_not_listed(self, client, out_dir, tmp_path):
        outside = _write(tmp_path / "secret.docx", b"secret")
        _symlink_or_skip(out_dir / "resume_5.docx", outside)
        assert client.get("/api/files").json()["files"] == []


class TestDownload:
    def test_download_own_file(self, client, out_dir):
        job_id = _job(3)
        _write(out_dir / f"resume_{job_id}.docx", b"PK resume")
        res = client.get(f"/api/files/resume_{job_id}.docx")
        assert res.status_code == 200
        assert res.content == b"PK resume"
        assert res.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument")
        assert res.headers["content-disposition"].startswith("attachment;")
        assert f"resume_{job_id}.docx" in res.headers["content-disposition"]
        assert res.headers["x-content-type-options"] == "nosniff"

    def test_json_download(self, client, out_dir):
        _write(out_dir / "tailoring_4.json", b'{"a": 1}')
        res = client.get("/api/files/tailoring_4.json")
        assert res.status_code == 200 and res.headers["content-type"].startswith("application/json")

    def test_file_of_a_removed_job_still_downloads(self, client, out_dir):
        job_id = _job(9)
        _write(out_dir / f"cover_letter_{job_id}.docx", b"PK letter")
        db.delete_job(job_id)
        listed = client.get("/api/files").json()["files"]
        assert listed[0]["job"] is None
        assert client.get(f"/api/files/cover_letter_{job_id}.docx").content == b"PK letter"

    @pytest.mark.parametrize("path", [
        "/api/files/notes.txt",
        "/api/files/RESUME_1.DOCX",
        "/api/files/resume_01.docx",
        "/api/files/..%2F..%2Fapi.py",
        "/api/files/..%5Capi.py",
        "/api/files/%2e%2e%2fresume_1.docx",
        "/api/files/../../api.py",
        "/api/files/resume_1.docx%00.txt",
    ])
    def test_unknown_and_traversal_names_are_refused(self, client, out_dir, path):
        _write(out_dir / "resume_1.docx")
        _write(out_dir / "notes.txt")
        res = client.get(path)
        assert res.status_code in (404, 405)
        assert b"PK" not in res.content

    def test_missing_file_is_404(self, client, out_dir):
        res = client.get("/api/files/resume_123.docx")
        assert res.status_code == 404
        assert "deleted" in res.json()["detail"]

    def test_symlink_escape_is_refused(self, client, out_dir, tmp_path):
        outside = _write(tmp_path / "private.docx", b"PK private")
        _symlink_or_skip(out_dir / "resume_6.docx", outside)
        assert client.get("/api/files/resume_6.docx").status_code == 404
        assert client.delete("/api/files/resume_6.docx").status_code == 404
        assert outside.read_bytes() == b"PK private"

    def test_output_folder_that_is_itself_a_link_still_works(self, out_dir, tmp_path):
        """Moving output/ elsewhere with a link is the user's choice; files directly inside it are served."""
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        _write(elsewhere / "resume_8.docx", b"PK elsewhere")
        _symlink_or_skip(out_dir / "link", elsewhere)
        with patch.object(output_files, "output_dir", return_value=out_dir / "link"):
            assert output_files.resolve("resume_8.docx")[0].read_bytes() == b"PK elsewhere"

    def test_link_detection_without_os_symlinks(self, out_dir):
        """lstat reporting a link or a Windows reparse point is refused even where symlinks can't be made."""
        _write(out_dir / "resume_2.docx")
        link = SimpleNamespace(st_mode=stat.S_IFLNK | 0o777, st_file_attributes=0)
        junction = SimpleNamespace(st_mode=stat.S_IFREG | 0o644, st_file_attributes=0x400)
        for fake in (link, junction):
            with patch.object(output_files.os, "lstat", return_value=fake), pytest.raises(output_files.FileRefused):
                output_files.resolve("resume_2.docx")

    def test_resolved_path_outside_output_is_refused(self, out_dir, tmp_path):
        _write(out_dir / "resume_2.docx")
        outside = tmp_path / "other" / "resume_2.docx"
        real_resolve = Path.resolve

        def fake_resolve(self, strict=False):
            if self.name == "resume_2.docx":
                return outside
            return real_resolve(self, strict=strict)

        with patch.object(Path, "resolve", fake_resolve), pytest.raises(output_files.FileRefused):
            output_files.resolve("resume_2.docx")

    def test_directory_with_an_own_name_is_refused(self, client, out_dir):
        (out_dir / "resume_3.docx").mkdir()
        assert client.get("/api/files/resume_3.docx").status_code == 404


class TestDelete:
    def test_deleting_tailoring_notes_takes_the_json_along(self, client, out_dir):
        job_id = _job(13)
        docx = _write(out_dir / f"tailoring_{job_id}.docx")
        data = _write(out_dir / f"tailoring_{job_id}.json", b'{"a": 1}')
        assert client.delete(f"/api/files/tailoring_{job_id}.docx").status_code == 204
        assert not docx.exists() and not data.exists()
        assert client.get("/api/files").json()["files"] == []

    def test_delete_removes_file_and_clears_job_path(self, client, out_dir):
        job_id = _job(5)
        path = _write(out_dir / f"resume_{job_id}.docx")
        db.update_job(job_id, tailored_resume_path=str(path))
        res = client.delete(f"/api/files/resume_{job_id}.docx")
        assert res.status_code == 204
        assert not path.exists()
        assert db.get_job(job_id)["tailored_resume_path"] is None
        assert client.delete(f"/api/files/resume_{job_id}.docx").status_code == 404

    def test_delete_leaves_unrelated_job_path(self, client, out_dir, tmp_path):
        job_id = _job(6)
        _write(out_dir / f"cover_letter_{job_id}.docx")
        db.update_job(job_id, cover_letter_path=str(tmp_path / "somewhere-else.docx"))
        assert client.delete(f"/api/files/cover_letter_{job_id}.docx").status_code == 204
        assert db.get_job(job_id)["cover_letter_path"] == str(tmp_path / "somewhere-else.docx")

    def test_delete_of_a_removed_jobs_file(self, client, out_dir):
        path = _write(out_dir / "tailoring_404.json", b"{}")
        assert client.delete("/api/files/tailoring_404.json").status_code == 204
        assert not path.exists()

    def test_delete_refuses_other_names(self, client, out_dir):
        keep = _write(out_dir / "notes.txt", b"mine")
        assert client.delete("/api/files/notes.txt").status_code == 404
        assert client.delete("/api/files/..%2Fnotes.txt").status_code in (404, 405)
        assert keep.read_bytes() == b"mine"

    def test_get_never_deletes_and_other_methods_are_refused(self, client, out_dir):
        path = _write(out_dir / "resume_7.docx")
        assert client.get("/api/files/resume_7.docx").status_code == 200
        assert client.post("/api/files/resume_7.docx").status_code == 405
        assert client.put("/api/files/resume_7.docx").status_code == 405
        assert path.exists()

    def test_cross_site_delete_is_refused(self, client, out_dir):
        path = _write(out_dir / "resume_8.docx")
        res = client.delete("/api/files/resume_8.docx", headers={"Origin": "https://evil.example"})
        assert res.status_code == 403
        assert path.exists()

    def test_secret_is_required_when_set(self, out_dir):
        path = _write(out_dir / "resume_9.docx")
        with patch("api.API_SECRET", "s3cret-value-for-tests"):
            from api import app

            c = TestClient(app)
            assert c.get("/api/files").status_code == 401
            assert c.delete("/api/files/resume_9.docx").status_code == 401
            ok = c.get("/api/files", headers={"X-API-Secret": "s3cret-value-for-tests"})
            assert ok.status_code == 200
        assert path.exists()
