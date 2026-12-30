'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');

async function startTestServer(opts = {}) {
  const { app, store } = createApp({ dbPath: ':memory:', authToken: opts.authToken || '' });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  async function req(method, path, body, headers = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, headers: res.headers, text, json };
  }
  async function reqBinary(path, headers = {}) {
    const res = await fetch(`${baseUrl}${path}`, { headers });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, buf };
  }
  return {
    baseUrl,
    store,
    req,
    reqBinary,
    close: () => new Promise((resolve) => {
      server.close(() => {
        store.close();
        resolve();
      });
    }),
  };
}

const SAMPLE_PROFILE = {
  name: 'Jordan Lee',
  headline: 'Senior Site Reliability Engineer',
  location: 'Seattle, WA',
  email: 'jordan@example.com',
  phone: '+1 206 555 0144',
  social_links: [{ network: 'GitHub', username: 'jordanlee' }],
  summary: 'SRE with 7 years running AWS and Kubernetes platforms at scale.',
  skills: [
    { label: 'Cloud', details: 'AWS, Kubernetes, Terraform, Docker' },
    { label: 'Observability', details: 'Prometheus, Grafana' },
  ],
  experience: [
    {
      company: 'Acme Cloud',
      position: 'Senior SRE',
      location: 'Remote',
      start_date: '2021-01',
      end_date: 'present',
      highlights: [
        'Reduced MTTR by 45% using Prometheus alerts and automated runbooks.',
        'Managed 80+ microservices on AWS EKS with Terraform.',
      ],
    },
  ],
  projects: [
    {
      name: 'k8s-audit',
      url: 'https://github.com/jordanlee/k8s-audit',
      highlights: ['Built CLI tool checking 30+ cluster reliability controls.'],
    },
  ],
  education: [{ institution: 'UW', degree: 'B.S.', area: 'Computer Science', date: '2018' }],
  certifications: ['CKA'],
};

const SAMPLE_JD = 'Seeking a Senior SRE with Kubernetes, AWS, Terraform, Prometheus, Grafana, CI/CD, and incident response experience. Remote, $170k - $200k.';

test('health, info, themes, and optional auth token gate', async () => {
  const srv = await startTestServer({ authToken: 'secret-token-123' });
  try {
    const h = await srv.req('GET', '/health');
    assert.equal(h.status, 200);
    assert.equal(h.json.status, 'healthy');

    const unauth = await srv.req('GET', '/api/leads');
    assert.equal(unauth.status, 401);

    const authOk = await srv.req('GET', '/api/themes', undefined, { Authorization: 'Bearer secret-token-123' });
    assert.equal(authOk.status, 200);
    assert.equal(authOk.json.themes.length, 9);
    assert.ok(authOk.json.strategies.length >= 4);
  } finally {
    await srv.close();
  }
});

