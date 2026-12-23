# Study Jungle (Canvas Web App)

A local dashboard for keeping track of Canvas classes, assignments, modules, calendar events, and grades in one place.

## What's in here
- **Overview:** Active courses, grades, upcoming deadlines, and overdue alerts.
- **All Assignments:** Combines assignments, quizzes, discussions, and module items into one searchable list.
- **Modules & Calendar:** Course modules with progress bars plus month/week/agenda calendar views.
- **What-If Grades:** Test out how future assignment scores affect your grade.
- **Opportunities:** Local tracker for scholarships, internships, and custom deadlines.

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
