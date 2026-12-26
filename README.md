# Study Jungle (Canvas Web App)

A local dashboard for keeping track of Canvas classes, assignments, modules, calendar events, and grades in one place.

## What's in here
- **Overview:** Active courses, grades, upcoming deadlines, and overdue alerts.
- **All Assignments:** Combines assignments, quizzes, discussions, and module items into one searchable list.
- **Modules & Calendar:** Course modules with progress bars plus month/week/agenda calendar views.
- **What-If Grades:** Test out how future assignment scores affect your grade.
- **Opportunities:** Local tracker for scholarships, internships, and custom deadlines.

## Experimental second brain (development branch)

The Knowledge tab is a first step toward a personal workspace. Create searchable
Markdown-text pages and nested subpages, navigate with breadcrumbs and page history,
pin favorites, tag them, connect them to a Canvas class or assignment,
and export individual notes as Markdown. Notes appear in the existing global search.
Preview-mode Canvas links are labeled separately from live links.

The notebook is stored in a local SQLite file at `data/knowledge.sqlite3` (excluded
from Git), uses no new API keys or services, and is restricted to localhost.
Back up this database together with your other local data when moving computers.
Existing Canvas and opportunity-tracker data is unchanged. The notes API uses
revision checks to reject conflicting edits. No note content is automatically sent
to Neo, external agents, or any AI provider.

This is an experimental branch; AI retrieval, Notion import, agent handoffs and
multi-device synchronization are future work, not included in this version.
See [the agent handoff](AGENT_HANDOFF.md) for the next development phase.

## How to run it
1. Make sure you have Python 3.10+.
2. Set up the virtual environment and install dependencies:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   ```
3. Copy `.env.example` to `.env` and paste in your Canvas API token (or run it without one to test in Preview Mode):
   ```dotenv
   CANVAS_API_KEY=your_token_here
   CANVAS_BASE_URL=https://iit.instructure.com
   CANVAS_TIMEZONE=America/Chicago
   ```
4. Start the app:
   ```powershell
   .\.venv\Scripts\python.exe web_app.py
   ```
5. Open `http://127.0.0.1:8000/` in your browser. Press `Ctrl+C` in the terminal to stop it.

## Tests
```powershell
.\.venv\Scripts\python.exe -m unittest
node --check web/app.js
```
