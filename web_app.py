"""Local Starlette web server for the revamped Canvas workspace."""

from __future__ import annotations

import csv
import logging
import hashlib
from storage import account_key, cache_dashboard, write_json
from knowledge import knowledge_routes
import datetime
import io
import json
import uuid
from pathlib import Path
from typing import Any

import httpx
from starlette.concurrency import run_in_threadpool
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from ai_advisor import chat_with_advisor, clear_ai_key, generate_next_steps, get_ai_config, save_ai_config
from canvas_client import (
    CanvasAPIError,
    CanvasAuthError,
    CanvasClient,
    current_week_bounds,
    normalize_base_url,
)
from demo_data import build_demo_dataset
from syllabus_parser import analyze_syllabus, load_syllabi, save_syllabi

ROOT_DIR = Path(__file__).resolve().parent
WEB_DIR = ROOT_DIR / "web"
DATA_DIR = ROOT_DIR / "data"
EXTERNAL_FILE = DATA_DIR / "external_deadlines.json"
SETTINGS_FILE = DATA_DIR / "app_settings.json"


def _load_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _save_json(path: Path, payload: Any) -> None:
    write_json(path, payload)


def _is_local_request(request: Request) -> bool:
    client_host = request.client.host if request.client else ""
    return client_host in ("127.0.0.1", "::1", "localhost", "testclient")


def _want_demo(request: Request) -> bool:
    return request.query_params.get("demo", "").lower() in ("1", "true", "yes")


def _error_response(exc: Exception) -> JSONResponse:
    if isinstance(exc, CanvasAuthError):
        return JSONResponse(
            {"error": str(exc), "reason": exc.reason, "auth_error": True},
            status_code=401,
        )
    if isinstance(exc, CanvasAPIError):
        return JSONResponse(
            {"error": str(exc), "status_code": exc.status_code},
            status_code=exc.status_code or 502,
        )
    if isinstance(exc, ValueError):
        return JSONResponse({"error": str(exc)}, status_code=400)
    return JSONResponse({"error": f"Unexpected server error: {exc}"}, status_code=500)


def _parse_flexible_date(raw: str) -> datetime.date | None:
    """Parse YYYY-MM-DD, M/D/YYYY, M/D/YY, or ISO datetime strings cleanly."""
    s = (raw or "").strip()
    if not s:
        return None
    # Strip trailing time portion if present
    token = s if "," in s else s.split("T", 1)[0].split(" ", 1)[0].strip()
    for fmt in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y", "%b %d, %Y", "%B %d, %Y"):
        try:
            return datetime.datetime.strptime(token, fmt).date()
        except ValueError:
            continue
    return None


def _enrich_external_item(item: dict[str, Any], today: datetime.date) -> dict[str, Any]:
    out = dict(item)
    ds = (out.get("deadline") or "").strip()
    due_label = "No due date"
    days_until: int | None = None
    is_past_due = False
    sort_date = "9999-99-99"
    status_lower = str(out.get("status") or "").strip().lower()
    is_completed = status_lower in (
        "submitted", "applied", "won", "accepted", "closed", "done", "dropped", "withdrawn", "rejected",
    )
    parsed_d = _parse_flexible_date(ds)
    if parsed_d is not None:
        sort_date = parsed_d.isoformat()
        out["deadline_iso"] = sort_date
        days_until = (parsed_d - today).days
        friendly = parsed_d.strftime("%a, %b ") + str(parsed_d.day)
        if parsed_d.year != today.year:
            friendly += f", {parsed_d.year}"
        if is_completed:
            due_label = friendly
        elif days_until < 0:
            due_label = f"{friendly} ({abs(days_until)}d overdue)"
            is_past_due = True
        elif days_until == 0:
            due_label = f"{friendly} (Due today)"
        elif days_until == 1:
            due_label = f"{friendly} (Tomorrow)"
        else:
            due_label = f"{friendly} (in {days_until}d)"
    elif ds:
        due_label = ds
        out["deadline_iso"] = None
    else:
        out["deadline_iso"] = None
    out["sort_date"] = sort_date
    out["due_label"] = due_label
    out["days_until"] = days_until
    out["is_past_due"] = is_past_due
    out["completed"] = is_completed
    return out


