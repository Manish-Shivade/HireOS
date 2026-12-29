# Security Policy

## Reporting a Vulnerability
Please **do not** open a public issue for security vulnerabilities.
Instead, use GitHub **Private Vulnerability Reporting** on this repository (or contact the maintainer directly) with reproduction steps and impact.

## Deployment Security Checklist
- Always set a strong **`HIREOS_TOKEN`** environment variable when exposing HireOS beyond `localhost`. The server logs a warning in production if it is unset.
- Serve behind **HTTPS** (Caddy, Traefik, or Nginx + Certbot) — HSTS headers are emitted by `helmet`.
- Authentication is **header-only** (`Authorization: Bearer <token>` or `X-HireOS-Token`); query-string tokens are rejected to prevent leakage in logs.
- All user-supplied job URL imports enforce SSRF host filtering (private/loopback/link-local IP ranges blocked).
- CSV exports neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`).
- Run `npm audit --omit=dev --audit-level=high` (also enforced in CI).

## Supported Versions
Only the latest `main` branch (`v3.x`) receives security fixes.
