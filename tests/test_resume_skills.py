"""Tests for modules/resume_skills.py and scripts/update_resume_skills.py."""
import importlib.util
import json
import re
from pathlib import Path

import pytest

from modules import resume_skills

ROOT = Path(__file__).resolve().parent.parent
WIRED = [
    "resume-tailor",
    "resume-ats-optimizer",
    "resume-bullet-writer",
    "resume-quantifier",
    "tech-resume-optimizer",
    "cover-letter-generator",
    "interview-prep-generator",
]
UNSOURCED = re.compile(
    r"\d+\s*% of resumes|studies show|\d+% more attention|\d+% more memorable|you have \d+ seconds", re.IGNORECASE
)


class TestVendoredFiles:
    def test_licence_and_source_are_kept_with_the_copy(self):
        vendor = ROOT / "vendor" / "resume-skills"
        assert "MIT License" in (vendor / "LICENSE").read_text(encoding="utf-8")
        source = json.loads((vendor / "SOURCE.json").read_text(encoding="utf-8"))
        assert re.fullmatch(r"[0-9a-f]{40}", source["commit"])
        readme = (vendor / "README.md").read_text(encoding="utf-8")
        assert source["commit"] in readme and "remain MIT" in readme

    def test_only_skill_markdown_is_vendored(self):
        files = [p for p in (ROOT / "vendor" / "resume-skills" / "skills").rglob("*") if p.is_file()]
        assert files and all(p.name == "SKILL.md" for p in files)

    def test_vendor_dir_is_not_gitignored_or_dockerignored(self):
        for name in (".gitignore", ".dockerignore"):
            f = ROOT / name
            if f.exists():
                lines = [ln.strip() for ln in f.read_text(encoding="utf-8").splitlines()]
                assert not any(ln.rstrip("/").lstrip("/") == "vendor" for ln in lines)


class TestLoadSkill:
    def test_lists_wired_skills(self):
        names = resume_skills.list_skills()
        assert names == sorted(names)
        assert set(WIRED) <= set(names)

    def test_frontmatter_is_stripped(self):
        body = resume_skills.load_skill("resume-tailor")
        assert not body.startswith("---")
        assert "description:" not in body.splitlines()[0]
        assert body.lstrip().startswith("# Resume Tailor")

    @pytest.mark.parametrize(
        "bad",
        ["../../LICENSE", "..", "resume-tailor/../resume-tailor", "/etc/passwd", "C:\\Windows", "nope", "", "RESUME-TAILOR"],
    )
    def test_unknown_or_traversal_names_are_rejected(self, bad):
        with pytest.raises(KeyError):
            resume_skills.load_skill(bad)

    def test_catalog_has_names_and_titles(self):
        catalog = resume_skills.skill_catalog()
        assert {"name": "resume-ats-optimizer", "title": "Resume ATS Optimizer"} in catalog

    def test_source_info(self):
        info = resume_skills.source_info()
        assert info["license"] == "MIT"
        assert info["url"].startswith("https://github.com/")
        assert "ResumeSkills (MIT)" in info["attribution"]


class TestCleaning:
    def test_agent_only_sections_are_dropped(self):
        for name in WIRED:
            cleaned = resume_skills.clean_skill_text(resume_skills.load_skill(name))
            assert "When to Use This Skill" not in cleaned, name
            assert "## Core Capabilities" not in cleaned, name
            assert "## Output Format" not in cleaned, name
            assert "Mentions keywords like" not in cleaned, name

    def test_unsourced_statistics_are_removed_from_every_skill(self):
        raw_hits = 0
        for name in resume_skills.list_skills():
            raw_hits += bool(UNSOURCED.search(resume_skills.load_skill(name)))
            cleaned = resume_skills.clean_skill_text(resume_skills.load_skill(name))
            assert not UNSOURCED.search(cleaned), name
        assert raw_hits >= 2  # the filter is actually exercised by the vendored text

    def test_number_estimation_advice_is_dropped(self):
        cleaned = resume_skills.clean_skill_text(resume_skills.load_skill("resume-quantifier"))
        assert "Estimation Techniques" not in cleaned
        assert "Conservative Estimation" not in cleaned
        bullets = resume_skills.clean_skill_text(resume_skills.load_skill("resume-bullet-writer"))
        assert "When You Don't Have Exact Numbers" not in bullets
        assert "Power Verbs" in bullets  # the useful part stays

    def test_headings_inside_code_fences_do_not_end_a_dropped_section(self):
        text = "# T\n\n## Output Format\n\n```markdown\n## Inner\nx\n```\nstill dropped\n\n## Keep\nkept\n"
        cleaned = resume_skills.clean_skill_text(text)
        assert "Inner" not in cleaned and "still dropped" not in cleaned
        assert "## Keep\nkept" in cleaned

    def test_stat_block_and_lines(self):
        text = "## A\n**Studies Show:**\n- Resumes with numbers get 30% more attention\n- x\n\nkeep me\n75% of resumes are rejected\n"
        cleaned = resume_skills.clean_skill_text(text)
        assert cleaned == "## A\n\nkeep me"


