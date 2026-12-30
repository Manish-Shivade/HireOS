'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const compression = require('compression');
const helmet = require('helmet');
const PKG_VERSION = require('./package.json').version;
const { createLogger, createHttpLogger } = require('./lib/logger');
const { rowsToCsv, csvToObjects } = require('./lib/csv');
const { buildOpenApiSpec, renderApiDocsHtml } = require('./lib/openapi');
const { createDatabase, VALID_LEAD_STATUSES, VALID_APP_STATUSES } = require('./lib/db');
const {
  analyzeAts,
  analyzeJdRedFlags,
  computeDiffAgainstMaster,
  extractJdKeywords,
} = require('./lib/atsAnalyzer');
const {
  AVAILABLE_THEMES,
  VARIANT_STRATEGIES,
  normalizeProfile,
  profileToMarkdown,
  profileToPlainText,
  renderCvHtml,
} = require('./lib/cvEngine');
const { renderCvDocxBuffer } = require('./lib/docxExport');
const { buildPortalSearchUrl, runPortalChatSearch } = require('./lib/portalSearch');
const { parseResumeUpload } = require('./lib/resumeParser');
const { importJobFromUrl } = require('./lib/jobImporter');
const { resolveAndValidatePublicUrl, safeFetch } = require('./lib/ssrf');
const { scanRadarCompanies, checkJobLiveness, computeFitScore } = require('./lib/atsRadar');
const { humanizeProfileSmart, computeHumanScore } = require('./lib/humanizer');
const {
  auditCvLandminesSmart,
  auditCvLandmines,
  buildDefenseCheatSheetMarkdown,
  buildDefenseCheatSheetHtml,
  buildAnonymizedShareCardSvg,
  parseAutopsyBrainDump,
  parseRoleDriftNotes,
  computeRoiReport,
  computeGhostRates,
  evaluateRoleDrift,
  buildCompetingOfferBrief,
  summarizeAutopsies,
} = require('./lib/intelligence');
const {
  getAiStatus,
  scoreApplication,
  tailorCvVariant,
  generateOutreach,
  generateInterviewPrep,
} = require('./lib/ai');

const LEAD_PATCH_FIELDS = [
  'company', 'role', 'url', 'source', 'location', 'workMode', 'salaryRange',
  'priority', 'tags', 'notes', 'jobDescription', 'status',
];
const APP_PATCH_FIELDS = [
  'profileId', 'linkedVariantId', 'company', 'role', 'url', 'source', 'location',
  'workMode', 'salaryRange', 'priority', 'tags', 'notes', 'companyNotes',
  'jobDescription', 'status', 'followUpDate', 'coverLetter', 'outreachMessage',
  'offerDetails', 'minutesSpent', 'firstResponseAt', 'interviewReality',
];
const VALID_PRIORITIES = new Set(['low', 'medium', 'high']);

function pickAllowed(body, allowed) {
  const out = {};
  if (!body || typeof body !== 'object') return out;
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      out[key] = body[key];
    }
  }
  return out;
}

function safeSlug(name) {
  return (String(name || 'candidate').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'candidate') + '_CV';
}