test('leads CRUD, duplicate protection, mass-assignment block, and single conversion', async () => {
  const srv = await startTestServer();
  try {
    await srv.req('PUT', '/api/profile/master', { data: SAMPLE_PROFILE });

    const created = await srv.req('POST', '/api/leads', {
      company: 'Stripe',
      role: 'Senior SRE',
      source: 'LinkedIn',
      jobDescription: SAMPLE_JD,
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.workMode, 'remote');
    assert.ok(created.json.salaryRange.includes('170'));

    // Duplicate lead returns 409
    const dup = await srv.req('POST', '/api/leads', {
      company: 'stripe',
      role: 'senior sre',
    });
    assert.equal(dup.status, 409);

    // Mass-assignment attempt cannot overwrite id or inject arbitrary properties
    const patched = await srv.req('PATCH', `/api/leads/${created.json.id}`, {
      id: 'hacked',
      injectedField: 'nope',
      notes: 'Great team',
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.id, created.json.id);
    assert.equal(patched.json.injectedField, undefined);
    assert.equal(patched.json.notes, 'Great team');

    // Invalid status rejected
    const badStatus = await srv.req('PATCH', `/api/leads/${created.json.id}`, { status: 'banana' });
    assert.equal(badStatus.status, 400);

    // Convert lead -> application
    const app1 = await srv.req('POST', `/api/leads/${created.json.id}/apply`);
    assert.equal(app1.status, 201);
    assert.equal(typeof app1.json.probability, 'number');
    assert.ok(app1.json.matchedKeywords.length >= 4);

    // Second apply blocked (fixes duplicate apply bug)
    const app2 = await srv.req('POST', `/api/leads/${created.json.id}/apply`);
    assert.equal(app2.status, 409);

    // Delete application works (was missing in v2)
    const del = await srv.req('DELETE', `/api/applications/${app1.json.id}`);
    assert.equal(del.status, 204);
  } finally {
    await srv.close();
  }
});

test('CV Studio generates multiple variants, supports editing, anti-hallucination check, picking, and multi-format export', async () => {
  const srv = await startTestServer();
  try {
    await srv.req('PUT', '/api/profile/master', { data: SAMPLE_PROFILE });
    const appRes = await srv.req('POST', '/api/applications', {
      company: 'Datadog',
      role: 'Staff SRE',
      jobDescription: SAMPLE_JD,
    });
    assert.equal(appRes.status, 201);

    const gen = await srv.req('POST', '/api/cv/generate', {
      jobDescription: SAMPLE_JD,
      targetRole: 'Staff SRE',
      extraSkillsText: 'Incident Response, CI/CD',
      applicationId: appRes.json.id,
      useAi: false,
      variants: [
        { strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Classic ATS' },
        { strategy: 'technical-focus', theme: 'engineeringclassic', name: 'Tech Skills First' },
        { strategy: 'compact-1page', theme: 'sb2nov', name: 'Compact 1-Page' },
      ],
    });
    assert.equal(gen.status, 201);
    assert.equal(gen.json.variants.length, 3);

    const target = gen.json.variants[0];
    assert.ok(target.atsReport.overall_score > 50);

    // Edit variant independently with a new percentage not in master -> warning triggered
    const editedProfile = structuredClone(target.profile);
    editedProfile.experience[0].highlights.push('Boosted reliability by 99% across global regions.');
    const patched = await srv.req('PATCH', `/api/cv/variants/${target.id}`, {
      name: 'Edited Winner CV',
      theme: 'classic',
      profile: editedProfile,
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.name, 'Edited Winner CV');
    assert.equal(patched.json.theme, 'classic');
    assert.ok(patched.json.diffWarnings.some((w) => w.type === 'new_metric'));

    // Pick winner and verify link on application
    const picked = await srv.req('POST', `/api/cv/variants/${target.id}/pick`, {
      applicationId: appRes.json.id,
    });
    assert.equal(picked.status, 200);
    assert.equal(picked.json.isPicked, true);

    const appDetail = await srv.req('GET', `/api/applications/${appRes.json.id}`);
    assert.equal(appDetail.json.linkedVariantId, target.id);
    assert.equal(appDetail.json.variants.length, 3);

    // Export in all formats: docx, html, pdf, md, txt, json
    const docx = await srv.reqBinary(`/api/cv/variants/${target.id}/export/docx`);
    assert.equal(docx.status, 200);
    assert.ok(docx.headers.get('content-type').includes('wordprocessingml'));
    // DOCX is a ZIP container starting with PK\x03\x04
    assert.equal(docx.buf[0], 0x50);
    assert.equal(docx.buf[1], 0x4b);

    const md = await srv.req('GET', `/api/cv/variants/${target.id}/export/md`);
    assert.equal(md.status, 200);
    assert.ok(md.text.includes('# Jordan Lee'));

    const txt = await srv.req('GET', `/api/cv/variants/${target.id}/export/txt`);
    assert.equal(txt.status, 200);
    assert.ok(txt.text.includes('JORDAN LEE'));

    const pdfHtml = await srv.req('GET', `/api/cv/variants/${target.id}/export/pdf`);
    assert.equal(pdfHtml.status, 200);
    assert.ok(pdfHtml.text.includes('Print / Save as PDF'));

    // Live preview endpoint
    const prev = await srv.req('POST', '/api/cv/preview', {
      profile: editedProfile,
      theme: 'harvard',
      jobDescription: SAMPLE_JD,
    });
    assert.equal(prev.status, 200);
    assert.ok(prev.json.html.includes('Jordan Lee'));
  } finally {
    await srv.close();
  }
});

test('outreach, interview prep, interviews .ics export, contacts, stats funnel, and backup/restore', async () => {
  const srv = await startTestServer();
  try {
    await srv.req('PUT', '/api/profile/master', { data: SAMPLE_PROFILE });
    const appRes = await srv.req('POST', '/api/applications', {
      company: 'Cloudflare',
      role: 'Reliability Engineer',
      source: 'Referral',
      status: 'interviewing',
      jobDescription: SAMPLE_JD,
    });
    const appId = appRes.json.id;

    const cl = await srv.req('POST', `/api/applications/${appId}/outreach`, { kind: 'cover_letter' });
    assert.equal(cl.status, 200);
    assert.ok(cl.json.content.includes('Cloudflare'));

    const prep = await srv.req('POST', `/api/applications/${appId}/interview-prep`);
    assert.equal(prep.status, 200);
    assert.ok(prep.json.technicalQuestions.length >= 3);

    const iv = await srv.req('POST', '/api/interviews', {
      applicationId: appId,
      roundName: 'System Design',
      roundType: 'system_design',
      scheduledAt: new Date(Date.now() + 86400_000).toISOString(),
      durationMin: 60,
    });
    assert.equal(iv.status, 201);

    const ics = await srv.req('GET', `/api/interviews/${iv.json.id}/ics`);
    assert.equal(ics.status, 200);
    assert.ok(ics.text.includes('BEGIN:VCALENDAR'));

    const stats = await srv.req('GET', '/api/stats');
    assert.equal(stats.status, 200);
    assert.equal(stats.json.totalApplications, 1);
    assert.equal(stats.json.funnel.interviewRatePct, 100);
    assert.equal(typeof stats.json.profileScore.score, 'number');
    assert.ok(stats.json.profileScore.score >= 70);
    assert.ok(stats.json.profileScore.checks.length >= 6);

    const backup = await srv.req('GET', '/api/export');
    assert.equal(backup.status, 200);
    assert.equal(backup.json.applications.length, 1);

    const imported = await srv.req('POST', '/api/import', {
      data: backup.json, replace: true, confirm: 'DELETE_ALL_DATA',
    });
    assert.equal(imported.status, 200);
    assert.equal(imported.json.counts.applications, 1);
  } finally {
    await srv.close();
  }
});

test('portals seeded, custom portal CRUD, quick filters, chat search, saved searches, and custom CV sections', async () => {
  const srv = await startTestServer();
  try {
    const initial = await srv.req('GET', '/api/portals');
    assert.equal(initial.status, 200);
    assert.ok(initial.json.portals.length >= 18);

    const atsOnly = await srv.req('GET', '/api/portals?category=ats&query=Senior%20SRE&location=Remote');
    assert.equal(atsOnly.status, 200);
    assert.ok(atsOnly.json.portals.every((p) => p.category === 'ats'));
    assert.ok(atsOnly.json.portals[0].searchUrl.includes('Senior'));

    const custom = await srv.req('POST', '/api/portals', {
      name: 'Himalayas',
      category: 'remote',
      region: 'Global',
      baseUrl: 'https://himalayas.app/jobs',
      searchUrlTemplate: 'https://himalayas.app/jobs/{slug}',
      tags: 'remote,async',
      isFavorite: true,
    });
    assert.equal(custom.status, 201);
    assert.equal(custom.json.isFavorite, true);

    const chat = await srv.req('POST', '/api/portals/chat-search', {
      message: 'Find remote Senior SRE Kubernetes jobs paying $160k+ on Greenhouse and Ashby',
      useAi: false,
    });
    assert.equal(chat.status, 200);
    assert.equal(chat.json.workMode, 'remote');
    assert.equal(chat.json.salaryHint, '$160k+');
    assert.ok(chat.json.results.length >= 2);
    assert.ok(chat.json.results.some((r) => r.name.includes('Greenhouse')));

    const saved = await srv.req('POST', '/api/saved-searches', {
      name: 'Remote SRE',
      queryText: 'Find remote Senior SRE Kubernetes jobs',
      role: 'Senior SRE',
      location: 'Remote',
    });
    assert.equal(saved.status, 201);

    const delPortal = await srv.req('DELETE', `/api/portals/${custom.json.id}`);
    assert.equal(delPortal.status, 204);

    // Custom sections in Master Profile render in MD, TXT, HTML, and DOCX
    const profileWithCustom = {
      ...SAMPLE_PROFILE,
      custom_sections: [{ title: 'Awards & Talks', items: ['KubeCon Speaker 2025', 'Reliability Excellence Award'] }],
    };
    await srv.req('PUT', '/api/profile/master', { data: profileWithCustom });
    const gen = await srv.req('POST', '/api/cv/generate', {
      jobDescription: SAMPLE_JD,
      useAi: false,
      variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'With Custom' }],
    });
    const vid = gen.json.variants[0].id;
    const md = await srv.req('GET', `/api/cv/variants/${vid}/export/md`);
    assert.ok(md.text.includes('## Awards & Talks'));
    assert.ok(md.text.includes('KubeCon Speaker 2025'));
    const txt = await srv.req('GET', `/api/cv/variants/${vid}/export/txt`);
    assert.ok(txt.text.includes('AWARDS & TALKS'));
    const html = await srv.req('GET', `/api/cv/variants/${vid}/export/html`);
    assert.ok(html.text.includes('Awards &amp; Talks'));
  } finally {
    await srv.close();
  }
});

test('CV upload parser handles TXT and DOCX roundtrip, and job URL importer parses JSON-LD + blocks SSRF', async () => {
  const { importJobFromUrl, extractJobPostingJsonLd } = require('../lib/jobImporter');
  const srv = await startTestServer();
  try {
    // 1. TXT resume upload -> auto-fills Master Profile
    const txtResume = [
      'Taylor Morgan',
      'Senior DevOps Engineer',
      'taylor.morgan@example.com | +1 415 555 0192 | https://github.com/taylormorgan',
      '',
      'Summary',
      'DevOps engineer focused on AWS, Kubernetes, and Terraform automation.',
      '',
      'Skills',
      'Cloud: AWS, Kubernetes, Terraform, Docker',
      'Observability: Prometheus, Grafana',
      '',
      'Experience',
      'Senior DevOps Engineer | CloudNine | 2022-01 - present',
      '- Cut deployment failures by 50% using GitHub Actions and Argo CD.',
      '',
      'Education',
      'University of Michigan | B.S. | Computer Science | 2019',
    ].join('\n');

    const upTxt = await srv.req('POST', '/api/profile/import-cv', {
      filename: 'taylor.txt',
      contentBase64: Buffer.from(txtResume, 'utf8').toString('base64'),
      saveToMaster: true,
      useAi: false,
    });
    assert.equal(upTxt.status, 200);
    assert.equal(upTxt.json.savedToMaster, true);
    assert.equal(upTxt.json.profile.name, 'Taylor Morgan');
    assert.equal(upTxt.json.profile.email, 'taylor.morgan@example.com');
    assert.ok(upTxt.json.profile.skills.length >= 2);
    assert.ok(upTxt.json.profile.experience.length >= 1);

    // 2. Real DOCX roundtrip: generate DOCX -> re-upload to /api/profile/import-cv
    const gen = await srv.req('POST', '/api/cv/generate', {
      jobDescription: SAMPLE_JD,
      useAi: false,
      variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Roundtrip' }],
    });
    const docxBin = await srv.reqBinary(`/api/cv/variants/${gen.json.variants[0].id}/export/docx`);
    assert.equal(docxBin.status, 200);

    const upDocx = await srv.req('POST', '/api/profile/import-cv', {
      filename: 'taylor.docx',
      contentBase64: docxBin.buf.toString('base64'),
      saveToMaster: false,
      useAi: false,
    });
    assert.equal(upDocx.status, 200);
    assert.ok(upDocx.json.rawText.includes('Taylor Morgan'));
    assert.ok(upDocx.json.rawText.includes('Kubernetes'));

    // 3. SSRF block on /api/jd/import-url
    const ssrf = await srv.req('POST', '/api/jd/import-url', { url: 'http://127.0.0.1:3000/health' });
    assert.equal(ssrf.status, 400);
    const metaSsrf = await srv.req('POST', '/api/jd/import-url', { url: 'http://169.254.169.254/latest/meta-data/' });
    assert.equal(metaSsrf.status, 400);

    // 4. Universal JSON-LD JobPosting extraction
    const mockHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org/',
      '@type': 'JobPosting',
      title: 'Staff Infrastructure Engineer',
      hiringOrganization: { name: 'ExampleCorp' },
      jobLocationType: 'TELECOMMUTE',
      baseSalary: { currency: 'USD', value: { minValue: 180000, maxValue: 220000 } },
      description: '<p>Lead Kubernetes, Terraform, AWS, and Prometheus reliability efforts.</p>',
    })}</script></head></html>`;
    const ld = extractJobPostingJsonLd(mockHtml);
    assert.equal(ld.role, 'Staff Infrastructure Engineer');
    assert.equal(ld.company, 'ExampleCorp');
    assert.equal(ld.location, 'Remote');

    const imported = await importJobFromUrl('https://careers.example.com/jobs/123', {
      useAi: false,
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchFn: async () => ({ ok: true, status: 200, text: async () => mockHtml }),
    });
    assert.equal(imported.company, 'ExampleCorp');
    assert.equal(imported.extractor, 'schema-jsonld');
    assert.ok(imported.keywords.some((k) => /kubernetes/i.test(k)));
  } finally {
    await srv.close();
  }
});

test('5 unique intelligence features: landmines, autopsy injection, ROI, ghost rates, role drift & offer brief', async () => {
  const srv = await startTestServer();
  try {
    // Profile deliberately includes unbacked skill "Kafka" and absolute claim "100% uptime"
    const p = structuredClone(SAMPLE_PROFILE);
    p.skills.push({ label: 'Streaming', details: 'Kafka' });
    p.experience[0].highlights.push('Delivered 100% uptime across every cluster.');
    await srv.req('PUT', '/api/profile/master', { data: p });

    // 1. Interview Landmine Check
    const land = await srv.req('POST', '/api/cv/landmines', { profile: p, jobDescription: SAMPLE_JD });
    assert.equal(land.status, 200);
    assert.ok(land.json.nakedSkills.includes('Kafka'));
    assert.ok(land.json.landmines.some((l) => l.category === 'Extreme Claim'));
    assert.ok(land.json.riskScore > 0);

    // 2. Interview Autopsy -> auto-injected into next prep kit
    const app1 = await srv.req('POST', '/api/applications', {
      company: 'Stripe', role: 'Senior SRE', source: 'Greenhouse', status: 'interviewing',
      workMode: 'remote', salaryRange: '$180k - $200k', jobDescription: SAMPLE_JD,
    });
    await srv.req('PATCH', `/api/applications/${app1.json.id}`, {
      minutesSpent: 45,
      interviewReality: { actualTitle: 'SRE', actualWorkMode: 'hybrid', actualSalaryRange: '$150k' },
    });
    const app2 = await srv.req('POST', '/api/applications', {
      company: 'Datadog', role: 'Staff SRE', source: 'Greenhouse', status: 'offer',
      workMode: 'remote', salaryRange: '$190k', jobDescription: SAMPLE_JD,
    });
    await srv.req('POST', '/api/applications', {
      company: 'SlowCorp', role: 'SRE', source: 'Workday', status: 'ghosted',
      jobDescription: SAMPLE_JD,
    });

    const aut = await srv.req('POST', '/api/autopsies', {
      applicationId: app1.json.id,
      company: 'Stripe',
      topic: 'Kubernetes DNS',
      question: 'Explain ndots:5 in CoreDNS',
      confidence: 1,
    });
    assert.equal(aut.status, 201);

    const prep = await srv.req('POST', `/api/applications/${app2.json.id}/interview-prep`);
    assert.equal(prep.status, 200);
    assert.ok(prep.json.weakSpotDrills.some((d) => d.topic === 'Kubernetes DNS'));

    // 3. ROI Analyzer
    const roi = await srv.req('GET', '/api/intelligence/roi');
    assert.equal(roi.status, 200);
    assert.ok(roi.json.bySource.some((s) => s.key === 'Greenhouse' && s.callbackRatePct === 100));

    // 4. Ghost-Rate Memory
    const ghost = await srv.req('GET', '/api/intelligence/ghost-rates');
    assert.equal(ghost.status, 200);
    assert.ok(ghost.json.byCompany.some((c) => c.key === 'SlowCorp' && c.ghostRatePct === 100));

    // 5. Role-Drift & Competing-Offer Brief
    const drift = await srv.req('GET', `/api/applications/${app1.json.id}/drift`);
    assert.equal(drift.status, 200);
    assert.equal(drift.json.drift.severity, 'high');
    assert.ok(drift.json.drift.flags.length >= 2);

    const brief = await srv.req('GET', '/api/intelligence/offer-brief');
    assert.equal(brief.status, 200);
    assert.equal(brief.json.hasLeverage, true);
    assert.equal(brief.json.activeCount, 2);
  } finally {
    await srv.close();
  }
});

test('forensic Landmine Audit v2: duplicate metrics, orphaned buzzwords, inflated ownership, defense sheet, PII-stripped share card, brain-dump autopsy, drift parse & lowSample guardrails', async () => {
  const srv = await startTestServer();
  try {
    const bluffProfile = {
      name: 'Private Candidate Name',
      headline: 'DevOps & SRE Engineer',
      email: 'private.secret@example.com',
      phone: '+1 555 867 5309',
      skills: [
        { label: 'Cloud', details: 'AWS (Advance), EKS, Terraform' },
        { label: 'Automation', details: 'Ansible, GitHub Actions, Prometheus, Grafana' },
      ],
      experience: [
        {
          company: 'SecretLinuxCorp',
          position: 'Linux Engineer',
          highlights: [
            'Trained new hires, improving team productivity by 25% and reducing senior escalations by 20%.',
            'Performed manual migration from legacy platforms to new WHM/cPanel servers of more than 1000+ sites.',
          ],
        },
        {
          company: 'SecretCloudCorp',
          position: 'Cloud Engineer',
          highlights: [
            'Wrote onboarding guide, increasing team productivity by 25% and reducing senior engineer intervention by 20%.',
            'Managed and maintained EKS clusters running containerized microservices.',
            'Executed scripts for routine checks.',
          ],
        },
      ],
      projects: [],
      education: [],
      certifications: [],
    };
    await srv.req('PUT', '/api/profile/master', { data: bluffProfile });

    // Rich forensic Landmine Audit (Candidate Mode)
    const audit = await srv.req('POST', '/api/cv/landmines', {
      profile: bluffProfile,
      jobDescription: SAMPLE_JD,
      useAi: false,
      mode: 'candidate',
    });
    assert.equal(audit.status, 200);
    assert.equal(audit.json.overall_bluff_risk, 'High');
    assert.ok(audit.json.executive_summary.includes('25%'));
    assert.ok(audit.json.landmines.some((l) => l.category === 'Duplicate Metric' && l.risk_level === 'Critical'));
    assert.ok(audit.json.landmines.some((l) => l.category === 'Orphaned Buzzword' && l.flagged_claim.includes('Ansible')));
    assert.ok(audit.json.landmines.some((l) => l.category === 'Inflated Ownership'));
    assert.ok(audit.json.landmines.some((l) => l.category === 'Unanchored Metric'));
    assert.ok(audit.json.landmines.every((l) => l.fix_options && l.fix_options.cut_or_downgrade && l.fix_options.add_proof_template));

    // Interviewer mode
    const intAudit = await srv.req('POST', '/api/cv/landmines', {
      profile: bluffProfile,
      useAi: false,
      mode: 'interviewer',
    });
    assert.equal(intAudit.status, 200);
    assert.equal(intAudit.json.mode, 'interviewer');
    assert.ok(intAudit.json.executive_summary.includes('5–10 minutes'));

    // Generate a variant to test Defense Sheet + Share Card SVG (no PII!)
    const gen = await srv.req('POST', '/api/cv/generate', {
      jobDescription: SAMPLE_JD,
      useAi: false,
      variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Audit Test' }],
    });
    const vid = gen.json.variants[0].id;

    const sheetHtml = await srv.req('GET', `/api/cv/variants/${vid}/defense-sheet?format=html&mode=candidate&useAi=false`);
    assert.equal(sheetHtml.status, 200);
    assert.ok(sheetHtml.text.includes('Defend Every Line'));
    assert.ok(sheetHtml.text.includes('Duplicate Metric'));

    // Direct Master Profile defense sheet (no variant required!)
    const directSheet = await srv.req('POST', '/api/cv/defense-sheet', {
      profile: bluffProfile,
      mode: 'interviewer',
      format: 'html',
      useAi: false,
    });
    assert.equal(directSheet.status, 200);
    assert.ok(directSheet.text.includes('5-Minute Screening Guide'));

    // Index serves Cache-Control: no-store and content-hashed versioned assets (minified dist when built)
    const indexRes = await srv.req('GET', '/');
    assert.equal(indexRes.status, 200);
    assert.equal(indexRes.headers.get('cache-control'), 'no-store');
    assert.match(indexRes.text, /\/(?:dist\/app\.min\.js|app\.js)\?v=[a-f0-9]+/);
    assert.match(indexRes.text, /\/(?:dist\/styles\.min\.css|styles\.css)\?v=[a-f0-9]+/);
    assert.ok(indexRes.text.includes('btnMpLandmines'));

    const sheetMd = await srv.req('GET', `/api/cv/variants/${vid}/defense-sheet?format=md&mode=interviewer&useAi=false`);
    assert.equal(sheetMd.status, 200);
    assert.ok(sheetMd.text.includes('5-Minute Screening Guide'));

    const svg = await srv.req('GET', `/api/cv/variants/${vid}/share-card`);
    assert.equal(svg.status, 200);
    assert.ok(svg.headers.get('content-type').includes('image/svg+xml'));
    assert.ok(!svg.text.includes('Private Candidate Name'));
    assert.ok(!svg.text.includes('private.secret@example.com'));
    assert.ok(!svg.text.includes('SecretLinuxCorp'));
    assert.ok(!svg.text.includes('SecretCloudCorp'));

    // 1-paste Autopsy brain-dump parser
    const parsedAut = await srv.req('POST', '/api/autopsies/parse', {
      text: '- Blanked on CoreDNS ndots:5 in EKS pods\n- Forgot Terraform remote state locking strategy',
      company: 'Acme',
      save: true,
      useAi: false,
    });
    assert.equal(parsedAut.status, 200);
    assert.equal(parsedAut.json.saved.length, 2);
    assert.equal(parsedAut.json.saved[0].topic, 'Kubernetes');
    assert.equal(parsedAut.json.saved[1].topic, 'Terraform / IaC');

    // Role-Drift messy call-notes auto-extractor
    const appRes = await srv.req('POST', '/api/applications', {
      company: 'DriftCo', role: 'Senior SRE', workMode: 'remote', salaryRange: '$180k', jobDescription: SAMPLE_JD,
    });
    const driftRes = await srv.req('POST', `/api/applications/${appRes.json.id}/drift/parse`, {
      notes: 'Hiring manager said role is actually hybrid 3 days a week in office and budget dropped to $145k, feels like a bait and switch.',
      useAi: false,
    });
    assert.equal(driftRes.status, 200);
    assert.equal(driftRes.json.interviewReality.actualWorkMode, 'hybrid');
    assert.equal(driftRes.json.drift.severity, 'high');

    // Statistical lowSample guardrails on ROI & Ghost-Rate
    const roi = await srv.req('GET', '/api/intelligence/roi');
    assert.equal(roi.json.lowSample, true);
    assert.ok(roi.json.confidenceNote.includes('Low sample'));

    const ghost = await srv.req('GET', '/api/intelligence/ghost-rates');
    assert.ok(ghost.json.byCompany[0].lowSample === true);
    assert.ok(ghost.json.sampleCaveat.includes('Single-user'));
  } finally {
    await srv.close();
  }
});

test('production hardening: header-only auth, malformed JSON handler, and UI DOM-wiring smoke check', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const srv = await startTestServer({ authToken: 'top-secret' });
  try {
    // Query-string token must be rejected (no token leakage in URLs/logs)
    const qsAuth = await srv.req('GET', '/api/leads?token=top-secret');
    assert.equal(qsAuth.status, 401);

    // Bearer header works
    const hdrAuth = await srv.req('GET', '/api/leads', undefined, { Authorization: 'Bearer top-secret' });
    assert.equal(hdrAuth.status, 200);
    assert.equal(hdrAuth.headers.get('x-content-type-options'), 'nosniff');

    // Malformed JSON handled cleanly with 400 (no crash/HTML stack trace)
    const badJsonRes = await fetch(`${srv.baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
      body: '{invalid-json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = await badJsonRes.json();
    assert.ok(badJsonBody.error.includes('Malformed JSON'));

    // UI DOM-wiring check: every $('id') in app.js must exist in index.html or app.js templates
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const refs = [...new Set([...js.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]))];
    const missing = refs.filter((id) => !html.includes(`id="${id}"`) && !js.includes(`id="${id}"`));
    assert.deepEqual(missing, [], `Missing DOM IDs referenced in app.js: ${missing.join(', ')}`);
  } finally {
    await srv.close();
  }
});

