"""Record walkthrough videos of the React UI for the README and for sharing.

The one-command way, with your own data kept safe:

    python scripts/record_demo.py --session [--only dashboard,career] [--no-ai]

``--session`` stops nothing for you: stop the Spotlight API (port 8001) and the
Streamlit dashboard (8501) first. It then moves your database, ``output/``,
``master_resume.json``, ``candidate_profile.json`` and ``search_config.json``
into ``data/recording-session/`` (writing a manifest before each move), puts
the example résumé, profile and search settings in their place, seeds the
demo data (``seed_demo.py``), starts the API on 8001 (and the frontend on
5173 if it is not running), records, stops what it started and moves your
files back, checking each one against the size and SHA-256 it had before. If a
run is interrupted (power cut, closed terminal), put everything back with:

    python scripts/record_demo.py --restore

Without ``--session`` it records against whatever the running API serves, so
run it only on a database that holds demo data alone.

Needs Playwright's Chromium (``playwright install chromium``) and ``ffmpeg`` on
PATH. Writes ``<clip>.mp4`` and an animated ``<clip>.webp`` preview per clip.
``tour`` is one longer video (about a minute) for LinkedIn or a README hero.
The ``job`` and ``chat`` clips make one AI call each when a provider is
configured; ``--no-ai`` skips those steps (the chat clip then shows the seeded
history instead).

Frames are captured as high-resolution screenshots and assembled with ffmpeg.
Playwright's built-in video recording is a fixed low bitrate and looks soft, so
it is not used.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import Locator, Page, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
APP = "http://localhost:5173"
API = "http://127.0.0.1:8001"
SIZE = {"width": 1280, "height": 800}
SCALE = 1.5  # device pixel ratio: frames are 1920x1200
ALLOW_AI = True  # --no-ai turns off the steps that make an AI call

# --- Recording session: your data aside, the demo in its place -------------------------

SESSION_DIR = ROOT / "data" / "recording-session"
MANIFEST = SESSION_DIR / "manifest.json"
# (path, example to copy in its place). Everything listed is moved aside when it
# exists, and whatever the session left at that path is removed on restore. The
# database's -wal and -shm files are listed so the demo's are never paired with
# your database.
SWAP: list[tuple[str, str | None]] = [
    ("data/spotlight.db", None),
    ("data/spotlight.db-wal", None),
    ("data/spotlight.db-shm", None),
    ("output", None),
    ("master_resume.json", "master_resume.example.json"),
    ("candidate_profile.json", "candidate_profile.example.json"),
    ("search_config.json", "search_config.example.json"),
]


def _fingerprint(path: Path) -> dict[str, object]:
    """Size and SHA-256 of a file; for a folder, every file's relative path, size and SHA-256."""
    def digest(p: Path) -> str:
        h = hashlib.sha256()
        with open(p, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()

    if path.is_dir():
        files = sorted(p for p in path.rglob("*") if p.is_file())
        return {"dir": {p.relative_to(path).as_posix(): [p.stat().st_size, digest(p)] for p in files}}
    return {"file": [path.stat().st_size, digest(path)]}


def _write_manifest(manifest: dict[str, object]) -> None:
    tmp = MANIFEST.with_suffix(".tmp")
    tmp.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    os.replace(tmp, MANIFEST)


def _listening(port: int) -> bool:
    """Whether anything accepts connections on the port, over IPv4 or IPv6 (Vite listens on ::1)."""
    for family, host in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        with socket.socket(family, socket.SOCK_STREAM) as s:
            s.settimeout(0.5)
            try:
                if s.connect_ex((host, port)) == 0:
                    return True
            except OSError:
                continue
    return False


def _remove(path: Path) -> None:
    for attempt in range(20):  # Windows may hold a file a moment after its process exits
        try:
            if path.is_dir():
                shutil.rmtree(path)
            elif path.exists():
                path.unlink()
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.5)


def _move(src: Path, dest: Path) -> None:
    for attempt in range(20):
        try:
            os.replace(src, dest)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.5)


