"""Record short walkthrough videos of the React UI for the README.

Run against a database that holds ONLY demo data (``python seed_demo.py`` on a
fresh ``data/spotlight.db``) so nothing personal ends up on camera:

    python scripts/record_demo.py --out docs/videos [--only dashboard,analytics]

Needs the API (:8001) and the frontend (:5173) running, Playwright's Chromium
(``playwright install chromium``) and ``ffmpeg`` on PATH. Writes ``<clip>.mp4``
and ``<clip>.gif`` per clip. The ``job`` and ``chat`` clips make one AI call
each when a provider is configured; skip them with ``--only`` otherwise.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import Locator, Page, sync_playwright

APP = "http://localhost:5173"
API = "http://127.0.0.1:8001"
SIZE = {"width": 1280, "height": 800}

# Playwright video has no mouse pointer, so draw one that follows the mouse.
_CURSOR_JS = """
(() => {
  const add = () => {
    if (document.getElementById('demo-cursor')) return;
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.style.cssText = 'position:fixed;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;' +
      'border-radius:50%;background:rgba(255,255,255,.85);border:2px solid #3b82f6;pointer-events:none;' +
      'left:-40px;top:-40px;transition:transform .12s';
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
    def __init__(self, page: Page) -> None:
        self.page = page

    def pause(self, ms: int = 900) -> None:
        self.page.wait_for_timeout(ms)

    def point(self, target: Locator) -> None:
        target.scroll_into_view_if_needed()
        box = target.bounding_box()
        if box:
            self.page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=28)
            self.pause(250)

    def click(self, target: Locator, after: int = 1100) -> None:
        self.point(target)
        target.click()
        self.pause(after)

    def button(self, name: str, exact: bool = True) -> Locator:
        return self.page.get_by_role("button", name=name, exact=exact).first

    def nav(self, name: str) -> Locator:
        """A sidebar item. Its accessible name can carry a badge ("Dashboard, 1 follow-up due")."""
        return self.page.get_by_role("navigation").get_by_role("button", name=re.compile(rf"^{name}\b")).first

    def scroll(self, y: int, after: int = 1200) -> None:
        self.page.evaluate(
            "y => document.querySelector('main').scrollTo({ top: y, behavior: 'smooth' })", y
        )
        self.pause(after)

    def open_app(self) -> None:
        self.page.goto(APP)
        self.page.wait_for_selector("h1")
        self.pause(1500)


def clip_setup(d: Demo) -> None:
    """First-run wizard. Expects a fresh database (wizard opens by itself)."""
    d.page.request.post(f"{API}/api/onboarding/reset")  # show the wizard even if it was finished before
    d.open_app()
    if d.page.locator("h1").first.inner_text() != "Set up Spotlight":
        d.click(d.nav("Setup"))
    for step in ("Profile", "Résumé", "AI", "Jobs"):  # Search is skipped: it lists the user's own targets
        d.click(d.page.get_by_role("button", name=step).first, after=1500)
        d.scroll(260, after=1300)
        d.scroll(0, after=600)
    d.scroll(400)
    d.click(d.button("Finish"), after=2200)


def clip_dashboard(d: Demo) -> None:
    d.open_app()
    d.click(d.nav("Dashboard"))
    d.click(d.button("Top matches", exact=False), after=1600)
    d.click(d.button("Needs data", exact=False), after=1600)
    d.click(d.button("All", exact=False), after=900)
    d.click(d.button("Board"), after=1800)
    card = d.page.locator("select").filter(has_text="Move to").first
    d.point(card)
    card.select_option(label="Applied")
    d.pause(1800)
    set_btn = d.button("Set")
    if set_btn.count():
        d.click(set_btn, after=1800)
    d.click(d.button("List"), after=1200)


def clip_analytics(d: Demo) -> None:
    d.open_app()
    d.click(d.nav("Analytics"), after=2000)
    for y in (420, 900, 1380, 1900):
        d.scroll(y, after=2000)
    d.scroll(0, after=1000)


def clip_job(d: Demo) -> None:
    """Job page and the ATS check; asks for bullet suggestions (one AI call)."""
    d.open_app()
    d.click(d.nav("Dashboard"))
    d.click(d.button("Top matches", exact=False))
    d.click(d.page.locator("tbody tr").first, after=2000)
    d.scroll(330, after=1800)
    d.click(d.button("ATS Check"), after=2500)
    d.scroll(760, after=2000)
    suggest = d.button("Suggest stronger bullets", exact=False)
    if suggest.count():
        d.click(suggest, after=500)
        try:
            d.page.wait_for_selector("text=/Accept/", timeout=90000)
            d.pause(1200)
            d.point(d.page.get_by_role("button", name="Accept").first)
            d.pause(2500)
        except Exception:  # noqa: BLE001 - no provider configured: keep the clip anyway
            d.pause(1500)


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
    box.type("Which 3 jobs should I apply to first? Give me a short table and link each job.", delay=22)
    d.pause(500)
    box.press("Enter")
    try:
        d.page.wait_for_selector("main table", timeout=90000)
        d.pause(2500)
        d.point(d.page.locator("main table button").first)
        d.pause(1500)
    except Exception:  # noqa: BLE001 - no provider configured
        d.pause(2000)


CLIPS: dict[str, Callable[[Demo], None]] = {
    "setup": clip_setup,
    "dashboard": clip_dashboard,
    "analytics": clip_analytics,
    "job": clip_job,
    "chat": clip_chat,
}


def _ffmpeg(*args: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def convert(webm: Path, out_dir: Path, name: str, gif_width: int, gif_fps: int) -> None:
    mp4 = out_dir / f"{name}.mp4"
    gif = out_dir / f"{name}.gif"
    _ffmpeg("-i", str(webm), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26",
            "-movflags", "+faststart", str(mp4))
    filters = (
        f"fps={gif_fps},scale={gif_width}:-1:flags=lanczos,split[a][b];"
        "[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle"
    )
    _ffmpeg("-i", str(webm), "-filter_complex", filters, str(gif))
    print(f"{name}: mp4 {mp4.stat().st_size / 1e6:.1f} MB, gif {gif.stat().st_size / 1e6:.1f} MB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="docs/videos")
    parser.add_argument("--only", default="", help="comma-separated clip names (default: all)")
    parser.add_argument("--gif-width", type=int, default=760)
    parser.add_argument("--gif-fps", type=int, default=8)
    args = parser.parse_args()
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found on PATH")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    wanted = [c.strip() for c in args.only.split(",") if c.strip()] or list(CLIPS)

    with sync_playwright() as p, tempfile.TemporaryDirectory() as tmp:
        browser = p.chromium.launch()
        for name in wanted:
            ctx = browser.new_context(viewport=SIZE, record_video_dir=tmp, record_video_size=SIZE)
            ctx.add_init_script(_CURSOR_JS)
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:160]))
            try:
                CLIPS[name](Demo(page))
            except Exception as e:  # noqa: BLE001 - report and keep whatever was recorded
                print(f"{name}: stopped early: {str(e)[:200]}")
            video = page.video
            ctx.close()
            if errors:
                print(f"{name}: page errors: {errors[:3]}")
            if video:
                convert(Path(video.path()), out_dir, name, args.gif_width, args.gif_fps)
        browser.close()


if __name__ == "__main__":
    main()
