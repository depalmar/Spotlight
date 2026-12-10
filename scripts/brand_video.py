"""Build the branded walkthrough video from the clips that record_demo.py made.

    python scripts/brand_video.py [--clips docs/videos] [--out docs/videos/walkthrough.mp4]

Run it after ``python scripts/record_demo.py --session``. It only reads the clips and writes
``walkthrough.mp4`` (1920x1080, 30 fps, no audio), a poster image of its title card and an
animated ``.webp`` preview next to it. The video is a title card over a dimmed frame of the
app, one chapter per feature (a numbered caption on the left, the clip on the right, cropped
past the sidebar so the page reads at full width) and a closing card, joined by short
cross-fades. Chromium (Playwright) draws the cards in the app's own fonts and colours; ffmpeg
cuts, scales and joins the clips.

Each chapter names the stretches of its clip to show, in seconds, so it can skip the wait for
an AI answer. When a clip is recorded again and its timing moves, adjust ``CHAPTERS``.
"""
from __future__ import annotations

import argparse
import html
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
W, H = 1920, 1080
PANEL = 640  # caption panel; the app gets the other 1280 px
PANE = W - PANEL
FPS = 30
FADE = 0.5  # seconds of cross-fade between parts
INTRO_SECONDS, OUTRO_SECONDS = 3.5, 5.0
VIEW_W, VIEW_H = 1280, 800  # record_demo's viewport, CSS px
SIDEBAR = 240  # CSS px of the app's sidebar, left out of each chapter

NAME = "Spotlight"
BYLINE = "Raymond DePalma"
INTRO = "Finds jobs, scores them against your profile and drafts the tailored résumé and cover letter."
INTRO_ACCENT = "Runs on your own computer"
URL = "github.com/depalmar/Spotlight"
LICENCE = "Source available under PolyForm Strict 1.0.0"

# The app's dark theme (frontend/src/index.css).
BG, PANEL_BG, LINE, TEXT, SOFT, ACCENT = "#0e1526", "#16203a", "#26345a", "#eef1f7", "#a9b3c9", "#f2b544"


@dataclass(frozen=True)
class Chapter:
    clip: str
    title: str
    line: str
    parts: tuple[tuple[float, float], ...]  # stretches of the clip to show, in seconds
    speed: float = 1.5

    @property
    def seconds(self) -> float:
        return _frames(sum(end - start for start, end in self.parts) / self.speed)


CHAPTERS: tuple[Chapter, ...] = (
    Chapter("setup", "Set up in five steps",
            "Your profile, résumé, AI provider, where to look and a first search.",
            ((8.0, 21.5),), speed=2.4),
    Chapter("dashboard", "Your best matches first",
            "Every job scored 0 to 100 on remote policy, role fit, company health and pay.",
            ((0.5, 9.5),), speed=1.6),
    Chapter("job", "Every score explained",
            "The score broken down, an AI read of the fit and where the pay sits.",
            ((8.5, 13.2), (17.2, 18.8)), speed=1.2),
    Chapter("job", "Check your résumé first",
            "Keyword coverage and format checks with no AI, then rewrites you accept one at a time.",
            ((14.0, 16.6), (19.4, 20.8), (29.0, 33.0)), speed=1.45),
    Chapter("dashboard", "Track every application",
            "Move a job to Applied and set its follow-up reminder in one click.",
            ((12.5, 21.5),), speed=1.6),
    Chapter("interview", "Learn from each interview",
            "Note what you were asked. The AI says what a strong answer covers and turns it into lessons.",
            ((3.4, 6.9), (9.2, 13.4)), speed=1.4),
    Chapter("analytics", "Know what to do next",
            "Strong matches you have not applied to, pay against fit and the skills employers ask for.",
            ((3.0, 6.5), (7.5, 12.5), (21.0, 25.0)), speed=2.2),
    Chapter("career", "Plan the next role",
            "A staged plan from the role you have to the one you want, built from the jobs you track.",
            ((2.2, 13.2),), speed=2.0),
    Chapter("files", "All your documents",
            "Tailored résumés, cover letters and notes for each job, to filter, search or download.",
            ((2.2, 11.0),), speed=1.6),
    Chapter("chat", "Ask about your pipeline",
            "Answers about your pipeline, gaps and next steps, with links straight to the jobs.",
            ((2.2, 3.8), (7.0, 11.5), (22.5, 29.0)), speed=2.0),
)


