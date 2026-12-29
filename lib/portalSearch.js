'use strict';

const { callLlm, detectProvider, extractJsonObject } = require('./ai');

function buildPortalSearchUrl(portal, { query = '', location = '', workMode = '' } = {}) {
  const fullQuery = [query, workMode === 'remote' && !/remote/i.test(query) ? 'remote' : '']
    .filter(Boolean)
    .join(' ')
    .trim();
  const slug = fullQuery.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'software-engineer';
  const loc = (location || (workMode === 'remote' ? 'Remote' : '')).trim();
  const template = portal.searchUrlTemplate || portal.baseUrl;

  return template
    .replace(/\{query\}/g, encodeURIComponent(fullQuery || 'software engineer'))
    .replace(/\{location\}/g, encodeURIComponent(loc))
    .replace(/\{slug\}/g, encodeURIComponent(slug));
}

function deterministicParseChatQuery(message, portals) {
  const raw = String(message || '').trim();
  const low = raw.toLowerCase();

  let workMode = null;
  if (/\b(remote|wfh|work from home|anywhere)\b/.test(low)) workMode = 'remote';
  else if (/\bhybrid\b/.test(low)) workMode = 'hybrid';
  else if (/\b(on-?site|in-?office)\b/.test(low)) workMode = 'onsite';

  let location = '';
  const locMatch = raw.match(/\bin\s+([A-Z][a-zA-Z\s.,-]{1,35}?)(?:\s+(?:with|paying|on|remote|hybrid|salary|\$|$))/);
  if (locMatch) location = locMatch[1].trim();
  else if (/\bindia\b/.test(low)) location = 'India';
  else if (/\b(usa|united states|us)\b/.test(low)) location = 'United States';
  else if (/\b(uk|london)\b/.test(low)) location = 'UK';
  else if (/\b(europe|eu|berlin|amsterdam)\b/.test(low)) location = 'Europe';
  else if (workMode === 'remote') location = 'Remote';

  const salaryMatch = raw.match(/(?:\$|£|€)\s?\d{2,3}k\+?/i);
  const salaryHint = salaryMatch ? salaryMatch[0] : null;

  const categories = [];
  if (/\b(startup|yc|equity|seed|series)\b/.test(low)) categories.push('startup');
  if (/\b(remote|async|global)\b/.test(low)) categories.push('remote');
  if (/\b(ats|direct|greenhouse|lever|ashby|workday|fresh|no ghost)\b/.test(low)) categories.push('ats');
  if (/\b(contract|c2c|freelance|dice)\b/.test(low)) categories.push('contract');
  if (/\b(india|naukri)\b/.test(low)) categories.push('regional');

  const mentionedPortals = portals.filter((p) => {
    const pName = p.name.toLowerCase();
    const firstWord = pName.split(/[\s(]/)[0];
    return firstWord.length >= 3 && low.includes(firstWord);
  });

  // Extract clean core job role query by stripping chat filler words
  let query = raw
    .replace(/\b(find|search|show|get|look for|looking for|give me|me|jobs?|roles?|openings?|positions?|on|at|with|paying|salary|over|above|around|remote|hybrid|onsite|in|for|please|from|best|portals?|sites?)\b/gi, ' ')
    .replace(/(?:\$|£|€)\s?\d{2,3}k\+?/gi, ' ')
    .replace(/\b(linkedin|indeed|glassdoor|wellfound|levels\.fyi|greenhouse|lever|ashby|workday|dice|remoteok|naukri|hiringcafe|ziprecruiter|monster|otta|yc|y combinator)\b/gi, ' ')
    .replace(/[,;!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (location && location !== 'Remote') {
    query = query.replace(new RegExp(`\\b${location.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '').trim();
  }
  if (!query) query = 'Software Engineer';

  let selectedPortals = mentionedPortals;
  if (!selectedPortals.length) {
    selectedPortals = portals.filter((p) => {
      if (categories.length && categories.includes(p.category)) return true;
      if (workMode === 'remote' && p.remoteFriendly && p.isFavorite) return true;
      return false;
    });
  }
  if (!selectedPortals.length) {
    selectedPortals = portals.filter((p) => p.isFavorite);
  }
  if (!selectedPortals.length) {
    selectedPortals = portals.slice(0, 6);
  }
  selectedPortals = selectedPortals.slice(0, 8);

  return {
    query,
    location,
    workMode,
    salaryHint,
    portalNames: selectedPortals.map((p) => p.name),
    selectedPortals,
    summary: `Searching for "${query}"${location ? ` in ${location}` : ''}${workMode ? ` (${workMode})` : ''}${salaryHint ? ` targeting ${salaryHint}` : ''} across ${selectedPortals.length} portal(s).`,
    aiUsed: false,
    provider: 'smart-parser',
  };
}

async function runPortalChatSearch(message, portals, { useAi = true } = {}) {
  const fallback = deterministicParseChatQuery(message, portals);
  const provider = detectProvider();

  let parsed = fallback;
  if (useAi && provider !== 'deterministic') {
    const portalList = portals.map((p) => `${p.name} [${p.category}, ${p.region}]`).join('; ');
    const prompt = `You are a job-search assistant. Parse the user's request into a clean search query and pick the best matching portals from the available list.
Available portals: ${portalList}

Respond with ONLY JSON:
{
  "query": "<concise job title + key skills for search box>",
  "location": "<city/country or Remote or empty string>",
  "workMode": "<remote|hybrid|onsite|null>",
  "salaryHint": "<e.g. $160k+ or null>",
  "portalNames": ["<exact portal names from available list, 3-8 items>"],
  "summary": "<1 concise helpful tip about this search>"
}

User request: ${String(message || '').slice(0, 500)}`;
    try {
      const { text, provider: usedProvider } = await callLlm(prompt, { provider, maxTokens: 400 });
      const data = extractJsonObject(text);
      const chosen = Array.isArray(data.portalNames)
        ? portals.filter((p) => data.portalNames.some((n) => p.name.toLowerCase() === String(n).toLowerCase()))
        : [];
      parsed = {
        query: String(data.query || fallback.query).trim(),
        location: String(data.location ?? fallback.location).trim(),
        workMode: ['remote', 'hybrid', 'onsite'].includes(data.workMode) ? data.workMode : fallback.workMode,
        salaryHint: data.salaryHint || fallback.salaryHint,
        selectedPortals: chosen.length ? chosen : fallback.selectedPortals,
        summary: String(data.summary || fallback.summary).trim(),
        aiUsed: true,
        provider: usedProvider,
      };
    } catch {
      parsed = fallback;
    }
  }

  const results = parsed.selectedPortals.map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    region: p.region,
    remoteFriendly: p.remoteFriendly,
    description: p.description,
    tags: p.tags,
    isFavorite: p.isFavorite,
    searchUrl: buildPortalSearchUrl(p, {
      query: parsed.query,
      location: parsed.location,
      workMode: parsed.workMode,
    }),
  }));

  return {
    query: parsed.query,
    location: parsed.location,
    workMode: parsed.workMode,
    salaryHint: parsed.salaryHint,
    summary: parsed.summary,
    aiUsed: parsed.aiUsed,
    provider: parsed.provider,
    results,
  };
}

module.exports = {
  buildPortalSearchUrl,
  runPortalChatSearch,
};