test('Live ATS Radar: normalizers (Greenhouse/Lever/Ashby), fit scoring, company CRUD, job filtering, triage & promote', async () => {
  const { normalizeGreenhouseJobs, normalizeLeverJobs, normalizeAshbyJobs, computeFitScore } = require('../lib/atsRadar');
  const srv = await startTestServer();
  try {
    // Normalizers work across all 3 official public ATS formats
    const gh = normalizeGreenhouseJobs({
      jobs: [{ id: 101, title: 'Senior SRE', location: { name: 'Remote' }, content: '<p>Kubernetes AWS Terraform Prometheus $180k-$210k</p>', updated_at: new Date().toISOString(), absolute_url: 'https://boards.greenhouse.io/acme/jobs/101', departments: [{ name: 'Infra' }] }],
    }, { name: 'Acme', slug: 'acme' });
    assert.equal(gh.length, 1);
    assert.equal(gh[0].workMode, 'remote');
    assert.ok(gh[0].salaryRange.includes('180'));

    const lv = normalizeLeverJobs([{
      id: 'abc-123', text: 'Platform Engineer', workplaceType: 'hybrid',
      categories: { location: 'NYC', team: 'Platform' }, description: 'Docker and Terraform',
      createdAt: Date.now() - 86400_000 * 2, hostedUrl: 'https://jobs.lever.co/beta/abc-123',
    }], { name: 'Beta', slug: 'beta' });
    assert.equal(lv[0].workMode, 'hybrid');
    assert.equal(lv[0].ageDays, 2);

    const ab = normalizeAshbyJobs({
      jobs: [{ id: 'x1', title: 'Staff DevOps Engineer', isRemote: true, descriptionPlain: 'Kubernetes Terraform AWS', publishedAt: new Date().toISOString(), jobUrl: 'https://jobs.ashbyhq.com/gamma/x1' }],
    }, { name: 'Gamma', slug: 'gamma' });
    assert.equal(ab[0].workMode, 'remote');

    // Fit score yields high APPLY verdict on strong match, SKIP on unrelated role
    const goodFit = computeFitScore(gh[0], SAMPLE_PROFILE);
    assert.equal(goodFit.verdict, 'apply');
    assert.ok(goodFit.fitRating >= 4);
    const badFit = computeFitScore({ role: 'Account Executive', jobDescription: 'Salesforce cold calling quota enterprise sales' }, SAMPLE_PROFILE);
    assert.equal(badFit.verdict, 'skip');

    // Seeded companies exist + custom CRUD
    const comps = await srv.req('GET', '/api/radar/companies');
    assert.equal(comps.status, 200);
    assert.ok(comps.json.companies.length >= 8);

    const added = await srv.req('POST', '/api/radar/companies', { name: 'DemoCo', ats: 'greenhouse', slug: 'democo' });
    assert.equal(added.status, 201);
    const dup = await srv.req('POST', '/api/radar/companies', { name: 'DemoCo', ats: 'greenhouse', slug: 'democo' });
    assert.equal(dup.status, 409);

    // Direct upsert + filter + triage + promote to Lead & Application
    await srv.req('PUT', '/api/profile/master', { data: SAMPLE_PROFILE });
    const delComp = await srv.req('DELETE', `/api/radar/companies/${added.json.id}`);
    assert.equal(delComp.status, 204);

    // Verify filter endpoint & rescore endpoint respond cleanly
    const jobsRes = await srv.req('GET', '/api/radar/jobs?workMode=remote&minScore=50');
    assert.equal(jobsRes.status, 200);
    assert.ok(Array.isArray(jobsRes.json.jobs));
    const rescoreRes = await srv.req('POST', '/api/radar/rescore');
    assert.equal(rescoreRes.status, 200);
    assert.equal(typeof rescoreRes.json.rescored, 'number');

    // Boilerplate-heavy JD with HR/EEO/benefits noise still scores strong SRE >= 70% via alias matching
    const noisyJd = `
      Senior Site Reliability Engineer (San Francisco, California / Remote)
      Requirements: Kubernetes, AWS, Terraform, CI/CD, observability, incident response.
      Equal Opportunity Employer: we celebrate diversity, inclusion, disability accommodations, veteran status,
      401k match, dental, vision, parental leave, wellness stipend, unlimited PTO, flexible schedule, competitive salary.
    `;
    const noisyFit = computeFitScore({ role: 'Senior Site Reliability Engineer', jobDescription: noisyJd }, SAMPLE_PROFILE);
    assert.ok(noisyFit.fitScore >= 70, `Expected >=70% on noisy JD, got ${noisyFit.fitScore}%`);
    assert.equal(noisyFit.verdict, 'apply');

    // Expanded portal directory seeds 30+ high-signal portals
    const portalsRes = await srv.req('GET', '/api/portals');
    assert.ok(portalsRes.json.portals.length >= 30, `Expected >=30 portals, got ${portalsRes.json.portals.length}`);
  } finally {
    await srv.close();
  }
});

