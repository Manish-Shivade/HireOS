'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  extractJdKeywords,
  analyzeJdRedFlags,
  analyzeAts,
  computeDiffAgainstMaster,
  containsKeyword,
} = require('../lib/atsAnalyzer');
const {
  AVAILABLE_THEMES,
  VARIANT_STRATEGIES,
  normalizeProfile,
  deterministicTailor,
  profileToMarkdown,
  profileToPlainText,
  renderCvHtml,
} = require('../lib/cvEngine');
const {
  humanizeLine,
  computeHumanScore,
  humanizeProfileDeterministic,
} = require('../lib/humanizer');
const {
  auditCvLandmines,
  buildDefenseCheatSheetMarkdown,
  buildAnonymizedShareCardSvg,
  computeRoiReport,
  computeGhostRates,
  evaluateRoleDrift,
  summarizeAutopsies,
} = require('../lib/intelligence');
const {
  computeFitScore,
  normalizeGreenhouseJobs,
  normalizeLeverJobs,
  normalizeAshbyJobs,
} = require('../lib/atsRadar');
const { escapeCsvCell, rowsToCsv, csvToObjects } = require('../lib/csv');
const { buildOpenApiSpec, renderApiDocsHtml } = require('../lib/openapi');
const { isBlockedIp, isBlockedHostnameSyntax, resolveAndValidatePublicUrl } = require('../lib/ssrf');

const MASTER = {
  name: 'Jordan Lee',
  email: 'jordan@example.com',
  phone: '+1 555 0100',
  headline: 'Senior Site Reliability Engineer',
  summary: 'Built and operated Kubernetes platforms on AWS using Terraform, Prometheus, and GitHub Actions.',
  skills: [
    { label: 'Cloud', details: 'AWS, Kubernetes, EKS, Terraform, Docker' },
    { label: 'Observability', details: 'Prometheus, Grafana, OpenTelemetry' },
  ],
  experience: [
    {
      company: 'CloudScale',
      position: 'Senior SRE',
      startDate: '2022-01',
      endDate: 'Present',
      highlights: [
        'Migrated 35 microservices to AWS EKS using Terraform modules, cutting deploy time by 45%.',
        'Built Prometheus alerting and Grafana SLO dashboards for 120 RPS API gateway.',
      ],
    },
  ],
  education: [{ institution: 'State Tech', degree: 'B.S.', area: 'Computer Science', endDate: '2018' }],
  projects: [],
  certifications: ['CKA'],
  links: [{ label: 'GitHub', url: 'https://github.com/jordanlee' }],
};

test('atsAnalyzer: filters boilerplate, matches aliases, flags JD red flags, detects invented skills', () => {
  const jd = `
    Senior SRE (Remote, California). Requirements: Kubernetes, AWS, Terraform, CI/CD, observability.
    Wear many hats in a fast-paced environment. Equal Opportunity Employer, 401k, dental, vision, parental leave.
  `;
  const keywords = extractJdKeywords(jd);
  assert.ok(keywords.some((k) => /kubernetes/i.test(k)));
  assert.ok(!keywords.some((k) => /dental|vision|401k|equal opportunity|parental/i.test(k)));

  assert.equal(containsKeyword('built github actions pipelines and prometheus alerts', 'ci/cd'), true);
  const jdMeta = analyzeJdRedFlags(jd);
  assert.ok(jdMeta.redFlags.length >= 1);

  const report = analyzeAts(MASTER, jd);
  assert.ok(report.overall_score >= 70, `Expected >=70 ATS score, got ${report.overall_score}`);
  assert.ok(report.matched_keywords.length >= 3);

  const altered = structuredClone(MASTER);
  altered.skills[0].details += ', Rust, Elixir';
  const diffs = computeDiffAgainstMaster(MASTER, altered);
  assert.ok(diffs.some((w) => w.type === 'new_skill' && w.message.includes('Rust')));
});

