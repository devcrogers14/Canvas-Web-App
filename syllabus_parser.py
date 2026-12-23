"""Syllabus reader & structured analyzer (PDF via Gemini, DOCX/TXT/HTML via stdlib + AI/heuristic)."""

from __future__ import annotations

import base64
from storage import write_json
import io
import json
import os
import re
import zipfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

import httpx

from canvas_client import ENV_PATH, load_dotenv_file, strip_html_text

DATA_DIR = Path(__file__).resolve().parent / "data"
SYLLABI_FILE = DATA_DIR / "syllabi.json"


def load_syllabi() -> dict[str, Any]:
    try:
        return json.loads(SYLLABI_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_syllabi(data: dict[str, Any]) -> None:
    write_json(SYLLABI_FILE, data)


def extract_text_from_docx(raw_bytes: bytes) -> str:
    """Extract plain text from a .docx file using only Python stdlib."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        if "word/document.xml" not in zf.namelist():
            return ""
        xml_bytes = zf.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    paragraphs = []
    for p in root.findall(".//w:p", ns):
        texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
        if texts:
            paragraphs.append("".join(texts))
    return "\n".join(paragraphs)


def extract_text_from_upload(filename: str, raw_bytes: bytes) -> tuple[str, bool]:
    """Return (extracted_text, is_pdf_binary)."""
    ext = Path(filename or "").suffix.lower()
    if ext == ".pdf":
        return "", True
    if ext == ".docx":
        try:
            return extract_text_from_docx(raw_bytes), False
        except Exception:
            return "", False
    if ext in (".html", ".htm"):
        text = raw_bytes.decode("utf-8", errors="replace")
        return strip_html_text(text, max_len=60000), False
    # Default: txt, md, etc.
    return raw_bytes.decode("utf-8", errors="replace"), False


def _heuristic_analyze(text: str, filename: str = "") -> dict[str, Any]:
    """Fallback regex/keyword analyzer when no AI API key is configured."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    weights: list[dict[str, Any]] = []
    seen_cats: set[str] = set()

    # Look for "Category: 20%" or "Exams 35%"
    weight_re = re.compile(
        r"([A-Za-z][A-Za-z0-9 /&\-]{2,32}?)\s*[:\-–—]?\s*(\d{1,3}(?:\.\d+)?)\s*%",
    )
    weight_keywords = ("exam", "midterm", "final", "quiz", "homework", "hw", "lab", "project", "assignment", "participation", "attendance", "discussion", "paper", "essay", "presentation", "reading")
    for ln in lines:
        for m in weight_re.finditer(ln):
            cat = m.group(1).strip(" :-–—•*")
            pct = float(m.group(2))
            if 0 < pct <= 100 and any(k in cat.lower() for k in weight_keywords):
                key = cat.lower()
                if key not in seen_cats:
                    seen_cats.add(key)
                    weights.append({"category": cat, "weight_pct": pct, "source": "syllabus"})

    # Attendance verdict heuristic
    lower = text.lower()
    att_weight = next((w["weight_pct"] for w in weights if "attend" in w["category"].lower() or "particip" in w["category"].lower()), None)
    free_abs = None
    m_abs = re.search(r"(\d+)\s+(?:unexcused\s+|free\s+|allowed\s+)?absences?\s+(?:allowed|permitted|without penalty|per semester|may be missed)?", lower)
    if m_abs:
        val = int(m_abs.group(1))
        if 0 <= val <= 15:
            free_abs = val

    must_signals = ("mandatory attendance", "attendance is mandatory", "attendance is compulsory", "attendance is required", "required to attend", "pop quiz", "in-class quiz", "iclicker", "clicker", "drop your grade", "automatic f", "fail the course", "sign-in sheet", "taken every class")
    flex_signals = ( "attendance is not required", "not mandatory", "optional attendance", "no attendance")

    if any(s in lower for s in flex_signals) and not att_weight and not any(s in lower for s in must_signals):
        verdict = "optional"
        explanation = "Syllabus indicates attendance is optional or not required."
    elif (att_weight and att_weight >= 25) or any(s in lower for s in must_signals):
        verdict = "must_go"
        parts = []
        if att_weight:
            parts.append(f"Attendance/participation is {att_weight:g}% of your grade.")
        if free_abs is not None:
            parts.append(f"{free_abs} absence{'s' if free_abs != 1 else ''} mentioned.")
        if not parts:
            parts.append("Mandatory attendance or graded in-class checks detected in syllabus.")
        explanation = " ".join(parts)
    elif att_weight or free_abs is not None or "attendance" in lower:
        verdict = "flexible"
        parts = ["Attendance is mentioned"]
        if att_weight:
            parts.append(f"({att_weight:g}% weight)")
        if free_abs is not None:
            parts.append(f"with ~{free_abs} absence{'s' if free_abs != 1 else ''} noted")
        explanation = " ".join(parts) + ". Check exact wording before skipping."
    else:
        verdict = "flexible"
        explanation = "No strict attendance penalty detected. Double-check the full syllabus for pop quizzes or participation."

    # Schedule extraction (e.g., "Mon/Wed 10:00 AM - 11:15 AM" or "TR 1:50-3:05pm")
    days_found: list[str] = []
    start_time = None
    end_time = None
    location = None
    day_map = [
        (r"\bmon(?:day)?s?\b", "Mon"),
        (r"\btue(?:s(?:day)?)?s?\b", "Tue"),
        (r"\bwed(?:nesday)?s?\b", "Wed"),
        (r"\bthu(?:r(?:s(?:day)?)?)?s?\b", "Thu"),
        (r"\bfri(?:day)?s?\b", "Fri"),
    ]
    time_range_re = re.compile(r"\b(\d{1,2}:?[0-5]\d\s*(?:am|pm)?)\s*(?:[-–—]|to)\s*(\d{1,2}:?[0-5]\d\s*(?:am|pm)?)\b", re.I)
    def minutes(value):
        digits = re.sub(r"\D", "", value)
        hour, minute = int(digits[:-2]), int(digits[-2:])
        if hour > 23:
            return None
        if value.lower().endswith(("am","pm")):
            hour = hour % 12 + (12 if value.lower().endswith("pm") else 0)
        return hour * 60 + minute

    def display(n):
        return f"{n//60%12 or 12}:{n%60:02} {'PM' if n>=720 else 'AM'}"

    for ln in lines[:100]:
        if re.search(r"office hours|tutoring|drop.in hours", ln, re.I):
            continue
        tm = time_range_re.search(ln)
        if not tm:
            continue
        start, end = map(minutes, tm.groups())
        if start is None or end is None:
            continue
        if not tm.group(1).lower().endswith(("am","pm")) and end-start>720:
            start+=720
        if not 0 < end-start <= 480:
            continue
        days = [label for pat,label in day_map if re.search(pat, ln, re.I)]
        compact = re.search(r"\b(?:Tu|Th|[MTWRF])(?:[ /,]*(?:Tu|Th|[MTWRF]))*\b", ln)
        if compact:
            labels={"M":"Mon","T":"Tue","Tu":"Tue","W":"Wed","R":"Thu","Th":"Thu","F":"Fri"}
            days.extend(labels[x] for x in re.findall(r"Tu|Th|[MTWRF]",compact.group()))
        if days:
            days_found=[d for _,d in day_map if d in days]
            start_time,end_time=display(start),display(end)
            break

    # Location hint
    for ln in lines[:50]:
        if re.search(r"\b(room|hall|bldg|building|auditorium|wishnick|stuart|rettaliata|perlstein|siegel|hermann)\b", ln, re.I) and len(ln) < 90:
            location = ln
            break

    # Instructor email
    m_email = re.search(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.(?:edu|org|com)", text)
    instructor_email = m_email.group(0) if m_email else None

    # Late policy snippet
    late_policy = None
    for ln in lines:
        if "late" in ln.lower() and len(ln) > 15 and len(ln) < 220:
            late_policy = ln
            break

    return {
        "mode": "heuristic",
        "filename": filename,
        "summary": "Parsed with built-in syllabus analyzer. Add a Gemini API key in Settings for PDF reading and deeper analysis." if not filename.lower().endswith(".pdf") else "Add a Gemini API key in Settings to extract text from PDF syllabi automatically.",
        "attendance": {
            "verdict": verdict,
            "attendance_weight_pct": att_weight,
            "free_absences": free_abs,
            "explanation": explanation,
        },
        "weights": weights[:12],
        "schedule": {
            "days": days_found,
            "start_time": start_time,
            "end_time": end_time,
            "location": location,
        },
        "late_policy": late_policy,
        "instructor_email": instructor_email,
        "key_dates": [],
    }


async def analyze_syllabus(
    *,
    filename: str = "",
    text: str = "",
    raw_bytes: bytes | None = None,
    course_name: str = "",
) -> dict[str, Any]:
    """Analyze a syllabus using Gemini (preferred, supports PDF natively) or heuristic fallback."""
    load_dotenv_file(ENV_PATH, override=False)
    is_pdf = False
    extracted_text = text.strip()
    if raw_bytes is not None:
        file_text, is_pdf = extract_text_from_upload(filename, raw_bytes)
        if file_text:
            extracted_text = (extracted_text + "\n\n" + file_text).strip() if extracted_text else file_text

    gemini_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    raw_model = (os.getenv("AI_MODEL") or "").strip()
    preferred_model = raw_model if (raw_model and raw_model != "gemini-2.5-flash" and (os.getenv("AI_PROVIDER") or "").strip().lower() == "gemini") else "gemini-3.5-flash-lite"
    gemini_candidates = [preferred_model] + [m for m in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-flash-lite-latest") if m != preferred_model]

    if gemini_key and (extracted_text or (is_pdf and raw_bytes)):
        prompt = (
            f"Analyze this college course syllabus for '{course_name or filename}'. "
            "Extract accurate structured JSON with ONLY these keys:\n"
            "{\n"
            '  "summary": "1-2 sentence overview of the course workload and grading",\n'
            '  "attendance": {\n'
            '    "verdict": "must_go" | "flexible" | "optional",\n'
            '    "attendance_weight_pct": number or null,\n'
            '    "free_absences": number or null,\n'
            '    "explanation": "Concise 1-2 sentence advice on whether the student has to go or can safely skip a day"\n'
            "  },\n"
            '  "weights": [{"category": string, "weight_pct": number}],\n'
            '  "schedule": {\n'
            '    "days": ["Mon"|"Tue"|"Wed"|"Thu"|"Fri"|"Sat"|"Sun"],\n'
            '    "start_time": "10:00 AM" or null,\n'
            '    "end_time": "11:15 AM" or null,\n'
            '    "location": string or null\n'
            "  },\n"
            '  "late_policy": string or null,\n'
            '  "instructor_email": string or null,\n'
            '  "key_dates": [{"title": string, "date": "YYYY-MM-DD or short text"}]\n'
            "}\n"
            "Rules: verdict='must_go' if attendance is mandatory or attendance/participation is graded >= 25%, or there are strict automatic-fail absence rules / mandatory daily pop quizzes. "
            "verdict='optional' if lectures are recorded and attendance isn't required/graded. Otherwise 'flexible'. "
            "If information is not in the syllabus, return null or empty array. Raw JSON only."
        )
        parts: list[dict[str, Any]] = [{"text": prompt}]
        if is_pdf and raw_bytes:
            # Cap inline PDF size defensively (~12 MB)
            if len(raw_bytes) <= 12 * 1024 * 1024:
                parts.append({
                    "inlineData": {
                        "mimeType": "application/pdf",
                        "data": base64.b64encode(raw_bytes).decode("ascii"),
                    }
                })
        if extracted_text:
            parts.append({"text": f"\n\nSYLLABUS CONTENT:\n{extracted_text[:45000]}"})

        try:
            last_err = ""
            raw_json = ""
            used_model = gemini_candidates[0]
            async with httpx.AsyncClient(timeout=45.0) as http:
                for cand in gemini_candidates:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{cand}:generateContent"
                    resp = await http.post(
                        url,
                        params={"key": gemini_key},
                        json={
                            "contents": [{"role": "user", "parts": parts}],
                            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.2},
                        },
                    )
                    if resp.status_code == 200:
                        data = resp.json()
                        raw_json = data["candidates"][0]["content"]["parts"][0]["text"]
                        used_model = cand
                        break
                    last_err = f"{cand}: HTTP {resp.status_code}"
                    if resp.status_code not in (404, 429, 500, 503):
                        raise RuntimeError(last_err)
                if not raw_json:
                    raise RuntimeError(last_err or "Gemini unavailable")
                parsed = json.loads(raw_json)
                weights = [
                    {"category": str(w.get("category") or "Category"), "weight_pct": float(w["weight_pct"]), "source": "syllabus"}
                    for w in (parsed.get("weights") or [])
                    if isinstance(w, dict) and w.get("weight_pct") is not None
                ]
                return {
                    "mode": "ai",
                    "model": used_model,
                    "filename": filename,
                    "summary": str(parsed.get("summary") or ""),
                    "attendance": parsed.get("attendance") or {"verdict": "flexible", "explanation": "No clear attendance policy found."},
                    "weights": weights,
                    "schedule": parsed.get("schedule") or {"days": [], "start_time": None, "end_time": None, "location": None},
                    "late_policy": parsed.get("late_policy"),
                    "instructor_email": parsed.get("instructor_email"),
                    "key_dates": parsed.get("key_dates") or [],
                }
        except Exception as exc:
            fb = _heuristic_analyze(extracted_text, filename)
            fb["warning"] = f"AI parsing failed ({exc}); used built-in analyzer instead."
            return fb

    return _heuristic_analyze(extracted_text, filename)