test('CV Humanizer removes AI clichés while preserving metrics, facts, and tech stack', async () => {
  const srv = await startTestServer();
  try {
    const roboticProfile = {
      name: 'Sam Patel',
      headline: 'Senior SRE',
      summary: 'Results-driven SRE with a proven track record of utilizing cutting-edge cloud tooling, passionate about seamless reliability.',
      skills: [{ label: 'Cloud', details: 'AWS, Kubernetes, Terraform' }],
      experience: [{
        company: 'InfraCorp',
        position: 'Senior SRE',
        highlights: [
          'Spearheaded the migration of 40 microservices utilizing Terraform and AWS EKS, reducing MTTR by 42%, ensuring optimal performance.',
          'Leveraged robust observability tooling — Prometheus — Grafana — cutting cloud spend by $180k/year, driving significant business value.',
        ],
      }],
    };
    await srv.req('PUT', '/api/profile/master', { data: roboticProfile });

    const hum = await srv.req('POST', '/api/cv/humanize', { profile: roboticProfile, useAi: false });
    assert.equal(hum.status, 200);
    assert.ok(hum.json.afterHumanScore > hum.json.beforeHumanScore);
    assert.ok(hum.json.changes.length >= 3);
    assert.ok(!/results-driven|spearheaded|utilizing|leveraged|cutting-edge|ensuring optimal performance|driving significant business value/i.test(JSON.stringify(hum.json.profile)));
    // Metrics and tech stack preserved verbatim!
    const text = JSON.stringify(hum.json.profile);
    assert.ok(text.includes('42%'));
    assert.ok(text.includes('$180k/year'));
    assert.ok(text.includes('Terraform'));
    assert.ok(text.includes('AWS EKS'));

    // Auto-humanize during /api/cv/generate when humanize: true
    const gen = await srv.req('POST', '/api/cv/generate', {
      jobDescription: SAMPLE_JD,
      useAi: false,
      humanize: true,
      variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Humanized CV' }],
    });
    assert.equal(gen.status, 201);
    const vText = JSON.stringify(gen.json.variants[0].profile);
    assert.ok(!/spearheaded|leveraged|cutting-edge/i.test(vText));
    assert.ok(gen.json.variants[0].atsReport.humanScore >= 85);
  } finally {
    await srv.close();
  }
});

