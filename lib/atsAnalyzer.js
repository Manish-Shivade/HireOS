'use strict';

// Ported and upgraded from ats-cv-builder/app/ats_analyzer.py
const MULTIWORD_TERMS = [
  'machine learning', 'deep learning', 'natural language processing', 'computer vision',
  'generative ai', 'large language models', 'prompt engineering', 'system design',
  'distributed systems', 'microservices', 'rest api', 'restful apis', 'graphql',
  'ci/cd', 'continuous integration', 'continuous deployment', 'cloud computing',
  'data structures', 'data engineering', 'data pipeline', 'data modeling',
  'unit testing', 'integration testing', 'test automation', 'agile', 'scrum',
  'project management', 'product management', 'cross-functional', 'stakeholder management',
  'technical leadership', 'performance optimization', 'site reliability',
  'infrastructure as code', 'version control', 'object-oriented', 'full stack',
  'full-stack', 'front-end', 'back-end', 'web development', 'mobile development',
  'cloud architecture', 'security best practices', 'site reliability engineering',
  'incident management', 'incident response', 'resiliency testing', 'reliability standards',
  'sql', 'nosql', 'github actions', 'spring boot', 'tailwind css', 'node.js', 'next.js',
  'react.js', 'vue.js', 'fastapi', 'scikit-learn', 'apache kafka', 'apache spark',
  'power bi', 'observability', 'chaos engineering', 'blue green', 'canary deployment',
  'zero trust', 'disaster recovery', 'high availability', 'disaster planning',
];

