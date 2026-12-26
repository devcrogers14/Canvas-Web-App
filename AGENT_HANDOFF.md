# Study Jungle — second-brain experiment

**Goal:** Turn CJ's existing Canvas dashboard into a lightweight, original personal second brain: organized pages, fast navigation, notes, school, projects, career and eventually shared agent context. Inspired by the ease of Notion and Macro, not a clone of either.

**Repo:** https://github.com/devcrogers14/Canvas-Web-App
**Branch:** `second-brain` only. Do not merge, rewrite, or modify `main` until CJ explicitly approves. The repo is public: never commit real notes, Canvas credentials, API keys, user data or local databases.

## Current checkpoint

- Existing Python/Starlette + vanilla JS app remains intact: Canvas, grades, assignments, calendar, opportunities, Neo and themes.
- Knowledge adds a local SQLite notebook (`data/knowledge.sqlite3`), nested pages, favorites, quick sidebar links, breadcrumbs, page history, tags, global search, class/assignment links and Markdown-text export.
- Files: `knowledge.py`, `web/knowledge.js`, `web/knowledge.css`, `web/index.html`, `web/app.js`, `web/study.js`; tests: `test_knowledge.py`, `knowledge.test.js`.
- No additional model API key, self-hosting stack, or third-party service required. Notes are not automatically sent to Neo or other agents.
- Backend migration, CRUD, hierarchy, cycle prevention, conflict and localhost tests are included. Cloud browser executable was unavailable; visual and real Canvas integration testing remain to do.

## AGY (Antigravity) — plan first

1. Sync/fetch the experimental branch on CJ's Windows machine at `Documents\Coding Projects\Canvas Web App`. Check dirty state and don't overwrite local drafts, credentials or data; use a separate working tree if needed.
2. Inspect the existing layout, run the branch with demo data and audit the actually installed skills. Propose a small, prioritized UX and data architecture plan, including how to preserve every current feature.
3. Prioritize a fluid page-centric workspace: sidebar tree with keyboard/drag reordering, favorites, recent pages, breadcrumbs, navigation across views, fast search, responsive layout, and a polished editable page canvas. Design a safe Notion/Markdown import and agent access strategy; no extra paid API keys by default.
4. Hand the plan, screenshots/issues, exact files and acceptance criteria to 6.3. AGY plans; 6.3 implements.

## Astra 6.3 — implement after AGY's plan

Use the relevant installed design, coding, and testing skills. Preserve the existing OLED/light/dark themes, Neo mascot and camelCase JS style. Make the page experience visually distinct, not a Notion/Macro UI copy. Start with navigation and editing polish before adding AI, imports, projects or multi-device sync. Prefer incremental, locally testable changes, then consider a Tauri package later.

**Verification:** Run `python -m unittest`, `node --test study.test.js knowledge.test.js`, JS syntax checks, and real browser tests in desktop/mobile demo mode. Test live Canvas only with authorized local credentials; check notes survive restart, page moves don't lose data, search and back/forward work, no assignments/opportunities regress, and no secrets leave the machine. Keep `main` untouched and report checkpoint/limitations to CJ before any merge.
