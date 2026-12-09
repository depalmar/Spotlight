"""Update the vendored ResumeSkills pack in vendor/resume-skills/.

Usage:
    python scripts/update_resume_skills.py                 # default branch via `gh api`
    python scripts/update_resume_skills.py --ref <sha>     # a specific commit/tag/branch
    python scripts/update_resume_skills.py --path <dir>    # from a local checkout/extract
                                                           # (add --commit <sha> if the
                                                           # directory name has no sha)

Only ``skills/*/SKILL.md`` and ``LICENSE`` are copied. Nothing here runs at import
time and the app never touches the network for these files; this script is the
only place that does, and only when it is run by hand.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

REPO = "Paramchoudhary/ResumeSkills"
VENDOR_DIR = Path(__file__).resolve().parent.parent / "vendor" / "resume-skills"
_SKILL_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
_MAX_SKILL_BYTES = 200_000


def _gh(args: list[str]) -> bytes:
    """Run ``gh`` and return stdout (exits with a readable message on failure)."""
    try:
        proc = subprocess.run(["gh", *args], capture_output=True, check=False)
    except FileNotFoundError as e:
        raise SystemExit("GitHub CLI (`gh`) not found. Install it or use --path.") from e
    if proc.returncode != 0:
        raise SystemExit(f"gh {' '.join(args)} failed: {proc.stderr.decode(errors='replace').strip()}")
    return proc.stdout


def _download(ref: str | None, dest: Path) -> tuple[Path, str]:
    """Download and extract the repo tarball. Returns (extracted root, commit sha)."""
    sha = _gh(["api", f"repos/{REPO}/commits/{ref or 'HEAD'}", "--jq", ".sha"]).decode().strip()
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise SystemExit(f"Unexpected commit id from gh: {sha!r}")
    data = _gh(["api", f"repos/{REPO}/tarball/{sha}"])
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        tar.extractall(dest, filter="data")  # "data" filter blocks traversal/links/devices
    roots = [p for p in dest.iterdir() if p.is_dir()]
    if len(roots) != 1:
        raise SystemExit("Unexpected tarball layout")
    return roots[0], sha


def _collect(src_root: Path) -> dict[str, str]:
    """Read skills/<name>/SKILL.md files from a checkout, validating names and size."""
    skills_dir = src_root / "skills"
    if not skills_dir.is_dir():
        raise SystemExit(f"No skills/ directory in {src_root}")
    out: dict[str, str] = {}
    for d in sorted(skills_dir.iterdir()):
        f = d / "SKILL.md"
        if not d.is_dir() or d.is_symlink() or not f.is_file() or f.is_symlink():
            continue
        if not _SKILL_NAME_RE.match(d.name):
            print(f"skipping skill with unexpected name: {d.name!r}", file=sys.stderr)
            continue
        if f.stat().st_size > _MAX_SKILL_BYTES:
            print(f"skipping oversized skill: {d.name}", file=sys.stderr)
            continue
        out[d.name] = f.read_text(encoding="utf-8")
    if not out:
        raise SystemExit("No skills found")
    return out


def update(src_root: Path, commit: str, vendor_dir: Path | None = None) -> list[str]:
    """Replace the vendored skills/ and LICENSE with the ones under ``src_root``."""
    vendor_dir = vendor_dir or VENDOR_DIR
    skills = _collect(src_root)
    licence = src_root / "LICENSE"
    if not licence.is_file():
        raise SystemExit("Upstream LICENSE file is missing; refusing to vendor without it.")
    licence_text = licence.read_text(encoding="utf-8")
    if "MIT License" not in licence_text:
        raise SystemExit("Upstream LICENSE is no longer MIT; review before vendoring.")

    target = vendor_dir / "skills"
    if target.exists():
        shutil.rmtree(target)
    for name, text in skills.items():
        (target / name).mkdir(parents=True)
        (target / name / "SKILL.md").write_text(text, encoding="utf-8", newline="\n")
    (vendor_dir / "LICENSE").write_text(licence_text, encoding="utf-8", newline="\n")

    meta = {
        "name": "ResumeSkills",
        "repo": REPO,
        "url": f"https://github.com/{REPO}",
        "commit": commit,
        "license": "MIT",
    }
    (vendor_dir / "SOURCE.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    readme = vendor_dir / "README.md"
    if readme.is_file() and re.fullmatch(r"[0-9a-f]{40}", commit):
        text = readme.read_text(encoding="utf-8")
        text = re.sub(r"(Pinned commit \| `)[0-9a-f]{40}(`)", rf"\g<1>{commit}\g<2>", text)
        text = re.sub(r"\(\d+ files, Markdown only", f"({len(skills)} files, Markdown only", text)
        readme.write_text(text, encoding="utf-8", newline="\n")
    return sorted(skills)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--path", type=Path, help="Local checkout/extract of the repo (no network)")
    parser.add_argument("--ref", help="Commit, tag or branch to fetch with `gh api` (default: HEAD)")
    parser.add_argument("--commit", help="Commit id to record when using --path")
    args = parser.parse_args(argv)

    if args.path:
        src = args.path.resolve()
        commit = args.commit
        if not commit:
            m = re.search(r"-([0-9a-f]{7,40})$", src.name)
            commit = m.group(1) if m else "unknown"
        names = update(src, commit)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            src, commit = _download(args.ref, Path(tmp))
            names = update(src, commit)

    print(f"Vendored {len(names)} skills from {REPO}")
    print(f"commit: {commit}")
    print("Review `git diff vendor/resume-skills` before committing.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
