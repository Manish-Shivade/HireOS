# Changelog

All notable changes to HireOS are documented here.

## [3.1.0] - 2026-12-30
### Added
- **Hiring.cafe-Style Split-Pane Job Reader** — compact scrollable cards alongside an instant full JD reader with 1-click **Tailor CV**, **Mark Applied**, **Save Lead**, **Check Live**, **Skip**, and **Hide Co.** actions.
- **40-Board Curated Tech ATS Pack & Saved Job Alert Rules** — idempotent loader for 40 public Greenhouse/Lever/Ashby engineering boards, `exclude` keyword & `minSalary` filters, persistent **Hide Company** blacklist, and saved alerts with live match counts.
- **Opt-In Scheduled Radar Auto-Scan** — background interval scanning via `RADAR_AUTO_SCAN_HOURS` + `GET /api/radar/schedule`.
- **True Drag-and-Drop Kanban & 7-Day Interview Calendar** — HTML5 drag-and-drop, keyboard `←`/`→` stage moves, optimistic updates, and a weekly interview calendar with automatic overlap conflict detection and `.ics` downloads.
- **CV Studio Pro Polish** — **Before/After Diff vs Master**, live **Page-Fit Meter**, **Raw ATS Parser View** (Workday/Greenhouse plain-text check), **Quick Generate (Best Match)** preset, and interactive **Skill Tag Chips**.
- **Contacts Referral & Outreach Hub** — personalized Cold DM, Referral Ask, 7-Day Follow-up, and Thank-You templates with inline status tracking and **Copy & Mark Requested**.
- **Browser Extension `v1.1.0` 1-Click Form Autofill** — fills blank Name, Email, Phone, Location, LinkedIn, GitHub, and Portfolio inputs on Greenhouse, Lever, Ashby, and Workday directly from your Master Profile (React-safe).
- **Standalone Zero-PII `/audit` Landmine Check Tool** — shareable, zero-signup resume auditor with downloadable anonymized SVG bluff-risk share card (`POST /api/public/audit`).
- **Staging & VPS Hardening** — fixed `deploy.sh` service name (`app`) + WAL-safe `VACUUM INTO` backups, fixed Nginx CSP `blob:` for Share Cards, scoped `10mb` JSON limit strictly to upload/import (`1mb` default), Docker `mem_limit` + log rotation, free **Caddy auto-HTTPS** profile + [`docs/DEPLOY.md`](docs/DEPLOY.md), GDPR data reset (`POST /api/data/reset`), Undo toast after delete, autosave badge, inline SVG funnel/ROI charts, PWA offline-shell `/sw.js`, and [`scripts/smoke.js`](scripts/smoke.js) E2E HTTP smoke suite in CI.

## [3.0.0] - 2026-12-29
### Added
- **Live Target-Company ATS Radar**, **34-Portal Job Hub**, **Editable Multi-Format ATS CV Studio + Realistic Humanizer**, **Forensic Interview Landmine Audit v2**, **Autopsy Loop**, **ROI Analyzer**, **Ghost-Rate Memory**, **Role-Drift & Offer Brief**, `pino` structured logging + `X-Request-Id`, `esbuild` minification, OpenAPI 3.1 + `/api/docs`, RFC-4180 CSV export/import, bulk actions, duplicate merge, webhooks, Manifest V3 capture extension, ESLint/Prettier CI gate, and unit/integration test suites.