def _frames(seconds: float) -> float:
    """Round to a whole number of frames, so the cross-fade offsets add up exactly."""
    return round(seconds * FPS) / FPS


def _run(*args: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *args], check=True)


def _duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         check=True, capture_output=True, text=True).stdout
    return float(out.strip())


# --- Cards ------------------------------------------------------------------------------------

def _fonts() -> str:
    """@font-face rules for the app's own Sora and Inter, from frontend/node_modules."""
    base = ROOT / "frontend" / "node_modules" / "@fontsource-variable"
    rules = []
    for family, path in (("Sora", base / "sora" / "files" / "sora-latin-wght-normal.woff2"),
                         ("Inter", base / "inter" / "files" / "inter-latin-wght-normal.woff2")):
        if path.exists():
            rules.append(f"@font-face {{ font-family: '{family} Card'; src: url('{path.as_uri()}') format('woff2');"
                         " font-weight: 100 900; }")
        else:
            print(f"{family} not found at {path}: run `npm ci` in frontend/ for the app's fonts. Using a system font.")
    return "\n".join(rules)


def _logo() -> str:
    svg = (ROOT / "docs" / "logo.svg").read_text(encoding="utf-8")
    return svg[svg.index("<svg"):]


CSS = (f":root {{ --bg: {BG}; --panel: {PANEL_BG}; --line: {LINE}; --text: {TEXT}; --soft: {SOFT}; "
       f"--accent: {ACCENT}; --panel-w: {PANEL}px; --w: {W}px; --h: {H}px; }}" + """
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { overflow: hidden; background: var(--bg); }
body { font-family: 'Inter Card', 'Segoe UI', sans-serif; color: var(--text); -webkit-font-smoothing: antialiased; }
.display { font-family: 'Sora Card', 'Segoe UI', sans-serif; }
.rule { display: block; width: 40px; height: 4px; border-radius: 2px; background: var(--accent); }
.soft { color: var(--soft); }

.panel { position: relative; width: var(--panel-w); height: var(--h); padding: 126px 64px 0;
         background: var(--panel); border-right: 2px solid var(--line); }
.count { margin-top: 22px; font-size: 32px; font-weight: 600; color: var(--accent); font-variant-numeric: tabular-nums; }
.panel h1 { margin-top: 40px; font-size: 58px; line-height: 1.17; font-weight: 600; letter-spacing: -0.01em; }
.panel p { margin-top: 28px; font-size: 30px; line-height: 1.5; }
.foot { position: absolute; left: 64px; bottom: 64px; display: flex; align-items: center; gap: 14px; font-size: 26px; }
.foot svg { width: 34px; height: 34px; }
.foot b { font-weight: 600; }

.card { position: relative; width: var(--w); height: var(--h); }
.card .shot { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top left;
              filter: blur(3px); }
.card .veil { position: absolute; inset: 0; background: rgba(14, 21, 38, 0.9); }
.card .center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center;
                justify-content: center; text-align: center; }
.eyebrow { display: flex; align-items: center; gap: 18px; font-size: 26px; font-weight: 600; color: var(--accent);
           letter-spacing: 0.2em; text-transform: uppercase; }
.card h1 { display: flex; align-items: center; gap: 30px; font-size: 116px; font-weight: 700; letter-spacing: -0.02em; }
.card h1 svg { width: 108px; height: 108px; }
.intro h1 { margin-top: 30px; }
.sub { margin-top: 30px; max-width: 1040px; font-size: 42px; line-height: 1.35; }
.accent { margin-top: 44px; font-size: 40px; font-weight: 600; color: var(--accent); }
.url { margin-top: 40px; font-size: 48px; font-weight: 600; color: var(--accent); }
.meta { margin-top: 20px; font-size: 34px; }
.outro .rule { margin-top: 60px; }
.by { margin-top: 44px; font-size: 44px; font-weight: 600; }
""")


def _page(body: str) -> str:
    return (f"<!DOCTYPE html><html><head><meta charset='utf-8'><style>{_fonts()}\n{CSS}</style></head>"
            f"<body>{body}</body></html>")


def panel_html(number: int, total: int, chapter: Chapter) -> str:
    e = html.escape
    return _page(
        f"<div class='panel'><span class='rule'></span><div class='count'>{number:02d} / {total:02d}</div>"
        f"<h1 class='display'>{e(chapter.title)}</h1><p class='soft'>{e(chapter.line)}</p>"
        f"<div class='foot'>{_logo()}<b>{e(NAME)}</b><span class='soft'>· {e(BYLINE)}</span></div></div>")