def _filter_items(items: list[dict[str, Any]], request: Request, client: CanvasClient) -> list[dict[str, Any]]:
    course_id = request.query_params.get("course_id", "").strip()
    source = request.query_params.get("source", "").strip().lower()
    status = request.query_params.get("status", "").strip().lower()
    date_range = request.query_params.get("range", "").strip().lower()
    include_modules = request.query_params.get("include_modules", "true").lower() not in ("0", "false", "no")
    hide_submitted = request.query_params.get("hide_submitted", "false").lower() in ("1", "true", "yes")
    query = request.query_params.get("q", "").strip().lower()

    week_start, week_end = current_week_bounds(client.tz)
    today = datetime.datetime.now(client.tz).date()

    out = []
    for item in items:
        if hide_submitted and item.get("completed"):
            continue
        if not include_modules and item.get("sources") == ["module"]:
            continue
        if course_id and course_id != "all":
            try:
                if int(item["course_id"]) != int(course_id):
                    continue
            except ValueError:
                continue
        if source and source != "all":
            if source == "modules":
                if "module" not in (item.get("sources") or []):
                    continue
            elif source == "module_only":
                if item.get("sources") != ["module"]:
                    continue
            elif item.get("source") != source:
                continue
        if status and status != "all":
            if status == "open":
                if item.get("completed"):
                    continue
            elif status == "overdue_missing":
                if item.get("status") not in ("missing", "overdue"):
                    continue
            elif status == "done":
                if not item.get("completed"):
                    continue
            elif item.get("status") != status:
                continue

        d_str = item.get("due_date_local")
        if date_range and date_range != "all":
            if date_range == "no_date":
                if d_str:
                    continue
            elif not d_str:
                continue
            else:
                try:
                    d = datetime.date.fromisoformat(d_str)
                except ValueError:
                    continue
                if date_range == "week" and not (week_start <= d <= week_end):
                    continue
                if date_range == "7d" and not (today <= d <= today + datetime.timedelta(days=7)):
                    continue
                if date_range == "14d" and not (today <= d <= today + datetime.timedelta(days=14)):
                    continue
                if date_range == "30d" and not (today <= d <= today + datetime.timedelta(days=30)):
                    continue
                if date_range == "past" and not (d < today):
                    continue

        if query:
            haystack = " ".join(
                str(x or "")
                for x in (
                    item.get("title"),
                    item.get("course_code"),
                    item.get("course_name"),
                    " ".join(item.get("module_names") or []),
                    item.get("item_type"),
                    item.get("description_text"),
                )
            ).lower()
            if query not in haystack:
                continue

        out.append(item)
    return out


def _infer_sheet_category(raw_cat: str, title: str, role: str, notes: str) -> str:
    if raw_cat:
        return raw_cat
    blob = f"{title} {role} {notes}".lower()
    if any(k in blob for k in ("scholarship", "grant", "fellowship", "award", "tuition")):
        return "Scholarship"
    if any(k in blob for k in ("intern", "co-op", "coop", "apprentice", "swe", "engineer", "developer", "analyst", "devops")):
        return "Internship"
    return "Internship" if role else "Opportunity"


def _parse_sheet_csv(csv_text: str, default_category: str = "") -> list[dict[str, Any]]:
    """Parse published Google Sheet CSV (supports CJ's Internship/Scholarship Tracker & generic trackers)."""
    reader = csv.DictReader(io.StringIO(csv_text))
    rows: list[dict[str, Any]] = []
    for idx, row in enumerate(reader):
        norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        company = norm.get("company") or norm.get("organization") or norm.get("provider") or norm.get("sponsor") or ""
        role = norm.get("role") or norm.get("position") or norm.get("job title") or (norm.get("award") if not norm.get("scholarship") else "") or ""
        generic_title = (
            norm.get("name")
            or norm.get("title")
            or norm.get("opportunity")
            or norm.get("scholarship")
            or norm.get("scholarship name")
            or ""
        )

        if company and role:
            title = f"{company} — {role}"
        else:
            title = generic_title or company or role
        if not title:
            continue

        due = (
            norm.get("deadline")
            or norm.get("due date")
            or norm.get("due")
            or norm.get("close date")
            or norm.get("application deadline")
            or ""
        )
        raw_cat = norm.get("type") or norm.get("category") or default_category
        notes = norm.get("notes") or norm.get("description") or norm.get("eligibility") or norm.get("requirements") or ""
        amount = (norm.get("award") if norm.get("scholarship") else "") or norm.get("amount") or norm.get("award amount") or norm.get("value") or ""
        if amount and amount not in notes:
            notes = f"Award: {amount}" + (f" · {notes}" if notes else "")
        category = _infer_sheet_category(raw_cat, title, role, notes)
        status = norm.get("status") or "Saved"
        url = (
            norm.get("application portal url")
            or norm.get("job posting url")
            or norm.get("official link")
            or norm.get("application link")
            or norm.get("link")
            or norm.get("url")
            or ""
        )
        job_url = norm.get("job posting url") or ""
        location = norm.get("location / remote") or norm.get("location") or ""
        priority = norm.get("priority") or norm.get("priority rank") or ""
        next_action = norm.get("next action") or norm.get("next step") or ""
        attention = norm.get("attention (auto)") or norm.get("attention") or ""
        follow_up_date = norm.get("follow-up date") or ""
        date_applied = norm.get("date applied") or ""
        interview_date = norm.get("interview date") or ""

        prefix = "scholar" if default_category.lower() == "scholarship" else "sheet"
        rows.append({
            "id": f"{prefix}:{idx}",
            "title": title,
            "company": company,
            "role": role,
            "category": category,
            "deadline": due,
            "status": status,
            "priority": priority,
            "location": location,
            "next_action": next_action,
            "attention": attention,
            "follow_up_date": follow_up_date,
            "date_applied": date_applied,
            "interview_date": interview_date,
            "url": url,
            "job_url": job_url,
            "notes": notes,
            "source": "google_sheet",
        })
    return rows


