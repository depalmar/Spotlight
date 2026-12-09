# Vendored: ResumeSkills

Third-party Markdown skill pack used by Spotlight as **reference guidance** for
its résumé, cover-letter and interview-prep prompts and for the ATS checklist.

| | |
|---|---|
| Source | https://github.com/Paramchoudhary/ResumeSkills |
| Pinned commit | `74ae19e7c62b0516d1c298328e5544976c12da5d` |
| Licence | MIT (see `LICENSE` in this directory) |
| Contents | `skills/<name>/SKILL.md` (22 files, Markdown only, no code) |

## Licence

Copyright (c) 2026 Resume Skills. The files under `skills/` and the `LICENSE`
file in this directory are distributed under the MIT License and **remain MIT**.
Spotlight itself is licensed under PolyForm Noncommercial 1.0.0; that licence
does not apply to, and does not replace, the MIT terms of these vendored files.
The MIT `LICENSE` file must stay next to the vendored copy.

## Do not edit

Do not edit anything under `skills/`. To update to a newer upstream commit run:

```bash
python scripts/update_resume_skills.py                  # downloads the default branch via `gh api`
python scripts/update_resume_skills.py --ref <sha>      # a specific commit / tag / branch
python scripts/update_resume_skills.py --path <dir>     # from an already-downloaded checkout
```

The script replaces `skills/` and `LICENSE`, rewrites `SOURCE.json`, and prints
the new commit. Review the diff before committing: the text is fed to an AI
model as guidance, so read it the way you would read a dependency upgrade.

## How Spotlight uses these files

`modules/resume_skills.py` loads a skill by name, strips the YAML frontmatter,
drops sections that only make sense for an interactive agent (trigger lists,
output templates) or that conflict with Spotlight's no-fabrication rules
(number-estimation advice), removes unsourced statistics, and wraps the
remainder in a delimited block that tells the model it is reference guidance
and that Spotlight's own rules take precedence.

Only `skills/` and `LICENSE` are vendored. Upstream's agent-integration
directories (`.claude/`, `.cursor/`, `.codex/` and so on) are deliberately not
copied, so nothing here is auto-registered as a skill by a coding agent.
