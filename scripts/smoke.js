'use strict';

/**
 * Zero-dependency end-to-end HTTP smoke check for a running HireOS instance.
 * Usage: BASE_URL=http://127.0.0.1:3000 node scripts/smoke.js
 */

const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');

async function check(label, path, opts = {}, validate) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${label} failed: ${path} returned HTTP ${res.status}`);
  }
  if (validate) validate(text, res);
  console.log(`✓ ${label} (${res.status})`);
}

async function main() {
  console.log(`Smoke-testing HireOS at ${baseUrl}`);
  await check('Liveness probe', '/live', {}, (t) => {
    if (JSON.parse(t).status !== 'live') throw new Error('Expected live status');
  });
  await check('Readiness probe (DB)', '/ready', {}, (t) => {
    const j = JSON.parse(t);
    if (j.db !== 'ok') throw new Error(`DB not ok: ${t}`);
  });
  await check('Health probe', '/health', {}, (t) => {
    const j = JSON.parse(t);
    if (!j.version) throw new Error('Missing version');
  });
  await check('Main app HTML + hashed assets', '/', {}, (t) => {
    if (!/\/(?:dist\/app\.min\.js|app\.js)\?v=[a-f0-9]+/.test(t)) {
      throw new Error('Missing content-hashed app script reference');
    }
  });
  await check('Service worker', '/sw.js');
  await check('Web app manifest', '/manifest.webmanifest');
  await check('OpenAPI 3.1 JSON', '/api/openapi.json', {}, (t) => {
    const j = JSON.parse(t);
    if (Object.keys(j.paths || {}).length < 70) {
      throw new Error(`Expected >=70 OpenAPI paths, got ${Object.keys(j.paths || {}).length}`);
    }
  });
  await check('Offline API Docs', '/api/docs');
  await check('Standalone /audit page', '/audit', {}, (t) => {
    if (!t.includes('Free CV Landmine Check')) throw new Error('Unexpected /audit markup');
  });
  await check(
    'Zero-PII /api/public/audit',
    '/api/public/audit',
    {
      method: 'POST',
      body: JSON.stringify({
        text: 'Skills: AWS, Kubernetes, Kafka\n- Improved uptime by 25%.\n- Improved latency by 25%.',
      }),
    },
    (t) => {
      const j = JSON.parse(t);
      if (!j.audit || !j.shareCardSvg) throw new Error('Missing audit/shareCardSvg');
    }
  );
  await check('Radar auto-scan schedule', '/api/radar/schedule');
  console.log('All smoke checks passed!');
}

main().catch((err) => {
  console.error('Smoke test failed:', err.message);
  process.exit(1);
});