function tokensEqual(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function formatIcsDate(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function createApp(options = {}) {
  const store = options.store || createDatabase(options.dbPath);
  const logger = options.logger || createLogger();
  const authToken = (options.authToken !== undefined ? options.authToken : process.env.HIREOS_TOKEN || '').trim();
  const app = express();
  // Trust only private/loopback reverse proxies (prevents spoofed X-Forwarded-For bypass on direct exposure)
  app.set('trust proxy', process.env.TRUST_PROXY || 'loopback, linklocal, uniquelocal');

  const metrics = {
    startedAt: new Date().toISOString(),
    requestsTotal: 0,
    errorsTotal: 0,
    byStatusClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
  };

  // Content-hash asset versions directly from files on disk (zero manual ?v= drift!)
  const publicDir = path.join(__dirname, 'public');
  const fileHash = (rel) => {
    try {
      return crypto.createHash('sha256').update(fs.readFileSync(path.join(publicDir, rel))).digest('hex').slice(0, 10);
    } catch {
      return PKG_VERSION;
    }
  };
  const hasMinStyles = fs.existsSync(path.join(publicDir, 'dist', 'styles.min.css'));
  const hasMinApp = fs.existsSync(path.join(publicDir, 'dist', 'app.min.js'));
  const stylesAsset = hasMinStyles ? '/dist/styles.min.css' : '/styles.css';
  const appAsset = hasMinApp ? '/dist/app.min.js' : '/app.js';
  const stylesHash = fileHash(hasMinStyles ? 'dist/styles.min.css' : 'styles.css');
  const appHash = fileHash(hasMinApp ? 'dist/app.min.js' : 'app.js');

  app.use(createHttpLogger(logger));
  app.use((req, res, next) => {
    res.on('finish', () => {
      metrics.requestsTotal += 1;
      const cls = `${Math.floor(res.statusCode / 100)}xx`;
      if (metrics.byStatusClass[cls] !== undefined) metrics.byStatusClass[cls] += 1;
      if (res.statusCode >= 500) metrics.errorsTotal += 1;
    });
    next();
  });
  app.use(compression());
  app.use(helmet({
    contentSecurityPolicy: false, // CSP managed by Nginx reverse proxy
    crossOriginEmbedderPolicy: false,
  }));
  // Larger JSON body limit strictly scoped to CV upload & full backup restore
  const largeJson = express.json({ limit: '10mb' });
  app.use('/api/profile/import-cv', largeJson);
  app.use('/api/import', largeJson);
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Bounded rate-limit buckets (prevents memory blowup from spoofed IPs) + persisted daily AI quota
  const MAX_LIMITER_KEYS = 2000;
  function rememberHit(map, key, list) {
    if (map.has(key)) map.delete(key);
    map.set(key, list);
    if (map.size > MAX_LIMITER_KEYS) {
      map.delete(map.keys().next().value);
    }
  }
  const generalHits = new Map();
  let lastGeneralPrune = Date.now();
  app.use('/api', (req, res, next) => {
    const now = Date.now();
    const windowMs = 60_000;
    const maxReq = Number(process.env.API_RATE_LIMIT_PER_MIN || 300);
    if (now - lastGeneralPrune > windowMs * 2) {
      lastGeneralPrune = now;
      for (const [k, times] of generalHits.entries()) {
        const fresh = times.filter((t) => now - t < windowMs);
        if (fresh.length) generalHits.set(k, fresh);
        else generalHits.delete(k);
      }
    }
    const key = req.ip || 'local';
    const list = (generalHits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxReq) {
      return res.status(429).json({ error: 'Too many requests — slow down briefly.' });
    }
    list.push(now);
    rememberHit(generalHits, key, list);
    return next();
  });

  const aiHits = new Map();
  let lastPrune = Date.now();
  function aiRateLimit(req, res, next) {
    const key = req.ip || 'local';
    const now = Date.now();
    const windowMs = 60_000;
    const maxReq = Number(process.env.AI_RATE_LIMIT_PER_MIN || 30);
    if (now - lastPrune > windowMs * 2) {
      lastPrune = now;
      for (const [k, times] of aiHits.entries()) {
        const fresh = times.filter((t) => now - t < windowMs);
        if (fresh.length) aiHits.set(k, fresh);
        else aiHits.delete(k);
      }
    }
    const list = (aiHits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= maxReq) {
      return res.status(429).json({ error: 'Rate limit exceeded for AI actions — wait a minute and retry.' });
    }
    const dailyCap = Number(process.env.AI_DAILY_LIMIT || 500);
    if (dailyCap > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const usage = store.getMeta('ai_daily_usage', { date: today, count: 0 });
      const curCount = usage && usage.date === today ? Number(usage.count) || 0 : 0;
      if (curCount >= dailyCap) {
        return res.status(429).json({ error: `Daily AI/action quota reached (${dailyCap}/day). Raise AI_DAILY_LIMIT if intended.` });
      }
      store.setMeta('ai_daily_usage', { date: today, count: curCount + 1 });
    }
    list.push(now);
    rememberHit(aiHits, key, list);
    return next();
  }

  app.get('/live', (req, res) => res.status(200).json({ status: 'live', app: 'HireOS' }));

  app.get('/ready', (req, res) => {
    try {
      const ok = store.ping();
      return res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'unavailable', db: ok ? 'ok' : 'error' });
    } catch (err) {
      return res.status(503).json({ status: 'unavailable', db: err.message });
    }
  });

  app.get('/health', (req, res) => {
    let dbOk;
    try { dbOk = store.ping(); } catch { dbOk = false; }
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'healthy' : 'unhealthy',
      app: 'HireOS',
      version: PKG_VERSION,
      db: dbOk ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
    });
  });

  app.use('/api', (req, res, next) => {
    if (
      req.path === '/info' ||
      req.path === '/auth/check' ||
      req.path === '/openapi.json' ||
      req.path === '/docs' ||
      req.path === '/public/audit'
    ) return next();
    if (!authToken) return next();
    const authHeader = req.get('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken = req.get('x-hireos-token') || '';
    const provided = bearer || headerToken;
    if (!provided || !tokensEqual(provided, authToken)) {
      return res.status(401).json({ error: 'Unauthorized — provide valid HIREOS_TOKEN header' });
    }
    return next();
  });

  app.get('/api/auth/check', (req, res) => {
    if (!authToken) return res.json({ authRequired: false, authenticated: true });
    const authHeader = req.get('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const headerToken = req.get('x-hireos-token') || '';
    const provided = bearer || headerToken;
    return res.json({ authRequired: true, authenticated: Boolean(provided && tokensEqual(provided, authToken)) });
  });

  app.get('/api/info', (req, res) => {
    res.json({
      app: 'HireOS',
      version: PKG_VERSION,
      description: 'Personal Job Search OS with ATS CV Studio, Multi-Variant Editing & AI Scoring',
      authRequired: Boolean(authToken),
      ai: getAiStatus(),
      themesCount: AVAILABLE_THEMES.length,
      strategiesCount: VARIANT_STRATEGIES.length,
    });
  });

  app.post('/api/public/audit', aiRateLimit, (req, res) => {
    const rawText = req.body && typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!rawText) return res.status(400).json({ error: 'Resume text is required.' });
    if (rawText.length > 60_000) return res.status(413).json({ error: 'Resume text too long (max 60k chars).' });
    const jd = req.body && typeof req.body.jobDescription === 'string' ? req.body.jobDescription : '';

    // Lightweight deterministic text -> profile struct (zero DB writes, zero PII stored, zero AI cost)
    const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const skills = [];
    const highlights = [];
    for (const line of lines) {
      if (/^skills\s*[:-]/i.test(line)) {
        skills.push({ label: 'Skills', details: line.replace(/^skills\s*[:-]\s*/i, '') });
      } else if (/^[-•*]\s+/.test(line) || line.length >= 45) {
        highlights.push(line.replace(/^[-•*]\s+/, ''));
      }
    }
    const syntheticProfile = {
      name: '',
      skills,
      experience: highlights.length ? [{ company: '', position: '', highlights: highlights.slice(0, 40) }] : [],
    };
    const audit = auditCvLandmines(syntheticProfile, jd, { mode: 'candidate' });
    const shareCardSvg = buildAnonymizedShareCardSvg(syntheticProfile, audit);
    return res.json({ audit, shareCardSvg });
  });

  app.get('/audit', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(publicDir, 'audit.html'));
  });

  app.get('/api/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(PKG_VERSION));
  });

  app.get('/api/docs', (req, res) => {
    const spec = buildOpenApiSpec(PKG_VERSION);
    res.type('html').send(renderApiDocsHtml(spec));
  });

  app.get('/api/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ query: q, results: store.globalSearch(q) });
  });

  app.get('/api/metrics', (req, res) => {
    const mem = process.memoryUsage();
    res.json({
      app: 'HireOS',
      version: PKG_VERSION,
      node: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMB: {
        rss: Math.round((mem.rss / 1048576) * 10) / 10,
        heapUsed: Math.round((mem.heapUsed / 1048576) * 10) / 10,
        heapTotal: Math.round((mem.heapTotal / 1048576) * 10) / 10,
      },
      requests: metrics,
    });
  });

  app.get('/api/ai/status', (req, res) => {
    res.json(getAiStatus());
  });

  app.get('/api/themes', (req, res) => {
    res.json({ themes: AVAILABLE_THEMES, strategies: VARIANT_STRATEGIES });
  });

  // ─── Profiles & Legacy Resume ─────────────────────────
  app.get('/api/resume', (req, res) => {
    res.json(store.getLegacyResume());
  });

  app.put('/api/resume', (req, res) => {
    const { text } = req.body || {};
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'text (string) is required' });
    }
    const updated = store.saveMasterProfile({ rawText: text });
    return res.json({ text: updated.rawText, updatedAt: updated.updatedAt, profileId: updated.id });
  });

  app.get('/api/profile/master', (req, res) => {
    res.json(store.getMasterProfile());
  });

  app.put('/api/profile/master', (req, res) => {
    const { data, rawText, label } = req.body || {};
    const normalized = data ? normalizeProfile(data) : undefined;
    const derivedRaw = rawText !== undefined ? String(rawText) : normalized ? profileToPlainText(normalized) : undefined;
    const updated = store.saveMasterProfile({
      data: normalized,
      rawText: derivedRaw,
      label: label ? String(label).trim() : undefined,
    });
    res.json(updated);
  });

  app.post('/api/profile/import-cv', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const filename = String(body.filename || 'resume.txt').trim();
    let buffer;
    if (body.contentBase64 && typeof body.contentBase64 === 'string') {
      const cleaned = body.contentBase64.includes(',') ? body.contentBase64.split(',')[1] : body.contentBase64;
      buffer = Buffer.from(cleaned, 'base64');
    } else if (body.text && typeof body.text === 'string') {
      buffer = Buffer.from(body.text, 'utf8');
    } else {
      return res.status(400).json({ error: 'Upload a CV file (contentBase64) or pass text.' });
    }
    if (buffer.length > 7 * 1024 * 1024) {
      return res.status(413).json({ error: 'File too large (max 7 MB).' });
    }
    try {
      const parsed = await parseResumeUpload({
        buffer,
        filename,
        useAi: body.useAi !== false,
      });
      let savedProfile = null;
      if (body.saveToMaster) {
        savedProfile = store.saveMasterProfile({
          data: parsed.profile,
          rawText: parsed.rawText,
        });
      }
      return res.json({
        ...parsed,
        savedToMaster: Boolean(savedProfile),
        masterProfile: savedProfile,
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/profiles', (req, res) => {
    res.json({ profiles: store.listProfiles() });
  });

  app.post('/api/profiles', (req, res) => {
    const { label, data, rawText } = req.body || {};
    if (!label || typeof label !== 'string') {
      return res.status(400).json({ error: 'label (string) is required' });
    }
    const normalized = normalizeProfile(data || {});
    const created = store.createProfile({
      label: label.trim(),
      data: normalized,
      rawText: rawText !== undefined ? String(rawText) : profileToPlainText(normalized),
    });
    return res.status(201).json(created);
  });

  app.patch('/api/profiles/:id', (req, res) => {
    const { label, data, rawText } = req.body || {};
    const patch = {};
    if (label !== undefined) patch.label = String(label).trim();
    if (data !== undefined) {
      patch.data = normalizeProfile(data);
      if (rawText === undefined) patch.rawText = profileToPlainText(patch.data);
    }
    if (rawText !== undefined) patch.rawText = String(rawText);
    const updated = store.updateProfile(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Profile not found' });
    return res.json(updated);
  });

  app.delete('/api/profiles/:id', (req, res) => {
    const current = store.getProfileById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Profile not found' });
    if (current.isMaster) return res.status(400).json({ error: 'Cannot delete the master profile' });
    store.deleteProfile(req.params.id);
    return res.status(204).send();
  });

  // ─── JD Analyzer & URL Import ─────────────────────────
  app.post('/api/jd/analyze', (req, res) => {
    const { jobDescription } = req.body || {};
    const keywords = extractJdKeywords(jobDescription || '');
    const analysis = analyzeJdRedFlags(jobDescription || '');
    res.json({ keywords, keywordCount: keywords.length, ...analysis });
  });

  app.post('/api/jd/import-url', aiRateLimit, async (req, res) => {
    const { url, useAi } = req.body || {};
    if (!url || typeof url !== 'string') return res.status(400).json({ error: 'url is required' });
    try {
      const result = await importJobFromUrl(url, { useAi: useAi !== false });
      return res.json(result);
    } catch (err) {
      const code = err.statusCode || 502;
      return res.status(code).json({ error: err.message });
    }
  });

  function paginateList(allItems, query = {}) {
    const total = allItems.length;
    const rawLimit = query.limit !== undefined ? parseInt(query.limit, 10) : NaN;
    const rawOffset = query.offset !== undefined ? parseInt(query.offset, 10) : 0;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : total;
    const items = Number.isInteger(rawLimit) && rawLimit > 0
      ? allItems.slice(offset, offset + limit)
      : allItems.slice(offset);
    return {
      items,
      total,
      limit,
      offset,
      hasMore: offset + items.length < total,
    };
  }

  // ─── Leads ────────────────────────────────────────────
  app.get('/api/leads', (req, res) => {
    const all = store.listLeads({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      source: typeof req.query.source === 'string' ? req.query.source : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    const page = paginateList(all, req.query);
    res.json({ leads: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
  });

  app.post('/api/leads', (req, res) => {
    const body = req.body || {};
    const company = String(body.company || '').trim();
    const role = String(body.role || '').trim();
    if (!company || !role) {
      return res.status(400).json({ error: 'company and role are required' });
    }
    const status = body.status || 'considering';
    if (!VALID_LEAD_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_LEAD_STATUSES.join(', ')}` });
    }
    const priority = body.priority || 'medium';
    if (!VALID_PRIORITIES.has(priority)) {
      return res.status(400).json({ error: 'priority must be low, medium, or high' });
    }
    if (!body.allowDuplicate) {
      const dup = store.findDuplicateLead({ company, role, url: body.url || null });
      if (dup) {
        return res.status(409).json({ error: 'Duplicate lead already exists', existing: dup });
      }
    }
    const jd = body.jobDescription ? String(body.jobDescription) : null;
    const jdAnalysis = jd ? analyzeJdRedFlags(jd) : null;
    const lead = store.createLead({
      company,
      role,
      url: body.url ? String(body.url).trim() : null,
      source: body.source ? String(body.source).trim() : null,
      location: body.location ? String(body.location).trim() : null,
      workMode: body.workMode || (jdAnalysis ? jdAnalysis.workMode : null),
      salaryRange: body.salaryRange || (jdAnalysis ? jdAnalysis.salaryClue : null),
      priority,
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      notes: body.notes ? String(body.notes) : null,
      jobDescription: jd,
      status,
      jdAnalysis,
    });
    return res.status(201).json(lead);
  });

  app.patch('/api/leads/:id', (req, res) => {
    const existing = store.getLeadById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Lead not found' });
    const patch = pickAllowed(req.body, LEAD_PATCH_FIELDS);
    if (patch.status && !VALID_LEAD_STATUSES.includes(patch.status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_LEAD_STATUSES.join(', ')}` });
    }
    if (patch.priority && !VALID_PRIORITIES.has(patch.priority)) {
      return res.status(400).json({ error: 'priority must be low, medium, or high' });
    }
    if (patch.jobDescription !== undefined) {
      patch.jdAnalysis = patch.jobDescription ? analyzeJdRedFlags(patch.jobDescription) : null;
    }
    return res.json(store.updateLead(req.params.id, patch));
  });

  const LEAD_CSV_COLS = [
    { header: 'company', get: (r) => r.company },
    { header: 'role', get: (r) => r.role },
    { header: 'status', get: (r) => r.status },
    { header: 'priority', get: (r) => r.priority },
    { header: 'source', get: (r) => r.source },
    { header: 'work_mode', get: (r) => r.workMode },
    { header: 'location', get: (r) => r.location },
    { header: 'salary_range', get: (r) => r.salaryRange },
    { header: 'url', get: (r) => r.url },
    { header: 'notes', get: (r) => r.notes },
    { header: 'date_found', get: (r) => r.dateFound },
  ];

  app.get('/api/leads/export.csv', (req, res) => {
    const leads = store.listLeads();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hireos-leads.csv"');
    res.send(rowsToCsv(LEAD_CSV_COLS, leads));
  });

  app.post('/api/leads/import-csv', (req, res) => {
    const csvText = req.body && typeof req.body.csv === 'string' ? req.body.csv : '';
    if (!csvText.trim()) return res.status(400).json({ error: 'csv string is required' });
    const rows = csvToObjects(csvText).slice(0, 500);
    let imported = 0;
    let skipped = 0;
    const errors = [];
    rows.forEach((r, idx) => {
      const company = String(r.company || '').trim();
      const role = String(r.role || '').trim();
      if (!company || !role) {
        errors.push(`Row ${idx + 2}: missing company or role`);
        return;
      }
      const url = r.url ? String(r.url).trim() : null;
      if (store.findDuplicateLead({ company, role, url })) {
        skipped += 1;
        return;
      }
      const status = VALID_LEAD_STATUSES.includes(r.status) ? r.status : 'considering';
      const priority = VALID_PRIORITIES.has(r.priority) ? r.priority : 'medium';
      store.createLead({
        company,
        role,
        status,
        priority,
        source: r.source || null,
        workMode: r.work_mode || r.workmode || null,
        location: r.location || null,
        salaryRange: r.salary_range || r.salaryrange || null,
        url,
        notes: r.notes || null,
      });
      imported += 1;
    });
    return res.json({ imported, skipped, errors });
  });

  app.post('/api/leads/bulk', (req, res) => {
    const body = req.body || {};
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String).filter(Boolean))].slice(0, 200) : [];
    const action = String(body.action || '');
    if (!ids.length) return res.status(400).json({ error: 'ids array is required' });
    if (action === 'status') {
      const status = String(body.status || '');
      if (!VALID_LEAD_STATUSES.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${VALID_LEAD_STATUSES.join(', ')}` });
      }
      let updated = 0;
      for (const id of ids) {
        if (store.updateLead(id, { status })) updated += 1;
      }
      return res.json({ ok: true, action, updated });
    }
    if (action === 'delete') {
      let deleted = 0;
      for (const id of ids) {
        if (store.deleteLead(id)) deleted += 1;
      }
      return res.json({ ok: true, action, deleted });
    }
    return res.status(400).json({ error: 'action must be "status" or "delete"' });
  });

  app.delete('/api/leads/:id', (req, res) => {
    if (!store.deleteLead(req.params.id)) return res.status(404).json({ error: 'Lead not found' });
    return res.status(204).send();
  });

  async function runAndPersistScore(applicationId, profileId) {
    const appRecord = store.getApplicationById(applicationId);
    if (!appRecord) return null;
    const profileObj = (profileId && store.getProfileById(profileId)) || store.getMasterProfile();
    const resumeText = (profileObj && (profileObj.rawText || profileToPlainText(profileObj.data))) || '';
    const score = await scoreApplication({
      resumeText,
      profile: profileObj ? profileObj.data : null,
      jobDescription: appRecord.jobDescription,
      company: appRecord.company,
      role: appRecord.role,
    });
    const updated = store.updateApplication(applicationId, score);
    if (typeof score.probability === 'number') {
      store.logActivity('application', applicationId, 'scored', `Scored ${score.probability}% (${score.aiProvider || 'ai'})`);
    }
    return updated;
  }

  app.post('/api/leads/:id/apply', aiRateLimit, async (req, res) => {
    const lead = store.getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ error: 'Lead not found' });
    const existingApp = store.findApplicationByLeadId(lead.id);
    if (existingApp || lead.status === 'applied') {
      return res.status(409).json({
        error: 'Lead has already been converted to an application',
        existingApplication: existingApp || null,
      });
    }
    const created = store.createApplication({
      leadId: lead.id,
      company: lead.company,
      role: lead.role,
      url: lead.url,
      source: lead.source,
      location: lead.location,
      workMode: lead.workMode,
      salaryRange: lead.salaryRange,
      priority: lead.priority,
      tags: lead.tags,
      notes: lead.notes,
      jobDescription: lead.jobDescription,
      status: 'applied',
    });
    store.updateLead(lead.id, { status: 'applied' });
    const scored = await runAndPersistScore(created.id);
    return res.status(201).json(scored);
  });

  // ─── Applications ─────────────────────────────────────
  app.get('/api/applications', (req, res) => {
    const minProb = req.query.minProbability !== undefined ? Number(req.query.minProbability) : undefined;
    const all = store.listApplications({
      status: typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined,
      source: typeof req.query.source === 'string' && req.query.source ? req.query.source : undefined,
      minProbability: Number.isFinite(minProb) ? minProb : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
    }).map((a) => ({ ...a, driftSeverity: evaluateRoleDrift(a).severity }));
    const page = paginateList(all, req.query);
    res.json({ applications: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
  });

  const APP_CSV_COLS = [
    { header: 'company', get: (r) => r.company },
    { header: 'role', get: (r) => r.role },
    { header: 'status', get: (r) => r.status },
    { header: 'priority', get: (r) => r.priority },
    { header: 'match_score', get: (r) => r.probability ?? '' },
    { header: 'source', get: (r) => r.source },
    { header: 'work_mode', get: (r) => r.workMode },
    { header: 'location', get: (r) => r.location },
    { header: 'salary_range', get: (r) => r.salaryRange },
    { header: 'url', get: (r) => r.url },
    { header: 'follow_up_date', get: (r) => r.followUpDate },
    { header: 'notes', get: (r) => r.notes },
    { header: 'date_applied', get: (r) => r.dateApplied },
  ];

  app.get('/api/applications/export.csv', (req, res) => {
    const apps = store.listApplications();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hireos-applications.csv"');
    res.send(rowsToCsv(APP_CSV_COLS, apps));
  });

  app.post('/api/applications/import-csv', (req, res) => {
    const csvText = req.body && typeof req.body.csv === 'string' ? req.body.csv : '';
    if (!csvText.trim()) return res.status(400).json({ error: 'csv string is required' });
    const rows = csvToObjects(csvText).slice(0, 500);
    let imported = 0;
    let skipped = 0;
    const errors = [];
    rows.forEach((r, idx) => {
      const company = String(r.company || '').trim();
      const role = String(r.role || '').trim();
      if (!company || !role) {
        errors.push(`Row ${idx + 2}: missing company or role`);
        return;
      }
      const url = r.url ? String(r.url).trim() : null;
      if (store.findDuplicateApplication({ company, role, url })) {
        skipped += 1;
        return;
      }
      const status = VALID_APP_STATUSES.includes(r.status) ? r.status : 'applied';
      const priority = VALID_PRIORITIES.has(r.priority) ? r.priority : 'medium';
      const scoreVal = r.match_score !== '' && r.match_score !== undefined ? Number(r.match_score) : NaN;
      store.createApplication({
        company,
        role,
        status,
        priority,
        probability: Number.isFinite(scoreVal) ? scoreVal : null,
        source: r.source || null,
        workMode: r.work_mode || r.workmode || null,
        location: r.location || null,
        salaryRange: r.salary_range || r.salaryrange || null,
        url,
        followUpDate: r.follow_up_date || null,
        notes: r.notes || null,
      });
      imported += 1;
    });
    return res.json({ imported, skipped, errors });
  });

  const WEBHOOK_EVENTS = ['application_created', 'status_change', 'interview', 'offer'];
  function getWebhookConfig() {
    return store.getMeta('webhooks_config', { url: '', events: ['interview', 'offer', 'status_change'] });
  }
  async function validatePublicWebhookUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return { ok: true, url: '' };
    try {
      const { parsed } = await resolveAndValidatePublicUrl(trimmed, { allowHttp: true });
      return { ok: true, url: parsed.toString() };
    } catch (err) {
      return { ok: false, error: err.message || 'Webhook URL blocked' };
    }
  }
  async function dispatchWebhook(event, payload) {
    try {
      const cfg = getWebhookConfig();
      if (!cfg.url || !(cfg.events || []).includes(event)) return;
      await safeFetch(cfg.url, {
        method: 'POST',
        timeoutMs: 4000,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'HireOS-Webhook/3.1' },
        body: JSON.stringify({ event, timestamp: new Date().toISOString(), app: 'HireOS', data: payload }),
      });
    } catch (err) {
      logger.warn({ err: err.message, event }, 'Webhook delivery failed');
    }
  }

  app.get('/api/webhooks', (req, res) => {
    res.json({ ...getWebhookConfig(), availableEvents: WEBHOOK_EVENTS });
  });

  app.put('/api/webhooks', async (req, res) => {
    const body = req.body || {};
    const check = await validatePublicWebhookUrl(body.url);
    if (!check.ok) return res.status(400).json({ error: check.error });
    const events = Array.isArray(body.events)
      ? body.events.filter((e) => WEBHOOK_EVENTS.includes(e))
      : WEBHOOK_EVENTS;
    const saved = { url: check.url, events };
    store.setMeta('webhooks_config', saved);
    return res.json({ ...saved, availableEvents: WEBHOOK_EVENTS });
  });

  app.post('/api/webhooks/test', async (req, res) => {
    const cfg = getWebhookConfig();
    if (!cfg.url) return res.status(400).json({ error: 'No webhook URL configured' });
    const check = await validatePublicWebhookUrl(cfg.url);
    if (!check.ok) return res.status(400).json({ error: check.error });
    try {
      const r = await safeFetch(check.url, {
        method: 'POST',
        timeoutMs: 5000,
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'HireOS-Webhook/3.1' },
        body: JSON.stringify({ event: 'test', timestamp: new Date().toISOString(), app: 'HireOS', text: 'HireOS test webhook connected!' }),
      });
      return res.json({ ok: r.ok, status: r.status });
    } catch (err) {
      return res.status(502).json({ error: `Webhook request failed: ${err.message}` });
    }
  });

  app.get('/api/applications/duplicates', (req, res) => {
    res.json({ groups: store.findDuplicateApplicationGroups() });
  });

  app.post('/api/applications/merge', (req, res) => {
    const { keepId, mergeId } = req.body || {};
    try {
      const merged = store.mergeApplications(String(keepId || ''), String(mergeId || ''));
      if (!merged) return res.status(404).json({ error: 'One or both applications not found' });
      return res.json({
        ...merged,
        interviews: store.listInterviews({ applicationId: merged.id }),
      });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/applications/:id', (req, res) => {
    const record = store.getApplicationById(req.params.id);
    if (!record) return res.status(404).json({ error: 'Application not found' });
    res.json({
      ...record,
      activities: store.getActivities('application', record.id),
      interviews: store.listInterviews({ applicationId: record.id }),
      contacts: store.listContacts({ applicationId: record.id }),
      variants: store.listVariants({ applicationId: record.id }),
    });
  });

  app.post('/api/applications', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const company = String(body.company || '').trim();
    const role = String(body.role || '').trim();
    if (!company || !role) {
      return res.status(400).json({ error: 'company and role are required' });
    }
    const status = body.status || 'applied';
    if (!VALID_APP_STATUSES.includes(status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_APP_STATUSES.join(', ')}` });
    }
    const priority = body.priority || 'medium';
    if (!VALID_PRIORITIES.has(priority)) {
      return res.status(400).json({ error: 'priority must be low, medium, or high' });
    }
    const jd = body.jobDescription ? String(body.jobDescription) : null;
    const jdAnalysis = jd ? analyzeJdRedFlags(jd) : null;
    const created = store.createApplication({
      company,
      role,
      url: body.url ? String(body.url).trim() : null,
      source: body.source ? String(body.source).trim() : null,
      location: body.location ? String(body.location).trim() : null,
      workMode: body.workMode || (jdAnalysis ? jdAnalysis.workMode : null),
      salaryRange: body.salaryRange || (jdAnalysis ? jdAnalysis.salaryClue : null),
      priority,
      tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [],
      notes: body.notes ? String(body.notes) : null,
      companyNotes: body.companyNotes ? String(body.companyNotes) : null,
      jobDescription: jd,
      status,
      followUpDate: body.followUpDate || null,
      profileId: body.profileId || null,
    });
    const scored = body.skipScore ? created : await runAndPersistScore(created.id, created.profileId);
    dispatchWebhook('application_created', { id: scored.id, company: scored.company, role: scored.role, status: scored.status });
    return res.status(201).json(scored);
  });

  app.patch('/api/applications/:id', (req, res) => {
    const existing = store.getApplicationById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    const patch = pickAllowed(req.body, APP_PATCH_FIELDS);
    if (patch.status && !VALID_APP_STATUSES.includes(patch.status)) {
      return res.status(400).json({ error: `status must be one of: ${VALID_APP_STATUSES.join(', ')}` });
    }
    if (patch.priority && !VALID_PRIORITIES.has(patch.priority)) {
      return res.status(400).json({ error: 'priority must be low, medium, or high' });
    }
    const updated = store.updateApplication(req.params.id, patch);
    if (patch.status && patch.status !== existing.status) {
      dispatchWebhook('status_change', { id: updated.id, company: updated.company, role: updated.role, from: existing.status, to: patch.status });
      if (patch.status === 'offer') {
        dispatchWebhook('offer', { id: updated.id, company: updated.company, role: updated.role, salaryRange: updated.salaryRange });
      }
    }
    return res.json(updated);
  });

  app.post('/api/applications/bulk', (req, res) => {
    const body = req.body || {};
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String).filter(Boolean))].slice(0, 200) : [];
    const action = String(body.action || '');
    if (!ids.length) return res.status(400).json({ error: 'ids array is required' });
    if (action === 'status') {
      const status = String(body.status || '');
      if (!VALID_APP_STATUSES.includes(status)) {
        return res.status(400).json({ error: `status must be one of: ${VALID_APP_STATUSES.join(', ')}` });
      }
      let updated = 0;
      for (const id of ids) {
        if (store.updateApplication(id, { status })) updated += 1;
      }
      return res.json({ ok: true, action, updated });
    }
    if (action === 'delete') {
      let deleted = 0;
      for (const id of ids) {
        if (store.deleteApplication(id)) deleted += 1;
      }
      return res.json({ ok: true, action, deleted });
    }
    if (action === 'score') {
      const master = store.getMasterProfile();
      const masterData = (master && master.data) || {};
      let scored = 0;
      for (const id of ids) {
        const appRec = store.getApplicationById(id);
        if (!appRec) continue;
        const ats = analyzeAts(masterData, appRec.jobDescription || appRec.role || '');
        store.updateApplication(id, {
          probability: ats.overall_score,
          scoreBreakdown: ats.sub_scores,
          matchedKeywords: ats.matched_keywords,
          missingKeywords: ats.missing_keywords,
          reasoning: 'Deterministic bulk ATS score against Master Profile',
          scoredAt: new Date().toISOString(),
          aiProvider: 'deterministic',
        });
        scored += 1;
      }
      return res.json({ ok: true, action, scored });
    }
    return res.status(400).json({ error: 'action must be "status", "delete", or "score"' });
  });

  app.delete('/api/applications/:id', (req, res) => {
    if (!store.deleteApplication(req.params.id)) return res.status(404).json({ error: 'Application not found' });
    return res.status(204).send();
  });

  app.post('/api/applications/:id/score', aiRateLimit, async (req, res) => {
    const existing = store.getApplicationById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    const scored = await runAndPersistScore(existing.id, (req.body && req.body.profileId) || existing.profileId);
    return res.json(scored);
  });

  app.post('/api/applications/:id/notes', (req, res) => {
    const existing = store.getApplicationById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    const message = String((req.body && req.body.message) || '').trim();
    if (!message) return res.status(400).json({ error: 'message is required' });
    store.logActivity('application', existing.id, 'note', message);
    return res.status(201).json({ activities: store.getActivities('application', existing.id) });
  });

  app.post('/api/applications/:id/outreach', aiRateLimit, async (req, res) => {
    const existing = store.getApplicationById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    const kind = ['cover_letter', 'outreach', 'thank_you'].includes(req.body && req.body.kind)
      ? req.body.kind
      : 'cover_letter';
    const master = store.getMasterProfile();
    const linked = existing.linkedVariantId ? store.getVariantById(existing.linkedVariantId) : null;
    const profileData = linked ? linked.profile : master.data;
    const result = await generateOutreach({
      profile: profileData,
      resumeText: master.rawText,
      jobDescription: existing.jobDescription,
      company: existing.company,
      role: existing.role,
      kind,
    });
    if (kind === 'cover_letter') store.updateApplication(existing.id, { coverLetter: result.content });
    if (kind === 'outreach') store.updateApplication(existing.id, { outreachMessage: result.content });
    store.logActivity('application', existing.id, 'outreach', `Generated ${kind.replace('_', ' ')} (${result.provider})`);
    return res.json(result);
  });

  app.post('/api/applications/:id/interview-prep', aiRateLimit, async (req, res) => {
    const existing = store.getApplicationById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Application not found' });
    const master = store.getMasterProfile();
    const linked = existing.linkedVariantId ? store.getVariantById(existing.linkedVariantId) : null;
    const prep = await generateInterviewPrep({
      profile: linked ? linked.profile : master.data,
      resumeText: master.rawText,
      jobDescription: existing.jobDescription,
      company: existing.company,
      role: existing.role,
    });
    // Inject open Interview Autopsy weak spots into the next prep kit!
    const openAutopsies = store.listAutopsies({ openOnly: true }).slice(0, 5);
    if (openAutopsies.length) {
      prep.weakSpotDrills = openAutopsies.map((a) => ({
        topic: a.topic,
        question: a.question,
        confidence: a.confidence,
        company: a.company,
      }));
      prep.focusAreas = [...new Set([...openAutopsies.map((a) => a.topic), ...(prep.focusAreas || [])])].slice(0, 6);
    }
    store.updateApplication(existing.id, { interviewPrep: prep });
    store.logActivity('application', existing.id, 'prep', `Generated interview prep kit (${prep.provider}${openAutopsies.length ? ` + ${openAutopsies.length} weak-spot drills` : ''})`);
    return res.json(prep);
  });

  // ─── Interviews ───────────────────────────────────────
  app.get('/api/interviews', (req, res) => {
    const interviews = store.listInterviews({
      applicationId: typeof req.query.applicationId === 'string' ? req.query.applicationId : undefined,
      upcomingOnly: req.query.upcomingOnly === 'true',
    });
    res.json({ interviews });
  });

  app.post('/api/interviews', (req, res) => {
    const body = req.body || {};
    if (!body.applicationId || !body.roundName) {
      return res.status(400).json({ error: 'applicationId and roundName are required' });
    }
    if (!store.getApplicationById(body.applicationId)) {
      return res.status(404).json({ error: 'Application not found' });
    }
    const created = store.createInterview(body);
    dispatchWebhook('interview', { id: created.id, applicationId: created.applicationId, roundName: created.roundName, scheduledAt: created.scheduledAt });
    return res.status(201).json(created);
  });

  app.patch('/api/interviews/:id', (req, res) => {
    const patch = pickAllowed(req.body, [
      'roundName', 'roundType', 'scheduledAt', 'durationMin',
      'interviewers', 'meetingUrl', 'prepNotes', 'feedbackNotes', 'outcome',
    ]);
    const updated = store.updateInterview(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Interview not found' });
    return res.json(updated);
  });

  app.delete('/api/interviews/:id', (req, res) => {
    if (!store.deleteInterview(req.params.id)) return res.status(404).json({ error: 'Interview not found' });
    return res.status(204).send();
  });

  app.get('/api/interviews/:id/ics', (req, res) => {
    const iv = store.getInterviewById(req.params.id);
    if (!iv) return res.status(404).json({ error: 'Interview not found' });
    const appRec = store.getApplicationById(iv.applicationId);
    const start = formatIcsDate(iv.scheduledAt);
    const endDate = iv.scheduledAt ? new Date(Date.parse(iv.scheduledAt) + (iv.durationMin || 60) * 60_000).toISOString() : null;
    const end = formatIcsDate(endDate);
    if (!start || !end) return res.status(400).json({ error: 'Interview has no valid scheduledAt date' });
    const summary = `${iv.roundName} — ${appRec ? `${appRec.role} at ${appRec.company}` : 'Interview'}`;
    const desc = [iv.interviewers ? `Interviewers: ${iv.interviewers}` : '', iv.meetingUrl ? `Link: ${iv.meetingUrl}` : '', iv.prepNotes || ''].filter(Boolean).join('\\n');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HireOS//Job Search OS//EN',
      'BEGIN:VEVENT',
      `UID:${iv.id}@hireos`,
      `DTSTAMP:${formatIcsDate(new Date().toISOString())}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${summary.replace(/[\r\n]+/g, ' ')}`,
      `DESCRIPTION:${desc.replace(/[\r\n]+/g, '\\n')}`,
      iv.meetingUrl ? `URL:${String(iv.meetingUrl).replace(/[\r\n]+/g, '')}` : '',
      'END:VEVENT',
      'END:VCALENDAR',
    ].filter(Boolean).join('\r\n');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="interview-${iv.id.slice(0, 8)}.ics"`);
    return res.send(ics);
  });

  // ─── Contacts / Referrals ─────────────────────────────
  app.get('/api/contacts', (req, res) => {
    const all = store.listContacts({
      applicationId: typeof req.query.applicationId === 'string' ? req.query.applicationId : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    const page = paginateList(all, req.query);
    res.json({ contacts: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
  });

  app.post('/api/contacts', (req, res) => {
    const body = req.body || {};
    if (!body.name || typeof body.name !== 'string') {
      return res.status(400).json({ error: 'name is required' });
    }
    return res.status(201).json(store.createContact(body));
  });

  app.patch('/api/contacts/:id', (req, res) => {
    const patch = pickAllowed(req.body, [
      'applicationId', 'company', 'name', 'title', 'email', 'linkedinUrl',
      'relationship', 'referralStatus', 'lastContactedAt', 'notes',
    ]);
    const updated = store.updateContact(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Contact not found' });
    return res.json(updated);
  });

  app.delete('/api/contacts/:id', (req, res) => {
    if (!store.deleteContact(req.params.id)) return res.status(404).json({ error: 'Contact not found' });
    return res.status(204).send();
  });

  // ─── CV Studio (Multi-Variant Generation, Edit & Export) ──
  app.get('/api/cv/variants', (req, res) => {
    const all = store.listVariants({
      applicationId: typeof req.query.applicationId === 'string' && req.query.applicationId ? req.query.applicationId : undefined,
      leadId: typeof req.query.leadId === 'string' && req.query.leadId ? req.query.leadId : undefined,
    });
    const page = paginateList(all, req.query);
    res.json({ variants: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
  });

  app.get('/api/cv/variants/:id', (req, res) => {
    const v = store.getVariantById(req.params.id);
    if (!v) return res.status(404).json({ error: 'CV variant not found' });
    res.json(v);
  });

  app.post('/api/cv/preview', (req, res) => {
    const body = req.body || {};
    const profile = normalizeProfile(body.profile || {});
    const design = {
      theme: body.theme || 'engineeringresumes',
      pageSize: body.pageSize || 'us-letter',
      accentColor: body.accentColor || '',
      boldMatchedKeywords: Boolean(body.boldMatchedKeywords),
      strategy: body.strategy || 'ats-balanced',
    };
    const jdKeywords = extractJdKeywords(body.jobDescription || '');
    const html = renderCvHtml(profile, design, { boldKeywords: jdKeywords, embedded: true });
    const atsReport = analyzeAts(profile, body.jobDescription || '');
    const master = store.getMasterProfile();
    const diffWarnings = computeDiffAgainstMaster(master.data, profile, body.extraSkillsText || '');
    res.json({ html, atsReport, diffWarnings });
  });

  app.post('/api/cv/generate', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const master = (body.sourceProfileId && store.getProfileById(body.sourceProfileId)) || store.getMasterProfile();
    const inputProfile = body.profile ? normalizeProfile(body.profile) : normalizeProfile(master.data);
    if (!inputProfile.name) {
      return res.status(400).json({ error: 'Candidate name is required — fill in your details in Master Profile or CV Studio.' });
    }

    const jobDescription = String(body.jobDescription || '');
    const targetRole = String(body.targetRole || '');
    const extraSkillsText = String(body.extraSkillsText || inputProfile.extra_skills_text || '');
    const pageSize = body.pageSize === 'a4' ? 'a4' : 'us-letter';
    const boldMatchedKeywords = Boolean(body.boldMatchedKeywords);
    const useAi = body.useAi !== false;
    const shouldHumanize = body.humanize !== false;

    let requestedVariants = Array.isArray(body.variants) && body.variants.length
      ? body.variants
      : [
          { strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'ATS Clean (Engineering)' },
          { strategy: 'technical-focus', theme: 'engineeringclassic', name: 'Technical Skills-First' },
          { strategy: 'impact-focus', theme: 'classic', name: 'Impact & Metrics (Navy)' },
          { strategy: 'compact-1page', theme: 'sb2nov', name: 'Compact 1-Page (FAANG)' },
        ];

    requestedVariants = requestedVariants.slice(0, 9);

    const createdVariants = [];
    for (const spec of requestedVariants) {
      const stratMeta = VARIANT_STRATEGIES.find((s) => s.id === spec.strategy) || VARIANT_STRATEGIES[0];
      const themeId = AVAILABLE_THEMES.some((t) => t.id === spec.theme) ? spec.theme : stratMeta.theme;
      const variantName = String(spec.name || `${stratMeta.name} (${themeId})`).trim();

      const tailored = await tailorCvVariant({
        masterProfile: inputProfile,
        jobDescription,
        targetRole,
        extraSkillsText,
        strategy: stratMeta.id,
        useAi,
        apiKey: String(body.apiKey || ''),
        model: String(body.model || ''),
        provider: String(body.provider || ''),
      });

      let finalProfile = tailored.profile;
      let aiNotes = tailored.aiNotes || '';
      if (shouldHumanize) {
        const hum = await humanizeProfileSmart(finalProfile, { useAi });
        finalProfile = hum.profile;
        if (hum.removedTells > 0 || hum.aiUsed) {
          aiNotes = `${aiNotes} · Humanized (${hum.beforeHumanScore}→${hum.afterHumanScore}, ${hum.removedTells} AI cliché(s) removed)`.trim();
        }
      }

      const atsReport = analyzeAts(finalProfile, jobDescription, {
        aiUsed: tailored.aiUsed,
        aiNotes,
      });
      atsReport.humanScore = computeHumanScore(finalProfile).humanScore;
      const diffWarnings = computeDiffAgainstMaster(inputProfile, finalProfile, extraSkillsText);

      const saved = store.createVariant({
        applicationId: body.applicationId || null,
        leadId: body.leadId || null,
        sourceProfileId: master.id,
        name: variantName,
        strategy: stratMeta.id,
        theme: themeId,
        pageSize,
        accentColor: String(spec.accentColor || body.accentColor || ''),
        boldMatchedKeywords,
        jobDescription,
        targetRole,
        extraSkillsText,
        profile: finalProfile,
        atsReport,
        diffWarnings,
        aiUsed: tailored.aiUsed,
        aiNotes,
      });
      createdVariants.push(saved);
    }

    createdVariants.sort((a, b) => ((b.atsReport && b.atsReport.overall_score) || 0) - ((a.atsReport && a.atsReport.overall_score) || 0));
    return res.status(201).json({ variants: createdVariants });
  });

  app.patch('/api/cv/variants/:id', (req, res) => {
    const existing = store.getVariantById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'CV variant not found' });
    const body = req.body || {};
    const nextProfile = body.profile ? normalizeProfile(body.profile) : existing.profile;
    const nextJd = body.jobDescription !== undefined ? String(body.jobDescription) : existing.jobDescription;
    const nextTheme = body.theme && AVAILABLE_THEMES.some((t) => t.id === body.theme) ? body.theme : existing.theme;
    const nextPageSize = body.pageSize === 'a4' ? 'a4' : body.pageSize === 'us-letter' ? 'us-letter' : existing.pageSize;

    const sourceProfile = (existing.sourceProfileId && store.getProfileById(existing.sourceProfileId)) || store.getMasterProfile();
    const atsReport = analyzeAts(nextProfile, nextJd, {
      aiUsed: existing.aiUsed,
      aiNotes: existing.aiNotes,
    });
    const diffWarnings = computeDiffAgainstMaster(sourceProfile.data, nextProfile, existing.extraSkillsText);

    const updated = store.updateVariant(existing.id, {
      name: body.name !== undefined ? String(body.name).trim() || existing.name : existing.name,
      theme: nextTheme,
      pageSize: nextPageSize,
      accentColor: body.accentColor !== undefined ? String(body.accentColor) : existing.accentColor,
      boldMatchedKeywords: body.boldMatchedKeywords !== undefined ? Boolean(body.boldMatchedKeywords) : existing.boldMatchedKeywords,
      targetRole: body.targetRole !== undefined ? String(body.targetRole) : existing.targetRole,
      jobDescription: nextJd,
      profile: nextProfile,
      atsReport,
      diffWarnings,
      applicationId: body.applicationId !== undefined ? body.applicationId || null : existing.applicationId,
    });
    return res.json(updated);
  });

  app.post('/api/cv/variants/:id/pick', (req, res) => {
    const existing = store.getVariantById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'CV variant not found' });
    const appId = (req.body && req.body.applicationId) || existing.applicationId || null;
    if (appId && !store.getApplicationById(appId)) {
      return res.status(404).json({ error: 'Target application not found' });
    }
    const picked = store.pickVariantForApplication(existing.id, appId);
    return res.json(picked);
  });

  app.post('/api/cv/variants/:id/duplicate', (req, res) => {
    const existing = store.getVariantById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'CV variant not found' });
    const copy = store.createVariant({
      ...existing,
      name: `${existing.name} (Copy)`,
      isPicked: false,
    });
    return res.status(201).json(copy);
  });

  app.delete('/api/cv/variants/:id', (req, res) => {
    if (!store.deleteVariant(req.params.id)) return res.status(404).json({ error: 'CV variant not found' });
    return res.status(204).send();
  });

  app.get('/api/cv/variants/:id/export/:format', async (req, res) => {
    const v = store.getVariantById(req.params.id);
    if (!v) return res.status(404).json({ error: 'CV variant not found' });
    const format = String(req.params.format || '').toLowerCase();
    const slug = `${safeSlug(v.profile.name)}_${v.theme}`;
    const design = {
      theme: v.theme,
      pageSize: v.pageSize,
      accentColor: v.accentColor,
      boldMatchedKeywords: v.boldMatchedKeywords,
      strategy: v.strategy,
    };

    try {
      if (format === 'md' || format === 'markdown') {
        const md = profileToMarkdown(v.profile);
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${slug}.md"`);
        return res.send(md);
      }
      if (format === 'txt' || format === 'text') {
        const txt = profileToPlainText(v.profile);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${slug}.txt"`);
        return res.send(txt);
      }
      if (format === 'html' || format === 'pdf') {
        const jdKeywords = extractJdKeywords(v.jobDescription || '');
        const html = renderCvHtml(v.profile, design, {
          boldKeywords: jdKeywords,
          showPrintBar: format === 'pdf',
          autoPrint: format === 'pdf' && req.query.print === '1',
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (format === 'html') {
          res.setHeader('Content-Disposition', `attachment; filename="${slug}.html"`);
        }
        return res.send(html);
      }
      if (format === 'docx') {
        const buf = await renderCvDocxBuffer(v.profile, design);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', `attachment; filename="${slug}.docx"`);
        return res.send(buf);
      }
      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${slug}.json"`);
        return res.send(JSON.stringify(v, null, 2));
      }
      return res.status(400).json({ error: 'Unsupported format. Use pdf, docx, html, md, txt, or json.' });
    } catch (err) {
      return res.status(500).json({ error: `Export failed: ${err.message}` });
    }
  });

  // ─── Job Search Portals & Chat Search ─────────────────
  app.get('/api/portals', (req, res) => {
    const portals = store.listPortals({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      region: typeof req.query.region === 'string' ? req.query.region : undefined,
      remoteOnly: req.query.remoteOnly === 'true',
      favoritesOnly: req.query.favoritesOnly === 'true',
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
    const location = typeof req.query.location === 'string' ? req.query.location.trim() : '';
    const enriched = query || location
      ? portals.map((p) => ({ ...p, searchUrl: buildPortalSearchUrl(p, { query, location }) }))
      : portals.map((p) => ({ ...p, searchUrl: p.baseUrl }));
    res.json({ portals: enriched });
  });

  app.post('/api/portals', (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const baseUrl = String(body.baseUrl || '').trim();
    if (!name || !baseUrl) {
      return res.status(400).json({ error: 'name and baseUrl are required' });
    }
    try {
      const parsed = new URL(baseUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
    } catch {
      return res.status(400).json({ error: 'baseUrl must be a valid http(s) URL' });
    }
    const created = store.createPortal({
      name,
      category: String(body.category || 'custom').trim().toLowerCase(),
      region: String(body.region || 'Global').trim(),
      remoteFriendly: body.remoteFriendly !== false,
      baseUrl,
      searchUrlTemplate: String(body.searchUrlTemplate || baseUrl).trim(),
      description: String(body.description || '').trim(),
      tags: Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim()).filter(Boolean)
        : String(body.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
      isFavorite: Boolean(body.isFavorite),
    });
    return res.status(201).json(created);
  });

  app.patch('/api/portals/:id', (req, res) => {
    const patch = pickAllowed(req.body, [
      'name', 'category', 'region', 'remoteFriendly', 'baseUrl',
      'searchUrlTemplate', 'description', 'tags', 'isFavorite',
    ]);
    if (typeof patch.tags === 'string') {
      patch.tags = patch.tags.split(',').map((t) => t.trim()).filter(Boolean);
    }
    const updated = store.updatePortal(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Portal not found' });
    return res.json(updated);
  });

  app.delete('/api/portals/:id', (req, res) => {
    if (!store.deletePortal(req.params.id)) return res.status(404).json({ error: 'Portal not found' });
    return res.status(204).send();
  });

  app.post('/api/portals/chat-search', aiRateLimit, async (req, res) => {
    const message = String((req.body && req.body.message) || '').trim();
    if (!message) return res.status(400).json({ error: 'message is required' });
    const portals = store.listPortals();
    const result = await runPortalChatSearch(message, portals, {
      useAi: (req.body && req.body.useAi) !== false,
    });
    return res.json(result);
  });

  app.get('/api/saved-searches', (req, res) => {
    res.json({ searches: store.listSavedSearches() });
  });

  app.post('/api/saved-searches', (req, res) => {
    const body = req.body || {};
    const queryText = String(body.queryText || '').trim();
    if (!queryText) return res.status(400).json({ error: 'queryText is required' });
    const saved = store.createSavedSearch({
      name: String(body.name || queryText).trim(),
      queryText,
      role: body.role || null,
      location: body.location || null,
      workMode: body.workMode || null,
      portals: Array.isArray(body.portals) ? body.portals : [],
    });
    return res.status(201).json(saved);
  });

  app.delete('/api/saved-searches/:id', (req, res) => {
    if (!store.deleteSavedSearch(req.params.id)) return res.status(404).json({ error: 'Saved search not found' });
    return res.status(204).send();
  });

  // ─── Live Target-Company ATS Radar (Greenhouse/Lever/Ashby) ──
  app.get('/api/radar/companies', (req, res) => {
    res.json({ companies: store.listRadarCompanies() });
  });

  app.post('/api/radar/companies', (req, res) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const ats = String(body.ats || '').toLowerCase().trim();
    const slug = String(body.slug || '').toLowerCase().trim();
    if (!name || !slug || !['greenhouse', 'lever', 'ashby'].includes(ats)) {
      return res.status(400).json({ error: 'name, slug, and ats (greenhouse|lever|ashby) are required' });
    }
    try {
      return res.status(201).json(store.addRadarCompany({ name, ats, slug }));
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        return res.status(409).json({ error: 'Company already exists in your Radar list' });
      }
      return res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/radar/companies/:id', (req, res) => {
    if (!store.deleteRadarCompany(req.params.id)) return res.status(404).json({ error: 'Company not found' });
    return res.status(204).send();
  });

  const radarScanJobs = new Map();
  function rememberRadarJob(job) {
    radarScanJobs.set(job.jobId, job);
    if (radarScanJobs.size > 20) {
      const oldest = radarScanJobs.keys().next().value;
      radarScanJobs.delete(oldest);
    }
  }

  async function executeRadarScan(companies, body, jobState = null) {
    const master = store.getMasterProfile();
    const result = await scanRadarCompanies(companies, {
      masterProfile: master ? master.data : {},
      maxPerCompany: Number(body.maxPerCompany) || 40,
      concurrency: Number(body.concurrency) || 4,
      onProgress: jobState
        ? (p) => {
          jobState.done = p.done;
          jobState.total = p.total;
          jobState.currentCompany = p.company;
        }
        : null,
    });
    const newJobs = store.upsertRadarJobs(result.jobs);
    for (const c of companies) {
      const cnt = result.jobs.filter((j) => j.ats === c.ats && j.companySlug === c.slug).length;
      if (cnt > 0 || !result.errors.some((e) => e.company === c.name && e.ats === c.ats)) {
        store.markRadarCompanyScanned(c.id, cnt);
      }
    }
    return {
      scannedCompanies: result.scannedCompanies,
      foundJobs: result.jobs.length,
      newJobs,
      errors: result.errors,
    };
  }

  app.post('/api/radar/scan', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    let companies = store.listRadarCompanies();
    if (Array.isArray(body.companyIds) && body.companyIds.length) {
      const idSet = new Set(body.companyIds);
      companies = companies.filter((c) => idSet.has(c.id));
    }
    if (!companies.length) return res.status(400).json({ error: 'No target companies configured in Radar' });

    const runAsync = req.query.async === 'true' || Boolean(body.async);
    if (runAsync) {
      const job = {
        jobId: crypto.randomUUID(),
        status: 'running',
        done: 0,
        total: companies.length,
        currentCompany: null,
        scannedCompanies: 0,
        foundJobs: 0,
        newJobs: 0,
        errors: [],
        startedAt: new Date().toISOString(),
        completedAt: null,
      };
      rememberRadarJob(job);
      executeRadarScan(companies, body, job)
        .then((summary) => {
          Object.assign(job, summary, { status: 'completed', currentCompany: null, completedAt: new Date().toISOString() });
        })
        .catch((err) => {
          job.status = 'failed';
          job.errors = [{ company: 'radar', ats: 'all', error: err.message }];
          job.completedAt = new Date().toISOString();
          logger.error({ err, jobId: job.jobId }, 'Async radar scan failed');
        });
      return res.status(202).json(job);
    }

    const summary = await executeRadarScan(companies, body);
    return res.json(summary);
  });

  const autoScanHours = Number(options.autoScanHours !== undefined ? options.autoScanHours : process.env.RADAR_AUTO_SCAN_HOURS || 0);
  const autoScanState = {
    enabled: Number.isFinite(autoScanHours) && autoScanHours > 0,
    intervalHours: Number.isFinite(autoScanHours) && autoScanHours > 0 ? autoScanHours : 0,
    running: false,
    lastRunAt: null,
    lastFoundJobs: 0,
    nextRunAt: null,
  };
  let autoScanTimer = null;
  if (autoScanState.enabled) {
    const intervalMs = autoScanState.intervalHours * 3600_000;
    autoScanState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    autoScanTimer = setInterval(async () => {
      if (autoScanState.running) return;
      const companies = store.listRadarCompanies();
      if (!companies.length) return;
      autoScanState.running = true;
      try {
        const summary = await executeRadarScan(companies, {});
        autoScanState.lastRunAt = new Date().toISOString();
        autoScanState.lastFoundJobs = summary.foundJobs;
        autoScanState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
        logger.info({ scanned: summary.scannedCompanies, found: summary.foundJobs, newJobs: summary.newJobs }, 'Scheduled radar auto-scan completed');
      } catch (err) {
        logger.warn({ err: err.message }, 'Scheduled radar auto-scan failed');
      } finally {
        autoScanState.running = false;
      }
    }, intervalMs);
    autoScanTimer.unref();
  }

  app.get('/api/radar/schedule', (req, res) => {
    res.json(autoScanState);
  });

  app.get('/api/radar/scan/:jobId', (req, res) => {
    const job = radarScanJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Radar scan job not found' });
    return res.json(job);
  });

  app.post('/api/radar/rescore', (req, res) => {
    const master = store.getMasterProfile();
    const profile = master ? master.data : {};
    const jobs = store.listRadarJobs({ triageStatus: 'all' });
    const scored = jobs.map((j) => ({ ...j, ...computeFitScore(j, profile) }));
    store.upsertRadarJobs(scored);
    return res.json({ rescored: scored.length });
  });

  function getHiddenCompanies() {
    const raw = store.getMeta('radar_hidden_companies', []);
    return Array.isArray(raw) ? raw.map((c) => String(c).trim()).filter(Boolean) : [];
  }

  function parseSalaryFloor(str) {
    if (!str) return null;
    const m = String(str).replace(/,/g, '').match(/(\d{2,6}(?:\.\d+)?)\s*(k)?/i);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    if (m[2] || n < 1000) return n * 1000;
    return n;
  }

  const CURATED_RADAR_PACK = [
    { name: 'Stripe', ats: 'greenhouse', slug: 'stripe' },
    { name: 'Datadog', ats: 'greenhouse', slug: 'datadog' },
    { name: 'Cloudflare', ats: 'greenhouse', slug: 'cloudflare' },
    { name: 'HashiCorp', ats: 'greenhouse', slug: 'hashicorp' },
    { name: 'Grafana Labs', ats: 'greenhouse', slug: 'grafanalabs' },
    { name: 'Anthropic', ats: 'greenhouse', slug: 'anthropic' },
    { name: 'Discord', ats: 'greenhouse', slug: 'discord' },
    { name: 'Figma', ats: 'greenhouse', slug: 'figma' },
    { name: 'GitLab', ats: 'greenhouse', slug: 'gitlab' },
    { name: 'Coinbase', ats: 'greenhouse', slug: 'coinbase' },
    { name: 'Airbyte', ats: 'greenhouse', slug: 'airbyte' },
    { name: 'Brex', ats: 'greenhouse', slug: 'brex' },
    { name: 'LaunchDarkly', ats: 'greenhouse', slug: 'launchdarkly' },
    { name: 'Honeycomb', ats: 'greenhouse', slug: 'honeycomb' },
    { name: 'PlanetScale', ats: 'greenhouse', slug: 'planetscale' },
    { name: 'Temporal', ats: 'greenhouse', slug: 'temporaltechnologies' },
    { name: 'Vercel', ats: 'greenhouse', slug: 'vercel' },
    { name: 'Databricks', ats: 'greenhouse', slug: 'databricks' },
    { name: 'Elastic', ats: 'greenhouse', slug: 'elastic' },
    { name: 'MongoDB', ats: 'greenhouse', slug: 'mongodb' },
    { name: 'Scale AI', ats: 'greenhouse', slug: 'scaleai' },
    { name: 'Okta', ats: 'greenhouse', slug: 'okta' },
    { name: 'Twilio', ats: 'greenhouse', slug: 'twilio' },
    { name: 'Gusto', ats: 'greenhouse', slug: 'gusto' },
    { name: 'Linear', ats: 'ashby', slug: 'linear' },
    { name: 'OpenAI', ats: 'ashby', slug: 'openai' },
    { name: 'Notion', ats: 'ashby', slug: 'notion' },
    { name: 'Supabase', ats: 'ashby', slug: 'supabase' },
    { name: 'Ramp', ats: 'ashby', slug: 'ramp' },
    { name: 'Render', ats: 'ashby', slug: 'render' },
    { name: 'Retool', ats: 'ashby', slug: 'retool' },
    { name: 'Perplexity', ats: 'ashby', slug: 'perplexity' },
    { name: 'Cursor (Anysphere)', ats: 'ashby', slug: 'anysphere' },
    { name: 'Vanta', ats: 'ashby', slug: 'vanta' },
    { name: 'Neon', ats: 'ashby', slug: 'neon' },
    { name: 'Plaid', ats: 'lever', slug: 'plaid' },
    { name: 'Spotify', ats: 'lever', slug: 'spotify' },
    { name: 'Netflix', ats: 'lever', slug: 'netflix' },
    { name: 'Atlassian', ats: 'lever', slug: 'atlassian' },
    { name: 'Tailscale', ats: 'greenhouse', slug: 'tailscale' },
  ];

  app.post('/api/radar/companies/load-pack', (req, res) => {
    const existing = store.listRadarCompanies();
    const seen = new Set(existing.map((c) => `${c.ats}:${c.slug}`.toLowerCase()));
    let added = 0;
    for (const comp of CURATED_RADAR_PACK) {
      const key = `${comp.ats}:${comp.slug}`.toLowerCase();
      if (seen.has(key)) continue;
      try {
        store.addRadarCompany(comp);
        seen.add(key);
        added += 1;
      } catch { /* ignore duplicates */ }
    }
    res.json({ added, total: store.listRadarCompanies().length, companies: store.listRadarCompanies() });
  });

  function getRadarAlerts() {
    const raw = store.getMeta('radar_alerts', []);
    return Array.isArray(raw) ? raw : [];
  }

  function countAlertMatches(alert, jobs, hiddenSet) {
    const excludes = String(alert.exclude || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const minSal = Number(alert.minSalary) > 0
      ? (Number(alert.minSalary) < 1000 ? Number(alert.minSalary) * 1000 : Number(alert.minSalary))
      : 0;
    return jobs.filter((j) => {
      if (hiddenSet.has(String(j.company || '').trim().toLowerCase())) return false;
      if (alert.workMode && alert.workMode !== 'all' && j.workMode !== alert.workMode) return false;
      if (Number(alert.minScore) > 0 && (Number(j.fitScore) || 0) < Number(alert.minScore)) return false;
      if (alert.q) {
        const hay = `${j.role || ''} ${j.company || ''} ${j.department || ''}`.toLowerCase();
        if (!hay.includes(String(alert.q).toLowerCase())) return false;
      }
      if (excludes.length) {
        const hay = `${j.role || ''} ${j.company || ''} ${j.jobDescription || ''}`.toLowerCase();
        if (excludes.some((kw) => hay.includes(kw))) return false;
      }
      if (minSal > 0) {
        const floor = parseSalaryFloor(j.salaryRange);
        if (floor === null || floor < minSal) return false;
      }
      return true;
    }).length;
  }

  app.get('/api/radar/alerts', (req, res) => {
    const jobs = store.listRadarJobs();
    const hiddenSet = new Set(getHiddenCompanies().map((c) => c.toLowerCase()));
    const alerts = getRadarAlerts().map((a) => ({ ...a, matchCount: countAlertMatches(a, jobs, hiddenSet) }));
    res.json({ alerts });
  });

  app.post('/api/radar/alerts', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Alert name is required' });
    const alert = {
      id: crypto.randomUUID(),
      name: name.slice(0, 80),
      q: String(b.q || '').trim(),
      workMode: String(b.workMode || 'all'),
      minScore: Number(b.minScore) || 0,
      minSalary: Number(b.minSalary) || 0,
      exclude: String(b.exclude || '').trim(),
      createdAt: new Date().toISOString(),
    };
    const next = [...getRadarAlerts(), alert].slice(-25);
    store.setMeta('radar_alerts', next);
    return res.status(201).json(alert);
  });

  app.delete('/api/radar/alerts/:id', (req, res) => {
    const next = getRadarAlerts().filter((a) => a.id !== req.params.id);
    store.setMeta('radar_alerts', next);
    return res.json({ alerts: next });
  });

  app.get('/api/radar/hidden', (req, res) => {
    res.json({ companies: getHiddenCompanies() });
  });

  app.post('/api/radar/hidden', (req, res) => {
    const company = String((req.body && req.body.company) || '').trim();
    if (!company) return res.status(400).json({ error: 'company is required' });
    const list = getHiddenCompanies();
    if (!list.some((c) => c.toLowerCase() === company.toLowerCase())) {
      list.push(company);
      store.setMeta('radar_hidden_companies', list);
    }
    return res.status(201).json({ companies: list });
  });

  app.delete('/api/radar/hidden/:name', (req, res) => {
    const target = decodeURIComponent(req.params.name || '').trim().toLowerCase();
    const next = getHiddenCompanies().filter((c) => c.toLowerCase() !== target);
    store.setMeta('radar_hidden_companies', next);
    return res.json({ companies: next });
  });

  app.get('/api/radar/jobs', (req, res) => {
    const minScore = req.query.minScore !== undefined ? Number(req.query.minScore) : undefined;
    const maxAgeDays = req.query.maxAgeDays !== undefined ? Number(req.query.maxAgeDays) : undefined;
    const rawMinSal = req.query.minSalary !== undefined ? Number(req.query.minSalary) : NaN;
    const minSalary = Number.isFinite(rawMinSal) && rawMinSal > 0
      ? (rawMinSal < 1000 ? rawMinSal * 1000 : rawMinSal)
      : 0;
    const excludes = typeof req.query.exclude === 'string'
      ? req.query.exclude.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : [];
    const includeHidden = req.query.includeHidden === 'true';
    const hiddenSet = includeHidden ? new Set() : new Set(getHiddenCompanies().map((c) => c.toLowerCase()));

    const all = store.listRadarJobs({
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      triageStatus: typeof req.query.triageStatus === 'string' ? req.query.triageStatus : undefined,
      verdict: typeof req.query.verdict === 'string' ? req.query.verdict : undefined,
      workMode: typeof req.query.workMode === 'string' ? req.query.workMode : undefined,
      ats: typeof req.query.ats === 'string' ? req.query.ats : undefined,
      minScore: Number.isFinite(minScore) ? minScore : undefined,
      maxAgeDays: Number.isFinite(maxAgeDays) ? maxAgeDays : undefined,
      sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
    }).filter((j) => {
      if (hiddenSet.has(String(j.company || '').trim().toLowerCase())) return false;
      if (excludes.length) {
        const hay = `${j.role || ''} ${j.company || ''} ${j.department || ''} ${j.jobDescription || ''}`.toLowerCase();
        if (excludes.some((kw) => hay.includes(kw))) return false;
      }
      if (minSalary > 0) {
        const floor = parseSalaryFloor(j.salaryRange);
        if (floor === null || floor < minSalary) return false;
      }
      return true;
    });
    const page = paginateList(all, req.query);
    res.json({ jobs: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore });
  });

  app.patch('/api/radar/jobs/:id', (req, res) => {
    const existing = store.getRadarJobById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Radar job not found' });
    const triageStatus = req.body && req.body.triageStatus;
    if (!['new', 'saved', 'skipped', 'applied'].includes(triageStatus)) {
      return res.status(400).json({ error: 'triageStatus must be new, saved, skipped, or applied' });
    }
    return res.json(store.updateRadarJob(existing.id, { triageStatus }));
  });

  app.post('/api/radar/jobs/:id/check-open', async (req, res) => {
    const job = store.getRadarJobById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Radar job not found' });
    const check = await checkJobLiveness(job.url);
    const updated = store.updateRadarJob(job.id, {
      isOpen: check.open,
      lastCheckedAt: new Date().toISOString(),
    });
    return res.json({ ...check, job: updated });
  });

  app.post('/api/radar/jobs/:id/promote', aiRateLimit, async (req, res) => {
    const job = store.getRadarJobById(req.params.id);
    if (!job) return res.status(404).json({ error: 'Radar job not found' });
    const action = (req.body && req.body.action) === 'apply' ? 'apply' : 'lead';
    const source = job.ats === 'greenhouse' ? 'Greenhouse' : job.ats === 'lever' ? 'Lever' : 'Ashby';
    if (action === 'lead') {
      const existingLead = store.findDuplicateLead({ company: job.company, role: job.role, url: job.url });
      if (existingLead) {
        store.updateRadarJob(job.id, { triageStatus: 'saved' });
        return res.json({ lead: existingLead, duplicate: true });
      }
      const lead = store.createLead({
        company: job.company,
        role: job.role,
        url: job.url,
        source,
        location: job.location,
        workMode: job.workMode,
        salaryRange: job.salaryRange,
        jobDescription: job.jobDescription,
        status: 'saved',
      });
      store.updateRadarJob(job.id, { triageStatus: 'saved' });
      return res.status(201).json({ lead });
    }
    const appRec = store.createApplication({
      company: job.company,
      role: job.role,
      url: job.url,
      source,
      location: job.location,
      workMode: job.workMode,
      salaryRange: job.salaryRange,
      jobDescription: job.jobDescription,
      status: 'applied',
    });
    store.updateRadarJob(job.id, { triageStatus: 'applied' });
    const scored = await runAndPersistScore(appRec.id);
    return res.status(201).json({ application: scored });
  });

  // ─── Unique Career Intelligence Endpoints ─────────────
  app.post('/api/cv/humanize', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const profile = body.profile ? normalizeProfile(body.profile) : store.getMasterProfile().data;
    const result = await humanizeProfileSmart(profile, { useAi: body.useAi !== false });
    return res.json(result);
  });

  app.post('/api/cv/landmines', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const profile = body.profile ? normalizeProfile(body.profile) : store.getMasterProfile().data;
    const mode = body.mode === 'interviewer' ? 'interviewer' : 'candidate';
    const result = await auditCvLandminesSmart(profile, body.jobDescription || '', {
      useAi: body.useAi !== false,
      mode,
    });
    return res.json(result);
  });

  app.get('/api/cv/variants/:id/landmines', aiRateLimit, async (req, res) => {
    const v = store.getVariantById(req.params.id);
    if (!v) return res.status(404).json({ error: 'CV variant not found' });
    const mode = req.query.mode === 'interviewer' ? 'interviewer' : 'candidate';
    const result = await auditCvLandminesSmart(v.profile, v.jobDescription || '', {
      useAi: req.query.useAi !== 'false',
      mode,
    });
    return res.json(result);
  });

  app.post('/api/cv/defense-sheet', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const profile = body.profile ? normalizeProfile(body.profile) : store.getMasterProfile().data;
    const mode = body.mode === 'interviewer' ? 'interviewer' : 'candidate';
    const format = String(body.format || 'html').toLowerCase();
    const audit = await auditCvLandminesSmart(profile, body.jobDescription || '', {
      useAi: body.useAi !== false,
      mode,
    });
    if (format === 'md' || format === 'markdown') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug(profile.name)}_${mode}_guide.md"`);
      return res.send(buildDefenseCheatSheetMarkdown(profile, audit));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(buildDefenseCheatSheetHtml(profile, audit));
  });

  app.get('/api/cv/variants/:id/defense-sheet', aiRateLimit, async (req, res) => {
    const v = store.getVariantById(req.params.id);
    if (!v) return res.status(404).json({ error: 'CV variant not found' });
    const mode = req.query.mode === 'interviewer' ? 'interviewer' : 'candidate';
    const format = String(req.query.format || 'html').toLowerCase();
    const audit = await auditCvLandminesSmart(v.profile, v.jobDescription || '', {
      useAi: req.query.useAi !== 'false',
      mode,
    });
    if (format === 'md' || format === 'markdown') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug(v.profile.name)}_${mode}_guide.md"`);
      return res.send(buildDefenseCheatSheetMarkdown(v.profile, audit));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(buildDefenseCheatSheetHtml(v.profile, audit));
  });

  app.post('/api/cv/landmines/share-card', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const profile = body.profile ? normalizeProfile(body.profile) : store.getMasterProfile().data;
    const audit = body.audit || await auditCvLandminesSmart(profile, body.jobDescription || '', { useAi: false, mode: 'candidate' });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    return res.send(buildAnonymizedShareCardSvg(profile, audit));
  });

  app.get('/api/cv/variants/:id/share-card', aiRateLimit, async (req, res) => {
    const v = store.getVariantById(req.params.id);
    if (!v) return res.status(404).json({ error: 'CV variant not found' });
    const audit = await auditCvLandminesSmart(v.profile, v.jobDescription || '', { useAi: false, mode: 'candidate' });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    return res.send(buildAnonymizedShareCardSvg(v.profile, audit));
  });

  app.post('/api/autopsies/parse', aiRateLimit, async (req, res) => {
    const body = req.body || {};
    const rawText = String(body.text || '').trim();
    if (!rawText) return res.status(400).json({ error: 'text is required' });
    const parsed = await parseAutopsyBrainDump(rawText, {
      company: body.company ? String(body.company).trim() : '',
      useAi: body.useAi !== false,
    });
    const saved = [];
    if (body.save) {
      for (const item of parsed) {
        saved.push(store.createAutopsy({ ...item, applicationId: body.applicationId || null }));
      }
    }
    return res.json({ items: parsed, saved });
  });

  app.get('/api/autopsies', (req, res) => {
    const items = store.listAutopsies({
      applicationId: typeof req.query.applicationId === 'string' ? req.query.applicationId : undefined,
      openOnly: req.query.openOnly === 'true',
    });
    res.json({ autopsies: items, summary: summarizeAutopsies(items) });
  });

  app.post('/api/autopsies', (req, res) => {
    const body = req.body || {};
    const question = String(body.question || '').trim();
    if (!question) return res.status(400).json({ error: 'question is required' });
    const created = store.createAutopsy({
      applicationId: body.applicationId || null,
      company: body.company ? String(body.company).trim() : null,
      question,
      topic: String(body.topic || 'General').trim(),
      confidence: Number(body.confidence) || 2,
      whatWentWrong: String(body.whatWentWrong || '').trim(),
      betterAnswer: String(body.betterAnswer || '').trim(),
      mastered: Boolean(body.mastered),
    });
    return res.status(201).json(created);
  });

  app.patch('/api/autopsies/:id', (req, res) => {
    const patch = pickAllowed(req.body, ['question', 'topic', 'confidence', 'whatWentWrong', 'betterAnswer', 'mastered']);
    const updated = store.updateAutopsy(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Autopsy entry not found' });
    return res.json(updated);
  });

  app.delete('/api/autopsies/:id', (req, res) => {
    if (!store.deleteAutopsy(req.params.id)) return res.status(404).json({ error: 'Autopsy entry not found' });
    return res.status(204).send();
  });

  app.get('/api/intelligence/roi', (req, res) => {
    res.json(computeRoiReport(store.listApplications(), store.listVariants()));
  });

  app.get('/api/intelligence/ghost-rates', (req, res) => {
    res.json(computeGhostRates(store.listApplications()));
  });

  app.get('/api/intelligence/offer-brief', aiRateLimit, async (req, res) => {
    const brief = await buildCompetingOfferBrief(store.listApplications(), store.listInterviews());
    res.json(brief);
  });

  app.get('/api/applications/:id/drift', (req, res) => {
    const rec = store.getApplicationById(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Application not found' });
    return res.json({
      applied: { role: rec.role, salaryRange: rec.salaryRange, workMode: rec.workMode },
      interviewReality: rec.interviewReality || null,
      drift: evaluateRoleDrift(rec),
    });
  });

  app.post('/api/applications/:id/drift/parse', aiRateLimit, async (req, res) => {
    const rec = store.getApplicationById(req.params.id);
    if (!rec) return res.status(404).json({ error: 'Application not found' });
    const rawNotes = String((req.body && req.body.notes) || '').trim();
    if (!rawNotes) return res.status(400).json({ error: 'notes text is required' });
    const parsed = await parseRoleDriftNotes(rawNotes, rec, { useAi: (req.body && req.body.useAi) !== false });
    const merged = {
      actualTitle: parsed.actualTitle || (rec.interviewReality && rec.interviewReality.actualTitle) || '',
      actualSalaryRange: parsed.actualSalaryRange || (rec.interviewReality && rec.interviewReality.actualSalaryRange) || '',
      actualWorkMode: parsed.actualWorkMode || (rec.interviewReality && rec.interviewReality.actualWorkMode) || '',
      redFlagNotes: parsed.redFlagNotes || (rec.interviewReality && rec.interviewReality.redFlagNotes) || '',
    };
    const updated = store.updateApplication(rec.id, { interviewReality: merged });
    return res.json({
      interviewReality: merged,
      drift: evaluateRoleDrift(updated),
    });
  });

  // ─── Stats, Goals, Export / Import ────────────────────
  app.get('/api/stats', (req, res) => {
    res.json(store.getStats());
  });

  app.put('/api/goals', (req, res) => {
    const body = req.body || {};
    const goals = {
      applications: Math.max(1, Number(body.applications) || 10),
      networking: Math.max(0, Number(body.networking) || 5),
      prepHours: Math.max(0, Number(body.prepHours) || 5),
    };
    store.setMeta('weekly_goals', goals);
    res.json({ goals });
  });

  app.get('/api/export', (req, res) => {
    const data = store.exportAll();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hireos-backup.json"');
    res.send(JSON.stringify(data, null, 2));
  });

  app.post('/api/import', (req, res) => {
    try {
      const replace = Boolean(req.body && req.body.replace);
      const dryRun = Boolean(req.body && req.body.dryRun) || req.query.dryRun === 'true';
      if (replace && !dryRun && !(req.body && req.body.confirm === 'DELETE_ALL_DATA')) {
        return res.status(400).json({ error: 'replace:true wipes existing data — pass confirm: "DELETE_ALL_DATA" or use dryRun:true first.' });
      }
      const payload = (req.body && req.body.data) || req.body;
      const counts = store.importAll(payload, { replace, dryRun });
      return res.json({ ok: true, counts, dryRun });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/data/reset', (req, res) => {
    const confirm = req.body && req.body.confirm;
    if (confirm !== 'DELETE_ALL_DATA') {
      return res.status(400).json({ error: 'Type DELETE_ALL_DATA in confirm field to wipe all user data.' });
    }
    store.resetAllUserData();
    logger.warn({ reqId: req.id }, 'User executed full data reset (GDPR wipe)');
    return res.json({ ok: true, message: 'All personal profile, application, lead, CV, contact, and interview data wiped.' });
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found', path: req.originalUrl });
  });

  function sendIndex(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const raw = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
      const stamped = raw
        .replace(/\/styles\.css(?:\?v=[^"']*)?/g, `${stylesAsset}?v=${stylesHash}`)
        .replace(/\/app\.js(?:\?v=[^"']*)?/g, `${appAsset}?v=${appHash}`);
      return res.type('html').send(stamped);
    } catch {
      return res.sendFile(path.join(publicDir, 'index.html'));
    }
  }

  app.get('/', sendIndex);
  app.use(express.static(publicDir));
  app.get('*', sendIndex);

  // Global Express 4 error handler (handles malformed JSON, payload limit, & unexpected errors)
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed JSON request body' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body too large' });
    }
    logger.error({ err, reqId: req.id, method: req.method, url: req.originalUrl }, 'Unhandled server error');
    return res.status(500).json({ error: 'Internal server error', requestId: req.id });
  });

  return {
    app,
    store,
    logger,
    stopTimers: () => {
      if (autoScanTimer) clearInterval(autoScanTimer);
    },
  };
}

if (require.main === module) {
  const isProd = (process.env.NODE_ENV || '') === 'production';
  const hasToken = Boolean((process.env.HIREOS_TOKEN || '').trim());
  const allowOpen = process.env.ALLOW_OPEN_MODE === 'true';
  if (isProd && !hasToken && !allowOpen) {
    console.error('FATAL: Refusing to start in NODE_ENV=production without HIREOS_TOKEN. Set HIREOS_TOKEN (e.g. openssl rand -hex 32) or ALLOW_OPEN_MODE=true for isolated private testing.');
    process.exit(1);
  }
  const PORT = process.env.PORT || 3000;
  const HOST = process.env.HOST || (isProd || hasToken ? '0.0.0.0' : '127.0.0.1');
  const { app, store, logger, stopTimers } = createApp();
  const server = app.listen(PORT, HOST, () => {
    logger.info({ host: HOST, port: Number(PORT), version: PKG_VERSION, env: process.env.NODE_ENV || 'development', authRequired: hasToken }, 'HireOS server started');
  });

  function shutdown(signal) {
    logger.info({ signal }, 'Shutdown signal received, closing server cleanly');
    if (stopTimers) stopTimers();
    server.close(() => {
      try { store.close(); } catch { /* already closed */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { createApp };