def _sheet_path(url: str, category: str) -> Path:
    key = hashlib.sha256((category + url).encode()).hexdigest()
    return DATA_DIR / "cache" / f"sheet-{key}.json"


async def _fetch_sheet(http: httpx.AsyncClient, url: str, default_category: str, label: str) -> tuple[list[dict[str, Any]], str | None]:
    if not url:
        return [], None
    path = _sheet_path(url, default_category)
    try:
        resp = await http.get(url)
        resp.raise_for_status()
        if "text/html" in resp.headers.get("content-type", ""):
            raise ValueError("Expected a CSV file")
        rows = _parse_sheet_csv(resp.text, default_category=default_category)
    except (httpx.HTTPError, ValueError, csv.Error):
        saved = await run_in_threadpool(_load_json, path, None)
        message = "Showing saved rows." if saved is not None else "No saved rows."
        return saved or [], f"{label} sheet unavailable. {message}"
    try:
        await run_in_threadpool(write_json, path, rows, backup=False)
    except OSError:
        logging.warning("Could not cache %s sheet", label)
    return rows, None


async def _load_external_payload(tz_name: str) -> dict[str, Any]:
    import asyncio
    from zoneinfo import ZoneInfo

    today = datetime.datetime.now(ZoneInfo(tz_name)).date()
    manual = _load_json(EXTERNAL_FILE, [])
    settings = _load_json(SETTINGS_FILE, {})
    intern_url = (settings.get("sheet_csv_url") or "").strip()
    scholar_url = (settings.get("scholarships_csv_url") or "").strip()
    intern_items: list[dict[str, Any]] = []
    scholar_items: list[dict[str, Any]] = []
    errors: list[str] = []

    if intern_url or scholar_url:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as http:
            (intern_items, e1), (scholar_items, e2) = await asyncio.gather(
                _fetch_sheet(http, intern_url, "Internship", "Internships"),
                _fetch_sheet(http, scholar_url, "Scholarship", "Scholarships"),
            )
            if e1:
                errors.append(e1)
            if e2:
                errors.append(e2)

    combined = [_enrich_external_item(x, today) for x in list(manual) + intern_items + scholar_items]
    combined.sort(key=lambda r: (
        r.get("completed", False),
        0 if (r.get("priority") or "").lower() == "high" else (1 if (r.get("priority") or "").lower() == "medium" else 2),
        r.get("sort_date") or "9999-99-99",
        (r.get("title") or "").lower(),
    ))
    return {
        "items": combined,
        "sheet_configured": bool(intern_url or scholar_url),
        "internships_configured": bool(intern_url),
        "scholarships_configured": bool(scholar_url),
        "sheet_count": len(intern_items),
        "scholarships_count": len(scholar_items),
        "sheet_error": " · ".join(errors) if errors else None,
    }