def intro_html(shot: Path) -> str:
    e = html.escape
    return _page(
        f"<div class='card intro'><img class='shot' src='{shot.as_uri()}'><div class='veil'></div><div class='center'>"
        f"<div class='eyebrow'><span class='rule'></span>{e(BYLINE)}</div>"
        f"<h1 class='display'>{_logo()}{e(NAME)}</h1><p class='sub soft'>{e(INTRO)}</p>"
        f"<p class='accent'>{e(INTRO_ACCENT)}</p></div></div>")


def outro_html(shot: Path) -> str:
    e = html.escape
    return _page(
        f"<div class='card outro'><img class='shot' src='{shot.as_uri()}'><div class='veil'></div><div class='center'>"
        f"<h1 class='display'>{_logo()}{e(NAME)}</h1><p class='url'>{e(URL)}</p>"
        f"<p class='meta soft'>{e(LICENCE)}</p><span class='rule'></span><p class='by'>{e(BYLINE)}</p></div></div>")


def render_cards(work: Path, shot: Path) -> tuple[Path, Path, list[Path]]:
    """Draw the title card, the closing card and one caption panel per chapter."""
    jobs: list[tuple[str, str, int]] = [("intro", intro_html(shot), W), ("outro", outro_html(shot), W)]
    jobs += [(f"panel_{i:02d}", panel_html(i, len(CHAPTERS), ch), PANEL) for i, ch in enumerate(CHAPTERS, 1)]
    out: dict[str, Path] = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for name, page_html, width in jobs:
            source = work / f"{name}.html"
            source.write_text(page_html, encoding="utf-8")
            page = browser.new_page(viewport={"width": width, "height": H})
            page.goto(source.as_uri())
            loaded = page.evaluate("document.fonts.ready.then(() => [...document.fonts]"
                                   ".filter(f => f.status === 'loaded').map(f => f.family))")
            if name == "intro" and not any("Card" in f for f in loaded):
                print("The app's fonts did not load; the cards use a system font.")
            out[name] = work / f"{name}.png"
            page.screenshot(path=str(out[name]))
            page.close()
        browser.close()
    return out["intro"], out["outro"], [out[f"panel_{i:02d}"] for i in range(1, len(CHAPTERS) + 1)]


# --- Video ------------------------------------------------------------------------------------

# Everything is drawn in RGB and converted once, to the BT.709 limited range players expect. The clips
# record_demo.py writes are full range; mixing the two would shift the colours from part to part.
TO_VIDEO = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
TAGS = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]


