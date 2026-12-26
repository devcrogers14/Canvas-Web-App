/* Canvas Workspace Frontend — Zero-dependency vanilla JS with full preload & tactile UI */

function readPreference(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    if (value && typeof value === "object" && Array.isArray(value) === Array.isArray(fallback)) {
      return value;
    }
  } catch {
    // One corrupted preference should not prevent the dashboard from loading.
  }
  return fallback;
}

  const savedAssignFilters = readPreference("canvas_assign_filters", {});
  const savedCalPrefs = readPreference("canvas_cal_prefs", {});
  const savedLastView = localStorage.getItem("canvas_last_view") || "overview";

  const state = {
  view: ["overview", "assignments", "modules", "calendar", "grades", "syllabus", "external", "knowledge"].includes(savedLastView) ? savedLastView : "overview",
  demo: false,
  bootstrapped: false,
  status: null,
  aiConfig: { configured: false, provider: "gemini", model: "gemini-3.5-flash-lite" },
  lastNextSteps: null,
  chatHistory: [], // [{ role: "user"|"assistant", content, html?, meta? }]
  aiSpeakReplies: localStorage.getItem("canvas_ai_speak") === "1",
  aiListening: false,
  speechRec: null,
  search: "",
  overview: null,
  assignments: null,
  modules: null,
  calendar: null,
  calendarCache: new Map(), // `${demo}:${start}:${end}` -> calendar payload
  grades: null,
  syllabi: {},
  external: null,
  openSyllabusPaste: null,
  calShowSchedule: localStorage.getItem("canvas_cal_show_schedule") !== "0",
  assignFilters: {
    course: savedAssignFilters.course || "all",
    source: savedAssignFilters.source || "all",
    status: savedAssignFilters.status || "all",
    range: savedAssignFilters.range || "all",
    sort: savedAssignFilters.sort || "due",
    group: savedAssignFilters.group || "none",
    hideSubmitted: localStorage.getItem("canvas_hide_submitted") === "1",
  },
  extDraft: {},
  extFilters: {
    sort: "due",
    category: "all",
    status: "all",
    hideDone: localStorage.getItem("canvas_ext_hide_done") === "1",
  },
  expandedOverviewCourses: new Set(readPreference("canvas_expanded_ov_courses", [])),
  collapsedGradeCourses: new Set(readPreference("canvas_collapsed_grade_courses", [])),
  selectedModuleCourse: Number(localStorage.getItem("canvas_selected_mod_course")) || null,
  collapsedModules: new Set(readPreference("canvas_collapsed_modules", [])),
  calMode: ["month", "week", "agenda"].includes(savedCalPrefs.mode) ? savedCalPrefs.mode : (window.innerWidth <= 600 ? "agenda" : "month"),
  calAnchor: new Date(),
  calHiddenContexts: new Set(Array.isArray(savedCalPrefs.hiddenContexts) ? savedCalPrefs.hiddenContexts : []),
  calShowEvents: savedCalPrefs.showEvents !== false,
  calShowAssignments: savedCalPrefs.showAssignments !== false,
  calHideSubmitted: localStorage.getItem("canvas_cal_hide_submitted") === "1",
  calSidebarCollapsed: localStorage.getItem("canvas_cal_sidebar_collapsed") === "1",
  sidebarCollapsed: localStorage.getItem("canvas_sidebar_collapsed") === "1",
  addedModuleIds: new Set(readPreference("canvas_added_module_ids", [])),
  dismissedModuleIds: new Set(readPreference("canvas_dismissed_module_ids", [])),
  ignoredUpNextIds: new Set(readPreference("canvas_ignored_upnext_ids", [])),
  suggestionsCollapsed: localStorage.getItem("canvas_suggestions_collapsed") === "1",
  ignoredExpanded: false,
  savedTeacherEmails: readPreference("canvas_teacher_emails", {}),
  courseCredits: readPreference("canvas_course_credits", {}),
  courseOrder: readPreference("canvas_course_order", []),
  hiddenCourseIds: new Set(readPreference("canvas_hidden_courses", []).map(String)),
  activeEmailCourse: null,
  showAllSuggestions: false,
  suggestionCourse: "all",
  whatIfScores: {},
  showReplaceToken: false,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  el.style.animation = "none";
  void el.offsetWidth;
  el.style.animation = "";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2800);
}

/* Global tactile ripple effect on buttons/pills/nav items */
document.addEventListener("pointerdown", (e) => {
  const target = e.target.closest(".btn, .nav-item, .pill-btn, .icon-btn, .connection-card");
  if (!target || target.disabled) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const dot = document.createElement("span");
  dot.className = "ripple-dot";
  dot.style.width = dot.style.height = `${size}px`;
  dot.style.left = `${e.clientX - rect.left - size / 2}px`;
  dot.style.top = `${e.clientY - rect.top - size / 2}px`;
  target.appendChild(dot);
  dot.addEventListener("animationend", () => dot.remove());
});

function statusLabel(status) {
  return {
    graded: "Graded",
    submitted: "Submitted",
    late: "Submitted Late",
    missing: "Missing",
    overdue: "Overdue",
    due_soon: "Due Soon",
    upcoming: "Upcoming",
    no_due_date: "No Due Date",
    excused: "Excused",
  }[status] || status || "";
}

/* Option B · Soft Duotone minimalist SVG icon set */
const ICONS = {
  assignment: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" fill="currentColor" fill-opacity="0.18"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>`,
  quiz: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity="0.18"/><path d="M9.5 9.5a2.5 2.5 0 0 1 5 0c0 1.8-2.5 2.2-2.5 3.5"/><circle cx="12" cy="17" r="0.7" fill="currentColor"/></svg>`,
  discussion: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="currentColor" fill-opacity="0.18"/></svg>`,
  external: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="14" height="14" rx="2" fill="currentColor" fill-opacity="0.18"/><path d="M14 4h6v6M10 14L20 4"/></svg>`,
  page: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" fill="currentColor" fill-opacity="0.16"/><polyline points="13 2 13 9 20 9"/></svg>`,
  file: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,
  default: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="currentColor" fill-opacity="0.18"/></svg>`,
  mail: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" fill="currentColor" fill-opacity="0.15"/><path d="M3 7l9 6 9-6"/></svg>`,
  calendar: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2" fill="currentColor" fill-opacity="0.18"/><line x1="8" y1="3" x2="8" y2="7"/><line x1="16" y1="3" x2="16" y2="7"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  pin: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" fill="currentColor" fill-opacity="0.18"/><circle cx="12" cy="10" r="3"/></svg>`,
  sparkle: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/></svg>`,
  grip: `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="5" r="1.6"/><circle cx="15" cy="5" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="19" r="1.6"/><circle cx="15" cy="19" r="1.6"/></svg>`,
  chevron: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
  check: `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
};

function uiIcon(name, extraClass = "") {
  return `<span class="ui-icon ${extraClass}" aria-hidden="true">${ICONS[name] || ICONS.default}</span>`;
}

function itemIcon(type) {
  const t = String(type || "").toLowerCase();
  if (t.includes("quiz")) return uiIcon("quiz", "ui-icon-quiz");
  if (t.includes("discuss")) return uiIcon("discussion", "ui-icon-discussion");
  if (t.includes("external")) return uiIcon("external", "ui-icon-external");
  if (t.includes("page")) return uiIcon("page", "ui-icon-page");
  if (t.includes("file")) return uiIcon("file", "ui-icon-file");
  if (t.includes("assign")) return uiIcon("assignment", "ui-icon-assign");
  return uiIcon("default");
}

function extCategoryClass(cat) {
  const c = String(cat || "").toLowerCase();
  if (c.includes("intern")) return "badge-internship";
  if (c.includes("scholar")) return "badge-scholarship";
  if (c.includes("school")) return "badge-school";
  return "badge-neutral";
}

function courseLabel(c) {
  const name = String(c?.course_name || c?.name || "").trim();
  const code = String(c?.course_code || "").trim();
  if (name) return name;
  return code || "Course";
}

function persistCoursePrefs() {
  localStorage.setItem("canvas_course_order", JSON.stringify(state.courseOrder));
  localStorage.setItem("canvas_hidden_courses", JSON.stringify(Array.from(state.hiddenCourseIds)));
}

function sortCoursesByUserOrder(courses) {
  const list = [...(courses || [])];
  if (!state.courseOrder.length) return list;
  const idxMap = new Map(state.courseOrder.map((id, idx) => [String(id), idx]));
  list.sort((a, b) => {
    const ia = idxMap.has(String(a.course_id)) ? idxMap.get(String(a.course_id)) : 9999;
    const ib = idxMap.has(String(b.course_id)) ? idxMap.get(String(b.course_id)) : 9999;
    return ia - ib;
  });
  return list;
}

function visibleOrderedCourses(courses) {
  return sortCoursesByUserOrder(courses).filter((c) => !state.hiddenCourseIds.has(String(c.course_id)));
}

function moveCourseRelative(sourceId, targetId, allCourses) {
  const sId = String(sourceId);
  const tId = String(targetId);
  if (!sId || !tId || sId === tId) return;
  const ids = sortCoursesByUserOrder(allCourses).map((c) => String(c.course_id));
  const from = ids.indexOf(sId);
  const to = ids.indexOf(tId);
  if (from === -1 || to === -1) return;
  ids.splice(from, 1);
  ids.splice(to, 0, sId);
  state.courseOrder = ids;
  persistCoursePrefs();
}

function moveCourseStep(courseId, delta, allCourses) {
  const id = String(courseId);
  const ids = sortCoursesByUserOrder(allCourses).map((c) => String(c.course_id));
  const idx = ids.indexOf(id);
  const nextIdx = idx + delta;
  if (idx === -1 || nextIdx < 0 || nextIdx >= ids.length) return;
  [ids[idx], ids[nextIdx]] = [ids[nextIdx], ids[idx]];
  state.courseOrder = ids;
  persistCoursePrefs();
}

function sourceBadge(item) {
  const sources = item.sources || [item.source];
  if (sources.includes("assignment") && sources.includes("module")) {
    return `<span class="source-tag">Assignment + Module</span>`;
  }
  if (sources.includes("module") && !sources.includes("assignment")) {
    return `<span class="source-tag">Module · ${esc(item.item_type || "Item")}</span>`;
  }
  return `<span class="source-tag">${esc(item.item_type || "Assignment")}</span>`;
}

function attendanceBadgeHtml(courseId) {
  const {verdict:v,label,explanation:tip}=attendanceFor(courseId);
  if(!v) return "";
  return `<span class="badge badge-verdict-${esc(v)}" title="${esc(tip)}">${label}</span>`;
}

function getTeacherEmail(c) {
  const saved = state.savedTeacherEmails[String(c?.course_id)];
  return saved || c?.teacher_email || (c?.teachers?.[0]?.email) || "";
}

function teacherHtml(c) {
  const name = c.teacher_name || (c.teachers?.[0]?.name);
  const email = getTeacherEmail(c);
  if (!name && !email) return "";
  const label = email
    ? `<a href="mailto:${esc(email)}?subject=${encodeURIComponent(courseLabel(c))}" class="teacher-email" onclick="event.stopPropagation()">${esc(email)}</a>`
    : `<span style="color:var(--text-muted)">${esc(name ? "Click Email to add address" : "")}</span>`;
  return `<div class="teacher-line"><span>${esc(name || "Instructor")}</span>${email ? label : ""}</div>`;
}

function emailTeacherBtn(c) {
  const email = getTeacherEmail(c);
  const payload = esc(JSON.stringify({
    course_id: c.course_id,
    course_name: courseLabel(c),
    teacher_name: c.teacher_name || (c.teachers?.[0]?.name) || "Instructor",
    inbox_url: c.inbox_url || c.html_url || "https://iit.instructure.com/conversations#filter=type=inbox",
  }));
  return `<button type="button" class="btn btn-sm btn-ghost" data-email-teacher="${payload}" title="${email ? `Email ${esc(email)}` : "Email instructor"}">${uiIcon("mail")}<span>Email</span></button>`;
}

function fmtDateYMD(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function parseLocalYMD(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function friendlyDate(ymd) {
  if (!ymd) return "No due date";
  const d = parseLocalYMD(ymd);
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diff = Math.round((d - t0) / 86400000);
  const base = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (diff === 0) return `Today · ${base}`;
  if (diff === 1) return `Tomorrow · ${base}`;
  if (diff === -1) return `Yesterday · ${base}`;
  return base;
}

function shortDate(ymd) {
  if (!ymd) return "";
  return parseLocalYMD(ymd).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function roundScore(val) {
  if (val === null || val === undefined || val === "") return "";
  const n = Number(val);
  if (Number.isNaN(n)) return String(val);
  return String(Math.round(n * 100) / 100);
}

function letterToGpa(letter, score) {
  const g = String(letter || "").trim().toUpperCase();
  const map = {
    "A+": 4.0, "A": 4.0, "A-": 3.7,
    "B+": 3.3, "B": 3.0, "B-": 2.7,
    "C+": 2.3, "C": 2.0, "C-": 1.7,
    "D+": 1.3, "D": 1.0, "D-": 0.7,
    "F": 0.0, "E": 0.0,
  };
  if (g in map) return map[g];
  if (score !== null && score !== undefined && !Number.isNaN(Number(score))) {
    const s = Number(score);
    if (s >= 90) return 4.0;
    if (s >= 80) return 3.0;
    if (s >= 70) return 2.0;
    if (s >= 60) return 1.0;
    return 0.0;
  }
  return null;
}

function defaultCourseCredits(c) {
  const key = String(c?.course_id);
  if (Object.prototype.hasOwnProperty.call(state.courseCredits, key)) {
    return Number(state.courseCredits[key]);
  }
  const label = courseLabel(c).toLowerCase();
  // Exclude non-credit orientation/safety trainings by default (editable in Grades & What-If)
  if (label.includes("orientation") || label.includes("evacuation") || label.includes("fire safety") || label.includes("training")) {
    return 0;
  }
  return 3;
}

function computeGpa(courses, useWhatIf = false) {
  let qualityPoints = 0;
  let totalCredits = 0;
  let counted = 0;
  for (const c of courses || []) {
    const credits = defaultCourseCredits(c);
    if (credits <= 0) continue;
    let score = c.current_score;
    let letter = c.current_grade;
    if (useWhatIf && Array.isArray(c.items)) {
      const proj = computeProjected(c);
      if (proj.modified && proj.pct !== null) {
        score = proj.pct;
        letter = null; // derive GPA from projected percentage when modified
      }
    }
    const pts = letterToGpa(letter, score);
    if (pts === null) continue;
    qualityPoints += pts * credits;
    totalCredits += credits;
    counted += 1;
  }
  return {
    gpa: totalCredits > 0 ? Math.round((qualityPoints / totalCredits) * 100) / 100 : null,
    totalCredits,
    counted,
  };
}

function scoreText(item) {
  if (item.score !== null && item.score !== undefined) {
    return item.points_possible != null ? `${roundScore(item.score)} / ${roundScore(item.points_possible)}` : `${roundScore(item.score)}`;
  }
  return item.points_possible != null ? `— / ${roundScore(item.points_possible)} pts` : "";
}

async function apiGet(path) {
  const url = new URL(path, window.location.origin);
  if (state.demo && !path.startsWith("/api/status") && !path.startsWith("/api/external")) {
    url.searchParams.set("demo", "1");
  }
  const resp = await fetch(url.toString());
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data.error || `HTTP ${resp.status}`);
    err.status = resp.status;
    err.authError = Boolean(data.auth_error);
    err.reason = data.reason;
    throw err;
  }
  return data;
}

/* Theme: Light -> Dark -> OLED */
const THEME_ORDER = ["light", "dark", "oled"];
function applyTheme(theme) {
  const valid = THEME_ORDER.includes(theme) ? theme : "light";
  document.documentElement.setAttribute("data-theme", valid);
  localStorage.setItem("canvas_theme", valid);
  const sel = $("#settingThemeSelect");
  if (sel) sel.value = valid;
  const btn = $("#themeBtn");
  if (btn) btn.title = `Theme: ${valid.toUpperCase()} (click to switch)`;
}

function initTheme() {
  const saved = localStorage.getItem("canvas_theme");
  const initial = saved || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyTheme(initial);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
  applyTheme(next);
  toast(next === "oled" ? "OLED Black theme" : next === "dark" ? "Dark theme" : "Light theme");
}

/* Connection UI */
function updateConnectionUI() {
  const s = state.status || {};
  const dot = $("#statusDot");
  const label = $("#connectionLabel");
  const sub = $("#connectionSub");
  const banner = $("#modeBanner");
  const bTitle = $("#bannerTitle");
  const bMsg = $("#bannerMessage");
  const bToken = $("#bannerTokenBtn");
  const bToggle = $("#bannerToggleDemoBtn");
  $("#brandHost").textContent = (s.canvas_url || "https://iit.instructure.com").replace(/^https?:\/\//, "");

  dot.className = "status-dot";
  if (state.demo) {
    dot.classList.add("preview");
    label.textContent = "Preview Mode";
    sub.textContent = s.connected ? "Sample data active" : "Canvas disconnected";
    banner.hidden = false;
    banner.classList.remove("error");
    bTitle.textContent = "Preview Mode";
    bMsg.textContent = s.connected
      ? "Viewing sample data. Switch back to live Canvas anytime."
      : `${s.message || "Canvas is disconnected."} Showing sample data.`;
    bToken.hidden = Boolean(s.connected);
    bToggle.hidden = !s.connected;
    bToggle.textContent = "Switch to Live";
  } else if (s.connected) {
    dot.classList.add("connected");
    label.textContent = s.user?.short_name || s.user?.name || "Connected";
    sub.textContent = "Live Canvas API";
    banner.hidden = true; // Auto-hide banner completely once connected!
  } else {
    dot.classList.add("error");
    label.textContent = s.reason === "revoked" ? "Token Revoked" : "Not Connected";
    sub.textContent = "Click to configure";
    banner.hidden = false;
    banner.classList.add("error");
    bTitle.textContent = s.reason === "revoked" ? "Canvas Token Revoked" : "Canvas Not Connected";
    bMsg.textContent = s.message || "Enter a valid Canvas API token in Settings to load live data.";
    bToken.hidden = false;
    bToggle.hidden = false;
    bToggle.textContent = "Explore Preview Mode";
  }

}

const VIEW_META = {
  overview: ["Overview", "Your courses, grades, and upcoming Canvas deadlines"],
  assignments: ["All Assignments", "Unified list across Assignments, Quizzes, Discussions, and Modules"],
  modules: ["Modules", "Course-by-course Canvas modules with completion progress"],
  calendar: ["Calendar", "Live Canvas calendar events & assignment due dates"],
  grades: ["Grades & What-If", "Expandable courses with teacher email, live Canvas link, and What-If scores"],
  syllabus: ["Syllabus & Schedule", "Upload syllabi or sync Canvas weights to see attendance advice & class schedule"],
  external: ["Opportunities & Other", "Internships, scholarships, and custom deadlines with status & countdowns"],
  knowledge: ["Knowledge", "Your notes, ideas, and study material"],
};

function animateContainer() {
  const c = $("#viewContainer");
  c.classList.remove("view-enter");
  void c.offsetWidth;
  c.classList.add("view-enter");
}

function persistUiState() {
  localStorage.setItem("canvas_last_view", state.view);
  localStorage.setItem("canvas_expanded_ov_courses", JSON.stringify(Array.from(state.expandedOverviewCourses)));
  localStorage.setItem("canvas_collapsed_grade_courses", JSON.stringify(Array.from(state.collapsedGradeCourses)));
  localStorage.setItem("canvas_collapsed_modules", JSON.stringify(Array.from(state.collapsedModules)));
  if (state.selectedModuleCourse) {
    localStorage.setItem("canvas_selected_mod_course", String(state.selectedModuleCourse));
  }
  localStorage.setItem("canvas_assign_filters", JSON.stringify({
    course: state.assignFilters.course,
    source: state.assignFilters.source,
    status: state.assignFilters.status,
    range: state.assignFilters.range,
    sort: state.assignFilters.sort,
    group: state.assignFilters.group,
  }));
  localStorage.setItem("canvas_cal_prefs", JSON.stringify({
    mode: state.calMode,
    hiddenContexts: Array.from(state.calHiddenContexts),
    showEvents: state.calShowEvents,
    showAssignments: state.calShowAssignments,
  }));
  localStorage.setItem("canvas_ai_speak", state.aiSpeakReplies ? "1" : "0");
}

function setView(view) {
  state.view = view;
  localStorage.setItem("canvas_last_view", view);
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const [title, sub] = VIEW_META[view] || VIEW_META.overview;
  $("#pageTitle").textContent = title;
  $("#pageSubtitle").textContent = sub;
  closeMobileSidebar();
  renderCurrentView();
}

function renderCurrentView() {
  animateContainer();
  if (state.view === "overview") {
    if (state.overview) renderOverview();
    else bootstrapAll(true);
  } else if (state.view === "assignments") {
    if (state.assignments) renderAssignments();
    else bootstrapAll(true);
  } else if (state.view === "modules") {
    if (state.modules) renderModules();
    else bootstrapAll(true);
  } else if (state.view === "calendar") {
    const [start, end] = calendarFetchBounds();
    const key = `${state.demo}:${start}:${end}`;
    if (state.calendarCache.has(key)) {
      state.calendar = state.calendarCache.get(key);
      renderCalendar();
    } else {
      fetchAndRenderCalendar();
    }
  } else if (state.view === "grades") {
    if (state.grades) renderGrades();
    else bootstrapAll(true);
  } else if (state.view === "syllabus") {
    if (state.overview) renderSyllabus();
    else bootstrapAll(true);
  } else if (state.view === "knowledge") {
    openKnowledge();
  } else if (state.view === "external") {
    if (state.external) renderExternal();
    else apiGet("/api/external-deadlines").then((d) => { state.external = d; renderExternal(); }).catch(renderError);
  }
}

function updateAssignmentsBadge() {
  const b = $("#navBadgeAssignments");
  const count = state.overview?.stats?.due_this_week_remaining
    ?? (state.assignments?.items || []).filter((x) => !x.completed && ["due_soon", "overdue", "missing"].includes(x.status)).length;
  if (count > 0) {
    b.textContent = String(count);
    b.hidden = false;
  } else {
    b.hidden = true;
  }
}

/* ---------------- ONE-TIME PRELOAD SCREEN ---------------- */
function showPreloadOverlay(message = "Pulling all your courses, assignments, modules, grades, and calendar once. After this, switching tabs is instant!") {
  const overlay = $("#preloadOverlay");
  const sub = $("#preloadStatus");
  if (!overlay) return;
  if (sub) sub.textContent = message;
  overlay.classList.remove("fade-out");
  overlay.hidden = false;
}

function hidePreloadOverlay() {
  const overlay = $("#preloadOverlay");
  if (!overlay) return;
  overlay.classList.add("fade-out");
  setTimeout(() => { overlay.hidden = true; }, 300);
}

/* ---------------- PRELOAD / BOOTSTRAP EVERYTHING ONCE ---------------- */
let syncSequence = 0;
function showSyncNote(message) {
  $("#syncNote").textContent=message;
  $("#syncNote").hidden=!message;
}
function clearDashboard() {
  syncSequence++;
  state.calendarCache.clear();
  state.bootstrapped=false;
  state.chatHistory=[];
  state.extDraft={};
  for (const key of ["overview","grades","calendar","modules","external","assignments"]) state[key]=null;
  state.syllabi={};
  $("#viewContainer").replaceChildren();
  showSyncNote("");
  document.dispatchEvent(new Event("groveData"));
}
function applyDashboard(data) {
    state.overview = data.overview;
    state.assignments = data.assignments;
    state.modules = data.modules;
    state.calendar = data.calendar;
    state.calendarCache.set(`${state.demo}:${data.calendar.start}:${data.calendar.end}`, data.calendar);
    state.grades = data.grades;
    state.syllabi = data.syllabi || {};
    state.external = data.external;
    if (data.ai) state.aiConfig = data.ai;
    state.bootstrapped = true;

    // Default first class open on Overview for immediate context
    if (!localStorage.getItem("canvas_expanded_ov_courses") && state.overview.courses?.length) {
      state.expandedOverviewCourses.add(state.overview.courses[0].course_id);
      persistUiState();
    }

    updateAssignmentsBadge();
    updateConnectionUI();
    hidePreloadOverlay();
    document.dispatchEvent(new Event("groveData"));
    renderCurrentView();
    checkAlerts();
}

async function bootstrapAll(force = false) {
  const seq=++syncSequence;
  const [start, end] = calendarFetchBounds();
  const refreshIcon = $("#refreshBtn .refresh-icon");
  refreshIcon?.classList.add("is-spinning");

  if (!state.bootstrapped) {
    showPreloadOverlay();
  } else if (force) {
    $("#viewContainer").innerHTML = `
      <div class="skeleton-grid">
        <div class="skeleton skeleton-kpi"></div>
        <div class="skeleton skeleton-kpi"></div>
        <div class="skeleton skeleton-kpi"></div>
        <div class="skeleton skeleton-kpi"></div>
      </div>
      <div class="skeleton skeleton-block"></div>
    `;
  }

  try {
    const data = await apiGet(`/api/bootstrap?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
    if (seq !== syncSequence) return false;
    if (!force && state.bootstrapped && editingDashboard()) {
      showSyncNote("New data available · Refresh after editing");
      return false;
    }
    applyDashboard(data);
    showSyncNote("");
    return true;
  } catch (err) {
    if (seq !== syncSequence) return false;
    hidePreloadOverlay();
    if (err.authError) clearDashboard();
    if (state.bootstrapped) {
      if (force) renderCurrentView();
      showSyncNote("Sync unavailable · Showing previously loaded data. Refresh to retry.");
    } else if (state.view === "knowledge") openKnowledge();
    else renderError(err);
    return false;
  } finally {
    if (seq===syncSequence) refreshIcon?.classList.remove("is-spinning");
  }
}

