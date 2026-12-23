# Design System Rules — Canvas Workspace (`Canvas-API-to-Readibility`)

Comprehensive reference rules for integrating Figma designs via the Figma Model Context Protocol (MCP) and keeping UI additions consistent with this codebase.

---

## 1. Token Definitions

- **Location:** All design tokens are defined as CSS custom properties in [web/styles.css](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/styles.css) under `:root` (light theme default) and overridden under `[data-theme="dark"]` (dark mode).
- **Format:** Native CSS Custom Properties (`--token-name: value;`) with `color-scheme: light` / `color-scheme: dark` so native scrollbars and form controls follow the active theme.
- **Transformation pipeline:** None — CSS variables are consumed directly in vanilla CSS with zero preprocessor or build step.
- **Dynamic course colors:** Real Canvas course colors are fetched from `GET /api/v1/users/self/colors` in [canvas_client.py](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/canvas_client.py) with an 8-color fallback palette (`FALLBACK_COLORS`) and applied inline via `style="background:${color}"` / `border-left-color:${color}` on course stripes, dots, item accents, and calendar pills.

```css
/* web/styles.css */
:root {
  color-scheme: light;
  --bg: #f6f7f9;
  --surface: #ffffff;
  --surface-subtle: #f1f3f6;
  --surface-hover: #edf0f4;
  --border: #e3e6ec;
  --border-strong: #cfd5df;
  --text: #111827;
  --text-secondary: #4b5563;
  --text-muted: #6b7280;
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-soft: #eff6ff;
  --danger: #dc2626;
  --danger-soft: #fef2f2;
  --warning: #b45309;
  --warning-soft: #fffbeb;
  --success: #047857;
  --success-soft: #ecfdf5;
  --purple: #6d28d9;
  --purple-soft: #f5f3ff;
  --radius: 12px;
  --radius-sm: 8px;
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
  --shadow-md: 0 8px 24px rgba(15, 23, 42, 0.08);
  --sidebar-w: 252px;
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
```

### Typography
- **Font family:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` (Google Fonts loaded in [web/index.html](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/index.html) with clean system fallback).
- **Monospace:** `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` for `<code>` hints.
- **Scale & numerals:** Base `14px` / `1.5` line-height; KPI values `26px / 700`; Page titles `20px / 700`; Card titles `14.5px / 650`; Labels/badges `11–12.5px`. Use `font-variant-numeric: tabular-nums` for dates, scores, grades, and counts.

### Motion & Interaction Tokens
- **Easing:** `--ease-out: cubic-bezier(0.22, 1, 0.36, 1)`
- **Keyframes:** `viewEnter`, `modalEnter`, `spin`, `shimmer`, `rippleExpand`, `toastIn`.
- **Tactile feedback:** Every interactive button, pill, nav item, and connection card receives a delegated `pointerdown` ripple dot (`.ripple-dot`) in [web/app.js](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/app.js), hover lift (`translateY(-1px)`), and active press scale (`scale(0.97)`).

---

## 2. Component Library

- **Location:** Structural shells live in [web/index.html](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/index.html); reusable component styles live in [web/styles.css](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/styles.css); template renderers and state handlers live in [web/app.js](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/app.js).
- **Architecture:** Functional template-literal renderers returning escaped HTML strings (`esc()`), mounted into `#viewContainer`, plus static overlays (`#detailDrawer`, `#aiModal`, `#settingsModal`, `#toast`).
- **Component documentation / Storybook:** None. This document serves as the living component inventory:
  - **Navigation Shell:** `.app-shell`, `.sidebar`, `.nav-item` (with optional `.nav-badge`), `.connection-card` (with `.status-dot.{connected|error|preview}`), `.topbar`, `.search-box`.
  - **Buttons:** `.btn` paired with `.btn-primary`, `.btn-soft`, `.btn-ghost`, `.btn-danger-ghost`, `.btn-sm`, and square `.icon-btn`.
  - **Cards & KPIs:** `.card` (`.card-header`, `.card-title`, `.card-body`), `.kpi-card`, `.ai-mini-card`.
  - **Collapsible Accordions:** `.course-accordion` + `.course-acc-header` + `.collapse-wrap.open` (CSS `grid-template-rows: 0fr → 1fr`) used on Overview courses, Grades & What-If classes, and Modules.
  - **Data Rows & Badges:** `.item-row` (left `.item-accent` color bar, `.item-main`, `.item-right`), `.badge-{due_soon|missing|overdue|submitted|graded|excused|late|upcoming|no_due_date|neutral|internship|scholarship|school|P1|P2|P3}`, `.source-tag`, `.grade-pill`.
  - **Controls:** `.pill-group` / `.pill-btn`, `.select-ctrl`, `.toggle-chip`, `.switch` / `.slider`, `.status-inline-select`, `.whatif-input`.
  - **Calendar:** `.calendar-layout` (`.cal-sidebar` + `.cal-main`), `.cal-grid` / `.cal-cell` / `.cal-pill`, `.week-grid` / `.week-col` / `.week-event-card`, `.agenda-day`.
  - **Overlays & Feedback:** `.drawer` (slide-over detail panel), `.modal` / `.modal-wide`, `.skeleton` shimmer loaders, `.toast`, `.banner` / `.banner.error`.
