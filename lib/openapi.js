'use strict';

/**
 * Zero-dependency OpenAPI 3.1 specification builder and offline HTML API explorer.
 */

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function op(tag, summary, extra = {}) {
  return {
    tags: [tag],
    summary,
    responses: { 200: { description: 'OK' } },
    ...extra,
  };
}

function buildOpenApiSpec(version = '3.0.0') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'HireOS API',
      version,
      description:
        'Self-hosted Job Search OS API: Live ATS Radar, 34-Portal Hub, Multi-Format Editable CV Studio, CV Humanizer, Forensic Landmine Audit, Autopsy Loop, ROI & Ghost-Rate Intelligence, CSV & JSON Backup.',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Optional HIREOS_TOKEN header (Authorization: Bearer <token> or X-HireOS-Token).',
        },
      },
    },
    security: [{ bearerAuth: [] }],
    paths: {
      '/live': { get: op('Health', 'Liveness probe', { security: [] }) },
      '/ready': { get: op('Health', 'Readiness probe (checks SQLite SELECT 1)', { security: [] }) },
      '/health': { get: op('Health', 'Health, version, uptime & DB check', { security: [] }) },
      '/api/info': { get: op('Health', 'App metadata, AI status & theme/strategy counts', { security: [] }) },
      '/api/auth/check': { get: op('Health', 'Check whether HIREOS_TOKEN is required/valid', { security: [] }) },
      '/api/metrics': { get: op('Health', 'Process uptime, memory MB & HTTP status counters') },
      '/api/search': {
        get: op('Search', 'Global search across applications, leads, radar jobs, contacts, CV variants & portals', {
          parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
        }),
      },
      '/api/ai/status': { get: op('AI & Meta', 'Configured AI provider status') },
      '/api/themes': { get: op('AI & Meta', 'Available ATS CV themes and tailoring strategies') },
      '/api/profile/master': {
        get: op('Profiles', 'Get Master Profile'),
        put: op('Profiles', 'Save Master Profile'),
      },
      '/api/profiles': {
        get: op('Profiles', 'List Master Profile & saved snapshots'),
        post: op('Profiles', 'Create a named profile snapshot'),
      },
      '/api/profile/upload': { post: op('Profiles', 'Parse uploaded PDF/DOCX/TXT CV into profile JSON') },
      '/api/jd/analyze': { post: op('JD Tools', 'Extract ATS keywords & red flags from a Job Description') },
      '/api/jd/import-url': { post: op('JD Tools', 'Fetch and parse job details from a public URL (SSRF-safe)') },
      '/api/portals': {
        get: op('Portals', 'List seeded and custom job portals'),
        post: op('Portals', 'Create custom job portal'),
      },
      '/api/portals/{id}': {
        patch: op('Portals', 'Update portal'),
        delete: op('Portals', 'Delete custom portal'),
      },
      '/api/portals/chat-search': { post: op('Portals', 'Natural-language chat search across portals') },
      '/api/radar/companies': {
        get: op('ATS Radar', 'List watched Greenhouse/Lever/Ashby target companies'),
        post: op('ATS Radar', 'Add target company board'),
      },
      '/api/radar/companies/load-pack': {
        post: op('ATS Radar', 'Idempotently load 40 curated public tech ATS boards'),
      },
      '/api/radar/companies/{id}': { delete: op('ATS Radar', 'Remove target company board') },
      '/api/radar/schedule': { get: op('ATS Radar', 'Get opt-in background auto-scan schedule status') },
      '/api/radar/alerts': {
        get: op('ATS Radar', 'List saved job alert rules with live match counts'),
        post: op('ATS Radar', 'Create saved job alert rule'),
      },
      '/api/radar/alerts/{id}': { delete: op('ATS Radar', 'Delete saved job alert rule') },
      '/api/radar/hidden': {
        get: op('ATS Radar', 'List hidden (blacklisted) company names'),
        post: op('ATS Radar', 'Hide a company from Radar results'),
      },
      '/api/radar/hidden/{name}': { delete: op('ATS Radar', 'Unhide a previously hidden company') },
      '/api/radar/scan': {
        post: op('ATS Radar', 'Scan watched ATS boards (pass ?async=true for 202 + job polling)', {
          parameters: [{ name: 'async', in: 'query', schema: { type: 'boolean' } }],
        }),
      },
      '/api/radar/scan/{jobId}': { get: op('ATS Radar', 'Poll async radar scan job progress') },
      '/api/radar/rescore': { post: op('ATS Radar', 'Re-score all scanned radar jobs against Master Profile') },
      '/api/radar/jobs': {
        get: op('ATS Radar', 'List filtered & paginated radar jobs (total, limit, offset, hasMore)'),
      },
      '/api/radar/jobs/{id}': { patch: op('ATS Radar', 'Update radar job triage status') },
      '/api/radar/jobs/{id}/promote': { post: op('ATS Radar', 'Promote radar job into Leads or Applied') },
      '/api/leads': {
        get: op('Leads', 'List paginated leads (total, limit, offset, hasMore)'),
        post: op('Leads', 'Create lead'),
      },
      '/api/leads/bulk': { post: op('Leads', 'Bulk set status or delete leads (up to 200 IDs)') },
      '/api/leads/export.csv': { get: op('Leads', 'Export leads as RFC-4180 CSV') },
      '/api/leads/import-csv': { post: op('Leads', 'Import leads from CSV text (skips duplicates)') },
      '/api/leads/{id}': {
        patch: op('Leads', 'Update lead'),
        delete: op('Leads', 'Delete lead'),
      },
      '/api/leads/{id}/apply': { post: op('Leads', 'Convert lead to Application and score it') },
      '/api/applications': {
        get: op('Applications', 'List paginated applications (total, limit, offset, hasMore)'),
        post: op('Applications', 'Create application'),
      },
      '/api/applications/bulk': { post: op('Applications', 'Bulk set status, score, or delete applications') },
      '/api/applications/duplicates': { get: op('Applications', 'Find duplicate application groups') },
      '/api/applications/merge': { post: op('Applications', 'Transactionally merge two duplicate applications') },
      '/api/applications/export.csv': { get: op('Applications', 'Export applications as RFC-4180 CSV') },
      '/api/applications/import-csv': { post: op('Applications', 'Import applications from CSV text (skips duplicates)') },
      '/api/applications/{id}': {
        get: op('Applications', 'Get application details & activity timeline'),
        patch: op('Applications', 'Update application'),
        delete: op('Applications', 'Delete application'),
      },
      '/api/applications/{id}/score': { post: op('Applications', 'Run AI or deterministic ATS scoring') },
      '/api/applications/{id}/notes': { post: op('Applications', 'Add activity note') },
      '/api/applications/{id}/outreach': { post: op('Applications', 'Generate cover letter / outreach / thank-you') },
      '/api/applications/{id}/interview-prep': { post: op('Applications', 'Generate prep kit (auto-injects open autopsies)') },
      '/api/applications/{id}/drift': { get: op('Intelligence', 'Evaluate role drift vs. original JD') },
      '/api/applications/{id}/drift/parse': { post: op('Intelligence', 'Extract actual scope/comp from messy call notes') },
      '/api/cv/variants': { get: op('CV Studio', 'List paginated CV variants') },
      '/api/cv/generate': { post: op('CV Studio', 'Generate tailored multi-format CV variants (supports humanize: true)') },
      '/api/cv/preview': { post: op('CV Studio', 'Render live HTML preview + ATS score') },
      '/api/cv/humanize': { post: op('CV Studio', 'Rewrite AI clichés into realistic human wording') },
      '/api/cv/landmines': { post: op('Intelligence', 'Forensic Interview Landmine Audit (candidate or interviewer mode)') },
      '/api/cv/defense-sheet': { post: op('Intelligence', 'Generate Defense Cheat Sheet / 5-min Screening Guide') },
      '/api/cv/landmines/share-card': { post: op('Intelligence', 'Generate PII-stripped SVG bluff-risk share card') },
      '/api/cv/variants/{id}': {
        get: op('CV Studio', 'Get CV variant'),
        patch: op('CV Studio', 'Save edited CV variant'),
        delete: op('CV Studio', 'Delete CV variant'),
      },
      '/api/cv/variants/{id}/pick': { post: op('CV Studio', 'Mark variant as picked for its application') },
      '/api/cv/variants/{id}/duplicate': { post: op('CV Studio', 'Duplicate CV variant') },
      '/api/cv/variants/{id}/export/{format}': {
        get: op('CV Studio', 'Export variant as pdf|docx|html|md|txt|json'),
      },
      '/api/cv/variants/{id}/defense-sheet': { get: op('Intelligence', 'Export variant defense sheet (html|md)') },
      '/api/cv/variants/{id}/share-card': { get: op('Intelligence', 'Export PII-stripped SVG share card') },
      '/api/autopsies': {
        get: op('Intelligence', 'List interview autopsies & weak-spot heatmap'),
        post: op('Intelligence', 'Log interview autopsy'),
      },
      '/api/autopsies/parse': { post: op('Intelligence', '1-paste brain-dump autopsy parser') },
      '/api/intelligence/roi': { get: op('Intelligence', 'Application effort-to-callback ROI report') },
      '/api/intelligence/ghost-rates': { get: op('Intelligence', 'Company & ATS ghost-rate memory') },
      '/api/intelligence/offers-brief': { get: op('Intelligence', 'Competing-offer alignment & leverage script') },
      '/api/interviews': {
        get: op('Interviews', 'List interviews'),
        post: op('Interviews', 'Schedule interview'),
      },
      '/api/interviews/{id}/ics': { get: op('Interviews', 'Download .ics calendar invite') },
      '/api/contacts': {
        get: op('Contacts', 'List paginated contacts/referrals'),
        post: op('Contacts', 'Add contact'),
      },
      '/api/stats': { get: op('Ops & Backup', 'Dashboard funnel stats, profileScore, follow-ups & stale alerts') },
      '/api/goals': { put: op('Ops & Backup', 'Update weekly goals') },
      '/api/export': { get: op('Ops & Backup', 'Export full JSON backup') },
      '/api/import': {
        post: op('Ops & Backup', 'Transactional validated JSON backup import (?dryRun=true supported)'),
        parameters: [{ name: 'dryRun', in: 'query', schema: { type: 'boolean' } }],
      },
      '/api/openapi.json': { get: op('AI & Meta', 'OpenAPI 3.1 JSON specification', { security: [] }) },
      '/api/docs': { get: op('AI & Meta', 'Interactive offline API documentation page', { security: [] }) },
      '/audit': { get: op('Intelligence', 'Standalone zero-signup CV Landmine Check web page', { security: [] }) },
      '/api/public/audit': { post: op('Intelligence', 'Zero-PII deterministic CV Landmine Audit + share card', { security: [] }) },
      '/api/webhooks': {
        get: op('Ops & Backup', 'Get webhook configuration'),
        put: op('Ops & Backup', 'Update SSRF-safe webhook URL and subscribed events'),
      },
      '/api/webhooks/test': { post: op('Ops & Backup', 'Send a test webhook event') },
      '/api/data/reset': { post: op('Ops & Backup', 'GDPR wipe all personal data (requires confirm: DELETE_ALL_DATA)') },
    },
  };
}

