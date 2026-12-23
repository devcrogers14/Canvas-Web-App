"""Read-only Canvas REST API client with pagination, timezone handling, and caching."""

from __future__ import annotations

import datetime
import html
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

DEFAULT_BASE_URL = "https://iit.instructure.com"
DEFAULT_TIMEZONE = "America/Chicago"
ENV_PATH = Path(__file__).resolve().parent / ".env"

FALLBACK_COLORS = [
    "#2563eb",
    "#0f766e",
    "#b45309",
    "#7c3aed",
    "#be123c",
    "#0369a1",
    "#4d7c0f",
    "#c2410c",
]


class CanvasError(RuntimeError):
    """Base error for Canvas client failures."""


class CanvasAuthError(CanvasError):
    """Raised when CANVAS_API_KEY is missing, invalid, or revoked."""

    def __init__(self, message: str, reason: str = "unauthorized"):
        super().__init__(message)
        self.reason = reason


class CanvasAPIError(CanvasError):
    """Raised on unexpected Canvas HTTP or network failures."""

    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


def load_dotenv_file(dotenv_path: Path = ENV_PATH, override: bool = False) -> bool:
    """Load KEY=VALUE entries from a .env file without requiring python-dotenv."""
    try:
        content = dotenv_path.read_text(encoding="utf-8")
    except OSError:
        return False

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and (override or key not in os.environ):
            os.environ[key] = value
    return True


def normalize_base_url(url: str | None) -> str:
    """Normalize a Canvas host or /api/v1 URL into a clean origin URL."""
    raw = (url or DEFAULT_BASE_URL).strip().rstrip("/")
    if not raw:
        raw = DEFAULT_BASE_URL
    if not raw.startswith(("http://", "https://")):
        raw = f"https://{raw}"
    if raw.endswith("/api/v1"):
        raw = raw[: -len("/api/v1")].rstrip("/")
    parsed = urlparse(raw)
    if not parsed.scheme or not parsed.netloc:
        raise ValueError("Enter a valid Canvas URL such as https://iit.instructure.com")
    return f"{parsed.scheme}://{parsed.netloc}"


def update_dotenv_values(updates: dict[str, str], dotenv_path: Path = ENV_PATH) -> None:
    """Update or append keys in .env while preserving comments and other keys."""
    existing_lines: list[str] = []
    if dotenv_path.exists():
        existing_lines = dotenv_path.read_text(encoding="utf-8").splitlines()

    remaining = dict(updates)
    new_lines: list[str] = []
    for line in existing_lines:
        stripped = line.strip()
        if stripped and not stripped.startswith("#") and "=" in stripped:
            key = stripped.split("=", 1)[0].strip()
            if key in remaining:
                new_lines.append(f"{key}={remaining.pop(key)}")
                continue
        new_lines.append(line)

    if remaining:
        if new_lines and new_lines[-1].strip():
            new_lines.append("")
        for key, value in remaining.items():
            new_lines.append(f"{key}={value}")

    tmp_path = dotenv_path.with_suffix(".env.tmp")
    tmp_path.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    tmp_path.replace(dotenv_path)


