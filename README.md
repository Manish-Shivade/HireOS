# HireOS

**HireOS v3.1** — a self-hosted Job Search OS with SQLite persistence, a Hiring.cafe-style Light/Dark **Split-Pane Live ATS Job Radar**, **40+ curated public ATS boards**, drag-and-drop Kanban + **Interview Calendar with conflict detection**, multi-provider AI scoring, a standalone **Free CV Landmine Audit (`/audit`)**, a Chrome/Edge **1-Click Capture & Autofill extension (`v1.1.0`)**, and an **editable multi-format ATS CV Studio** with a built-in **CV Humanizer**.

> **Prerequisite:** **Node.js ≥ 22** (required for Node's built-in `node:sqlite`). Docker images pin `node:22-alpine`. An `.nvmrc` (`22`) is included.

## Highlights

- **Split-Pane Live ATS Radar** — Polls official public Greenhouse, Lever, and Ashby boards directly (load **40 curated engineering boards** in 1 click, plus opt-in `RADAR_AUTO_SCAN_HOURS` background auto-scan). Includes instant full JD reader, fit scores, `exclude` / `minSalary` filters, persistent **Hide Company** blacklist, saved **Job Alert Rules** with live match counts, and async `202` scan progress polling.
- **34-Portal Job Hub & Chat Search** — Seeded directory of 34 high-signal job boards with custom portal CRUD, quick filters, saved searches, and natural-language chat search.
- **Editable Multi-Format ATS CV Studio + Realistic Humanizer** — Upload PDF/DOCX CVs, manage skills with interactive tag chips, use **Quick Generate (Best Match)** or generate multiple variants across **9 ATS themes × 5 strategies**:
  - Live side-by-side editor, **Before/After Diff vs Master**, live **Page-Fit Meter**, **Raw ATS Parser View** (Workday/Greenhouse preview), and anti-hallucination warnings
  - **CV Humanizer**: strips 40+ AI clichés while preserving metrics, facts, and tech stack
  - Exports: **PDF (print-ready)**, **DOCX (real Word file)**, **HTML**, **Markdown**, **TXT**, and **JSON**
- **Pipeline, Calendar & Referral Hub** — Drag-and-drop + keyboard (`←`/`→`) Kanban, Table view with **bulk actions**, **7-day Interview Calendar with overlap conflict detection** + `.ics` downloads, Undo toast after delete, transactional duplicate merge, and **Contacts Outreach Templates** (Cold DM, Referral Ask, Follow-up, Thank-You).
- **Standalone Zero-PII `/audit` Tool & Career Intelligence** — Shareable zero-signup resume trap detector (`GET /audit`, `POST /api/public/audit`) with anonymized SVG share cards, Defense Cheat Sheet, Interviewer screening mode, 1-paste Autopsy Loop, ROI Analyzer, Ghost-Rate Memory, Role-Drift brief, and inline SVG charts.
- **Browser Extension `v1.1.0` & Bookmarklet** — Ready-to-load Manifest V3 extension under [`extension/`](extension/README.md) with 1-click **Save to HireOS** and **React-safe ATS Form Autofill** (Greenhouse, Lever, Ashby, Workday).
- **Production Hardening & Free Auto-HTTPS** — `helmet`, gzip `compression`, `pino` structured logs + `X-Request-Id` + `/api/metrics`, `esbuild` minified bundles, multi-stage Docker build, scoped `1mb`/`10mb` JSON limits, SQLite `VACUUM INTO` backups & rollback in [`deploy.sh`](deploy.sh), free Let's Encrypt **Caddy HTTPS** profile ([`docs/DEPLOY.md`](docs/DEPLOY.md)), OpenAPI 3.1 (`/api/docs`), RFC-4180 CSV export/import, SSRF-safe webhooks, installable PWA (`/sw.js`), and GDPR data reset.

## Quick Start

### Local (Node.js ≥ 22)
```bash
git clone git@github.com:Manish-Shivade/HireOS.git
cd HireOS
npm install
npm run build
cp .env.example .env   # optional: add AI key, HIREOS_TOKEN, or RADAR_AUTO_SCAN_HOURS
npm start
```
Open `http://localhost:3000` (or `http://localhost:3000/audit` for the standalone CV Landmine Check, `http://localhost:3000/api/docs` for OpenAPI docs).

### VPS / Docker Compose (Free Auto-HTTPS via Caddy)
See [`docs/DEPLOY.md`](docs/DEPLOY.md) for the full guide:
```bash
cp .env.example .env
# Set HIREOS_TOKEN and HIREOS_DOMAIN in .env
docker compose --profile https up -d --build --scale nginx=0
```

## Testing & Quality Checks

```bash
npm run build   # esbuild minify public/app.js & public/styles.css into public/dist/
npm run check   # syntax check across server, scripts, libs, frontend & service worker
npm run lint    # ESLint flat config (zero errors required)
npm test        # 26 unit & integration tests (node --test)
npm run smoke   # live HTTP E2E smoke test against BASE_URL (default localhost:3000)
```

## Key Pages & API Overview

Full interactive schema: **`GET /api/docs`** and **`GET /api/openapi.json`**.

- **Web Pages:** `/` (Workspace), `/audit` (Standalone Free CV Landmine Check), `/api/docs` (Interactive OpenAPI Explorer)
- **Health & Search:** `/live`, `/ready`, `/health`, `/api/metrics`, `/api/search?q=`
- **Radar & Discovery:** `/api/radar/companies`, `/api/radar/companies/load-pack`, `/api/radar/scan?async=true`, `/api/radar/schedule`, `/api/radar/jobs`, `/api/radar/alerts`, `/api/radar/hidden`, `/api/portals`
- **Pipeline & Portability:** `/api/leads` (+ `/bulk`, `/export.csv`, `/import-csv`), `/api/applications` (+ `/bulk`, `/duplicates`, `/merge`, `/export.csv`, `/import-csv`), `/api/interviews` (+ `/ics`), `/api/contacts`, `/api/webhooks`, `/api/export`, `/api/import?dryRun=true`, `/api/data/reset`
- **CV Studio & Intelligence:** `/api/profile/master`, `/api/profile/import-cv`, `/api/cv/generate`, `/api/cv/humanize`, `/api/cv/landmines`, `/api/public/audit`, `/api/autopsies`, `/api/intelligence/roi`, `/api/intelligence/ghost-rates`, `/api/intelligence/offer-brief`

## License

[MIT](LICENSE)