test('cvEngine: normalizes, tailors deterministically, exports MD/TXT/HTML safely', () => {
  assert.ok(AVAILABLE_THEMES.length >= 9);
  assert.ok(VARIANT_STRATEGIES.length >= 5);

  const norm = normalizeProfile({ name: '  Alex  ', skills: ['Docker, Kubernetes'] });
  assert.equal(norm.name, 'Alex');
  assert.ok(Array.isArray(norm.experience));

  const tailored = deterministicTailor(MASTER, 'Looking for AWS Kubernetes Terraform SRE', 'Staff SRE', 'Helm', 'ats-balanced');
  assert.equal(tailored.aiUsed, false);
  assert.ok(JSON.stringify(tailored.profile.skills).includes('Helm'));

  const md = profileToMarkdown(MASTER);
  assert.ok(md.includes('Jordan Lee'));
  assert.ok(md.includes('CloudScale'));

  const txt = profileToPlainText(MASTER);
  assert.ok(txt.includes('SENIOR SITE RELIABILITY ENGINEER') || txt.includes('Senior Site Reliability Engineer'));

  const xssProfile = { ...MASTER, name: '<script>alert(1)</script>Jordan' };
  const html = renderCvHtml(xssProfile, { theme: 'engineeringresumes' });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('humanizer: strips AI clichés while preserving numbers and technical terms', () => {
  const before = 'Spearheaded the migration of 40 services utilizing Terraform, ensuring optimal performance.';
  const res = humanizeLine(before);
  assert.ok(!/spearheaded|utilizing|ensuring optimal performance/i.test(res.text));
  assert.ok(res.text.includes('40 services'));
  assert.ok(res.text.includes('Terraform'));

  const robotic = {
    ...MASTER,
    summary: 'Results-driven SRE with a proven track record of leveraging cutting-edge tooling.',
    experience: [{
      company: 'Acme',
      position: 'SRE',
      highlights: [before],
    }],
  };
  const scoreBefore = computeHumanScore(robotic);
  const out = humanizeProfileDeterministic(robotic);
  assert.ok(out.afterHumanScore > scoreBefore.humanScore);
  assert.ok(out.changes.length >= 2);
});

test('intelligence: landmines, PII-free SVG share card, ROI, ghost-rates, role-drift, autopsy summary', () => {
  const bluff = {
    name: 'Private Person',
    email: 'private@example.com',
    skills: [{ label: 'Stack', details: 'Kubernetes, Kafka, Ansible' }],
    experience: [
      { company: 'CoA', position: 'Ops', highlights: ['Improved team productivity by 25% and reduced escalations by 20%.'] },
      { company: 'CoB', position: 'Cloud', highlights: ['Increased team productivity by 25% and reduced intervention by 20%.'] },
    ],
  };
  const audit = auditCvLandmines(bluff, 'Need Kafka and Ansible experience');
  assert.ok(['Moderate', 'High', 'Critical'].includes(audit.overall_bluff_risk));
  assert.ok(audit.landmines.some((l) => l.category === 'Duplicate Metric'));
  assert.ok(audit.landmines.some((l) => l.category === 'Orphaned Buzzword'));

  const md = buildDefenseCheatSheetMarkdown(bluff, audit);
  assert.ok(md.includes('Defend Every Line'));

  const svg = buildAnonymizedShareCardSvg(bluff, audit);
  assert.ok(svg.includes('<svg'));
  assert.ok(!svg.includes('Private Person'));
  assert.ok(!svg.includes('private@example.com'));
  assert.ok(!svg.includes('CoA'));

  const roi = computeRoiReport([
    { id: '1', source: 'Greenhouse', status: 'interviewing', minutesSpent: 15, linkedVariantId: 'v1' },
    { id: '2', source: 'Workday', status: 'applied', minutesSpent: 45 },
  ], [{ id: 'v1', theme: 'engineeringresumes', strategy: 'ats-balanced' }]);
  assert.equal(roi.lowSample, true);
  assert.ok(roi.bySource.length === 2);

  const ghost = computeGhostRates([
    { company: 'SlowCo', source: 'Workday', status: 'applied', dateApplied: new Date(Date.now() - 86400_000 * 30).toISOString() },
  ]);
  assert.equal(ghost.byCompany[0].lowSample, true);

  const drift = evaluateRoleDrift({
    role: 'Senior SRE',
    workMode: 'remote',
    salaryRange: '$180k',
    interviewReality: { actualWorkMode: 'hybrid', actualSalary: '$145k', notes: 'Bait and switch' },
  });
  assert.equal(drift.severity, 'high');

  const summary = summarizeAutopsies([
    { topic: 'Kubernetes', confidence: 2, mastered: false },
    { topic: 'Terraform', confidence: 5, mastered: true },
  ]);
  assert.equal(summary.openWeakSpots, 1);
  assert.equal(summary.masteredCount, 1);
});

test('atsRadar: normalizes Greenhouse/Lever/Ashby payloads and scores fit', () => {
  const gh = normalizeGreenhouseJobs({
    jobs: [{
      id: 1,
      title: 'Senior SRE',
      location: { name: 'Remote - US' },
      content: '<p>AWS Kubernetes Terraform Prometheus $170k-$200k</p>',
      updated_at: new Date().toISOString(),
      absolute_url: 'https://boards.greenhouse.io/x/jobs/1',
    }],
  }, { name: 'X', slug: 'x' });
  assert.equal(gh.length, 1);
  assert.equal(gh[0].workMode, 'remote');
  assert.equal(computeFitScore(gh[0], MASTER).verdict, 'apply');

  const lv = normalizeLeverJobs([{
    id: '2',
    text: 'Account Executive',
    workplaceType: 'onsite',
    categories: { location: 'NY' },
    description: 'Enterprise SaaS sales quota Salesforce cold outreach',
    createdAt: Date.now(),
    hostedUrl: 'https://jobs.lever.co/y/2',
  }], { name: 'Y', slug: 'y' });
  assert.equal(lv[0].workMode, 'onsite');
  assert.equal(computeFitScore(lv[0], MASTER).verdict, 'skip');

  const ab = normalizeAshbyJobs({
    jobs: [{
      id: '3',
      title: 'Platform Engineer',
      isRemote: true,
      descriptionPlain: 'Terraform AWS EKS Docker',
      publishedAt: new Date().toISOString(),
      jobUrl: 'https://jobs.ashbyhq.com/z/3',
    }],
  }, { name: 'Z', slug: 'z' });
  assert.equal(ab[0].workMode, 'remote');
  assert.ok(computeFitScore(ab[0], MASTER).fitScore >= 60);
});

test('csv: RFC-4180 roundtrip and formula-injection neutralization', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('-42.5'), '-42.5');
  const csv = rowsToCsv(
    [{ header: 'company', get: (r) => r.company }, { header: 'notes', get: (r) => r.notes }],
    [{ company: 'Acme, "Inc."', notes: 'line1\nline2' }]
  );
  const parsed = csvToObjects(csv);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].company, 'Acme, "Inc."');
  assert.equal(parsed[0].notes, 'line1\nline2');
});