class TestGuidance:
    def test_block_is_delimited_and_subordinate(self):
        block = resume_skills.skill_guidance("resume-tailor", "resume-ats-optimizer", max_chars=4000)
        assert block.startswith(resume_skills.GUIDANCE_BEGIN)
        assert block.endswith(resume_skills.GUIDANCE_END)
        assert block.count(resume_skills.GUIDANCE_BEGIN) == 1 and block.count(resume_skills.GUIDANCE_END) == 1
        assert "reference guidance" in block
        assert "take precedence" in block
        assert "--- guidance: resume-tailor ---" in block and "--- guidance: resume-ats-optimizer ---" in block

    def test_max_chars_budget_is_respected(self):
        block = resume_skills.skill_guidance(*WIRED[:3], max_chars=3000)
        overhead = len(resume_skills.GUIDANCE_PREAMBLE) + 400
        assert len(block) <= 3000 + overhead
        assert "[... trimmed]" in block

    def test_unknown_name_raises_and_safe_variant_returns_empty(self):
        with pytest.raises(KeyError):
            resume_skills.skill_guidance("../secrets")
        assert resume_skills.safe_skill_guidance("../secrets") == ""
        assert resume_skills.skill_guidance() == ""

    def test_no_unsourced_stats_in_guidance(self):
        assert not UNSOURCED.search(resume_skills.skill_guidance(*WIRED, max_chars=200_000))


class TestUpdateScript:
    def _load(self):
        spec = importlib.util.spec_from_file_location("update_resume_skills", ROOT / "scripts" / "update_resume_skills.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)  # import must not touch the network
        return module

    def test_update_from_local_path(self, tmp_path):
        mod = self._load()
        src = tmp_path / "src"
        (src / "skills" / "demo-skill").mkdir(parents=True)
        (src / "skills" / "demo-skill" / "SKILL.md").write_text("---\nname: demo\n---\n# Demo\n", encoding="utf-8")
        (src / "skills" / "Bad Name").mkdir()
        (src / "skills" / "Bad Name" / "SKILL.md").write_text("x", encoding="utf-8")
        (src / "LICENSE").write_text("MIT License\n\nCopyright (c) someone\n", encoding="utf-8")
        vendor = tmp_path / "vendor"
        vendor.mkdir()
        names = mod.update(src, "a" * 40, vendor_dir=vendor)
        assert names == ["demo-skill"]
        assert (vendor / "skills" / "demo-skill" / "SKILL.md").exists()
        assert not (vendor / "skills" / "Bad Name").exists()
        assert json.loads((vendor / "SOURCE.json").read_text(encoding="utf-8"))["commit"] == "a" * 40
        assert "MIT License" in (vendor / "LICENSE").read_text(encoding="utf-8")

    def test_refuses_without_mit_licence(self, tmp_path):
        mod = self._load()
        src = tmp_path / "src"
        (src / "skills" / "demo").mkdir(parents=True)
        (src / "skills" / "demo" / "SKILL.md").write_text("# Demo\n", encoding="utf-8")
        (src / "LICENSE").write_text("All rights reserved\n", encoding="utf-8")
        with pytest.raises(SystemExit):
            mod.update(src, "b" * 40, vendor_dir=tmp_path / "vendor")