def start_session() -> None:
    """Move your data aside, put the demo in its place and seed it.

    The manifest is written before anything moves: which paths existed, their
    fingerprints, each move's state and the phase (``moving``, then ``demo`` once
    the demo files may be in place). ``restore_session`` relies on it to remove
    only what the session made.
    """
    if SESSION_DIR.exists():
        raise SystemExit(f"A recording session was not finished ({SESSION_DIR}). "
                         "Run `python scripts/record_demo.py --restore` first.")
    busy = [port for port in (8001, 8501) if _listening(port)]
    if busy:
        raise SystemExit(f"Something is listening on port(s) {busy}. Stop the Spotlight API and the Streamlit "
                         "dashboard first: a session moves the database aside while it records.")
    missing = [ex for _, ex in SWAP if ex and not (ROOT / ex).exists()]
    if missing:
        raise SystemExit(f"Missing example file(s): {missing}")
    items: list[dict[str, object]] = []
    for rel, _example in SWAP:
        src = ROOT / rel
        items.append({"path": rel, "existed": src.exists(), "stored": rel.replace("/", "__"),
                      "fingerprint": _fingerprint(src) if src.exists() else None, "state": "waiting"})
    manifest: dict[str, object] = {"started_at": datetime.now(timezone.utc).isoformat(), "phase": "moving",
                                   "items": items}
    SESSION_DIR.mkdir(parents=True)
    _write_manifest(manifest)
    for item in items:
        if not item["existed"]:
            continue
        item["state"] = "moving"
        _write_manifest(manifest)  # recorded before the move, so an interruption can always be undone
        _move(ROOT / str(item["path"]), SESSION_DIR / str(item["stored"]))
        item["state"] = "moved"
        _write_manifest(manifest)
    manifest["phase"] = "demo"
    _write_manifest(manifest)
    for rel, example in SWAP:
        if example:
            shutil.copyfile(ROOT / example, ROOT / rel)
    (ROOT / "output").mkdir(exist_ok=True)
    print(f"Your data is in {SESSION_DIR.relative_to(ROOT)} until the session ends.")
    subprocess.run([sys.executable, "seed_demo.py"], cwd=ROOT, check=True)


def restore_session() -> bool:
    """Put your data back and check it. True when there was nothing to do or all of it matched.

    Nothing is removed or moved until every saved copy the manifest lists is
    found. Then what the session made at the swapped paths (the demo database
    with its -wal/-shm, the demo output/ and the example copies) is removed, and
    your files are moved back and checked against their fingerprints. A path
    that never left (an interrupted start) is left alone.
    """
    if not MANIFEST.exists():
        if SESSION_DIR.exists() and any(SESSION_DIR.iterdir()):
            print(f"{SESSION_DIR} has files but no manifest: nothing was changed. Move them back by hand.")
            return False
        if SESSION_DIR.exists():
            SESSION_DIR.rmdir()
        print("No recording session to restore.")
        return True
    if any(_listening(port) for port in (8001, 8501)):
        print("Stop the Spotlight API (8001) and the Streamlit dashboard (8501) first, then run --restore again.")
        return False
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    demo_in_place = manifest.get("phase") == "demo"
    back: list[dict[str, object]] = []
    made: list[Path] = []
    for item in manifest.get("items", []):
        target, stored = ROOT / item["path"], SESSION_DIR / item["stored"]
        if item.get("existed"):
            if stored.exists():
                if target.exists() and not demo_in_place:
                    print(f"{item['path']} exists although the session had not put the demo in place. "
                          f"Nothing was changed; compare it with {stored}.")
                    return False
                back.append(item)
                if target.exists():
                    made.append(target)
            elif target.exists() and item.get("state") in ("waiting", "moving"):
                continue  # interrupted before this move: the original never left
            else:
                print(f"The saved copy of {item['path']} is missing ({stored}). Nothing was changed; "
                      "check that folder before running --restore again.")
                return False
        elif demo_in_place and target.exists():
            made.append(target)  # did not exist before the session
    for path in made:
        _remove(path)
    problems = []
    for item in back:
        target = ROOT / str(item["path"])
        _move(SESSION_DIR / str(item["stored"]), target)
        if _fingerprint(target) != item["fingerprint"]:
            problems.append(item["path"])
    if problems:
        print(f"Restored, but these differ from what was saved: {problems}. The manifest is kept in {SESSION_DIR}.")
        return False
    MANIFEST.unlink()
    SESSION_DIR.rmdir()
    print(f"Your data is back and matches what was saved ({len(back)} item(s) checked).")
    return True