- **Security rule for dynamic HTML:** Always pass Canvas/user strings through `esc()` in [web/app.js](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/app.js). Only pre-sanitized descriptions (`sanitize_html()` from [canvas_client.py](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/canvas_client.py)) are injected into `.desc-box`.

```javascript
// web/app.js — Standard list row component pattern
function renderItemRow(it) {
  return `
    <div class="item-row" data-item-id="${esc(it.id)}">
      <span class="item-accent" style="background:${esc(it.course_color)}"></span>
      <div class="item-main">
        <div class="item-title">${itemIcon(it.item_type || it.source)} ${esc(it.title)}</div>
        <div class="item-sub">
          <span style="font-weight:600;color:var(--text-secondary)">${esc(it.course_code)}</span>
          ${sourceBadge(it)}
        </div>
      </div>
      <div class="item-right">
        <span class="badge badge-${esc(it.status)}">${esc(statusLabel(it.status))}</span>
        <span class="item-due">${esc(it.due_display || "No due date")}</span>
      </div>
    </div>`;
}
```

---

## 3. Frameworks & Libraries

- **Frontend:** Vanilla HTML5, CSS3, and ES2022 JavaScript — **no React/Vue/Tailwind** and **no Node bundler/build step**.
- **Backend:** Python 3.10+ (project venv uses 3.13) with:
  - `starlette` + `uvicorn` — ASGI web app, static asset serving, and REST API ([web_app.py](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web_app.py)).
  - `fastmcp` — Read-only MCP server mounted at `/mcp` ([Canvas API to Readability.py](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/Canvas%20API%20to%20Readibility.py)).
  - `httpx` — Keep-alive HTTP client for Canvas REST API, Google Sheet CSV sync, and optional Gemini/OpenAI advisor calls.
  - `tzdata` / `zoneinfo` — Reliable `America/Chicago` timezone handling on Windows.
- **No extra installs required:** All dependencies are listed in [requirements.txt](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/requirements.txt).

---

## 4. Asset Management

- **Static assets:** Served locally by Starlette's `StaticFiles` mounted at `/static` pointing to `web/` (`GET /static/styles.css`, `GET /static/app.js`).
- **Canvas images:** Course images (`image_download_url`) are referenced directly from Canvas if used; embedded `<img>` and `<iframe>` inside assignment descriptions are intentionally suppressed in `.desc-box` for clean readability and safety.
- **CDNs:** Only Google Fonts (`Inter`) is loaded externally, with instant fallback to native OS system fonts so the app works cleanly offline.
- **Optimization:** Zero-bundle delivery keeps initial static payloads tiny (~15 KB HTML, ~25 KB CSS, ~40 KB JS) with all API data preloaded once via `GET /api/bootstrap`.