function renderError(err) {
  $("#viewContainer").innerHTML = `
    <div class="card">
      <div class="empty-state">
        <strong>${err.authError ? "Canvas token needs to be updated" : "Could not load data"}</strong>
        <p>${esc(err.message)}</p>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap;">
          <button class="btn btn-primary" id="errOpenSettings">Enter Canvas Token</button>
          <button class="btn btn-ghost" id="errTryDemo">Explore Preview Mode</button>
        </div>
      </div>
    </div>
  `;
  $("#errOpenSettings")?.addEventListener("click", openSettingsModal);
  $("#errTryDemo")?.addEventListener("click", () => setDemoMode(true));
}

function setDemoMode(enabled) {
  clearDashboard();
  state.demo = enabled;
  localStorage.setItem("canvas_demo", enabled ? "1" : "0");
  state.calendarCache.clear();
  updateConnectionUI();
  bootstrapAll(true);
}

/* ---------------- MODULE RECOMMENDATIONS FOR UP NEXT ---------------- */
const MOD_KW_RE = /\b(assignment|homework|hw|worksheet|problem\s*set|pset|lab|quiz|exam|test|midterm|final|project|paper|essay|reflection|discussion|practice|submit|deliverable|myopenmath|activity|exercise|review|study\s*guide)\b/i;
const MOD_NUM_RE = /(?:^|[\s\-:(\[])([A-Za-z]\.\d+|\d+\.\d+(?:\.\d+)?)(?=$|[\s\-:)\],.;])/;
const MOD_NOISE_RE = /\b(answers?|solutions?|video|slides?|rubrics?|syllabus|recording|transcript)\b/i;

function matchModuleRecommendation(it) {
  const title = String(it.title || "");
  if (MOD_NOISE_RE.test(title)) return null;
  const isFile = String(it.item_type || "").toLowerCase() === "file";
  const mKw = title.match(MOD_KW_RE);
  const mNum = title.match(MOD_NUM_RE);
  if (!mKw && !mNum) return null;
  if (isFile && !/\b(homework|assignment|worksheet|lab|quiz|hw)\b/i.test(title)) return null;

  const tags = [];
  if (mNum) tags.push(mNum[1]);
  if (mKw) tags.push(mKw[1]);

  let score = 0;
  if (/\b(homework|assignment|hw|quiz|lab|worksheet|problem\s*set|pset|myopenmath|\(mom\))\b/i.test(title)) score += 3;
  if (String(it.item_type || "").toLowerCase().includes("external")) score += 2;
  if (mNum) score += 2;
  if (it.due_at) score += 2;
  return { reason: tags.slice(0, 2).join(" · "), score };
}

function getModuleSuggestions() {
  const all = state.assignments?.items || [];
  const results = [];
  for (const it of all) {
    const isModOnly = (it.sources || []).length === 1 && it.sources[0] === "module";
    if (!isModOnly || it.completed) continue;
    if (state.addedModuleIds.has(it.id) || state.dismissedModuleIds.has(it.id)) continue;
    if (state.suggestionCourse !== "all" && String(it.course_id) !== state.suggestionCourse) continue;
    const match = matchModuleRecommendation(it);
    if (match) results.push({ item: it, ...match });
  }
  results.sort((a, b) => b.score - a.score || (a.item.due_at || "9999").localeCompare(b.item.due_at || "9999") || a.item.title.localeCompare(b.item.title));
  return results;
}

function persistModuleSelections() {
  localStorage.setItem("canvas_added_module_ids", JSON.stringify(Array.from(state.addedModuleIds)));
  localStorage.setItem("canvas_dismissed_module_ids", JSON.stringify(Array.from(state.dismissedModuleIds)));
  localStorage.setItem("canvas_ignored_upnext_ids", JSON.stringify(Array.from(state.ignoredUpNextIds)));
}