def _stop(proc: subprocess.Popen[bytes] | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    if os.name == "nt":  # end the whole tree (npm starts node through a shell)
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, check=False)
    else:
        proc.terminate()
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()


def _wait_http(url: str, seconds: int) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:  # noqa: S310 - fixed local URL
                if r.status < 500:
                    return True
        except OSError:
            pass
        time.sleep(0.5)
    return False


def serve() -> tuple[subprocess.Popen[bytes], subprocess.Popen[bytes] | None]:
    """Start the API on 8001 and, when nothing serves 5173 yet, the frontend dev server."""
    api = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "api:app", "--host", "127.0.0.1", "--port", "8001",
         "--no-proxy-headers", "--log-level", "warning"], cwd=ROOT)
    web = None
    if not _listening(5173):
        npm = shutil.which("npm")
        if not npm:
            _stop(api)
            raise RuntimeError("npm not found on PATH: start the frontend (npm run dev in frontend/) first")
        web = subprocess.Popen([npm, "run", "dev"], cwd=ROOT / "frontend")
    if not _wait_http(f"{API}/health", 60):
        _stop(api)
        _stop(web)
        raise RuntimeError("The API did not start on port 8001")
    if not _wait_http(APP, 60):
        _stop(api)
        _stop(web)
        raise RuntimeError("The frontend did not start on port 5173")
    return api, web


def finish_setup() -> None:
    """Mark first-run setup finished, as you would with Finish, so clips open on the app, not the wizard.

    The demo uses the example résumé and profile, which setup otherwise counts as not done yet.
    """
    request = urllib.request.Request(f"{API}/api/onboarding/finish", method="POST")
    with urllib.request.urlopen(request, timeout=10):  # noqa: S310 - fixed local URL
        pass


def demo_state() -> tuple[str | None, dict[str, int]]:
    """The seeded chat history (JSON for localStorage) and demo job ids by slug, from the database."""
    sys.path.insert(0, str(ROOT))
    import db  # noqa: PLC0415 - the repository root is only on the path now
    import seed_demo  # noqa: PLC0415

    with db.get_db() as conn:
        rows = conn.execute("SELECT id, url FROM jobs WHERE source = ?", (seed_demo.DEMO_SOURCE,)).fetchall()
    ids = {r["url"].removeprefix("https://demo.example/"): r["id"] for r in rows}
    chats = seed_demo.demo_conversations()
    return (json.dumps(chats) if chats["conversations"] else None), ids


# --- Driving the page -------------------------------------------------------------------

# Screenshots carry no mouse pointer, so draw one that follows the mouse.
_CURSOR_JS = """
(() => {
  const add = () => {
    if (document.getElementById('demo-cursor')) return;
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.style.cssText = 'position:fixed;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;' +
      'border-radius:50%;background:rgba(255,255,255,.9);border:2px solid #3b82f6;pointer-events:none;' +
      'left:-40px;top:-40px;box-shadow:0 0 0 3px rgba(59,130,246,.25)';
    document.documentElement.appendChild(c);
    addEventListener('mousemove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', () => { c.style.transform = 'scale(.6)'; }, true);
    addEventListener('mouseup', () => { c.style.transform = 'scale(1)'; }, true);
  };
  if (document.documentElement) add();
  addEventListener('DOMContentLoaded', add);
})();
"""

# Seeded chat history goes into the recording browser once; the app's own
# writes during the clip are kept.
_CHATS_JS = """
(chats) => {
  try {
    if (!localStorage.getItem('spotlight.chats.v2')) localStorage.setItem('spotlight.chats.v2', chats);
  } catch (e) { /* storage unavailable: the chat view starts empty */ }
}
"""


