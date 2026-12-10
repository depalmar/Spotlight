"""Record short walkthrough videos of the React UI for the README.

Run against a database that holds ONLY demo data (``python seed_demo.py`` on a
fresh ``data/spotlight.db``) so nothing personal ends up on camera:

    python scripts/record_demo.py --out docs/videos [--only dashboard,analytics]

Needs the API (:8001) and the frontend (:5173) running, Playwright's Chromium
(``playwright install chromium``) and ``ffmpeg`` on PATH. Writes ``<clip>.mp4``
and an animated ``<clip>.webp`` preview per clip. The ``job`` and ``chat`` clips
make one AI call each when a provider is configured; skip them with ``--only``
otherwise.

Frames are captured as high-resolution screenshots and assembled with ffmpeg.
Playwright's built-in video recording is a fixed low bitrate and looks soft, so
it is not used.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Locator, Page, sync_playwright

APP = "http://localhost:5173"
API = "http://127.0.0.1:8001"
SIZE = {"width": 1280, "height": 800}
SCALE = 1.5  # device pixel ratio: frames are 1920x1200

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


class Demo:
    """Drives the page and captures a frame after every visible step."""

    def __init__(self, page: Page, frame_dir: Path) -> None:
        self.page = page
        self.frame_dir = frame_dir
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

    def type(self, box: Locator, text: str) -> None:
        for i in range(0, len(text), 3):
            box.type(text[i:i + 3], delay=15)
            self.capture()

    def button(self, name: str, exact: bool = True) -> Locator:
        return self.page.get_by_role("button", name=name, exact=exact).first

    def nav(self, name: str) -> Locator:
        """A sidebar item. Its accessible name can carry a badge ("Dashboard, 1 follow-up due")."""
        return self.page.get_by_role("navigation").get_by_role("button", name=re.compile(rf"^{name}\b")).first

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

    def open_app(self) -> None:
        self.page.goto(APP)
        self.page.wait_for_selector("h1")
        self.page.wait_for_timeout(1200)
        self.pause(700)


def clip_setup(d: Demo) -> None:
    """First-run wizard."""
    d.page.request.post(f"{API}/api/onboarding/reset")  # show the wizard even if it was finished before
    d.open_app()
    if d.page.locator("h1").first.inner_text() != "Set up Spotlight":
        d.click(d.nav("Setup"))
    for step in ("Profile", "Résumé", "AI", "Jobs"):  # Search is skipped: it lists the user's own targets
        d.click(d.page.get_by_role("button", name=step).first, after=1300)
        d.scroll(260, after=1200)
        d.scroll(0, after=500)
    d.scroll(400)
    d.click(d.button("Finish"), after=2000)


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
    for y in (700, 1150, 1600, 2100):
        d.scroll(y, after=1900)
    d.scroll(0, after=900)


def clip_job(d: Demo) -> None:
    """Job page and the ATS check; asks for bullet suggestions (one AI call)."""
    d.open_app()
    d.click(d.nav("Dashboard"))
    d.click(d.button("Top matches", exact=False))
    d.click(d.page.locator("tbody tr").first, after=1800)
    d.scroll(330, after=1700)
    d.click(d.page.get_by_role("tab", name="ATS check").first, after=2200)
    d.scroll(760, after=1900)
    suggest = d.button("Suggest stronger bullets", exact=False)
    if suggest.count():
        d.click(suggest, after=400)
        if d.wait_for("button:has-text('Accept')"):
            d.pause(1000)
            d.point(d.page.get_by_role("button", name="Accept").first)
            d.pause(2300)
        else:
            d.pause(1200)


def clip_chat(d: Demo) -> None:
    """Pipeline chat (one AI call)."""
    d.open_app()
    d.click(d.nav("Chat"))
    new_chat = d.button("New chat", exact=False)
    if new_chat.is_enabled():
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
        d.point(d.page.locator("main table button").first)
        d.pause(1400)
        save = d.button("Save prompt", exact=False)
        if save.count():
            d.click(save, after=1500)
    else:
        d.pause(1500)


CLIPS: dict[str, Callable[[Demo], None]] = {
    "setup": clip_setup,
    "dashboard": clip_dashboard,
    "analytics": clip_analytics,
    "job": clip_job,
    "chat": clip_chat,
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


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="docs/videos")
    parser.add_argument("--only", default="", help="comma-separated clip names (default: all)")
    parser.add_argument("--preview-width", type=int, default=1100)
    parser.add_argument("--preview-fps", type=int, default=10)
    args = parser.parse_args()
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found on PATH")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    wanted = [c.strip() for c in args.only.split(",") if c.strip()] or list(CLIPS)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name in wanted:
            with tempfile.TemporaryDirectory() as tmp:
                ctx = browser.new_context(viewport=SIZE, device_scale_factor=SCALE)
                ctx.add_init_script(_CURSOR_JS)
                page = ctx.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:160]))
                demo = Demo(page, Path(tmp))
                try:
                    CLIPS[name](demo)
                except Exception as e:  # noqa: BLE001 - report and keep whatever was captured
                    print(f"{name}: stopped early: {str(e)[:200]}")
                ctx.close()
                if errors:
                    print(f"{name}: page errors: {errors[:3]}")
                if len(demo.frames) > 1:
                    assemble(demo.frames, out_dir, name, args.preview_width, args.preview_fps)
        browser.close()


if __name__ == "__main__":
    main()
