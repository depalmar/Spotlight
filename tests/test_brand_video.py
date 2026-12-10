"""The walkthrough's chapter list and caption panels (no ffmpeg or browser is started)."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")

ROOT = Path(__file__).resolve().parent.parent


def _load(name: str):
    spec = importlib.util.spec_from_file_location(f"{name}_under_test", ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses look their module up here
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def bv():
    return _load("brand_video")


def test_chapters_show_ordered_stretches_of_recorded_clips(bv):
    clips = set(_load("record_demo").CLIPS)
    for ch in bv.CHAPTERS:
        assert ch.clip in clips, ch.title
        assert ch.speed > 0, ch.title
        previous_end = -1.0
        for start, end in ch.parts:
            assert previous_end <= start < end, ch.title
            previous_end = end
        assert 4.0 <= ch.seconds <= 7.0, f"{ch.title}: {ch.seconds:.2f}s"


def test_walkthrough_runs_about_a_minute(bv):
    parts = [bv.INTRO_SECONDS, *(ch.seconds for ch in bv.CHAPTERS), bv.OUTRO_SECONDS]
    total = sum(parts) - bv.FADE * (len(parts) - 1)
    assert 45 <= total <= 75


def test_captions_fit_the_panel_and_are_escaped(bv):
    for ch in bv.CHAPTERS:
        assert len(ch.title) <= 28 and len(ch.line) <= 100, ch.title
    page = bv.panel_html(3, 10, bv.Chapter("job", "Tags <b> & co", "A < B", ((0.0, 6.0),)))
    assert "03 / 10" in page
    assert "Tags &lt;b&gt; &amp; co" in page and "A &lt; B" in page