class Demo:
    """Drives the page and captures a frame after every visible step."""

    def __init__(self, page: Page, frame_dir: Path, ids: dict[str, int]) -> None:
        self.page = page
        self.frame_dir = frame_dir
        self.ids = ids
        self.frames: list[tuple[Path, float]] = []
        self.mouse = (SIZE["width"] / 2, SIZE["height"] / 2)

    def capture(self) -> None:
        path = self.frame_dir / f"f{len(self.frames):05d}.jpg"
        self.page.screenshot(path=str(path), type="jpeg", quality=93)
        self.frames.append((path, time.monotonic()))

    def pause(self, ms: int = 900) -> None:
        """Hold for ``ms`` while capturing, so transitions and scrolling are recorded."""
        end = time.monotonic() + ms / 1000
        self.capture()
        while time.monotonic() < end:
            self.page.wait_for_timeout(40)
            self.capture()

    def wait_for(self, selector: str, timeout_ms: int = 90000) -> bool:
        """Wait for a selector (e.g. an AI reply), still capturing. False on timeout."""
        end = time.monotonic() + timeout_ms / 1000
        while time.monotonic() < end:
            if self.page.locator(selector).count():
                return True
            self.page.wait_for_timeout(350)
            self.capture()
        return False

    def point(self, target: Locator) -> None:
        target.scroll_into_view_if_needed()
        box = target.bounding_box()
        if not box:
            return
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        x0, y0 = self.mouse
        steps = 12
        for i in range(1, steps + 1):
            t = i / steps
            ease = t * t * (3 - 2 * t)  # smoothstep
            self.page.mouse.move(x0 + (x - x0) * ease, y0 + (y - y0) * ease)
            self.capture()
        self.mouse = (x, y)
        self.pause(200)

    def click(self, target: Locator, after: int = 1100) -> None:
        self.point(target)
        target.click()
        self.pause(after)

    def click_if(self, target: Locator, after: int = 1100) -> bool:
        """Click when the element is there; a clip carries on without it otherwise."""
        if target.count() and target.is_visible():
            self.click(target, after=after)
            return True
        return False

    def type(self, box: Locator, text: str) -> None:
        for i in range(0, len(text), 3):
            box.type(text[i:i + 3], delay=15)
            self.capture()

    def button(self, name: str, exact: bool = True) -> Locator:
        return self.page.get_by_role("button", name=name, exact=exact).first

    def nav(self, name: str) -> Locator:
        """A sidebar item. Its accessible name can carry a badge ("Dashboard, 1 follow-up due")."""
        return self.page.get_by_role("navigation").get_by_role("button", name=re.compile(rf"^{name}\b")).first

    def tab(self, name: str) -> Locator:
        return self.page.get_by_role("tab", name=name).first

    def scroll(self, y: int, after: int = 1200) -> None:
        """Scroll the main pane in small eased steps, capturing each, so it reads as motion."""
        start = self.page.evaluate("document.querySelector('main').scrollTop")
        steps = 14
        for i in range(1, steps + 1):
            t = i / steps
            ease = t * t * (3 - 2 * t)
            self.page.evaluate(
                "y => document.querySelector('main').scrollTo({ top: y, behavior: 'instant' })",
                start + (y - start) * ease,
            )
            self.capture()
        self.pause(after)

    def scroll_to(self, target: Locator, offset: int = 90, after: int = 1200) -> None:
        """Scroll the main pane until ``target`` sits ``offset`` px below its top."""
        if not target.count():
            return
        y = self.page.evaluate(
            "([el, off]) => { const m = document.querySelector('main');"
            " return m.scrollTop + el.getBoundingClientRect().top - m.getBoundingClientRect().top - off; }",
            [target.element_handle(), offset],
        )
        self.scroll(max(0, int(y)), after=after)

    def open_app(self, route: str = "") -> None:
        self.page.goto(f"{APP}/{route}")
        self.page.wait_for_selector("h1")
        self.page.wait_for_timeout(1200)
        self.pause(700)

    def open_job(self, slug: str) -> bool:
        """A demo job's page by its route (``#/jobs/<id>``); False when it was not seeded."""
        job_id = self.ids.get(slug)
        if job_id is None:
            return False
        self.page.goto(f"{APP}/#/jobs/{job_id}")
        self.page.wait_for_selector("h1")
        self.page.wait_for_timeout(1000)
        self.pause(900)
        return True