---

## 5. Icon System

- **UI Chrome Icons:** Inline monochrome Feather/Lucide-style SVGs (`stroke="currentColor"`, `stroke-width="1.9–2.2"`, `fill="none"`, `15px–18px`) placed directly in [web/index.html](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/index.html) so they automatically inherit theme and active states.
- **Content Item Type Icons:** Helper `itemIcon(type)` in [web/app.js](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/app.js) maps Canvas types (`quiz`, `discussion`, `external_tool`, `page`, `file`, `assignment`) to concise glyphs (`❓`, `💬`, `🔗`, `📄`, `📎`, `📝`, `📌`).
- **Course Identity:** Solid color circles (`.course-dot`) and left accent bars (`.item-accent` / `.course-stripe`) use each course's actual Canvas hex color.
- **Convention when adding Figma icons:** Export icons from Figma as clean inline `svg` with `currentColor` strokes (`viewBox="0 0 24 24"`, `16–18px`), never hardcoded `#000`/`#fff`, so dark/light mode continues working automatically.

---

## 6. Styling Approach

- **Methodology:** Semantic component-class CSS in a single stylesheet ([web/styles.css](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/styles.css)) backed by `:root` / `[data-theme="dark"]` design tokens.
- **Global styles:** Minimal reset (`box-sizing: border-box`, margin/padding reset on `html, body`), global `:focus-visible` ring (`2px solid var(--accent)`), and shared `@keyframes`.
- **Responsive breakpoints:**
  - `≤ 1120px`: `.overview-grid` and `.calendar-layout` collapse to 1 column; `.kpi-grid` and `.external-form` switch to 2 columns.
  - `≤ 820px`: `.sidebar` becomes a slide-in drawer toggled by `#menuBtn`; `.search-box` hides; `.week-grid` stacks vertically; forms collapse to 1 column.
- **Dark mode:** Controlled by `document.documentElement.setAttribute("data-theme", "dark" | "light")`, persisted in `localStorage` under `"canvas_theme"`.

---

## 7. Project Structure

```text
Canvas-API-to-Readibility/
├── Canvas API to Readability.py   # FastMCP tools + combined Starlette entrypoint (Web / + MCP /mcp)
├── canvas_client.py               # Read-only paginated Canvas client, .env mtime reload, teacher emails, module merge
├── web_app.py                     # Starlette JSON API routes, /api/bootstrap preload, static serving
├── ai_advisor.py                  # Optional Gemini/OpenAI Next Steps advisor + built-in priority fallback
├── demo_data.py                   # Preview Mode dataset anchored to today's date
├── requirements.txt               # Python dependencies
├── .env.example                   # Template env file (real .env is gitignored)
├── DESIGN_SYSTEM.md               # This Figma MCP design system rules doc
└── web/
    ├── index.html                 # Shell, sidebar, topbar, drawer, AI modal, Settings modal
    ├── styles.css                 # Tokens, light/dark themes, components, animations, breakpoints
    └── app.js                     # Preload bootstrap, client-side state, filters, What-If, ripple UX
```

### Rules When Translating Figma Designs Into This Repo
1. Map every Figma fill, text, stroke, and shadow color to an existing CSS variable in [web/styles.css](file:///C:/Users/CJ/Documents/Coding%20Projects/Canvas-API-to-Readibility/web/styles.css) rather than hardcoding hex values (except dynamic Canvas course colors).
2. Always verify both light (`:root`) and dark (`[data-theme="dark"]`) modes for contrast and scrollbar appearance.
3. Preserve tactile interaction patterns (`.btn`, `.ripple-dot`, `.collapse-wrap`, `focus-visible`) on every new interactive element.
4. Keep HTML escaping (`esc()`) and zero-build architecture intact (no Node/bundler files introduced into `web/`).
5. Prefer reading data from the preloaded `state` populated by `GET /api/bootstrap` so tab switching stays instantaneous.