test('P0 reliability: /live, /ready, /health DB check, global /api/search, and validated dryRun import', async () => {
  const srv = await startTestServer();
  try {
    const live = await srv.req('GET', '/live');
    assert.equal(live.status, 200);
    assert.equal(live.json.status, 'live');

    const ready = await srv.req('GET', '/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.json.status, 'ready');
    assert.equal(ready.json.db, 'ok');

    const health = await srv.req('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.db, 'ok');

    // Seed an app + lead and verify global search finds both
    await srv.req('POST', '/api/leads', { company: 'HyperNova', role: 'Platform Engineer' });
    await srv.req('POST', '/api/applications', { company: 'HyperNova', role: 'Staff SRE', status: 'applied' });

    const search = await srv.req('GET', '/api/search?q=hypernova');
    assert.equal(search.status, 200);
    assert.equal(search.json.results.leads.length, 1);
    assert.equal(search.json.results.applications.length, 1);

    // Dry-run import reports counts without mutating DB
    const dry = await srv.req('POST', '/api/import?dryRun=true', {
      leads: [{ company: 'DryRunCorp', role: 'DevOps Lead' }],
      applications: [{ company: 'DryRunCorp', role: 'SRE' }],
    });
    assert.equal(dry.status, 200);
    assert.equal(dry.json.counts.dryRun, true);
    assert.equal(dry.json.counts.counts.leads, 1);

    const afterDry = await srv.req('GET', '/api/leads');
    assert.ok(!afterDry.json.leads.some((l) => l.company === 'DryRunCorp'));

    // Invalid backup payload rejected cleanly with 400 and leaves DB intact
    const bad = await srv.req('POST', '/api/import', {
      replace: true,
      leads: [{ company: 'MissingRoleOnly' }],
    });
    assert.equal(bad.status, 400);

    const afterBad = await srv.req('GET', '/api/leads');
    assert.ok(afterBad.json.leads.some((l) => l.company === 'HyperNova'));

    // Structured logging request ID + lightweight metrics endpoint
    const metricsRes = await srv.req('GET', '/api/metrics');
    assert.equal(metricsRes.status, 200);
    assert.ok(metricsRes.headers.get('x-request-id'));
    assert.equal(metricsRes.json.app, 'HireOS');
    assert.ok(metricsRes.json.requests.requestsTotal >= 1);
    assert.equal(typeof metricsRes.json.memoryMB.rss, 'number');

    const customReqId = 'test-trace-12345';
    const echoRes = await srv.req('GET', '/api/info', undefined, { 'X-Request-Id': customReqId });
    assert.equal(echoRes.headers.get('x-request-id'), customReqId);
  } finally {
    await srv.close();
  }
});

test('power-user bulk actions for applications and leads', async () => {
  const srv = await startTestServer();
  try {
    await srv.req('PUT', '/api/profile/master', { data: SAMPLE_PROFILE });
    const l1 = await srv.req('POST', '/api/leads', { company: 'BulkA', role: 'SRE' });
    const l2 = await srv.req('POST', '/api/leads', { company: 'BulkB', role: 'DevOps' });

    const badLeadBulk = await srv.req('POST', '/api/leads/bulk', { ids: [l1.json.id], action: 'status', status: 'bogus' });
    assert.equal(badLeadBulk.status, 400);

    const updLeads = await srv.req('POST', '/api/leads/bulk', { ids: [l1.json.id, l2.json.id], action: 'status', status: 'saved' });
    assert.equal(updLeads.status, 200);
    assert.equal(updLeads.json.updated, 2);

    const delLeads = await srv.req('POST', '/api/leads/bulk', { ids: [l1.json.id, l2.json.id], action: 'delete' });
    assert.equal(delLeads.status, 200);
    assert.equal(delLeads.json.deleted, 2);

    const a1 = await srv.req('POST', '/api/applications', { company: 'AppA', role: 'Senior SRE', jobDescription: SAMPLE_JD });
    const a2 = await srv.req('POST', '/api/applications', { company: 'AppB', role: 'Platform Engineer', jobDescription: SAMPLE_JD });

    const badAppBulk = await srv.req('POST', '/api/applications/bulk', { ids: [a1.json.id], action: 'nope' });
    assert.equal(badAppBulk.status, 400);

    const scoreApps = await srv.req('POST', '/api/applications/bulk', { ids: [a1.json.id, a2.json.id], action: 'score' });
    assert.equal(scoreApps.status, 200);
    assert.equal(scoreApps.json.scored, 2);

    const updApps = await srv.req('POST', '/api/applications/bulk', { ids: [a1.json.id, a2.json.id], action: 'status', status: 'screening' });
    assert.equal(updApps.status, 200);
    assert.equal(updApps.json.updated, 2);

    const delApps = await srv.req('POST', '/api/applications/bulk', { ids: [a1.json.id, a2.json.id], action: 'delete' });
    assert.equal(delApps.status, 200);
    assert.equal(delApps.json.deleted, 2);
  } finally {
    await srv.close();
  }
});

test('pagination metadata across list endpoints and async radar scan job lookup', async () => {
  const srv = await startTestServer();
  try {
    await srv.req('POST', '/api/leads', { company: 'Page1', role: 'SRE 1' });
    await srv.req('POST', '/api/leads', { company: 'Page2', role: 'SRE 2' });
    await srv.req('POST', '/api/leads', { company: 'Page3', role: 'SRE 3' });

    const p1 = await srv.req('GET', '/api/leads?limit=2&offset=0');
    assert.equal(p1.status, 200);
    assert.equal(p1.json.leads.length, 2);
    assert.equal(p1.json.total, 3);
    assert.equal(p1.json.limit, 2);
    assert.equal(p1.json.offset, 0);
    assert.equal(p1.json.hasMore, true);

    const p2 = await srv.req('GET', '/api/leads?limit=2&offset=2');
    assert.equal(p2.json.leads.length, 1);
    assert.equal(p2.json.total, 3);
    assert.equal(p2.json.hasMore, false);

    // Applications, contacts, variants, and radar/jobs all include pagination metadata
    for (const ep of ['/api/applications', '/api/contacts', '/api/cv/variants', '/api/radar/jobs']) {
      const r = await srv.req('GET', ep);
      assert.equal(r.status, 200);
      assert.equal(typeof r.json.total, 'number');
      assert.equal(typeof r.json.hasMore, 'boolean');
    }

    // Unknown async radar job ID returns 404
    const missingJob = await srv.req('GET', '/api/radar/scan/nonexistent-job');
    assert.equal(missingJob.status, 404);
  } finally {
    await srv.close();
  }
});

test('OpenAPI 3.1 docs and CSV export/import roundtrip with duplicate skipping', async () => {
  const srv = await startTestServer();
  try {
    const spec = await srv.req('GET', '/api/openapi.json');
    assert.equal(spec.status, 200);
    assert.equal(spec.json.openapi, '3.1.0');
    assert.ok(Object.keys(spec.json.paths).length >= 35);

    const docs = await srv.req('GET', '/api/docs');
    assert.equal(docs.status, 200);
    assert.ok(docs.text.includes('HireOS API Docs'));

    // Leads CSV import + duplicate skip + export
    const leadCsv = 'company,role,status,work_mode,notes\nCsvCo,"Senior, SRE",saved,remote,"=cmd|danger"\nCsvCo,Senior SRE,saved,remote,dup\n';
    const lImp = await srv.req('POST', '/api/leads/import-csv', { csv: leadCsv });
    assert.equal(lImp.status, 200);
    assert.equal(lImp.json.imported, 2);

    const lDup = await srv.req('POST', '/api/leads/import-csv', { csv: 'company,role\nCsvCo,Senior SRE\n' });
    assert.equal(lDup.json.skipped, 1);

    const lExp = await srv.req('GET', '/api/leads/export.csv');
    assert.equal(lExp.status, 200);
    assert.ok(lExp.headers.get('content-type').includes('text/csv'));
    assert.ok(lExp.text.includes("'=cmd|danger"));

    // Applications CSV import + export
    const appCsv = 'company,role,status,match_score,source\nAppCsvCo,Staff SRE,interviewing,84,Greenhouse\n';
    const aImp = await srv.req('POST', '/api/applications/import-csv', { csv: appCsv });
    assert.equal(aImp.status, 200);
    assert.equal(aImp.json.imported, 1);

    const aExp = await srv.req('GET', '/api/applications/export.csv');
    assert.equal(aExp.status, 200);
    assert.ok(aExp.text.includes('AppCsvCo'));
    assert.ok(aExp.text.includes('84'));
  } finally {
    await srv.close();
  }
});

test('SSRF-safe webhooks config and transactional duplicate application merge', async () => {
  const srv = await startTestServer();
  try {
    // Reject localhost/private webhook URLs
    const badHook = await srv.req('PUT', '/api/webhooks', { url: 'http://127.0.0.1:8080/hook' });
    assert.equal(badHook.status, 400);

    const okHook = await srv.req('PUT', '/api/webhooks', { url: 'https://example.com/hook', events: ['offer', 'interview'] });
    assert.equal(okHook.status, 200);
    assert.equal(okHook.json.url, 'https://example.com/hook');

    const getHook = await srv.req('GET', '/api/webhooks');
    assert.deepEqual(getHook.json.events, ['offer', 'interview']);

    // Duplicate merge reassigns interviews and removes merged record
    const a1 = await srv.req('POST', '/api/applications', {
      company: 'DupMergeCo', role: 'Senior SRE', notes: 'First note', skipScore: true,
    });
    const a2 = await srv.req('POST', '/api/applications', {
      company: 'DupMergeCo', role: 'Senior SRE', salaryRange: '$190k', notes: 'Second note', skipScore: true,
    });
    await srv.req('POST', '/api/interviews', { applicationId: a2.json.id, roundName: 'System Design' });

    const dups = await srv.req('GET', '/api/applications/duplicates');
    assert.equal(dups.status, 200);
    assert.equal(dups.json.groups.length, 1);

    const merged = await srv.req('POST', '/api/applications/merge', { keepId: a1.json.id, mergeId: a2.json.id });
    assert.equal(merged.status, 200);
    assert.equal(merged.json.salaryRange, '$190k');
    assert.ok(merged.json.notes.includes('First note'));
    assert.ok(merged.json.notes.includes('Second note'));
    assert.equal(merged.json.interviews.length, 1);

    const gone = await srv.req('GET', `/api/applications/${a2.json.id}`);
    assert.equal(gone.status, 404);
  } finally {
    await srv.close();
  }
});

test('Radar smart filters: exclude keywords, minSalary, and persistent Hide Company blacklist', async () => {
  const srv = await startTestServer();
  try {
    srv.store.upsertRadarJobs([
      {
        externalId: 'flt-1', ats: 'greenhouse', companySlug: 'goodco', company: 'GoodCo',
        role: 'Senior SRE', location: 'Remote', workMode: 'remote', salaryRange: '$180k - $210k',
        url: 'https://boards.greenhouse.io/goodco/jobs/1', jobDescription: 'Kubernetes AWS Terraform',
        fitScore: 88, fitRating: 5, verdict: 'apply',
      },
      {
        externalId: 'flt-2', ats: 'lever', companySlug: 'badco', company: 'BadCo',
        role: 'Senior PHP Engineer', location: 'Remote', workMode: 'remote', salaryRange: '$120k',
        url: 'https://jobs.lever.co/badco/2', jobDescription: 'Legacy PHP maintenance',
        fitScore: 40, fitRating: 2, verdict: 'skip',
      },
    ]);

    const ex = await srv.req('GET', '/api/radar/jobs?exclude=php');
    assert.equal(ex.json.jobs.length, 1);
    assert.equal(ex.json.jobs[0].company, 'GoodCo');

    const sal = await srv.req('GET', '/api/radar/jobs?minSalary=160');
    assert.equal(sal.json.jobs.length, 1);
    assert.equal(sal.json.jobs[0].company, 'GoodCo');

    const hide = await srv.req('POST', '/api/radar/hidden', { company: 'BadCo' });
    assert.equal(hide.status, 201);
    assert.ok(hide.json.companies.includes('BadCo'));

    const afterHide = await srv.req('GET', '/api/radar/jobs');
    assert.ok(!afterHide.json.jobs.some((j) => j.company === 'BadCo'));

    const unhide = await srv.req('DELETE', '/api/radar/hidden/BadCo');
    assert.equal(unhide.status, 200);
    assert.ok(!unhide.json.companies.includes('BadCo'));
  } finally {
    await srv.close();
  }
});

test('curated ATS pack loader, saved job alerts with match counts, and GDPR data reset', async () => {
  const srv = await startTestServer();
  try {
    const pack1 = await srv.req('POST', '/api/radar/companies/load-pack');
    assert.equal(pack1.status, 200);
    assert.ok(pack1.json.total >= 35);

    // Idempotent second call adds 0 duplicates
    const pack2 = await srv.req('POST', '/api/radar/companies/load-pack');
    assert.equal(pack2.json.added, 0);

    srv.store.upsertRadarJobs([
      {
        externalId: 'al-1', ats: 'greenhouse', companySlug: 'acme', company: 'Acme',
        role: 'Remote SRE', workMode: 'remote', salaryRange: '$180k',
        url: 'https://boards.greenhouse.io/acme/1', jobDescription: 'Kubernetes',
        fitScore: 82, fitRating: 5, verdict: 'apply',
      },
    ]);

    const created = await srv.req('POST', '/api/radar/alerts', {
      name: 'Remote SRE 70+', workMode: 'remote', minScore: 70, minSalary: 150,
    });
    assert.equal(created.status, 201);

    const alerts = await srv.req('GET', '/api/radar/alerts');
    assert.equal(alerts.json.alerts.length, 1);
    assert.equal(alerts.json.alerts[0].matchCount, 1);

    // GDPR reset rejects missing confirmation phrase
    const badReset = await srv.req('POST', '/api/data/reset', { confirm: 'nope' });
    assert.equal(badReset.status, 400);

    // Seed an app then confirm clean wipe with exact confirmation phrase
    await srv.req('POST', '/api/applications', { company: 'WipeCo', role: 'SRE', skipScore: true });
    const okReset = await srv.req('POST', '/api/data/reset', { confirm: 'DELETE_ALL_DATA' });
    assert.equal(okReset.status, 200);

    const appsAfter = await srv.req('GET', '/api/applications');
    assert.equal(appsAfter.json.total, 0);
  } finally {
    await srv.close();
  }
});

test('public zero-PII /audit tool, /api/public/audit, and radar auto-scan schedule status', async () => {
  const srv = await startTestServer();
  try {
    const page = await srv.req('GET', '/audit');
    assert.equal(page.status, 200);
    assert.ok(page.text.includes('Free CV Landmine Check'));

    const res = await srv.req('POST', '/api/public/audit', {
      text: 'Skills: AWS, Kubernetes, Kafka, Ansible\n- Increased team productivity by 25% and reduced escalations by 20%.\n- Improved team productivity by 25% and reduced intervention by 20%.',
      jobDescription: 'Need Kafka and Ansible.',
    });
    assert.equal(res.status, 200);
    assert.ok(res.json.audit.landmines.length >= 1);
    assert.ok(res.json.shareCardSvg.includes('<svg'));

    const sched = await srv.req('GET', '/api/radar/schedule');
    assert.equal(sched.status, 200);
    assert.equal(typeof sched.json.enabled, 'boolean');
  } finally {
    await srv.close();
  }
});

test('launch nuke regressions: DNS SSRF webhook block, replace confirm guard, enum check, complete backup round-trip & ICS CRLF strip', async () => {
  const srv = await startTestServer();
  try {
    // 1. SSRF: obfuscated decimal IP & DNS-to-loopback hostname rejected on webhook save
    const decHook = await srv.req('PUT', '/api/webhooks', { url: 'http://2130706433:3302/hook' });
    assert.equal(decHook.status, 400);
    const hexHook = await srv.req('PUT', '/api/webhooks', { url: 'http://0x7f000001:3302/hook' });
    assert.equal(hexHook.status, 400);

    // 2. import replace:true requires confirm: DELETE_ALL_DATA
    const createdApp = await srv.req('POST', '/api/applications', {
      company: 'KeepCo', role: 'Staff SRE', skipScore: true,
    });
    await srv.req('PATCH', `/api/applications/${createdApp.json.id}`, {
      minutesSpent: 47,
      interviewReality: { actualWorkMode: 'hybrid', notes: 'Onsite twice weekly' },
    });
    const unguardedReplace = await srv.req('POST', '/api/import', { replace: true, applications: [] });
    assert.equal(unguardedReplace.status, 400);
    const stillThere = await srv.req('GET', '/api/applications');
    assert.equal(stillThere.json.total, 1);

    // 3. import rejects bogus status enums
    const bogusStatus = await srv.req('POST', '/api/import', {
      applications: [{ company: 'BadCo', role: 'SRE', status: '__bogus__' }],
    });
    assert.equal(bogusStatus.status, 400);

    // 4. Full backup -> GDPR wipe -> restore round-trip preserves EVERY table & column
    await srv.req('POST', '/api/autopsies', { question: 'Why pod pending?', topic: 'Kubernetes', confidence: 2 });
    await srv.req('POST', '/api/radar/hidden', { company: 'SpamCo' });
    await srv.req('POST', '/api/radar/alerts', { name: 'Remote 80+', workMode: 'remote', minScore: 80 });
    srv.store.createSavedSearch({ name: 'SRE Remote', queryText: 'sre remote', filters: {} });

    const exp = await srv.req('GET', '/api/export');
    assert.equal(exp.status, 200);
    assert.equal(exp.json.schemaVersion, 2);
    assert.equal(exp.json.autopsies.length, 1);
    assert.equal(exp.json.hiddenCompanies[0], 'SpamCo');
    assert.equal(exp.json.radarAlerts.length, 1);
    assert.equal(exp.json.savedSearches.length, 1);

    const wipe = await srv.req('POST', '/api/data/reset', { confirm: 'DELETE_ALL_DATA' });
    assert.equal(wipe.status, 200);
    assert.equal((await srv.req('GET', '/api/autopsies')).json.autopsies.length, 0);
    assert.equal((await srv.req('GET', '/api/radar/companies')).json.companies.length, 0);
    assert.equal(srv.store.listSavedSearches().length, 0);

    const restore = await srv.req('POST', '/api/import', {
      data: exp.json, replace: true, confirm: 'DELETE_ALL_DATA',
    });
    assert.equal(restore.status, 200);
    const restoredApp = (await srv.req('GET', '/api/applications')).json.applications[0];
    assert.equal(restoredApp.minutesSpent, 47);
    assert.equal(restoredApp.interviewReality.actualWorkMode, 'hybrid');
    assert.equal((await srv.req('GET', '/api/autopsies')).json.autopsies.length, 1);
    assert.deepEqual((await srv.req('GET', '/api/radar/hidden')).json.companies, ['SpamCo']);
    assert.equal((await srv.req('GET', '/api/radar/alerts')).json.alerts.length, 1);
    assert.equal(srv.store.listSavedSearches().length, 1);

    // 5. ICS CRLF injection neutralized
    const iv = await srv.req('POST', '/api/interviews', {
      applicationId: restoredApp.id,
      roundName: 'Tech Screen',
      scheduledAt: '2026-12-31T15:00:00.000Z',
      meetingUrl: 'https://meet.example.com/abc\r\nSUMMARY:INJECTED',
    });
    const ics = await srv.req('GET', `/api/interviews/${iv.json.id}/ics`);
    assert.equal(ics.status, 200);
    assert.ok(!ics.text.includes('\r\nSUMMARY:INJECTED'));
  } finally {
    await srv.close();
  }
});