# --- Clips --------------------------------------------------------------------------------

def clip_setup(d: Demo) -> None:
    """First-run wizard. Setup is marked finished again afterwards, whatever happens."""
    d.page.request.post(f"{API}/api/onboarding/reset")  # show the wizard even if it was finished before
    try:
        d.open_app()
        if d.page.locator("h1").first.inner_text() != "Set up Spotlight":
            d.click(d.nav("Setup"))
        steps = d.page.get_by_role("navigation", name="Setup steps")
        for number in (1, 2, 3, 5):  # profile, résumé, AI, jobs; search is skipped: it lists search targets
            d.click(steps.get_by_role("button", name=re.compile(rf"^Step {number}:")).first, after=1300)
            d.scroll(260, after=1200)
            d.scroll(0, after=500)
        d.scroll(400)
        d.click(d.button("Finish"), after=2000)
    finally:
        d.page.request.post(f"{API}/api/onboarding/finish")


def clip_dashboard(d: Demo) -> None:
    d.open_app()
    d.click(d.nav("Dashboard"))
    d.click(d.button("Top matches", exact=False), after=1500)
    d.click(d.button("Needs data", exact=False), after=1500)
    d.click(d.button("All", exact=False), after=800)
    d.click(d.button("Board"), after=1700)
    menu = d.page.get_by_role("button", name=re.compile(r"^Move .* to another stage$")).first
    d.click(menu, after=700)
    d.click(d.page.get_by_role("menuitem", name="Move to Applied").first, after=1700)
    set_btn = d.button("Set")
    if set_btn.count():
        d.click(set_btn, after=1700)
    d.click(d.button("List"), after=1100)


