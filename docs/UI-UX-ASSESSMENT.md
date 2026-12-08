# Spotlight UI/UX Assessment

Assessment date: June 2026. Covers the **React dashboard** (`frontend/`), which is
the primary UI; the Streamlit dashboard (`app.py`) remains as a no-Node fallback.

## Design system (Phase 0 — shipped)

The UI was migrated to one calm, consistent visual language ("flatten · unify ·
contrast"). Highlights:

- **One token set** — CSS variables for surfaces, borders and text
  (`--bg / --surface / --surface-2 / --border / --border-strong / --text / --text-2
  / --text-muted / --accent`) replace the ad-hoc mix of hard-coded hexes and
  `slate-*` opacities scattered across views.
- **Shared primitives** in `components/ui.jsx` — `Button` (primary / secondary /
  ghost / danger, one height, one radius, loading + disabled) and `Field`
  (one input/select/textarea skin) so controls stop being snowflakes.
- **Flattened** — every gradient fill, neon `shadow-[0_0_…]` glow,
  gradient-clipped heading and `backdrop-blur` was removed. Depth now comes from a
  surface ladder and hairline borders; one shadow is reserved for floating menus.
- **Restrained type** — Inter, with `600` as the heaviest weight (the old
  `font-black` / `font-extrabold` headings are retired); tabular numerals for
  scores and money.
- **Status colour** — pipeline state maps to a fixed `Badge` variant set
  (saved / applied / screen / interview / offer / rejected / withdrawn); score
  bars use flat semantic fills.

Behaviour was unchanged throughout — visual only.

## Previously recommended — now shipped

| Earlier recommendation | Status |
|------------------------|--------|
| Filters: "Clear filters" + visible job count | ✅ Clear-filters action + `N JOBS` count |
| Job row clearly interactive | ✅ Row hover fill + accent bar + title colour shift |
| Status change should auto-save | ✅ Status `select` PATCHes on change (Job Detail) |
| Notes auto-save / dirty state | ✅ Notes auto-save on blur |
| Poll Now: disable + progress while running | ✅ Disables, shows live status + new/duplicate counts |
| Breadcrumb on Job Detail | ✅ `Dashboard / {company}` breadcrumb |
| Sort: single dropdown vs Sort + Asc checkbox | ✅ Sort dropdown (Score / Date) + salary toggle |
| Add contact: clear form after add | ✅ Form resets on add |
| Friendly empty states | ✅ Dashboard (no jobs / no match) + Chat starter prompts |

Also shipped beyond the original list: multi-select company filter, bulk
select + delete, pagination, salary column, Settings key-status pills + "Get a
key" links + test-saved-key + re-score-all + model dropdowns, and the
connection-down / no-key banners.

## Still open / next

| Area | Suggestion |
|------|-----------------|
| **Add job** | After a successful add, offer "Add another" without reopening the panel. |
| **Poll Now** | Show "Last polled: Xh ago" alongside the button. |
| **Settings** | Collapsible sections / anchors; optional "Reset to defaults" for scoring weights. |
| **Analytics** | In-page anchors ("On this page") to jump between charts. |
| **Job list** | Sticky table header for long lists; "go to page" pagination for many pages. |
| **Interview Prep** | "Copy all" / "Copy section" for generated questions. |
| **Terminology** | Align "Tracked" (sidebar) with "Total Jobs" (Analytics). |

## Phase 1 design polish (flagged, not yet built)

From the design-system review, the next visual pass would add: shared
empty-state and loading-skeleton components (so screens never render bare or
jump), and keyboard/focus a11y on the Job Detail underline tabs.
