# Changelog

All notable changes to HireOS are documented here.

## [3.0.0] - 2026-12-29
### Added
- **Live Target-Company ATS Radar** — polls official Greenhouse, Lever, and Ashby boards with bounded concurrency, async `202` scan progress polling, noise-filtered fit scoring, skill aliases, and liveness checks.
- **34-Portal Job Hub & Chat Search** — seeded high-signal portals, custom portal CRUD, quick filters, saved searches, and natural-language chat search.
- **Editable Multi-Format ATS CV Studio + Realistic Humanizer** — 9 ATS themes, 5 strategies, PDF/DOCX/HTML/MD/TXT/JSON exports, named Master Profile snapshots, `localStorage` draft autosave/restore, and AI cliché stripping that preserves metrics/facts.
- **Career Intelligence Suite** — forensic Interview Landmine Audit v2 (with Defense Cheat Sheet, Interviewer mode, and PII-stripped SVG Share Card), 1-paste Autopsy brain-dump parser, ROI Analyzer, Ghost-Rate Memory, and Role-Drift / Competing-Offer Brief.
- **P0 & P1 Hardening & Power-User UX** — `helmet`, gzip `compression`, `pino` structured logging + `X-Request-Id` + `/api/metrics`, `esbuild` minification + multi-stage Docker build, SQLite `schema_migrations` + 10 indexes + `ANALYZE`, `/live` & DB-checked `/ready`/`/health`, transactional validated `POST /api/import?dryRun=true`, OpenAPI 3.1 + `/api/docs`, RFC-4180 CSV export/import, bulk actions, `Cmd+K` palette, `g <key>` shortcuts, browser notification reminders, Manifest V3 extension + bookmarklet capture, ESLint/Prettier CI gate, and 22 unit & integration tests.