def _default_calendar_bounds(client: CanvasClient) -> tuple[str, str]:
    today = datetime.datetime.now(client.tz).date()
    first = today.replace(day=1)
    start = (first - datetime.timedelta(days=(first.weekday() + 1) % 7)).isoformat()
    next_month = (first.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
    last_day = next_month - datetime.timedelta(days=1)
    end = (last_day + datetime.timedelta(days=(6 - ((last_day.weekday() + 1) % 7)))).isoformat()
    return start, end


def _apply_canvas_attendance_weight(entry: dict[str, Any]) -> None:
    """Upgrade attendance verdict when official Canvas assignment groups weight Attendance/Participation."""
    canvas_weights = entry.get("canvas_weights") or []
    att_groups = [
        w for w in canvas_weights
        if any(k in str(w.get("category") or "").lower() for k in ("attend", "particip"))
    ]
    if not att_groups:
        return
    total_pct = round(sum(float(w.get("weight_pct") or 0) for w in att_groups), 2)
    if total_pct <= 0:
        return
    att = entry.setdefault("attendance", {})
    att["attendance_weight_pct"] = total_pct
    names = ", ".join(f"{w.get('category')} ({w.get('weight_pct'):g}%)" for w in att_groups)
    if att.get("verdict") == "must_go" and not att.get("weight_only"):
        return
    att["weight_only"] = True
    att["verdict"] = "must_go" if total_pct >= 25 else "flexible"
    att["explanation"] = f"Canvas lists {names}. Check the absence limit and any graded activities before missing a day."


def _merge_entry_weights(entry: dict[str, Any], canvas_weights: list[dict[str, Any]]) -> None:
    entry["canvas_weights"] = canvas_weights
    if canvas_weights and not entry.get("weights"):
        entry["weights"] = canvas_weights
    _apply_canvas_attendance_weight(entry)


def create_web_app(
    client: CanvasClient | None = None,
) -> Starlette:
    """Create the Starlette app serving the web UI, JSON API, without MCP."""
    canvas = client or CanvasClient()

    async def index(_request: Request) -> Response:
        return FileResponse(WEB_DIR / "index.html", media_type="text/html; charset=utf-8")

    async def api_status(_request: Request) -> JSONResponse:
        status = await run_in_threadpool(canvas.get_status)
        settings = _load_json(SETTINGS_FILE, {})
        status["sheet_csv_url_configured"] = bool((settings.get("sheet_csv_url") or "").strip())
        status["scholarships_csv_url_configured"] = bool((settings.get("scholarships_csv_url") or "").strip())
        status["ai"] = get_ai_config()
        return JSONResponse(status)

    async def api_snapshot(request: Request) -> JSONResponse:
        canvas._maybe_reload_env()
        key = account_key(canvas)
        if not key or _want_demo(request):
            return JSONResponse(None)
        data = await run_in_threadpool(_load_json, DATA_DIR / "cache" / f"{key}.json", None)
        if not data or key != account_key(canvas):
            return JSONResponse(None)
        # Re-read local records so manual edits are visible without internet.
        today = datetime.datetime.now(canvas.tz).date()
        settings = _load_json(SETTINGS_FILE, {})
        records = _load_json(EXTERNAL_FILE, [])
        for field, category in (("sheet_csv_url", "Internship"), ("scholarships_csv_url", "Scholarship")):
            if settings.get(field):
                records.extend(_load_json(_sheet_path(settings[field], category), []))
        data["external"] = {"items": [_enrich_external_item(item, today) for item in records]}
        data["syllabi"] = load_syllabi()
        return JSONResponse(data, headers={"Cache-Control": "no-store"})

    async def api_bootstrap(request: Request) -> JSONResponse:
        """Preload every view's data in one call so tab switching is instant."""
        default_start, default_end = _default_calendar_bounds(canvas)
        start_date = request.query_params.get("start") or default_start
        end_date = request.query_params.get("end") or default_end
        external = await _load_external_payload(canvas.timezone_name)

        if _want_demo(request):
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            return JSONResponse({
                "demo": True,
                "timezone": canvas.timezone_name,
                "overview": demo["overview"],
                "courses": demo["courses"],
                "assignments": {
                    "demo": True,
                    "timezone": canvas.timezone_name,
                    "count": len(demo["items"]),
                    "total_unfiltered": len(demo["items"]),
                    "courses": demo["courses"],
                    "items": demo["items"],
                },
                "modules": {
                    "demo": True,
                    "courses": demo["courses"],
                    "modules_by_course": demo["modules_by_course"],
                },
                "calendar": {
                    "demo": True,
                    "start": start_date,
                    "end": end_date,
                    "timezone": canvas.timezone_name,
                    "courses": demo["courses"],
                    "user_context": "user_demo",
                    "events": demo["calendar"],
                },
                "grades": {
                    "demo": True,
                    "courses": demo["grades"],
                },
                "external": external,
                "syllabi": load_syllabi(),
                "ai": get_ai_config(),
            })

        try:
            key = account_key(canvas)
            payload = await run_in_threadpool(canvas.get_bootstrap, start_date=start_date, end_date=end_date)
            try:
                await run_in_threadpool(cache_dashboard, DATA_DIR, canvas, key, payload)
            except OSError:
                logging.exception("Could not save offline dashboard")
            payload["external"] = external
            payload["syllabi"] = load_syllabi()
            payload["ai"] = get_ai_config()
            return JSONResponse(payload)
        except Exception as exc:
            return _error_response(exc)

    async def api_save_token(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Token updates are only allowed from localhost."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

        token = str(body.get("token") or "").strip()
        base_url = str(body.get("canvas_url") or "").strip() or None
        tz_name = str(body.get("timezone") or "").strip() or None
        try:
            profile = await run_in_threadpool(canvas.save_token, token, base_url=base_url, timezone_name=tz_name)
            return JSONResponse({
                "connected": True,
                "reason": "ok",
                "message": f"Connected as {profile.get('name') or 'Canvas user'}.",
                "canvas_url": canvas.base_url,
                "timezone": canvas.timezone_name,
                "user": profile,
                "token_configured": True,
                "ai": get_ai_config(),
            })
        except Exception as exc:
            return _error_response(exc)

    async def api_save_settings(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Settings updates are only allowed from localhost."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)

        settings = _load_json(SETTINGS_FILE, {})
        for key, label in (("sheet_csv_url", "Internships CSV URL"), ("scholarships_csv_url", "Scholarships CSV URL")):
            if key in body:
                sheet_url = str(body.get(key) or "").strip()
                if sheet_url and not sheet_url.startswith("https://"):
                    return JSONResponse({"error": f"{label} must start with https://"}, status_code=400)
                settings[key] = sheet_url
        if body.get("canvas_url"):
            try:
                if normalize_base_url(str(body["canvas_url"])) != canvas.base_url:
                    raise ValueError("Verify a token for the new Canvas URL in the connection form.")
            except ValueError as exc:
                return _error_response(exc)
        _save_json(SETTINGS_FILE, settings)
        return JSONResponse({
            "ok": True,
            "sheet_csv_url_configured": bool(settings.get("sheet_csv_url")),
            "scholarships_csv_url_configured": bool(settings.get("scholarships_csv_url")),
            "canvas_url": canvas.base_url,
        })

    async def api_ai_status(_request: Request) -> JSONResponse:
        return JSONResponse(get_ai_config())

    async def api_save_ai_config(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "AI settings updates are only allowed from localhost."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
            cfg = save_ai_config(
                provider=str(body.get("provider") or "gemini"),
                api_key=str(body.get("api_key") or ""),
                model=str(body.get("model") or "") or None,
            )
            return JSONResponse({"ok": True, **cfg})
        except Exception as exc:
            return _error_response(exc)

    async def api_clear_ai_key(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
            cfg = clear_ai_key(str(body.get("provider") or "gemini"))
            return JSONResponse({"ok": True, **cfg})
        except Exception as exc:
            return _error_response(exc)

    async def api_next_steps(request: Request) -> JSONResponse:
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            body = {}
        user_prompt = str(body.get("prompt") or "").strip()
        use_demo = bool(body.get("demo")) or _want_demo(request)

        external = await _load_external_payload(canvas.timezone_name)
        if use_demo:
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            overview, items = demo["overview"], demo["items"]
        else:
            try:
                work = await run_in_threadpool(canvas.get_course_work)
                overview = canvas.build_overview_from_work(work)
                items = work["items"]
            except Exception as exc:
                return _error_response(exc)

        result = await generate_next_steps(
            overview=overview,
            items=items,
            external_items=external["items"],
            tz_name=canvas.timezone_name,
            user_prompt=user_prompt,
        )
        return JSONResponse(result)

    async def api_ai_chat(request: Request) -> JSONResponse:
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)
        messages = body.get("messages") or []
        use_demo = bool(body.get("demo")) or _want_demo(request)

        external = await _load_external_payload(canvas.timezone_name)
        if use_demo:
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            overview, items = demo["overview"], demo["items"]
        else:
            try:
                work = await run_in_threadpool(canvas.get_course_work)
                overview = canvas.build_overview_from_work(work)
                items = work["items"]
            except Exception as exc:
                return _error_response(exc)

        try:
            result = await chat_with_advisor(
                messages=messages,
                overview=overview,
                items=items,
                external_items=external["items"],
                tz_name=canvas.timezone_name,
            )
            return JSONResponse(result)
        except Exception as exc:
            return _error_response(exc)

    async def api_refresh(_request: Request) -> JSONResponse:
        canvas._maybe_reload_env()
        canvas.clear_cache()
        return JSONResponse({"ok": True})

    async def api_overview(request: Request) -> JSONResponse:
        if _want_demo(request):
            return JSONResponse(build_demo_dataset(canvas.timezone_name, canvas.base_url)["overview"])
        try:
            return JSONResponse(await run_in_threadpool(canvas.get_overview))
        except Exception as exc:
            return _error_response(exc)

    async def api_courses(request: Request) -> JSONResponse:
        if _want_demo(request):
            return JSONResponse({"demo": True, "courses": build_demo_dataset(canvas.timezone_name, canvas.base_url)["courses"]})
        try:
            return JSONResponse({"demo": False, "courses": await run_in_threadpool(canvas.get_courses)})
        except Exception as exc:
            return _error_response(exc)

    async def api_assignments(request: Request) -> JSONResponse:
        course_param = request.query_params.get("course_id", "").strip()
        cid = int(course_param) if course_param.isdigit() else None

        if _want_demo(request):
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            filtered = _filter_items(demo["items"], request, canvas)
            return JSONResponse({
                "demo": True,
                "timezone": canvas.timezone_name,
                "count": len(filtered),
                "total_unfiltered": len(demo["items"]),
                "courses": demo["courses"],
                "items": filtered,
            })

        try:
            work = await run_in_threadpool(canvas.get_course_work, course_id=cid)
            filtered = _filter_items(work["items"], request, canvas)
            return JSONResponse({
                "demo": False,
                "timezone": work["timezone"],
                "count": len(filtered),
                "total_unfiltered": len(work["items"]),
                "courses": work["courses"],
                "items": filtered,
                "fetched_at": work["fetched_at"],
            })
        except Exception as exc:
            return _error_response(exc)

    async def api_modules(request: Request) -> JSONResponse:
        course_param = request.query_params.get("course_id", "").strip()
        cid = int(course_param) if course_param.isdigit() else None

        if _want_demo(request):
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            mods = demo["modules_by_course"]
            if cid is not None:
                mods = [m for m in mods if m["course_id"] == cid]
            return JSONResponse({"demo": True, "courses": demo["courses"], "modules_by_course": mods})

        try:
            work = await run_in_threadpool(canvas.get_course_work, course_id=cid)
            return JSONResponse({
                "demo": False,
                "courses": work["courses"],
                "modules_by_course": work["modules_by_course"],
                "fetched_at": work["fetched_at"],
            })
        except Exception as exc:
            return _error_response(exc)

    async def api_calendar(request: Request) -> JSONResponse:
        default_start, default_end = _default_calendar_bounds(canvas)
        start_date = request.query_params.get("start") or default_start
        end_date = request.query_params.get("end") or default_end

        ctx_raw = request.query_params.get("context_codes", "").strip()
        context_codes = [c.strip() for c in ctx_raw.split(",") if c.strip()] if ctx_raw else None
        types_raw = request.query_params.get("types", "").strip()
        types = [t.strip() for t in types_raw.split(",") if t.strip() in ("event", "assignment")] if types_raw else None

        if _want_demo(request):
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            events = demo["calendar"]
            if context_codes:
                events = [e for e in events if e["context_code"] in context_codes]
            if types:
                events = [e for e in events if e["type"] in types]
            return JSONResponse({
                "demo": True,
                "start": start_date,
                "end": end_date,
                "timezone": canvas.timezone_name,
                "courses": demo["courses"],
                "user_context": "user_demo",
                "events": events,
            })

        try:
            courses = await run_in_threadpool(canvas.get_courses)
            user = await run_in_threadpool(canvas.get_user)
            events = await run_in_threadpool(canvas.get_calendar_events,
                start_date=start_date,
                end_date=end_date,
                context_codes=context_codes,
                types=types,
            )
            return JSONResponse({
                "demo": False,
                "start": start_date,
                "end": end_date,
                "timezone": canvas.timezone_name,
                "courses": courses,
                "user_context": f"user_{user['id']}",
                "events": events,
            })
        except Exception as exc:
            return _error_response(exc)

    async def api_grades(request: Request) -> JSONResponse:
        if _want_demo(request):
            demo = build_demo_dataset(canvas.timezone_name, canvas.base_url)
            return JSONResponse({"demo": True, "courses": demo["grades"]})
        try:
            return JSONResponse({"demo": False, "courses": await run_in_threadpool(canvas.get_grades)})
        except Exception as exc:
            return _error_response(exc)

    async def api_syllabi(_request: Request) -> JSONResponse:
        return JSONResponse({"syllabi": load_syllabi()})

    async def api_syllabus_upload(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        form = await request.form()
        course_id = str(form.get("course_id") or "").strip()
        course_name = str(form.get("course_name") or "").strip()
        pasted_text = str(form.get("text") or "").strip()
        upload = form.get("file")

        if not course_id:
            return JSONResponse({"error": "course_id is required."}, status_code=400)

        filename = ""
        raw_bytes: bytes | None = None
        if upload is not None and hasattr(upload, "read"):
            filename = str(getattr(upload, "filename", "") or "")
            raw_bytes = await upload.read()
            if len(raw_bytes) > 15 * 1024 * 1024:
                return JSONResponse({"error": "File is too large (max 15 MB)."}, status_code=400)

        if not pasted_text and not raw_bytes:
            return JSONResponse({"error": "Upload a syllabus file (.pdf, .docx, .txt) or paste syllabus text."}, status_code=400)

        parsed = await analyze_syllabus(
            filename=filename or "pasted-syllabus.txt",
            text=pasted_text,
            raw_bytes=raw_bytes,
            course_name=course_name,
        )

        # Best-effort merge with official Canvas assignment group weights
        canvas_weights: list[dict[str, Any]] = []
        if course_id.isdigit():
            try:
                c_meta = await run_in_threadpool(canvas.get_course_syllabus_and_groups, int(course_id))
                canvas_weights = c_meta.get("canvas_weights") or []
                if not course_name:
                    course_name = c_meta.get("course_name") or ""
            except Exception:
                pass

        entry = {
            **parsed,
            "course_id": int(course_id) if course_id.isdigit() else course_id,
            "course_name": course_name,
            "canvas_weights": canvas_weights,
            "updated_at": datetime.datetime.now(canvas.tz).isoformat(),
        }
        _merge_entry_weights(entry, canvas_weights)

        all_syllabi = load_syllabi()
        all_syllabi[str(course_id)] = entry
        save_syllabi(all_syllabi)
        return JSONResponse({"ok": True, "found": True, "syllabus": entry, "syllabi": all_syllabi})

    async def api_syllabus_sync_canvas(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)
        course_id = str(body.get("course_id") or "").strip()
        if not course_id.isdigit():
            return JSONResponse({"error": "Valid numeric course_id required."}, status_code=400)

        try:
            meta = await run_in_threadpool(canvas.get_course_syllabus_and_groups, int(course_id))
        except Exception as exc:
            return _error_response(exc)

        canvas_weights = meta.get("canvas_weights") or []
        syl_text = meta.get("syllabus_text") or ""
        if not syl_text and not canvas_weights:
            return JSONResponse({"ok": True, "found": False, "syllabus": None, "syllabi": load_syllabi()})
        if syl_text:
            parsed = await analyze_syllabus(
                filename="canvas-syllabus.html",
                text=syl_text,
                course_name=meta.get("course_name") or "",
            )
        else:
            parsed = {
                "mode": "canvas",
                "filename": "canvas-assignment-groups",
                "summary": (
                    "Official grade weights pulled from Canvas. Your instructor did not publish a syllabus body on Canvas — upload the PDF/DOCX for attendance & schedule advice!"
                    if canvas_weights
                    else "No syllabus text or weighted assignment groups are published on Canvas for this course. Upload your syllabus PDF/DOCX to analyze it."
                ),
                "attendance": {
                    "verdict": "flexible",
                    "attendance_weight_pct": None,
                    "free_absences": None,
                    "explanation": "No attendance policy published inside Canvas syllabus — upload your syllabus file to check.",
                },
                "weights": canvas_weights,
                "schedule": {"days": [], "start_time": None, "end_time": None, "location": None},
                "late_policy": None,
                "instructor_email": None,
                "key_dates": [],
            }

        entry = {
            **parsed,
            "course_id": int(course_id),
            "course_name": meta.get("course_name") or "",
            "canvas_weights": canvas_weights,
            "updated_at": datetime.datetime.now(canvas.tz).isoformat(),
        }
        _merge_entry_weights(entry, canvas_weights)

        all_syllabi = load_syllabi()
        existing = all_syllabi.get(str(course_id))
        # Preserve an existing uploaded file's richer attendance/schedule if Canvas had no syllabus_body
        if existing and syl_text:
            if not (entry.get("schedule") or {}).get("days"):
                entry["schedule"] = existing.get("schedule") or {}
            if existing.get("attendance", {}).get("verdict") == "must_go" and not existing["attendance"].get("weight_only"):
                entry["attendance"] = existing["attendance"]
                _apply_canvas_attendance_weight(entry)
        if existing and not syl_text:
            _merge_entry_weights(existing, canvas_weights)
            existing["updated_at"] = entry["updated_at"]
            entry = existing
        else:
            all_syllabi[str(course_id)] = entry
        save_syllabi(all_syllabi)
        return JSONResponse({"ok": True, "found": True, "syllabus": entry, "syllabi": all_syllabi})

    async def api_syllabus_delete(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        cid = request.path_params["course_id"]
        all_syllabi = load_syllabi()
        all_syllabi.pop(str(cid), None)
        save_syllabi(all_syllabi)
        return JSONResponse({"ok": True, "syllabi": all_syllabi})

    async def api_external_deadlines(_request: Request) -> JSONResponse:
        return JSONResponse(await _load_external_payload(canvas.timezone_name))

    async def api_add_external_deadline(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)
        title = str(body.get("title") or "").strip()
        if not title:
            return JSONResponse({"error": "Title is required."}, status_code=400)
        entry = {
            "id": f"manual:{uuid.uuid4().hex[:10]}",
            "title": title,
            "category": str(body.get("category") or "Internship").strip(),
            "deadline": str(body.get("deadline") or "").strip(),
            "status": str(body.get("status") or "Saved").strip(),
            "url": str(body.get("url") or "").strip(),
            "notes": str(body.get("notes") or "").strip(),
            "source": "manual",
        }
        items = _load_json(EXTERNAL_FILE, [])
        items.append(entry)
        _save_json(EXTERNAL_FILE, items)
        return JSONResponse({"ok": True, "item": entry}, status_code=201)

    async def api_update_external_deadline(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        item_id = request.path_params["item_id"]
        try:
            body = await request.json()
            if not isinstance(body, dict):
                return JSONResponse({"error": "Expected a JSON object."}, status_code=400)
        except ValueError:
            return JSONResponse({"error": "Invalid JSON body."}, status_code=400)
        items = _load_json(EXTERNAL_FILE, [])
        found = False
        for it in items:
            if it.get("id") == item_id:
                for field in ("title", "category", "deadline", "status", "url", "notes"):
                    if field in body:
                        it[field] = str(body[field] or "").strip()
                found = True
                break
        if not found:
            return JSONResponse({"error": "Item not found."}, status_code=404)
        _save_json(EXTERNAL_FILE, items)
        return JSONResponse({"ok": True})

    async def api_delete_external_deadline(request: Request) -> JSONResponse:
        if not _is_local_request(request):
            return JSONResponse({"error": "Localhost only."}, status_code=403)
        item_id = request.path_params["item_id"]
        items = _load_json(EXTERNAL_FILE, [])
        new_items = [x for x in items if x.get("id") != item_id]
        _save_json(EXTERNAL_FILE, new_items)
        return JSONResponse({"ok": True, "deleted": len(items) != len(new_items)})

    routes: list[Any] = [
        Route("/", index, methods=["GET"]),
        Route("/api/status", api_status, methods=["GET"]),
        Route("/api/snapshot", api_snapshot, methods=["GET"]),
        Route("/api/bootstrap", api_bootstrap, methods=["GET"]),
        Route("/api/token", api_save_token, methods=["POST"]),
        Route("/api/settings", api_save_settings, methods=["POST"]),
        Route("/api/ai-status", api_ai_status, methods=["GET"]),
        Route("/api/ai-config", api_save_ai_config, methods=["POST"]),
        Route("/api/ai-config", api_clear_ai_key, methods=["DELETE"]),
        Route("/api/next-steps", api_next_steps, methods=["POST"]),
        Route("/api/ai-chat", api_ai_chat, methods=["POST"]),
        Route("/api/refresh", api_refresh, methods=["POST"]),
        Route("/api/overview", api_overview, methods=["GET"]),
        Route("/api/courses", api_courses, methods=["GET"]),
        Route("/api/assignments", api_assignments, methods=["GET"]),
        Route("/api/modules", api_modules, methods=["GET"]),
        Route("/api/calendar", api_calendar, methods=["GET"]),
        Route("/api/grades", api_grades, methods=["GET"]),
        Route("/api/syllabi", api_syllabi, methods=["GET"]),
        Route("/api/syllabi/upload", api_syllabus_upload, methods=["POST"]),
        Route("/api/syllabi/sync-canvas", api_syllabus_sync_canvas, methods=["POST"]),
        Route("/api/syllabi/{course_id}", api_syllabus_delete, methods=["DELETE"]),
        Route("/api/external-deadlines", api_external_deadlines, methods=["GET"]),
        Route("/api/external-deadlines", api_add_external_deadline, methods=["POST"]),
        Route("/api/external-deadlines/{item_id}", api_update_external_deadline, methods=["PATCH"]),
        Route("/api/external-deadlines/{item_id}", api_delete_external_deadline, methods=["DELETE"]),
        *knowledge_routes(DATA_DIR),
        Mount("/static", app=StaticFiles(directory=str(WEB_DIR)), name="static"),
    ]

    return Starlette(debug=False, routes=routes)


if __name__ == "__main__":
    import uvicorn

    app = create_web_app()
    uvicorn.run(app, host="127.0.0.1", port=8000)
