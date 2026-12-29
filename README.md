# HireOS

**HireOS v3** — a personal Job Search OS with SQLite persistence, a built-in Kanban/Table web dashboard, multi-provider AI scoring, and an **editable multi-format ATS CV Studio** (inspired by `ats-cv-builder`).

## What's New in v3.0

- **SQLite Persistence** — Built on Node 22's native `node:sqlite` (`data/hireos.db`, Docker volume `hireos-data`) so your profile, leads, applications, interviews, contacts, and CV variants survive restarts.
- **Built-in Web Dashboard** — Clean single-page UI with **Dashboard** (funnel metrics, weekly goals, upcoming interviews, stale alerts), **Pipeline** (Kanban + Table views + Detail Drawer), **Leads**, **Contacts/Referrals**, **CV Studio**, and **Settings/Backup**.
- **Editable Multi-Format ATS CV Studio** — Enter your Master Profile once + paste any Job Description to generate multiple tailored CV variants across **9 ATS-verified themes** and **5 tailoring strategies**:
  - Edit every variant independently with live side-by-side preview
  - Real-time ATS match score, keyword hit/miss chips, and **anti-hallucination diff warnings**
  - Pick & link the winning CV directly to an application
  - Export any variant as **PDF (print-ready)**, **DOCX (real Word file)**, **HTML**, **Markdown**, **TXT (ATS paste-ready)**, or **JSON**
- **Multi-Provider AI + Deterministic Fallback** — Supports **Gemini**, **Anthropic**, **OpenAI**, and **Ollama** with timeouts, prompt-injection delimiters, structured score breakdowns, cover letter / outreach / thank-you drafts, and interview prep kits — and falls back cleanly to deterministic ATS scoring with zero API keys.
- **Hardened API & Ops** — Optional `HIREOS_TOKEN` bearer auth, AI rate limiting, strict `PATCH` field whitelisting, duplicate-lead and duplicate-apply protection, full `DELETE /api/applications/:id`, `.ics` calendar downloads, JSON backup/restore, and automated `node --test` suite in CI.

## Quick Start

### Local
```bash
git clone git@github.com:Manish-Shivade/HireOS.git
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

## Testing & Checks

```bash
npm run check   # syntax checks across server, libs, and frontend
npm test        # automated API & CV Studio integration tests
```

## Key API Endpoints

| Area | Endpoints |
|---|---|
| Health & Meta | `GET /health`, `GET /api/info`, `GET /api/themes`, `GET /api/ai/status` |
| Profile & Resume | `GET/PUT /api/profile/master`, `GET/POST /api/profiles`, `GET/PUT /api/resume` |
| JD Tools | `POST /api/jd/analyze`, `POST /api/jd/import-url` |
| Leads | `GET/POST /api/leads`, `PATCH/DELETE /api/leads/:id`, `POST /api/leads/:id/apply` |
| Applications | `GET/POST /api/applications`, `GET/PATCH/DELETE /api/applications/:id`, `POST /api/applications/:id/score`, `/notes`, `/outreach`, `/interview-prep` |
| CV Studio | `GET /api/cv/variants`, `POST /api/cv/generate`, `POST /api/cv/preview`, `GET/PATCH/DELETE /api/cv/variants/:id`, `POST /api/cv/variants/:id/pick`, `/duplicate`, `GET /api/cv/variants/:id/export/:format` (`pdf\|docx\|html\|md\|txt\|json`) |
| Pipeline Ops | `GET/POST /api/interviews`, `PATCH/DELETE /api/interviews/:id`, `GET /api/interviews/:id/ics`, `GET/POST/PATCH/DELETE /api/contacts` |
| Stats & Backup | `GET /api/stats`, `PUT /api/goals`, `GET /api/export`, `POST /api/import` |

## License

[MIT](LICENSE)