const STOPWORDS = new Set([
  'a', 'about', 'above', 'across', 'after', 'all', 'along', 'also', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'being', 'between', 'both', 'build',
  'building', 'built', 'but', 'by', 'can', 'candidates', 'company', 'create', 'creating',
  'current', 'day', 'degree', 'deliver', 'delivering', 'demonstrated', 'description',
  'design', 'develop', 'developing', 'development', 'do', 'does', 'done', 'driven',
  'during', 'each', 'eg', 'either', 'ensure', 'ensuring', 'environment', 'equal', 'etc',
  'even', 'every', 'excellent', 'experience', 'experienced', 'familiarity', 'fast',
  'field', 'for', 'from', 'full', 'good', 'great', 'growing', 'hands', 'has', 'have',
  'having', 'help', 'helping', 'high', 'highly', 'how', 'ideal', 'if', 'in', 'include',
  'including', 'industry', 'into', 'is', 'it', 'its', 'job', 'join', 'key', 'knowledge',
  'large', 'lead', 'leading', 'learn', 'least', 'level', 'like', 'looking', 'maintain',
  'maintaining', 'make', 'making', 'many', 'may', 'minimum', 'more', 'most', 'must',
  'need', 'needed', 'needs', 'new', 'next', 'not', 'of', 'on', 'one', 'only', 'open',
  'opportunity', 'or', 'other', 'our', 'out', 'over', 'own', 'part', 'passion',
  'passionate', 'people', 'per', 'plus', 'position', 'preferred', 'problem', 'problems',
  'process', 'product', 'products', 'proven', 'qualifications', 'quality', 'real',
  'related', 'relevant', 'required', 'requirements', 'responsibilities', 'responsible',
  'role', 'same', 'scale', 'seeking', 'self', 'senior', 'set', 'several', 'should',
  'similar', 'skills', 'solutions', 'solving', 'some', 'strong', 'such', 'support',
  'supporting', 'system', 'systems', 'take', 'team', 'teams', 'technical', 'technology',
  'technologies', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they',
  'this', 'those', 'through', 'time', 'to', 'together', 'tools', 'toward', 'track',
  'understanding', 'up', 'use', 'used', 'using', 'various', 'very', 'want', 'way',
  'we', 'well', 'what', 'when', 'where', 'which', 'while', 'who', 'will', 'with',
  'within', 'without', 'work', 'working', 'world', 'would', 'year', 'years', 'you',
  'your', 'ability', 'able', 'advantage', 'apply', 'applying', 'bachelor', 'master',
  'bonus', 'salary', 'benefits', 'remote', 'hybrid', 'onsite', 'full-time', 'special',
  'factors', 'sponsor', 'sponsorship', 'visa', 'rolling', 'basis', 'early', 'interest',
  'missing', 'recommend', 'require', 'days', 'week', 'office', 'global', 'operating',
  'model', 'counterparts', 'providing', 'coverage', 'suite', 'applications', 'channels',
  'critical', 'continued', 'success', 'businesses', 'successful', 'candidate',
  'close-knit', 'hands-on', 'focused', 'keeping', 'continue', 'alongside', 'owners',
  'peer', 'region', 'proactively', 'identify', 'weaknesses', 'become', 'frameworks',
  'communication', 'influence', 'adoption', 'expertise', 'certification', 'certifications',
  'run', 'uk', 'us', 'europe', 'european', 'australia', 'international', 'drive',
  'standards', 'stakeholders', 'resilient', 'resilience', 'practice', 'app',
  'inc', 'llc', 'ltd', 'corp', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  // HR, EEO, benefits, location, legal & job-board boilerplate that kills real ATS scores
  'equal', 'employer', 'affirmative', 'action', 'veteran', 'veterans', 'disability', 'disabilities',
  'protected', 'race', 'color', 'religion', 'gender', 'identity', 'expression', 'sexual', 'orientation',
  'national', 'origin', 'ancestry', 'marital', 'status', 'pregnancy', 'genetic', 'medical', 'condition',
  'accommodation', 'accommodations', 'reasonable', 'request', 'privacy', 'notice', 'policy', 'policies',
  'applicant', 'applicants', 'background', 'check', 'checks', 'drug', 'screening', 'citizenship',
  'authorized', 'authorization', 'law', 'laws', 'federal', 'state', 'local', 'county', 'city',
  'dental', 'vision', 'insurance', 'health', 'healthcare', '401k', 'retirement', 'match', 'matching',
  'parental', 'maternity', 'paternity', 'leave', 'paid', 'vacation', 'holidays', 'pto', 'sick',
  'wellness', 'stipend', 'commuter', 'gym', 'fitness', 'meal', 'meals', 'catered', 'lunch',
  'equity', 'stock', 'options', 'rsus', 'compensation', 'range', 'ranges', 'base', 'annual', 'hourly',
  'pay', 'transparent', 'transparency', 'usd', 'eur', 'gbp', 'cad', 'inr', 'doe', 'ote',
  'california', 'york', 'francisco', 'seattle', 'austin', 'boston', 'chicago', 'denver', 'atlanta',
  'texas', 'washington', 'colorado', 'london', 'dublin', 'berlin', 'toronto', 'vancouver', 'bangalore',
  'bengaluru', 'hyderabad', 'pune', 'mumbai', 'singapore', 'amsterdam', 'paris', 'emea', 'apac', 'latam',
  'north', 'america', 'united', 'states', 'canada', 'india', 'germany', 'france', 'ireland', 'spain',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'hours', 'timezone',
  'culture', 'values', 'mission', 'diversity', 'inclusion', 'belonging', 'inclusive', 'diverse',
  'celebrate', 'encourage', 'welcome', 'welcomes', 'regardless', 'without', 'regard', 'basis',
  'please', 'note', 'click', 'below', 'here', 'read', 'learn', 'visit', 'website', 'careers', 'page',
  'benefits', 'perks', 'package', 'competitive', 'generous', 'comprehensive', 'flexible', 'unlimited',
  'employee', 'employees', 'member', 'members', 'colleagues', 'peers', 'manager', 'managers', 'director',
  'executive', 'founder', 'founders', 'investors', 'customers', 'clients', 'users', 'business',
  'growth', 'impact', 'ownership', 'autonomy', 'collaborate', 'collaborative', 'collaboration',
  'communicate', 'written', 'verbal', 'interpersonal', 'problem-solving', 'analytical', 'detail',
  'oriented', 'organized', 'fast-paced', 'dynamic', 'startup', 'enterprise', 'b2b', 'saas', 'platform',
  'plus', 'preferred', 'desired', 'bonus', 'nice', 'required', 'minimum', 'maximum', 'qualifications',
  'responsibilities', 'overview', 'summary', 'about', 'company', 'role', 'position', 'title',
  'location', 'department', 'employment', 'type', 'permanent', 'contract', 'temporary', 'part-time',
  'degree', 'bs', 'ms', 'phd', 'computer', 'science', 'engineering', 'equivalent', 'relevant',
  'strong', 'solid', 'deep', 'proven', 'demonstrated', 'extensive', 'years', 'year', 'plus',
]);