/* ---------------- OVERVIEW ---------------- */
function renderOverview() {
  const data = state.overview;
  const s = data.stats;
  updateGreeting();

  const allItems = state.assignments?.items || [];
  const addedItems = allItems.filter((x) => state.addedModuleIds.has(x.id) && !x.completed);
  const upNextRaw = [...(data.overdue_missing || []), ...(data.upcoming || []), ...addedItems]
    .filter((item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx)
    .filter((x) => !x.completed);
  state.doneRecords = readPreference(upNextKey(), {});
  const upNext = upNextRaw.filter(x=>!state.ignoredUpNextIds.has(x.id) && !locallyDone(x));
  const collapsed = localStorage.canvas_upnext_folded==="1";
  const doneCount = upNextRaw.filter(locallyDone).length;

  const suggestions = getModuleSuggestions();
  const visibleSuggestions = state.showAllSuggestions ? suggestions.slice(0, 25) : suggestions.slice(0, 4);
  const suggestionsCourses = visibleOrderedCourses(data.courses || []);

  // Combined Ignored Assignments & Modules list
  const ignoredItems = [
    ...upNextRaw.filter((x) => state.ignoredUpNextIds.has(x.id)).map((item) => ({ item, kind: "assignment" })),
    ...allItems.filter((x) => state.dismissedModuleIds.has(x.id)).map((item) => ({ item, kind: "module" })),
  ].filter((entry, idx, arr) => arr.findIndex((e) => e.item.id === entry.item.id) === idx);

  const upNextHtml = upNext.length
    ? upNext.map((it) => {
        const isAdded = state.addedModuleIds.has(it.id);
        return renderItemRow(it, true, isAdded);
      }).join("")
    : `<div class="empty-state" style="padding:20px;"><strong>All caught up!</strong>Nothing overdue or due soon. Check module suggestions below.</div>`;

  const suggSectionHtml = `
    <div class="suggestions-header" style="cursor:pointer;flex-wrap:wrap;" id="suggHeaderToggle" role="button" tabindex="0" aria-expanded="${!state.suggestionsCollapsed}">
      <span style="display:flex;align-items:center;gap:6px;">
        <span class="chevron ${!state.suggestionsCollapsed ? "open" : ""}" style="width:16px;height:16px;">${ICONS.chevron}</span>
        <span>Suggested from Modules (${suggestions.length})</span>
      </span>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;" onclick="event.stopPropagation()">
        <select class="select-ctrl" id="suggCourseFilter" style="padding:3px 7px;font-size:11.5px;max-width:130px;">
          <option value="all">All Classes</option>
          ${suggestionsCourses.map((c) => `<option value="${c.course_id}" ${state.suggestionCourse === String(c.course_id) ? "selected" : ""}>${esc(courseLabel(c))}</option>`).join("")}
        </select>
        ${suggestions.length > 0 ? `<button class="btn btn-sm btn-primary" id="acceptAllSuggBtn" style="padding:3px 9px;font-size:11.5px;">Accept All</button>` : ""}
      </div>
    </div>
    <div class="collapse-wrap ${!state.suggestionsCollapsed ? "open" : ""}">
      <div class="collapse-inner">
        ${visibleSuggestions.length
          ? visibleSuggestions.map(({ item, reason }) => `
              <div class="suggestion-row" style="border-left-color:${esc(item.course_color)}">
                <div style="min-width:0;cursor:pointer;" data-item-id="${esc(item.id)}">
                  <div class="item-title" style="white-space:normal;line-height:1.3;">${itemIcon(item.item_type || item.source)} ${esc(item.title)}</div>
                  <div class="item-sub">
                    <span style="font-weight:600;color:var(--text-secondary)">${esc(courseLabel(item))}</span>
                    ${item.module_names?.[0] ? `<span>· ${esc(item.module_names[0])}</span>` : ""}
                  </div>
                </div>
                <div class="suggestion-actions">
                  <span class="match-pill">Match: ${esc(reason)}</span>
                  <div class="suggestion-btns">
                    <button class="btn btn-sm btn-primary" style="padding:3px 9px;font-size:11.5px;" data-sugg-add="${esc(item.id)}">+ Add</button>
                    <button class="btn btn-sm btn-ghost" style="padding:3px 8px;font-size:11.5px;" data-sugg-dismiss="${esc(item.id)}">Dismiss</button>
                  </div>
                </div>
              </div>
            `).join("")
          : `<div style="padding:14px 16px;font-size:12px;color:var(--text-muted);">No matching module recommendations left${state.suggestionCourse !== "all" ? " for this class" : ""}.</div>`
        }
        ${suggestions.length > 4 ? `
          <div style="padding:8px 16px;border-top:1px solid var(--border);text-align:center;">
            <button class="btn btn-sm btn-ghost" id="toggleMoreSugg">${state.showAllSuggestions ? "Show fewer" : `Show more (${suggestions.length - 4} more)`}</button>
          </div>
        ` : ""}
      </div>
    </div>
  `;

  const ignoredSectionHtml = ignoredItems.length ? `
    <div class="ignored-header" id="ignoredHeaderToggle" role="button" tabindex="0" aria-expanded="${state.ignoredExpanded}">
      <span style="display:flex;align-items:center;gap:6px;">
        <span class="chevron ${state.ignoredExpanded ? "open" : ""}" style="width:16px;height:16px;">${ICONS.chevron}</span>
        <span>Ignored Assignments &amp; Modules (${ignoredItems.length})</span>
      </span>
      <button type="button" class="btn btn-sm btn-ghost" id="restoreAllIgnoredBtn" style="padding:2px 8px;font-size:11px;" onclick="event.stopPropagation()">Restore All</button>
    </div>
    <div class="collapse-wrap ${state.ignoredExpanded ? "open" : ""}">
      <div class="collapse-inner">
        ${ignoredItems.map(({ item, kind }) => `
          <div class="ignored-row">
            <div style="min-width:0;flex:1;cursor:pointer;" data-item-id="${esc(item.id)}">
              <div style="font-size:12.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${itemIcon(item.item_type || item.source)} ${esc(item.title)}</div>
              <div style="font-size:11px;color:var(--text-muted);">${esc(courseLabel(item))} · ${kind === "module" ? "Ignored module suggestion" : "Ignored assignment"}</div>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" style="padding:2px 8px;font-size:11.5px;flex-shrink:0;" data-restore-ignored="${esc(item.id)}" data-restore-kind="${kind}">Restore</button>
          </div>
        `).join("")}
      </div>
    </div>
  ` : "";

  const allCourses = data.courses || [];
  const courses = visibleOrderedCourses(allCourses);
  const hiddenCount = allCourses.length - courses.length;
  const courseCardsHtml = courses.map((c) => {
    const open = state.expandedOverviewCourses.has(c.course_id);
    const score = c.current_score != null ? `${c.current_score}%` : "No score";
    const grade = c.current_grade ? ` (${c.current_grade})` : "";
    const nextHtml = c.next_due
      ? `<div class="course-next"><strong>Next: ${esc(c.next_due.title)}</strong>${esc(c.next_due.due_display || "")}</div>`
      : `<div class="course-next">No upcoming unsubmitted due date</div>`;
    return `
      <div class="course-accordion" draggable="true" data-drag-course="${c.course_id}">
        <div class="course-stripe" style="background:${esc(c.color)}"></div>
        <div class="course-acc-header" role="button" tabindex="0" data-ov-toggle="${c.course_id}" aria-expanded="${open}">
          <div class="course-acc-left">
            <span class="drag-handle" title="Drag to reorder" onclick="event.stopPropagation()">${uiIcon("grip")}</span>
            <span class="chevron ${open ? "open" : ""}">${ICONS.chevron}</span>
            <div class="course-acc-titles">
              <div class="course-code">${esc(meetingLabel(c.course_id))}</div>
              <h3 class="course-name">${esc(c.name)}</h3>
              ${teacherHtml(c)}
            </div>
          </div>
          <div class="course-acc-right">
            ${attendanceBadgeHtml(c.course_id)}
            ${c.missing_count > 0 ? `<span class="badge badge-missing">${c.missing_count} overdue</span>` : ""}
            <span class="grade-pill">${esc(score + grade)}</span>
            ${emailTeacherBtn(c)}
            <a class="btn btn-sm btn-ghost" href="${esc(c.grades_url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Grades ↗</a>
          </div>
        </div>
        <div class="collapse-wrap ${open ? "open" : ""}">
          <div class="collapse-inner">
            <div class="course-acc-body">
              <div class="course-meta">
                <span>${c.total_items} ${c.total_items === 1 ? "item" : "items"}</span>
                <span>·</span>
                <span>${c.module_count} ${c.module_count === 1 ? "module" : "modules"}</span>
              </div>
              ${nextHtml}
              <div class="course-actions">
                <button class="btn btn-sm btn-ghost" data-jump-course="${c.course_id}" data-jump-view="assignments">View Assignments</button>
                <button class="btn btn-sm btn-ghost" data-jump-course="${c.course_id}" data-jump-view="modules">View Modules</button>
                <a class="btn btn-sm btn-ghost" href="${esc(c.grades_url)}" target="_blank" rel="noopener noreferrer">Real Canvas Grades ↗</a>
                <a class="btn btn-sm btn-ghost" href="${esc(c.html_url)}" target="_blank" rel="noopener noreferrer">Course Home ↗</a>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join("");



  const openOpps = sortedOpportunities((state.external?.items || []).filter(x=>!x.completed),state.extFilters.sort).slice(0,4);
  const oppsHtml = openOpps.length
    ? openOpps.map((op) => `
        <div class="item-row" data-go-view="external" style="border-left-color:${String(op.category || "").toLowerCase().includes("scholar") ? "#7c3aed" : "#2563eb"}">
          <div class="item-main">
            <div class="item-title">${esc(op.title)}</div>
            <div class="item-sub">
              <span class="badge ${extCategoryClass(op.category)}">${esc(op.category)}</span>
              <span>${esc(op.status)}</span>
              ${op.source==="google_sheet" ? sheetLabel(op) : ""}
              <span class="item-due ${op.is_past_due ? "overdue" : ""}">${esc(op.due_label)}</span>
            </div>
          </div>
        </div>
      `).join("")
    : `<div class="empty-state" style="padding:20px;">No open internships or scholarships saved yet.</div>`;

  $("#viewContainer").innerHTML = `
    <section class="card" id="studyPlan" aria-label="Daily study plan"></section>
    <div class="kpi-grid">
      <button type="button" class="kpi-card" data-jump-due="week">
        <span class="kpi-label">Due This Week</span>
        <span class="kpi-value accent">${s.due_this_week_remaining}</span>
        <span class="kpi-sub">${s.due_this_week} total scheduled Mon–Sun</span>
      </button>
      <button type="button" class="kpi-card" data-jump-due="late">
        <span class="kpi-label">Overdue / Missing</span>
        <span class="kpi-value ${s.overdue_missing > 0 ? "danger" : ""}">${s.overdue_missing}</span>
        <span class="kpi-sub">Unsubmitted past due date</span>
      </button>
      <div class="kpi-card">
        <div class="kpi-label">Active Courses</div>
        <div class="kpi-value">${courses.length}</div>
        <div class="kpi-sub">${hiddenCount > 0 ? `${hiddenCount} hidden · ` : ""}${s.total_items} total items</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Est. Term GPA</div>
        <div class="kpi-value accent">${(() => { const g = computeGpa(courses, false); return g.gpa !== null ? g.gpa.toFixed(2) : "—"; })()}</div>
        <div class="kpi-sub">${(() => { const g = computeGpa(courses, false); return `Avg ${s.average_score != null ? `${s.average_score}%` : "—"} · ${g.counted} class${g.counted === 1 ? "" : "es"} (4.0 scale)`; })()}</div>
      </div>
    </div>

    <div class="overview-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">My Courses (${courses.length}${hiddenCount > 0 ? ` of ${allCourses.length}` : ""})</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-ghost" id="ovCustomizeCoursesBtn" title="Show, hide, or reorder classes">Customize</button>
            <button class="btn btn-sm btn-ghost" id="ovExpandAll">Expand All</button>
            <button class="btn btn-sm btn-ghost" id="ovCollapseAll">Collapse All</button>
          </div>
        </div>
        <div class="card-body">${courseCardsHtml || `<div class="empty-state"><strong>No visible classes</strong>Click <em>Customize</em> to show your classes.</div>`}</div>
      </div>

      <div style="display:flex;flex-direction:column;gap:16px;min-width:0;">
        <div class="card" style="overflow:hidden;">
          <div class="card-header">
            <button id="upToggle" class="card-title" aria-expanded="${!collapsed}" aria-controls="upBody"><span aria-hidden="true">›</span> Up Next &amp; Action Needed (${upNext.length})</button>
            <button class="btn btn-sm btn-ghost" data-go-view="assignments">View All</button>
          </div>
          <div id="upBody" ${collapsed?"hidden":""}>
          <div class="upTools">
            ${upNext.length?'<button id="doneAll" class="btn btn-sm btn-soft">Mark all complete</button>':""}
            ${doneCount?'<button id="undoDone" class="btn btn-sm btn-ghost">Undo completed ('+doneCount+')</button>':""}
            <small>Local only · Canvas submissions stay unchanged</small>
          </div>
          <div class="item-list item-list-compact">${upNextHtml}</div>
          ${suggSectionHtml}
          ${ignoredSectionHtml}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Saved Opportunities</h2>
            ${opportunitySortControl()}
            <button class="btn btn-sm btn-ghost" data-go-view="external">Manage</button>
          </div>
          <div class="item-list item-list-compact">${oppsHtml}</div>
        </div>
      </div>
    </div>
  `;

  renderPlan();
  bindOpportunitySort(renderOverview);
  $("#upToggle").onclick=()=>{
    const fold=!$("#upBody").hidden;
    $("#upBody").hidden=fold;
    $("#upToggle").setAttribute("aria-expanded",String(!fold));
    localStorage.canvas_upnext_folded=fold?"1":"0";
  };
  function updateDone(undo) {
    for (const item of undo?upNextRaw:upNext) {
      if (undo) delete state.doneRecords[item.id];
      else state.doneRecords[item.id]=item.due_at || "undated";
    }
    localStorage.setItem(upNextKey(),JSON.stringify(state.doneRecords));
    renderOverview();
    toast(undo?"Restored Up Next items":"Completed locally. Canvas is unchanged.");
  }
  $("#doneAll")?.addEventListener("click",()=>updateDone(false));
  $("#undoDone")?.addEventListener("click",()=>updateDone(true));
  $$("[data-jump-due]").forEach(b=>b.onclick=()=>{
    const week=b.dataset.jumpDue==="week";
    Object.assign(state.assignFilters,{course:"all",source:"all",status:week?"open":"overdue_missing",
      range:week?"week":"all",hideSubmitted:false,group:"none",sort:"due"});
    state.search="";
    $("#globalSearch").value="";
    setView("assignments");
  });
  $("#ovCustomizeCoursesBtn")?.addEventListener("click", openCoursesModal);
  $$("[data-ov-toggle]").forEach((btn) => {
    const toggle = (e) => {
      if (e?.target?.closest?.("[data-email-teacher], .drag-handle, a, input, label")) return;
      const id = Number(btn.dataset.ovToggle);
      if (state.expandedOverviewCourses.has(id)) state.expandedOverviewCourses.delete(id);
      else state.expandedOverviewCourses.add(id);
      persistUiState();
      renderOverview();
    };
    btn.addEventListener("click", toggle);
    btn.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === btn) { e.preventDefault(); toggle(e); }
    });
  });

  // Direct drag-and-drop reordering on Overview -> My Courses
  let draggedCourseId = null;
  $$("[data-drag-course]").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      draggedCourseId = card.dataset.dragCourse;
      card.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", draggedCourseId);
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("is-dragging");
      $$("[data-drag-course]").forEach((c) => c.classList.remove("drag-over"));
    });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (draggedCourseId && card.dataset.dragCourse !== draggedCourseId) {
        card.classList.add("drag-over");
      }
    });
    card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
    card.addEventListener("drop", (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      const targetId = card.dataset.dragCourse;
      if (draggedCourseId && draggedCourseId !== targetId) {
        moveCourseRelative(draggedCourseId, targetId, allCourses);
        toast("Course order updated ✓");
        renderOverview();
      }
    });
  });
  $("#ovExpandAll").addEventListener("click", () => {
    courses.forEach((c) => state.expandedOverviewCourses.add(c.course_id));
    persistUiState();
    renderOverview();
  });
  $("#ovCollapseAll").addEventListener("click", () => {
    state.expandedOverviewCourses.clear();
    persistUiState();
    renderOverview();
  });

  $$("[data-go-view]").forEach((btn) => btn.addEventListener("click", e => { if (!e.target.closest(".sheetLink")) setView(btn.dataset.goView); }));
  $$("[data-jump-course]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.dataset.jumpCourse;
      if (btn.dataset.jumpView === "assignments") {
        state.assignFilters.course = String(cid);
        setView("assignments");
      } else {
        state.selectedModuleCourse = Number(cid);
        setView("modules");
      }
    });
  });
  // Collapse/expand Suggested from Modules
  $("#suggHeaderToggle")?.addEventListener("click", (e) => {
    if (e.target.closest("select, button")) return;
    state.suggestionsCollapsed = !state.suggestionsCollapsed;
    localStorage.setItem("canvas_suggestions_collapsed", state.suggestionsCollapsed ? "1" : "0");
    renderOverview();
  });
  $("#suggHeaderToggle")?.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.id === "suggHeaderToggle") {
      e.preventDefault();
      state.suggestionsCollapsed = !state.suggestionsCollapsed;
      localStorage.setItem("canvas_suggestions_collapsed", state.suggestionsCollapsed ? "1" : "0");
      renderOverview();
    }
  });
  $("#acceptAllSuggBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    let count = 0;
    for (const s of suggestions) {
      state.addedModuleIds.add(s.item.id);
      state.ignoredUpNextIds.delete(s.item.id);
      count += 1;
    }
    persistModuleSelections();
    toast(`Added ${count} module item${count === 1 ? "" : "s"} to Up Next ✓`);
    renderOverview();
  });

  // Ban / ignore from Up Next
  $$("[data-ban-upnext]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = btn.dataset.banUpnext;
    state.ignoredUpNextIds.add(id);
    state.addedModuleIds.delete(id);
    persistModuleSelections();
    toast("Moved to Ignored list");
    renderOverview();
  }));

  // Ignored Assignments & Modules accordion
  $("#ignoredHeaderToggle")?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    state.ignoredExpanded = !state.ignoredExpanded;
    renderOverview();
  });
  $("#ignoredHeaderToggle")?.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.id === "ignoredHeaderToggle") {
      e.preventDefault();
      state.ignoredExpanded = !state.ignoredExpanded;
      renderOverview();
    }
  });
  $$("[data-restore-ignored]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const id = btn.dataset.restoreIgnored;
    if (btn.dataset.restoreKind === "module") state.dismissedModuleIds.delete(id);
    else state.ignoredUpNextIds.delete(id);
    persistModuleSelections();
    toast("Restored ✓");
    renderOverview();
  }));
  $("#restoreAllIgnoredBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    state.ignoredUpNextIds.clear();
    state.dismissedModuleIds.clear();
    state.ignoredExpanded = false;
    persistModuleSelections();
    toast("Restored all ignored items ✓");
    renderOverview();
  });

  $$("[data-sugg-add]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.addedModuleIds.add(btn.dataset.suggAdd);
    persistModuleSelections();
    toast("Added to Up Next ✓");
    renderOverview();
  }));
  $$("[data-sugg-dismiss]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.dismissedModuleIds.add(btn.dataset.suggDismiss);
    persistModuleSelections();
    toast("Suggestion dismissed");
    renderOverview();
  }));
  $$("[data-remove-added]").forEach((btn) => btn.addEventListener("click", (e) => {
    e.stopPropagation();
    state.addedModuleIds.delete(btn.dataset.removeAdded);
    persistModuleSelections();
    toast("Removed from Up Next");
    renderOverview();
  }));
  $("#suggCourseFilter")?.addEventListener("change", (e) => {
    state.suggestionCourse = e.target.value;
    state.showAllSuggestions = false;
    renderOverview();
  });
  $("#toggleMoreSugg")?.addEventListener("click", () => {
    state.showAllSuggestions = !state.showAllSuggestions;
    renderOverview();
  });
  $("#resetDismissedSugg")?.addEventListener("click", () => {
    state.dismissedModuleIds.clear();
    persistModuleSelections();
    toast("Restored dismissed suggestions");
    renderOverview();
  });
  bindItemRows();
}

function renderItemRow(it, compact = false, removable = false) {
  const mods = (it.module_names || []).slice(0, 1).map((m) => `<span>· ${esc(m)}</span>`).join("");
  if (compact) {
    return `
      <div class="item-row" data-item-id="${esc(it.id)}" style="border-left-color:${esc(it.course_color)}">
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
          <div class="item-main" style="min-width:0;flex:1;">
            <div class="item-title">${itemIcon(it.item_type || it.source)} ${esc(it.title)}</div>
            <div class="item-sub">
              <span style="font-weight:600;color:var(--text-secondary)">${esc(courseLabel(it))}</span>
              ${removable ? `<span class="match-pill">Added from Module</span>` : sourceBadge(it)}
            </div>
          </div>
          <button type="button" class="ban-btn" data-ban-upnext="${esc(it.id)}" title="Ignore (move to Ignored list)" aria-label="Ignore item">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
          </button>
        </div>
        <div class="item-right">
          <span class="badge badge-${esc(it.status)}">${esc(statusLabel(it.status))}</span>
          <span class="item-due ${["missing", "overdue"].includes(it.status) ? "overdue" : ""}">${esc(it.due_display || "No due date")}</span>
          ${scoreText(it) ? `<span class="item-score">${esc(scoreText(it))}</span>` : ""}
          ${removable ? `<button class="btn btn-sm btn-danger-ghost" style="padding:2px 7px;font-size:11px;margin-left:auto;" data-remove-added="${esc(it.id)}" title="Remove from Up Next">Remove</button>` : ""}
        </div>
      </div>
    `;
  }
  return `
    <div class="item-row" data-item-id="${esc(it.id)}">
      <span class="item-accent" style="background:${esc(it.course_color)}"></span>
      <div class="item-main">
        <div class="item-title">${itemIcon(it.item_type || it.source)} ${esc(it.title)}</div>
        <div class="item-sub">
          <span style="font-weight:600;color:var(--text-secondary)">${esc(courseLabel(it))}</span>
          ${sourceBadge(it)}
          ${mods}
        </div>
      </div>
      <div class="item-right">
        <span class="badge badge-${esc(it.status)}">${esc(statusLabel(it.status))}</span>
        <span class="item-due ${["missing", "overdue"].includes(it.status) ? "overdue" : ""}">${esc(it.due_display || "No due date")}</span>
        <span class="item-score">${esc(scoreText(it))}</span>
      </div>
    </div>
  `;
}

function bindItemRows() {
  const pool = [
    ...(state.overview?.upcoming || []),
    ...(state.overview?.overdue_missing || []),
    ...(state.overview?.due_this_week || []),
    ...(state.assignments?.items || []),
  ];
  const byId = new Map(pool.map((x) => [x.id, x]));
  $$("[data-item-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const it = byId.get(el.dataset.itemId);
      if (it) openDetailDrawer(it);
    });
  });
}

/* ---------------- ASSIGNMENTS ---------------- */
function getFilteredAssignments() {
  const raw = state.assignments?.items || [];
  const f = state.assignFilters;
  const q = state.search.trim().toLowerCase();
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dayOfWeek = (t0.getDay() + 6) % 7;
  const weekStart = new Date(t0); weekStart.setDate(t0.getDate() - dayOfWeek);
  const weekEnd = new Date(weekStart); weekEnd.setDate(weekStart.getDate() + 6);

  let items = raw.filter((it) => {
    if (f.hideSubmitted && it.completed) return false;
    if (f.course !== "all" && String(it.course_id) !== f.course) return false;
    if (f.source === "modules" && !(it.sources || []).includes("module")) return false;
    if (f.source === "module_only" && JSON.stringify(it.sources || []) !== JSON.stringify(["module"])) return false;
    if (["assignment", "quiz", "discussion", "external_tool"].includes(f.source) && it.source !== f.source) return false;

    if (f.status === "open" && it.completed) return false;
    if (f.status === "overdue_missing" && !["missing", "overdue"].includes(it.status)) return false;
    if (f.status === "done" && !it.completed) return false;
    if (["due_soon", "submitted", "graded", "upcoming", "no_due_date"].includes(f.status) && it.status !== f.status) return false;

    if (f.range !== "all") {
      if (f.range === "no_date") {
        if (it.due_date_local) return false;
      } else {
        if (!it.due_date_local) return false;
        const d = parseLocalYMD(it.due_date_local);
        const diff = Math.round((d - t0) / 86400000);
        if (f.range === "week") {
          const start=state.overview?.week_start || fmtDateYMD(weekStart);
          const end=state.overview?.week_end || fmtDateYMD(weekEnd);
          if (it.due_date_local<start || it.due_date_local>end) return false;
        }
        if (f.range === "7d" && !(diff >= 0 && diff <= 7)) return false;
        if (f.range === "14d" && !(diff >= 0 && diff <= 14)) return false;
        if (f.range === "past" && !(diff < 0)) return false;
      }
    }

    if (q) {
      const hay = `${it.title} ${it.course_code} ${it.course_name} ${(it.module_names || []).join(" ")} ${it.item_type} ${it.description_text || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (f.sort === "due") items.sort((a, b) => (a.due_at || "9999").localeCompare(b.due_at || "9999"));
  else if (f.sort === "course") items.sort((a, b) => a.course_code.localeCompare(b.course_code) || (a.due_at || "9999").localeCompare(b.due_at || "9999"));
  else if (f.sort === "points") items.sort((a, b) => (b.points_possible || 0) - (a.points_possible || 0));
  else if (f.sort === "status") items.sort((a, b) => a.status.localeCompare(b.status) || (a.due_at || "9999").localeCompare(b.due_at || "9999"));
  return items;
}

function renderAssignments() {
  const courses = visibleOrderedCourses(state.assignments?.courses || []);
  const f = state.assignFilters;
  const items = getFilteredAssignments();
  const totalSubmitted = (state.assignments?.items || []).filter((x) => x.completed).length;

  const sourcePills = [
    ["all", "All"],
    ["assignment", "Assignments"],
    ["modules", "In Modules"],
    ["module_only", "Module-Only"],
    ["quiz", "Quizzes"],
    ["discussion", "Discussions"],
    ["external_tool", "External Tools"],
  ].map(([val, label]) => `<button class="pill-btn ${f.source === val ? "active" : ""}" data-src="${val}">${label}</button>`).join("");

  let listHtml = "";
  if (!items.length) {
    listHtml = `<div class="empty-state"><strong>No matching items</strong>${f.hideSubmitted ? "Try unchecking 'Hide turned in' or adjusting your filters." : "Try adjusting your filters or search query."}</div>`;
  } else if (f.group === "course") {
    const groups = new Map();
    for (const it of items) {
      if (!groups.has(it.course_code)) groups.set(it.course_code, { color: it.course_color, name: it.course_name, items: [] });
      groups.get(it.course_code).items.push(it);
    }
    listHtml = Array.from(groups.entries()).map(([code, g]) => `
      <div class="group-header"><span class="course-dot" style="background:${esc(g.color)}"></span>${esc(code)} · ${esc(g.name)} (${g.items.length})</div>
      ${g.items.map(renderItemRow).join("")}
    `).join("");
  } else if (f.group === "date") {
    const groups = new Map();
    for (const it of items) {
      const key = it.due_date_local || "no_date";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(it);
    }
    listHtml = Array.from(groups.entries()).map(([key, g]) => `
      <div class="group-header">${key === "no_date" ? "No Due Date" : esc(friendlyDate(key))} (${g.length})</div>
      ${g.map(renderItemRow).join("")}
    `).join("");
  } else {
    listHtml = items.map(renderItemRow).join("");
  }

  $("#viewContainer").innerHTML = `
    <div class="toolbar">
      <div class="pill-group">${sourcePills}</div>
      <label class="toggle-chip ${f.hideSubmitted ? "active" : ""}" title="Hide submitted, graded, and excused items">
        <input type="checkbox" id="hideSubmittedToggle" ${f.hideSubmitted ? "checked" : ""} />
        <span>Hide turned in / submitted (${totalSubmitted})</span>
      </label>
    </div>
    <div class="toolbar">
      <select class="select-ctrl" id="filterCourse">
        <option value="all">All Courses</option>
        ${courses.map((c) => `<option value="${c.course_id}" ${f.course === String(c.course_id) ? "selected" : ""}>${esc(courseLabel(c))}</option>`).join("")}
      </select>
      <select class="select-ctrl" id="filterStatus">
        <option value="all" ${f.status === "all" ? "selected" : ""}>All Statuses</option>
        <option value="open" ${f.status === "open" ? "selected" : ""}>Open / Unsubmitted</option>
        <option value="overdue_missing" ${f.status === "overdue_missing" ? "selected" : ""}>Overdue &amp; Missing</option>
        <option value="due_soon" ${f.status === "due_soon" ? "selected" : ""}>Due Soon (48h)</option>
        <option value="submitted" ${f.status === "submitted" ? "selected" : ""}>Submitted</option>
        <option value="graded" ${f.status === "graded" ? "selected" : ""}>Graded</option>
        <option value="no_due_date" ${f.status === "no_due_date" ? "selected" : ""}>No Due Date</option>
      </select>
      <select class="select-ctrl" id="filterRange">
        <option value="all" ${f.range === "all" ? "selected" : ""}>Any Date</option>
        <option value="week" ${f.range === "week" ? "selected" : ""}>This Week (Mon–Sun)</option>
        <option value="7d" ${f.range === "7d" ? "selected" : ""}>Next 7 Days</option>
        <option value="14d" ${f.range === "14d" ? "selected" : ""}>Next 14 Days</option>
        <option value="past" ${f.range === "past" ? "selected" : ""}>Past Dates</option>
        <option value="no_date" ${f.range === "no_date" ? "selected" : ""}>No Due Date</option>
      </select>
      <select class="select-ctrl" id="filterSort">
        <option value="due" ${f.sort === "due" ? "selected" : ""}>Sort: Due Date</option>
        <option value="course" ${f.sort === "course" ? "selected" : ""}>Sort: Course</option>
        <option value="points" ${f.sort === "points" ? "selected" : ""}>Sort: Points</option>
        <option value="status" ${f.sort === "status" ? "selected" : ""}>Sort: Status</option>
      </select>
      <select class="select-ctrl" id="filterGroup">
        <option value="none" ${f.group === "none" ? "selected" : ""}>Flat List</option>
        <option value="date" ${f.group === "date" ? "selected" : ""}>Group by Date</option>
        <option value="course" ${f.group === "course" ? "selected" : ""}>Group by Course</option>
      </select>
      <button class="btn btn-sm btn-ghost" id="resetAssignFilters">Reset Filters</button>
    </div>

    <div class="card">
      <div class="card-header">
        <h2 class="card-title">Showing ${items.length} of ${state.assignments?.total_unfiltered || 0} items</h2>
        <span style="font-size:12px;color:var(--text-muted)">Assignments + Modules merged &amp; deduplicated</span>
      </div>
      <div class="item-list">${listHtml}</div>
    </div>
  `;

  $$("[data-src]").forEach((btn) => btn.addEventListener("click", () => { f.source = btn.dataset.src; persistUiState(); renderAssignments(); }));
  $("#hideSubmittedToggle").addEventListener("change", (e) => {
    f.hideSubmitted = e.target.checked;
    localStorage.setItem("canvas_hide_submitted", f.hideSubmitted ? "1" : "0");
    renderAssignments();
  });
  $("#filterCourse").addEventListener("change", (e) => { f.course = e.target.value; persistUiState(); renderAssignments(); });
  $("#filterStatus").addEventListener("change", (e) => { f.status = e.target.value; persistUiState(); renderAssignments(); });
  $("#filterRange").addEventListener("change", (e) => { f.range = e.target.value; persistUiState(); renderAssignments(); });
  $("#filterSort").addEventListener("change", (e) => { f.sort = e.target.value; persistUiState(); renderAssignments(); });
  $("#filterGroup").addEventListener("change", (e) => { f.group = e.target.value; persistUiState(); renderAssignments(); });
  $("#resetAssignFilters").addEventListener("click", () => {
    f.course = f.source = f.status = f.range = "all";
    f.sort = "due";
    f.group = "none";
    f.hideSubmitted = false;
    state.search = "";
    $("#globalSearch").value = "";
    localStorage.setItem("canvas_hide_submitted", "0");
    persistUiState();
    renderAssignments();
  });
  bindItemRows();
}

/* ---------------- MODULES ---------------- */
function renderModules() {
  const groups = visibleOrderedCourses(state.modules?.modules_by_course || []);
  if (!groups.length) {
    $("#viewContainer").innerHTML = `<div class="card"><div class="empty-state"><strong>No visible modules</strong>Click Customize on Overview to show your classes.</div></div>`;
    return;
  }
  if (!state.selectedModuleCourse || !groups.some((g) => g.course_id === state.selectedModuleCourse)) {
    state.selectedModuleCourse = groups[0].course_id;
  }
  const active = groups.find((g) => g.course_id === state.selectedModuleCourse);
  const q = state.search.trim().toLowerCase();

  const courseTabs = groups.map((g) => `
    <button class="pill-btn ${g.course_id === active.course_id ? "active" : ""}" data-mod-course="${g.course_id}" style="display:flex;align-items:center;gap:6px;max-width:260px;" title="${esc(g.course_name)}">
      <span class="course-dot" style="background:${esc(g.color)}"></span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(courseLabel(g))}</span>
    </button>
  `).join("");

  const modsHtml = (active.modules || []).map((mod) => {
    const items = (mod.items || []).filter((it) => !q || it.title.toLowerCase().includes(q) || mod.name.toLowerCase().includes(q));
    if (q && !items.length) return "";
    const pct = mod.items_count > 0 ? Math.round((mod.completed_count / mod.items_count) * 100) : 0;
    const isCollapsed = state.collapsedModules.has(mod.module_id);
    return `
      <div class="card module-card">
        <button class="module-header" data-toggle-mod="${mod.module_id}">
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="chevron ${!isCollapsed ? "open" : ""}">${ICONS.chevron}</span>
            <strong>${esc(mod.name)}</strong>
            ${mod.unlock_at ? `<span class="badge badge-neutral">Unlocks ${esc(mod.unlock_at)}</span>` : ""}
          </div>
          <div class="module-progress">
            <span>${mod.completed_count}/${mod.items_count} done</span>
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
        </button>
        <div class="collapse-wrap ${!isCollapsed ? "open" : ""}">
          <div class="collapse-inner">
            <div class="module-items">
              ${items.map((it) => {
                if (it.type === "SubHeader") {
                  return `<div class="mod-item subheader" style="padding-left:${18 + (it.indent || 0) * 18}px">${esc(it.title)}</div>`;
                }
                return `
                  <div class="mod-item" style="padding-left:${18 + (it.indent || 0) * 18}px" data-mod-item="${esc(JSON.stringify({ ...it, course_code: active.course_code, course_name: active.course_name, course_color: active.color, module_name: mod.name }))}">
                    <span class="mod-check ${it.completed ? "done" : ""}">${it.completed ? ICONS.check : ""}</span>
                    <span class="mod-icon">${itemIcon(it.type)}</span>
                    <div class="item-main">
                      <div class="item-title">${esc(it.title)}</div>
                      <div class="item-sub"><span>${esc(it.type)}</span>${it.due_display ? `<span>· Due ${esc(it.due_display)}</span>` : ""}</div>
                    </div>
                    <div class="item-right">
                      ${it.status && it.status !== "header" && it.status !== "no_due_date" ? `<span class="badge badge-${esc(it.status)}">${esc(statusLabel(it.status))}</span>` : ""}
                      ${it.points_possible != null ? `<span class="item-score">${it.score != null ? `${it.score} / ` : ""}${it.points_possible} pts</span>` : ""}
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        </div>
      </div>
    `;
  }).join("");

  $("#viewContainer").innerHTML = `
    <div class="toolbar" style="justify-content:space-between;">
      <div class="pill-group">${courseTabs}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-ghost" id="modExpandAllBtn">Expand All</button>
        <button class="btn btn-sm btn-ghost" id="modCollapseAllBtn">Collapse All</button>
        <a class="btn btn-sm btn-ghost" href="${esc(active.modules_url)}" target="_blank" rel="noopener noreferrer">Open ${esc(courseLabel(active))} Modules in Canvas ↗</a>
      </div>
    </div>
    ${modsHtml || `<div class="card"><div class="empty-state"><strong>No modules match</strong>This course has no published modules matching your filter.</div></div>`}
  `;

  $$("[data-mod-course]").forEach((btn) => btn.addEventListener("click", () => {
    state.selectedModuleCourse = Number(btn.dataset.modCourse);
    persistUiState();
    renderModules();
  }));
  $("#modExpandAllBtn")?.addEventListener("click", () => {
    (active.modules || []).forEach((m) => state.collapsedModules.delete(m.module_id));
    persistUiState();
    renderModules();
  });
  $("#modCollapseAllBtn")?.addEventListener("click", () => {
    (active.modules || []).forEach((m) => state.collapsedModules.add(m.module_id));
    persistUiState();
    renderModules();
  });
  $$("[data-toggle-mod]").forEach((btn) => btn.addEventListener("click", () => {
    const id = Number(btn.dataset.toggleMod);
    if (state.collapsedModules.has(id)) state.collapsedModules.delete(id);
    else state.collapsedModules.add(id);
    persistUiState();
    renderModules();
  }));
  $$("[data-mod-item]").forEach((el) => el.addEventListener("click", () => {
    const mi = JSON.parse(el.dataset.modItem);
    openDetailDrawer({
      title: mi.title,
      course_code: mi.course_code,
      course_name: mi.course_name,
      course_color: mi.course_color,
      item_type: mi.type,
      status: mi.status,
      due_display: mi.due_display,
      points_possible: mi.points_possible,
      score: mi.score,
      submitted: mi.completed,
      module_names: [mi.module_name],
      html_url: mi.html_url || mi.external_url,
      description_text: `Module item (${mi.type}) inside "${mi.module_name}".`,
    });
  }));
}

/* ---------------- CALENDAR ---------------- */
function calendarFetchBounds() {
  const a = state.calAnchor;
  if (state.calMode === "week") {
    const start = new Date(a);
    start.setDate(a.getDate() - a.getDay());
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return [fmtDateYMD(start), fmtDateYMD(end)];
  }
  const first = new Date(a.getFullYear(), a.getMonth(), 1);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  const last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  const end = new Date(last);
  end.setDate(last.getDate() + (6 - last.getDay()));
  if (state.calMode === "agenda") {
    return [fmtDateYMD(first), fmtDateYMD(new Date(a.getFullYear(), a.getMonth() + 2, 0))];
  }
  return [fmtDateYMD(start), fmtDateYMD(end)];
}

async function fetchAndRenderCalendar(force = false) {
  const [start, end] = calendarFetchBounds();
  const key = `${state.demo}:${start}:${end}`;
  if (!force && state.calendarCache.has(key)) {
    state.calendar = state.calendarCache.get(key);
    renderCalendar();
    return;
  }
  try {
    const data = await apiGet(`/api/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
    if (state.view !== "calendar" || key !== [state.demo,...calendarFetchBounds()].join(":")) return;
    state.calendar = data;
    state.calendarCache.set(key, data);
    if (state.calendarCache.size>12) state.calendarCache.delete(state.calendarCache.keys().next().value);
    renderCalendar();
  } catch (err) {
    if (state.view !== "calendar" || key !== [state.demo,...calendarFetchBounds()].join(":")) return;
    if (state.calendar) {
      state.calendar={...state.calendar,start,end,events:state.calendar.events.filter(e=>e.date>=start && e.date<=end)};
      renderCalendar();
      showSyncNote("Calendar unavailable · Only saved events and local classes are shown.");
    } else renderError(err);
  }
}

function buildSyllabusScheduleEvents(startYmd, endYmd, includeHidden = false) {
  if (!includeHidden && !state.calShowSchedule) return [];
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const allCourses = visibleOrderedCourses(getAllKnownCourses());
  const byId = new Map(allCourses.map((c) => [String(c.course_id), c]));
  const start = parseLocalYMD(startYmd);
  const end = parseLocalYMD(endYmd);
  const out = [];

  for (const cid of byId.keys()) {
    const syl=state.syllabi?.[cid];
    const course = byId.get(String(cid));
    if (!course) continue;
    const sched = meetingFor(cid);
    const days = sched.days || [];
    if (!days.length) continue;
    const daySet = new Set(days.map((d) => String(d).slice(0, 3).toLowerCase()));
    const verdict = attendanceFor(cid).verdict;
    const tag = verdict === "must_go" ? " [MUST GO]" : verdict === "optional" ? " [Check policy]" : "";
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      if (daySet.has(dayNames[d.getDay()].toLowerCase())) {
        const ymd = fmtDateYMD(d);
        out.push({
          id: `sched:${cid}:${ymd}`,
          raw_id: `sched-${cid}-${ymd}`,
          type: "event",
          is_schedule: true,
          title: `${courseLabel(course)}${tag}`,
          context_code: `course_${cid}`,
          course_id: Number(cid),
          course_code: courseLabel(course),
          course_name: course.name || courseLabel(course),
          color: course.color || "#2563eb",
          all_day: !sched.start_time,
          date: ymd,
          start_at: null,
          start_time: sched.start_time || "Class",
          start_display: `${friendlyDate(ymd)} · ${sched.start_time || "Class"}${sched.end_time ? ` – ${sched.end_time}` : ""}`,
          end_time: sched.end_time || null,
          location_name: sched.location || null,
          html_url: course.html_url || null,
          description_text: `Recurring class meeting from syllabus.${attendanceFor(cid).explanation ? ` Attendance: ${attendanceFor(cid).explanation}` : ""}`,
          status: null,
          submitted: false,
        });
      }
    }
  }
  return out;
}

function renderCalendar() {
  const cal = state.calendar;
  const schedEvents = buildSyllabusScheduleEvents(cal.start, cal.end);
  const events = [...(cal?.events || []), ...schedEvents].filter((e) => {
    if (state.calHiddenContexts.has(e.context_code)) return false;
    if (e.type === "event" && !state.calShowEvents) return false;
    if (e.type === "assignment" && !state.calShowAssignments) return false;
    if (state.calHideSubmitted && e.type === "assignment" && e.submitted) return false;
    if (state.search && !`${e.title} ${e.course_code} ${e.location_name || ""}`.toLowerCase().includes(state.search.toLowerCase())) return false;
    return true;
  });

  const byDate = new Map();
  for (const ev of events) {
    if (!ev.date) continue;
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  }

  for (const day of byDate.values()) day.sort((a,b)=>
    (clockMinutes(a.start_time) ?? -1) - (clockMinutes(b.start_time) ?? -1));
  const courses = visibleOrderedCourses(cal?.courses || []);
  const personalCtx = cal?.user_context || "user_demo";
  const sidebarHtml = `
    <div class="card cal-sidebar">
      <div class="cal-sidebar-top">
        <div class="cal-filter-title" style="margin:0">Filters</div>
        <button class="btn btn-sm btn-ghost" id="calHideSidebarBtn" style="padding:2px 7px;font-size:11.5px" title="Hide filters sidebar">‹ Hide</button>
      </div>
      <div>
        <label class="cal-check"><input type="checkbox" id="calTypeAssign" ${state.calShowAssignments ? "checked" : ""}> Assignments &amp; Quizzes</label>
        <label class="cal-check"><input type="checkbox" id="calTypeEvent" ${state.calShowEvents ? "checked" : ""}> Calendar Events</label>
        <label class="cal-check"><input type="checkbox" id="calShowSched" ${state.calShowSchedule ? "checked" : ""}> Class Schedule (Syllabus)</label>
        <label class="cal-check"><input type="checkbox" id="calHideSub" ${state.calHideSubmitted ? "checked" : ""}> Hide turned in / submitted</label>
      </div>
      <div>
        <div class="cal-filter-title">Calendars</div>
        <label class="cal-check">
          <input type="checkbox" data-cal-ctx="${esc(personalCtx)}" ${!state.calHiddenContexts.has(personalCtx) ? "checked" : ""}>
          <span class="course-dot" style="background:#64748b"></span>
          <span>Personal</span>
        </label>
        ${courses.map((c) => {
          const ctx = `course_${c.course_id}`;
          return `
            <label class="cal-check">
              <input type="checkbox" data-cal-ctx="${ctx}" ${!state.calHiddenContexts.has(ctx) ? "checked" : ""}>
              <span class="course-dot" style="background:${esc(c.color)}"></span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(courseLabel(c))}</span>
            </label>
          `;
        }).join("")}
      </div>
      <div style="font-size:11.5px;color:var(--text-muted);line-height:1.4;">
        Pulled directly from Canvas <code>/calendar_events</code> (${esc(cal?.timezone || "America/Chicago")}).
      </div>
    </div>
  `;

  const todayYMD = fmtDateYMD(new Date());
  const heading = state.calMode === "week"
    ? `Week of ${parseLocalYMD(cal.start).toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${parseLocalYMD(cal.end).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
    : state.calAnchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  let bodyHtml = "";
  if (state.calMode === "month") {
    const start = parseLocalYMD(cal.start);
    const end = parseLocalYMD(cal.end);
    const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const cells = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const ymd = fmtDateYMD(d);
      const outside = d.getMonth() !== state.calAnchor.getMonth();
      const dayEvents = byDate.get(ymd) || [];
      const shown = dayEvents.slice(0, 3);
      const extra = dayEvents.length - shown.length;
      cells.push(`
        <div class="cal-cell ${outside ? "outside" : ""} ${ymd === todayYMD ? "today" : ""}">
          <button class="cal-day-num dayNumber" data-cal-day="${ymd}" aria-label="View ${ymd}">${d.getDate()}</button>
          ${overlaps(dayEvents).size ? '<small class="conflict">Overlap</small>' : ""}
          ${shown.map((ev) => `
            <button class="cal-pill ${ev.submitted ? "completed" : ""}" style="border-left-color:${esc(ev.color)}" data-cal-ev="${esc(ev.id)}" title="${esc(ev.title)}">
              <span class="cal-pill-title">${ev.type === "event" ? "● " : ""}${esc(ev.title)}</span>
              ${!ev.all_day && ev.start_time ? `<span class="cal-pill-time">${esc(ev.start_time.replace(":00 ", " ").replace(" PM", "p").replace(" AM", "a"))}</span>` : ""}
            </button>
          `).join("")}
          ${extra > 0 ? `<button class="cal-more" data-cal-day="${ymd}">+${extra} more</button>` : ""}
        </div>
      `);
    }
    bodyHtml = `<div class="cal-grid">${dows.map((w) => `<div class="cal-dow">${w}</div>`).join("")}${cells.join("")}</div>`;
  } else if (state.calMode === "week") {
    const start = parseLocalYMD(cal.start);
    const cols = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const ymd = fmtDateYMD(d);
      const dayEvents = byDate.get(ymd) || [];
      cols.push(`
        <div class="week-col ${ymd === todayYMD ? "today" : ""}">
          <div class="week-col-head">
            <div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase">${d.toLocaleDateString(undefined, { weekday: "short" })}</div>
            <div style="font-size:18px;font-weight:700">${d.getDate()}</div>
          </div>
          ${dayEvents.length ? dayEvents.map((ev) => `
            <button class="week-event-card" style="border-left-color:${esc(ev.color)}" data-cal-ev="${esc(ev.id)}">
              <div style="font-size:10.5px;font-weight:700;color:var(--text-muted)">${esc(ev.start_time || "All day")} · ${esc(ev.course_code)}</div>
              <div style="font-weight:600;margin-top:2px">${esc(ev.title)}</div>
              ${ev.location_name ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;display:flex;align-items:center;gap:4px;">${uiIcon("pin")}<span>${esc(ev.location_name)}</span></div>` : ""}
            </button>
          `).join("") : `<div style="font-size:11.5px;color:var(--text-muted);text-align:center;padding:12px 0">—</div>`}
        </div>
      `);
    }
    bodyHtml = `<div class="week-grid">${cols.join("")}</div>`;
  } else {
    const dates = Array.from(byDate.keys()).sort();
    bodyHtml = dates.length ? dates.map((ymd) => `
      <div class="agenda-day">
        <div class="agenda-date-head">${esc(friendlyDate(ymd))}</div>
        ${byDate.get(ymd).map((ev) => `
          <div class="item-row" data-cal-ev="${esc(ev.id)}">
            <span class="item-accent" style="background:${esc(ev.color)}"></span>
            <div class="item-main">
              <div class="item-title">${ev.type === "event" ? uiIcon("calendar", "ui-icon-calendar") : uiIcon("assignment", "ui-icon-assign")} ${esc(ev.title)}</div>
              <div class="item-sub">
                <span style="font-weight:600">${esc(ev.course_code)}</span>
                <span>· ${esc(ev.type === "event" ? "Calendar Event" : "Assignment")}</span>
                ${ev.location_name ? `<span>· ${esc(ev.location_name)}</span>` : ""}
              </div>
            </div>
            <div class="item-right">
              ${ev.status ? `<span class="badge badge-${esc(ev.status)}">${esc(statusLabel(ev.status))}</span>` : ""}
              <span class="item-due">${esc(ev.start_time || "All day")}${ev.end_time ? ` – ${esc(ev.end_time)}` : ""}</span>
            </div>
          </div>
        `).join("")}
      </div>
    `).join("") : `<div class="empty-state"><strong>No calendar items</strong>No events or assignments returned in this date range.</div>`;
  }

  $("#viewContainer").innerHTML = `
    <div class="calendar-layout ${state.calSidebarCollapsed ? "cal-sidebar-collapsed" : ""}">
      ${sidebarHtml}
      <div class="card cal-main">
        <div class="cal-toolbar">
          <div class="cal-nav">
            <button class="btn btn-sm btn-ghost" id="calToggleSidebarBtn" title="Toggle calendar filters sidebar">
              ${state.calSidebarCollapsed ? "▸ Filters" : "◂ Filters"}
            </button>
            <button class="btn btn-sm btn-ghost" id="calPrev" aria-label="Previous">‹</button>
            <button class="btn btn-sm btn-ghost" id="calToday">Today</button>
            <button class="btn btn-sm btn-ghost" id="calNext" aria-label="Next">›</button>
            <h2 class="cal-heading">${esc(heading)}</h2>
          </div>
          <div class="pill-group">
            <button class="pill-btn ${state.calMode === "month" ? "active" : ""}" data-cal-mode="month">Month</button>
            <button class="pill-btn ${state.calMode === "week" ? "active" : ""}" data-cal-mode="week">Week</button>
            <button class="pill-btn ${state.calMode === "agenda" ? "active" : ""}" data-cal-mode="agenda">Agenda</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    </div>
  `;

  const toggleCalSidebar = () => {
    state.calSidebarCollapsed = !state.calSidebarCollapsed;
    localStorage.setItem("canvas_cal_sidebar_collapsed", state.calSidebarCollapsed ? "1" : "0");
    renderCalendar();
  };
  $("#calToggleSidebarBtn").addEventListener("click", toggleCalSidebar);
  $("#calHideSidebarBtn")?.addEventListener("click", toggleCalSidebar);
  $("#calPrev").addEventListener("click", () => {
    if (state.calMode === "week") state.calAnchor.setDate(state.calAnchor.getDate() - 7);
    else state.calAnchor.setMonth(state.calAnchor.getMonth() - 1);
    fetchAndRenderCalendar();
  });
  $("#calNext").addEventListener("click", () => {
    if (state.calMode === "week") state.calAnchor.setDate(state.calAnchor.getDate() + 7);
    else state.calAnchor.setMonth(state.calAnchor.getMonth() + 1);
    fetchAndRenderCalendar();
  });
  $("#calToday").addEventListener("click", () => { state.calAnchor = new Date(); fetchAndRenderCalendar(); });
  $$("[data-cal-mode]").forEach((btn) => btn.addEventListener("click", () => { state.calMode = btn.dataset.calMode; persistUiState(); fetchAndRenderCalendar(); }));
  $("#calTypeAssign").addEventListener("change", (e) => { state.calShowAssignments = e.target.checked; persistUiState(); renderCalendar(); });
  $("#calTypeEvent").addEventListener("change", (e) => { state.calShowEvents = e.target.checked; persistUiState(); renderCalendar(); });
  $("#calShowSched").addEventListener("change", (e) => {
    state.calShowSchedule = e.target.checked;
    localStorage.setItem("canvas_cal_show_schedule", state.calShowSchedule ? "1" : "0");
    renderCalendar();
  });
  $("#calHideSub").addEventListener("change", (e) => {
    state.calHideSubmitted = e.target.checked;
    localStorage.setItem("canvas_cal_hide_submitted", state.calHideSubmitted ? "1" : "0");
    renderCalendar();
  });
  $$("[data-cal-ctx]").forEach((cb) => cb.addEventListener("change", (e) => {
    if (e.target.checked) state.calHiddenContexts.delete(cb.dataset.calCtx);
    else state.calHiddenContexts.add(cb.dataset.calCtx);
    persistUiState();
    renderCalendar();
  }));

  const evMap = new Map(events.map((e) => [e.id, e]));
  $$("[data-cal-ev]").forEach((el) => el.addEventListener("click", () => {
    const ev = evMap.get(el.dataset.calEv);
    if (ev) {
      openDetailDrawer({
        title: ev.title,
        course_code: ev.course_code,
        course_name: ev.course_name,
        course_color: ev.color,
        item_type: ev.type === "event" ? "Calendar Event" : "Assignment",
        status: ev.status,
        due_display: ev.start_display + (ev.end_time ? ` – ${ev.end_time}` : ""),
        points_possible: ev.points_possible,
        score: ev.score,
        submitted: ev.submitted,
        location_name: ev.location_name,
        html_url: ev.html_url,
        description_html: ev.description_html,
        description_text: ev.description_text,
      });
    }
  }));
  $$("[data-cal-day]").forEach((btn) => btn.addEventListener("click", () => {
    showDay(btn.dataset.calDay, byDate.get(btn.dataset.calDay) || []);
  }));
}

/* ---------------- GRADES & WHAT-IF (COLLAPSIBLE CLASSES) ---------------- */
function computeProjected(course) {
  let earned = 0, possible = 0, modified = false;
  for (const r of course.items) {
    const hasWi = Object.prototype.hasOwnProperty.call(state.whatIfScores, r.id);
    const val = hasWi ? state.whatIfScores[r.id] : r.score;
    if (hasWi) modified = true;
    if (val !== null && val !== undefined && !Number.isNaN(val) && r.points_possible > 0) {
      earned += Number(val);
      possible += Number(r.points_possible);
    }
  }
  return {
    earned: Math.round(earned * 100) / 100,
    possible: Math.round(possible * 100) / 100,
    pct: possible > 0 ? Math.round((earned / possible) * 10000) / 100 : null,
    modified,
  };
}

function renderGrades() {
  const allCourses = state.grades?.courses || [];
  const courses = visibleOrderedCourses(allCourses);
  if (!courses.length) {
    $("#viewContainer").innerHTML = `<div class="card"><div class="empty-state"><strong>No visible classes</strong>Click Customize to show your classes.</div></div>`;
    return;
  }

  const currentGpa = computeGpa(courses, false);
  const projectedGpa = computeGpa(courses, true);
  const gpaChanged = projectedGpa.gpa !== currentGpa.gpa;

  const html = courses.map((c) => {
    const proj = computeProjected(c);
    const open = !state.collapsedGradeCourses.has(c.course_id);
    const creds = defaultCourseCredits(c);
    const coursePts = letterToGpa(c.current_grade, c.current_score);
    return `
      <div class="course-accordion" style="margin-bottom:14px;">
        <div class="course-stripe" style="background:${esc(c.color)}"></div>
        <div class="course-acc-header" role="button" tabindex="0" data-grade-toggle="${c.course_id}" aria-expanded="${open}">
          <div class="course-acc-left">
            <span class="chevron ${open ? "open" : ""}">${ICONS.chevron}</span>
            <div class="course-acc-titles">
              <div class="course-code">${esc(meetingLabel(c.course_id))}</div>
              <h2 class="course-name">${esc(c.course_name)}</h2>
              ${teacherHtml(c)}
            </div>
          </div>
          <div class="course-acc-right">
            ${attendanceBadgeHtml(c.course_id)}
            <label class="badge badge-neutral" style="gap:5px;cursor:pointer;" onclick="event.stopPropagation()" title="Credit hours (set to 0 to exclude from GPA)">
              <span>Cr:</span>
              <input type="number" min="0" max="6" step="1" class="whatif-input" style="width:44px;padding:1px 4px;font-size:11.5px;" data-credit-course="${c.course_id}" value="${creds}" />
            </label>
            <span class="grade-pill">Canvas: ${c.current_score != null ? `${c.current_score}%` : "—"}${c.current_grade ? ` (${esc(c.current_grade)})` : ""}${coursePts !== null && creds > 0 ? ` · ${coursePts.toFixed(1)}` : ""}</span>
            <span class="badge ${proj.modified ? "badge-upcoming" : "badge-neutral"}" id="proj-${c.course_id}">
              ${proj.modified ? "What-If: " : "Points: "}${proj.pct != null ? `${proj.pct}%` : "—"} (${proj.earned}/${proj.possible})
            </span>
            ${emailTeacherBtn(c)}
            <a class="btn btn-sm btn-ghost" href="${esc(c.grades_url)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">Canvas Grades ↗</a>
          </div>
        </div>
        <div class="collapse-wrap ${open ? "open" : ""}">
          <div class="collapse-inner">
            <div style="border-top:1px solid var(--border);overflow-x:auto;">
              <div style="display:flex;justify-content:flex-end;padding:8px 16px;background:var(--surface-subtle);border-bottom:1px solid var(--border);">
                <button class="btn btn-sm btn-ghost" data-reset-whatif="${c.course_id}">Reset What-If Scores</button>
              </div>
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th style="text-align:right">Score / What-If</th>
                    <th style="text-align:right">Out of</th>
                  </tr>
                </thead>
                <tbody>
                  ${c.items.map((r) => {
                    const hasWi = Object.prototype.hasOwnProperty.call(state.whatIfScores, r.id);
                    const val = hasWi ? state.whatIfScores[r.id] : (r.score != null ? roundScore(r.score) : "");
                    return `
                      <tr>
                        <td><a href="${esc(r.html_url)}" target="_blank" rel="noopener noreferrer" style="color:var(--text);font-weight:500">${esc(r.title)}</a></td>
                        <td style="color:var(--text-muted);white-space:nowrap">${esc(r.due_display || "—")}</td>
                        <td><span class="badge badge-${esc(r.status)}">${esc(statusLabel(r.status))}</span></td>
                        <td style="text-align:right">
                          <input type="number" step="0.5" min="0" class="whatif-input ${hasWi ? "modified" : ""}" data-wi-id="${esc(r.id)}" data-wi-course="${c.course_id}" value="${esc(val)}" placeholder="—" />
                        </td>
                        <td style="text-align:right;font-variant-numeric:tabular-nums;color:var(--text-muted)">${r.points_possible}</td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join("");

  $("#viewContainer").innerHTML = `
    <div class="kpi-grid" style="grid-template-columns:repeat(3, minmax(0, 1fr));margin-bottom:14px;">
      <div class="kpi-card">
        <div class="kpi-label">Est. Term GPA (4.0 Scale)</div>
        <div class="kpi-value accent" id="gradesCurrentGpa">${currentGpa.gpa !== null ? currentGpa.gpa.toFixed(2) : "—"}</div>
        <div class="kpi-sub">${currentGpa.counted} class${currentGpa.counted === 1 ? "" : "es"} · ${currentGpa.totalCredits} credits</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Projected What-If GPA</div>
        <div class="kpi-value" id="gradesProjGpa">${projectedGpa.gpa !== null ? projectedGpa.gpa.toFixed(2) : "—"}</div>
        <div class="kpi-sub" id="gradesProjSub">${gpaChanged ? "Updated from your What-If edits" : "Edit any score below to preview"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">GPA Controls</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-sm btn-ghost" id="gradesCustomizeBtn">Customize</button>
          <button class="btn btn-sm btn-ghost" id="gradesExpandAll">Expand All</button>
          <button class="btn btn-sm btn-ghost" id="gradesCollapseAll">Collapse All</button>
        </div>
        <div class="kpi-sub">Set <code>Cr: 0</code> to exclude non-credit classes.</div>
      </div>
    </div>
    ${html}
  `;

  const updateGpaCards = () => {
    const cur = computeGpa(courses, false);
    const proj = computeGpa(courses, true);
    const curEl = $("#gradesCurrentGpa");
    const projEl = $("#gradesProjGpa");
    const subEl = $("#gradesProjSub");
    if (curEl) curEl.textContent = cur.gpa !== null ? cur.gpa.toFixed(2) : "—";
    if (projEl) projEl.textContent = proj.gpa !== null ? proj.gpa.toFixed(2) : "—";
    if (subEl) subEl.textContent = proj.gpa !== cur.gpa ? "Updated from your What-If edits" : "Edit any score below to preview";
  };

  $$("[data-credit-course]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const val = Math.max(0, Math.min(6, Number(inp.value) || 0));
      inp.value = String(val);
      state.courseCredits[String(inp.dataset.creditCourse)] = val;
      localStorage.setItem("canvas_course_credits", JSON.stringify(state.courseCredits));
      renderGrades();
    });
  });

  $("#gradesCustomizeBtn")?.addEventListener("click", openCoursesModal);
  $$("[data-grade-toggle]").forEach((btn) => {
    const toggle = (e) => {
      if (e?.target?.closest?.("[data-email-teacher], a, input, label")) return;
      const id = Number(btn.dataset.gradeToggle);
      if (state.collapsedGradeCourses.has(id)) state.collapsedGradeCourses.delete(id);
      else state.collapsedGradeCourses.add(id);
      persistUiState();
      renderGrades();
    };
    btn.addEventListener("click", toggle);
    btn.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target === btn) { e.preventDefault(); toggle(e); }
    });
  });
  $("#gradesExpandAll").addEventListener("click", () => { state.collapsedGradeCourses.clear(); persistUiState(); renderGrades(); });
  $("#gradesCollapseAll").addEventListener("click", () => {
    courses.forEach((c) => state.collapsedGradeCourses.add(c.course_id));
    persistUiState();
    renderGrades();
  });
  $$("[data-wi-id]").forEach((inp) => {
    inp.addEventListener("input", () => {
      const id = inp.dataset.wiId;
      if (inp.value.trim() === "") {
        delete state.whatIfScores[id];
        inp.classList.remove("modified");
      } else {
        state.whatIfScores[id] = Number(inp.value);
        inp.classList.add("modified");
      }
      const c = courses.find((x) => x.course_id === Number(inp.dataset.wiCourse));
      if (c) {
        const proj = computeProjected(c);
        const badge = $(`#proj-${c.course_id}`);
        badge.className = `badge ${proj.modified ? "badge-upcoming" : "badge-neutral"}`;
        badge.textContent = `${proj.modified ? "What-If: " : "Points: "}${proj.pct != null ? `${proj.pct}%` : "—"} (${proj.earned}/${proj.possible})`;
      }
      updateGpaCards();
    });
  });
  $$("[data-reset-whatif]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const c = courses.find((x) => x.course_id === Number(btn.dataset.resetWhatif));
      if (c) c.items.forEach((r) => delete state.whatIfScores[r.id]);
      toast("Reset What-If scores");
      renderGrades();
    });
  });
}