def clip_analytics(d: Demo) -> None:
    d.open_app()
    d.click(d.nav("Analytics"), after=1800)
    chart = d.page.locator("figure").filter(has=d.page.locator("svg.recharts-surface")).first
    if chart.count():  # pay chart: switch the comparison, then open one dot's jobs
        d.scroll(300, after=900)
        role_fit = d.page.get_by_text("Role fit", exact=True).first
        if role_fit.count():
            d.click(role_fit, after=1400)
        dots = chart.locator("svg.recharts-surface g.recharts-scatter circle")
        if dots.count():
            dot = dots.nth(dots.count() // 2)
            d.point(dot)
            d.pause(900)  # tooltip
            dot.click(force=True)
            d.pause(1800)
    for y in (700, 1150, 1600, 2100, 2600, 3100):
        d.scroll(y, after=1700)
    d.scroll(0, after=900)


def clip_job(d: Demo) -> None:
    """Job page and the ATS check; with AI, asks for bullet suggestions (one AI call)."""
    d.open_app()
    d.click(d.nav("Dashboard"))
    d.click(d.button("Top matches", exact=False))
    d.click(d.page.locator("tbody tr").first, after=1800)
    d.scroll(330, after=1700)
    d.click(d.tab("ATS check"), after=2200)
    d.scroll(760, after=1900)
    suggest = d.button("Suggest stronger bullets", exact=False)
    if ALLOW_AI and suggest.count():
        d.click(suggest, after=400)
        if d.wait_for("button:has-text('Accept')"):
            d.pause(1000)
            d.point(d.page.get_by_role("button", name="Accept").first)
            d.pause(2300)
        else:
            d.pause(1200)


def clip_interview(d: Demo) -> None:
    """Interview prep and debriefs on a job, then the lessons across interviews."""
    if not d.open_job("harbor/agent-platform"):
        return
    d.click_if(d.tab("Interview prep"), after=1600)
    debriefs = d.page.locator("#debriefs-title")
    d.scroll_to(debriefs, after=1400)
    opener = d.page.locator("section[aria-labelledby^='debrief-'] h3 button[aria-expanded='false']").first
    if d.click_if(opener, after=1500):
        d.scroll_to(opener, offset=40, after=1600)
        d.scroll(d.page.evaluate("document.querySelector('main').scrollTop") + 520, after=1800)
    d.click(d.nav("Chat"), after=1200)
    d.click_if(d.tab("Lessons learned"), after=2000)
    d.scroll(300, after=1500)
    d.scroll(0, after=700)


def clip_career(d: Demo) -> None:
    """Career path: what the pipeline says, the saved plan and its progress."""
    d.open_app()
    d.click(d.nav("Career path"), after=2000)
    d.scroll_to(d.page.locator("#cp-data"), after=1800)
    d.scroll_to(d.page.locator("#cp-plan"), after=1800)
    for step in (420, 420, 420):
        d.scroll(d.page.evaluate("document.querySelector('main').scrollTop") + step, after=1500)
    in_progress = d.page.get_by_role("radio", name="Done")
    if in_progress.count() > 2:  # mark the next action done
        target = in_progress.nth(2)
        d.point(target)
        target.check(force=True)
        d.pause(1600)
    d.scroll(0, after=900)


def clip_files(d: Demo) -> None:
    """Files: every document the app made, by job and type."""
    d.open_app()
    d.click(d.nav("Files"), after=1800)
    group = d.page.get_by_role("group", name="Type")
    if group.count():
        buttons = group.get_by_role("button")
        if buttons.count() > 1:
            d.click(buttons.nth(1), after=1300)
            d.click(buttons.nth(0), after=1000)
    search = d.page.get_by_role("searchbox").first
    if not search.count():
        search = d.page.get_by_label("Search files by job, company, type or file name")
    if search.count():
        d.point(search)
        search.click()
        d.type(search, "Harbor")
        d.pause(1500)
        search.fill("")
        d.pause(900)


def clip_chat(d: Demo) -> None:
    """Pipeline chat: the saved history and a job link; with AI, a new question (one AI call)."""
    d.open_app()
    d.click(d.nav("Chat"), after=1500)
    table = d.page.locator("main table")
    if table.count():
        d.scroll_to(table.first, offset=160, after=1800)
    if ALLOW_AI:
        new_chat = d.button("New chat", exact=False)
        if new_chat.count() and new_chat.is_enabled():
            d.page.once("dialog", lambda dialog: dialog.accept())
            d.click(new_chat)
        box = d.page.get_by_role("textbox").first
        d.point(box)
        box.click()
        d.type(box, "Which 3 jobs should I apply to first? Give me a short table and link each job.")
        d.pause(400)
        box.press("Enter")
        if d.wait_for("main table"):
            d.pause(2200)
    link = d.page.locator("main table button").first
    if link.count():
        d.click(link, after=2000)


def clip_tour(d: Demo) -> None:
    """About a minute through the whole app, with no AI calls: for LinkedIn or a README hero."""
    d.open_app()
    d.click(d.nav("Dashboard"), after=1200)
    d.click(d.button("Top matches", exact=False), after=1500)
    d.click(d.page.locator("tbody tr").first, after=1800)
    d.scroll(330, after=1500)
    d.click_if(d.tab("Company intel"), after=1800)
    d.click_if(d.tab("Interview prep"), after=1600)
    d.scroll(900, after=1400)
    d.click(d.nav("Analytics"), after=1800)
    for y in (500, 1100, 1700, 2300):
        d.scroll(y, after=1500)
    d.click(d.nav("Career path"), after=1800)
    d.scroll_to(d.page.locator("#cp-plan"), after=2000)
    d.scroll(d.page.evaluate("document.querySelector('main').scrollTop") + 450, after=1500)
    d.click(d.nav("Chat"), after=1500)
    table = d.page.locator("main table")
    if table.count():
        d.scroll_to(table.first, offset=160, after=2000)
    d.click_if(d.tab("Lessons learned"), after=2000)
    d.click(d.nav("Files"), after=1800)
    d.click(d.nav("Dashboard"), after=1500)


CLIPS: dict[str, Callable[[Demo], None]] = {
    "setup": clip_setup,
    "dashboard": clip_dashboard,
    "analytics": clip_analytics,
    "job": clip_job,
    "interview": clip_interview,
    "career": clip_career,
    "files": clip_files,
    "chat": clip_chat,
    "tour": clip_tour,
}


def _ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def assemble(frames: list[tuple[Path, float]], out_dir: Path, name: str, preview_width: int, preview_fps: int) -> None:
    """Frames (with real timestamps) -> mp4 and animated webp."""
    listing = frames[0][0].parent / "frames.txt"
    lines: list[str] = []
    for i, (path, at) in enumerate(frames):
        nxt = frames[i + 1][1] if i + 1 < len(frames) else at + 0.6
        lines += [f"file '{path.as_posix()}'", f"duration {max(nxt - at, 0.02):.3f}"]
    lines.append(f"file '{frames[-1][0].as_posix()}'")  # concat demuxer needs the last file repeated
    listing.write_text("\n".join(lines), encoding="utf-8")

    mp4 = out_dir / f"{name}.mp4"
    webp = out_dir / f"{name}.webp"
    source = ["-f", "concat", "-safe", "0", "-i", str(listing)]
    _ffmpeg(*source, "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "20",
            "-movflags", "+faststart", str(mp4))
    _ffmpeg(*source, "-vf", f"fps={preview_fps},scale={preview_width}:-2:flags=lanczos",
            "-c:v", "libwebp_anim", "-lossless", "0", "-q:v", "72", "-compression_level", "6", "-loop", "0", str(webp))
    seconds = frames[-1][1] - frames[0][1]
    print(f"{name}: {seconds:.0f}s, {len(frames)} frames, mp4 {mp4.stat().st_size / 1e6:.1f} MB, "
          f"webp {webp.stat().st_size / 1e6:.1f} MB")


def record(wanted: list[str], out_dir: Path, preview_width: int, preview_fps: int) -> None:
    chats, ids = demo_state()
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name in wanted:
            with tempfile.TemporaryDirectory() as tmp:
                ctx = browser.new_context(viewport=SIZE, device_scale_factor=SCALE)
                ctx.add_init_script(_CURSOR_JS)
                if chats:
                    ctx.add_init_script(f"({_CHATS_JS})({json.dumps(chats)})")
                page = ctx.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:160]))
                demo = Demo(page, Path(tmp), ids)
                try:
                    CLIPS[name](demo)
                except Exception as e:  # noqa: BLE001 - report and keep whatever was captured
                    print(f"{name}: stopped early: {str(e)[:200]}")
                ctx.close()
                if errors:
                    print(f"{name}: page errors: {errors[:3]}")
                if len(demo.frames) > 1:
                    assemble(demo.frames, out_dir, name, preview_width, preview_fps)
        browser.close()