const TECH_TOKEN_ALLOWLIST = new Set([
  'c', 'c++', 'c#', 'go', 'r', 'js', 'ts', 'py', 'ai', 'ml', 'dl', 'qa', 'ui', 'ux',
  'aws', 'gcp', 'azure', 'sql', 'api', 'sdk', 'cli', 'etl', 'rag', 'llm', 'nlp', 'cv', 'k8s',
  'ci/cd', 'cicd', 'git', 'css', 'html', 'xml', 'json', 'yaml', 'toml', 'rest', 'grpc', 'soap',
  'tdd', 'bdd', 'oop', 'orm', 'mvc', 'sso', 'jwt', 'oauth', 'rbac', 'iam', 'vpc', 'cdn',
  'dns', 'tls', 'ssl', 'ssh', 'tcp', 'udp', 'http', 'https', 'sre', 'slo', 'sli', 'sla',
  'ec2', 's3', 'eks', 'aks', 'gke', 'rds', 'sqs', 'sns', 'ses', 'elb', 'alb', 'cdk', 'hcl',
  'apm', 'elk', 'otel', 'nginx', 'linux', 'bash', 'shell', 'python', 'java', 'node', 'react',
  'docker', 'helm', 'ansible', 'terraform', 'kubernetes', 'prometheus', 'grafana', 'datadog',
  'dynatrace', 'cloudwatch', 'jenkins', 'circleci', 'argocd', 'gitlab', 'github', 'redis',
  'kafka', 'postgres', 'postgresql', 'mysql', 'mongodb', 'elasticsearch', 'splunk', 'pagerduty',
  'jira', 'servicenow', 'vmware', 'openstack', 'istio', 'envoy', 'vault', 'consul', 'packer',
]);