/* ---------------- SYLLABUS & SCHEDULE ---------------- */
function renderSyllabus() {
  const courses = visibleOrderedCourses(getAllKnownCourses());
  if (!courses.length) {
    $("#viewContainer").innerHTML = `<div class="card"><div class="empty-state"><strong>No visible classes</strong>Click Customize on Overview to show your classes.</div></div>`;
    return;
  }

  const cardsHtml = courses.map((c) => {
    const cid = String(c.course_id);
    const syl = state.syllabi?.[cid];
    const att=attendanceFor(cid);
    const verdict=att.verdict;
    const verdictLabel=att.label;
    const schedText=meetingFor(cid).location || "";
    const weights = (syl?.canvas_weights?.length ? syl.canvas_weights : syl?.weights) || [];
    const weightSource = syl?.canvas_weights?.length ? "Official Canvas Weights" : "From Syllabus";
    const maxWeight = Math.max(1, ...weights.map((w) => Number(w.weight_pct) || 0));
    const pasteOpen = state.openSyllabusPaste === cid;

    return `
      <div class="card syllabus-card">
        <div class="course-stripe" style="background:${esc(c.color)}"></div>
        <div class="card-header">
          <div style="min-width:0;flex:1;">
            <div class="course-code">${esc(meetingLabel(c.course_id))}</div>
            <h2 class="card-title">${esc(courseLabel(c))}</h2>
          </div>
          ${verdict ? `<span class="badge badge-verdict-${esc(verdict)}">${esc(verdictLabel)}</span>` : `<span class="badge badge-neutral">No syllabus</span>`}
        </div>

        <div class="card-body" style="display:flex;flex-direction:column;gap:12px;flex:1;">
          ${meetingEditor(cid)}
          ${syl ? `
            <div style="padding:10px 12px;border-radius:var(--radius-sm);background:var(--surface-subtle);border-left:3px solid ${verdict === "must_go" ? "var(--danger)" : verdict === "optional" ? "var(--success)" : "var(--warning)"};font-size:12.5px;">
              <strong style="display:block;margin-bottom:2px;">Can I skip? ${esc(verdictLabel)}</strong>
              <span style="color:var(--text-secondary)">${esc(att.explanation || "Check syllabus details.")}</span>
              ${att.free_absences != null ? `<div style="margin-top:4px;font-weight:600;">Free absences noted: ${esc(att.free_absences)}</div>` : ""}
            </div>
            ${schedText ? `<div class="schedule-chip">${uiIcon("calendar", "ui-icon-calendar")} <span>${esc(schedText)}</span></div>` : ""}
            ${weights.length ? `
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;">
                  <span>Grade Weights</span><span>${esc(weightSource)}</span>
                </div>
                <div class="weight-list">
                  ${weights.map((w) => `
                    <div class="weight-row">
                      <span>${esc(w.category)}</span>
                      <strong style="font-variant-numeric:tabular-nums;">${esc(w.weight_pct)}%</strong>
                      <div class="weight-bar"><div class="weight-bar-fill" style="width:${Math.min(100, (Number(w.weight_pct) / maxWeight) * 100)}%;background:${esc(c.color)}"></div></div>
                    </div>
                  `).join("")}
                </div>
              </div>
            ` : `<div style="font-size:12px;color:var(--text-muted);">No weighted breakdown found yet. Try <em>Pull from Canvas</em> or upload the PDF syllabus.</div>`}
            ${syl.late_policy ? `<div style="font-size:12px;color:var(--text-secondary);"><strong>Late policy:</strong> ${esc(syl.late_policy)}</div>` : ""}
            ${syl.summary ? `<div style="font-size:12px;color:var(--text-muted);">${esc(syl.summary)}</div>` : ""}
            ${(syl.key_dates || []).length ? `
              <div style="font-size:12px;color:var(--text-secondary);">
                <strong>Key dates:</strong> ${syl.key_dates.slice(0, 5).map((kd) => `${esc(kd.title)} (${esc(kd.date)})`).join(" · ")}
              </div>
            ` : ""}
          ` : `
            <div class="empty-state" style="padding:18px 10px;">
              <strong>Add syllabus for this class</strong>
              <p style="margin:4px 0 0;font-size:12.5px;">Pull official weights from Canvas or upload a PDF / DOCX / TXT syllabus to get attendance verdicts, grade weights, and auto-scheduled class times on your Calendar.</p>
            </div>
          `}

          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:6px;">
            <label class="btn btn-sm btn-primary" style="cursor:pointer;">
              Upload Syllabus
              <input type="file" accept=".pdf,.docx,.txt,.md,.html,.htm" hidden data-syl-file="${cid}" data-syl-name="${esc(courseLabel(c))}" />
            </label>
            <button type="button" class="btn btn-sm btn-ghost" data-syl-sync="${cid}">Pull from Canvas</button>
            <button type="button" class="btn btn-sm btn-ghost" data-syl-paste-toggle="${cid}">${pasteOpen ? "Hide Paste" : "Paste Text"}</button>
            ${syl ? `<button type="button" class="btn btn-sm btn-danger-ghost" data-syl-del="${cid}">Remove</button>` : ""}
          </div>
        </div>

        ${pasteOpen ? `
          <form class="paste-box" data-syl-paste-form="${cid}" data-syl-name="${esc(courseLabel(c))}">
            <textarea rows="5" placeholder="Paste syllabus text here (attendance policy, grading weights, meeting days/times)…"></textarea>
            <div style="display:flex;justify-content:flex-end;gap:6px;">
              <button type="submit" class="btn btn-sm btn-primary">Analyze Syllabus</button>
            </div>
          </form>
        ` : ""}
      </div>
    `;
  }).join("");

  $("#viewContainer").innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-body" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:14px;">Smart Syllabus Reader &amp; Attendance Advisor</strong>
          <p class="field-hint" style="margin:2px 0 0;">
            ${state.aiConfig?.gemini_configured
              ? "✓ Gemini PDF & syllabus reading active — uploads extract weights, late policy, instructor email, class schedule, and MUST GO / FLEXIBLE / OPTIONAL attendance verdicts automatically."
              : "Built-in DOCX/TXT analyzer active (plus Canvas official weights). Add a Gemini key in Settings for native PDF reading."}
          </p>
        </div>
        <button class="btn btn-sm btn-ghost" id="sylSyncAllBtn">Sync syllabi & weights</button>
      </div>
    </div>
    <div class="syllabus-grid">${cardsHtml}</div>
  `;

  const applySavedEmail = (cid, email) => {
    if (email && !state.savedTeacherEmails[String(cid)]) {
      state.savedTeacherEmails[String(cid)] = email;
      localStorage.setItem("canvas_teacher_emails", JSON.stringify(state.savedTeacherEmails));
    }
  };

  bindMeetings();
  $$("[data-syl-file]").forEach((inp) => inp.addEventListener("change", async () => {
    const file = inp.files?.[0];
    if (!file) return;
    const cid = inp.dataset.sylFile;
    toast(`Analyzing ${file.name}…`);
    const fd = new FormData();
    fd.append("course_id", cid);
    fd.append("course_name", inp.dataset.sylName || "");
    fd.append("file", file);
    try {
      const resp = await fetch("/api/syllabi/upload", { method: "POST", body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Upload failed");
      state.syllabi = data.syllabi || state.syllabi;
      applySavedEmail(cid, data.syllabus?.instructor_email);
      toast(`Analyzed ${file.name} ✓`);
      renderSyllabus();
    } catch (err) {
      toast(err.message || "Could not analyze syllabus");
    }
  }));

  $$("[data-syl-sync]").forEach((btn) => btn.addEventListener("click", async () => {
    const cid = btn.dataset.sylSync;
    btn.disabled = true;
    btn.textContent = "Pulling…";
    try {
      const resp = await fetch("/api/syllabi/sync-canvas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course_id: Number(cid) }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Sync failed");
      state.syllabi = data.syllabi || state.syllabi;
      applySavedEmail(cid, data.syllabus?.instructor_email);
      toast(data.found?"Canvas data updated":"No published data found. Try uploading the syllabus.");
      renderSyllabus();
    } catch (err) {
      toast(err.message || "Sync failed");
      btn.disabled = false;
      btn.textContent = "Pull from Canvas";
    }
  }));

  $("#sylSyncAllBtn")?.addEventListener("click", async () => {
    const btn = $("#sylSyncAllBtn");
    let synced=0,failed=0;
    btn.disabled = true;
    btn.textContent = "Pulling all…";
    for (const c of courses) {
      try {
        const resp = await fetch("/api/syllabi/sync-canvas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ course_id: Number(c.course_id) }),
        });
        const data = await resp.json();
        if (resp.ok && data.syllabi) {
          if (data.found) synced++;
          state.syllabi = data.syllabi;
          applySavedEmail(c.course_id, data.syllabus?.instructor_email);
        } else failed++;
      } catch { failed++; }
    }
    toast("Found data for "+synced+" of "+courses.length+" classes. "+failed+" sync errors.");
    renderSyllabus();
  });

  $$("[data-syl-paste-toggle]").forEach((btn) => btn.addEventListener("click", () => {
    const cid = btn.dataset.sylPasteToggle;
    state.openSyllabusPaste = state.openSyllabusPaste === cid ? null : cid;
    renderSyllabus();
  }));

  $$("[data-syl-paste-form]").forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cid = form.dataset.sylPasteForm;
    const text = form.querySelector("textarea").value.trim();
    if (!text) return toast("Paste syllabus text first");
    toast("Analyzing syllabus…");
    const fd = new FormData();
    fd.append("course_id", cid);
    fd.append("course_name", form.dataset.sylName || "");
    fd.append("text", text);
    const resp = await fetch("/api/syllabi/upload", { method: "POST", body: fd });
    const data = await resp.json();
    if (resp.ok) {
      state.syllabi = data.syllabi || state.syllabi;
      state.openSyllabusPaste = null;
      applySavedEmail(cid, data.syllabus?.instructor_email);
      toast("Syllabus analyzed ✓");
      renderSyllabus();
    } else {
      toast(data.error || "Analysis failed");
    }
  }));

  $$("[data-syl-del]").forEach((btn) => btn.addEventListener("click", async () => {
    const cid = btn.dataset.sylDel;
    const resp = await fetch(`/api/syllabi/${encodeURIComponent(cid)}`, { method: "DELETE" });
    const data = await resp.json();
    if (resp.ok) {
      state.syllabi = data.syllabi || {};
      toast("Removed syllabus");
      renderSyllabus();
    }
  }));
}

/* ---------------- EXTERNAL OPPORTUNITIES ---------------- */
const EXT_STATUSES = ["Wishlist", "Saved", "In Progress", "Applied", "Submitted", "Interviewing", "Won", "Closed", "Dropped"];

const opportunitySorts = {due:"Due date",name:"Name",type:"Type",status:"Status"};
const compareOpportunity = new Intl.Collator(undefined,{sensitivity:"base", numeric:true}).compare;
function sortedOpportunities(rows, sort="due") {
  const fields={name:"title",type:"category",status:"status"};
  const field=fields[sort];
  return [...rows].sort((a,b)=>{
    const dateA=a.deadline_iso, dateB=b.deadline_iso;
    if (!!dateA!==!!dateB) return dateA ? -1 : 1;
    const primary=field ? compareOpportunity(a[field] || "", b[field] || "") : 0;
    return primary || compareOpportunity(dateA || "",dateB || "") || compareOpportunity(a.title,b.title);
  });
}
function opportunitySortControl() {
  return `<label class="opportunitySort">Sort by
    <select class="select-ctrl" id="extSort">
      ${Object.entries(opportunitySorts).map(([key,label])=>`<option value="${key}" ${state.extFilters.sort===key?"selected":""}>${label}</option>`).join("")}
    </select>
  </label>`;
}
function bindOpportunitySort(render) {
  $("#extSort").onchange=e=>{
    state.extFilters.sort=e.target.value;
    render();
    $("#extSort").focus({preventScroll:true});
  };
}

// CSV row IDs stay stable through filtering and sorting.
function sheetLabel(item) {
  if (item.source!=="google_sheet") return "Local";
  const config=window.trackerLinks;
  const match=/^(sheet|scholar):([0-9]+)$/.exec(item.id);
  if (!config || !match) return "Google Sheet";
  const [,tab,index]=match;
  const row=Number(index)+2;
  const href="https://docs.google.com/spreadsheets/d/"+config.id+"/edit#gid="+config[tab]+"&range=A"+row;
  return `<a class="sheetLink" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="Open ${esc(item.title)} in Google Sheets">Google Sheet</a>`;
}
function opportunityTitle(item) {
  const url=item.url || (item.source==="google_sheet" && window.trackerLinks?.officialLinks?.[item.title]);
  return /^https?:\/\//i.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--text)">${esc(item.title)} &#8599;</a>` : esc(item.title);
}

