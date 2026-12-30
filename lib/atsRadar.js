'use strict';

const { analyzeAts, analyzeJdRedFlags } = require('./atsAnalyzer');
const { resolveAndValidatePublicUrl, safeFetch } = require('./ssrf');

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n < 1114112 ? String.fromCodePoint(n) : ' ';
    })
    .replace(/&amp;/gi, '&');
}

function stripHtml(html) {
  // Decode entities BEFORE stripping tags (Greenhouse returns HTML-escaped tags!)
  let s = decodeHtmlEntities(decodeHtmlEntities(html));
  s = s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<(?:h[1-6])[^>]*>/gi, '\n\n')
    .replace(/<(?:br|\/p|\/div|\/li|\/ul|\/ol|\/h[1-6])\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  s = decodeHtmlEntities(s)
    .replace(/[ \t\u00a0]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/•\s*\n+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

function calcAgeDays(iso) {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86400_000));
}

function inferWorkMode(locationText, jdText, explicitType = '') {
  const combined = `${explicitType} ${locationText}`.toLowerCase();
  if (/\b(remote|anywhere|distributed|work from home|wfh|telecommute)\b/.test(combined)) return 'remote';
  if (/\bhybrid\b/.test(combined)) return 'hybrid';
  if (/\b(on-?site|in-?office)\b/.test(combined)) return 'onsite';
  return analyzeJdRedFlags(jdText || '').workMode || null;
}

function computeFitScore(job, masterProfile = {}) {
  const hasProfile = Boolean(
    masterProfile && ((masterProfile.skills || []).length || (masterProfile.experience || []).length)
  );
  if (!hasProfile) {
    return { fitScore: 50, fitRating: 3, verdict: 'review' };
  }
  const ats = analyzeAts(masterProfile, `${job.role || ''}\n${job.jobDescription || ''}`);
  const kwPct = Number(ats.keyword_match_pct) || 0;
  // Blend keyword coverage + role-title overlap against master headline/experience
  const profileTitles = [
    masterProfile.headline || '',
    ...(masterProfile.experience || []).map((e) => e.position || ''),
  ]
    .join(' ')
    .toLowerCase();
  const roleWords = String(job.role || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !['senior', 'staff', 'lead', 'principal', 'the', 'and', 'for', 'with'].includes(w));
  const titleHits = roleWords.length
    ? roleWords.filter((w) => profileTitles.includes(w)).length / roleWords.length
    : 0;
  const matchedCount = (ats.matched_keywords || []).length;
  const depthBonus = Math.min(18, matchedCount * 2.5);

  const fitScore = Math.max(0, Math.min(100, Math.round(kwPct * 0.62 + titleHits * 28 + depthBonus)));
  const fitRating = fitScore >= 75 ? 5 : fitScore >= 58 ? 4 : fitScore >= 40 ? 3 : fitScore >= 24 ? 2 : 1;
  const verdict = fitScore >= 55 ? 'apply' : fitScore >= 32 ? 'review' : 'skip';
  return { fitScore, fitRating, verdict };
}

function normalizeGreenhouseJobs(data, companyMeta) {
  const list = Array.isArray(data && data.jobs) ? data.jobs : [];
  return list.map((j) => {
    const jd = stripHtml(j.content || '').slice(0, 12000);
    const location = (j.location && j.location.name) || '';
    const analysis = analyzeJdRedFlags(jd);
    return {
      externalId: `greenhouse:${companyMeta.slug}:${j.id}`,
      ats: 'greenhouse',
      companySlug: companyMeta.slug,
      company: companyMeta.name || j.company_name || companyMeta.slug,
      role: String(j.title || '').trim(),
      location,
      workMode: inferWorkMode(location, jd),
      salaryRange: analysis.salaryClue || null,
      department: ((j.departments || [])[0] && j.departments[0].name) || null,
      url: j.absolute_url || `https://boards.greenhouse.io/${companyMeta.slug}/jobs/${j.id}`,
      publishedAt: j.updated_at || j.first_published || null,
      ageDays: calcAgeDays(j.updated_at || j.first_published),
      jobDescription: jd,
    };
  });
}

function normalizeLeverJobs(data, companyMeta) {
  const list = Array.isArray(data) ? data : [];
  return list.map((j) => {
    const listText = (j.lists || []).map((l) => `${l.text || ''}\n${stripHtml(l.content || '')}`).join('\n\n');
    const jd = [stripHtml(j.description || ''), listText, stripHtml(j.additional || '')]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 12000);
    const location = (j.categories && j.categories.location) || '';
    const analysis = analyzeJdRedFlags(jd);
    const published = j.createdAt ? new Date(j.createdAt).toISOString() : null;
    return {
      externalId: `lever:${companyMeta.slug}:${j.id}`,
      ats: 'lever',
      companySlug: companyMeta.slug,
      company: companyMeta.name || companyMeta.slug,
      role: String(j.text || '').trim(),
      location,
      workMode: inferWorkMode(location, jd, j.workplaceType || ''),
      salaryRange: analysis.salaryClue || (j.salaryRange && j.salaryRange.min ? `${j.salaryRange.currency || ''} ${j.salaryRange.min}-${j.salaryRange.max}`.trim() : null),
      department: (j.categories && j.categories.team) || null,
      url: j.hostedUrl || `https://jobs.lever.co/${companyMeta.slug}/${j.id}`,
      publishedAt: published,
      ageDays: calcAgeDays(published),
      jobDescription: jd,
    };
  });
}

