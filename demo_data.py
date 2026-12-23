"""Clearly labeled preview/demo dataset anchored around the current date."""

from __future__ import annotations

import datetime
from typing import Any
from zoneinfo import ZoneInfo

from canvas_client import current_week_bounds


def _dt_iso(base_date: datetime.date, day_offset: int, hour: int = 23, minute: int = 59, tz_name: str = "America/Chicago") -> dict[str, str]:
    tz = ZoneInfo(tz_name)
    d = base_date + datetime.timedelta(days=day_offset)
    local_dt = datetime.datetime(d.year, d.month, d.day, hour, minute, tzinfo=tz)
    utc_dt = local_dt.astimezone(datetime.timezone.utc)
    time_str = local_dt.strftime("%I:%M %p").lstrip("0")
    display = f"{local_dt.strftime('%a, %b')} {local_dt.day} · {time_str}"
    return {
        "iso": utc_dt.isoformat(),
        "local_iso": local_dt.isoformat(),
        "date": d.isoformat(),
        "time": time_str,
        "display": display,
    }


def build_demo_dataset(timezone_name: str = "America/Chicago", canvas_url: str = "https://iit.instructure.com") -> dict[str, Any]:
    tz = ZoneInfo(timezone_name)
    today = datetime.datetime.now(tz).date()
    week_start, week_end = current_week_bounds(tz)

    courses = [
        {
            "course_id": 24037,
            "name": "Object-Oriented Programming I",
            "course_code": "CS 115",
            "term": "Fall 2026 (Preview)",
            "color": "#2563eb",
            "is_favorite": True,
            "current_score": 89.4,
            "current_grade": "B+",
            "final_score": 87.2,
            "final_grade": "B+",
            "html_url": f"{canvas_url}/courses/24037",
            "grades_url": f"{canvas_url}/courses/24037/grades",
            "modules_url": f"{canvas_url}/courses/24037/modules",
            "assignments_url": f"{canvas_url}/courses/24037/assignments",
            "inbox_url": f"{canvas_url}/conversations#filter=type=inbox",
            "teacher_name": "Dr. Sarah Jenkins",
            "teacher_email": "sjenkins@iit.edu",
            "teachers": [{"id": 1, "name": "Dr. Sarah Jenkins", "email": "sjenkins@iit.edu"}],
        },
        {
            "course_id": 25330,
            "name": "Game Design & Interactive Media",
            "course_code": "GEM 380",
            "term": "Fall 2026 (Preview)",
            "color": "#7c3aed",
            "is_favorite": True,
            "current_score": 91.5,
            "current_grade": "A-",
            "final_score": 91.5,
            "final_grade": "A-",
            "html_url": f"{canvas_url}/courses/25330",
            "grades_url": f"{canvas_url}/courses/25330/grades",
            "modules_url": f"{canvas_url}/courses/25330/modules",
            "assignments_url": f"{canvas_url}/courses/25330/assignments",
            "inbox_url": f"{canvas_url}/conversations#filter=type=inbox",
            "teacher_name": "Prof. Marcus Vance",
            "teacher_email": "mvance@iit.edu",
            "teachers": [{"id": 2, "name": "Prof. Marcus Vance", "email": "mvance@iit.edu"}],
        },
        {
            "course_id": 26114,
            "name": "Discrete Structures",
            "course_code": "CS 330",
            "term": "Fall 2026 (Preview)",
            "color": "#0f766e",
            "is_favorite": True,
            "current_score": 93.2,
            "current_grade": "A",
            "final_score": 90.0,
            "final_grade": "A-",
            "html_url": f"{canvas_url}/courses/26114",
            "grades_url": f"{canvas_url}/courses/26114/grades",
            "modules_url": f"{canvas_url}/courses/26114/modules",
            "assignments_url": f"{canvas_url}/courses/26114/assignments",
            "inbox_url": f"{canvas_url}/conversations#filter=type=inbox",
            "teacher_name": "Dr. Priya Patel",
            "teacher_email": "ppatel@iit.edu",
            "teachers": [{"id": 3, "name": "Dr. Priya Patel", "email": "ppatel@iit.edu"}],
        },
        {
            "course_id": 27008,
            "name": "Calculus II",
            "course_code": "MATH 152",
            "term": "Fall 2026 (Preview)",
            "color": "#b45309",
            "is_favorite": False,
            "current_score": 86.8,
            "current_grade": "B",
            "final_score": 84.5,
            "final_grade": "B",
            "html_url": f"{canvas_url}/courses/27008",
            "grades_url": f"{canvas_url}/courses/27008/grades",
            "modules_url": f"{canvas_url}/courses/27008/modules",
            "assignments_url": f"{canvas_url}/courses/27008/assignments",
            "inbox_url": f"{canvas_url}/conversations#filter=type=inbox",
            "teacher_name": "Prof. David Chen",
            "teacher_email": "dchen@iit.edu",
            "teachers": [{"id": 4, "name": "Prof. David Chen", "email": "dchen@iit.edu"}],
        },
    ]
    cmap = {c["course_id"]: c for c in courses}

    def make_item(
        idx: int,
        cid: int,
        title: str,
        day_offset: int | None,
        source: str,
        sources: list[str],
        module_names: list[str],
        status: str,
        points: float | None = None,
        score: float | None = None,
        hour: int = 23,
        minute: int = 59,
        desc: str = "",
        item_type: str | None = None,
    ) -> dict[str, Any]:
        c = cmap[cid]
        dt = _dt_iso(today, day_offset, hour, minute, timezone_name) if day_offset is not None else {
            "iso": None, "local_iso": None, "date": None, "time": None, "display": None
        }
        submitted = status in ("submitted", "graded", "late", "excused")
        return {
            "id": f"preview:{cid}:{idx}",
            "assignment_id": idx if "assignment" in sources else None,
            "course_id": cid,
            "course_name": c["name"],
            "course_code": c["course_code"],
            "course_color": c["color"],
            "title": title,
            "item_type": item_type or source.replace("_", " ").title(),
            "source": source,
            "sources": sources,
            "module_names": module_names,
            "due_at": dt["iso"],
            "due_local": dt["local_iso"],
            "due_date_local": dt["date"],
            "due_time_local": dt["time"],
            "due_display": dt["display"],
            "unlock_at": None,
            "unlock_display": None,
            "lock_at": None,
            "lock_display": None,
            "points_possible": points,
            "score": score,
            "grade": f"{round(score/points*100,1)}%" if (score is not None and points) else None,
            "submitted": submitted,
            "submitted_at": dt["display"] if submitted and dt["display"] else None,
            "missing": status == "missing",
            "late": status == "late",
            "excused": status == "excused",
            "completed": submitted,
            "status": status,
            "submission_types": [source],
            "published": True,
            "html_url": c["assignments_url"],
            "external_url": None,
            "description_html": f"<p>{desc}</p>" if desc else "",
            "description_text": desc,
        }

    items = [
        make_item(101, 24037, "Lab 12: File I/O & Exception Handling", 0, "assignment", ["assignment", "module"], ["Week 15 · File Streams"], "due_soon", 20, None, desc="Submit your Java source files and sample output screenshots. Preview item — connect your Canvas token for live data."),
        make_item(102, 24037, "Week 16 Concept Quiz", 2, "quiz", ["assignment", "module"], ["Week 16 · Review"], "upcoming", 5, None, desc="Covers inheritance, interfaces, and polymorphism. Open-book, 20-minute limit."),
        make_item(103, 24037, "Exam 3 Review Study Guide", 1, "module", ["module"], ["Week 16 · Review"], "upcoming", None, None, item_type="Page", desc="Module-only reading item surfaced from Canvas Modules."),
        make_item(104, 24037, "Lab 11: ArrayLists & Generics", -4, "assignment", ["assignment", "module"], ["Week 14 · Collections"], "graded", 20, 19.5, desc="Strong implementation of custom comparators."),
        make_item(105, 25330, "Designer Reflection", 3, "assignment", ["assignment", "module"], ["Final Sprint"], "upcoming", 5, None, desc="Reflect on your team's playtesting iterations and final mechanics tuning."),
        make_item(106, 25330, "Final Playtest Peer Feedback", -1, "discussion", ["assignment", "module"], ["Final Sprint"], "missing", 10, None, desc="Post two constructive notes on peer prototypes."),
        make_item(107, 25330, "Final Project Build & Pitch Deck", -6, "assignment", ["assignment", "module"], ["Final Sprint"], "graded", 25, 24, desc="Team upload verified."),
        make_item(108, 26114, "Graph Theory Problem Set 9", 4, "assignment", ["assignment", "module"], ["Module 9 · Graphs & Trees"], "upcoming", 30, None, desc="Complete problems 1–8 covering BFS/DFS and spanning trees."),
        make_item(109, 26114, "Reading: Dijkstra's Algorithm Notes", None, "module", ["module"], ["Module 9 · Graphs & Trees"], "no_due_date", None, None, item_type="File", desc="PDF lecture handout inside Module 9."),
        make_item(110, 27008, "MyOpenMath · HW 11.4 Series Tests", 1, "external_tool", ["module"], ["Chapter 11 · Infinite Series"], "due_soon", 15, None, item_type="ExternalTool", desc="External tool link pulled directly from Canvas Modules."),
        make_item(111, 27008, "Quiz 10: Ratio & Root Tests", -3, "quiz", ["assignment", "module"], ["Chapter 11 · Infinite Series"], "submitted", 15, None, desc="Awaiting instructor grading."),
        make_item(112, 24037, "Exam 3 (In-Class)", 5, "assignment", ["assignment"], [], "upcoming", 100, None, hour=14, minute=0, desc="Bring charged laptop and one handwritten reference sheet."),
        make_item(113, 27008, "Taylor Series Practice Worksheet", 8, "assignment", ["assignment", "module"], ["Chapter 11 · Infinite Series"], "upcoming", 10, None, desc="Show all derivative steps for full credit."),
        make_item(114, 26114, "Recurrence Relations Quiz", -9, "quiz", ["assignment", "module"], ["Module 8 · Counting"], "graded", 20, 18.5, desc="Graded automatically."),
        make_item(115, 27008, "Midterm II", -14, "assignment", ["assignment"], [], "graded", 100, 86, desc="Exam score posted."),
    ]

    modules_by_course = [
        {
            "course_id": 24037,
            "course_name": "Object-Oriented Programming I",
            "course_code": "CS 115",
            "color": "#2563eb",
            "modules_url": f"{canvas_url}/courses/24037/modules",
            "modules": [
                {
                    "module_id": 1,
                    "name": "Week 15 · File Streams",
                    "position": 1,
                    "state": "started",
                    "items_count": 3,
                    "completed_count": 2,
                    "items": [
                        {"id": 11, "title": "File I/O Lecture Slides", "type": "File", "indent": 0, "completed": True, "status": "submitted", "html_url": f"{canvas_url}/courses/24037/modules"},
                        {"id": 12, "title": "BufferedReader Demo Code", "type": "Page", "indent": 1, "completed": True, "status": "submitted", "html_url": f"{canvas_url}/courses/24037/modules"},
                        {"id": 13, "title": "Lab 12: File I/O & Exception Handling", "type": "Assignment", "indent": 0, "matched_assignment_id": "preview:24037:101", "due_display": _dt_iso(today, 0, 23, 59, timezone_name)["display"], "points_possible": 20, "completed": False, "status": "due_soon", "html_url": f"{canvas_url}/courses/24037/assignments"},
                    ],
                },
                {
                    "module_id": 2,
                    "name": "Week 16 · Review",
                    "position": 2,
                    "state": "unlocked",
                    "items_count": 2,
                    "completed_count": 0,
                    "items": [
                        {"id": 21, "title": "Exam 3 Review Study Guide", "type": "Page", "indent": 0, "matched_assignment_id": "preview:24037:103", "due_display": _dt_iso(today, 1, 23, 59, timezone_name)["display"], "completed": False, "status": "upcoming", "html_url": f"{canvas_url}/courses/24037/modules"},
                        {"id": 22, "title": "Week 16 Concept Quiz", "type": "Quiz", "indent": 0, "matched_assignment_id": "preview:24037:102", "due_display": _dt_iso(today, 2, 23, 59, timezone_name)["display"], "points_possible": 5, "completed": False, "status": "upcoming", "html_url": f"{canvas_url}/courses/24037/assignments"},
                    ],
                },
            ],
        },
        {
            "course_id": 27008,
            "course_name": "Calculus II",
            "course_code": "MATH 152",
            "color": "#b45309",
            "modules_url": f"{canvas_url}/courses/27008/modules",
            "modules": [
                {
                    "module_id": 3,
                    "name": "Chapter 11 · Infinite Series",
                    "position": 1,
                    "state": "started",
                    "items_count": 3,
                    "completed_count": 1,
                    "items": [
                        {"id": 31, "title": "Quiz 10: Ratio & Root Tests", "type": "Quiz", "indent": 0, "matched_assignment_id": "preview:27008:111", "points_possible": 15, "completed": True, "status": "submitted", "html_url": f"{canvas_url}/courses/27008/assignments"},
                        {"id": 32, "title": "MyOpenMath · HW 11.4 Series Tests", "type": "ExternalTool", "indent": 0, "matched_assignment_id": "preview:27008:110", "due_display": _dt_iso(today, 1, 23, 59, timezone_name)["display"], "points_possible": 15, "completed": False, "status": "due_soon", "html_url": f"{canvas_url}/courses/27008/modules"},
                        {"id": 33, "title": "Taylor Series Practice Worksheet", "type": "Assignment", "indent": 0, "matched_assignment_id": "preview:27008:113", "due_display": _dt_iso(today, 8, 23, 59, timezone_name)["display"], "points_possible": 10, "completed": False, "status": "upcoming", "html_url": f"{canvas_url}/courses/27008/assignments"},
                    ],
                },
            ],
        },
        {
            "course_id": 26114,
            "course_name": "Discrete Structures",
            "course_code": "CS 330",
            "color": "#0f766e",
            "modules_url": f"{canvas_url}/courses/26114/modules",
            "modules": [
                {
                    "module_id": 4,
                    "name": "Module 9 · Graphs & Trees",
                    "position": 1,
                    "state": "started",
                    "items_count": 2,
                    "completed_count": 0,
                    "items": [
                        {"id": 41, "title": "Reading: Dijkstra's Algorithm Notes", "type": "File", "indent": 0, "matched_assignment_id": "preview:26114:109", "completed": False, "status": "no_due_date", "html_url": f"{canvas_url}/courses/26114/modules"},
                        {"id": 42, "title": "Graph Theory Problem Set 9", "type": "Assignment", "indent": 0, "matched_assignment_id": "preview:26114:108", "due_display": _dt_iso(today, 4, 23, 59, timezone_name)["display"], "points_possible": 30, "completed": False, "status": "upcoming", "html_url": f"{canvas_url}/courses/26114/assignments"},
                    ],
                },
            ],
        },
        {
            "course_id": 25330,
            "course_name": "Game Design & Interactive Media",
            "course_code": "GEM 380",
            "color": "#7c3aed",
            "modules_url": f"{canvas_url}/courses/25330/modules",
            "modules": [
                {
                    "module_id": 5,
                    "name": "Final Sprint",
                    "position": 1,
                    "state": "started",
                    "items_count": 3,
                    "completed_count": 1,
                    "items": [
                        {"id": 51, "title": "Final Project Build & Pitch Deck", "type": "Assignment", "indent": 0, "matched_assignment_id": "preview:25330:107", "points_possible": 25, "score": 24, "completed": True, "status": "graded", "html_url": f"{canvas_url}/courses/25330/assignments"},
                        {"id": 52, "title": "Final Playtest Peer Feedback", "type": "Discussion", "indent": 0, "matched_assignment_id": "preview:25330:106", "points_possible": 10, "completed": False, "status": "missing", "html_url": f"{canvas_url}/courses/25330/assignments"},
                        {"id": 53, "title": "Designer Reflection", "type": "Assignment", "indent": 0, "matched_assignment_id": "preview:25330:105", "due_display": _dt_iso(today, 3, 23, 59, timezone_name)["display"], "points_possible": 5, "completed": False, "status": "upcoming", "html_url": f"{canvas_url}/courses/25330/assignments"},
                    ],
                },
            ],
        },
    ]

    calendar_events = []
    for it in items:
        if not it["due_date_local"]:
            continue
        calendar_events.append({
            "id": f"assignment:{it['id']}",
            "raw_id": it["id"],
            "type": "assignment",
            "title": it["title"],
            "context_code": f"course_{it['course_id']}",
            "context_name": it["course_code"],
            "course_id": it["course_id"],
            "course_code": it["course_code"],
            "course_name": it["course_name"],
            "color": it["course_color"],
            "all_day": False,
            "date": it["due_date_local"],
            "start_at": it["due_at"],
            "start_time": it["due_time_local"],
            "start_display": it["due_display"],
            "end_at": None,
            "end_time": None,
            "location_name": None,
            "html_url": it["html_url"],
            "description_html": it["description_html"],
            "description_text": it["description_text"],
            "points_possible": it["points_possible"],
            "score": it["score"],
            "submitted": it["submitted"],
            "status": it["status"],
        })

    # Add realistic live calendar events (lectures, office hours, study review)
    extra_events = [
        (0, 10, 0, 11, 15, "CS 115 Lecture · Exam Review", 24037, "Wishnick Hall 113"),
        (2, 14, 0, 15, 0, "MATH 152 Office Hours", 27008, "Rettaliata 204 / Zoom"),
        (3, 13, 30, 14, 45, "CS 330 Graph Theory Recitation", 26114, "Stuart Building 111"),
        (6, 18, 0, 19, 30, "Weekly Assignment & Scholarship Check-in", None, "Personal"),
    ]
    for offset, sh, sm, eh, em, title, cid, loc in extra_events:
        s = _dt_iso(today, offset, sh, sm, timezone_name)
        e = _dt_iso(today, offset, eh, em, timezone_name)
        c = cmap.get(cid) if cid else None
        calendar_events.append({
            "id": f"event:demo-{offset}-{sh}",
            "raw_id": f"demo-{offset}-{sh}",
            "type": "event",
            "title": title,
            "context_code": f"course_{cid}" if cid else "user_demo",
            "context_name": c["course_code"] if c else "Personal",
            "course_id": cid,
            "course_code": c["course_code"] if c else "Personal",
            "course_name": c["name"] if c else "Personal Calendar",
            "color": c["color"] if c else "#64748b",
            "all_day": False,
            "date": s["date"],
            "start_at": s["iso"],
            "start_time": s["time"],
            "start_display": s["display"],
            "end_at": e["iso"],
            "end_time": e["time"],
            "location_name": loc,
            "html_url": c["html_url"] if c else f"{canvas_url}/calendar",
            "description_html": f"<p>Sample Canvas calendar event (Preview Mode).</p>",
            "description_text": "Sample Canvas calendar event (Preview Mode).",
            "points_possible": None,
            "score": None,
            "submitted": None,
            "status": None,
        })

    calendar_events.sort(key=lambda x: (x["date"], x["start_at"] or ""))

    due_this_week = [
        x for x in items
        if x["due_date_local"] and week_start.isoformat() <= x["due_date_local"] <= week_end.isoformat()
    ]
    overdue_missing = [x for x in items if x["status"] in ("missing", "overdue")]
    upcoming = [
        x for x in items
        if x["due_date_local"] and today.isoformat() <= x["due_date_local"] <= (today + datetime.timedelta(days=14)).isoformat()
    ]
    recent_graded = sorted(
        [x for x in items if x["status"] == "graded" and x["score"] is not None],
        key=lambda x: x["due_at"] or "",
        reverse=True,
    )

    course_cards = []
    for c in courses:
        cid = c["course_id"]
        c_items = [x for x in items if x["course_id"] == cid]
        nxt = next((x for x in c_items if x["due_date_local"] and not x["completed"] and x["status"] not in ("missing", "overdue")), None)
        course_cards.append({
            **c,
            "next_due": nxt,
            "total_items": len(c_items),
            "missing_count": sum(1 for x in c_items if x["status"] in ("missing", "overdue")),
            "module_count": sum(len(m["modules"]) for m in modules_by_course if m["course_id"] == cid),
        })

    grades = []
    for c in courses:
        cid = c["course_id"]
        rows = [
            {
                "id": it["id"],
                "title": it["title"],
                "source": it["source"],
                "due_display": it["due_display"],
                "due_date_local": it["due_date_local"],
                "points_possible": it["points_possible"],
                "score": it["score"],
                "grade": it["grade"],
                "status": it["status"],
                "submitted": it["submitted"],
                "html_url": it["html_url"],
            }
            for it in items
            if it["course_id"] == cid and it["points_possible"]
        ]
        earned = sum(r["score"] for r in rows if r["score"] is not None)
        possible = sum(r["points_possible"] for r in rows if r["score"] is not None)
        grades.append({
            "course_id": cid,
            "course_name": c["name"],
            "course_code": c["course_code"],
            "color": c["color"],
            "current_score": c["current_score"],
            "current_grade": c["current_grade"],
            "grades_url": c["grades_url"],
            "html_url": c["html_url"],
            "inbox_url": c["inbox_url"],
            "teachers": c["teachers"],
            "teacher_name": c["teacher_name"],
            "teacher_email": c["teacher_email"],
            "earned_points": round(earned, 2),
            "graded_possible": round(possible, 2),
            "items": rows,
        })

    return {
        "overview": {
            "user": {"id": 0, "name": "CJ (Preview Mode)", "short_name": "CJ"},
            "demo": True,
            "timezone": timezone_name,
            "week_start": week_start.isoformat(),
            "week_end": week_end.isoformat(),
            "today": today.isoformat(),
            "stats": {
                "active_courses": len(courses),
                "due_this_week": len(due_this_week),
                "due_this_week_remaining": sum(1 for x in due_this_week if not x["completed"]),
                "due_next_7_days": sum(
                    1 for x in items
                    if x["due_date_local"] and today.isoformat() <= x["due_date_local"] <= (today + datetime.timedelta(days=7)).isoformat() and not x["completed"]
                ),
                "overdue_missing": len(overdue_missing),
                "average_score": round(sum(c["current_score"] for c in courses) / len(courses), 2),
                "total_items": len(items),
            },
            "courses": course_cards,
            "due_this_week": due_this_week,
            "overdue_missing": overdue_missing,
            "upcoming": upcoming,
            "recent_graded": recent_graded,
            "fetched_at": datetime.datetime.now(tz).isoformat(),
        },
        "courses": courses,
        "items": items,
        "modules_by_course": modules_by_course,
        "calendar": calendar_events,
        "grades": grades,
    }