class _SafeHTMLSanitizer(HTMLParser):
    """Strip unsafe tags and attributes from Canvas HTML descriptions."""

    ALLOWED_TAGS = {
        "p", "br", "strong", "b", "em", "i", "u", "s", "code", "pre",
        "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "hr",
        "a", "table", "thead", "tbody", "tr", "th", "td", "span", "div",
    }
    VOID_TAGS = {"br", "hr"}
    SKIP_CONTENT_TAGS = {"script", "style", "iframe", "object", "embed", "noscript"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self._skip_depth = 0
        self._open_tags: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag in self.SKIP_CONTENT_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth or tag not in self.ALLOWED_TAGS:
            return
        attr_str = ""
        if tag == "a":
            href = ""
            for k, v in attrs:
                if k.lower() == "href" and v:
                    candidate = v.strip()
                    if candidate.startswith(("https://", "http://", "mailto:")):
                        href = candidate
                    break
            if href:
                safe_href = html.escape(href, quote=True)
                attr_str = f' href="{safe_href}" target="_blank" rel="noopener noreferrer"'
        self.parts.append(f"<{tag}{attr_str}>")
        if tag not in self.VOID_TAGS:
            self._open_tags.append(tag)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in self.SKIP_CONTENT_TAGS:
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth or tag not in self.ALLOWED_TAGS or tag in self.VOID_TAGS:
            return
        if tag in self._open_tags:
            while self._open_tags:
                popped = self._open_tags.pop()
                self.parts.append(f"</{popped}>")
                if popped == tag:
                    break

    def handle_data(self, data: str) -> None:
        if not self._skip_depth:
            self.parts.append(html.escape(data))

    def get_html(self) -> str:
        while self._open_tags:
            self.parts.append(f"</{self._open_tags.pop()}>")
        return "".join(self.parts).strip()


def sanitize_html(raw_html: str | None) -> str:
    """Return safe, display-ready HTML from a Canvas description field."""
    if not raw_html:
        return ""
    parser = _SafeHTMLSanitizer()
    parser.feed(raw_html)
    parser.close()
    return parser.get_html()


def strip_html_text(raw_html: str | None, max_len: int = 240) -> str:
    """Return plain-text snippet for previews and search indexing."""
    if not raw_html:
        return ""
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.I | re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def _parse_next_link(link_header: str | None) -> str | None:
    if not link_header:
        return None
    for part in link_header.split(","):
        pieces = [p.strip() for p in part.split(";")]
        if len(pieces) >= 2 and 'rel="next"' in pieces[1:]:
            url = pieces[0]
            if url.startswith("<") and url.endswith(">"):
                return url[1:-1]
    return None


def _parse_iso_dt(value: str | None) -> datetime.datetime | None:
    if not value:
        return None
    try:
        dt = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt
    except ValueError:
        return None


def format_local_dt(value: str | None, tz: ZoneInfo, all_day: bool = False, all_day_date: str | None = None) -> dict[str, str | None]:
    """Convert a Canvas UTC timestamp into local date/time strings."""
    if all_day and all_day_date:
        return {
            "iso": value,
            "local_iso": f"{all_day_date}T00:00:00",
            "date": all_day_date,
            "time": "All day",
            "display": all_day_date,
        }
    dt = _parse_iso_dt(value)
    if dt is None:
        return {"iso": None, "local_iso": None, "date": None, "time": None, "display": None}
    local_dt = dt.astimezone(tz)
    date_str = local_dt.strftime("%Y-%m-%d")
    time_str = "All day" if all_day else local_dt.strftime("%I:%M %p").lstrip("0")
    display = f"{local_dt.strftime('%a, %b')} {local_dt.day} · {time_str}"
    return {
        "iso": dt.isoformat(),
        "local_iso": local_dt.isoformat(),
        "date": date_str,
        "time": time_str,
        "display": display,
    }


def current_week_bounds(tz: ZoneInfo) -> tuple[datetime.date, datetime.date]:
    """Return current Monday-Sunday bounds in the configured timezone."""
    today = datetime.datetime.now(tz).date()
    start = today - datetime.timedelta(days=today.weekday())
    end = start + datetime.timedelta(days=6)
    return start, end


def _extract_enrollment_scores(course_data: dict[str, Any]) -> dict[str, Any]:
    enrollments = course_data.get("enrollments") or []
    student = next((e for e in enrollments if e.get("type") == "student"), None)
    primary = student or (enrollments[0] if enrollments else {})
    # Support older mocks that might attach total_scores directly.
    legacy = course_data.get("total_scores") if isinstance(course_data.get("total_scores"), dict) else {}
    return {
        "current_score": primary.get("computed_current_score") if primary.get("computed_current_score") is not None else legacy.get("current_score"),
        "current_grade": primary.get("computed_current_grade"),
        "final_score": primary.get("computed_final_score"),
        "final_grade": primary.get("computed_final_grade"),
        "role": primary.get("type"),
    }


def _classify_assignment_source(item: dict[str, Any]) -> str:
    sub_types = set(item.get("submission_types") or [])
    if item.get("is_quiz_assignment") or "online_quiz" in sub_types:
        return "quiz"
    if "discussion_topic" in sub_types:
        return "discussion"
    if "external_tool" in sub_types:
        return "external_tool"
    return "assignment"


def _compute_status(
    *,
    due_dt: datetime.datetime | None,
    now_utc: datetime.datetime,
    submitted: bool,
    score: float | int | None,
    missing: bool,
    late: bool,
    excused: bool,
    workflow_state: str | None = None,
    completed: bool = False,
    item_kind: str = "assignment",
) -> str:
    if excused:
        return "excused"
    if score is not None or workflow_state == "graded":
        return "graded"
    if submitted or (item_kind == "module" and completed):
        return "late" if late else "submitted"
    if missing:
        return "missing"
    if due_dt is None:
        return "no_due_date"
    if due_dt < now_utc:
        return "overdue"
    if (due_dt - now_utc).total_seconds() <= 48 * 3600:
        return "due_soon"
    return "upcoming"


def _extract_course_code_from_context(context_code: str | None) -> int | None:
    if not context_code or not context_code.startswith("course_"):
        return None
    try:
        return int(context_code.split("_", 1)[1])
    except ValueError:
        return None


class CanvasClient:
    """Thread-safe, read-only Canvas REST API client with TTL caching."""

    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        timezone_name: str | None = None,
        cache_ttl: int = 60,
    ) -> None:
        load_dotenv_file(ENV_PATH, override=False)
        self.base_url = normalize_base_url(base_url or os.getenv("CANVAS_BASE_URL") or DEFAULT_BASE_URL)
        self.api_key = (api_key if api_key is not None else os.getenv("CANVAS_API_KEY") or "").strip()
        self.timezone_name = (timezone_name or os.getenv("CANVAS_TIMEZONE") or DEFAULT_TIMEZONE).strip()
        try:
            self.tz = ZoneInfo(self.timezone_name)
        except Exception:
            self.timezone_name = DEFAULT_TIMEZONE
            self.tz = ZoneInfo(DEFAULT_TIMEZONE)
        self.cache_ttl = cache_ttl
        self._cache: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()
        self._env_mtime: float | None = self._read_env_mtime()
        self._http = httpx.Client(
            timeout=httpx.Timeout(18.0, connect=8.0),
            follow_redirects=True,
            headers={"Accept": "application/json"},
        )

    def _read_env_mtime(self) -> float | None:
        try:
            return ENV_PATH.stat().st_mtime
        except OSError:
            return None

    def _maybe_reload_env(self) -> None:
        """Auto-reload .env if it was edited manually while the server is running."""
        current_mtime = self._read_env_mtime()
        if current_mtime is not None and current_mtime != self._env_mtime:
            self.reload_from_env()

    @property
    def api_base(self) -> str:
        return f"{self.base_url}/api/v1"

    def has_token(self) -> bool:
        return bool(self.api_key and self.api_key.strip())

    def clear_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def _cache_get(self, key: str) -> Any | None:
        with self._lock:
            entry = self._cache.get(key)
            if not entry:
                return None
            expires_at, value = entry
            if time.monotonic() > expires_at:
                self._cache.pop(key, None)
                return None
            return value

    def _cache_set(self, key: str, value: Any, ttl: int | None = None) -> None:
        with self._lock:
            self._cache[key] = (time.monotonic() + (ttl if ttl is not None else self.cache_ttl), value)

    def reload_from_env(self) -> None:
        load_dotenv_file(ENV_PATH, override=True)
        self._env_mtime = self._read_env_mtime()
        self.base_url = normalize_base_url(os.getenv("CANVAS_BASE_URL") or DEFAULT_BASE_URL)
        self.api_key = (os.getenv("CANVAS_API_KEY") or "").strip()
        tz_name = (os.getenv("CANVAS_TIMEZONE") or DEFAULT_TIMEZONE).strip()
        try:
            self.tz = ZoneInfo(tz_name)
            self.timezone_name = tz_name
        except Exception:
            self.tz = ZoneInfo(DEFAULT_TIMEZONE)
            self.timezone_name = DEFAULT_TIMEZONE
        self.clear_cache()

    def _headers(self, token_override: str | None = None) -> dict[str, str]:
        token = (token_override if token_override is not None else self.api_key).strip()
        if not token:
            raise CanvasAuthError(
                "Add CANVAS_API_KEY in Settings or in the .env file beside the server.",
                reason="missing",
            )
        return {"Authorization": f"Bearer {token}", "Accept": "application/json"}

    def _parse_error_message(self, response: httpx.Response) -> str:
        try:
            payload = response.json()
            errors = payload.get("errors")
            if isinstance(errors, list) and errors:
                first = errors[0]
                if isinstance(first, dict) and first.get("message"):
                    return str(first["message"])
                return str(first)
            if isinstance(payload, dict) and payload.get("message"):
                return str(payload["message"])
        except Exception:
            pass
        return f"Canvas returned HTTP {response.status_code}."

    def _get_json(
        self,
        path_or_url: str,
        params: list[tuple[str, str]] | dict[str, Any] | None = None,
        token_override: str | None = None,
    ) -> tuple[Any, dict[str, str]]:
        url = path_or_url if path_or_url.startswith("http") else f"{self.api_base}{path_or_url}"
        try:
            resp = self._http.get(url, params=params, headers=self._headers(token_override))
        except httpx.TimeoutException as exc:
            raise CanvasAPIError("Timed out contacting Canvas.") from exc
        except httpx.HTTPError as exc:
            raise CanvasAPIError(f"Could not reach Canvas: {exc}") from exc

        if resp.status_code == 401:
            msg = self._parse_error_message(resp)
            reason = "revoked" if "revoked" in msg.lower() else "unauthorized"
            raise CanvasAuthError(msg, reason=reason)
        if resp.status_code == 403:
            raise CanvasAuthError(self._parse_error_message(resp), reason="forbidden")
        if resp.status_code >= 400:
            raise CanvasAPIError(self._parse_error_message(resp), status_code=resp.status_code)
        try:
            return resp.json(), dict(resp.headers)
        except ValueError as exc:
            raise CanvasAPIError("Canvas returned an unexpected non-JSON response.") from exc

    def _get_paginated(
        self,
        path: str,
        params: list[tuple[str, str]] | None = None,
        max_pages: int = 15,
    ) -> list[Any]:
        items: list[Any] = []
        next_url: str | None = path
        current_params = list(params or [])
        if not any(k == "per_page" for k, _ in current_params):
            current_params.append(("per_page", "100"))

        for page_index in range(max_pages):
            data, headers = self._get_json(
                next_url,
                params=current_params if page_index == 0 else None,
            )
            if isinstance(data, list):
                items.extend(data)
            else:
                break
            link = headers.get("link") or headers.get("Link")
            next_url = _parse_next_link(link)
            if not next_url:
                break
        return items

    def verify_token(self, token: str | None = None, base_url: str | None = None) -> dict[str, Any]:
        """Verify credentials against /users/self without leaking the token."""
        target_base = normalize_base_url(base_url or self.base_url)
        url = f"{target_base}/api/v1/users/self"
        data, _ = self._get_json(url, token_override=token)
        return {
            "id": data.get("id"),
            "name": data.get("name"),
            "short_name": data.get("short_name") or data.get("name"),
            "time_zone": data.get("time_zone"),
            "avatar_url": data.get("avatar_url"),
        }

    def save_token(self, new_token: str, base_url: str | None = None, timezone_name: str | None = None) -> dict[str, Any]:
        """Validate and persist a new Canvas token to the local .env file."""
        clean_token = (new_token or "").strip()
        if not clean_token:
            raise ValueError("Please paste a Canvas access token.")
        target_base = normalize_base_url(base_url or self.base_url)
        if timezone_name:
            try:
                ZoneInfo(timezone_name)
            except (ZoneInfoNotFoundError, ValueError) as exc:
                raise ValueError("Enter a valid timezone such as America/Chicago.") from exc
        profile = self.verify_token(token=clean_token, base_url=target_base)

        updates: dict[str, str] = {"CANVAS_API_KEY": clean_token}
        if base_url:
            updates["CANVAS_BASE_URL"] = target_base
        if timezone_name:
            updates["CANVAS_TIMEZONE"] = timezone_name
        update_dotenv_values(updates, ENV_PATH)

        for k, v in updates.items():
            os.environ[k] = v
        self._env_mtime = self._read_env_mtime()
        self.base_url = target_base
        self.api_key = clean_token
        if timezone_name:
            self.timezone_name = timezone_name
            self.tz = ZoneInfo(timezone_name)
        self.clear_cache()
        return profile

    def get_status(self) -> dict[str, Any]:
        """Check connection health without returning the secret token."""
        self._maybe_reload_env()
        if not self.has_token():
            return {
                "connected": False,
                "reason": "missing",
                "message": "No Canvas API token configured yet.",
                "canvas_url": self.base_url,
                "timezone": self.timezone_name,
                "user": None,
                "token_configured": False,
            }
        try:
            user = self._cache_get("user_self")
            if user is None:
                user = self.verify_token()
                self._cache_set("user_self", user, ttl=120)
            return {
                "connected": True,
                "reason": "ok",
                "message": "Connected to Canvas",
                "canvas_url": self.base_url,
                "timezone": self.timezone_name,
                "user": user,
                "token_configured": True,
            }
        except CanvasAuthError as exc:
            return {
                "connected": False,
                "reason": exc.reason,
                "message": str(exc),
                "canvas_url": self.base_url,
                "timezone": self.timezone_name,
                "user": None,
                "token_configured": True,
            }
        except CanvasAPIError as exc:
            return {
                "connected": False,
                "reason": "error",
                "message": str(exc),
                "canvas_url": self.base_url,
                "timezone": self.timezone_name,
                "user": None,
                "token_configured": True,
            }

    def get_user(self) -> dict[str, Any]:
        cached = self._cache_get("user_self")
        if cached is not None:
            return cached
        user = self.verify_token()
        self._cache_set("user_self", user, ttl=120)
        return user

    def get_colors(self) -> dict[str, str]:
        cached = self._cache_get("colors")
        if cached is not None:
            return cached
        try:
            data, _ = self._get_json("/users/self/colors")
            colors = data.get("custom_colors") or {}
        except CanvasError:
            colors = {}
        self._cache_set("colors", colors, ttl=300)
        return colors

    def get_favorite_course_ids(self) -> set[int]:
        cached = self._cache_get("favorites")
        if cached is not None:
            return cached
        try:
            favs = self._get_paginated("/users/self/favorites/courses", max_pages=3)
            ids = {int(c["id"]) for c in favs if c.get("id") is not None}
        except CanvasError:
            ids = set()
        self._cache_set("favorites", ids, ttl=300)
        return ids

    def _fetch_course_teachers_with_email(self, course_id: int) -> list[dict[str, Any]]:
        """Best-effort lookup for instructor emails (may be hidden by school privacy settings)."""
        try:
            users = self._get_paginated(
                f"/courses/{course_id}/users",
                params=[("enrollment_type[]", "teacher"), ("include[]", "email")],
                max_pages=2,
            )
            return [
                {
                    "id": u.get("id"),
                    "name": u.get("name") or u.get("short_name") or "Instructor",
                    "email": u.get("email") or u.get("login_id") if ("@" in str(u.get("email") or u.get("login_id") or "")) else None,
                    "html_url": f"{self.base_url}/courses/{course_id}/users/{u.get('id')}" if u.get("id") else None,
                }
                for u in users
            ]
        except CanvasAuthError:
            # Students often lack permission to query /courses/:id/users — fail gracefully.
            return []
        except CanvasAPIError:
            return []

    def get_courses(self, include_all_states: bool = False) -> list[dict[str, Any]]:
        self._maybe_reload_env()
        cache_key = f"courses:{include_all_states}"
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached

        raw_courses = self._get_paginated(
            "/courses",
            params=[
                ("enrollment_state", "active"),
                ("include[]", "total_scores"),
                ("include[]", "term"),
                ("include[]", "course_image"),
                ("include[]", "concluded"),
                ("include[]", "teachers"),
            ],
        )
        colors = self.get_colors()
        favorites = self.get_favorite_course_ids()

        eligible = []
        for idx, c in enumerate(raw_courses):
            course_id = c.get("id")
            if course_id is None:
                continue
            workflow_state = c.get("workflow_state")
            if not include_all_states and workflow_state != "available":
                continue
            if c.get("access_restricted_by_date") and not c.get("name"):
                continue
            eligible.append((idx, c))

        # Best-effort parallel lookup of teacher emails for eligible courses.
        teacher_emails_by_course: dict[int, list[dict[str, Any]]] = {}
        if eligible:
            with ThreadPoolExecutor(max_workers=min(6, len(eligible))) as pool:
                futs = {
                    pool.submit(self._fetch_course_teachers_with_email, int(c["id"])): int(c["id"])
                    for _, c in eligible
                }
                for fut in as_completed(futs):
                    cid = futs[fut]
                    teacher_emails_by_course[cid] = fut.result()

        courses: list[dict[str, Any]] = []
        for idx, c in eligible:
            course_id = int(c["id"])
            workflow_state = c.get("workflow_state")
            scores = _extract_enrollment_scores(c)
            color = colors.get(f"course_{course_id}") or FALLBACK_COLORS[idx % len(FALLBACK_COLORS)]
            term = c.get("term") or {}

            raw_teachers = c.get("teachers") or []
            enriched = teacher_emails_by_course.get(course_id) or []
            enriched_by_id = {t.get("id"): t for t in enriched if t.get("id") is not None}

            teachers: list[dict[str, Any]] = []
            for t in raw_teachers:
                tid = t.get("id")
                match = enriched_by_id.get(tid) or {}
                teachers.append({
                    "id": tid,
                    "name": t.get("display_name") or match.get("name") or "Instructor",
                    "email": match.get("email"),
                    "html_url": t.get("html_url") or match.get("html_url"),
                })
            if not teachers and enriched:
                teachers = enriched

            primary_teacher = teachers[0] if teachers else None
            courses.append({
                "course_id": course_id,
                "name": c.get("name") or c.get("original_name") or f"Course {course_id}",
                "course_code": c.get("course_code") or f"COURSE-{course_id}",
                "term": term.get("name"),
                "term_id": term.get("id"),
                "color": color,
                "image_url": c.get("image_download_url"),
                "html_url": f"{self.base_url}/courses/{course_id}",
                "grades_url": f"{self.base_url}/courses/{course_id}/grades",
                "modules_url": f"{self.base_url}/courses/{course_id}/modules",
                "assignments_url": f"{self.base_url}/courses/{course_id}/assignments",
                "inbox_url": f"{self.base_url}/conversations#filter=type=inbox",
                "is_favorite": course_id in favorites,
                "concluded": bool(c.get("concluded")),
                "current_score": scores["current_score"],
                "current_grade": scores["current_grade"],
                "final_score": scores["final_score"],
                "final_grade": scores["final_grade"],
                "workflow_state": workflow_state,
                "teachers": teachers,
                "teacher_name": primary_teacher["name"] if primary_teacher else None,
                "teacher_email": primary_teacher.get("email") if primary_teacher else None,
            })

        courses.sort(key=lambda x: (not x["is_favorite"], x["course_code"].lower()))
        self._cache_set(cache_key, courses)
        return courses

    def _fetch_course_assignments_raw(self, course_id: int) -> list[dict[str, Any]]:
        return self._get_paginated(
            f"/courses/{course_id}/assignments",
            params=[
                ("include[]", "submission"),
                ("include[]", "all_dates"),
                ("order_by", "due_at"),
            ],
        )

    def _fetch_course_modules_raw(self, course_id: int) -> list[dict[str, Any]]:
        try:
            return self._get_paginated(
                f"/courses/{course_id}/modules",
                params=[
                    ("include[]", "items"),
                    ("include[]", "content_details"),
                ],
            )
        except CanvasAuthError:
            raise
        except CanvasAPIError:
            # Some courses disable the Modules tab (HTTP 404/403-like tab disabled).
            return []

    def _normalize_assignment(self, item: dict[str, Any], course: dict[str, Any], now_utc: datetime.datetime) -> dict[str, Any]:
        submission = item.get("submission") or {}
        due_raw = item.get("due_at")
        due_dt = _parse_iso_dt(due_raw)
        due_info = format_local_dt(due_raw, self.tz)
        unlock_info = format_local_dt(item.get("unlock_at"), self.tz)
        lock_info = format_local_dt(item.get("lock_at"), self.tz)

        workflow_state = submission.get("workflow_state")
        submitted_at = submission.get("submitted_at")
        submitted = bool(submitted_at) or workflow_state in ("submitted", "graded", "pending_review")
        score = submission.get("score")
        grade = submission.get("grade")
        missing = bool(submission.get("missing"))
        late = bool(submission.get("late"))
        excused = bool(submission.get("excused"))
        source = _classify_assignment_source(item)
        status = _compute_status(
            due_dt=due_dt,
            now_utc=now_utc,
            submitted=submitted,
            score=score,
            missing=missing,
            late=late,
            excused=excused,
            workflow_state=workflow_state,
            item_kind="assignment",
        )
        desc_html = sanitize_html(item.get("description"))
        assignment_id = item.get("id")
        return {
            "id": f"assignment:{course['course_id']}:{assignment_id}",
            "assignment_id": assignment_id,
            "quiz_id": item.get("quiz_id"),
            "discussion_id": (item.get("discussion_topic") or {}).get("id"),
            "course_id": course["course_id"],
            "course_name": course["name"],
            "course_code": course["course_code"],
            "course_color": course["color"],
            "title": item.get("name") or "Untitled assignment",
            "item_type": source.replace("_", " ").title(),
            "source": source,
            "sources": ["assignment"],
            "module_names": [],
            "due_at": due_info["iso"],
            "due_local": due_info["local_iso"],
            "due_date_local": due_info["date"],
            "due_time_local": due_info["time"],
            "due_display": due_info["display"],
            "unlock_at": unlock_info["iso"],
            "unlock_display": unlock_info["display"],
            "lock_at": lock_info["iso"],
            "lock_display": lock_info["display"],
            "points_possible": item.get("points_possible"),
            "score": score,
            "grade": grade,
            "submitted": submitted,
            "submitted_at": format_local_dt(submitted_at, self.tz)["display"] if submitted_at else None,
            "missing": missing,
            "late": late,
            "excused": excused,
            "workflow_state": workflow_state,
            "completed": bool(submitted or excused or score is not None),
            "status": status,
            "submission_types": item.get("submission_types") or [],
            "assignment_group_id": item.get("assignment_group_id"),
            "published": bool(item.get("published", True)),
            "html_url": item.get("html_url") or course["assignments_url"],
            "external_url": item.get("external_url"),
            "description_html": desc_html,
            "description_text": strip_html_text(item.get("description")),
        }

    def get_course_work(self, course_id: int | None = None) -> dict[str, Any]:
        """Fetch unified assignments + modules across active courses (or one course)."""
        cache_key = f"course_work:{course_id or 'all'}"
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached

        all_courses = self.get_courses()
        if course_id is not None:
            target_courses = [c for c in all_courses if c["course_id"] == int(course_id)]
            if not target_courses:
                target_courses = [{
                    "course_id": int(course_id),
                    "name": f"Course {course_id}",
                    "course_code": f"COURSE-{course_id}",
                    "color": FALLBACK_COLORS[0],
                    "html_url": f"{self.base_url}/courses/{course_id}",
                    "assignments_url": f"{self.base_url}/courses/{course_id}/assignments",
                    "modules_url": f"{self.base_url}/courses/{course_id}/modules",
                    "grades_url": f"{self.base_url}/courses/{course_id}/grades",
                    "current_score": None,
                    "current_grade": None,
                }]
        else:
            target_courses = all_courses

        now_utc = datetime.datetime.now(datetime.timezone.utc)
        raw_results: dict[int, tuple[list[dict[str, Any]], list[dict[str, Any]]]] = {}

        with ThreadPoolExecutor(max_workers=min(8, max(1, len(target_courses) * 2))) as pool:
            futures = {}
            for course in target_courses:
                cid = course["course_id"]
                futures[pool.submit(self._fetch_course_assignments_raw, cid)] = (cid, "assignments")
                futures[pool.submit(self._fetch_course_modules_raw, cid)] = (cid, "modules")

            temp_assign: dict[int, list[dict[str, Any]]] = {}
            temp_mod: dict[int, list[dict[str, Any]]] = {}
            for fut in as_completed(futures):
                cid, kind = futures[fut]
                result = fut.result()
                if kind == "assignments":
                    temp_assign[cid] = result
                else:
                    temp_mod[cid] = result

            for course in target_courses:
                cid = course["course_id"]
                raw_results[cid] = (temp_assign.get(cid, []), temp_mod.get(cid, []))

        unified_items: list[dict[str, Any]] = []
        modules_by_course: list[dict[str, Any]] = []

        for course in target_courses:
            cid = course["course_id"]
            raw_assignments, raw_modules = raw_results[cid]

            normalized_assignments: list[dict[str, Any]] = []
            by_assignment_id: dict[int, dict[str, Any]] = {}
            by_quiz_id: dict[int, dict[str, Any]] = {}
            by_discussion_id: dict[int, dict[str, Any]] = {}

            for a in raw_assignments:
                if a.get("published") is False:
                    continue
                norm = self._normalize_assignment(a, course, now_utc)
                normalized_assignments.append(norm)
                if norm["assignment_id"] is not None:
                    by_assignment_id[int(norm["assignment_id"])] = norm
                if norm["quiz_id"] is not None:
                    by_quiz_id[int(norm["quiz_id"])] = norm
                if norm["discussion_id"] is not None:
                    by_discussion_id[int(norm["discussion_id"])] = norm

            course_modules: list[dict[str, Any]] = []
            module_only_items: list[dict[str, Any]] = []

            for mod in raw_modules:
                mod_id = mod.get("id")
                mod_name = mod.get("name") or "Untitled module"
                mod_items_out: list[dict[str, Any]] = []

                for mi in mod.get("items") or []:
                    mi_type = mi.get("type") or "Item"
                    content_id = mi.get("content_id")
                    details = mi.get("content_details") or {}
                    completion = mi.get("completion_requirement") or {}
                    mi_completed = bool(completion.get("completed"))

                    matched: dict[str, Any] | None = None
                    if content_id is not None:
                        int_cid = int(content_id)
                        if mi_type == "Assignment":
                            matched = by_assignment_id.get(int_cid)
                        elif mi_type == "Quiz":
                            matched = by_quiz_id.get(int_cid) or by_assignment_id.get(int_cid)
                        elif mi_type == "Discussion":
                            matched = by_discussion_id.get(int_cid) or by_assignment_id.get(int_cid)

                    due_raw = details.get("due_at") or (matched["due_at"] if matched else None)
                    due_info = format_local_dt(due_raw, self.tz)
                    points = details.get("points_possible")
                    if points is None and matched:
                        points = matched["points_possible"]

                    if matched:
                        if "module" not in matched["sources"]:
                            matched["sources"].append("module")
                        if mod_name not in matched["module_names"]:
                            matched["module_names"].append(mod_name)
                        effective_completed = matched["completed"] or mi_completed
                        effective_status = matched["status"]
                    else:
                        due_dt = _parse_iso_dt(due_raw)
                        effective_completed = mi_completed
                        if mi_type == "SubHeader":
                            effective_status = "header"
                        else:
                            effective_status = _compute_status(
                                due_dt=due_dt,
                                now_utc=now_utc,
                                submitted=mi_completed,
                                score=None,
                                missing=False,
                                late=False,
                                excused=False,
                                completed=mi_completed,
                                item_kind="module",
                            )
                        # Only add non-subheader module items to the unified list
                        if mi_type != "SubHeader":
                            mapped_source = {
                                "Quiz": "quiz",
                                "Discussion": "discussion",
                                "ExternalTool": "external_tool",
                                "ExternalUrl": "external_tool",
                            }.get(mi_type, "module")
                            module_only_items.append({
                                "id": f"module:{cid}:{mod_id}:{mi.get('id')}",
                                "assignment_id": None,
                                "module_item_id": mi.get("id"),
                                "module_id": mod_id,
                                "course_id": cid,
                                "course_name": course["name"],
                                "course_code": course["course_code"],
                                "course_color": course["color"],
                                "title": mi.get("title") or f"{mi_type} item",
                                "item_type": mi_type,
                                "source": mapped_source,
                                "sources": ["module"],
                                "module_names": [mod_name],
                                "due_at": due_info["iso"],
                                "due_local": due_info["local_iso"],
                                "due_date_local": due_info["date"],
                                "due_time_local": due_info["time"],
                                "due_display": due_info["display"],
                                "unlock_at": format_local_dt(details.get("unlock_at"), self.tz)["iso"],
                                "unlock_display": format_local_dt(details.get("unlock_at"), self.tz)["display"],
                                "lock_at": format_local_dt(details.get("lock_at"), self.tz)["iso"],
                                "lock_display": format_local_dt(details.get("lock_at"), self.tz)["display"],
                                "points_possible": points,
                                "score": None,
                                "grade": None,
                                "submitted": mi_completed,
                                "submitted_at": None,
                                "missing": False,
                                "late": False,
                                "excused": False,
                                "workflow_state": None,
                                "completed": effective_completed,
                                "status": effective_status,
                                "submission_types": [mi_type],
                                "published": bool(mi.get("published", True)),
                                "html_url": mi.get("html_url") or mi.get("external_url") or course["modules_url"],
                                "external_url": mi.get("external_url"),
                                "description_html": "",
                                "description_text": f"From module: {mod_name}",
                            })

                    mod_items_out.append({
                        "id": mi.get("id"),
                        "title": mi.get("title") or "Untitled item",
                        "type": mi_type,
                        "indent": mi.get("indent", 0),
                        "content_id": content_id,
                        "matched_assignment_id": matched["id"] if matched else None,
                        "due_at": due_info["iso"],
                        "due_display": due_info["display"],
                        "due_date_local": due_info["date"],
                        "points_possible": points,
                        "score": matched["score"] if matched else None,
                        "completed": effective_completed,
                        "status": effective_status,
                        "completion_requirement": completion.get("type"),
                        "html_url": mi.get("html_url") or (matched["html_url"] if matched else course["modules_url"]),
                        "external_url": mi.get("external_url"),
                    })

                total_trackable = sum(1 for x in mod_items_out if x["type"] != "SubHeader")
                done_trackable = sum(1 for x in mod_items_out if x["type"] != "SubHeader" and x["completed"])
                course_modules.append({
                    "module_id": mod_id,
                    "name": mod_name,
                    "position": mod.get("position", 0),
                    "state": mod.get("state"),
                    "unlock_at": format_local_dt(mod.get("unlock_at"), self.tz)["display"],
                    "completed_at": format_local_dt(mod.get("completed_at"), self.tz)["display"],
                    "items_count": total_trackable,
                    "completed_count": done_trackable,
                    "items": mod_items_out,
                })

            unified_items.extend(normalized_assignments)
            unified_items.extend(module_only_items)
            modules_by_course.append({
                "course_id": cid,
                "course_name": course["name"],
                "course_code": course["course_code"],
                "color": course["color"],
                "modules_url": course["modules_url"],
                "modules": course_modules,
            })

        def sort_key(item: dict[str, Any]) -> tuple[int, str, str]:
            if item["due_at"]:
                return (0, item["due_at"], item["title"].lower())
            return (1, "9999", item["title"].lower())

        unified_items.sort(key=sort_key)

        result = {
            "courses": target_courses,
            "items": unified_items,
            "modules_by_course": modules_by_course,
            "timezone": self.timezone_name,
            "fetched_at": datetime.datetime.now(self.tz).isoformat(),
        }
        self._cache_set(cache_key, result)
        return result

    def get_calendar_events(
        self,
        start_date: str,
        end_date: str,
        context_codes: list[str] | None = None,
        types: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """Fetch real Canvas Calendar events and assignment deadlines."""
        courses = self.get_courses()
        course_map = {f"course_{c['course_id']}": c for c in courses}
        colors = self.get_colors()
        user = self.get_user()

        all_contexts = context_codes or (
            [f"user_{user['id']}"] + [f"course_{c['course_id']}" for c in courses]
        )
        event_types = types or ["event", "assignment"]

        cache_key = f"cal:{start_date}:{end_date}:{','.join(sorted(all_contexts))}:{','.join(sorted(event_types))}"
        cached = self._cache_get(cache_key)
        if cached is not None:
            return cached

        # Canvas API caps context_codes[] at 10 per call.
        chunks = [all_contexts[i : i + 10] for i in range(0, len(all_contexts), 10)] or [[]]
        tasks: list[tuple[str, list[str]]] = [
            (ev_type, chunk) for ev_type in event_types for chunk in chunks
        ]

        raw_events: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=min(6, max(1, len(tasks)))) as pool:
            futs = []
            for ev_type, chunk in tasks:
                params: list[tuple[str, str]] = [
                    ("type", ev_type),
                    ("all_events", "true"),
                    ("start_date", start_date),
                    ("end_date", end_date),
                ]
                for code in chunk:
                    params.append(("context_codes[]", code))
                futs.append(pool.submit(self._get_paginated, "/calendar_events", params))
            for fut in as_completed(futs):
                try:
                    raw_events.extend(fut.result())
                except CanvasAuthError:
                    raise
                except CanvasAPIError:
                    pass

        seen: set[tuple[str, Any]] = set()
        events: list[dict[str, Any]] = []
        now_utc = datetime.datetime.now(datetime.timezone.utc)

        for ev in raw_events:
            ev_type = ev.get("type") or ("assignment" if ev.get("assignment") else "event")
            key = (ev_type, ev.get("id"))
            if key in seen:
                continue
            seen.add(key)

            ctx = ev.get("context_code") or ""
            course = course_map.get(ctx)
            color = colors.get(ctx) or (course["color"] if course else "#64748b")
            all_day = bool(ev.get("all_day"))
            all_day_date = ev.get("all_day_date")
            start_info = format_local_dt(ev.get("start_at"), self.tz, all_day=all_day, all_day_date=all_day_date)
            end_info = format_local_dt(ev.get("end_at"), self.tz, all_day=all_day, all_day_date=all_day_date)

            assign = ev.get("assignment") or {}
            sub = assign.get("submission") or {}
            submitted = bool(sub.get("submitted_at")) or sub.get("workflow_state") in ("submitted", "graded")
            score = sub.get("score")
            status = None
            if ev_type == "assignment":
                status = _compute_status(
                    due_dt=_parse_iso_dt(ev.get("start_at") or assign.get("due_at")),
                    now_utc=now_utc,
                    submitted=submitted,
                    score=score,
                    missing=bool(sub.get("missing")),
                    late=bool(sub.get("late")),
                    excused=bool(sub.get("excused")),
                    workflow_state=sub.get("workflow_state"),
                )

            events.append({
                "id": f"{ev_type}:{ev.get('id')}",
                "raw_id": ev.get("id"),
                "type": ev_type,
                "title": ev.get("title") or "Untitled event",
                "context_code": ctx,
                "context_name": ev.get("context_name") or (course["course_code"] if course else "Personal"),
                "course_id": _extract_course_code_from_context(ctx),
                "course_code": course["course_code"] if course else "Personal",
                "course_name": course["name"] if course else "Personal Calendar",
                "color": color,
                "all_day": all_day,
                "date": start_info["date"],
                "start_at": start_info["iso"],
                "start_time": start_info["time"],
                "start_display": start_info["display"],
                "end_at": end_info["iso"],
                "end_time": end_info["time"],
                "location_name": ev.get("location_name"),
                "location_address": ev.get("location_address"),
                "html_url": ev.get("html_url") or assign.get("html_url"),
                "description_html": sanitize_html(ev.get("description") or assign.get("description")),
                "description_text": strip_html_text(ev.get("description") or assign.get("description")),
                "points_possible": assign.get("points_possible"),
                "score": score,
                "submitted": submitted if ev_type == "assignment" else None,
                "status": status,
            })

        events.sort(key=lambda e: (e["date"] or "9999", e["start_at"] or "", e["title"].lower()))
        self._cache_set(cache_key, events)
        return events

    def get_overview(self) -> dict[str, Any]:
        """Build the Dashboard overview payload."""
        return self.build_overview_from_work(self.get_course_work())

    def get_course_syllabus_and_groups(self, course_id: int) -> dict[str, Any]:
        """Pull official Canvas assignment group weights and syllabus_body (best-effort)."""
        self._maybe_reload_env()
        weighted = None
        syllabus_html = ""
        syllabus_text = ""
        course_name = f"Course {course_id}"
        try:
            c_data, _ = self._get_json(f"/courses/{course_id}", params={"include[]": "syllabus_body"})
            course_name = c_data.get("name") or course_name
            syllabus_html = sanitize_html(c_data.get("syllabus_body"))
            weighted = c_data.get("apply_assignment_group_weights")
            parts = re.split(r"<(?:br\b[^>]*|/(?:p|div|li|tr|h[1-6]))>", syllabus_html, flags=re.I)
            syllabus_text = "\n".join(strip_html_text(part, max_len=45000) for part in parts).strip()[:45000]
        except CanvasAuthError:
            raise
        except CanvasAPIError:
            pass

        groups: list[dict[str, Any]] = []
        try:
            raw_groups = self._get_paginated(f"/courses/{course_id}/assignment_groups", max_pages=3)
            for g in raw_groups:
                w = g.get("group_weight")
                if weighted is not False and w is not None and float(w) > 0:
                    groups.append({
                        "category": g.get("name") or "Group",
                        "weight_pct": float(w),
                        "source": "canvas",
                    })
        except CanvasAuthError:
            raise
        except CanvasAPIError:
            pass

        return {
            "course_id": int(course_id),
            "course_name": course_name,
            "syllabus_html": syllabus_html,
            "syllabus_text": syllabus_text,
            "canvas_weights": groups,
        }

    def get_grades(self, work: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        """Return course grade breakdowns suitable for What-If calculation."""
        work = work or self.get_course_work()
        by_course: list[dict[str, Any]] = []
        for c in work["courses"]:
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
                for it in work["items"]
                if it["course_id"] == cid and it["points_possible"] is not None and it["points_possible"] > 0
            ]
            earned = sum(r["score"] for r in rows if r["score"] is not None)
            possible = sum(r["points_possible"] for r in rows if r["score"] is not None)
            by_course.append({
                "course_id": cid,
                "course_name": c["name"],
                "course_code": c["course_code"],
                "color": c["color"],
                "current_score": c["current_score"],
                "current_grade": c["current_grade"],
                "grades_url": c["grades_url"],
                "html_url": c["html_url"],
                "inbox_url": c.get("inbox_url"),
                "teachers": c.get("teachers") or [],
                "teacher_name": c.get("teacher_name"),
                "teacher_email": c.get("teacher_email"),
                "earned_points": round(earned, 2),
                "graded_possible": round(possible, 2),
                "items": rows,
            })
        return by_course

    def build_overview_from_work(self, work: dict[str, Any]) -> dict[str, Any]:
        """Build the Dashboard overview payload from an already-fetched course_work dict."""
        courses = work["courses"]
        items = work["items"]
        week_start, week_end = current_week_bounds(self.tz)
        today = datetime.datetime.now(self.tz).date()
        in_7_days = today + datetime.timedelta(days=7)
        in_14_days = today + datetime.timedelta(days=14)

        def parse_date(s: str | None) -> datetime.date | None:
            if not s:
                return None
            try:
                return datetime.date.fromisoformat(s)
            except ValueError:
                return None

        due_this_week = []
        due_next_7 = []
        upcoming_14 = []
        overdue_missing = []
        recent_graded = []

        for item in items:
            d = parse_date(item["due_date_local"])
            if item["status"] in ("missing", "overdue"):
                overdue_missing.append(item)
            if d and week_start <= d <= week_end:
                due_this_week.append(item)
            if d and today <= d <= in_7_days and not item["completed"]:
                due_next_7.append(item)
            if d and today <= d <= in_14_days:
                upcoming_14.append(item)
            if item["status"] == "graded" and item["score"] is not None:
                recent_graded.append(item)

        recent_graded.sort(key=lambda x: x["due_at"] or "", reverse=True)
        scored_courses = [c["current_score"] for c in courses if c.get("current_score") is not None]
        avg_score = round(sum(scored_courses) / len(scored_courses), 2) if scored_courses else None

        course_cards = []
        for c in courses:
            cid = c["course_id"]
            c_items = [x for x in items if x["course_id"] == cid]
            next_item = next(
                (x for x in c_items if x["due_date_local"] and not x["completed"] and x["status"] not in ("overdue", "missing")),
                None,
            )
            missing_count = sum(1 for x in c_items if x["status"] in ("missing", "overdue"))
            course_cards.append({
                **c,
                "next_due": next_item,
                "total_items": len(c_items),
                "missing_count": missing_count,
                "module_count": sum(
                    len(mc["modules"])
                    for mc in work["modules_by_course"]
                    if mc["course_id"] == cid
                ),
            })

        return {
            "user": self.get_user(),
            "demo": False,
            "timezone": self.timezone_name,
            "week_start": week_start.isoformat(),
            "week_end": week_end.isoformat(),
            "today": today.isoformat(),
            "stats": {
                "active_courses": len(courses),
                "due_this_week": len(due_this_week),
                "due_this_week_remaining": sum(1 for x in due_this_week if not x["completed"]),
                "due_next_7_days": len(due_next_7),
                "overdue_missing": len(overdue_missing),
                "average_score": avg_score,
                "total_items": len(items),
            },
            "courses": course_cards,
            "due_this_week": due_this_week,
            "overdue_missing": overdue_missing[:20],
            "upcoming": upcoming_14[:20],
            "recent_graded": recent_graded[:8],
            "fetched_at": work["fetched_at"],
        }

    def get_bootstrap(self, start_date: str, end_date: str) -> dict[str, Any]:
        """Preload overview, assignments, modules, grades, and initial calendar in one pass."""
        self._maybe_reload_env()
        work = self.get_course_work()
        user = self.get_user()
        events = self.get_calendar_events(start_date=start_date, end_date=end_date)
        return {
            "demo": False,
            "timezone": self.timezone_name,
            "overview": self.build_overview_from_work(work),
            "courses": work["courses"],
            "assignments": {
                "demo": False,
                "timezone": work["timezone"],
                "count": len(work["items"]),
                "total_unfiltered": len(work["items"]),
                "courses": work["courses"],
                "items": work["items"],
                "fetched_at": work["fetched_at"],
            },
            "modules": {
                "demo": False,
                "courses": work["courses"],
                "modules_by_course": work["modules_by_course"],
                "fetched_at": work["fetched_at"],
            },
            "calendar": {
                "demo": False,
                "start": start_date,
                "end": end_date,
                "timezone": self.timezone_name,
                "courses": work["courses"],
                "user_context": f"user_{user['id']}",
                "events": events,
            },
            "grades": {
                "demo": False,
                "courses": self.get_grades(work),
            },
        }