function normalizeAshbyJobs(data, companyMeta) {
  const list = Array.isArray(data && data.jobs) ? data.jobs : [];
  return list
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const jd = stripHtml(j.descriptionHtml || j.descriptionPlain || '').slice(0, 12000);
      const location = j.location || (j.address && j.address.postalAddress && j.address.postalAddress.addressLocality) || '';
      const analysis = analyzeJdRedFlags(jd);
      const published = j.publishedAt || null;
      return {
        externalId: `ashby:${companyMeta.slug}:${j.id || j.jobUrl}`,
        ats: 'ashby',
        companySlug: companyMeta.slug,
        company: companyMeta.name || companyMeta.slug,
        role: String(j.title || '').trim(),
        location,
        workMode: j.isRemote ? 'remote' : inferWorkMode(location, jd, j.workplaceType || ''),
        salaryRange: (j.compensation && j.compensation.compensationTierSummary) || analysis.salaryClue || null,
        department: j.department || j.team || null,
        url: j.jobUrl || `https://jobs.ashbyhq.com/${companyMeta.slug}/${j.id}`,
        publishedAt: published,
        ageDays: calcAgeDays(published),
        jobDescription: jd,
      };
    });
}

async function scanCompanyBoard(companyMeta, { fetchFn = fetch, masterProfile = {} } = {}) {
  const ats = String(companyMeta.ats || '').toLowerCase();
  const slug = String(companyMeta.slug || '').trim();
  if (!slug) throw new Error('Missing company slug');

  let apiUrl;
  let normalizer;
  if (ats === 'greenhouse') {
    apiUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`;
    normalizer = normalizeGreenhouseJobs;
  } else if (ats === 'lever') {
    apiUrl = `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`;
    normalizer = normalizeLeverJobs;
  } else if (ats === 'ashby') {
    apiUrl = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`;
    normalizer = normalizeAshbyJobs;
  } else {
    throw new Error(`Unsupported ATS "${ats}". Use greenhouse, lever, or ashby.`);
  }

  const res = await fetchFn(apiUrl, {
    signal: AbortSignal.timeout(9000),
    headers: { Accept: 'application/json', 'User-Agent': 'HireOS/3.3 ATS-Radar' },
  });
  if (!res.ok) {
    throw new Error(`${companyMeta.name || slug} (${ats}) returned HTTP ${res.status}`);
  }
  const data = await res.json();
  const jobs = normalizer(data, companyMeta)
    .filter((j) => j.role)
    .map((j) => ({ ...j, ...computeFitScore(j, masterProfile) }));
  return jobs;
}

async function scanRadarCompanies(
  companies,
  { fetchFn = fetch, masterProfile = {}, maxPerCompany = 60, concurrency = 4, onProgress = null } = {}
) {
  const allJobs = [];
  const errors = [];
  let scannedCompanies = 0;
  let completed = 0;
  const total = companies.length;
  const poolSize = Math.max(1, Math.min(8, Number(concurrency) || 4, Math.max(1, total)));

  // Bounded worker pool so slow boards never stall the whole event loop
  const queue = [...companies];
  async function worker() {
    while (queue.length) {
      const comp = queue.shift();
      let foundCount = 0;
      try {
        const found = await scanCompanyBoard(comp, { fetchFn, masterProfile });
        // Keep highest-fit & freshest postings per company so DB stays crisp
        found.sort((a, b) => (b.fitScore - a.fitScore) || ((a.ageDays ?? 999) - (b.ageDays ?? 999)));
        const slice = found.slice(0, maxPerCompany);
        foundCount = slice.length;
        allJobs.push(...slice);
        scannedCompanies += 1;
      } catch (err) {
        errors.push({ company: comp.name || comp.slug, ats: comp.ats, error: err.message });
      } finally {
        completed += 1;
        if (typeof onProgress === 'function') {
          onProgress({ done: completed, total, company: comp.name || comp.slug, found: foundCount });
        }
      }
    }
  }
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  return { scannedCompanies, jobs: allJobs, errors };
}

async function checkJobLiveness(rawUrl, { fetchFn = fetch, lookupFn } = {}) {
  let parsed;
  try {
    ({ parsed } = await resolveAndValidatePublicUrl(rawUrl, {
      ...(lookupFn ? { lookupFn } : {}),
      allowHttp: true,
    }));
  } catch (err) {
    return { open: null, status: null, message: err.message || 'Blocked or invalid URL' };
  }
  const doFetch = fetchFn === fetch
    ? (u, o) => safeFetch(u, { method: 'HEAD', timeoutMs: 7000, headers: o && o.headers, ...(lookupFn ? { lookupFn } : {}) })
    : fetchFn;
  try {
    const res = await doFetch(parsed.toString(), {
      method: 'HEAD',
      signal: AbortSignal.timeout(7000),
      headers: { 'User-Agent': 'HireOS/3.1 LivenessCheck' },
    });
    if (res.status === 404 || res.status === 410) {
      return { open: false, status: res.status, message: 'Likely closed (HTTP 404/410)' };
    }
    if (res.ok) {
      return { open: true, status: res.status, message: 'Still live' };
    }
    return { open: null, status: res.status, message: `Inconclusive (HTTP ${res.status})` };
  } catch (err) {
    return { open: null, status: null, message: `Could not verify: ${err.message}` };
  }
}

module.exports = {
  computeFitScore,
  normalizeGreenhouseJobs,
  normalizeLeverJobs,
  normalizeAshbyJobs,
  scanCompanyBoard,
  scanRadarCompanies,
  checkJobLiveness,
};