function renderExternal() {
  const data = state.external || { items: [], sheet_configured: false };
  const ef = state.extFilters;
  const q = state.search.trim().toLowerCase();

  const folded = localStorage.getItem("canvas_ext_collapsed")==="1";
  const filtered = sortedOpportunities(data.items.filter((it) => {
    if (ef.hideDone && it.completed) return false;
    if (ef.category !== "all" && !String(it.category || "").toLowerCase().includes(ef.category)) return false;
    if (ef.status !== "all" && String(it.status || "").toLowerCase() !== ef.status.toLowerCase()) return false;
    if (q && !`${it.title} ${it.category} ${it.notes} ${it.status} ${it.location || ""} ${it.next_action || ""}`.toLowerCase().includes(q)) return false;
    return true;
  }),ef.sort);

  const rowsHtml = filtered.length
    ? filtered.map((it) => `
        <div class="item-row" style="cursor:default">
          <span class="item-accent" style="background:${String(it.category || "").toLowerCase().includes("scholar") ? "#7c3aed" : String(it.category || "").toLowerCase().includes("school") ? "#10b981" : "#2563eb"}"></span>
          <div class="item-main">
            <div class="item-title" style="white-space:normal;">
              ${opportunityTitle(it)}
            </div>
            <div class="item-sub">
              <span class="badge ${extCategoryClass(it.category)}">${esc(it.category || "Other")}</span>
              ${it.priority ? `<span class="badge ${String(it.priority).toLowerCase() === "high" ? "badge-P1" : "badge-neutral"}">${esc(it.priority)}</span>` : ""}
              ${it.attention ? `<span class="badge badge-due_soon">${esc(it.attention)}</span>` : ""}
              ${it.location ? `<span style="display:inline-flex;align-items:center;gap:3px;">${uiIcon("pin")}${esc(it.location)}</span>` : ""}
              <span>· ${sheetLabel(it)}</span>
            </div>
            ${it.next_action ? `<div style="font-size:12px;color:var(--text-secondary);margin-top:4px;"><strong>Next:</strong> ${esc(it.next_action)}</div>` : ""}
            ${it.notes ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${esc(it.notes)}</div>` : ""}
          </div>
          <div class="item-right">
            <span class="item-due ${it.is_past_due ? "overdue" : ""}">${esc(it.due_label || it.deadline || "No due date")}</span>
            ${it.source === "manual"
              ? `<select class="status-inline-select" data-ext-status="${esc(it.id)}" aria-label="Status">
                  ${EXT_STATUSES.map((s) => `<option value="${s}" ${s.toLowerCase() === String(it.status || "").toLowerCase() ? "selected" : ""}>${s}</option>`).join("")}
                </select>
                <button class="btn btn-sm btn-danger-ghost" data-del-ext="${esc(it.id)}">Remove</button>`
              : `<span class="badge ${it.completed ? "badge-submitted" : "badge-neutral"}">${esc(it.status || "Saved")}</span>`
            }
          </div>
        </div>
      `).join("")
    : `<div class="empty-state"><strong>No matching opportunities</strong>Add an internship or scholarship above, or paste your published Google Sheet CSV URL in Settings.</div>`;

  const catPills = [
    ["all", "All"],
    ["intern", "Internships"],
    ["scholar", "Scholarships"],
    ["school", "School"],
    ["other", "Other"],
  ].map(([val, label]) => `<button class="pill-btn ${ef.category === val ? "active" : ""}" data-ext-cat="${val}">${label}</button>`).join("");

  $("#viewContainer").innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-header">
        <h2 class="card-title"><button type="button" id="extToggle" aria-controls="extPanel" aria-expanded="${!folded}"><span aria-hidden="true">›</span> Add Internship, Scholarship, or Deadline</button></h2>
        <span style="font-size:12px;color:var(--text-muted)">${data.sheet_configured ? `Sheets synced · Internships: ${data.sheet_count || 0} · Scholarships: ${data.scholarships_count || 0}` : "Optional Google Sheet sync in Settings"}</span>
      </div>
        ${data.sheet_error ? `<div class="banner error" style="margin:0 0 12px">${esc(data.sheet_error)}</div>` : ""}
      <div class="card-body" id="extPanel" ${folded?"hidden":""}>
        <form id="extForm">
          <div class="external-form">
            <label class="field"><span>What is it? (Title)</span><input type="text" id="extTitle" placeholder="e.g. Motorola SWE Intern" required /></label>
            <label class="field"><span>Type</span><select id="extCat"><option>Internship</option><option>Scholarship</option><option>School</option><option>Other</option></select></label>
            <label class="field"><span>Due Date</span><input type="date" id="extDate" /></label>
            <label class="field"><span>Status</span><select id="extStatus">${EXT_STATUSES.map((s) => `<option>${s}</option>`).join("")}</select></label>
            <label class="field"><span>Link (optional)</span><input type="url" id="extUrl" placeholder="https://…" /></label>
          </div>
          <div class="external-form-row2">
            <label class="field"><span>Notes / Requirements (optional)</span><input type="text" id="extNotes" placeholder="e.g. 500-word essay + transcript, $35/hr Chicago" /></label>
            <button type="submit" class="btn btn-primary">Add Opportunity</button>
          </div>
        </form>
      </div>
    </div>

    <div class="toolbar">
      <div class="pill-group">${catPills}</div>
      ${opportunitySortControl()}
      <select class="select-ctrl" id="extStatusFilter">
        <option value="all" ${ef.status === "all" ? "selected" : ""}>All Statuses</option>
        ${EXT_STATUSES.map((s) => `<option value="${s}" ${ef.status.toLowerCase() === s.toLowerCase() ? "selected" : ""}>${s}</option>`).join("")}
      </select>
      <label class="toggle-chip ${ef.hideDone ? "active" : ""}">
        <input type="checkbox" id="extHideDone" ${ef.hideDone ? "checked" : ""} />
        <span>Hide submitted / applied / closed</span>
      </label>
    </div>

    <div class="card">
      <div class="card-header"><h2 class="card-title">Saved Opportunities &amp; Deadlines (${filtered.length} of ${data.items.length})</h2></div>
      <div class="item-list">${rowsHtml}</div>
    </div>
  `;

  bindOpportunitySort(renderExternal);
  $("#extToggle").onclick=()=>{
    const panel=$("#extPanel");
    panel.hidden=!panel.hidden;
    $("#extToggle").setAttribute("aria-expanded",String(!panel.hidden));
    localStorage.setItem("canvas_ext_collapsed",panel.hidden?"1":"0");
  };
  const form=$("#extForm");
  for (const field of form.querySelectorAll("input,select")) {
    if (field.id in state.extDraft) field.value=state.extDraft[field.id];
    field.oninput=field.onchange=()=>{state.extDraft[field.id]=field.value;};
  }
  $$("[data-ext-cat]").forEach((b) => b.addEventListener("click", () => { ef.category = b.dataset.extCat; renderExternal(); }));
  $("#extStatusFilter").addEventListener("change", (e) => { ef.status = e.target.value; renderExternal(); });
  $("#extHideDone").addEventListener("change", (e) => {
    ef.hideDone = e.target.checked;
    localStorage.setItem("canvas_ext_hide_done", ef.hideDone ? "1" : "0");
    renderExternal();
  });

  $("#extForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      title: $("#extTitle").value.trim(),
      category: $("#extCat").value,
      deadline: $("#extDate").value,
      status: $("#extStatus").value,
      url: $("#extUrl").value.trim(),
      notes: $("#extNotes").value.trim(),
    };
    const resp = await fetch("/api/external-deadlines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (resp.ok) {
      state.extDraft={};
      form.reset();
      toast("Opportunity saved ✓");
      state.external = await apiGet("/api/external-deadlines");
      renderExternal();
    } else {
      const err = await resp.json().catch(() => ({}));
      toast(err.error || "Could not add item");
    }
  });

  $$("[data-ext-status]").forEach((sel) => sel.addEventListener("change", async () => {
    const resp = await fetch(`/api/external-deadlines/${encodeURIComponent(sel.dataset.extStatus)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: sel.value }),
    });
    if (resp.ok) {
      toast(`Marked ${sel.value} ✓`);
      state.external = await apiGet("/api/external-deadlines");
      renderExternal();
    }
  }));

  $$("[data-del-ext]").forEach((btn) => btn.addEventListener("click", async () => {
    const resp = await fetch(`/api/external-deadlines/${encodeURIComponent(btn.dataset.delExt)}`, { method: "DELETE" });
    if (resp.ok) {
      toast("Removed");
      state.external = await apiGet("/api/external-deadlines");
      renderExternal();
    }
  }));
}

/* ---------------- DRAWER ---------------- */
function openDetailDrawer(item) {
  $("#drawerCourse").innerHTML = `<span class="course-dot" style="background:${esc(item.course_color || "#64748b")}"></span> ${esc(item.course_code || "")}${item.course_name ? ` · ${esc(item.course_name)}` : ""}`;
  $("#drawerTitle").textContent = item.title || "Details";

  const meta = [
    ["Due / Time", item.due_display || "No due date"],
    ["Status", item.status ? statusLabel(item.status) : (item.item_type || "Event")],
    ["Score / Points", scoreText(item) || "Ungraded / Info"],
    ["Type", item.item_type || item.source || "Item"],
  ];
  if (item.location_name) meta.push(["Location", item.location_name]);
  if (item.module_names?.length) meta.push(["Modules", item.module_names.join(", ")]);
  if (item.submitted_at) meta.push(["Submitted", item.submitted_at]);

  const descContent = item.description_html
    ? item.description_html
    : item.description_text
      ? `<p>${esc(item.description_text)}</p>`
      : `<p style="color:var(--text-muted)">No additional description provided by Canvas.</p>`;

  $("#drawerBody").innerHTML = `
    <div class="drawer-meta-grid">
      ${meta.map(([k, v]) => `<div class="meta-tile"><div class="meta-label">${esc(k)}</div><div class="meta-val">${esc(v)}</div></div>`).join("")}
    </div>
    <div class="desc-box">${descContent}</div>
  `;

  const link = $("#drawerExternalLink");
  if (/^https?:\/\//i.test(item.html_url || "")) { link.href = item.html_url; link.hidden = false; }
  else { link.hidden = true; }

  $("#drawerBackdrop").hidden = false;
  $("#detailDrawer").classList.add("open");
  $("#detailDrawer").setAttribute("aria-hidden", "false");
}

function closeDetailDrawer() {
  $("#drawerBackdrop").hidden = true;
  $("#detailDrawer").classList.remove("open");
  $("#detailDrawer").setAttribute("aria-hidden", "true");
}

/* ---------------- AI COACH CHAT & VOICE MODAL ---------------- */
function formatAiMarkdown(raw) {
  // Escape HTML first so AI output can never inject scripts/HTML
  const escaped = esc(String(raw || "").replace(/^\s*(?:\x60{0,3}svg\x60{0,3}|gemini\s*·\s*gemini-[\w.-]+)\s*$/gim,""));
  const lines = escaped.split(/\r?\n/);
  let html = "";
  let inList = false;
  for (const line of lines) {
    const t = line.trim();
    const bullet = t.match(/^[-*•]\s+(.+)/);
    const bolded = (s) => s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");
    if (bullet) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${bolded(bullet[1])}</li>`;
    } else {
      if (inList) { html += "</ul>"; inList = false; }
      if (t) html += `<p>${bolded(t)}</p>`;
    }
  }
  if (inList) html += "</ul>";
  return html || `<p>${escaped}</p>`;
}

function speakText(text) {
  if (!state.aiSpeakReplies || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = String(text || "").replace(/\*\*/g, "").replace(/`/g, "").slice(0, 600);
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  } catch {}
}

function renderChatStream() {
  const el = $("#aiChatStream");
  if (!el) return;
  if (!state.chatHistory.length) {
    el.innerHTML = `
      <div class="empty-state" style="padding:34px 16px;">
        <strong>Ask Neo about your coursework</strong>
        <p style="margin:4px 0 0;">Ask about your grades, what’s due, or whether missing one class is worth the risk.</p>
      </div>
    `;
    return;
  }
  el.innerHTML = state.chatHistory.map((m) => `
    <div class="chat-msg ${esc(m.role)}">
      ${m.html ? m.html : (m.role === "assistant" ? formatAiMarkdown(m.content) : esc(m.content))}
    </div>
  `).join("");
  el.scrollTop = el.scrollHeight;
}

function openAiModal(autoRunPlan = false) {
  if (!$("#aiModal").hidden) return;
  $("#aiModal").hidden = false;
  updateConnectionUI();
  renderChatStream();
  animateNeo();
  if (autoRunPlan && !state.chatHistory.length) {
    runNextStepsPlan();
  } else {
    $("#aiPromptInput")?.focus({preventScroll:true});
  }
}

function closeAiModal() {
  if (state.speechRec && state.aiListening) {
    try { state.speechRec.stop(); } catch {}
  }
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  if ($("#aiModal").hidden) return;
  animateNeo(true);
}

function buildPlanHtml(res) {
  const stepsHtml = (res.steps || []).map((st) => `
    <div class="ai-step ${esc(st.priority || "P2")}" style="margin:6px 0;">
      <div class="ai-step-head">
        <span class="badge badge-${esc(st.priority || "P2")}">${esc(st.priority || "P2")}</span>
        <span class="source-tag">${esc(st.category || "Action")}</span>
        <span class="ai-step-title">${esc(st.title || "")}</span>
      </div>
      <p class="ai-step-detail">${esc(st.detail || "")}</p>
    </div>
  `).join("");
  return `
    ${res.warning ? `<div class="banner" style="margin:0 0 8px;padding:8px 10px;font-size:12px;">${esc(res.warning)}</div>` : ""}
    <p style="margin:0 0 8px;font-weight:550;">${esc(res.summary || "")}</p>
    ${stepsHtml || `<p>No urgent items found.</p>`}
  `;
}

async function runNextStepsPlan() {
  const btn = $("#aiPlanBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Planning…"; }
  state.chatHistory.push({ role: "user", content: "Generate my prioritized action plan." });
  const pendingIdx = state.chatHistory.push({ role: "assistant", content: "Thinking through your classes, grades, syllabi, and opportunities…" }) - 1;
  renderChatStream();
  try {
    const resp = await fetch("/api/next-steps", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ demo: state.demo }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "Could not generate plan.");
    state.lastNextSteps = data;
    state.chatHistory[pendingIdx] = {
      role: "assistant",
      content: data.summary || "Here's your prioritized action plan.",
      html: buildPlanHtml(data),
    };
    speakText(data.summary);
  } catch (err) {
    state.chatHistory[pendingIdx] = { role: "assistant", content: `Error: ${err.message}` };
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Action Plan"; }
    renderChatStream();
  }
}

async function sendAiChatMessage(text) {
  const clean = String(text || "").trim();
  if (!clean) return;
  const input = $("#aiPromptInput");
  const sendBtn = $("#aiGenerateBtn");
  if (input) input.value = "";
  if (/\b(skip|miss|attend|attendance|go to class)\b/i.test(clean) && !/\b(quiz|exam|test|assignment|midterm|lab|homework|presentation)\b/i.test(clean)) {
    const norm=t=>String(t || "").toLowerCase().replace(/[^a-z0-9]/g,"");
    const matched=getAllKnownCourses().filter(c=>[courseLabel(c),c.course_code].some(name=>norm(name).length>=3 && norm(clean).includes(norm(name))));
    if (matched.length===1 && (!state.aiConfig?.configured || /can i skip|should i skip/i.test(clean))) {
      const c=matched[0], tip=attendanceFor(c.course_id);
      const reply=courseLabel(c)+" · "+meetingLabel(c.course_id)+"\n"+(tip.explanation || "I don’t have this attendance policy. Sync or upload the syllabus before deciding.");
      state.chatHistory.push({role:"user",content:clean},{role:"assistant",content:reply});
      renderChatStream();
      return;
    }
  }
  if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = "…"; }

  state.chatHistory.push({ role: "user", content: clean });
  const payloadMessages = state.chatHistory
    .filter((m) => !m.html)
    .map((m) => ({ role: m.role, content: m.content }));
  const pendingIdx = state.chatHistory.push({ role: "assistant", content: "Thinking…" }) - 1;
  renderChatStream();

  try {
    const resp = await fetch("/api/ai-chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: payloadMessages, demo: state.demo }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "AI chat request failed.");
    state.chatHistory[pendingIdx] = {
      role: "assistant",
      content: data.reply || "No response received.",
    };
    speakText(data.reply);
  } catch (err) {
    state.chatHistory[pendingIdx] = {
      role: "assistant",
      content: `Sorry — couldn't reach AI (${err.message}). Try again or check AI Settings.`,
    };
  } finally {
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "Send"; }
    renderChatStream();
    if (!$("#aiModal").hidden && !$("#aiModal").inert) input?.focus();
  }
}

function toggleVoiceInput() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = $("#aiMicBtn");
  if (!SpeechRec) {
    toast("Voice input isn't supported in this browser — try Chrome/Edge/Brave.");
    return;
  }
  if (state.aiListening && state.speechRec) {
    state.speechRec.stop();
    return;
  }
  const rec = new SpeechRec();
  rec.lang = "en-US";
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  state.speechRec = rec;

  rec.onstart = () => {
    state.aiListening = true;
    micBtn?.classList.add("listening");
    toast("Listening… speak your question");
  };
  rec.onresult = (e) => {
    let transcript = "";
    for (let i = 0; i < e.results.length; i++) {
      transcript += e.results[i][0].transcript;
    }
    $("#aiPromptInput").value = transcript;
  };
  rec.onerror = (e) => {
    toast(`Mic error: ${e.error}`);
  };
  rec.onend = () => {
    state.aiListening = false;
    micBtn?.classList.remove("listening");
    const q = $("#aiPromptInput").value.trim();
    if (q) sendAiChatMessage(q);
  };
  rec.start();
}