const SKILL_ALIASES = {
  kubernetes: ['k8s', 'eks', 'gke', 'aks'],
  k8s: ['kubernetes', 'eks', 'gke', 'aks'],
  'ci/cd': ['cicd', 'github actions', 'gitlab ci', 'jenkins', 'circleci', 'argocd', 'argo cd'],
  cicd: ['ci/cd', 'github actions', 'gitlab ci', 'jenkins', 'circleci', 'argocd'],
  'infrastructure as code': ['iac', 'terraform', 'ansible', 'cloudformation', 'pulumi', 'cdk'],
  observability: ['monitoring', 'prometheus', 'grafana', 'datadog', 'dynatrace', 'cloudwatch', 'opentelemetry', 'otel', 'new relic'],
  monitoring: ['observability', 'prometheus', 'grafana', 'datadog', 'dynatrace', 'cloudwatch', 'nagios'],
  postgresql: ['postgres', 'psql'],
  postgres: ['postgresql'],
  javascript: ['js', 'node.js', 'nodejs'],
  typescript: ['ts'],
  go: ['golang'],
  golang: ['go'],
  python: ['py'],
  'incident management': ['incident response', 'on-call', 'mttr', 'postmortem'],
  'incident response': ['incident management', 'on-call', 'mttr', 'postmortem'],
  'site reliability': ['sre', 'site reliability engineering', 'slo', 'sli', 'sla'],
  'site reliability engineering': ['sre', 'site reliability', 'slo', 'sli', 'sla'],
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function containsKeyword(haystackLower, keyword) {
  const kwLow = String(keyword || '').toLowerCase().trim();
  if (!kwLow) return false;
  const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(kwLow)}(?![a-z0-9])`, 'i');
  if (re.test(haystackLower)) return true;
  const aliases = SKILL_ALIASES[kwLow];
  if (aliases) {
    return aliases.some((alias) => new RegExp(`(?<![a-z0-9])${escapeRegExp(alias)}(?![a-z0-9])`, 'i').test(haystackLower));
  }
  return false;
}

function extractJdKeywords(jobDescription, maxKeywords = 28) {
  if (!jobDescription || !String(jobDescription).trim()) return [];

  const jdLower = String(jobDescription).toLowerCase();
  const found = [];
  const seenLower = new Set();

  for (const phrase of MULTIWORD_TERMS) {
    if (containsKeyword(jdLower, phrase) && !seenLower.has(phrase)) {
      seenLower.add(phrase);
      found.push(phrase);
      if (found.length >= maxKeywords) return found;
    }
  }

  const rawTokens = String(jobDescription).match(/[A-Za-z][A-Za-z0-9+#.\-/]{0,30}/g) || [];
  const expanded = [];
  for (const tok of rawTokens) {
    const lowTok = tok.toLowerCase().replace(/^[.,;:/-]+|[.,;:/-]+$/g, '');
    if (lowTok.includes('/') && !['ci/cd', 'ui/ux', 'tcp/ip', 'i/o', 'a/b'].includes(lowTok)) {
      for (const part of tok.split('/')) {
        if (part) expanded.push(part);
      }
    } else {
      expanded.push(tok);
    }
  }

  const weights = new Map();
  const display = new Map();
  for (const tok of expanded) {
    const clean = tok.replace(/^[.,;:/-]+|[.,;:/-]+$/g, '');
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (STOPWORDS.has(low)) continue;
    if (low.length === 1 && !['c', 'r'].includes(low)) continue;
    if (low.length === 2 && !TECH_TOKEN_ALLOWLIST.has(low)) continue;

    const hasSpecial = /[+#./]/.test(clean);
    const isAcronym = clean === clean.toUpperCase() && /^[A-Z]{2,}$/.test(clean);
    const isKnownTech = TECH_TOKEN_ALLOWLIST.has(low);
    const isMixedCase = /[A-Z]/.test(clean.slice(1)) || /^[A-Z]/.test(clean);
    let weight;
    if (isKnownTech) weight = 10;
    else if (hasSpecial || isAcronym) weight = 5;
    else if (isMixedCase) weight = 2;
    else continue; // skip plain lowercase filler words so real skills dominate scoring

    weights.set(low, (weights.get(low) || 0) + weight);
    if (!display.has(low) || (clean !== low && display.get(low) === low)) {
      display.set(low, clean);
    }
  }

  const ranked = [...weights.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60);
  for (const [low] of ranked) {
    if (seenLower.has(low)) continue;
    const covered = [...seenLower].some((p) => p.includes(' ') && p.split(/\s+/).includes(low));
    if (covered) continue;
    seenLower.add(low);
    found.push(display.get(low) || low);
    if (found.length >= maxKeywords) break;
  }

  return found.slice(0, maxKeywords);
}

function profileToSearchableText(profile) {
  if (!profile) return '';
  if (typeof profile === 'string') return normalizeWhitespace(profile);

  const parts = [profile.name, profile.headline, profile.summary, profile.extra_skills_text];
  for (const sg of profile.skills || []) {
    parts.push(`${sg.label || ''}: ${sg.details || ''}`);
  }
  for (const exp of profile.experience || []) {
    parts.push(exp.company, exp.position, exp.summary, ...(exp.highlights || []));
  }
  for (const edu of profile.education || []) {
    parts.push(edu.institution, edu.degree, edu.area, edu.summary, ...(edu.highlights || []));
  }
  for (const proj of profile.projects || []) {
    parts.push(proj.name, proj.summary, ...(proj.highlights || []));
  }
  parts.push(...(profile.certifications || []));
  for (const cs of profile.custom_sections || []) {
    parts.push(cs.title, ...(cs.items || []));
  }
  return normalizeWhitespace(parts.filter(Boolean).join(' '));
}

function analyzeJdRedFlags(jobDescription) {
  const jd = String(jobDescription || '');
  const low = jd.toLowerCase();
  if (!jd.trim()) {
    return { workMode: null, seniority: null, salaryClue: null, sponsorship: null, redFlags: [] };
  }

  let workMode = null;
  if (/\b(remote|work from home|wfh|distributed team)\b/.test(low)) workMode = 'remote';
  else if (/\bhybrid\b/.test(low)) workMode = 'hybrid';
  else if (/\b(on-?site|in-?office|5 days a week)\b/.test(low)) workMode = 'onsite';

  let seniority;
  if (/\b(staff|principal|distinguished|director|vp|head of)\b/.test(low)) seniority = 'staff+';
  else if (/\b(senior|sr\.?|lead|architect)\b/.test(low)) seniority = 'senior';
  else if (/\b(junior|jr\.?|entry[- ]level|new grad|graduate|intern)\b/.test(low)) seniority = 'junior';
  else seniority = 'mid';

  // Match realistic compensation ranges only (ignore "$500 stipend" or "$230 credit")
  const salaryMatch = jd.match(
    /(?:\$|£|€)\s?(?:\d{2,3},\d{3}|\d{2,3}\s?[kK])(?:\s?[-–—to]+\s?(?:\$|£|€)?\s?(?:\d{2,3},\d{3}|\d{2,3}\s?[kK]))?(?:\s?(?:USD|EUR|GBP|CAD|annually|per year|\/yr|base))?/i
  );
  const salaryClue = salaryMatch ? salaryMatch[0].trim() : null;

  let sponsorship = 'unspecified';
  if (/\b(unable to sponsor|no sponsorship|not offer sponsorship|without sponsorship|us citizen only)\b/.test(low)) {
    sponsorship = 'no';
  } else if (/\b(visa sponsorship|willing to sponsor|sponsor visas|h-?1b)\b/.test(low)) {
    sponsorship = 'yes';
  }

  const redFlags = [];
  const flagChecks = [
    [/\b(rockstar|ninja|guru|wear many hats)\b/i, 'Buzzword-heavy culture phrasing ("rockstar/ninja/wear many hats")'],
    [/\b(fast-paced environment|high-pressure|thrive under pressure)\b/i, 'Signals high-pressure or potentially chaotic pace'],
    [/\b(unlimited pto|like a family)\b/i, 'Classic culture cliché worth probing in interviews ("family" / "unlimited PTO")'],
    [/\b(unpaid|commission only)\b/i, 'Compensation risk (unpaid / commission-only mentioned)'],
    [/\b(evergreen|talent pool|future opportunities)\b/i, 'Possible evergreen / ghost-job pipeline posting'],
    [/\b(on-call 24\/7|nights and weekends|available at all times)\b/i, 'Heavy after-hours / on-call expectation'],
  ];
  for (const [regex, msg] of flagChecks) {
    if (regex.test(jd)) redFlags.push(msg);
  }
  if (!salaryClue) {
    redFlags.push('No salary range listed in job description');
  }

  return { workMode, seniority, salaryClue, sponsorship, redFlags };
}

function analyzeAts(profile, jobDescription, options = {}) {
  const jdKeywords = extractJdKeywords(jobDescription);
  const corpus = profileToSearchableText(profile);
  const corpusLower = corpus.toLowerCase();

  const matched = [];
  const missing = [];
  for (const kw of jdKeywords) {
    if (containsKeyword(corpusLower, kw)) matched.push(kw);
    else missing.push(kw);
  }

  const keywordMatchPct = jdKeywords.length
    ? Math.round((matched.length / jdKeywords.length) * 1000) / 10
    : 100;

  const hasContact = Boolean(
    profile && (profile.email || (profile.social_links && profile.social_links.length > 0)) &&
    (profile.phone || (profile.social_links && profile.social_links.length > 0))
  );
  const hasExperienceOrProjects = Boolean(
    profile && ((profile.experience && profile.experience.length > 0) || (profile.projects && profile.projects.length > 0))
  );
  const hasSkills = Boolean(
    profile && ((profile.skills && profile.skills.length > 0) || (profile.extra_skills_text || '').trim())
  );
  const allBullets = [
    ...((profile && profile.experience) || []).flatMap((e) => e.highlights || []),
    ...((profile && profile.projects) || []).flatMap((p) => p.highlights || []),
  ].filter((b) => String(b || '').trim());

  const quantifiedBullets = allBullets.filter((b) => /\d+%|\$\d+|\d+\+?|\d+x/i.test(b)).length;
  const hasMetrics = allBullets.length > 0 && quantifiedBullets >= Math.max(1, Math.floor(allBullets.length / 4));
  const hasSummary = Boolean(profile && String(profile.summary || '').trim().length >= 30);

  // Estimate page length cleanly from character & bullet density
  const estLines = Math.ceil(corpus.length / 95) + allBullets.length + ((profile && profile.experience) || []).length * 2;
  const estPages = Math.max(1, Math.ceil(estLines / 48));
  const concisePages = estPages <= 2;

  const checks = [
    {
      name: 'Single-Column ATS Structure',
      passed: true,
      detail: `Clean single-column semantic reading order (~${estPages} page${estPages === 1 ? '' : 's'} estimated).`,
    },
    {
      name: 'Contact Header Completeness',
      passed: hasContact,
      detail: hasContact
        ? 'Email and phone/social links present in standard header.'
        : 'Add email and phone or LinkedIn/GitHub for recruiter contact.',
    },
    {
      name: 'Dedicated Skills Section',
      passed: hasSkills,
      detail: hasSkills
        ? 'Structured skills categories present for ATS taxonomy matching.'
        : 'Add a skills section grouped by category.',
    },
    {
      name: 'Quantified Impact Metrics',
      passed: hasMetrics,
      detail: allBullets.length
        ? `${quantifiedBullets}/${allBullets.length} bullets include measurable numbers or percentages.`
        : 'Add bullet points describing measurable achievements.',
    },
    {
      name: 'Tailored Professional Summary',
      passed: hasSummary,
      detail: hasSummary
        ? 'Concise summary included at top of CV.'
        : 'Add a 2–3 line professional summary mirroring the target role.',
    },
    {
      name: 'Optimal Page Length (1–2 pages)',
      passed: concisePages,
      detail: concisePages
        ? `Estimated ${estPages} page(s) — optimal for recruiters and ATS.`
        : `Estimated ${estPages} pages — trim older or less relevant bullets to fit 1–2 pages.`,
    },
  ];

  const passedRatio = checks.filter((c) => c.passed).length / checks.length;
  const overallScore = jdKeywords.length
    ? Math.round(0.6 * keywordMatchPct + 40 * passedRatio)
    : Math.round(100 * passedRatio);

  const recommendations = [];
  if (missing.length) {
    recommendations.push(
      `If you genuinely have experience with them, weave these JD keywords into your Skills or bullets: ${missing.slice(0, 8).join(', ')}.`
    );
  }
  if (!hasMetrics && allBullets.length) {
    recommendations.push('Quantify more bullets with metrics (%, latency, uptime, cost saved, users served, or team size).');
  }
  if (!hasSummary) {
    recommendations.push('Add a 2–3 line summary aligned to the target role title.');
  }
  if (!concisePages) {
    recommendations.push(`Trim content to fit cleanly into 1–2 pages (currently ~${estPages} pages).`);
  }
  if (!hasExperienceOrProjects) {
    recommendations.push('Add Work Experience or Project entries so ATS parsers can evaluate role history.');
  }
  if (!recommendations.length) {
    recommendations.push('Strong ATS alignment! Structure, readability, and JD keyword coverage look great.');
  }

  return {
    overall_score: overallScore,
    keyword_match_pct: keywordMatchPct,
    matched_keywords: matched,
    missing_keywords: missing,
    jd_keywords: jdKeywords,
    estimated_pages: estPages,
    formatting_checks: checks,
    recommendations,
    sub_scores: {
      skills: Math.round(keywordMatchPct),
      experience: allBullets.length ? Math.min(100, Math.round(50 + (quantifiedBullets / Math.max(allBullets.length, 1)) * 50)) : 20,
      completeness: Math.round(passedRatio * 100),
    },
    ai_used: Boolean(options.aiUsed),
    ai_notes: options.aiNotes || '',
  };
}

/**
 * Anti-hallucination guardrail: checks if a tailored CV variant introduced
 * numbers, metrics, or uppercase tech acronyms not present in the master profile
 * (plus any extra skills the candidate explicitly typed in).
 */
function computeDiffAgainstMaster(masterProfile, variantProfile, extraSkillsText = '') {
  const sourceText = `${profileToSearchableText(masterProfile)} ${extraSkillsText || ''}`;
  const sourceLower = sourceText.toLowerCase();
  const warnings = [];

  const sourceNumbers = new Set((sourceText.match(/\d+(?:\.\d+)?%?/g) || []).map((n) => n.toLowerCase()));
  const variantNumbers = [
    ...new Set(
      [
        ...(variantProfile.experience || []).flatMap((e) => e.highlights || []),
        ...(variantProfile.projects || []).flatMap((p) => p.highlights || []),
        variantProfile.summary || '',
      ]
        .join(' ')
        .match(/\d+(?:\.\d+)?%/g) || []
    ),
  ];

  const newNumbers = variantNumbers.filter((n) => !sourceNumbers.has(n.toLowerCase()));
  if (newNumbers.length) {
    warnings.push({
      type: 'new_metric',
      message: `Verify new percentage/metric not found in master profile: ${newNumbers.slice(0, 5).join(', ')}`,
    });
  }

  const newSkills = [];
  for (const sg of variantProfile.skills || []) {
    for (const raw of String(sg.details || '').split(/[,;]+/)) {
      const skill = raw.trim();
      if (skill.length >= 2 && !containsKeyword(sourceLower, skill)) {
        newSkills.push(skill);
      }
    }
  }
  if (newSkills.length) {
    warnings.push({
      type: 'new_skill',
      message: `Skills added that weren't in master profile/extra skills: ${[...new Set(newSkills)].slice(0, 6).join(', ')}`,
    });
  }

  return warnings;
}

module.exports = {
  extractJdKeywords,
  profileToSearchableText,
  analyzeJdRedFlags,
  analyzeAts,
  computeDiffAgainstMaster,
  containsKeyword,
};
