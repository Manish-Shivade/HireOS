'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const VALID_LEAD_STATUSES = ['considering', 'saved', 'applied', 'archived'];
const VALID_APP_STATUSES = [
  'saved',
  'applied',
  'screening',
  'interviewing',
  'final',
  'offer',
  'rejected',
  'withdrawn',
  'ghosted',
];
const ACTIVE_STATUSES = new Set(['saved', 'applied', 'screening', 'interviewing', 'final']);

function nowIso() {
  return new Date().toISOString();
}

function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function emptyProfile() {
  return {
    name: '',
    headline: '',
    location: '',
    email: '',
    phone: '',
    website: '',
    social_links: [],
    summary: '',
    skills: [],
    extra_skills_text: '',
    experience: [],
    education: [],
    projects: [],
    certifications: [],
    custom_sections: [],
  };
}

function createDatabase(dbPath) {
  const resolved = dbPath || process.env.DB_PATH || path.join(process.cwd(), 'data', 'hireos.db');
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      is_master INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL,
      raw_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      url TEXT,
      source TEXT,
      location TEXT,
      work_mode TEXT,
      salary_range TEXT,
      priority TEXT NOT NULL DEFAULT 'medium',
      tags_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      job_description TEXT,
      status TEXT NOT NULL DEFAULT 'considering',
      jd_analysis_json TEXT,
      date_found TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      lead_id TEXT,
      profile_id TEXT,
      linked_variant_id TEXT,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      url TEXT,
      source TEXT,
      location TEXT,
      work_mode TEXT,
      salary_range TEXT,
      priority TEXT NOT NULL DEFAULT 'medium',
      tags_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      company_notes TEXT,
      job_description TEXT,
      status TEXT NOT NULL DEFAULT 'applied',
      follow_up_date TEXT,
      date_applied TEXT NOT NULL,
      last_activity_at TEXT NOT NULL,
      probability INTEGER,
      score_breakdown_json TEXT,
      matched_keywords_json TEXT NOT NULL DEFAULT '[]',
      missing_keywords_json TEXT NOT NULL DEFAULT '[]',
      reasoning TEXT,
      scored_at TEXT,
      ai_provider TEXT,
      cover_letter TEXT,
      outreach_message TEXT,
      interview_prep_json TEXT,
      offer_details_json TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS cv_variants (
      id TEXT PRIMARY KEY,
      application_id TEXT,
      lead_id TEXT,
      source_profile_id TEXT,
      name TEXT NOT NULL,
      strategy TEXT NOT NULL DEFAULT 'ats-balanced',
      theme TEXT NOT NULL DEFAULT 'engineeringresumes',
      page_size TEXT NOT NULL DEFAULT 'us-letter',
      accent_color TEXT NOT NULL DEFAULT '',
      bold_matched_keywords INTEGER NOT NULL DEFAULT 0,
      job_description TEXT NOT NULL DEFAULT '',
      target_role TEXT NOT NULL DEFAULT '',
      extra_skills_text TEXT NOT NULL DEFAULT '',
      profile_json TEXT NOT NULL,
      ats_report_json TEXT,
      diff_warnings_json TEXT NOT NULL DEFAULT '[]',
      ai_used INTEGER NOT NULL DEFAULT 0,
      ai_notes TEXT NOT NULL DEFAULT '',
      is_picked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS activities (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interviews (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL,
      round_name TEXT NOT NULL,
      round_type TEXT NOT NULL DEFAULT 'technical',
      scheduled_at TEXT,
      duration_min INTEGER NOT NULL DEFAULT 60,
      interviewers TEXT,
      meeting_url TEXT,
      prep_notes TEXT,
      feedback_notes TEXT,
      outcome TEXT NOT NULL DEFAULT 'scheduled',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      application_id TEXT,
      company TEXT,
      name TEXT NOT NULL,
      title TEXT,
      email TEXT,
      linkedin_url TEXT,
      relationship TEXT NOT NULL DEFAULT 'recruiter',
      referral_status TEXT NOT NULL DEFAULT 'none',
      last_contacted_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS portals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      region TEXT NOT NULL DEFAULT 'Global',
      remote_friendly INTEGER NOT NULL DEFAULT 1,
      base_url TEXT NOT NULL,
      search_url_template TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      is_favorite INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_searches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      query_text TEXT NOT NULL,
      role TEXT,
      location TEXT,
      work_mode TEXT,
      portals_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interview_autopsies (
      id TEXT PRIMARY KEY,
      application_id TEXT,
      company TEXT,
      question TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT 'General',
      confidence INTEGER NOT NULL DEFAULT 2,
      what_went_wrong TEXT,
      better_answer TEXT,
      mastered INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS radar_companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ats TEXT NOT NULL,
      slug TEXT NOT NULL,
      last_scanned_at TEXT,
      last_job_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(ats, slug)
    );

    CREATE TABLE IF NOT EXISTS radar_jobs (
      id TEXT PRIMARY KEY,
      external_id TEXT UNIQUE NOT NULL,
      ats TEXT NOT NULL,
      company_slug TEXT NOT NULL,
      company TEXT NOT NULL,
      role TEXT NOT NULL,
      location TEXT,
      work_mode TEXT,
      salary_range TEXT,
      department TEXT,
      url TEXT NOT NULL,
      published_at TEXT,
      age_days INTEGER,
      job_description TEXT,
      fit_score INTEGER NOT NULL DEFAULT 50,
      fit_rating INTEGER NOT NULL DEFAULT 3,
      verdict TEXT NOT NULL DEFAULT 'review',
      triage_status TEXT NOT NULL DEFAULT 'new',
      is_open INTEGER,
      last_checked_at TEXT,
      scanned_at TEXT NOT NULL
    );
  `);

  const DEFAULT_RADAR_COMPANIES = [
    { name: 'Cloudflare', ats: 'greenhouse', slug: 'cloudflare' },
    { name: 'Datadog', ats: 'greenhouse', slug: 'datadog' },
    { name: 'Stripe', ats: 'greenhouse', slug: 'stripe' },
    { name: 'Grafana Labs', ats: 'greenhouse', slug: 'grafanalabs' },
    { name: 'GitLab', ats: 'greenhouse', slug: 'gitlab' },
    { name: 'Linear', ats: 'ashby', slug: 'linear' },
    { name: 'Sentry', ats: 'ashby', slug: 'sentry' },
    { name: 'Vercel', ats: 'greenhouse', slug: 'vercel' },
    { name: 'Anthropic', ats: 'greenhouse', slug: 'anthropic' },
    { name: 'Supabase', ats: 'ashby', slug: 'supabase' },
  ];
  const radarCount = db.prepare('SELECT COUNT(*) AS count FROM radar_companies').get().count;
  if (radarCount === 0) {
    const ins = db.prepare(
      'INSERT OR IGNORE INTO radar_companies (id, name, ats, slug, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const ts = nowIso();
    for (const c of DEFAULT_RADAR_COMPANIES) {
      ins.run(randomUUID(), c.name, c.ats, c.slug, ts);
    }
  }

  // Schema migrations table + real performance indexes
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status, date_found DESC);
    CREATE INDEX IF NOT EXISTS idx_apps_status_date ON applications(status, date_applied DESC);
    CREATE INDEX IF NOT EXISTS idx_apps_activity ON applications(last_activity_at DESC);
    CREATE INDEX IF NOT EXISTS idx_apps_source ON applications(source);
    CREATE INDEX IF NOT EXISTS idx_variants_app ON cv_variants(application_id);
    CREATE INDEX IF NOT EXISTS idx_interviews_app_sched ON interviews(application_id, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_activities_entity ON activities(entity_type, entity_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_radar_triage_score ON radar_jobs(triage_status, fit_score DESC);
    CREATE INDEX IF NOT EXISTS idx_radar_ats_slug ON radar_jobs(ats, company_slug);
    CREATE INDEX IF NOT EXISTS idx_autopsies_open ON interview_autopsies(mastered, updated_at DESC);
  `);

  const hasMig = db.prepare('SELECT version FROM schema_migrations WHERE version = 1').get();
  if (!hasMig) {
    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)').run(
      'v3_indexes_and_radar',
      nowIso()
    );
    db.exec('ANALYZE;');
  }

  // Safe additive column migrations for existing SQLite databases
  const appCols = new Set(db.prepare('PRAGMA table_info(applications)').all().map((c) => c.name));
  if (!appCols.has('minutes_spent')) {
    db.exec('ALTER TABLE applications ADD COLUMN minutes_spent INTEGER NOT NULL DEFAULT 20;');
  }
  if (!appCols.has('first_response_at')) {
    db.exec('ALTER TABLE applications ADD COLUMN first_response_at TEXT;');
  }
  if (!appCols.has('interview_reality_json')) {
    db.exec('ALTER TABLE applications ADD COLUMN interview_reality_json TEXT;');
  }

  const DEFAULT_PORTALS = [
    { name: 'LinkedIn Jobs', category: 'general', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.linkedin.com/jobs/', searchUrlTemplate: 'https://www.linkedin.com/jobs/search/?keywords={query}&location={location}', description: 'Largest professional network for tech, SRE, DevOps, and leadership roles.', tags: ['network', 'referrals', 'easy-apply'] },
    { name: 'Indeed', category: 'general', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.indeed.com/', searchUrlTemplate: 'https://www.indeed.com/jobs?q={query}&l={location}', description: 'High-volume aggregator covering direct company and agency postings.', tags: ['aggregator', 'salary', 'high-volume'] },
    { name: 'Glassdoor', category: 'general', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.glassdoor.com/Job/', searchUrlTemplate: 'https://www.glassdoor.com/Job/jobs.htm?sc.keyword={query}&locKeyword={location}', description: 'Job listings paired with employee reviews, interview questions, and salary data.', tags: ['reviews', 'salary', 'interviews'] },
    { name: 'ZipRecruiter', category: 'general', region: 'US/CA', remoteFriendly: true, baseUrl: 'https://www.ziprecruiter.com/', searchUrlTemplate: 'https://www.ziprecruiter.com/jobs-search?search={query}&location={location}', description: 'Fast 1-click apply board popular with US mid-market and enterprise employers.', tags: ['1-click', 'alerts', 'us'] },
    { name: 'Google Jobs', category: 'general', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.google.com/search?ibp=htl;jobs', searchUrlTemplate: 'https://www.google.com/search?q={query}+{location}+jobs&ibp=htl;jobs', description: 'Meta-search aggregating postings across company career sites and major boards.', tags: ['meta-search', 'aggregator'] },
    { name: 'HiringCafe', category: 'tech', region: 'Global', remoteFriendly: true, baseUrl: 'https://hiring.cafe/', searchUrlTemplate: 'https://hiring.cafe/?searchState={query}', description: 'Direct-from-company-ATS search engine that filters out spam and ghost jobs.', tags: ['no-ghost-jobs', 'ats-direct', 'filters'] },
    { name: 'Wellfound (AngelList)', category: 'startup', region: 'Global', remoteFriendly: true, baseUrl: 'https://wellfound.com/jobs', searchUrlTemplate: 'https://wellfound.com/jobs?query={query}', description: 'Startup & scale-up roles with transparent equity, salary, and founder outreach.', tags: ['startup', 'equity', 'salary'] },
    { name: 'Y Combinator Jobs', category: 'startup', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.workatastartup.com/jobs', searchUrlTemplate: 'https://www.workatastartup.com/jobs?query={query}', description: 'Direct hiring from YC-backed startups — fast response rates.', tags: ['yc', 'startup', 'direct'] },
    { name: 'Levels.fyi Jobs', category: 'tech', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.levels.fyi/jobs', searchUrlTemplate: 'https://www.levels.fyi/jobs?title={query}&locationSlug={location}', description: 'Engineering roles benchmarked directly against verified total compensation.', tags: ['tech', 'total-comp', 'faang'] },
    { name: 'Built In', category: 'tech', region: 'US', remoteFriendly: true, baseUrl: 'https://builtin.com/jobs', searchUrlTemplate: 'https://builtin.com/jobs?search={query}', description: 'Curated tech company hubs across major US cities and remote teams.', tags: ['tech', 'remote', 'culture'] },
    { name: 'Dice', category: 'contract', region: 'US', remoteFriendly: true, baseUrl: 'https://www.dice.com/', searchUrlTemplate: 'https://www.dice.com/jobs?q={query}&location={location}', description: 'Dedicated IT, cloud, cybersecurity, and contract tech staffing roles.', tags: ['it', 'contract', 'devops', 'cloud'] },
    { name: 'Greenhouse Boards (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://boards.greenhouse.io/', searchUrlTemplate: 'https://www.google.com/search?q=site:boards.greenhouse.io+{query}+{location}', description: 'Search direct Greenhouse ATS career pages to apply first before aggregators.', tags: ['ats-direct', 'greenhouse', 'fresh'] },
    { name: 'Lever Boards (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://jobs.lever.co/', searchUrlTemplate: 'https://www.google.com/search?q=site:jobs.lever.co+{query}+{location}', description: 'Search direct Lever ATS postings across high-growth tech companies.', tags: ['ats-direct', 'lever', 'fresh'] },
    { name: 'Ashby Boards (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://jobs.ashbyhq.com/', searchUrlTemplate: 'https://www.google.com/search?q=site:jobs.ashbyhq.com+{query}+{location}', description: 'Popular ATS for modern AI, infra, and developer-tools startups.', tags: ['ats-direct', 'ashby', 'ai'] },
    { name: 'Workday Boards (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.myworkdayjobs.com/', searchUrlTemplate: 'https://www.google.com/search?q=site:myworkdayjobs.com+{query}+{location}', description: 'Search enterprise Fortune 500 Workday career portals directly.', tags: ['ats-direct', 'workday', 'enterprise'] },
    { name: 'We Work Remotely', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://weworkremotely.com/', searchUrlTemplate: 'https://weworkremotely.com/remote-jobs/search?term={query}', description: 'Curated 100% remote engineering, DevOps, and product jobs worldwide.', tags: ['remote', 'global', 'devops'] },
    { name: 'RemoteOK', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://remoteok.com/', searchUrlTemplate: 'https://remoteok.com/remote-{slug}-jobs', description: 'Async-friendly global remote jobs with clear salary tags.', tags: ['remote', 'async', 'salary'] },
    { name: 'Welcome to the Jungle (Otta)', category: 'tech', region: 'US/EU/UK', remoteFriendly: true, baseUrl: 'https://app.welcometothejungle.com/', searchUrlTemplate: 'https://www.welcometothejungle.com/en/jobs?query={query}', description: 'Modern curated tech job matching with rich team & stack profiles.', tags: ['curated', 'eu', 'uk', 'us'] },
    { name: 'Naukri', category: 'regional', region: 'India', remoteFriendly: true, baseUrl: 'https://www.naukri.com/', searchUrlTemplate: 'https://www.naukri.com/{slug}-jobs', description: 'Leading job portal for IT, cloud, SRE, and enterprise roles in India.', tags: ['india', 'it', 'enterprise'] },
    { name: 'Monster', category: 'general', region: 'Global', remoteFriendly: false, baseUrl: 'https://www.monster.com/', searchUrlTemplate: 'https://www.monster.com/jobs/search?q={query}&where={location}', description: 'Established global board for corporate, IT, and regional roles.', tags: ['general', 'corporate'] },
    { name: 'Himalayas', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://himalayas.app/jobs', searchUrlTemplate: 'https://himalayas.app/jobs/{slug}', description: 'Clean global remote job board with timezone, visa, and tech-stack filters.', tags: ['remote', 'global', 'timezone'] },
    { name: 'Remotive', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://remotive.com/', searchUrlTemplate: 'https://remotive.com/remote-jobs?query={query}', description: 'Hand-picked remote software, DevOps, and cloud roles updated daily.', tags: ['remote', 'curated', 'tech'] },
    { name: 'JustRemote', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://justremote.co/', searchUrlTemplate: 'https://justremote.co/remote-developer-jobs?search={query}', description: 'Remote developer and infrastructure listings with minimal spam.', tags: ['remote', 'dev', 'clean'] },
    { name: 'Working Nomads', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.workingnomads.com/jobs', searchUrlTemplate: 'https://www.workingnomads.com/jobs?q={query}', description: 'Curated remote jobs across DevOps, SysAdmin, Development, and Security.', tags: ['remote', 'devops', 'sysadmin'] },
    { name: 'Jobspresso', category: 'remote', region: 'Global', remoteFriendly: true, baseUrl: 'https://jobspresso.co/', searchUrlTemplate: 'https://jobspresso.co/remote-work/?search_keywords={query}', description: 'Reviewed remote roles in tech, engineering, and marketing.', tags: ['remote', 'reviewed'] },
    { name: 'TrueUp', category: 'tech', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.trueup.io/jobs', searchUrlTemplate: 'https://www.trueup.io/jobs?search={query}', description: 'Live tech job tracker with layoff/hiring health signals across startups.', tags: ['tech', 'startup', 'signals'] },
    { name: 'Simplify Jobs', category: 'tech', region: 'US/Global', remoteFriendly: true, baseUrl: 'https://simplify.jobs/jobs', searchUrlTemplate: 'https://simplify.jobs/jobs?query={query}', description: 'Curated SWE, infra, and internship roles with autofill ecosystem.', tags: ['tech', 'fresh', 'curated'] },
    { name: 'Jobright.ai', category: 'tech', region: 'US', remoteFriendly: true, baseUrl: 'https://jobright.ai/', searchUrlTemplate: 'https://jobright.ai/jobs/search?keyword={query}', description: 'AI-matched tech job feed with insider connection discovery.', tags: ['ai', 'tech', 'matching'] },
    { name: 'Arc.dev', category: 'contract', region: 'Global', remoteFriendly: true, baseUrl: 'https://arc.dev/remote-jobs', searchUrlTemplate: 'https://arc.dev/remote-jobs?search={query}', description: 'Vetted full-time and contract remote engineering roles.', tags: ['remote', 'contract', 'senior'] },
    { name: 'Toptal / Turing', category: 'contract', region: 'Global', remoteFriendly: true, baseUrl: 'https://www.turing.com/jobs', searchUrlTemplate: 'https://www.turing.com/jobs?search={query}', description: 'Global remote contract/full-time engineering matching.', tags: ['remote', 'contract', 'global'] },
    { name: 'Instahyre', category: 'regional', region: 'India', remoteFriendly: true, baseUrl: 'https://www.instahyre.com/', searchUrlTemplate: 'https://www.instahyre.com/search-jobs/?job_functions=&skills={query}', description: 'High-signal curated tech hiring platform popular with India startups & MNCs.', tags: ['india', 'tech', 'curated'] },
    { name: 'Cutshort', category: 'regional', region: 'India', remoteFriendly: true, baseUrl: 'https://cutshort.io/', searchUrlTemplate: 'https://cutshort.io/jobs/{slug}-jobs', description: 'Direct hiring-manager outreach for product and cloud roles in India.', tags: ['india', 'startup', 'direct'] },
    { name: 'SmartRecruiters (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://jobs.smartrecruiters.com/', searchUrlTemplate: 'https://www.google.com/search?q=site:jobs.smartrecruiters.com+{query}+{location}', description: 'Direct SmartRecruiters enterprise ATS postings via search.', tags: ['ats-direct', 'enterprise'] },
    { name: 'BambooHR / Breezy (via Google)', category: 'ats', region: 'Global', remoteFriendly: true, baseUrl: 'https://bamboohr.com/', searchUrlTemplate: 'https://www.google.com/search?q=(site:bamboohr.com/careers+OR+site:breezy.hr)+{query}+{location}', description: 'Direct SMB & mid-market ATS career sites with lower competition.', tags: ['ats-direct', 'low-competition'] },
  ];

  // Safely insert any missing default portals without overwriting user edits/favorites
  const existingPortalNames = new Set(db.prepare('SELECT LOWER(name) AS name FROM portals').all().map((r) => r.name));
  const insertPortal = db.prepare(
    `INSERT INTO portals (
      id, name, category, region, remote_friendly, base_url, search_url_template,
      description, tags_json, is_favorite, is_default, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  const seedTs = nowIso();
  for (const p of DEFAULT_PORTALS) {
    if (existingPortalNames.has(p.name.toLowerCase())) continue;
    const fav = ['LinkedIn Jobs', 'HiringCafe', 'Greenhouse Boards (via Google)', 'Wellfound (AngelList)', 'Levels.fyi Jobs', 'Himalayas'].includes(p.name) ? 1 : 0;
    insertPortal.run(
      randomUUID(), p.name, p.category, p.region, p.remoteFriendly ? 1 : 0,
      p.baseUrl, p.searchUrlTemplate, p.description, JSON.stringify(p.tags), fav, seedTs, seedTs
    );
  }

  function hydrateLead(row) {
    if (!row) return null;
    return {
      id: row.id,
      company: row.company,
      role: row.role,
      url: row.url || null,
      source: row.source || null,
      location: row.location || null,
      workMode: row.work_mode || null,
      salaryRange: row.salary_range || null,
      priority: row.priority || 'medium',
      tags: safeJsonParse(row.tags_json, []),
      notes: row.notes || null,
      jobDescription: row.job_description || null,
      status: row.status,
      jdAnalysis: safeJsonParse(row.jd_analysis_json, null),
      dateFound: row.date_found,
      updatedAt: row.updated_at,
    };
  }

  function hydrateApplication(row) {
    if (!row) return null;
    return {
      id: row.id,
      leadId: row.lead_id || null,
      profileId: row.profile_id || null,
      linkedVariantId: row.linked_variant_id || null,
      company: row.company,
      role: row.role,
      url: row.url || null,
      source: row.source || null,
      location: row.location || null,
      workMode: row.work_mode || null,
      salaryRange: row.salary_range || null,
      priority: row.priority || 'medium',
      tags: safeJsonParse(row.tags_json, []),
      notes: row.notes || null,
      companyNotes: row.company_notes || null,
      jobDescription: row.job_description || null,
      status: row.status,
      followUpDate: row.follow_up_date || null,
      dateApplied: row.date_applied,
      lastActivityAt: row.last_activity_at,
      probability: typeof row.probability === 'number' ? row.probability : null,
      scoreBreakdown: safeJsonParse(row.score_breakdown_json, null),
      matchedKeywords: safeJsonParse(row.matched_keywords_json, []),
      missingKeywords: safeJsonParse(row.missing_keywords_json, []),
      reasoning: row.reasoning || null,
      scoredAt: row.scored_at || null,
      aiProvider: row.ai_provider || null,
      coverLetter: row.cover_letter || null,
      outreachMessage: row.outreach_message || null,
      interviewPrep: safeJsonParse(row.interview_prep_json, null),
      offerDetails: safeJsonParse(row.offer_details_json, null),
      minutesSpent: typeof row.minutes_spent === 'number' ? row.minutes_spent : 20,
      firstResponseAt: row.first_response_at || null,
      interviewReality: safeJsonParse(row.interview_reality_json, null),
      updatedAt: row.updated_at,
    };
  }

  function hydrateProfile(row) {
    if (!row) return null;
    return {
      id: row.id,
      label: row.label,
      isMaster: Boolean(row.is_master),
      data: safeJsonParse(row.data_json, emptyProfile()),
      rawText: row.raw_text || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function hydrateVariant(row) {
    if (!row) return null;
    return {
      id: row.id,
      applicationId: row.application_id || null,
      leadId: row.lead_id || null,
      sourceProfileId: row.source_profile_id || null,
      name: row.name,
      strategy: row.strategy,
      theme: row.theme,
      pageSize: row.page_size,
      accentColor: row.accent_color || '',
      boldMatchedKeywords: Boolean(row.bold_matched_keywords),
      jobDescription: row.job_description || '',
      targetRole: row.target_role || '',
      extraSkillsText: row.extra_skills_text || '',
      profile: safeJsonParse(row.profile_json, emptyProfile()),
      atsReport: safeJsonParse(row.ats_report_json, null),
      diffWarnings: safeJsonParse(row.diff_warnings_json, []),
      aiUsed: Boolean(row.ai_used),
      aiNotes: row.ai_notes || '',
      isPicked: Boolean(row.is_picked),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function hydrateInterview(row) {
    if (!row) return null;
    return {
      id: row.id,
      applicationId: row.application_id,
      roundName: row.round_name,
      roundType: row.round_type,
      scheduledAt: row.scheduled_at || null,
      durationMin: row.duration_min || 60,
      interviewers: row.interviewers || null,
      meetingUrl: row.meeting_url || null,
      prepNotes: row.prep_notes || null,
      feedbackNotes: row.feedback_notes || null,
      outcome: row.outcome,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function hydrateContact(row) {
    if (!row) return null;
    return {
      id: row.id,
      applicationId: row.application_id || null,
      company: row.company || null,
      name: row.name,
      title: row.title || null,
      email: row.email || null,
      linkedinUrl: row.linkedin_url || null,
      relationship: row.relationship,
      referralStatus: row.referral_status,
      lastContactedAt: row.last_contacted_at || null,
      notes: row.notes || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // Ensure default master profile exists
  const existingMaster = db.prepare('SELECT id FROM profiles WHERE is_master = 1 LIMIT 1').get();
  if (!existingMaster) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO profiles (id, label, is_master, data_json, raw_text, created_at, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)`
    ).run(randomUUID(), 'Master Profile', JSON.stringify(emptyProfile()), '', ts, ts);
  }

  function getMeta(key, fallback = null) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? safeJsonParse(row.value, fallback) : fallback;
  }

  function setMeta(key, value) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(key, JSON.stringify(value), ts);
  }

  function logActivity(entityType, entityId, kind, message) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO activities (id, entity_type, entity_id, kind, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(randomUUID(), entityType, entityId, kind, message, ts);
    if (entityType === 'application') {
      db.prepare('UPDATE applications SET last_activity_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, entityId);
    }
  }

  function getActivities(entityType, entityId, limit = 50) {
    return db
      .prepare(
        `SELECT id, entity_type AS entityType, entity_id AS entityId, kind, message, created_at AS createdAt
         FROM activities WHERE entity_type = ? AND entity_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(entityType, entityId, limit);
  }

  // Profiles / Resume library
  function getMasterProfile() {
    return hydrateProfile(db.prepare('SELECT * FROM profiles WHERE is_master = 1 LIMIT 1').get());
  }

  function listProfiles() {
    return db.prepare('SELECT * FROM profiles ORDER BY is_master DESC, updated_at DESC').all().map(hydrateProfile);
  }

  function getProfileById(id) {
    return hydrateProfile(db.prepare('SELECT * FROM profiles WHERE id = ?').get(id));
  }

  function saveMasterProfile({ data, rawText, label }) {
    const master = getMasterProfile();
    const ts = nowIso();
    const nextData = data !== undefined ? data : master.data;
    const nextRaw = rawText !== undefined ? rawText : master.rawText;
    const nextLabel = label !== undefined ? label : master.label;
    db.prepare('UPDATE profiles SET label = ?, data_json = ?, raw_text = ?, updated_at = ? WHERE id = ?').run(
      nextLabel,
      JSON.stringify(nextData),
      nextRaw,
      ts,
      master.id
    );
    return getProfileById(master.id);
  }

  function createProfile({ label, data, rawText = '' }) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO profiles (id, label, is_master, data_json, raw_text, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, ?, ?)`
    ).run(id, label, JSON.stringify(data || emptyProfile()), rawText, ts, ts);
    return getProfileById(id);
  }

  function updateProfile(id, { label, data, rawText }) {
    const current = getProfileById(id);
    if (!current) return null;
    const ts = nowIso();
    db.prepare('UPDATE profiles SET label = ?, data_json = ?, raw_text = ?, updated_at = ? WHERE id = ?').run(
      label !== undefined ? label : current.label,
      JSON.stringify(data !== undefined ? data : current.data),
      rawText !== undefined ? rawText : current.rawText,
      ts,
      id
    );
    return getProfileById(id);
  }

  function deleteProfile(id) {
    const current = getProfileById(id);
    if (!current || current.isMaster) return false;
    db.prepare('DELETE FROM profiles WHERE id = ?').run(id);
    return true;
  }

  // Legacy plain-text resume compatibility
  function getLegacyResume() {
    const master = getMasterProfile();
    return {
      text: master ? master.rawText : '',
      updatedAt: master ? master.updatedAt : null,
      profileId: master ? master.id : null,
    };
  }

  // Leads
  function listLeads(filters = {}) {
    let sql = 'SELECT * FROM leads WHERE 1=1';
    const params = [];
    if (filters.status) {
      sql += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.source) {
      sql += ' AND LOWER(source) = LOWER(?)';
      params.push(filters.source);
    }
    if (filters.q) {
      sql += ' AND (LOWER(company) LIKE ? OR LOWER(role) LIKE ? OR LOWER(COALESCE(notes, \'\')) LIKE ?)';
      const like = `%${filters.q.toLowerCase()}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY date_found DESC';
    return db.prepare(sql).all(...params).map(hydrateLead);
  }

  function getLeadById(id) {
    return hydrateLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
  }

  function findDuplicateLead({ company, role, url }) {
    if (url) {
      const byUrl = db.prepare('SELECT * FROM leads WHERE LOWER(url) = LOWER(?) LIMIT 1').get(url);
      if (byUrl) return hydrateLead(byUrl);
    }
    const byName = db
      .prepare('SELECT * FROM leads WHERE LOWER(company) = LOWER(?) AND LOWER(role) = LOWER(?) LIMIT 1')
      .get(company, role);
    return hydrateLead(byName);
  }

  function createLead(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO leads (
        id, company, role, url, source, location, work_mode, salary_range,
        priority, tags_json, notes, job_description, status, jd_analysis_json,
        date_found, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.company,
      input.role,
      input.url || null,
      input.source || null,
      input.location || null,
      input.workMode || null,
      input.salaryRange || null,
      input.priority || 'medium',
      JSON.stringify(input.tags || []),
      input.notes || null,
      input.jobDescription || null,
      input.status || 'considering',
      input.jdAnalysis ? JSON.stringify(input.jdAnalysis) : null,
      ts,
      ts
    );
    logActivity('lead', id, 'created', `Added lead: ${input.role} at ${input.company}`);
    return getLeadById(id);
  }

  function updateLead(id, patch) {
    const existing = getLeadById(id);
    if (!existing) return null;
    const ts = nowIso();
    const next = { ...existing, ...patch };
    db.prepare(
      `UPDATE leads SET
        company = ?, role = ?, url = ?, source = ?, location = ?, work_mode = ?,
        salary_range = ?, priority = ?, tags_json = ?, notes = ?, job_description = ?,
        status = ?, jd_analysis_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.company,
      next.role,
      next.url || null,
      next.source || null,
      next.location || null,
      next.workMode || null,
      next.salaryRange || null,
      next.priority || 'medium',
      JSON.stringify(next.tags || []),
      next.notes || null,
      next.jobDescription || null,
      next.status,
      next.jdAnalysis ? JSON.stringify(next.jdAnalysis) : null,
      ts,
      id
    );
    return getLeadById(id);
  }

  function deleteLead(id) {
    const info = db.prepare('DELETE FROM leads WHERE id = ?').run(id);
    return info.changes > 0;
  }

  // Applications
  function listApplications(filters = {}) {
    let sql = 'SELECT * FROM applications WHERE 1=1';
    const params = [];
    if (filters.status) {
      sql += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.source) {
      sql += ' AND LOWER(source) = LOWER(?)';
      params.push(filters.source);
    }
    if (typeof filters.minProbability === 'number') {
      sql += ' AND probability >= ?';
      params.push(filters.minProbability);
    }
    if (filters.q) {
      sql += ' AND (LOWER(company) LIKE ? OR LOWER(role) LIKE ? OR LOWER(COALESCE(notes, \'\')) LIKE ?)';
      const like = `%${filters.q.toLowerCase()}%`;
      params.push(like, like, like);
    }
    const sortMap = {
      newest: 'date_applied DESC',
      oldest: 'date_applied ASC',
      score_desc: 'COALESCE(probability, -1) DESC, date_applied DESC',
      company: 'LOWER(company) ASC, LOWER(role) ASC',
      activity: 'last_activity_at DESC',
    };
    const orderBy = sortMap[filters.sort] || 'date_applied DESC';
    sql += ` ORDER BY ${orderBy}`;
    if (filters.limit && Number.isInteger(filters.limit) && filters.limit > 0) {
      sql += ' LIMIT ?';
      params.push(filters.limit);
      if (filters.offset && Number.isInteger(filters.offset) && filters.offset >= 0) {
        sql += ' OFFSET ?';
        params.push(filters.offset);
      }
    }
    return db.prepare(sql).all(...params).map(hydrateApplication);
  }

  function getApplicationById(id) {
    return hydrateApplication(db.prepare('SELECT * FROM applications WHERE id = ?').get(id));
  }

  function findApplicationByLeadId(leadId) {
    return hydrateApplication(db.prepare('SELECT * FROM applications WHERE lead_id = ? LIMIT 1').get(leadId));
  }

  function findDuplicateApplication({ company, role, url }) {
    if (url) {
      const byUrl = db.prepare('SELECT * FROM applications WHERE LOWER(url) = LOWER(?) LIMIT 1').get(url);
      if (byUrl) return hydrateApplication(byUrl);
    }
    const byName = db
      .prepare('SELECT * FROM applications WHERE LOWER(company) = LOWER(?) AND LOWER(role) = LOWER(?) LIMIT 1')
      .get(company, role);
    return hydrateApplication(byName);
  }

  function createApplication(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO applications (
        id, lead_id, profile_id, linked_variant_id, company, role, url, source,
        location, work_mode, salary_range, priority, tags_json, notes, company_notes,
        job_description, status, follow_up_date, date_applied, last_activity_at,
        probability, score_breakdown_json, matched_keywords_json, missing_keywords_json,
        reasoning, scored_at, ai_provider, cover_letter, outreach_message,
        interview_prep_json, offer_details_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.leadId || null,
      input.profileId || null,
      input.linkedVariantId || null,
      input.company,
      input.role,
      input.url || null,
      input.source || null,
      input.location || null,
      input.workMode || null,
      input.salaryRange || null,
      input.priority || 'medium',
      JSON.stringify(input.tags || []),
      input.notes || null,
      input.companyNotes || null,
      input.jobDescription || null,
      input.status || 'applied',
      input.followUpDate || null,
      input.dateApplied || ts,
      ts,
      typeof input.probability === 'number' ? input.probability : null,
      input.scoreBreakdown ? JSON.stringify(input.scoreBreakdown) : null,
      JSON.stringify(input.matchedKeywords || []),
      JSON.stringify(input.missingKeywords || []),
      input.reasoning || null,
      input.scoredAt || null,
      input.aiProvider || null,
      input.coverLetter || null,
      input.outreachMessage || null,
      input.interviewPrep ? JSON.stringify(input.interviewPrep) : null,
      input.offerDetails ? JSON.stringify(input.offerDetails) : null,
      ts
    );
    logActivity('application', id, 'created', `Application created with status "${input.status || 'applied'}"`);
    return getApplicationById(id);
  }

  function updateApplication(id, patch) {
    const existing = getApplicationById(id);
    if (!existing) return null;
    const ts = nowIso();
    const next = { ...existing, ...patch };
    db.prepare(
      `UPDATE applications SET
        profile_id = ?, linked_variant_id = ?, company = ?, role = ?, url = ?, source = ?,
        location = ?, work_mode = ?, salary_range = ?, priority = ?, tags_json = ?,
        notes = ?, company_notes = ?, job_description = ?, status = ?, follow_up_date = ?,
        probability = ?, score_breakdown_json = ?, matched_keywords_json = ?,
        missing_keywords_json = ?, reasoning = ?, scored_at = ?, ai_provider = ?,
        cover_letter = ?, outreach_message = ?, interview_prep_json = ?,
        offer_details_json = ?, minutes_spent = ?, first_response_at = ?,
        interview_reality_json = ?, last_activity_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.profileId || null,
      next.linkedVariantId || null,
      next.company,
      next.role,
      next.url || null,
      next.source || null,
      next.location || null,
      next.workMode || null,
      next.salaryRange || null,
      next.priority || 'medium',
      JSON.stringify(next.tags || []),
      next.notes || null,
      next.companyNotes || null,
      next.jobDescription || null,
      next.status,
      next.followUpDate || null,
      typeof next.probability === 'number' ? next.probability : null,
      next.scoreBreakdown ? JSON.stringify(next.scoreBreakdown) : null,
      JSON.stringify(next.matchedKeywords || []),
      JSON.stringify(next.missingKeywords || []),
      next.reasoning || null,
      next.scoredAt || null,
      next.aiProvider || null,
      next.coverLetter || null,
      next.outreachMessage || null,
      next.interviewPrep ? JSON.stringify(next.interviewPrep) : null,
      next.offerDetails ? JSON.stringify(next.offerDetails) : null,
      Number.isFinite(Number(next.minutesSpent)) ? Math.max(1, Math.round(Number(next.minutesSpent))) : 20,
      next.firstResponseAt || (patch.status && ['screening', 'interviewing', 'final', 'offer', 'rejected'].includes(patch.status) && !existing.firstResponseAt ? ts : existing.firstResponseAt || null),
      next.interviewReality ? JSON.stringify(next.interviewReality) : null,
      ts,
      ts,
      id
    );
    if (patch.status && patch.status !== existing.status) {
      logActivity('application', id, 'status_change', `Status changed from "${existing.status}" to "${patch.status}"`);
    }
    return getApplicationById(id);
  }

  function deleteApplication(id) {
    const info = db.prepare('DELETE FROM applications WHERE id = ?').run(id);
    if (info.changes > 0) {
      db.prepare('DELETE FROM activities WHERE entity_type = ? AND entity_id = ?').run('application', id);
    }
    return info.changes > 0;
  }

  // CV Variants
  function listVariants(filters = {}) {
    let sql = 'SELECT * FROM cv_variants WHERE 1=1';
    const params = [];
    if (filters.applicationId) {
      sql += ' AND application_id = ?';
      params.push(filters.applicationId);
    }
    if (filters.leadId) {
      sql += ' AND lead_id = ?';
      params.push(filters.leadId);
    }
    sql += ' ORDER BY is_picked DESC, updated_at DESC';
    return db.prepare(sql).all(...params).map(hydrateVariant);
  }

  function getVariantById(id) {
    return hydrateVariant(db.prepare('SELECT * FROM cv_variants WHERE id = ?').get(id));
  }

  function createVariant(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO cv_variants (
        id, application_id, lead_id, source_profile_id, name, strategy, theme,
        page_size, accent_color, bold_matched_keywords, job_description, target_role,
        extra_skills_text, profile_json, ats_report_json, diff_warnings_json,
        ai_used, ai_notes, is_picked, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.applicationId || null,
      input.leadId || null,
      input.sourceProfileId || null,
      input.name,
      input.strategy || 'ats-balanced',
      input.theme || 'engineeringresumes',
      input.pageSize || 'us-letter',
      input.accentColor || '',
      input.boldMatchedKeywords ? 1 : 0,
      input.jobDescription || '',
      input.targetRole || '',
      input.extraSkillsText || '',
      JSON.stringify(input.profile || emptyProfile()),
      input.atsReport ? JSON.stringify(input.atsReport) : null,
      JSON.stringify(input.diffWarnings || []),
      input.aiUsed ? 1 : 0,
      input.aiNotes || '',
      input.isPicked ? 1 : 0,
      ts,
      ts
    );
    return getVariantById(id);
  }

  function updateVariant(id, patch) {
    const existing = getVariantById(id);
    if (!existing) return null;
    const ts = nowIso();
    const next = { ...existing, ...patch };
    db.prepare(
      `UPDATE cv_variants SET
        application_id = ?, lead_id = ?, name = ?, strategy = ?, theme = ?,
        page_size = ?, accent_color = ?, bold_matched_keywords = ?, job_description = ?,
        target_role = ?, extra_skills_text = ?, profile_json = ?, ats_report_json = ?,
        diff_warnings_json = ?, ai_used = ?, ai_notes = ?, is_picked = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.applicationId || null,
      next.leadId || null,
      next.name,
      next.strategy,
      next.theme,
      next.pageSize,
      next.accentColor || '',
      next.boldMatchedKeywords ? 1 : 0,
      next.jobDescription || '',
      next.targetRole || '',
      next.extraSkillsText || '',
      JSON.stringify(next.profile || emptyProfile()),
      next.atsReport ? JSON.stringify(next.atsReport) : null,
      JSON.stringify(next.diffWarnings || []),
      next.aiUsed ? 1 : 0,
      next.aiNotes || '',
      next.isPicked ? 1 : 0,
      ts,
      id
    );
    return getVariantById(id);
  }

  function pickVariantForApplication(variantId, applicationId) {
    const variant = getVariantById(variantId);
    if (!variant) return null;
    const targetAppId = applicationId || variant.applicationId;
    if (targetAppId) {
      db.prepare('UPDATE cv_variants SET is_picked = 0 WHERE application_id = ?').run(targetAppId);
      db.prepare('UPDATE cv_variants SET is_picked = 1, application_id = ?, updated_at = ? WHERE id = ?').run(
        targetAppId,
        nowIso(),
        variantId
      );
      updateApplication(targetAppId, { linkedVariantId: variantId });
      logActivity('application', targetAppId, 'cv_picked', `Selected CV variant "${variant.name}" (${variant.theme})`);
    } else {
      db.prepare('UPDATE cv_variants SET is_picked = 1, updated_at = ? WHERE id = ?').run(nowIso(), variantId);
    }
    return getVariantById(variantId);
  }

  function deleteVariant(id) {
    const info = db.prepare('DELETE FROM cv_variants WHERE id = ?').run(id);
    return info.changes > 0;
  }

  // Interviews
  function listInterviews(filters = {}) {
    let sql = `SELECT i.*, a.company, a.role FROM interviews i
               JOIN applications a ON a.id = i.application_id WHERE 1=1`;
    const params = [];
    if (filters.applicationId) {
      sql += ' AND i.application_id = ?';
      params.push(filters.applicationId);
    }
    if (filters.upcomingOnly) {
      sql += " AND i.outcome = 'scheduled' AND (i.scheduled_at IS NULL OR i.scheduled_at >= ?)";
      params.push(new Date(Date.now() - 3600_000).toISOString());
    }
    sql += ' ORDER BY COALESCE(i.scheduled_at, i.created_at) ASC';
    return db.prepare(sql).all(...params).map((row) => ({
      ...hydrateInterview(row),
      company: row.company,
      role: row.role,
    }));
  }

  function getInterviewById(id) {
    return hydrateInterview(db.prepare('SELECT * FROM interviews WHERE id = ?').get(id));
  }

  function createInterview(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO interviews (
        id, application_id, round_name, round_type, scheduled_at, duration_min,
        interviewers, meeting_url, prep_notes, feedback_notes, outcome, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.applicationId,
      input.roundName,
      input.roundType || 'technical',
      input.scheduledAt || null,
      Number(input.durationMin) || 60,
      input.interviewers || null,
      input.meetingUrl || null,
      input.prepNotes || null,
      input.feedbackNotes || null,
      input.outcome || 'scheduled',
      ts,
      ts
    );
    logActivity('application', input.applicationId, 'interview', `Scheduled interview: ${input.roundName}`);
    return getInterviewById(id);
  }

  function updateInterview(id, patch) {
    const existing = getInterviewById(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    const ts = nowIso();
    db.prepare(
      `UPDATE interviews SET
        round_name = ?, round_type = ?, scheduled_at = ?, duration_min = ?,
        interviewers = ?, meeting_url = ?, prep_notes = ?, feedback_notes = ?,
        outcome = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.roundName,
      next.roundType,
      next.scheduledAt || null,
      Number(next.durationMin) || 60,
      next.interviewers || null,
      next.meetingUrl || null,
      next.prepNotes || null,
      next.feedbackNotes || null,
      next.outcome,
      ts,
      id
    );
    return getInterviewById(id);
  }

  function deleteInterview(id) {
    return db.prepare('DELETE FROM interviews WHERE id = ?').run(id).changes > 0;
  }

  // Contacts / Referrals
  function listContacts(filters = {}) {
    let sql = 'SELECT * FROM contacts WHERE 1=1';
    const params = [];
    if (filters.applicationId) {
      sql += ' AND application_id = ?';
      params.push(filters.applicationId);
    }
    if (filters.q) {
      sql += ' AND (LOWER(name) LIKE ? OR LOWER(COALESCE(company, \'\')) LIKE ?)';
      const like = `%${filters.q.toLowerCase()}%`;
      params.push(like, like);
    }
    sql += ' ORDER BY updated_at DESC';
    return db.prepare(sql).all(...params).map(hydrateContact);
  }

  function getContactById(id) {
    return hydrateContact(db.prepare('SELECT * FROM contacts WHERE id = ?').get(id));
  }

  function createContact(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO contacts (
        id, application_id, company, name, title, email, linkedin_url,
        relationship, referral_status, last_contacted_at, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.applicationId || null,
      input.company || null,
      input.name,
      input.title || null,
      input.email || null,
      input.linkedinUrl || null,
      input.relationship || 'recruiter',
      input.referralStatus || 'none',
      input.lastContactedAt || null,
      input.notes || null,
      ts,
      ts
    );
    if (input.applicationId) {
      logActivity('application', input.applicationId, 'contact', `Added contact: ${input.name} (${input.relationship || 'recruiter'})`);
    }
    return getContactById(id);
  }

  function updateContact(id, patch) {
    const existing = getContactById(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    const ts = nowIso();
    db.prepare(
      `UPDATE contacts SET
        application_id = ?, company = ?, name = ?, title = ?, email = ?,
        linkedin_url = ?, relationship = ?, referral_status = ?, last_contacted_at = ?,
        notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.applicationId || null,
      next.company || null,
      next.name,
      next.title || null,
      next.email || null,
      next.linkedinUrl || null,
      next.relationship,
      next.referralStatus,
      next.lastContactedAt || null,
      next.notes || null,
      ts,
      id
    );
    return getContactById(id);
  }

  function deleteContact(id) {
    return db.prepare('DELETE FROM contacts WHERE id = ?').run(id).changes > 0;
  }

  // Stats, Funnel, Stale alerts, Weekly goals
  function getStats() {
    const leads = listLeads();
    const apps = listApplications();
    const byStatus = VALID_APP_STATUSES.reduce((acc, s) => {
      acc[s] = 0;
      return acc;
    }, {});
    const bySource = {};
    let totalProb = 0;
    let scoredCount = 0;
    const nowMs = Date.now();
    const staleThresholdMs = 7 * 86400_000;
    const weekAgoMs = nowMs - 7 * 86400_000;
    let appliedThisWeek = 0;
    const staleApplications = [];
    const dueFollowUps = [];

    for (const a of apps) {
      byStatus[a.status] = (byStatus[a.status] || 0) + 1;
      const src = a.source || 'unspecified';
      bySource[src] = (bySource[src] || 0) + 1;
      if (typeof a.probability === 'number') {
        totalProb += a.probability;
        scoredCount += 1;
      }
      const appliedMs = Date.parse(a.dateApplied);
      if (!Number.isNaN(appliedMs) && appliedMs >= weekAgoMs) {
        appliedThisWeek += 1;
      }
      const lastActMs = Date.parse(a.lastActivityAt || a.dateApplied);
      if (ACTIVE_STATUSES.has(a.status) && a.status !== 'saved' && !Number.isNaN(lastActMs)) {
        const ageDays = Math.floor((nowMs - lastActMs) / 86400_000);
        if (nowMs - lastActMs >= staleThresholdMs) {
          staleApplications.push({ id: a.id, company: a.company, role: a.role, status: a.status, daysIdle: ageDays });
        }
      }
      if (a.followUpDate && ACTIVE_STATUSES.has(a.status)) {
        const followMs = Date.parse(a.followUpDate);
        if (!Number.isNaN(followMs) && followMs <= nowMs + 2 * 86400_000) {
          dueFollowUps.push({ id: a.id, company: a.company, role: a.role, followUpDate: a.followUpDate, status: a.status });
        }
      }
    }

    const totalApps = apps.length;
    const reachedScreening = byStatus.screening + byStatus.interviewing + byStatus.final + byStatus.offer;
    const reachedInterview = byStatus.interviewing + byStatus.final + byStatus.offer;
    const reachedOffer = byStatus.offer;
    const pct = (n) => (totalApps > 0 ? Math.round((n / totalApps) * 100) : 0);

    const goals = getMeta('weekly_goals', { applications: 10, networking: 5, prepHours: 5 });
    const recentContacts = listContacts().filter((c) => {
      const t = Date.parse(c.lastContactedAt || c.createdAt);
      return !Number.isNaN(t) && t >= weekAgoMs;
    }).length;

    const topOpportunities = apps
      .filter((a) => typeof a.probability === 'number')
      .sort((a, b) => b.probability - a.probability)
      .slice(0, 5)
      .map((a) => ({
        id: a.id,
        company: a.company,
        role: a.role,
        probability: a.probability,
        status: a.status,
      }));

    const upcomingInterviews = listInterviews({ upcomingOnly: true }).slice(0, 5);
    const totalVariants = db.prepare('SELECT COUNT(*) AS count FROM cv_variants').get().count;

    // Profile Readiness Score (0-100) from Master Profile + CV activity
    const master = getMasterProfile();
    const md = (master && master.data) || emptyProfile();
    const expBullets = (md.experience || []).flatMap((e) => e.highlights || []).filter(Boolean);
    const quantifiedExp = expBullets.filter((b) => /\d+%|\$\d+|\d+\+?|\d+x/i.test(b)).length;
    const profileChecks = [
      { key: 'contact', label: 'Contact basics (name, email, phone, location)', points: 15, earned: Math.round(([md.name, md.email, md.phone, md.location].filter(Boolean).length / 4) * 15) },
      { key: 'links', label: 'Online presence (website or LinkedIn/GitHub)', points: 10, earned: (md.website || (md.social_links || []).length) ? 10 : 0 },
      { key: 'summary', label: 'Strong professional summary (40+ chars)', points: 10, earned: (md.summary || '').trim().length >= 40 ? 10 : ((md.summary || '').trim().length > 0 ? 5 : 0) },
      { key: 'skills', label: 'Categorized skills (2+ groups)', points: 15, earned: (md.skills || []).length >= 2 ? 15 : ((md.skills || []).length === 1 ? 8 : 0) },
      { key: 'experience', label: 'Work experience with 3+ achievement bullets', points: 20, earned: (md.experience || []).length ? (expBullets.length >= 3 ? 20 : 12) : 0 },
      { key: 'metrics', label: 'Quantified impact metrics in bullets', points: 15, earned: quantifiedExp >= 2 ? 15 : (quantifiedExp === 1 ? 8 : 0) },
      { key: 'extras', label: 'Projects, education, certs, or custom sections', points: 10, earned: Math.min(10, (((md.projects || []).length ? 4 : 0) + ((md.education || []).length ? 3 : 0) + ((md.certifications || []).length ? 2 : 0) + ((md.custom_sections || []).length ? 2 : 0))) },
      { key: 'variants', label: 'Tailored CV variant generated', points: 5, earned: totalVariants > 0 ? 5 : 0 },
    ];
    const profileScoreValue = profileChecks.reduce((sum, c) => sum + c.earned, 0);
    const profileScore = {
      score: Math.min(100, profileScoreValue),
      label: profileScoreValue >= 85 ? 'Strong' : profileScoreValue >= 60 ? 'Good' : profileScoreValue >= 35 ? 'Needs Work' : 'Just Starting',
      checks: profileChecks,
    };

    return {
      totalLeads: leads.length,
      totalApplications: totalApps,
      totalVariants,
      profileScore,
      byStatus,
      bySource,
      averageProbability: scoredCount > 0 ? Math.round(totalProb / scoredCount) : null,
      funnel: {
        applied: totalApps,
        screening: reachedScreening,
        interviewing: reachedInterview,
        offer: reachedOffer,
        responseRatePct: pct(reachedScreening),
        interviewRatePct: pct(reachedInterview),
        offerRatePct: pct(reachedOffer),
      },
      staleApplications: staleApplications.sort((a, b) => b.daysIdle - a.daysIdle).slice(0, 10),
      dueFollowUps: dueFollowUps.slice(0, 10),
      upcomingInterviews,
      topOpportunities,
      weeklyProgress: {
        goals,
        appliedThisWeek,
        contactsThisWeek: recentContacts,
      },
    };
  }

  // Backup / Restore (v2 — complete snapshot of every user table & setting)
  function exportAll() {
    return {
      version: '3.1.0',
      schemaVersion: 2,
      exportedAt: nowIso(),
      profiles: listProfiles(),
      leads: listLeads(),
      applications: listApplications(),
      cvVariants: listVariants(),
      interviews: listInterviews(),
      contacts: listContacts(),
      autopsies: listAutopsies(),
      radarCompanies: listRadarCompanies(),
      radarJobs: listRadarJobs({ triageStatus: 'all' }),
      savedSearches: listSavedSearches(),
      portals: listPortals(),
      goals: getMeta('weekly_goals', { applications: 10, networking: 5, prepHours: 5 }),
      webhooksConfig: getMeta('webhooks_config', { url: '', events: ['interview', 'offer', 'status_change'] }),
      hiddenCompanies: getMeta('radar_hidden_companies', []),
      radarAlerts: getMeta('radar_alerts', []),
    };
  }

  function findDuplicateApplicationGroups() {
    const apps = listApplications();
    const groups = new Map();
    for (const a of apps) {
      const key = `${String(a.company || '').trim().toLowerCase()}||${String(a.role || '').trim().toLowerCase()}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    }
    return [...groups.values()]
      .filter((g) => g.length >= 2)
      .map((items) => ({ company: items[0].company, role: items[0].role, applications: items }));
  }

  function mergeApplications(keepId, mergeId) {
    if (!keepId || !mergeId || keepId === mergeId) {
      throw new Error('keepId and mergeId must be two distinct application IDs');
    }
    const keep = getApplicationById(keepId);
    const drop = getApplicationById(mergeId);
    if (!keep || !drop) return null;

    const mergedTags = [...new Set([...(keep.tags || []), ...(drop.tags || [])])];
    const combinedNotes = [keep.notes, drop.notes && drop.notes !== keep.notes ? `[Merged] ${drop.notes}` : '']
      .filter(Boolean)
      .join('\n\n') || null;
    const combinedCompanyNotes = [
      keep.companyNotes,
      drop.companyNotes && drop.companyNotes !== keep.companyNotes ? `[Merged] ${drop.companyNotes}` : '',
    ].filter(Boolean).join('\n\n') || null;

    db.exec('BEGIN TRANSACTION;');
    try {
      db.prepare('UPDATE interviews SET application_id = ? WHERE application_id = ?').run(keepId, mergeId);
      db.prepare('UPDATE contacts SET application_id = ? WHERE application_id = ?').run(keepId, mergeId);
      db.prepare('UPDATE cv_variants SET application_id = ? WHERE application_id = ?').run(keepId, mergeId);
      db.prepare('UPDATE interview_autopsies SET application_id = ? WHERE application_id = ?').run(keepId, mergeId);
      db.prepare("UPDATE activities SET entity_id = ? WHERE entity_type = 'application' AND entity_id = ?").run(keepId, mergeId);

      updateApplication(keepId, {
        url: keep.url || drop.url || null,
        source: keep.source || drop.source || null,
        location: keep.location || drop.location || null,
        workMode: keep.workMode || drop.workMode || null,
        salaryRange: keep.salaryRange || drop.salaryRange || null,
        jobDescription: keep.jobDescription || drop.jobDescription || null,
        followUpDate: keep.followUpDate || drop.followUpDate || null,
        linkedVariantId: keep.linkedVariantId || drop.linkedVariantId || null,
        notes: combinedNotes,
        companyNotes: combinedCompanyNotes,
        tags: mergedTags,
        minutesSpent: Math.max(Number(keep.minutesSpent) || 0, Number(drop.minutesSpent) || 0) || 20,
      });

      db.prepare('DELETE FROM applications WHERE id = ?').run(mergeId);
      logActivity('application', keepId, 'merged', `Merged duplicate application "${drop.role}" at ${drop.company}`);
      db.exec('COMMIT;');
      return getApplicationById(keepId);
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch { /* noop */ }
      throw err;
    }
  }

  function resetAllUserData() {
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        DELETE FROM interviews;
        DELETE FROM contacts;
        DELETE FROM cv_variants;
        DELETE FROM activities;
        DELETE FROM interview_autopsies;
        DELETE FROM applications;
        DELETE FROM leads;
        DELETE FROM profiles;
        DELETE FROM radar_jobs;
        DELETE FROM radar_companies;
        DELETE FROM saved_searches;
        DELETE FROM meta WHERE key IN ('weekly_goals', 'webhooks_config', 'radar_hidden_companies', 'radar_alerts', 'ai_daily_usage');
      `);
      db.exec('COMMIT;');
      return { ok: true };
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch { /* noop */ }
      throw err;
    }
  }

  function ping() {
    const row = db.prepare('SELECT 1 AS ok').get();
    return Boolean(row && row.ok === 1);
  }

  function validateBackupPayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Backup payload must be a JSON object');
    }
    const listKeys = [
      'profiles', 'leads', 'applications', 'cvVariants', 'interviews',
      'contacts', 'portals', 'autopsies', 'radarCompanies', 'radarJobs', 'savedSearches',
    ];
    for (const key of listKeys) {
      if (payload[key] !== undefined && !Array.isArray(payload[key])) {
        throw new Error(`Invalid backup: "${key}" must be an array`);
      }
    }
    const validPriorities = new Set(['low', 'medium', 'high']);
    if (Array.isArray(payload.leads)) {
      for (const l of payload.leads) {
        if (!l || typeof l !== 'object' || !l.company || !l.role) {
          throw new Error('Invalid backup lead: each lead requires company and role');
        }
        if (l.status !== undefined && !VALID_LEAD_STATUSES.includes(l.status)) {
          throw new Error(`Invalid backup lead status "${l.status}"`);
        }
        if (l.priority !== undefined && !validPriorities.has(l.priority)) {
          throw new Error(`Invalid backup lead priority "${l.priority}"`);
        }
      }
    }
    if (Array.isArray(payload.applications)) {
      for (const a of payload.applications) {
        if (!a || typeof a !== 'object' || !a.company || !a.role) {
          throw new Error('Invalid backup application: each application requires company and role');
        }
        if (a.status !== undefined && !VALID_APP_STATUSES.includes(a.status)) {
          throw new Error(`Invalid backup application status "${a.status}"`);
        }
        if (a.priority !== undefined && !validPriorities.has(a.priority)) {
          throw new Error(`Invalid backup application priority "${a.priority}"`);
        }
      }
    }
  }

  function globalSearch(rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return { applications: [], leads: [], radarJobs: [], contacts: [], variants: [], portals: [] };
    const like = `%${q}%`;
    return {
      applications: db.prepare("SELECT id, company, role, status, probability FROM applications WHERE LOWER(company) LIKE ? OR LOWER(role) LIKE ? ORDER BY last_activity_at DESC LIMIT 8").all(like, like),
      leads: db.prepare("SELECT id, company, role, status FROM leads WHERE LOWER(company) LIKE ? OR LOWER(role) LIKE ? ORDER BY date_found DESC LIMIT 6").all(like, like),
      radarJobs: db.prepare("SELECT id, company, role, fit_score AS fitScore, verdict, ats FROM radar_jobs WHERE LOWER(company) LIKE ? OR LOWER(role) LIKE ? ORDER BY fit_score DESC LIMIT 6").all(like, like),
      contacts: db.prepare("SELECT id, name, company, title, relationship FROM contacts WHERE LOWER(name) LIKE ? OR LOWER(COALESCE(company,'')) LIKE ? LIMIT 6").all(like, like),
      variants: db.prepare("SELECT id, name, theme, is_picked AS isPicked FROM cv_variants WHERE LOWER(name) LIKE ? OR LOWER(theme) LIKE ? ORDER BY updated_at DESC LIMIT 6").all(like, like),
      portals: db.prepare("SELECT id, name, category, base_url AS baseUrl FROM portals WHERE LOWER(name) LIKE ? OR LOWER(tags_json) LIKE ? LIMIT 6").all(like, like),
    };
  }

  function importAll(payload, { replace = false, dryRun = false } = {}) {
    validateBackupPayload(payload);
    const counts = {
      profiles: 0, leads: 0, applications: 0, cvVariants: 0, interviews: 0,
      contacts: 0, portals: 0, autopsies: 0, radarCompanies: 0, radarJobs: 0, savedSearches: 0,
    };
    if (dryRun) {
      for (const k of Object.keys(counts)) counts[k] = Array.isArray(payload[k]) ? payload[k].length : 0;
      return { dryRun: true, counts };
    }

    db.exec('BEGIN TRANSACTION;');
    try {
      if (replace) {
        db.exec('DELETE FROM interviews; DELETE FROM contacts; DELETE FROM cv_variants; DELETE FROM activities; DELETE FROM interview_autopsies; DELETE FROM applications; DELETE FROM leads; DELETE FROM profiles; DELETE FROM radar_jobs; DELETE FROM radar_companies; DELETE FROM saved_searches;');
      }

    if (Array.isArray(payload.profiles)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO profiles (id, label, is_master, data_json, raw_text, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of payload.profiles) {
        const ts = nowIso();
        stmt.run(p.id || randomUUID(), p.label || 'Imported Profile', p.isMaster ? 1 : 0, JSON.stringify(p.data || emptyProfile()), p.rawText || '', p.createdAt || ts, p.updatedAt || ts);
        counts.profiles += 1;
      }
      if (!db.prepare('SELECT id FROM profiles WHERE is_master = 1 LIMIT 1').get()) {
        const first = db.prepare('SELECT id FROM profiles LIMIT 1').get();
        if (first) db.prepare('UPDATE profiles SET is_master = 1 WHERE id = ?').run(first.id);
      }
    }

    if (Array.isArray(payload.leads)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO leads (
          id, company, role, url, source, location, work_mode, salary_range,
          priority, tags_json, notes, job_description, status, jd_analysis_json, date_found, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const l of payload.leads) {
        const ts = nowIso();
        stmt.run(
          l.id || randomUUID(), l.company, l.role, l.url || null, l.source || null,
          l.location || null, l.workMode || null, l.salaryRange || null,
          l.priority || 'medium', JSON.stringify(l.tags || []), l.notes || null,
          l.jobDescription || null, l.status || 'considering',
          l.jdAnalysis ? JSON.stringify(l.jdAnalysis) : null, l.dateFound || ts, l.updatedAt || ts
        );
        counts.leads += 1;
      }
    }

    if (Array.isArray(payload.applications)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO applications (
          id, lead_id, profile_id, linked_variant_id, company, role, url, source,
          location, work_mode, salary_range, priority, tags_json, notes, company_notes,
          job_description, status, follow_up_date, date_applied, last_activity_at,
          probability, score_breakdown_json, matched_keywords_json, missing_keywords_json,
          reasoning, scored_at, ai_provider, cover_letter, outreach_message,
          interview_prep_json, offer_details_json, minutes_spent, first_response_at,
          interview_reality_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const a of payload.applications) {
        const ts = nowIso();
        stmt.run(
          a.id || randomUUID(), a.leadId || null, a.profileId || null, a.linkedVariantId || null,
          a.company, a.role, a.url || null, a.source || null, a.location || null, a.workMode || null,
          a.salaryRange || null, a.priority || 'medium', JSON.stringify(a.tags || []),
          a.notes || null, a.companyNotes || null, a.jobDescription || null, a.status || 'applied',
          a.followUpDate || null, a.dateApplied || ts, a.lastActivityAt || ts,
          typeof a.probability === 'number' ? a.probability : null,
          a.scoreBreakdown ? JSON.stringify(a.scoreBreakdown) : null,
          JSON.stringify(a.matchedKeywords || []), JSON.stringify(a.missingKeywords || []),
          a.reasoning || null, a.scoredAt || null, a.aiProvider || null,
          a.coverLetter || null, a.outreachMessage || null,
          a.interviewPrep ? JSON.stringify(a.interviewPrep) : null,
          a.offerDetails ? JSON.stringify(a.offerDetails) : null,
          Number.isFinite(Number(a.minutesSpent)) ? Math.max(1, Math.round(Number(a.minutesSpent))) : 20,
          a.firstResponseAt || null,
          a.interviewReality ? JSON.stringify(a.interviewReality) : null,
          a.updatedAt || ts
        );
        counts.applications += 1;
      }
    }

    if (Array.isArray(payload.cvVariants)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO cv_variants (
          id, application_id, lead_id, source_profile_id, name, strategy, theme,
          page_size, accent_color, bold_matched_keywords, job_description, target_role,
          extra_skills_text, profile_json, ats_report_json, diff_warnings_json,
          ai_used, ai_notes, is_picked, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const v of payload.cvVariants) {
        const ts = nowIso();
        stmt.run(
          v.id || randomUUID(), v.applicationId || null, v.leadId || null, v.sourceProfileId || null,
          v.name || 'Imported CV', v.strategy || 'ats-balanced', v.theme || 'engineeringresumes',
          v.pageSize || 'us-letter', v.accentColor || '', v.boldMatchedKeywords ? 1 : 0,
          v.jobDescription || '', v.targetRole || '', v.extraSkillsText || '',
          JSON.stringify(v.profile || emptyProfile()), v.atsReport ? JSON.stringify(v.atsReport) : null,
          JSON.stringify(v.diffWarnings || []), v.aiUsed ? 1 : 0, v.aiNotes || '',
          v.isPicked ? 1 : 0, v.createdAt || ts, v.updatedAt || ts
        );
        counts.cvVariants += 1;
      }
    }

    if (Array.isArray(payload.interviews)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO interviews (
          id, application_id, round_name, round_type, scheduled_at, duration_min,
          interviewers, meeting_url, prep_notes, feedback_notes, outcome, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const i of payload.interviews) {
        const ts = nowIso();
        stmt.run(
          i.id || randomUUID(), i.applicationId, i.roundName || 'Interview',
          i.roundType || 'technical', i.scheduledAt || null, Number(i.durationMin) || 60,
          i.interviewers || null, i.meetingUrl || null, i.prepNotes || null,
          i.feedbackNotes || null, i.outcome || 'scheduled', i.createdAt || ts, i.updatedAt || ts
        );
        counts.interviews += 1;
      }
    }

    if (Array.isArray(payload.contacts)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO contacts (
          id, application_id, company, name, title, email, linkedin_url,
          relationship, referral_status, last_contacted_at, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const c of payload.contacts) {
        const ts = nowIso();
        stmt.run(
          c.id || randomUUID(), c.applicationId || null, c.company || null, c.name || 'Contact',
          c.title || null, c.email || null, c.linkedinUrl || null,
          c.relationship || 'recruiter', c.referralStatus || 'none',
          c.lastContactedAt || null, c.notes || null, c.createdAt || ts, c.updatedAt || ts
        );
        counts.contacts += 1;
      }
    }

    if (payload.goals && typeof payload.goals === 'object') {
      setMeta('weekly_goals', payload.goals);
    }
    if (payload.webhooksConfig && typeof payload.webhooksConfig === 'object') {
      setMeta('webhooks_config', payload.webhooksConfig);
    }
    if (Array.isArray(payload.hiddenCompanies)) {
      setMeta('radar_hidden_companies', payload.hiddenCompanies);
    }
    if (Array.isArray(payload.radarAlerts)) {
      setMeta('radar_alerts', payload.radarAlerts);
    }

    if (Array.isArray(payload.autopsies)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO interview_autopsies (
          id, application_id, company, question, topic, confidence,
          what_went_wrong, better_answer, mastered, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const x of payload.autopsies) {
        const ts = nowIso();
        stmt.run(
          x.id || randomUUID(), x.applicationId || null, x.company || null,
          x.question || '', x.topic || 'General',
          Math.max(1, Math.min(5, Number(x.confidence) || 2)),
          x.whatWentWrong || '', x.betterAnswer || '', x.mastered ? 1 : 0,
          x.createdAt || ts, x.updatedAt || ts
        );
        counts.autopsies += 1;
      }
    }

    if (Array.isArray(payload.radarCompanies)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO radar_companies (id, name, ats, slug, last_scanned_at, last_job_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const rc of payload.radarCompanies) {
        stmt.run(
          rc.id || randomUUID(), rc.name || rc.slug, rc.ats || 'greenhouse', rc.slug,
          rc.lastScannedAt || null, Number(rc.lastJobCount) || 0, rc.createdAt || nowIso()
        );
        counts.radarCompanies += 1;
      }
    }

    if (Array.isArray(payload.radarJobs)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO radar_jobs (
          id, external_id, ats, company_slug, company, role, location, work_mode,
          salary_range, department, url, published_at, age_days, job_description,
          fit_score, fit_rating, verdict, triage_status, is_open, last_checked_at, scanned_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const j of payload.radarJobs) {
        stmt.run(
          j.id || randomUUID(), j.externalId, j.ats || 'greenhouse', j.companySlug || '',
          j.company || '', j.role || '', j.location || null, j.workMode || null,
          j.salaryRange || null, j.department || null, j.url || '',
          j.publishedAt || null, typeof j.ageDays === 'number' ? j.ageDays : null,
          String(j.jobDescription || '').slice(0, 8000),
          Number(j.fitScore) || 0, Number(j.fitRating) || 1, j.verdict || 'review',
          j.triageStatus || 'new',
          j.isOpen === null || j.isOpen === undefined ? null : (j.isOpen ? 1 : 0),
          j.lastCheckedAt || null, j.scannedAt || nowIso()
        );
        counts.radarJobs += 1;
      }
    }

    if (Array.isArray(payload.savedSearches)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO saved_searches (id, name, query_text, role, location, work_mode, portals_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of payload.savedSearches) {
        stmt.run(
          s.id || randomUUID(), s.name || 'Saved Search', s.queryText || '',
          s.role || null, s.location || null, s.workMode || null,
          JSON.stringify(s.portals || []), s.createdAt || nowIso()
        );
        counts.savedSearches += 1;
      }
    }

    if (Array.isArray(payload.portals)) {
      const stmt = db.prepare(
        `INSERT OR REPLACE INTO portals (
          id, name, category, region, remote_friendly, base_url, search_url_template,
          description, tags_json, is_favorite, is_default, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const p of payload.portals) {
        const ts = nowIso();
        stmt.run(
          p.id || randomUUID(), p.name || 'Portal', p.category || 'custom',
          p.region || 'Global', p.remoteFriendly ? 1 : 0, p.baseUrl || '',
          p.searchUrlTemplate || p.baseUrl || '', p.description || '',
          JSON.stringify(p.tags || []), p.isFavorite ? 1 : 0, p.isDefault ? 1 : 0,
          p.createdAt || ts, p.updatedAt || ts
        );
        counts.portals += 1;
      }
    }

      db.exec('COMMIT;');
      return counts;
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch { /* noop */ }
      throw err;
    }
  }

  function hydratePortal(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      region: row.region,
      remoteFriendly: Boolean(row.remote_friendly),
      baseUrl: row.base_url,
      searchUrlTemplate: row.search_url_template,
      description: row.description || '',
      tags: safeJsonParse(row.tags_json, []),
      isFavorite: Boolean(row.is_favorite),
      isDefault: Boolean(row.is_default),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listPortals(filters = {}) {
    let sql = 'SELECT * FROM portals WHERE 1=1';
    const params = [];
    if (filters.category && filters.category !== 'all') {
      sql += ' AND category = ?';
      params.push(filters.category);
    }
    if (filters.region && filters.region !== 'all') {
      sql += ' AND LOWER(region) LIKE ?';
      params.push(`%${filters.region.toLowerCase()}%`);
    }
    if (filters.remoteOnly) {
      sql += ' AND remote_friendly = 1';
    }
    if (filters.favoritesOnly) {
      sql += ' AND is_favorite = 1';
    }
    if (filters.q) {
      sql += " AND (LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)";
      const like = `%${filters.q.toLowerCase()}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY is_favorite DESC, is_default DESC, LOWER(name) ASC';
    return db.prepare(sql).all(...params).map(hydratePortal);
  }

  function getPortalById(id) {
    return hydratePortal(db.prepare('SELECT * FROM portals WHERE id = ?').get(id));
  }

  function createPortal(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO portals (
        id, name, category, region, remote_friendly, base_url, search_url_template,
        description, tags_json, is_favorite, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      input.name,
      input.category || 'custom',
      input.region || 'Global',
      input.remoteFriendly === false ? 0 : 1,
      input.baseUrl,
      input.searchUrlTemplate || input.baseUrl,
      input.description || '',
      JSON.stringify(input.tags || []),
      input.isFavorite ? 1 : 0,
      ts,
      ts
    );
    return getPortalById(id);
  }

  function updatePortal(id, patch) {
    const existing = getPortalById(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    const ts = nowIso();
    db.prepare(
      `UPDATE portals SET
        name = ?, category = ?, region = ?, remote_friendly = ?, base_url = ?,
        search_url_template = ?, description = ?, tags_json = ?, is_favorite = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.name,
      next.category,
      next.region,
      next.remoteFriendly ? 1 : 0,
      next.baseUrl,
      next.searchUrlTemplate,
      next.description || '',
      JSON.stringify(next.tags || []),
      next.isFavorite ? 1 : 0,
      ts,
      id
    );
    return getPortalById(id);
  }

  function deletePortal(id) {
    return db.prepare('DELETE FROM portals WHERE id = ?').run(id).changes > 0;
  }

  function listSavedSearches() {
    return db
      .prepare('SELECT id, name, query_text AS queryText, role, location, work_mode AS workMode, portals_json AS portalsJson, created_at AS createdAt FROM saved_searches ORDER BY created_at DESC LIMIT 30')
      .all()
      .map((r) => ({ ...r, portals: safeJsonParse(r.portalsJson, []) }));
  }

  function createSavedSearch(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO saved_searches (id, name, query_text, role, location, work_mode, portals_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name || input.queryText.slice(0, 60),
      input.queryText,
      input.role || null,
      input.location || null,
      input.workMode || null,
      JSON.stringify(input.portals || []),
      ts
    );
    return listSavedSearches().find((s) => s.id === id);
  }

  function deleteSavedSearch(id) {
    return db.prepare('DELETE FROM saved_searches WHERE id = ?').run(id).changes > 0;
  }

  function hydrateAutopsy(row) {
    if (!row) return null;
    return {
      id: row.id,
      applicationId: row.application_id || null,
      company: row.company || null,
      question: row.question,
      topic: row.topic,
      confidence: row.confidence,
      whatWentWrong: row.what_went_wrong || '',
      betterAnswer: row.better_answer || '',
      mastered: Boolean(row.mastered),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listAutopsies(filters = {}) {
    let sql = 'SELECT * FROM interview_autopsies WHERE 1=1';
    const params = [];
    if (filters.applicationId) {
      sql += ' AND application_id = ?';
      params.push(filters.applicationId);
    }
    if (filters.openOnly) {
      sql += ' AND mastered = 0';
    }
    sql += ' ORDER BY mastered ASC, confidence ASC, updated_at DESC';
    return db.prepare(sql).all(...params).map(hydrateAutopsy);
  }

  function getAutopsyById(id) {
    return hydrateAutopsy(db.prepare('SELECT * FROM interview_autopsies WHERE id = ?').get(id));
  }

  function createAutopsy(input) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO interview_autopsies (
        id, application_id, company, question, topic, confidence,
        what_went_wrong, better_answer, mastered, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.applicationId || null,
      input.company || null,
      input.question,
      input.topic || 'General',
      Math.max(1, Math.min(5, Number(input.confidence) || 2)),
      input.whatWentWrong || '',
      input.betterAnswer || '',
      input.mastered ? 1 : 0,
      ts,
      ts
    );
    if (input.applicationId) {
      logActivity('application', input.applicationId, 'autopsy', `Logged interview autopsy on "${input.topic || 'General'}"`);
    }
    return getAutopsyById(id);
  }

  function updateAutopsy(id, patch) {
    const existing = getAutopsyById(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    const ts = nowIso();
    db.prepare(
      `UPDATE interview_autopsies SET
        question = ?, topic = ?, confidence = ?, what_went_wrong = ?,
        better_answer = ?, mastered = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      next.question,
      next.topic,
      Math.max(1, Math.min(5, Number(next.confidence) || 2)),
      next.whatWentWrong || '',
      next.betterAnswer || '',
      next.mastered ? 1 : 0,
      ts,
      id
    );
    return getAutopsyById(id);
  }

  function deleteAutopsy(id) {
    return db.prepare('DELETE FROM interview_autopsies WHERE id = ?').run(id).changes > 0;
  }

  // ATS Radar Companies & Scanned Jobs
  function listRadarCompanies() {
    return db
      .prepare('SELECT id, name, ats, slug, last_scanned_at AS lastScannedAt, last_job_count AS lastJobCount, created_at AS createdAt FROM radar_companies ORDER BY LOWER(name) ASC')
      .all();
  }

  function addRadarCompany({ name, ats, slug }) {
    const id = randomUUID();
    const ts = nowIso();
    db.prepare('INSERT INTO radar_companies (id, name, ats, slug, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      String(name).trim(),
      String(ats).toLowerCase().trim(),
      String(slug).toLowerCase().trim(),
      ts
    );
    return db.prepare('SELECT id, name, ats, slug, last_scanned_at AS lastScannedAt, last_job_count AS lastJobCount, created_at AS createdAt FROM radar_companies WHERE id = ?').get(id);
  }

  function markRadarCompanyScanned(id, jobCount) {
    db.prepare('UPDATE radar_companies SET last_scanned_at = ?, last_job_count = ? WHERE id = ?').run(nowIso(), Number(jobCount) || 0, id);
  }

  function deleteRadarCompany(id) {
    return db.prepare('DELETE FROM radar_companies WHERE id = ?').run(id).changes > 0;
  }

  function hydrateRadarJob(row) {
    if (!row) return null;
    return {
      id: row.id,
      externalId: row.external_id,
      ats: row.ats,
      companySlug: row.company_slug,
      company: row.company,
      role: row.role,
      location: row.location || null,
      workMode: row.work_mode || null,
      salaryRange: row.salary_range || null,
      department: row.department || null,
      url: row.url,
      publishedAt: row.published_at || null,
      ageDays: typeof row.age_days === 'number' ? row.age_days : null,
      jobDescription: row.job_description || '',
      fitScore: row.fit_score,
      fitRating: row.fit_rating,
      verdict: row.verdict,
      triageStatus: row.triage_status,
      isOpen: row.is_open === null || row.is_open === undefined ? null : Boolean(row.is_open),
      lastCheckedAt: row.last_checked_at || null,
      scannedAt: row.scanned_at,
    };
  }

  function upsertRadarJobs(jobs) {
    if (!Array.isArray(jobs) || !jobs.length) return 0;
    const ts = nowIso();
    let inserted = 0;
    const check = db.prepare('SELECT id FROM radar_jobs WHERE external_id = ?');
    const ins = db.prepare(
      `INSERT INTO radar_jobs (
        id, external_id, ats, company_slug, company, role, location, work_mode,
        salary_range, department, url, published_at, age_days, job_description,
        fit_score, fit_rating, verdict, triage_status, scanned_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`
    );
    const upd = db.prepare(
      `UPDATE radar_jobs SET
        role = ?, location = ?, work_mode = ?, salary_range = ?, department = ?,
        url = ?, published_at = ?, age_days = ?, job_description = ?,
        fit_score = ?, fit_rating = ?, verdict = ?, scanned_at = ?
       WHERE external_id = ?`
    );
    db.exec('BEGIN TRANSACTION;');
    try {
      for (const j of jobs) {
        const cappedJd = String(j.jobDescription || '').slice(0, 8000);
        const existing = check.get(j.externalId);
        if (existing) {
          upd.run(
            j.role, j.location || null, j.workMode || null, j.salaryRange || null, j.department || null,
            j.url, j.publishedAt || null, typeof j.ageDays === 'number' ? j.ageDays : null, cappedJd,
            j.fitScore, j.fitRating, j.verdict, ts, j.externalId
          );
        } else {
          ins.run(
            randomUUID(), j.externalId, j.ats, j.companySlug, j.company, j.role,
            j.location || null, j.workMode || null, j.salaryRange || null, j.department || null,
            j.url, j.publishedAt || null, typeof j.ageDays === 'number' ? j.ageDays : null, cappedJd,
            j.fitScore, j.fitRating, j.verdict, ts
          );
          inserted += 1;
        }
      }
      db.exec('COMMIT;');
      return inserted;
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch { /* noop */ }
      throw err;
    }
  }

  function listRadarJobs(filters = {}) {
    let sql = 'SELECT * FROM radar_jobs WHERE 1=1';
    const params = [];
    if (filters.triageStatus && filters.triageStatus !== 'all') {
      sql += ' AND triage_status = ?';
      params.push(filters.triageStatus);
    } else if (!filters.triageStatus) {
      sql += " AND triage_status != 'skipped'";
    }
    if (filters.verdict && filters.verdict !== 'all') {
      sql += ' AND verdict = ?';
      params.push(filters.verdict);
    }
    if (filters.workMode && filters.workMode !== 'all') {
      sql += ' AND work_mode = ?';
      params.push(filters.workMode);
    }
    if (filters.ats && filters.ats !== 'all') {
      sql += ' AND ats = ?';
      params.push(filters.ats);
    }
    if (typeof filters.minScore === 'number' && filters.minScore > 0) {
      sql += ' AND fit_score >= ?';
      params.push(filters.minScore);
    }
    if (typeof filters.maxAgeDays === 'number' && filters.maxAgeDays > 0) {
      sql += ' AND (age_days IS NULL OR age_days <= ?)';
      params.push(filters.maxAgeDays);
    }
    if (filters.q) {
      sql += " AND (LOWER(role) LIKE ? OR LOWER(company) LIKE ? OR LOWER(COALESCE(location, '')) LIKE ? OR LOWER(COALESCE(department, '')) LIKE ?)";
      const like = `%${filters.q.toLowerCase()}%`;
      params.push(like, like, like, like);
    }
    const sortMap = {
      fit_desc: 'fit_score DESC, COALESCE(age_days, 999) ASC',
      newest: 'COALESCE(age_days, 999) ASC, fit_score DESC',
      company: 'LOWER(company) ASC, fit_score DESC',
    };
    sql += ` ORDER BY ${sortMap[filters.sort] || sortMap.fit_desc} LIMIT 200`;
    return db.prepare(sql).all(...params).map(hydrateRadarJob);
  }

  function getRadarJobById(id) {
    return hydrateRadarJob(db.prepare('SELECT * FROM radar_jobs WHERE id = ?').get(id));
  }

  function updateRadarJob(id, patch) {
    const existing = getRadarJobById(id);
    if (!existing) return null;
    const next = { ...existing, ...patch };
    db.prepare(
      'UPDATE radar_jobs SET triage_status = ?, is_open = ?, last_checked_at = ? WHERE id = ?'
    ).run(
      next.triageStatus,
      next.isOpen === null || next.isOpen === undefined ? null : (next.isOpen ? 1 : 0),
      next.lastCheckedAt || null,
      id
    );
    return getRadarJobById(id);
  }

  return {
    db,
    dbPath: resolved,
    close: () => db.close(),
    VALID_LEAD_STATUSES,
    VALID_APP_STATUSES,
    emptyProfile,
    getMeta,
    setMeta,
    logActivity,
    getActivities,
    getMasterProfile,
    listProfiles,
    getProfileById,
    saveMasterProfile,
    createProfile,
    updateProfile,
    deleteProfile,
    getLegacyResume,
    listLeads,
    getLeadById,
    findDuplicateLead,
    createLead,
    updateLead,
    deleteLead,
    listApplications,
    getApplicationById,
    findApplicationByLeadId,
    findDuplicateApplication,
    createApplication,
    updateApplication,
    deleteApplication,
    listVariants,
    getVariantById,
    createVariant,
    updateVariant,
    pickVariantForApplication,
    deleteVariant,
    listInterviews,
    getInterviewById,
    createInterview,
    updateInterview,
    deleteInterview,
    listContacts,
    getContactById,
    createContact,
    updateContact,
    deleteContact,
    listPortals,
    getPortalById,
    createPortal,
    updatePortal,
    deletePortal,
    listSavedSearches,
    createSavedSearch,
    deleteSavedSearch,
    listAutopsies,
    getAutopsyById,
    createAutopsy,
    updateAutopsy,
    deleteAutopsy,
    listRadarCompanies,
    addRadarCompany,
    markRadarCompanyScanned,
    deleteRadarCompany,
    upsertRadarJobs,
    listRadarJobs,
    getRadarJobById,
    updateRadarJob,
    findDuplicateApplicationGroups,
    mergeApplications,
    resetAllUserData,
    ping,
    globalSearch,
    getStats,
    exportAll,
    importAll,
  };
}

module.exports = {
  createDatabase,
  emptyProfile,
  VALID_LEAD_STATUSES,
  VALID_APP_STATUSES,
};