/* ---------------- CUSTOMIZE CLASSES MODAL ---------------- */
function getAllKnownCourses() {
  return state.overview?.courses || state.assignments?.courses || state.grades?.courses || [];
}

function renderCoursesModalList() {
  const all = sortCoursesByUserOrder(getAllKnownCourses());
  const visibleCount = all.filter((c) => !state.hiddenCourseIds.has(String(c.course_id))).length;
  $("#coursesModalCount").textContent = `${visibleCount} of ${all.length} classes shown across the app.`;

  $("#coursesCustomizeList").innerHTML = all.map((c, idx) => {
    const id = String(c.course_id);
    const hidden = state.hiddenCourseIds.has(id);
    return `
      <div class="customize-course-row ${hidden ? "is-hidden" : ""}" draggable="true" data-modal-course="${id}">
        <span class="drag-handle" title="Drag to reorder">${uiIcon("grip")}</span>
        <span class="course-dot" style="background:${esc(c.color || "#64748b")}"></span>
        <div class="customize-course-info">
          <div class="customize-course-title">${esc(courseLabel(c))}</div>
          <div class="customize-course-meta">${c.current_score != null ? `${c.current_score}%` : "No score"}${c.current_grade ? ` (${esc(c.current_grade)})` : ""}${c.teacher_name ? ` · ${esc(c.teacher_name)}` : ""}</div>
        </div>
        <div class="move-btns">
          <button type="button" class="icon-btn" data-move-up="${id}" title="Move up" ${idx === 0 ? "disabled" : ""}>↑</button>
          <button type="button" class="icon-btn" data-move-down="${id}" title="Move down" ${idx === all.length - 1 ? "disabled" : ""}>↓</button>
        </div>
        <label class="switch" title="${hidden ? "Show class" : "Hide class"}">
          <input type="checkbox" data-vis-course="${id}" ${!hidden ? "checked" : ""} />
          <span class="slider"></span>
        </label>
      </div>
    `;
  }).join("");

  $$("[data-vis-course]").forEach((cb) => cb.addEventListener("change", () => {
    const id = cb.dataset.visCourse;
    if (cb.checked) state.hiddenCourseIds.delete(id);
    else state.hiddenCourseIds.add(id);
    persistCoursePrefs();
    renderCoursesModalList();
    renderCurrentView();
  }));

  $$("[data-move-up]").forEach((b) => b.addEventListener("click", () => {
    moveCourseStep(b.dataset.moveUp, -1, all);
    renderCoursesModalList();
    renderCurrentView();
  }));
  $$("[data-move-down]").forEach((b) => b.addEventListener("click", () => {
    moveCourseStep(b.dataset.moveDown, 1, all);
    renderCoursesModalList();
    renderCurrentView();
  }));

  let modalDragId = null;
  $$("[data-modal-course]").forEach((row) => {
    row.addEventListener("dragstart", (e) => {
      modalDragId = row.dataset.modalCourse;
      row.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", modalDragId);
    });
    row.addEventListener("dragend", () => {
      row.classList.remove("is-dragging");
      $$("[data-modal-course]").forEach((r) => r.classList.remove("drag-over"));
    });
    row.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (modalDragId && row.dataset.modalCourse !== modalDragId) row.classList.add("drag-over");
    });
    row.addEventListener("dragleave", () => row.classList.remove("drag-over"));
    row.addEventListener("drop", (e) => {
      e.preventDefault();
      row.classList.remove("drag-over");
      const targetId = row.dataset.modalCourse;
      if (modalDragId && modalDragId !== targetId) {
        moveCourseRelative(modalDragId, targetId, all);
        renderCoursesModalList();
        renderCurrentView();
      }
    });
  });
}