def main() -> None:
    global ALLOW_AI
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="docs/videos")
    parser.add_argument("--only", default="", help=f"comma-separated clips (default: all): {', '.join(CLIPS)}")
    parser.add_argument("--session", action="store_true",
                        help="move your data aside, record on fresh demo data, then put your data back")
    parser.add_argument("--restore", action="store_true", help="put your data back after an interrupted session")
    parser.add_argument("--no-ai", action="store_true", help="skip the steps that make an AI call")
    parser.add_argument("--preview-width", type=int, default=1100)
    parser.add_argument("--preview-fps", type=int, default=10)
    args = parser.parse_args()
    if args.restore:
        raise SystemExit(0 if restore_session() else 1)
    ALLOW_AI = not args.no_ai
    wanted = [c.strip() for c in args.only.split(",") if c.strip()] or list(CLIPS)
    unknown = [c for c in wanted if c not in CLIPS]
    if unknown:
        raise SystemExit(f"Unknown clip(s): {unknown}. Choose from: {', '.join(CLIPS)}")
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found on PATH")
    out_dir = (ROOT / args.out) if not Path(args.out).is_absolute() else Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    if not args.session:
        record(wanted, out_dir, args.preview_width, args.preview_fps)
        return
    start_session()
    api = web = None
    try:
        api, web = serve()
        finish_setup()
        record(wanted, out_dir, args.preview_width, args.preview_fps)
    finally:
        _stop(api)
        _stop(web)
        if not restore_session():
            raise SystemExit("Your data was NOT fully restored: see the message above, then run "
                             "`python scripts/record_demo.py --restore`.")


if __name__ == "__main__":
    main()