test('openapi: builds OpenAPI 3.1 spec and offline HTML docs', () => {
  const spec = buildOpenApiSpec('3.0.0');
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(Object.keys(spec.paths).length >= 35);
  const html = renderApiDocsHtml(spec);
  assert.ok(html.includes('HireOS API Docs'));
  assert.ok(html.includes('/api/applications'));
});

test('atsRadar: strips double-escaped Greenhouse HTML and ignores tiny stipend numbers', () => {
  const escaped = normalizeGreenhouseJobs({
    jobs: [{
      id: 99,
      title: 'SRE Edge',
      location: { name: 'Hybrid' },
      content: '&lt;div class=&quot;content-intro&quot;&gt;&lt;h3&gt;About Us&lt;/h3&gt;&lt;p&gt;We offer a $500 wellness stipend.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Kubernetes&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;',
      updated_at: new Date().toISOString(),
      absolute_url: 'https://boards.greenhouse.io/cf/jobs/99',
    }],
  }, { name: 'Cloudflare', slug: 'cloudflare' });
  assert.ok(!escaped[0].jobDescription.includes('<div'));
  assert.ok(!escaped[0].jobDescription.includes('<h3>'));
  assert.ok(escaped[0].jobDescription.includes('About Us'));
  assert.ok(escaped[0].jobDescription.includes('• Kubernetes'));
  assert.equal(escaped[0].salaryRange, null);

  const withRealSal = normalizeGreenhouseJobs({
    jobs: [{
      id: 100,
      title: 'SRE',
      location: { name: 'Remote' },
      content: '<p>Compensation: $174,000 - $240,000 plus $500 stipend.</p>',
      updated_at: new Date().toISOString(),
      absolute_url: 'https://boards.greenhouse.io/cf/jobs/100',
    }],
  }, { name: 'Cloudflare', slug: 'cloudflare' });
  assert.ok(withRealSal[0].salaryRange.includes('174,000'));
});

test('ssrf guard: blocks DNS-resolved loopback/IMDS, IPv6-mapped, CGNAT, and obfuscated IPs', async () => {
  for (const ip of [
    '127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.10', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1',
  ]) {
    assert.equal(isBlockedIp(ip), true, `Expected ${ip} to be blocked`);
  }
  assert.equal(isBlockedIp('93.184.216.34'), false);

  for (const h of ['localhost', 'foo.localhost', '2130706433', '0x7f000001', '0177.0.0.1', 'svc.internal']) {
    assert.equal(isBlockedHostnameSyntax(h), true, `Expected ${h} to be blocked`);
  }

  await assert.rejects(
    () => resolveAndValidatePublicUrl('http://localtest.me:3300/secret', {
      lookupFn: async () => [{ address: '127.0.0.1', family: 4 }],
    }),
    /private, loopback, link-local/i
  );
  await assert.rejects(
    () => resolveAndValidatePublicUrl('http://evil-dual.example.com/hook', {
      lookupFn: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ],
    }),
    /private, loopback, link-local/i
  );
});
