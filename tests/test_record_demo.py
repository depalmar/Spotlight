"""Tests for the recording session in scripts/record_demo.py: your data aside, then back intact.

Every test runs on a made-up project folder; the real files are never touched.
"""
import importlib.util
import json
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).parent.parent

# A stand-in for seed_demo.py: a demo database with its own -wal and -shm, and a demo document.
_FAKE_SEED = (
    "from pathlib import Path\n"
    "Path('data/spotlight.db').write_bytes(b'demo db')\n"
    "Path('data/spotlight.db-wal').write_bytes(b'demo wal')\n"
    "Path('data/spotlight.db-shm').write_bytes(b'demo shm')\n"
    "Path('output/resume_1.docx').write_bytes(b'demo doc')\n"
)


def _load():
    spec = importlib.util.spec_from_file_location("record_demo_under_test", ROOT / "scripts" / "record_demo.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def rd(tmp_path, monkeypatch):
    mod = _load()
    root = tmp_path / "project"
    (root / "data").mkdir(parents=True)
    (root / "data" / "spotlight.db").write_bytes(b"my database " * 200)
    (root / "data" / "spotlight.db-wal").write_bytes(b"my wal")  # no -shm before the session
    (root / "data" / "spotlight.backup.db").write_bytes(b"a backup the session never touches")
    (root / "output" / "screenshots").mkdir(parents=True)
    (root / "output" / "resume_7.docx").write_bytes(b"my tailored resume")
    (root / "output" / "screenshots" / "x.png").write_bytes(b"png")
    (root / "master_resume.json").write_text('{"me": true}', encoding="utf-8")
    (root / "candidate_profile.json").write_text('{"profile": "mine"}', encoding="utf-8")
    # No search_config.json: the session's copy must not outlive it.
    for name in ("master_resume", "candidate_profile", "search_config"):
        (root / f"{name}.example.json").write_text(json.dumps({"example": name}), encoding="utf-8")
    (root / "seed_demo.py").write_text(_FAKE_SEED, encoding="utf-8")
    monkeypatch.setattr(mod, "ROOT", root)
    monkeypatch.setattr(mod, "SESSION_DIR", root / "data" / "recording-session")
    monkeypatch.setattr(mod, "MANIFEST", root / "data" / "recording-session" / "manifest.json")
    monkeypatch.setattr(mod, "_listening", lambda port: False)
    return mod, root


def _snapshot(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


def test_session_round_trip_restores_everything_and_leaves_nothing_of_the_demo(rd):
    mod, root = rd
    before = _snapshot(root)
    mod.start_session()
    assert (root / "data" / "spotlight.db").read_bytes() == b"demo db"
    assert json.loads((root / "master_resume.json").read_text(encoding="utf-8")) == {"example": "master_resume"}
    assert json.loads((root / "search_config.json").read_text(encoding="utf-8")) == {"example": "search_config"}
    assert not (root / "output" / "resume_7.docx").exists()
    assert mod.restore_session() is True
    # Byte for byte as before: the demo -shm and search_config.json are gone, the demo
    # -wal never sits next to the real database, the backup was never touched.
    assert _snapshot(root) == before
    assert not mod.SESSION_DIR.exists()
    assert mod.restore_session() is True  # nothing left to do


def test_start_refuses_while_the_api_runs_and_changes_nothing(rd, monkeypatch):
    mod, root = rd
    before = _snapshot(root)
    monkeypatch.setattr(mod, "_listening", lambda port: port == 8001)
    with pytest.raises(SystemExit):
        mod.start_session()
    assert _snapshot(root) == before
    assert not mod.SESSION_DIR.exists()


def test_unfinished_session_blocks_a_new_one_and_restore_waits_for_the_api(rd, monkeypatch):
    mod, root = rd
    before = _snapshot(root)
    mod.start_session()
    with pytest.raises(SystemExit):
        mod.start_session()
    monkeypatch.setattr(mod, "_listening", lambda port: port == 8001)
    assert mod.restore_session() is False  # the API could hold the demo database open
    monkeypatch.setattr(mod, "_listening", lambda port: False)
    assert mod.restore_session() is True
    assert _snapshot(root) == before


def test_restore_after_an_interrupted_start_leaves_unmoved_files_alone(rd):
    """Interrupted after the database moved but before anything else: only the database comes back."""
    mod, root = rd
    before = _snapshot(root)
    mod.SESSION_DIR.mkdir(parents=True)
    items = []
    for rel, _example in mod.SWAP:
        path = root / rel
        items.append({"path": rel, "existed": path.exists(), "stored": rel.replace("/", "__"),
                      "fingerprint": mod._fingerprint(path) if path.exists() else None, "state": "waiting"})
    items[0]["state"] = "moving"  # data/spotlight.db: moved, but the manifest never heard back
    mod._write_manifest({"phase": "moving", "items": items})
    (root / "data" / "spotlight.db").replace(mod.SESSION_DIR / "data__spotlight.db")
    assert mod.restore_session() is True
    assert _snapshot(root) == before


def test_restore_changes_nothing_when_a_saved_copy_is_missing(rd):
    mod, root = rd
    mod.start_session()
    (mod.SESSION_DIR / "master_resume.json").unlink()  # lost somehow
    during = _snapshot(root)
    assert mod.restore_session() is False
    assert _snapshot(root) == during  # nothing removed or moved
    assert mod.MANIFEST.exists()


def test_restore_reports_a_file_that_changed_while_saved(rd):
    mod, root = rd
    mod.start_session()
    (mod.SESSION_DIR / "candidate_profile.json").write_text('{"profile": "edited"}', encoding="utf-8")
    assert mod.restore_session() is False
    assert mod.MANIFEST.exists()  # kept, so the difference can be looked at
    assert json.loads((root / "candidate_profile.json").read_text(encoding="utf-8")) == {"profile": "edited"}