function openCoursesModal() {
  renderCoursesModalList();
  $("#coursesModal").hidden = false;
}

function closeCoursesModal() {
  $("#coursesModal").hidden = true;
}

/* ---------------- EMAIL TEACHER MODAL ---------------- */
function openEmailTeacherModal(info) {
  state.activeEmailCourse = info;
  const saved = state.savedTeacherEmails[String(info.course_id)] || "";
  $("#emailTeacherHeading").textContent = `Email ${info.teacher_name}`;
  $("#emailTeacherSub").textContent = info.course_name;
  $("#emailTeacherTo").value = saved;
  $("#emailTeacherSubject").value = `Question about ${info.course_name}`;
  const signOff = (state.status?.user?.short_name || state.status?.user?.name || "").split(" ")[0] || "CJ";
  $("#emailTeacherBody").value = `Hi ${info.teacher_name},\n\nI have a quick question about ${info.course_name}.\n\nThanks,\n${signOff}`;
  $("#emailTeacherCanvasInbox").href = info.inbox_url || "https://iit.instructure.com/conversations#filter=type=inbox";
  $("#emailTeacherHint").textContent = saved
    ? "Saved locally for this class — edit anytime."
    : "IIT Canvas hides teacher emails from student API tokens — enter it once to save it for this class.";
  $("#emailTeacherModal").hidden = false;
}