def _encode(out: Path) -> list[str]:
    return ["-r", str(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv420p", *TAGS, str(out)]


def card_video(card: Path, seconds: float, out: Path) -> None:
    _run("-loop", "1", "-framerate", str(FPS), "-t", f"{seconds:.3f}", "-i", str(card),
         "-vf", f"format=rgb24,{TO_VIDEO}", *_encode(out))


def chapter_video(chapter: Chapter, clip: Path, panel: Path, out: Path) -> None:
    """The panel beside the chosen stretches of the clip, sped up and scaled so the page fills 1280 px."""
    scale = PANE / (VIEW_W - SIDEBAR)  # output px per CSS px
    fw, fh = 2 * round(VIEW_W * scale / 2), 2 * round(VIEW_H * scale / 2)
    pad_y = max(0, (H - fh) // 2)
    cuts = [f"[0:v]trim=start={a}:end={b},setpts=PTS-STARTPTS[c{i}]" for i, (a, b) in enumerate(chapter.parts)]
    joined = "".join(f"[c{i}]" for i in range(len(chapter.parts)))
    graph = ";".join([
        *cuts,
        f"{joined}concat=n={len(chapter.parts)}:v=1:a=0[raw]",
        f"[raw]setpts=PTS/{chapter.speed},fps={FPS},format=rgb24,scale={fw}:{fh}:flags=lanczos,"
        f"pad={fw}:{max(fh, H)}:0:{pad_y}:color={BG},crop={PANE}:{H}:{fw - PANE}:0,"
        "tpad=stop_mode=clone:stop_duration=1[app]",
        "[1:v]format=rgb24[side]",
        f"[side][app]hstack=inputs=2,trim=duration={chapter.seconds:.3f},{TO_VIDEO}[v]",
    ])
    _run("-i", str(clip), "-loop", "1", "-framerate", str(FPS), "-i", str(panel),
         "-filter_complex", graph, "-map", "[v]", "-t", f"{chapter.seconds:.3f}", *_encode(out))


def join(parts: list[tuple[Path, float]], out: Path) -> float:
    """Cross-fade the parts in order. Returns the length in seconds."""
    inputs: list[str] = []
    for path, _ in parts:
        inputs += ["-i", str(path)]
    graph = [f"[{i}:v]settb=AVTB,fps={FPS},format=yuv420p[s{i}]" for i in range(len(parts))]
    last, elapsed = "s0", parts[0][1]
    for i in range(1, len(parts)):
        offset = elapsed - FADE
        graph.append(f"[{last}][s{i}]xfade=transition=fade:duration={FADE}:offset={offset:.3f}[x{i}]")
        last, elapsed = f"x{i}", offset + parts[i][1]
    _run(*inputs, "-filter_complex", ";".join(graph), "-map", f"[{last}]", "-r", str(FPS),
         "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", *TAGS,
         "-movflags", "+faststart", str(out))
    return elapsed


def preview(video: Path, out: Path, width: int, fps: int) -> None:
    _run("-i", str(video), "-vf", f"fps={fps},scale={width}:-2:flags=lanczos", "-c:v", "libwebp_anim",
         "-lossless", "0", "-q:v", "70", "-compression_level", "6", "-loop", "0", str(out))


def build(clips: Path, out: Path, work: Path, preview_width: int, preview_fps: int) -> None:
    lengths = {name: _duration(clips / f"{name}.mp4") for name in {ch.clip for ch in CHAPTERS}}
    for ch in CHAPTERS:
        late = [b for _, b in ch.parts if b > lengths[ch.clip] + 0.05]
        if late:
            print(f"{ch.title}: {ch.clip}.mp4 is {lengths[ch.clip]:.1f}s, shorter than the stretch ending at {late[0]}s; "
                  "its last frame is held.")
    shot = work / "shot.png"
    _run("-ss", "1", "-i", str(clips / "dashboard.mp4"), "-frames:v", "1", str(shot))
    intro, outro, panels = render_cards(work, shot)
    parts: list[tuple[Path, float]] = [(work / "part_00.mp4", INTRO_SECONDS)]
    card_video(intro, INTRO_SECONDS, parts[0][0])
    for i, (ch, panel) in enumerate(zip(CHAPTERS, panels, strict=True), 1):
        part = work / f"part_{i:02d}.mp4"
        chapter_video(ch, clips / f"{ch.clip}.mp4", panel, part)
        parts.append((part, ch.seconds))
    parts.append((work / "part_99.mp4", OUTRO_SECONDS))
    card_video(outro, OUTRO_SECONDS, parts[-1][0])
    seconds = join(parts, out)
    poster = out.with_suffix(".png")
    shutil.copyfile(intro, poster)
    print(f"{out.name}: {seconds:.1f}s, {len(CHAPTERS)} chapters, {out.stat().st_size / 1e6:.1f} MB; poster {poster.name}")
    if preview_width:
        webp = out.with_suffix(".webp")
        preview(out, webp, preview_width, preview_fps)
        print(f"{webp.name}: {webp.stat().st_size / 1e6:.1f} MB")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clips", default="docs/videos", help="folder with the clips record_demo.py wrote")
    parser.add_argument("--out", default="docs/videos/walkthrough.mp4")
    parser.add_argument("--keep", default="", help="keep the cards and parts in this folder (for checking them)")
    parser.add_argument("--preview-width", type=int, default=960, help="0 for no .webp preview")
    parser.add_argument("--preview-fps", type=int, default=8)
    args = parser.parse_args()
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        raise SystemExit("ffmpeg and ffprobe must be on PATH")
    clips = Path(args.clips) if Path(args.clips).is_absolute() else ROOT / args.clips
    out = Path(args.out) if Path(args.out).is_absolute() else ROOT / args.out
    missing = sorted({ch.clip for ch in CHAPTERS} - {p.stem for p in clips.glob("*.mp4")})
    if missing:
        raise SystemExit(f"Missing clip(s) in {clips}: {missing}. Record them with scripts/record_demo.py.")
    out.parent.mkdir(parents=True, exist_ok=True)
    if args.keep:
        work = Path(args.keep).resolve()
        work.mkdir(parents=True, exist_ok=True)
        build(clips, out, work, args.preview_width, args.preview_fps)
        return
    with tempfile.TemporaryDirectory() as tmp:
        build(clips, out, Path(tmp), args.preview_width, args.preview_fps)


if __name__ == "__main__":
    main()
