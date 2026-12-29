# HireOS

**HireOS v3** — a self-hosted Job Search OS with SQLite persistence, a Hiring.cafe-inspired Light/Dark workspace, **Live Target-Company ATS Radar**, multi-provider AI scoring, forensic **Interview Landmine Audit**, and an **editable multi-format ATS CV Studio** with a built-in **CV Humanizer**.

> **Prerequisite:** **Node.js ≥ 22** (required for Node's built-in `node:sqlite`). Docker images pin `node:22-alpine`. An `.nvmrc` (`22`) is included.

## Highlights

- **34-Portal Job Hub & Chat Search** — Seeded directory of 34 high-signal job boards (global, remote, startup, tech, EU/UK/India) with custom portal CRUD, quick filters, saved searches, and natural-language chat search.
- **Live Target-Company ATS Radar** — Polls official public Greenhouse, Lever, and Ashby boards directly for target companies, normalizes roles, filters out HR/EEO/benefits noise, scores fit against your Master Profile with skill-alias matching, checks link liveness, and promotes jobs straight into Leads or Applied.
- **Editable Multi-Format ATS CV Studio + Realistic Humanizer** — Save your Master Profile (plus named snapshots and automatic `localStorage` draft autosave), upload existing PDF/DOCX CVs to pre-fill, paste any Job URL or JD, and generate multiple tailored CV variants across **9 ATS-verified themes** and **5 strategies**:
  - Live side-by-side editor, real-time ATS score, hit/miss keyword chips, and anti-hallucination diff warnings
  - **CV Humanizer** (`POST /api/cv/humanize` + auto-humanize toggle): strips 40+ AI clichés and trailing fluff while preserving metrics, facts, and tech stack
  - Exports: **PDF (print-ready)**, **DOCX (real Word file)**, **HTML**, **Markdown**, **TXT (ATS paste-ready)**, and **JSON**
- **Career Intelligence Suite** —
  - **Forensic Interview Landmine Audit** (flags duplicate metrics, orphaned buzzwords, inflated ownership, unanchored numbers), printable Defense Cheat Sheet, Interviewer screening mode, and PII-stripped SVG Share Card
  - **Interview Question Autopsy Loop** (1-paste brain-dump parser → weak-spot heatmap auto-injected into future prep kits)
  - **Application ROI Analyzer**, **Ghost-Rate Memory**, and **Role-Drift & Competing-Offer Brief** (with `lowSample` statistical guardrails)
- **Polished UX & P0 Reliability** — Light/Dark theme, Topbar ↔ Sidebar toggle, customizable startup view & Dashboard ordering, 3-step onboarding checklist, live nav count badges, `Cmd+K` / `Ctrl+K` global search palette, `Esc` overlay dismissal, skip-link & `prefers-reduced-motion`, web manifest & inline SVG favicon.
- **Production Hardening** — `helmet`, gzip `compression` (Express + Nginx), general API & AI rate limiting, header-only `HIREOS_TOKEN` auth (with loud warning if unset in production), automatic SHA-256 content-hash asset versioning, SQLite `schema_migrations` + 10 indexes + `ANALYZE`, `/live` & DB-checked `/ready`/`/health` probes, transactional validated `POST /api/import` with `dryRun`.

## Quick Start

### Local (Node.js ≥ 22)
```bash
git clone https://github.com/Manish-Shivade/HireOS.git
cd HireOS
npm install
cp .env.example .env   # optional: add AI key and/or HIREOS_TOKEN
npm start
```
Open `http://localhost:3000`.

### Docker Compose
```bash
cp .env.example .env
docker compose up -d --build
```
Data persists automatically in the `hireos-data` Docker volume.

## Testing & Quality Checks

```bash
npm run check          # syntax checks across server, libs, and frontend
npm run test:unit      # unit tests for pure scoring, CV, humanizer, radar & intelligence logic
npm run test:integration  # end-to-end API & UI DOM-wiring tests
npm test               # runs both unit and integration suites
```

## Key API Endpoints

| Area | Endpoints |
|---|---|
| Health & Search | `GET /live`, `GET /ready`, `GET /health`, `GET /api/info`, `GET /api/search?q=`, `GET /api/themes`, `GET /api/ai/status` |
| Profile & Resume | `GET/PUT /api/profile/master`, `GET/POST /api/profiles`, `POST /api/profile/upload`, `GET/PUT /api/resume` |
| JD & Portals | `POST /api/jd/analyze`, `POST /api/jd/import-url`, `GET/POST/PATCH/DELETE /api/portals`, `POST /api/portals/chat-search` |
| Live ATS Radar | `GET/POST/DELETE /api/radar/companies`, `POST /api/radar/scan`, `POST /api/radar/rescore`, `GET /api/radar/jobs`, `PATCH /api/radar/jobs/:id`, `POST /api/radar/jobs/:id/promote` |
| Leads & Pipeline | `GET/POST/PATCH/DELETE /api/leads`, `POST /api/leads/:id/apply`, `GET/POST/GET/PATCH/DELETE /api/applications`, `/score`, `/notes`, `/outreach`, `/interview-prep`, `/drift/parse` |
| CV Studio | `GET /api/cv/variants`, `POST /api/cv/generate`, `POST /api/cv/humanize`, `POST /api/cv/landmines`, `POST /api/cv/defense-sheet`, `GET /api/cv/variants/:id/export/:format` (`pdf\|docx\|html\|md\|txt\|json`), `GET /api/cv/variants/:id/share-card` |
| Intelligence | `GET/POST/PATCH/DELETE /api/autopsies`, `POST /api/autopsies/parse`, `GET /api/intelligence/roi`, `GET /api/intelligence/ghost-rates`, `GET /api/intelligence/offers-brief` |
| Ops & Backup | `GET/POST/PATCH/DELETE /api/interviews`, `/ics`, `GET/POST/PATCH/DELETE /api/contacts`, `GET /api/stats`, `PUT /api/goals`, `GET /api/export`, `POST /api/import` (`?dryRun=true`) |

## License

[MIT](LICENSE)