function closeEmailTeacherModal() {
  $("#emailTeacherModal").hidden = true;
}

function saveActiveTeacherEmail() {
  if (!state.activeEmailCourse) return "";
  const val = $("#emailTeacherTo").value.trim();
  const cid = String(state.activeEmailCourse.course_id);
  if (val) {
    state.savedTeacherEmails[cid] = val;
  } else {
    delete state.savedTeacherEmails[cid];
  }
  localStorage.setItem("canvas_teacher_emails", JSON.stringify(state.savedTeacherEmails));
  return val;
}

/* ---------------- SETTINGS MODAL ---------------- */
function openSettingsModal() {
  const s = state.status || {};
  $("#settingCanvasUrl").value = s.canvas_url || "https://iit.instructure.com";
  $("#settingTimezone").value = s.timezone || "America/Chicago";
  $("#settingToken").value = "";
  $("#tokenFeedback").textContent = "";
  $("#sheetFeedback").textContent = "";
  $("#aiFeedback").textContent = "";
  $("#demoModeToggle").checked = state.demo;
  const themeSel = $("#settingThemeSelect");
  if (themeSel) themeSel.value = document.documentElement.getAttribute("data-theme") || "light";

  const box = $("#settingsStatusBox");
  box.className = "settings-status-box " + (s.connected ? "ok" : "err");
  box.textContent = s.connected
    ? `✓ Connected to Canvas as ${s.user?.name || "user"} (${s.canvas_url}).`
    : `Not connected: ${s.message || "Add a valid Canvas API token below."}`;

  // Hide raw Canvas token form when already connected!
  const hideForm = Boolean(s.connected) && !state.showReplaceToken;
  $("#tokenForm").hidden = hideForm;
  $("#replaceTokenRow").hidden = !s.connected;
  $("#showTokenFormBtn").textContent = hideForm ? "Replace Canvas Token" : "Hide Token Form";

  // AI config summary
  const ai = state.aiConfig || {};
  $("#settingAiProvider").value = ai.provider || "gemini";
  $("#settingAiModel").value = ai.model || "";
  $("#settingAiKey").value = "";
  $("#aiSettingSummary").textContent = ai.configured
    ? `✓ Connected to ${ai.provider === "openai" ? "OpenAI" : "Google Gemini"} (${ai.model}).`
    : "Connect Gemini or OpenAI for tailored study & deadline coaching.";

  $("#settingsModal").hidden = false;
}

function closeSettingsModal() {
  state.showReplaceToken = false;
  $("#settingsModal").hidden = true;
}

function closeMobileSidebar() {
  $("#sidebar").classList.remove("open");
  $("#sidebarBackdrop").hidden = true;
}

/* ---------------- BOOTSTRAP ---------------- */
async function init() {
  backupPrefs();
  initTheme();

  $$(".nav-item").forEach((b) => b.addEventListener("click", () => setView(b.dataset.view)));
  $("#themeBtn").addEventListener("click", toggleTheme);
  $("#settingThemeSelect")?.addEventListener("change", (e) => {
    applyTheme(e.target.value);
    toast(e.target.value === "oled" ? "OLED Black theme" : e.target.value === "dark" ? "Dark theme" : "Light theme");
  });
  $("#settingsBtn").addEventListener("click", openSettingsModal);
  $("#connectionCard").addEventListener("click", openSettingsModal);
  $("#bannerTokenBtn").addEventListener("click", openSettingsModal);
  $("#settingsCloseBtn").addEventListener("click", closeSettingsModal);
  $("#settingsModal").addEventListener("click", (e) => { if (e.target === $("#settingsModal")) closeSettingsModal(); });
  $("#showTokenFormBtn").addEventListener("click", () => {
    state.showReplaceToken = !state.showReplaceToken;
    openSettingsModal();
  });

  $("#aiQuickBtn").addEventListener("click", () => openAiModal(false));
  $("#aiCloseBtn").addEventListener("click", closeAiModal);
  $("#aiModal").addEventListener("click", (e) => { if (e.target === $("#aiModal")) closeAiModal(); });
  $("#aiOpenSettingsBtn").addEventListener("click", () => {
    closeAiModal();
    openSettingsModal();
    $("#aiConfigForm").hidden = false;
  });
  $("#aiAskForm").addEventListener("submit", (e) => {
    e.preventDefault();
    sendAiChatMessage($("#aiPromptInput").value);
  });
  $("#aiPlanBtn").addEventListener("click", () => runNextStepsPlan());
  $("#aiClearChatBtn").addEventListener("click", () => {
    state.chatHistory = [];
    renderChatStream();
    toast("Chat cleared");
  });
  $("#aiMicBtn").addEventListener("click", toggleVoiceInput);
  $("#aiSpeakToggle").classList.toggle("active", state.aiSpeakReplies);
  $("#aiSpeakToggle").addEventListener("click", () => {
    state.aiSpeakReplies = !state.aiSpeakReplies;
    $("#aiSpeakToggle").classList.toggle("active", state.aiSpeakReplies);
    persistUiState();
    if (!state.aiSpeakReplies && "speechSynthesis" in window) window.speechSynthesis.cancel();
    toast(state.aiSpeakReplies ? "Read-aloud ON" : "Read-aloud OFF");
  });
  $$("[data-chip]").forEach((chip) => chip.addEventListener("click", () => sendAiChatMessage(chip.dataset.chip)));

  $("#toggleAiFormBtn").addEventListener("click", () => {
    const f = $("#aiConfigForm");
    f.hidden = !f.hidden;
    $("#toggleAiFormBtn").textContent = f.hidden ? "Configure" : "Hide";
  });
  $("#settingAiProvider").addEventListener("change", (e) => {
    $("#settingAiModel").placeholder = e.target.value === "openai" ? "gpt-4o-mini" : "gemini-3.5-flash-lite";
  });

  $("#drawerCloseBtn").addEventListener("click", closeDetailDrawer);
  $("#drawerCloseSecondary").addEventListener("click", closeDetailDrawer);
  $("#drawerBackdrop").addEventListener("click", closeDetailDrawer);

  if (state.sidebarCollapsed) {
    $(".app-shell").classList.add("sidebar-collapsed");
  }
  $("#sidebarToggleBtn").addEventListener("click", () => {
    if (window.innerWidth <= 820) {
      $("#sidebar").classList.toggle("open");
      $("#sidebarBackdrop").hidden = !$("#sidebar").classList.contains("open");
    } else {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      localStorage.setItem("canvas_sidebar_collapsed", state.sidebarCollapsed ? "1" : "0");
      $(".app-shell").classList.toggle("sidebar-collapsed", state.sidebarCollapsed);
    }
  });
  $("#sidebarBackdrop").addEventListener("click", closeMobileSidebar);

  $("#bannerToggleDemoBtn").addEventListener("click", () => setDemoMode(!state.demo));
  $("#demoModeToggle").addEventListener("change", (e) => {
    setDemoMode(e.target.checked);
    toast(e.target.checked ? "Preview mode enabled" : "Switched to live Canvas mode");
  });

  $("#refreshBtn").addEventListener("click", async () => {
    try {
      const response=await fetch("/api/refresh", { method:"POST" });
      if (!response.ok) throw new Error();
    } catch { return toast("Refresh failed. Check the local server."); }
    state.status = await apiGet("/api/status").catch(() => state.status);
    if (state.status?.connected) {
      if (state.demo) clearDashboard();
      state.demo = false;
      localStorage.setItem("canvas_demo", "0");
    }
    updateConnectionUI();
    if (await bootstrapAll(true)) toast("Synced all views");
  });

  installStudyTools();
  refreshKnowledge();

  $("#tokenForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fb = $("#tokenFeedback");
    fb.className = "inline-msg";
    fb.textContent = "Verifying with Canvas…";
    $("#saveTokenBtn").disabled = true;
    try {
      const resp = await fetch("/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: $("#settingToken").value.trim(),
          canvas_url: $("#settingCanvasUrl").value.trim(),
          timezone: $("#settingTimezone").value,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        fb.className = "inline-msg err";
        fb.textContent = data.error || "Token verification failed.";
      } else {
        clearDashboard();
        state.status = data;
        state.demo = false;
        state.showReplaceToken = false;
        localStorage.setItem("canvas_demo", "0");
        fb.className = "inline-msg ok";
        fb.textContent = `✓ ${data.message || "Connected!"}`;
        $("#settingToken").value = "";
        updateConnectionUI();
        toast("Connected to live Canvas! Preloading…");
        setTimeout(() => { closeSettingsModal(); bootstrapAll(true); }, 500);
      }
    } catch (err) {
      fb.className = "inline-msg err";
      fb.textContent = String(err.message || err);
    } finally {
      $("#saveTokenBtn").disabled = false;
    }
  });

  $("#aiConfigForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fb = $("#aiFeedback");
    fb.textContent = "Saving…";
    const resp = await fetch("/api/ai-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: $("#settingAiProvider").value,
        api_key: $("#settingAiKey").value.trim(),
        model: $("#settingAiModel").value.trim(),
      }),
    });
    const data = await resp.json();
    if (resp.ok) {
      state.aiConfig = data;
      $("#settingAiKey").value = "";
      fb.className = "inline-msg ok";
      fb.textContent = "✓ Saved to .env";
      updateConnectionUI();
      $("#aiSettingSummary").textContent = data.configured
        ? `✓ Connected to ${data.provider === "openai" ? "OpenAI" : "Google Gemini"} (${data.model}).`
        : "No key configured yet.";
      toast("AI settings saved ✓");
    } else {
      fb.className = "inline-msg err";
      fb.textContent = data.error || "Failed to save.";
    }
  });

  $("#clearAiBtn").addEventListener("click", async () => {
    const resp = await fetch("/api/ai-config", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: $("#settingAiProvider").value }),
    });
    const data = await resp.json();
    if (resp.ok) {
      state.aiConfig = data;
      updateConnectionUI();
      $("#aiFeedback").textContent = "Cleared";
      $("#aiSettingSummary").textContent = "Connect Gemini or OpenAI for tailored study & deadline coaching.";
      toast("AI key cleared");
    }
  });

  $("#sheetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fb = $("#sheetFeedback");
    const internVal = $("#settingSheetUrl").value.trim();
    const scholarVal = $("#settingScholarUrl").value.trim();
    const payload = {};
    if (internVal) payload.sheet_csv_url = internVal;
    if (scholarVal) payload.scholarships_csv_url = scholarVal;
    if (!Object.keys(payload).length) {
      fb.className = "inline-msg err";
      fb.textContent = "Paste at least one CSV URL first.";
      return;
    }
    fb.className = "inline-msg";
    fb.textContent = "Saving…";
    const resp = await fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      fb.className = "inline-msg ok";
      fb.textContent = "✓ Saved!";
      $("#settingSheetUrl").value = "";
      $("#settingScholarUrl").value = "";
      state.external = await apiGet("/api/external-deadlines");
      if (state.view === "external") renderExternal();
      toast("Sheet URLs saved ✓");
    } else {
      fb.className = "inline-msg err";
      fb.textContent = data.error || "Failed to save.";
    }
  });

  document.addEventListener("click", (e) => {
    const emailBtn = e.target.closest("[data-email-teacher]");
    if (emailBtn) {
      e.stopPropagation();
      try { openEmailTeacherModal(JSON.parse(emailBtn.dataset.emailTeacher)); } catch {}
    }
  });
  $("#emailTeacherCloseBtn").addEventListener("click", closeEmailTeacherModal);
  $("#emailTeacherModal").addEventListener("click", (e) => { if (e.target === $("#emailTeacherModal")) closeEmailTeacherModal(); });
  $("#emailTeacherSaveOnlyBtn").addEventListener("click", () => {
    const email = saveActiveTeacherEmail();
    toast(email ? `Saved ${email} ✓` : "Cleared saved email");
    closeEmailTeacherModal();
    if (state.view === "overview" || state.view === "grades") renderCurrentView();
  });
  $("#emailTeacherCopyBtn").addEventListener("click", async () => {
    const subj = $("#emailTeacherSubject").value.trim();
    const body = $("#emailTeacherBody").value;
    try {
      await navigator.clipboard.writeText(`Subject: ${subj}\n\n${body}`);
      toast("Message copied ✓");
    } catch {
      toast("Could not access clipboard");
    }
  });
  $("#emailTeacherForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const to = saveActiveTeacherEmail();
    const subj = encodeURIComponent($("#emailTeacherSubject").value.trim());
    const body = encodeURIComponent($("#emailTeacherBody").value);
    if (!to) {
      toast("Enter an email address or use Canvas Inbox ↗");
      $("#emailTeacherTo").focus();
      return;
    }
    window.location.href = `mailto:${to}?subject=${subj}&body=${body}`;
    toast("Opening mail app…");
    if (state.view === "overview" || state.view === "grades") renderCurrentView();
  });

  $("#coursesModalCloseBtn").addEventListener("click", closeCoursesModal);
  $("#coursesModal").addEventListener("click", (e) => { if (e.target === $("#coursesModal")) closeCoursesModal(); });
  $("#coursesShowAllBtn").addEventListener("click", () => {
    state.hiddenCourseIds.clear();
    persistCoursePrefs();
    renderCoursesModalList();
    renderCurrentView();
    toast("Showing all classes");
  });
  $("#coursesResetOrderBtn").addEventListener("click", () => {
    state.courseOrder = [];
    persistCoursePrefs();
    renderCoursesModalList();
    renderCurrentView();
    toast("Reset class order");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeDetailDrawer(); closeSettingsModal(); closeAiModal(); closeEmailTeacherModal(); closeCoursesModal(); }
    else if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      e.preventDefault(); $("#globalSearch").focus();
    } else if (e.key.toLowerCase() === "t" && state.view === "calendar" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      state.calAnchor = new Date(); fetchAndRenderCalendar();
    }
  });

  const checking = apiGet("/api/status").catch(()=>null);
  const saved = await apiGet("/api/snapshot").catch(()=>null);
  if (saved?.saved_at && localStorage.getItem("canvas_demo") !== "1") {
    state.status = {connected:false, message:"Checking Canvas connection."};
    applyDashboard(saved);
    showSyncNote("Saved copy from " + new Date(saved.saved_at).toLocaleString() + " · Checking Canvas…");
  }
  // 1. Check status first (auto-reloads .env on server!)
  try {
    state.status = await checking;
    if (!state.status) throw new Error();
    if (state.status.ai) state.aiConfig = state.status.ai;
  } catch {
    state.status = { connected: false, reason: "error", message: "Could not reach local server." };
  }

  if (state.bootstrapped && !state.status.connected && state.status.reason==="error") {
    showSyncNote("Offline · Last saved " + new Date(saved.saved_at).toLocaleString() + " · Refresh to retry");
    return;
  }
  if (state.bootstrapped && !state.status.connected) clearDashboard();
  // Prefer live data when connected.
  if (state.status.connected) {
    state.demo = false;
    localStorage.setItem("canvas_demo", "0");
  } else {
    state.demo = localStorage.getItem("canvas_demo") !== "0";
  }

  // Restore last active nav tab visually on first load
  $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  const [initTitle, initSub] = VIEW_META[state.view] || VIEW_META.overview;
  $("#pageTitle").textContent = initTitle;
  $("#pageSubtitle").textContent = initSub;
  if(state.view==="overview" && state.overview) updateGreeting();

  updateConnectionUI();

  await bootstrapAll(!state.bootstrapped);
}

init();