function renderApiDocsHtml(spec) {
  const rows = [];
  for (const [routePath, methods] of Object.entries(spec.paths)) {
    for (const [method, info] of Object.entries(methods)) {
      const tag = (info.tags && info.tags[0]) || 'General';
      rows.push({ method: method.toUpperCase(), path: routePath, tag, summary: info.summary || '' });
    }
  }
  const tags = [...new Set(rows.map((r) => r.tag))].sort();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>HireOS API Docs (OpenAPI ${escapeHtml(spec.openapi)})</title>
  <style>
    :root { --bg:#f1f5f9; --card:#fff; --text:#0f172a; --muted:#475569; --border:#cbd5e1; --accent:#2563eb; }
    @media (prefers-color-scheme: dark) {
      :root { --bg:#0b1220; --card:#111a2e; --text:#e2e8f0; --muted:#94a3b8; --border:#24324c; --accent:#60a5fa; }
    }
    body { margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); }
    main { max-width:980px; margin:0 auto; padding:24px 16px 60px; }
    header { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px; }
    h1 { margin:0; font-size:24px; }
    .muted { color:var(--muted); font-size:13px; }
    .controls { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
    input, select { padding:8px 12px; border-radius:8px; border:1px solid var(--border); background:var(--card); color:var(--text); font-size:13px; }
    .list { display:flex; flex-direction:column; gap:8px; }
    .row { display:grid; grid-template-columns:76px 1fr 120px; gap:10px; align-items:center; background:var(--card); border:1px solid var(--border); border-radius:10px; padding:10px 14px; }
    .m { font-weight:800; font-size:11px; text-align:center; padding:4px 6px; border-radius:6px; color:#fff; }
    .GET { background:#0284c7; } .POST { background:#16a34a; } .PUT { background:#d97706; } .PATCH { background:#7c3aed; } .DELETE { background:#dc2626; }
    .path { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; font-weight:600; }
    .tag { font-size:11px; text-align:right; color:var(--muted); }
    a { color:var(--accent); text-decoration:none; font-size:13px; font-weight:600; }
    @media (max-width:640px) { .row { grid-template-columns:68px 1fr; } .tag { display:none; } }
  </style>
</head>
<body>
  <main>
    <header>
      <div>
        <h1>HireOS API Docs <span class="muted">v${escapeHtml(spec.info.version)}</span></h1>
        <div class="muted">${rows.length} documented endpoints · OpenAPI ${escapeHtml(spec.openapi)}</div>
      </div>
      <div style="display:flex;gap:14px;">
        <a href="/api/openapi.json" target="_blank" rel="noopener">openapi.json</a>
        <a href="/">← Back to HireOS</a>
      </div>
    </header>
    <div class="controls">
      <input id="q" type="search" placeholder="Filter by path or summary…" style="flex:1;min-width:200px;" />
      <select id="tag"><option value="">All groups</option>${tags.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}</select>
    </div>
    <div class="list" id="list">
      ${rows.map((r) => `<div class="row" data-tag="${escapeHtml(r.tag)}" data-text="${escapeHtml((r.method + ' ' + r.path + ' ' + r.summary + ' ' + r.tag).toLowerCase())}">
        <span class="m ${r.method}">${r.method}</span>
        <div><div class="path">${escapeHtml(r.path)}</div><div class="muted">${escapeHtml(r.summary)}</div></div>
        <span class="tag">${escapeHtml(r.tag)}</span>
      </div>`).join('')}
    </div>
  </main>
  <script>
    const q = document.getElementById('q');
    const tag = document.getElementById('tag');
    const items = [...document.querySelectorAll('.row')];
    function apply() {
      const qt = q.value.trim().toLowerCase();
      const tt = tag.value;
      for (const el of items) {
        const ok = (!qt || el.dataset.text.includes(qt)) && (!tt || el.dataset.tag === tt);
        el.style.display = ok ? '' : 'none';
      }
    }
    q.addEventListener('input', apply);
    tag.addEventListener('change', apply);
  </script>
</body>
</html>`;
}

module.exports = {
  buildOpenApiSpec,
  renderApiDocsHtml,
};
