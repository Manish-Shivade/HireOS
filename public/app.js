'use strict';

const state = {
  token: localStorage.getItem('hireos_token') || '',
  view: 'dashboard',
  pipeMode: 'kanban',
  calWeekOffset: 0,
  themes: [],
  strategies: [],
  applications: [],
  leads: [],
  selectedApps: new Set(),
  selectedLeads: new Set(),
  _gChordAt: 0,
  contacts: [],
  variants: [],
  portals: [],
  portalCategory: 'all',
  savedSearches: [],
  discMode: 'radar',
  radarCompanies: [],
  radarJobs: [],
  radarFilters: { q: '', verdict: 'all', workMode: 'all', ats: 'all', triageStatus: '', minScore: 0, maxAgeDays: 0, minSalary: 0, exclude: '', sort: 'fit_desc' },
  hiddenCompanies: [],
  activeRadarJobId: null,
  masterProfile: null,
  activeVariant: null,
  previewTimer: null,
};

const APP_STATUSES = ['saved', 'applied', 'screening', 'interviewing', 'final', 'offer', 'rejected', 'withdrawn', 'ghosted'];
const KANBAN_STATUSES = ['saved', 'applied', 'screening', 'interviewing', 'final', 'offer', 'rejected'];

function $(id) { return document.getElementById(id); }
function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function toast(msg, isErr = false, opts = null) {
  const el = $('toast');
  el.textContent = msg;
  if (opts && opts.actionLabel && typeof opts.onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = opts.actionLabel;
    btn.onclick = () => {
      el.classList.add('hidden');
      clearTimeout(toast._t);
      opts.onAction();
    };
    el.appendChild(btn);
  }
  el.style.background = isErr ? '#991b1b' : '#0f172a';
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), (opts && opts.duration) || 3200);
}

// Lightweight in-memory GET cache (15s TTL) + in-flight request deduplication
// Automatically cleared on any mutating request (POST/PUT/PATCH/DELETE)
const _apiCache = new Map();
const _apiInflight = new Map();
const API_CACHE_TTL_MS = 15_000;

async function api(path, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const isGet = method === 'GET' && !opts.noCache;
  if (!isGet && method !== 'GET') {
    _apiCache.clear();
  }
  if (isGet) {
    const hit = _apiCache.get(path);
    if (hit && Date.now() - hit.at < API_CACHE_TTL_MS) {
      return hit.data;
    }
    if (_apiInflight.has(path)) {
      return _apiInflight.get(path);
    }
  }

  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const reqPromise = (async () => {
    const res = await fetch(path, { ...opts, headers });
    if (res.status === 401) {
      $('authGate').classList.remove('hidden');
      throw new Error('Unauthorized');
    }
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    if (isGet) {
      _apiCache.set(path, { at: Date.now(), data });
      if (_apiCache.size > 60) {
        const oldest = _apiCache.keys().next().value;
        _apiCache.delete(oldest);
      }
    }
    return data;
  })();

  if (isGet) {
    _apiInflight.set(path, reqPromise);
    reqPromise.finally(() => _apiInflight.delete(path)).catch(() => {});
  }
  return reqPromise;
}

// Authenticated download/preview helper — never leaks HIREOS_TOKEN into URLs or logs
async function authFetchBlob(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  const res = await fetch(url, { ...opts, headers });
  if (res.status === 401) {
    $('authGate').classList.remove('hidden');
    throw new Error('Unauthorized');
  }
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const disp = res.headers.get('content-disposition') || '';
  const m = disp.match(/filename="?([^"]+)"?/i);
  return { blob: await res.blob(), filename: m ? m[1] : null };
}

async function authDownload(url, fallbackName, { openInTab = false, opts = {} } = {}) {
  try {
    const { blob, filename } = await authFetchBlob(url, opts);
    const objUrl = URL.createObjectURL(blob);
    if (openInTab) {
      window.open(objUrl, '_blank', 'noopener');
    } else {
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename || fallbackName || 'download';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
  } catch (e) {
    toast(e.message, true);
  }
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function scoreBadge(score) {
  if (typeof score !== 'number') return '<span class="badge">Unscored</span>';
  const cls = score >= 75 ? 'badge-green' : score >= 50 ? 'badge-amber' : 'badge-red';
  return `<span class="badge ${cls}">${score}%</span>`;
}

// ─── Navigation ──────────────────────────────────────────
function switchView(view) {
  state.view = view;
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.mobile-nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  if (view === 'dashboard') loadDashboard();
  if (view === 'insights') loadInsights();
  if (view === 'portals') loadPortals();
  if (view === 'pipeline') loadPipeline();
  if (view === 'leads') loadLeads();
  if (view === 'studio') loadStudio();
  if (view === 'contacts') loadContacts();
  if (view === 'settings') loadSettings();
}

// ─── Job Search Portals & Chat Search ────────────────────
const PORTAL_CATEGORIES = [
  ['all', 'All'],
  ['favorites', '★ Favorites'],
  ['general', 'General'],
  ['tech', 'Tech'],
  ['startup', 'Startups'],
  ['ats', 'ATS Direct'],
  ['remote', 'Remote'],
  ['contract', 'Contract'],
  ['regional', 'Regional'],
  ['custom', 'Custom'],
];

async function loadPortals() {
  if (!$('portalCategoryPills').dataset.init) {
    $('portalCategoryPills').dataset.init = '1';
    $('portalCategoryPills').innerHTML = PORTAL_CATEGORIES.map(([id, label]) =>
      `<button type="button" class="cat-pill ${id === 'all' ? 'active' : ''}" data-pcat="${id}">${label}</button>`
    ).join('');
    $('portalCategoryPills').querySelectorAll('[data-pcat]').forEach((b) => {
      b.onclick = () => {
        state.portalCategory = b.dataset.pcat;
        $('portalCategoryPills').querySelectorAll('[data-pcat]').forEach((x) => x.classList.toggle('active', x.dataset.pcat === state.portalCategory));
        loadPortals();
      };
    });
  }

  const params = new URLSearchParams();
  if (state.portalCategory === 'favorites') params.set('favoritesOnly', 'true');
  else if (state.portalCategory !== 'all') params.set('category', state.portalCategory);
  const region = $('portalRegionFilter').value;
  if (region && region !== 'all') params.set('region', region);
  if ($('portalRemoteOnly').checked) params.set('remoteOnly', 'true');
  const filterText = $('portalFilterText').value.trim();
  if (filterText) params.set('q', filterText);
  const q = $('portalRoleQuery').value.trim();
  const loc = $('portalLocQuery').value.trim();
  if (q) params.set('query', q);
  if (loc) params.set('location', loc);

  const [pRes, sRes] = await Promise.all([
    api(`/api/portals?${params}`),
    api('/api/saved-searches'),
  ]);
  loadRadar();
  state.portals = pRes.portals;
  state.savedSearches = sRes.searches;

  $('portalCount').textContent = state.portals.length;
  $('portalsGrid').innerHTML = state.portals.length
    ? state.portals.map((p) => `
      <div class="portal-card ${p.isFavorite ? 'fav' : ''}">
        <div class="portal-head">
          <div>
            <strong>${esc(p.name)}</strong><br>
            <span class="badge badge-blue">${esc(p.category)}</span>
            <span class="badge">${esc(p.region)}</span>
            ${p.remoteFriendly ? '<span class="badge badge-green">Remote</span>' : ''}
          </div>
          <button type="button" class="star-btn ${p.isFavorite ? 'active' : ''}" data-fav-portal="${p.id}" title="Toggle favorite">★</button>
        </div>
        <p class="hint" style="margin:2px 0;">${esc(p.description || '')}</p>
        ${p.tags?.length ? `<div class="kw-chips">${p.tags.map((t) => `<span class="kw">${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="btn-row" style="margin-top:auto;padding-top:6px;">
          <a class="btn btn-sm btn-primary" href="${esc(p.searchUrl || p.baseUrl)}" target="_blank" rel="noopener">${q || loc ? 'Search Portal ↗' : 'Open ↗'}</a>
          <button type="button" class="btn btn-sm btn-secondary" data-edit-portal="${p.id}">Edit</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-portal="${p.id}">×</button>
        </div>
      </div>`).join('')
    : '<p class="empty-state">No portals match these filters. Clear filters or click <strong>+ Add Portal</strong>.</p>';

  $('portalsGrid').querySelectorAll('[data-fav-portal]').forEach((b) => {
    b.onclick = async () => {
      const p = state.portals.find((x) => x.id === b.dataset.favPortal);
      if (!p) return;
      await api(`/api/portals/${p.id}`, { method: 'PATCH', body: JSON.stringify({ isFavorite: !p.isFavorite }) });
      loadPortals();
    };
  });
  $('portalsGrid').querySelectorAll('[data-edit-portal]').forEach((b) => {
    b.onclick = () => {
      const p = state.portals.find((x) => x.id === b.dataset.editPortal);
      if (p) openPortalModal(p);
    };
  });
  $('portalsGrid').querySelectorAll('[data-del-portal]').forEach((b) => {
    b.onclick = async () => {
      await api(`/api/portals/${b.dataset.delPortal}`, { method: 'DELETE' });
      toast('Portal removed');
      loadPortals();
    };
  });

  $('savedSearchesBox').innerHTML = state.savedSearches.length
    ? `<div class="hint" style="margin-bottom:4px;"><strong>Saved searches:</strong></div><div class="kw-chips">${state.savedSearches.map((s) => `<button type="button" class="chip-btn" data-run-saved="${s.id}">${esc(s.name)}</button>`).join('')}</div>`
    : '';
  $('savedSearchesBox').querySelectorAll('[data-run-saved]').forEach((b) => {
    b.onclick = () => {
      const s = state.savedSearches.find((x) => x.id === b.dataset.runSaved);
      if (!s) return;
      $('portalChatInput').value = s.queryText;
      runPortalChat();
    };
  });
}

// ─── Hiring.cafe-Style Live Target-Company ATS Radar ─────
function avatarColor(name) {
  const palette = ['#2563eb', '#059669', '#7c3aed', '#d97706', '#dc2626', '#0891b2', '#4f46e5', '#be185d'];
  let hash = 0;
  for (const ch of String(name || 'H')) hash = ((hash << 5) - hash) + ch.charCodeAt(0);
  return palette[Math.abs(hash) % palette.length];
}

function companyInitials(name) {
  return String(name || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('hireos_theme', t);
  const btn = $('btnThemeToggle');
  if (btn) btn.textContent = t === 'dark' ? '☀ Light' : '☾ Dark';
}

function updateRadarFilterBadge() {
  const f = state.radarFilters;
  const active = [];
  if (f.verdict !== 'all') active.push(`Verdict: ${f.verdict}`);
  if (f.workMode !== 'all') active.push(`Mode: ${f.workMode}`);
  if (f.ats !== 'all') active.push(`ATS: ${f.ats}`);
  if (f.triageStatus) active.push(`Status: ${f.triageStatus}`);
  if (f.minScore > 0) active.push(`Fit ≥ ${f.minScore}%`);
  if (f.maxAgeDays > 0) active.push(`≤ ${f.maxAgeDays}d`);
  if (f.minSalary > 0) active.push(`≥ $${f.minSalary}k`);
  if (f.exclude) active.push(`Exclude: ${f.exclude}`);
  if ((state.hiddenCompanies || []).length) active.push(`${state.hiddenCompanies.length} hidden co.`);

  const badge = $('radarFilterBadge');
  badge.textContent = active.length;
  badge.classList.toggle('hidden', active.length === 0);

  const strip = $('radarActivePills');
  if (active.length) {
    strip.classList.remove('hidden');
    strip.innerHTML = active.map((a) => `<span class="badge badge-blue">${esc(a)}</span>`).join('');
  } else {
    strip.classList.add('hidden');
    strip.innerHTML = '';
  }
}

async function loadRadar() {
  const f = state.radarFilters;
  const params = new URLSearchParams();
  if (f.q) params.set('q', f.q);
  if (f.verdict !== 'all') params.set('verdict', f.verdict);
  if (f.workMode !== 'all') params.set('workMode', f.workMode);
  if (f.ats !== 'all') params.set('ats', f.ats);
  if (f.triageStatus) params.set('triageStatus', f.triageStatus);
  if (f.minScore > 0) params.set('minScore', String(f.minScore));
  if (f.maxAgeDays > 0) params.set('maxAgeDays', String(f.maxAgeDays));
  if (f.minSalary > 0) params.set('minSalary', String(f.minSalary));
  if (f.exclude) params.set('exclude', f.exclude);
  params.set('sort', f.sort || 'fit_desc');

  const [cRes, jRes, hRes, aRes] = await Promise.all([
    api('/api/radar/companies'),
    api(`/api/radar/jobs?${params}`),
    api('/api/radar/hidden'),
    api('/api/radar/alerts'),
  ]);
  state.radarCompanies = cRes.companies;
  state.radarJobs = jRes.jobs;
  state.hiddenCompanies = hRes.companies || [];
  state.radarAlerts = aRes.alerts || [];
  $('radarCompCount').textContent = state.radarCompanies.length;
  renderHiddenCompanies();
  renderRadarAlerts();
  updateRadarFilterBadge();

  const countEl = $('radarJobsCount');
  countEl.innerHTML = state.radarJobs.length
    ? `Showing <strong>${state.radarJobs.length}</strong> live posting(s) across <strong>${state.radarCompanies.length}</strong> target companies`
    : 'No scanned jobs match yet — click <strong>Scan Open Roles</strong> to fetch live Greenhouse, Lever &amp; Ashby boards.';

  const grid = $('radarJobsGrid');
  if (!state.radarJobs.length) {
    grid.innerHTML = '';
    if ($('radarReaderPane')) {
      $('radarReaderPane').innerHTML = '<p class="empty-state">No matching jobs. Adjust filters or click <strong>Scan Open Roles</strong>.</p>';
    }
    return;
  }
  if (!state.activeRadarJobId || !state.radarJobs.some((x) => x.id === state.activeRadarJobId)) {
    state.activeRadarJobId = state.radarJobs[0].id;
  }
  grid.innerHTML = state.radarJobs.map((j) => {
    const vCls = j.verdict === 'apply' ? 'badge-green' : j.verdict === 'skip' ? 'badge-red' : 'badge-amber';
    const ageLabel = j.ageDays === null ? '' : (j.ageDays === 0 ? 'Today' : `${j.ageDays}d ago`);
    const openBadge = j.isOpen === true ? '<span class="badge badge-green">Live</span>' : j.isOpen === false ? '<span class="badge badge-red">Closed</span>' : '';
    const isSel = j.id === state.activeRadarJobId;
    return `<article class="job-card verdict-${esc(j.verdict)}${isSel ? ' selected' : ''}" data-select-rj="${j.id}" style="cursor:pointer;">
      <div class="job-card-head">
        <div class="company-avatar" style="background:${avatarColor(j.company)};">${esc(companyInitials(j.company))}</div>
        <div style="min-width:0;flex:1;">
          <h4 class="job-card-title">${esc(j.role)}</h4>
          <div class="job-card-sub">${esc(j.company)}${j.location ? ` · ${esc(j.location)}` : ''}</div>
        </div>
        <div class="job-fit-pill">
          <div class="fit-big" style="color:var(${j.verdict === 'apply' ? '--green' : j.verdict === 'skip' ? '--red' : '--amber'});">${j.fitScore}%</div>
          <div class="fit-sub">${'★'.repeat(j.fitRating)}${'☆'.repeat(5 - j.fitRating)}</div>
        </div>
      </div>
      <div class="job-pills">
        <span class="badge ${vCls}">${esc(j.verdict.toUpperCase())}</span>
        ${j.workMode ? `<span class="badge badge-blue">${esc(j.workMode)}</span>` : ''}
        ${cleanSalaryLabel(j.salaryRange) ? `<span class="badge badge-green">${esc(cleanSalaryLabel(j.salaryRange))}</span>` : ''}
        ${ageLabel ? `<span class="badge">${esc(ageLabel)}</span>` : ''}
        <span class="badge">${esc(j.ats)}</span>
        ${openBadge}
      </div>
    </article>`;
  }).join('');

  grid.querySelectorAll('[data-select-rj]').forEach((card) => {
    card.onclick = () => {
      state.activeRadarJobId = card.dataset.selectRj;
      grid.querySelectorAll('.job-card').forEach((c) => c.classList.toggle('selected', c.dataset.selectRj === state.activeRadarJobId));
      renderRadarReader(state.radarJobs.find((x) => x.id === state.activeRadarJobId));
    };
  });
  renderRadarReader(state.radarJobs.find((x) => x.id === state.activeRadarJobId));
}

function renderHiddenCompanies() {
  const box = $('rfHiddenCompanies');
  if (!box) return;
  if (!state.hiddenCompanies.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = `<label>Hidden Companies (${state.hiddenCompanies.length})</label>
    <div class="skill-chips">${state.hiddenCompanies.map((c) =>
      `<span class="skill-chip">${esc(c)} <button type="button" aria-label="Unhide ${esc(c)}" data-unhide-co="${esc(c)}">&times;</button></span>`
    ).join('')}</div>`;
  box.querySelectorAll('[data-unhide-co]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/radar/hidden/${encodeURIComponent(btn.dataset.unhideCo)}`, { method: 'DELETE' });
      toast(`Unhid ${btn.dataset.unhideCo}`);
      loadRadar();
    };
  });
}

function cleanSalaryLabel(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  // Hide bogus tiny stipend captures like "$500" or "$230" that leaked from old scans
  if (/^[$£€]\s?\d{1,3}$/.test(s)) return '';
  return s;
}

function decodeEntitiesClient(str) {
  const txt = document.createElement('textarea');
  txt.innerHTML = String(str || '');
  return txt.value;
}

const JD_HEADING_RE = /^(?:about(?:\s+(?:us|the\s+role|the\s+team|the\s+company|you|[a-z0-9&.'-]{2,28}))?|what\s+(?:you|we)(?:'ll|’ll|'re|’re|\s+will|\s+are)?\s+(?:do|own|bring|need|build|get|offer|value|looking\s+for|expect)|what\s+makes\s+you.*|key\s+(?:responsibilities|qualifications|requirements|skills)|core\s+(?:responsibilities|skills)|day[- ]to[- ]day|responsibilities|requirements|required(?:\s+qualifications|\s+skills)?|(?:minimum|basic|desired|additional|preferred)\s+(?:qualifications|requirements|skills)|qualifications|nice\s+to\s+have|bonus(?:\s+points)?|who\s+(?:you|we)\s+are|benefits(?:\s+&\s+perks)?|perks(?:\s+&\s+benefits)?|compensation(?:\s+&\s+benefits)?|salary(?:\s+range)?|available\s+locations?|location(?:s)?|application\s+deadline|how\s+(?:we\s+work|to\s+apply)|interview\s+process|hiring\s+process|next\s+steps|why\s+(?:join|us|[a-z0-9]{2,20})|the\s+(?:role|team|opportunity|job)|your\s+(?:impact|role|mission)|our\s+(?:mission|culture|values|stack|team|benefits|offer)|tech\s+stack|equal\s+opportunity(?:\s+employer)?|diversity\s+&\s+inclusion):?$/i;

function formatInlineMeta(text) {
  const safe = esc(text);
  // Highlight leading short metadata labels like "Application Deadline:", "Location:", "Salary:", "Reports to:"
  return safe.replace(
    /^((?:Application Deadline|Location|Locations|Salary|Compensation|Base Salary|Experience|Reports to|Team|Department|Work Mode|Schedule|Employment Type|Visa Sponsorship|Tech Stack):)(\s+)/i,
    '<strong class="jd-meta-label">$1</strong>$2'
  );
}

function formatJobDescriptionHtml(raw) {
  if (!raw) return '<span class="hint">No description snippet returned by the ATS board — click Open Original to read the full posting.</span>';
  // Decode HTML entities first so even already-saved Greenhouse double-escaped rows render cleanly!
  let s = String(raw);
  if (/&lt;|&gt;|&nbsp;|&amp;|<[a-z!/]/i.test(s)) {
    s = decodeEntitiesClient(decodeEntitiesClient(s));
    s = s
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, '\n\n##HEAD##$2\n')
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<(?:br|\/p|\/div|\/li|\/ul|\/ol)\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    s = decodeEntitiesClient(s);
  }
  s = s.replace(/\u00a0/g, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\r/g, '');
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);

  const out = [];
  let inList = false;
  const closeList = () => {
    if (inList) { out.push('</ul>'); inList = false; }
  };

  for (const rawLine of lines) {
    let line = rawLine;
    const forcedHeading = line.startsWith('##HEAD##');
    if (forcedHeading) line = line.replace(/^##HEAD##/, '').trim();
    if (!line || line === '•') continue;

    // Bullet item
    if (/^(?:•|-|\*)\s+/.test(line)) {
      const content = line.replace(/^(?:•|-|\*)\s+/, '');
      if (!inList) { out.push('<ul class="jd-list">'); inList = true; }
      out.push(`<li>${formatInlineMeta(content)}</li>`);
      continue;
    }

    closeList();

    const cleanHead = line.replace(/:$/, '').trim();
    const isShortTitle =
      cleanHead.length >= 4 &&
      cleanHead.length <= 44 &&
      !/[.!?,;]$/.test(cleanHead) &&
      JD_HEADING_RE.test(cleanHead);

    if (forcedHeading || isShortTitle) {
      out.push(`<h4 class="jd-heading">${esc(cleanHead)}</h4>`);
      continue;
    }

    out.push(`<p class="jd-para">${formatInlineMeta(line)}</p>`);
  }
  closeList();
  return out.join('\n');
}

function renderRadarReader(j) {
  const pane = $('radarReaderPane');
  if (!pane) return;
  if (!j) {
    pane.innerHTML = '<p class="empty-state">Select a job card to view full details.</p>';
    return;
  }
  const vCls = j.verdict === 'apply' ? 'badge-green' : j.verdict === 'skip' ? 'badge-red' : 'badge-amber';
  const ageLabel = j.ageDays === null ? '' : (j.ageDays === 0 ? 'Posted today' : `Posted ${j.ageDays}d ago`);
  const sal = cleanSalaryLabel(j.salaryRange);
  pane.innerHTML = `
    <div class="job-card-head" style="margin-bottom:10px;">
      <div class="company-avatar" style="background:${avatarColor(j.company)};width:44px;height:44px;font-size:15px;">${esc(companyInitials(j.company))}</div>
      <div style="min-width:0;flex:1;">
        <h3 style="margin:0;font-size:20px;letter-spacing:-0.015em;">${esc(j.role)}</h3>
        <div class="hint" style="margin:3px 0 0;font-size:13px;"><strong>${esc(j.company)}</strong>${j.location ? ` · ${esc(j.location)}` : ''}${j.department ? ` · ${esc(j.department)}` : ''}</div>
      </div>
      <div class="job-fit-pill">
        <div class="fit-big" style="font-size:22px;color:var(${j.verdict === 'apply' ? '--green' : j.verdict === 'skip' ? '--red' : '--amber'});">${j.fitScore}%</div>
        <div class="fit-sub">${'★'.repeat(j.fitRating)}${'☆'.repeat(5 - j.fitRating)}</div>
      </div>
    </div>
    <div class="job-pills" style="margin-bottom:12px;">
      <span class="badge ${vCls}">${esc(j.verdict.toUpperCase())}</span>
      ${j.workMode ? `<span class="badge badge-blue">${esc(j.workMode)}</span>` : ''}
      ${sal ? `<span class="badge badge-green">${esc(sal)}</span>` : ''}
      ${ageLabel ? `<span class="badge">${esc(ageLabel)}</span>` : ''}
      <span class="badge">${esc(j.ats)}</span>
      ${j.isOpen === true ? '<span class="badge badge-green">Live</span>' : j.isOpen === false ? '<span class="badge badge-red">Closed</span>' : ''}
    </div>
    <div class="btn-row" style="margin-bottom:10px;flex-wrap:wrap;">
      <button type="button" class="btn btn-sm btn-primary" id="rrTailor">Tailor CV in Studio</button>
      <button type="button" class="btn btn-sm btn-secondary" id="rrApply">Mark Applied</button>
      <button type="button" class="btn btn-sm btn-secondary" id="rrSave">${j.triageStatus === 'saved' ? 'Saved ★' : 'Save Lead'}</button>
      <a class="btn btn-sm btn-secondary" href="${esc(j.url)}" target="_blank" rel="noopener">Open Original ↗</a>
      <button type="button" class="btn btn-sm btn-ghost" id="rrCheck">Check Live</button>
      <button type="button" class="btn btn-sm btn-ghost" id="rrSkip">Skip</button>
      <button type="button" class="btn btn-sm btn-ghost" id="rrHide" title="Hide all jobs from ${esc(j.company)}">Hide Co.</button>
    </div>
    <div class="reader-jd">${formatJobDescriptionHtml(j.jobDescription)}</div>`;

  $('rrTailor').onclick = () => {
    switchView('studio'); switchStudioTab('generate');
    $('stJobUrl').value = j.url || '';
    $('stTargetRole').value = j.role || '';
    $('stJd').value = j.jobDescription || '';
    toast(`Loaded ${j.company} — ${j.role} into CV Studio!`);
  };
  $('rrApply').onclick = async () => {
    await api(`/api/radar/jobs/${j.id}/promote`, { method: 'POST', body: JSON.stringify({ action: 'apply' }) });
    toast('Promoted to Applied & auto-scored!');
    loadRadar();
  };
  $('rrSave').onclick = async () => {
    await api(`/api/radar/jobs/${j.id}/promote`, { method: 'POST', body: JSON.stringify({ action: 'lead' }) });
    toast('Saved to Leads!');
    loadRadar();
  };
  $('rrSkip').onclick = async () => {
    await api(`/api/radar/jobs/${j.id}`, { method: 'PATCH', body: JSON.stringify({ triageStatus: 'skipped' }) });
    toast(`Skipped ${j.role}`);
    loadRadar();
  };
  $('rrHide').onclick = async () => {
    await api('/api/radar/hidden', { method: 'POST', body: JSON.stringify({ company: j.company }) });
    toast(`Hidden all jobs from ${j.company} (unhide anytime in Filters)`);
    loadRadar();
  };
  $('rrCheck').onclick = async () => {
    $('rrCheck').textContent = 'Checking…';
    const res = await api(`/api/radar/jobs/${j.id}/check-open`, { method: 'POST' });
    toast(res.message, res.open === false);
    loadRadar();
  };
}

function renderRadarAlerts() {
  const box = $('rfAlertsBox');
  if (!box) return;
  const alerts = state.radarAlerts || [];
  if (!alerts.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = `<label>Saved Job Alerts (${alerts.length})</label>
    <div class="skill-chips">${alerts.map((a) =>
      `<span class="skill-chip" style="cursor:pointer;" data-apply-alert="${a.id}">${esc(a.name)} <small>(${a.matchCount})</small> <button type="button" aria-label="Delete alert ${esc(a.name)}" data-del-alert="${a.id}">&times;</button></span>`
    ).join('')}</div>`;
  box.querySelectorAll('[data-del-alert]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      await api(`/api/radar/alerts/${btn.dataset.delAlert}`, { method: 'DELETE' });
      toast('Alert deleted');
      loadRadar();
    };
  });
  box.querySelectorAll('[data-apply-alert]').forEach((chip) => {
    chip.onclick = () => {
      const a = alerts.find((x) => x.id === chip.dataset.applyAlert);
      if (!a) return;
      state.radarFilters.q = a.q || '';
      state.radarFilters.workMode = a.workMode || 'all';
      state.radarFilters.minScore = Number(a.minScore) || 0;
      state.radarFilters.minSalary = Number(a.minSalary) || 0;
      state.radarFilters.exclude = a.exclude || '';
      $('radarSearchInput').value = state.radarFilters.q;
      $('rfWorkMode').value = state.radarFilters.workMode;
      $('rfMinScore').value = String(state.radarFilters.minScore);
      $('rfMinScoreLabel').textContent = `${state.radarFilters.minScore}%`;
      $('rfMinSalary').value = state.radarFilters.minSalary || '';
      $('rfExclude').value = state.radarFilters.exclude;
      $('filterDrawer').classList.add('hidden');
      loadRadar();
      toast(`Applied alert "${a.name}" (${a.matchCount} match${a.matchCount === 1 ? '' : 'es'})`);
    };
  });
}

function openRadarCompaniesModal() {
  openModal('Target Companies (Live ATS Radar)', `
    <p class="hint">Add any public <strong>Greenhouse</strong>, <strong>Lever</strong>, or <strong>Ashby</strong> board slug. Official JSON APIs — zero scraping bans or CAPTCHAs.</p>
    <div class="btn-row" style="margin-bottom:10px;">
      <button type="button" class="btn btn-secondary btn-sm" id="btnLoadCuratedPack" style="flex:1;">+ Load 40 Curated Tech Boards (Stripe, Datadog, Linear, Vercel…)</button>
    </div>
    <div class="grid-2" style="margin-bottom:8px;">
      <input id="rcName" placeholder="Display Name (e.g., HashiCorp)" />
      <select id="rcAts">
        <option value="greenhouse">Greenhouse</option>
        <option value="lever">Lever</option>
        <option value="ashby">Ashby</option>
      </select>
    </div>
    <div class="btn-row" style="margin-bottom:12px;">
      <input id="rcSlug" style="flex:1;" placeholder="Board slug (e.g., hashicorp)" />
      <button type="button" class="btn btn-primary btn-sm" id="btnAddRadarComp">+ Add Company</button>
    </div>
    <div id="rcList">
      ${state.radarCompanies.map((c) => `
        <div class="list-row">
          <div><strong>${esc(c.name)}</strong> <span class="badge">${esc(c.ats)}</span> <code>${esc(c.slug)}</code><br><small class="hint">${c.lastScannedAt ? `Last scan: ${c.lastJobCount} jobs` : 'Not scanned yet'}</small></div>
          <button type="button" class="btn btn-sm btn-danger" data-del-rc="${c.id}">×</button>
        </div>`).join('')}
    </div>
  `, () => {
    const packBtn = $('btnLoadCuratedPack');
    if (packBtn) {
      packBtn.onclick = async () => {
        packBtn.disabled = true; packBtn.textContent = 'Loading…';
        try {
          const res = await api('/api/radar/companies/load-pack', { method: 'POST' });
          toast(`Added ${res.added} curated tech boards (${res.total} total)!`);
          await loadRadar();
          openRadarCompaniesModal();
        } catch (err) { toast(err.message, true); }
      };
    }
    $('btnAddRadarComp').onclick = async () => {
      try {
        await api('/api/radar/companies', {
          method: 'POST',
          body: JSON.stringify({ name: $('rcName').value.trim(), ats: $('rcAts').value, slug: $('rcSlug').value.trim() }),
        });
        toast('Target company added!');
        await loadRadar();
        openRadarCompaniesModal();
      } catch (e) { toast(e.message, true); }
    };
    $('modalBody').querySelectorAll('[data-del-rc]').forEach((b) => {
      b.onclick = async () => {
        await api(`/api/radar/companies/${b.dataset.delRc}`, { method: 'DELETE' });
        await loadRadar();
        openRadarCompaniesModal();
      };
    });
  });
}

function openPortalModal(existing = null) {
  openModal(existing ? `Edit Portal: ${existing.name}` : 'Add Custom Job Portal', `
    <div class="grid-2">
      <div class="field"><label>Portal Name *</label><input id="pfName" value="${esc(existing?.name || '')}" placeholder="e.g., Himalayas" /></div>
      <div class="field"><label>Category</label><select id="pfCat">${['general', 'tech', 'startup', 'ats', 'remote', 'contract', 'regional', 'custom'].map((c) => `<option value="${c}" ${(existing?.category || 'custom') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      <div class="field"><label>Region</label><input id="pfRegion" value="${esc(existing?.region || 'Global')}" placeholder="Global, US, EU, India" /></div>
      <div class="field"><label>Tags (comma-separated)</label><input id="pfTags" value="${esc((existing?.tags || []).join(', '))}" placeholder="remote, ai, direct" /></div>
    </div>
    <div class="field"><label>Base URL *</label><input id="pfBase" type="url" value="${esc(existing?.baseUrl || '')}" placeholder="https://himalayas.app/jobs" /></div>
    <div class="field"><label>Search URL Template (optional — use <code>{query}</code>, <code>{location}</code>, <code>{slug}</code>)</label><input id="pfTpl" value="${esc(existing?.searchUrlTemplate || '')}" placeholder="https://himalayas.app/jobs/{slug}" /></div>
    <div class="field"><label>Description</label><input id="pfDesc" value="${esc(existing?.description || '')}" placeholder="Why this portal is useful…" /></div>
    <label class="checkbox-inline"><input type="checkbox" id="pfRemote" ${existing ? (existing.remoteFriendly ? 'checked' : '') : 'checked'} /> Remote-friendly</label>
    <label class="checkbox-inline"><input type="checkbox" id="pfFav" ${existing?.isFavorite ? 'checked' : ''} /> Pin as favorite</label>
    <button class="btn btn-primary" id="btnSavePortal" style="margin-top:8px;">${existing ? 'Save Changes' : 'Add Portal'}</button>
  `, () => {
    $('btnSavePortal').onclick = async () => {
      const payload = {
        name: $('pfName').value.trim(),
        category: $('pfCat').value,
        region: $('pfRegion').value.trim() || 'Global',
        tags: $('pfTags').value.trim(),
        baseUrl: $('pfBase').value.trim(),
        searchUrlTemplate: $('pfTpl').value.trim() || $('pfBase').value.trim(),
        description: $('pfDesc').value.trim(),
        remoteFriendly: $('pfRemote').checked,
        isFavorite: $('pfFav').checked,
      };
      if (!payload.name || !payload.baseUrl) { toast('Name and Base URL are required', true); return; }
      try {
        if (existing) await api(`/api/portals/${existing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        else await api('/api/portals', { method: 'POST', body: JSON.stringify(payload) });
        closeModal();
        toast(existing ? 'Portal updated!' : 'Custom portal added!');
        loadPortals();
      } catch (e) { toast(e.message, true); }
    };
  });
}

async function runPortalChat() {
  const input = $('portalChatInput');
  const msg = input.value.trim();
  if (!msg) return;
  const log = $('portalChatLog');
  log.innerHTML += `<div class="chat-msg user">${esc(msg)}</div>`;
  input.value = '';
  log.scrollTop = log.scrollHeight;
  try {
    const res = await api('/api/portals/chat-search', { method: 'POST', body: JSON.stringify({ message: msg }) });
    $('portalRoleQuery').value = res.query || '';
    $('portalLocQuery').value = res.location || '';
    const linksHtml = res.results.map((r) => `<a class="btn btn-sm btn-secondary" href="${esc(r.searchUrl)}" target="_blank" rel="noopener">${esc(r.name)} ↗</a>`).join(' ');
    log.innerHTML += `<div class="chat-msg bot">
      <div><strong>${esc(res.summary)}</strong></div>
      <div class="btn-row" style="margin-top:6px;">${linksHtml}</div>
      <div style="margin-top:6px;display:flex;justify-content:space-between;align-items:center;">
        <small class="hint" style="margin:0;">Parsed via ${esc(res.provider)}</small>
        <button type="button" class="link-btn" data-save-search="${esc(msg)}">Save search</button>
      </div>
    </div>`;
    log.querySelectorAll('[data-save-search]').forEach((b) => {
      b.onclick = async () => {
        await api('/api/saved-searches', {
          method: 'POST',
          body: JSON.stringify({
            name: `${res.query}${res.location ? ` (${res.location})` : ''}`,
            queryText: b.dataset.saveSearch,
            role: res.query,
            location: res.location,
            workMode: res.workMode,
            portals: res.results.map((r) => r.name),
          }),
        });
        toast('Search saved!');
        loadPortals();
      };
    });
    log.scrollTop = log.scrollHeight;
    loadPortals();
  } catch (e) {
    log.innerHTML += `<div class="chat-msg bot">${esc(e.message)}</div>`;
  }
}

function switchStudioTab(tab) {
  document.querySelectorAll('.subtab').forEach((b) => b.classList.toggle('active', b.dataset.studioTab === tab));
  document.querySelectorAll('.studio-panel').forEach((p) => p.classList.toggle('active', p.id === `studio-${tab}`));
  if (tab === 'editor' && !state.activeVariant && state.variants.length) {
    openVariantEditor(state.variants[0].id);
  }
}

function renderLandmineReport(container, res, mode) {
  container.classList.remove('hidden');
  const riskCls = res.overall_bluff_risk === 'Critical' || res.overall_bluff_risk === 'High'
    ? 'badge-red'
    : res.overall_bluff_risk === 'Moderate'
    ? 'badge-amber'
    : 'badge-green';
  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;">
      <strong>${mode === 'interviewer' ? '5-Min Interviewer Screening Guide' : 'Forensic Landmine Audit'}</strong>
      <div class="btn-row">
        <span class="badge ${riskCls}">Bluff Risk: ${esc(res.overall_bluff_risk)} (${res.riskScore}/100)</span>
        <span class="badge">${esc(res.provider || 'audit')}</span>
      </div>
    </div>
    <div class="landmine-exec">${esc(res.executive_summary || '')}</div>
    ${res.landmines.length ? res.landmines.map((l) => {
      const lvl = String(l.risk_level || 'High').toLowerCase();
      const cutText = l.fix_options?.cut_or_downgrade || '';
      const proofText = l.fix_options?.add_proof_template || '';
      return `
        <div class="landmine-card ${esc(lvl)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
            <div><span class="badge ${lvl === 'critical' ? 'badge-red' : lvl === 'high' ? 'badge-amber' : 'badge-blue'}">${esc(l.risk_level)}</span> <strong>#${esc(l.id)} ${esc(l.category)}</strong></div>
            <small class="hint" style="margin:0;">${esc(l.location || '')}</small>
          </div>
          <div><strong>Claim:</strong> ${esc(l.flagged_claim)}</div>
          <div class="hint" style="margin:3px 0;"><strong>Why it's a trap:</strong> ${esc(l.why_it_is_a_trap)}</div>
          <div class="landmine-trap"><strong>Trap Question:</strong> ${esc(l.interviewer_trap_question)}</div>
          ${(l.what_a_good_answer_requires || []).length ? `<details class="landmine-checklist"><summary>What a good answer requires (${l.what_a_good_answer_requires.length})</summary><ul>${l.what_a_good_answer_requires.map((q) => `<li>${esc(q)}</li>`).join('')}</ul></details>` : ''}
          ${mode === 'candidate' && (cutText || proofText) ? `
            <div class="fix-grid">
              <div class="fix-box">
                <strong>Safe Cut / Downgrade</strong>
                <div>${esc(cutText)}</div>
                <button type="button" class="link-btn copy-fix" data-copy="${esc(cutText)}" style="margin-top:4px;">Copy safe rewrite</button>
              </div>
              <div class="fix-box">
                <strong>Add Proof Template</strong>
                <div>${esc(proofText)}</div>
                <button type="button" class="link-btn copy-fix" data-copy="${esc(proofText)}" style="margin-top:4px;">Copy template</button>
              </div>
            </div>` : ''}
        </div>`;
    }).join('') : '<div>No major landmines detected — every listed skill has backing evidence!</div>'}`;
  container.querySelectorAll('.copy-fix').forEach((b) => {
    b.onclick = () => {
      navigator.clipboard?.writeText(b.dataset.copy).catch(() => {});
      toast('Copied fix to clipboard — paste into your bullet & save!');
    };
  });
}

function renderHumanizeReport(container, res) {
  container.classList.remove('hidden');
  const badgeCls = res.afterHumanScore >= 85 ? 'badge-green' : res.afterHumanScore >= 65 ? 'badge-amber' : 'badge-red';
  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
      <strong>Humanizer Complete (${esc(res.provider || 'humanizer')})</strong>
      <span class="badge ${badgeCls}">Human Score: ${res.beforeHumanScore} → ${res.afterHumanScore}/100</span>
    </div>
    ${res.changes.length
      ? res.changes.slice(0, 10).map((c) => `
          <div class="landmine-card medium" style="margin-bottom:6px;">
            <small class="hint" style="margin:0;"><strong>${esc(c.field)}</strong>${c.flags?.length ? ` · cut: ${esc(c.flags.join(', '))}` : ''}</small>
            <div style="text-decoration:line-through;color:var(--muted);font-size:11.5px;margin-top:2px;">${esc(c.before)}</div>
            <div style="color:var(--green);font-weight:600;font-size:12px;margin-top:2px;">→ ${esc(c.after)}</div>
          </div>`).join('')
      : '<div>Already sounds natural and direct — no AI clichés found!</div>'}`;
}

async function openShareCardModal(profile, jobDescription, variantId = null) {
  let svgUrl;
  if (variantId) {
    const { blob } = await authFetchBlob(`/api/cv/variants/${variantId}/share-card`);
    svgUrl = URL.createObjectURL(blob);
  } else {
    const { blob } = await authFetchBlob('/api/cv/landmines/share-card', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile, jobDescription }),
    });
    svgUrl = URL.createObjectURL(blob);
  }
  openModal('Anonymized Bluff-Risk Share Card', `
    <p class="hint">Safe for Reddit, Blind, or X — your name, email, phone, and company names are stripped automatically.</p>
    <img src="${svgUrl}" alt="Anonymized Bluff-Risk Card" style="width:100%;border-radius:10px;border:1px solid var(--border);" />
    <div class="btn-row" style="margin-top:10px;">
      <a class="btn btn-sm btn-primary" href="${svgUrl}" download="hireos-bluff-audit.svg">Download SVG Card</a>
    </div>
  `);
}

async function openDefenseSheetForProfile(profile, jobDescription, mode) {
  const { blob } = await authFetchBlob('/api/cv/defense-sheet', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile, jobDescription, mode, format: 'html' }),
  });
  const objUrl = URL.createObjectURL(blob);
  window.open(objUrl, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
}

// ─── Layout & Startup Preferences ────────────────────────
const NAV_LABELS = {
  portals: 'Portals',
  leads: 'Leads',
  contacts: 'Contacts',
  guide: 'Guide',
  settings: 'Settings',
  dashboard: 'Dashboard',
  insights: 'Insights',
  pipeline: 'Applied',
  studio: 'CV Studio',
};

const DASH_SECTION_LABELS = {
  kpis: 'KPI Summary Cards',
  profileScore: 'Profile Readiness Score',
  funnel: 'Conversion Funnel',
  goals: 'Weekly Goals',
  topOpps: 'Top Opportunities',
  interviews: 'Upcoming Interviews',
  alerts: 'Follow-Ups & Stale Alerts',
};

const DEFAULT_LAYOUT_PREFS = {
  sidebar: false,
  defaultView: 'portals',
  navOrder: ['portals', 'leads', 'contacts', 'guide', 'settings', 'dashboard', 'insights', 'pipeline', 'studio'],
  dashOrder: ['kpis', 'profileScore', 'funnel', 'goals', 'topOpps', 'interviews', 'alerts'],
  dashHidden: [],
};

function loadLayoutPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem('hireos_layout_prefs') || '{}');
    const navOrder = Array.isArray(raw.navOrder) && raw.navOrder.length
      ? [...new Set([...raw.navOrder.filter((k) => NAV_LABELS[k]), ...DEFAULT_LAYOUT_PREFS.navOrder])]
      : [...DEFAULT_LAYOUT_PREFS.navOrder];
    const dashOrder = Array.isArray(raw.dashOrder) && raw.dashOrder.length
      ? [...new Set([...raw.dashOrder.filter((k) => DASH_SECTION_LABELS[k]), ...DEFAULT_LAYOUT_PREFS.dashOrder])]
      : [...DEFAULT_LAYOUT_PREFS.dashOrder];
    return {
      sidebar: Boolean(raw.sidebar),
      defaultView: NAV_LABELS[raw.defaultView] ? raw.defaultView : 'portals',
      navOrder,
      dashOrder,
      dashHidden: Array.isArray(raw.dashHidden) ? raw.dashHidden.filter((k) => DASH_SECTION_LABELS[k]) : [],
    };
  } catch {
    return { ...DEFAULT_LAYOUT_PREFS, navOrder: [...DEFAULT_LAYOUT_PREFS.navOrder], dashOrder: [...DEFAULT_LAYOUT_PREFS.dashOrder], dashHidden: [] };
  }
}

function saveLayoutPrefs(prefs) {
  localStorage.setItem('hireos_layout_prefs', JSON.stringify(prefs));
  applyLayoutPrefs();
}

function applyLayoutPrefs() {
  const prefs = loadLayoutPrefs();
  document.body.classList.toggle('layout-sidebar', prefs.sidebar);
  const toggleBtn = $('btnToggleSidebar');
  if (toggleBtn) toggleBtn.textContent = prefs.sidebar ? '▤ Topbar' : '☰ Sidebar';

  // Reorder navigation items
  const nav = $('mainNav');
  if (nav) {
    for (const key of prefs.navOrder) {
      const btn = nav.querySelector(`[data-view="${key}"]`);
      if (btn) nav.appendChild(btn);
    }
  }

  // Reorder & show/hide dashboard sections
  const dashWrap = $('dashboardSections');
  if (dashWrap) {
    for (const key of prefs.dashOrder) {
      const block = dashWrap.querySelector(`[data-dash-id="${key}"]`);
      if (block) {
        block.classList.toggle('hidden', prefs.dashHidden.includes(key));
        dashWrap.appendChild(block);
      }
    }
  }
}

function renderLayoutPanel() {
  const container = $('settingsLayoutPanel');
  if (!container) return;
  const prefs = loadLayoutPrefs();

  const navRows = prefs.navOrder.map((key, idx) => `
    <div class="layout-row">
      <span><strong>${esc(NAV_LABELS[key])}</strong></span>
      <div class="btn-row">
        <button type="button" class="btn btn-sm btn-ghost" data-nav-move="${idx}:-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn btn-sm btn-ghost" data-nav-move="${idx}:1" ${idx === prefs.navOrder.length - 1 ? 'disabled' : ''}>↓</button>
      </div>
    </div>`).join('');

  const dashRows = prefs.dashOrder.map((key, idx) => {
    const visible = !prefs.dashHidden.includes(key);
    return `
      <div class="layout-row">
        <label class="checkbox-inline" style="margin:0;">
          <input type="checkbox" data-dash-vis="${key}" ${visible ? 'checked' : ''} />
          <span>${esc(DASH_SECTION_LABELS[key])}</span>
        </label>
        <div class="btn-row">
          <button type="button" class="btn btn-sm btn-ghost" data-dash-move="${idx}:-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn btn-sm btn-ghost" data-dash-move="${idx}:1" ${idx === prefs.dashOrder.length - 1 ? 'disabled' : ''}>↓</button>
        </div>
      </div>`;
  }).join('');

  container.innerHTML = `
    <div class="grid-2" style="margin-bottom:12px;">
      <div class="field">
        <label>Default Tab When Opening HireOS</label>
        <select id="prefDefaultView">${prefs.navOrder.map((k) => `<option value="${k}" ${prefs.defaultView === k ? 'selected' : ''}>${esc(NAV_LABELS[k])}</option>`).join('')}</select>
      </div>
      <div class="field">
        <label>Navigation Placement</label>
        <label class="checkbox-inline" style="margin-top:8px;">
          <input type="checkbox" id="prefSidebarMode" ${prefs.sidebar ? 'checked' : ''} />
          <span>Move all menu options to left sidebar</span>
        </label>
      </div>
    </div>
    <div class="grid-2">
      <div>
        <h4 style="margin:0 0 6px;font-size:13px;">Navigation Tab Order</h4>
        ${navRows}
      </div>
      <div>
        <h4 style="margin:0 0 6px;font-size:13px;">Dashboard Sections (Visibility &amp; Order)</h4>
        ${dashRows}
      </div>
    </div>`;

  $('prefDefaultView').onchange = (e) => { prefs.defaultView = e.target.value; saveLayoutPrefs(prefs); toast(`Default startup tab set to ${NAV_LABELS[e.target.value]}`); };
  $('prefSidebarMode').onchange = (e) => { prefs.sidebar = e.target.checked; saveLayoutPrefs(prefs); toast(e.target.checked ? 'Switched to sidebar mode' : 'Switched to topbar mode'); };
  container.querySelectorAll('[data-nav-move]').forEach((b) => {
    b.onclick = () => {
      const [i, delta] = b.dataset.navMove.split(':').map(Number);
      const j = i + delta;
      if (j < 0 || j >= prefs.navOrder.length) return;
      [prefs.navOrder[i], prefs.navOrder[j]] = [prefs.navOrder[j], prefs.navOrder[i]];
      saveLayoutPrefs(prefs);
      renderLayoutPanel();
    };
  });
  container.querySelectorAll('[data-dash-move]').forEach((b) => {
    b.onclick = () => {
      const [i, delta] = b.dataset.dashMove.split(':').map(Number);
      const j = i + delta;
      if (j < 0 || j >= prefs.dashOrder.length) return;
      [prefs.dashOrder[i], prefs.dashOrder[j]] = [prefs.dashOrder[j], prefs.dashOrder[i]];
      saveLayoutPrefs(prefs);
      renderLayoutPanel();
    };
  });
  container.querySelectorAll('[data-dash-vis]').forEach((cb) => {
    cb.onchange = () => {
      const key = cb.dataset.dashVis;
      prefs.dashHidden = cb.checked
        ? prefs.dashHidden.filter((k) => k !== key)
        : [...new Set([...prefs.dashHidden, key])];
      saveLayoutPrefs(prefs);
    };
  });
}

// ─── Dashboard ───────────────────────────────────────────
async function loadDashboard() {
  applyLayoutPrefs();
  const s = await api('/api/stats');
  const ps = s.profileScore || { score: 0, label: 'Just Starting', checks: [] };

  // Update live nav count badges (overdue alerts/stale on Dashboard, upcoming interviews on Applied)
  updateNavBadges(s);

  // 3-step Onboarding Checklist until core setup is done
  const obDone1 = ps.score >= 25;
  const obDone2 = (s.totalApplications + s.totalLeads) > 0;
  const obDone3 = (s.totalVariants || 0) > 0;
  const obCount = [obDone1, obDone2, obDone3].filter(Boolean).length;
  const obEl = $('onboardingBanner');
  if (obEl) {
    if (obCount < 3) {
      obEl.classList.remove('hidden');
      obEl.innerHTML = `
        <div class="card-head">
          <h3>Quick Start Checklist (${obCount}/3 complete)</h3>
          <button type="button" class="btn btn-sm btn-secondary" id="btnObLoadSample">Load Sample Data</button>
        </div>
        <div class="bar-track" style="margin-bottom:10px;"><div class="bar-fill" style="width:${Math.round((obCount / 3) * 100)}%;"></div></div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm ${obDone1 ? 'btn-secondary' : 'btn-primary'}" data-ob-jump="studio">${obDone1 ? '✓' : '1.'} Upload / Save Master CV</button>
          <button type="button" class="btn btn-sm ${obDone2 ? 'btn-secondary' : 'btn-primary'}" data-ob-jump="portals">${obDone2 ? '✓' : '2.'} Scan Radar / Save a Job</button>
          <button type="button" class="btn btn-sm ${obDone3 ? 'btn-secondary' : 'btn-primary'}" data-ob-jump="studio">${obDone3 ? '✓' : '3.'} Generate First Tailored CV</button>
        </div>`;
      obEl.querySelectorAll('[data-ob-jump]').forEach((b) => { b.onclick = () => switchView(b.dataset.obJump); });
      $('btnObLoadSample').onclick = async () => {
        switchView('studio');
        await loadStudio();
        $('btnLoadSample').click();
        toast('Sample loaded — click Generate CV Variants or Save Master!');
      };
    } else {
      obEl.classList.add('hidden');
    }
  }
  const psCls = ps.score >= 85 ? 'badge-green' : ps.score >= 60 ? 'badge-blue' : ps.score >= 35 ? 'badge-amber' : 'badge-red';
  $('profileScoreBox').innerHTML = `
    <div class="score-hero">
      <div class="score-ring" style="--pct:${ps.score};"><div class="score-ring-inner">${ps.score}%</div></div>
      <div>
        <div style="display:flex;align-items:center;gap:8px;">
          <strong style="font-size:16px;">Profile Readiness: ${esc(ps.label)}</strong>
          <span class="badge ${psCls}">${ps.score}/100</span>
        </div>
        <p class="hint" style="margin:3px 0 0;">Complete all items below to maximize ATS match rates and AI tailoring accuracy.</p>
      </div>
    </div>
    <div class="profile-checks-grid">
      ${(ps.checks || []).map((c) => `
        <div class="profile-check ${c.earned >= c.points ? 'ok' : ''}">
          <span>${c.earned >= c.points ? '✓' : '○'} ${esc(c.label)}</span>
          <strong>${c.earned}/${c.points}</strong>
        </div>`).join('')}
    </div>`;

  $('dashboardKpis').innerHTML = [
    ['Profile Score', `${ps.score}%`, ps.label],
    ['Leads', s.totalLeads, 'Considering'],
    ['Applied Jobs', s.totalApplications, 'Total tracked'],
    ['CV Variants', s.totalVariants || 0, 'Editable versions'],
    ['Avg Match', s.averageProbability !== null ? `${s.averageProbability}%` : '—', 'Across scored jobs'],
    ['Response Rate', `${s.funnel.responseRatePct}%`, `${s.funnel.screening} reached screen+`],
    ['Interview Rate', `${s.funnel.interviewRatePct}%`, `${s.funnel.interviewing} reached interview+`],
  ].map(([l, v, sub]) => `<div class="kpi"><div class="kpi-label">${esc(l)}</div><div class="kpi-value">${esc(v)}</div><div class="kpi-sub">${esc(sub)}</div></div>`).join('');

  const f = s.funnel;
  const maxF = Math.max(f.applied, 1);
  $('funnelBox').innerHTML = [
    ['Applied', f.applied, 100],
    ['Screening+', f.screening, Math.round((f.screening / maxF) * 100)],
    ['Interviewing+', f.interviewing, Math.round((f.interviewing / maxF) * 100)],
    ['Offers', f.offer, Math.round((f.offer / maxF) * 100)],
  ].map(([lbl, n, pct]) => `
    <div class="bar-row">
      <div class="bar-label"><span>${lbl}</span><strong>${n} (${pct}%)</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
    </div>`).join('');

  const g = s.weeklyProgress.goals;
  const appPct = Math.min(100, Math.round((s.weeklyProgress.appliedThisWeek / Math.max(g.applications, 1)) * 100));
  const netPct = Math.min(100, Math.round((s.weeklyProgress.contactsThisWeek / Math.max(g.networking, 1)) * 100));
  $('goalsBox').innerHTML = `
    <div class="bar-row">
      <div class="bar-label"><span>Applications this week</span><strong>${s.weeklyProgress.appliedThisWeek} / ${g.applications}</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${appPct}%"></div></div>
    </div>
    <div class="bar-row">
      <div class="bar-label"><span>Networking touches</span><strong>${s.weeklyProgress.contactsThisWeek} / ${g.networking}</strong></div>
      <div class="bar-track"><div class="bar-fill" style="width:${netPct}%"></div></div>
    </div>`;

  $('topOppsBox').innerHTML = s.topOpportunities.length
    ? s.topOpportunities.map((o) => `<div class="list-row"><div><strong>${esc(o.role)}</strong><br><small class="hint">${esc(o.company)} · ${esc(o.status)}</small></div>${scoreBadge(o.probability)}</div>`).join('')
    : '<p class="hint">Add applications to see top-ranked opportunities.</p>';

  $('upcomingInterviewsBox').innerHTML = s.upcomingInterviews.length
    ? s.upcomingInterviews.map((iv) => `<div class="list-row"><div><strong>${esc(iv.roundName)}</strong><br><small class="hint">${esc(iv.company)} — ${esc(iv.role)} · ${fmtDate(iv.scheduledAt)}</small></div><button type="button" class="btn btn-sm btn-ghost" data-dl-ics="${iv.id}">.ics</button></div>`).join('')
    : '<p class="hint">No upcoming interviews scheduled.</p>';
  $('upcomingInterviewsBox').querySelectorAll('[data-dl-ics]').forEach((b) => {
    b.onclick = () => authDownload(`/api/interviews/${b.dataset.dlIcs}/ics`, `interview.ics`);
  });

  const alertRows = [
    ...s.dueFollowUps.map((f) => `<div class="list-row"><div><strong>Follow up: ${esc(f.company)}</strong><br><small class="hint">${esc(f.role)} · Due ${fmtDate(f.followUpDate)}</small></div><span class="badge badge-blue">Due</span></div>`),
    ...s.staleApplications.map((a) => `<div class="list-row"><div><strong>${esc(a.company)}</strong><br><small class="hint">${esc(a.role)} · ${a.daysIdle}d idle</small></div><span class="badge badge-amber">Stale</span></div>`),
  ];
  $('alertsBox').innerHTML = alertRows.length ? alertRows.join('') : '<p class="hint">All caught up! No overdue follow-ups or stale applications.</p>';
}

// ─── Pipeline ────────────────────────────────────────────
async function loadPipeline() {
  const params = new URLSearchParams();
  if ($('pipeSearch').value.trim()) params.set('q', $('pipeSearch').value.trim());
  if ($('pipeStatusFilter').value) params.set('status', $('pipeStatusFilter').value);
  if ($('pipeSort').value) params.set('sort', $('pipeSort').value);
  const { applications } = await api(`/api/applications?${params}`);
  state.applications = applications;
  renderPipeline();
}

function renderPipeline() {
  const el = $('pipelineContainer');
  if (state.pipeMode === 'table') {
    if (!state.applications.length) {
      state.selectedApps.clear();
      el.innerHTML = '<div class="card empty-state">No applications yet. Click <strong>+ Add Job</strong> to start tracking.</div>';
      return;
    }
    const visibleIds = new Set(state.applications.map((a) => a.id));
    for (const id of [...state.selectedApps]) if (!visibleIds.has(id)) state.selectedApps.delete(id);
    const selCount = state.selectedApps.size;
    const allChecked = selCount > 0 && selCount === state.applications.length;
    const bulkBar = selCount ? `<div class="bulk-bar">
      <span class="bulk-count">${selCount} selected</span>
      <select id="bulkAppStatus">${APP_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
      <button type="button" class="btn btn-sm btn-secondary" id="btnBulkAppStatus">Set Status</button>
      <button type="button" class="btn btn-sm btn-secondary" id="btnBulkAppScore">Score Selected</button>
      <button type="button" class="btn btn-sm btn-danger" id="btnBulkAppDelete">Delete</button>
      <button type="button" class="btn btn-sm btn-ghost" id="btnBulkAppClear">Clear</button>
    </div>` : '';
    el.innerHTML = `${bulkBar}<div class="card"><table>
      <thead><tr><th style="width:32px;"><input type="checkbox" class="row-check" id="checkAllApps" aria-label="Select all applications" ${allChecked ? 'checked' : ''} /></th><th>Role</th><th>Company</th><th>Status</th><th>Match</th><th>Work Mode</th><th>Salary</th><th>Applied</th></tr></thead>
      <tbody>${state.applications.map((a) => `
        <tr class="clickable" data-open-app="${a.id}">
          <td data-stop-row><input type="checkbox" class="row-check" data-sel-app="${a.id}" aria-label="Select ${esc(a.role)}" ${state.selectedApps.has(a.id) ? 'checked' : ''} /></td>
          <td><strong>${esc(a.role)}</strong></td>
          <td>${esc(a.company)}</td>
          <td><span class="badge">${esc(a.status)}</span>${a.driftSeverity && a.driftSeverity !== 'none' ? ` <span class="badge ${a.driftSeverity === 'high' ? 'badge-red' : 'badge-amber'}">Drift</span>` : ''}</td>
          <td>${scoreBadge(a.probability)}</td>
          <td>${esc(a.workMode || '—')}</td>
          <td>${esc(a.salaryRange || '—')}</td>
          <td>${fmtDate(a.dateApplied)}</td>
        </tr>`).join('')}
      </tbody></table></div>`;
    el.querySelectorAll('[data-stop-row]').forEach((td) => td.onclick = (e) => e.stopPropagation());
    el.querySelectorAll('[data-open-app]').forEach((r) => r.onclick = () => openAppDrawer(r.dataset.openApp));
    const checkAll = $('checkAllApps');
    if (checkAll) {
      checkAll.onchange = () => {
        if (checkAll.checked) state.applications.forEach((a) => state.selectedApps.add(a.id));
        else state.selectedApps.clear();
        renderPipeline();
      };
    }
    el.querySelectorAll('[data-sel-app]').forEach((cb) => {
      cb.onchange = () => {
        if (cb.checked) state.selectedApps.add(cb.dataset.selApp);
        else state.selectedApps.delete(cb.dataset.selApp);
        renderPipeline();
      };
    });
    if (selCount) {
      $('btnBulkAppClear').onclick = () => { state.selectedApps.clear(); renderPipeline(); };
      $('btnBulkAppStatus').onclick = async () => {
        const status = $('bulkAppStatus').value;
        try {
          const res = await api('/api/applications/bulk', {
            method: 'POST',
            body: JSON.stringify({ ids: [...state.selectedApps], action: 'status', status }),
          });
          toast(`Updated ${res.updated} application(s) to "${status}"`);
          state.selectedApps.clear();
          loadPipeline();
        } catch (err) { toast(err.message, true); }
      };
      $('btnBulkAppScore').onclick = async () => {
        try {
          const res = await api('/api/applications/bulk', {
            method: 'POST',
            body: JSON.stringify({ ids: [...state.selectedApps], action: 'score' }),
          });
          toast(`Scored ${res.scored} application(s) against Master Profile`);
          state.selectedApps.clear();
          loadPipeline();
        } catch (err) { toast(err.message, true); }
      };
      $('btnBulkAppDelete').onclick = async () => {
        if (!confirm(`Delete ${selCount} selected application(s)?`)) return;
        try {
          const res = await api('/api/applications/bulk', {
            method: 'POST',
            body: JSON.stringify({ ids: [...state.selectedApps], action: 'delete' }),
          });
          toast(`Deleted ${res.deleted} application(s)`);
          state.selectedApps.clear();
          loadPipeline();
        } catch (err) { toast(err.message, true); }
      };
    }
    return;
  }

  if (state.pipeMode === 'calendar') {
    renderCalendarView(el);
    return;
  }

  el.innerHTML = `<div class="kanban">${KANBAN_STATUSES.map((st) => {
    const items = state.applications.filter((a) => a.status === st);
    return `<div class="kanban-col" data-drop-status="${st}">
      <div class="kanban-col-head"><span>${st}</span><span>${items.length}</span></div>
      ${items.map((a) => `
        <div class="kanban-card" draggable="true" tabindex="0" data-open-app="${a.id}" data-card-status="${st}" aria-label="${esc(a.role)} at ${esc(a.company)}, stage ${st}. Press left or right arrow to move stage.">
          <h4>${esc(a.role)}</h4>
          <div class="company">${esc(a.company)}${a.workMode ? ` · ${esc(a.workMode)}` : ''}</div>
          <div class="btn-row">${scoreBadge(a.probability)}${a.linkedVariantId ? '<span class="badge badge-green">CV linked</span>' : ''}${a.driftSeverity && a.driftSeverity !== 'none' ? `<span class="badge ${a.driftSeverity === 'high' ? 'badge-red' : 'badge-amber'}">Drift</span>` : ''}</div>
        </div>`).join('') || '<small class="hint">Drop here</small>'}
    </div>`;
  }).join('')}</div>`;

  const moveCardToStage = async (appId, targetStatus) => {
    const appRec = state.applications.find((a) => a.id === appId);
    if (!appRec || appRec.status === targetStatus) return;
    const prevStatus = appRec.status;
    appRec.status = targetStatus;
    renderPipeline();
    try {
      await api(`/api/applications/${appId}`, { method: 'PATCH', body: JSON.stringify({ status: targetStatus }) });
      toast(`Moved "${appRec.role}" → ${targetStatus}`);
    } catch (err) {
      appRec.status = prevStatus;
      renderPipeline();
      toast(err.message, true);
    }
  };

  let draggedId = null;
  el.querySelectorAll('.kanban-card').forEach((card) => {
    card.onclick = () => openAppDrawer(card.dataset.openApp);
    card.addEventListener('dragstart', (e) => {
      draggedId = card.dataset.openApp;
      card.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', draggedId);
      }
    });
    card.addEventListener('dragend', () => {
      draggedId = null;
      card.classList.remove('dragging');
      el.querySelectorAll('.kanban-col').forEach((c) => c.classList.remove('drag-over'));
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openAppDrawer(card.dataset.openApp);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const idx = KANBAN_STATUSES.indexOf(card.dataset.cardStatus);
        const nextIdx = idx + (e.key === 'ArrowRight' ? 1 : -1);
        if (nextIdx >= 0 && nextIdx < KANBAN_STATUSES.length) {
          moveCardToStage(card.dataset.openApp, KANBAN_STATUSES[nextIdx]);
        }
      }
    });
  });

  el.querySelectorAll('[data-drop-status]').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const id = draggedId || (e.dataTransfer && e.dataTransfer.getData('text/plain'));
      if (id) moveCardToStage(id, col.dataset.dropStatus);
    });
  });
}

async function renderCalendarView(el) {
  el.innerHTML = '<div class="card"><p class="hint">Loading interview schedule…</p></div>';
  const { interviews } = await api('/api/interviews');
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const dow = (start.getDay() + 6) % 7; // Monday = 0
  start.setDate(start.getDate() - dow + (state.calWeekOffset || 0) * 7);

  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayKey = dayKey(new Date());

  const appById = new Map(state.applications.map((a) => [a.id, a]));
  const scheduled = (interviews || [])
    .filter((iv) => iv.scheduledAt)
    .map((iv) => {
      const s = new Date(iv.scheduledAt).getTime();
      const dur = (Number(iv.durationMin) || 60) * 60_000;
      return { ...iv, _start: s, _end: s + dur, _day: dayKey(new Date(s)) };
    })
    .filter((iv) => !Number.isNaN(iv._start))
    .sort((a, b) => a._start - b._start);

  // Detect overlapping interview rounds
  const conflictIds = new Set();
  for (let i = 0; i < scheduled.length; i += 1) {
    for (let j = i + 1; j < scheduled.length; j += 1) {
      if (scheduled[j]._start < scheduled[i]._end) {
        conflictIds.add(scheduled[i].id);
        conflictIds.add(scheduled[j].id);
      }
    }
  }

  const weekLabel = `${days[0].toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${days[6].toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  el.innerHTML = `<div class="card">
    <div class="cal-toolbar">
      <div class="btn-row">
        <button type="button" class="btn btn-sm btn-secondary" id="calPrev">← Prev</button>
        <button type="button" class="btn btn-sm btn-ghost" id="calToday">Today</button>
        <button type="button" class="btn btn-sm btn-secondary" id="calNext">Next →</button>
      </div>
      <strong>${esc(weekLabel)}</strong>
      <span class="hint" style="margin:0;">${conflictIds.size ? `<span class="badge badge-red">${conflictIds.size} overlapping conflict(s)</span>` : `${scheduled.length} scheduled round(s)`}</span>
    </div>
    <div class="cal-grid">${days.map((d) => {
      const dk = dayKey(d);
      const events = scheduled.filter((iv) => iv._day === dk);
      return `<div class="cal-day${dk === todayKey ? ' today' : ''}">
        <div class="cal-day-head"><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span><span>${d.getDate()}</span></div>
        ${events.map((ev) => {
          const appRec = appById.get(ev.applicationId);
          const tStr = new Date(ev._start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          const isConflict = conflictIds.has(ev.id);
          return `<div class="cal-event${isConflict ? ' conflict' : ''}" data-cal-app="${ev.applicationId}">
            <strong>${esc(ev.roundName)}</strong>
            <div>${esc(tStr)} · ${ev.durationMin || 60}m</div>
            ${appRec ? `<div class="hint" style="margin:2px 0 0;">${esc(appRec.company)}</div>` : ''}
            <div class="btn-row" style="margin-top:4px;gap:4px;">
              ${isConflict ? '<span class="badge badge-red">Conflict</span>' : ''}
              <button type="button" class="btn btn-sm btn-ghost" data-cal-ics="${ev.id}" style="padding:1px 6px;font-size:10.5px;">.ics</button>
            </div>
          </div>`;
        }).join('') || '<span class="hint" style="font-size:11px;">Free</span>'}
      </div>`;
    }).join('')}</div>
  </div>`;

  $('calPrev').onclick = () => { state.calWeekOffset -= 1; renderCalendarView(el); };
  $('calToday').onclick = () => { state.calWeekOffset = 0; renderCalendarView(el); };
  $('calNext').onclick = () => { state.calWeekOffset += 1; renderCalendarView(el); };
  el.querySelectorAll('[data-cal-ics]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      authDownload(`/api/interviews/${b.dataset.calIcs}/ics`, 'interview.ics');
    };
  });
  el.querySelectorAll('[data-cal-app]').forEach((card) => {
    card.onclick = () => openAppDrawer(card.dataset.calApp);
  });
}

async function openAppDrawer(id) {
  const a = await api(`/api/applications/${id}`);
  $('drawerTitle').textContent = `${a.role} — ${a.company}`;
  const b = a.scoreBreakdown || {};
  const driftData = await api(`/api/applications/${id}/drift`).catch(() => ({ drift: { severity: 'none', flags: [] } }));
  const reality = a.interviewReality || {};
  $('drawerBody').innerHTML = `
    <div class="btn-row" style="margin-bottom:12px;">
      <select id="dwStatus" style="width:auto;">${APP_STATUSES.map((s) => `<option value="${s}" ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <label class="hint" style="margin:0;display:flex;align-items:center;gap:4px;">Mins:<input id="dwMinutes" type="number" min="1" value="${a.minutesSpent || 20}" style="width:68px;padding:4px 6px;" /></label>
      <button class="btn btn-sm btn-secondary" id="dwRescore">Re-score</button>
      <button class="btn btn-sm btn-primary" id="dwTailorCv">Generate / Edit CV</button>
      <button class="btn btn-sm btn-danger" id="dwDelete">Delete</button>
    </div>
    <div class="card">
      <div class="card-head"><h3>Match Score</h3>${scoreBadge(a.probability)}</div>
      <p class="hint">${esc(a.reasoning || 'No reasoning yet.')}</p>
      ${a.scoreBreakdown ? `<div class="grid-2">${['skills', 'experience', 'seniority', 'domain'].map((k) => `<div class="bar-row"><div class="bar-label"><span>${k}</span><strong>${b[k] ?? '—'}%</strong></div><div class="bar-track"><div class="bar-fill" style="width:${b[k] || 0}%"></div></div></div>`).join('')}</div>` : ''}
      ${a.matchedKeywords?.length ? `<div class="kw-chips">${a.matchedKeywords.slice(0, 12).map((k) => `<span class="kw hit">${esc(k)}</span>`).join('')}</div>` : ''}
      ${a.missingKeywords?.length ? `<div class="kw-chips" style="margin-top:6px;">${a.missingKeywords.slice(0, 10).map((k) => `<span class="kw miss">${esc(k)}</span>`).join('')}</div>` : ''}
    </div>

    <div class="card">
      <div class="card-head"><h3>Linked CV Variants (${a.variants.length})</h3></div>
      ${a.variants.length ? a.variants.map((v) => `<div class="list-row"><div><strong>${esc(v.name)}</strong> ${v.isPicked ? '<span class="badge badge-green">Picked</span>' : ''}<br><small class="hint">${esc(v.theme)} · ATS ${v.atsReport?.overall_score ?? '—'}%</small></div><button class="btn btn-sm btn-secondary" data-edit-v="${v.id}">Edit</button></div>`).join('') : '<p class="hint">No CV variants linked yet. Click <strong>Generate / Edit CV</strong> above.</p>'}
    </div>

    <div class="card">
      <div class="card-head"><h3>Outreach &amp; Cover Letter</h3></div>
      <div class="btn-row" style="margin-bottom:8px;">
        <button class="btn btn-sm btn-secondary" data-gen-out="cover_letter">Draft Cover Letter</button>
        <button class="btn btn-sm btn-secondary" data-gen-out="outreach">Draft Referral DM</button>
        <button class="btn btn-sm btn-secondary" data-gen-out="thank_you">Draft Thank-You</button>
      </div>
      <pre id="dwOutreachBox" class="draft-box">${esc(a.coverLetter || a.outreachMessage || 'Generate a tailored cover letter, outreach DM, or thank-you note.')}</pre>
    </div>

    <div class="card">
      <div class="card-head"><h3>Interview Prep Kit</h3><button class="btn btn-sm btn-secondary" id="dwGenPrep">Generate Prep</button></div>
      <div id="dwPrepBox">${a.interviewPrep ? renderPrepHtml(a.interviewPrep) : '<p class="hint">Generate role-specific technical, behavioral, and interviewer questions.</p>'}</div>
    </div>

    <div class="card">
      <div class="card-head"><h3>Interview Rounds (${a.interviews.length})</h3><button class="btn btn-sm btn-ghost" id="dwAddIv">+ Add Round</button></div>
      ${a.interviews.map((iv) => `<div class="list-row"><div><strong>${esc(iv.roundName)}</strong> (${esc(iv.roundType)})<br><small class="hint">${fmtDate(iv.scheduledAt)} · ${esc(iv.outcome)}</small></div><button type="button" class="btn btn-sm btn-ghost" data-dl-ics="${iv.id}">.ics</button></div>`).join('') || '<p class="hint">No rounds added yet.</p>'}
    </div>

    <div class="card">
      <div class="card-head">
        <h3>Role-Drift Check (Applied vs Interview)</h3>
        <span class="badge ${driftData.drift.severity === 'high' ? 'badge-red' : driftData.drift.severity === 'low' ? 'badge-amber' : 'badge-green'}">${esc(driftData.drift.severity)}</span>
      </div>
      ${driftData.drift.flags.length ? `<div class="warning-box">${driftData.drift.flags.map((f) => `<div>• ${esc(f)}</div>`).join('')}</div>` : ''}
      <div class="field" style="margin-bottom:8px;">
        <div class="btn-row">
          <input id="dwDriftNotes" style="flex:1;" placeholder="Paste messy recruiter/interview notes to auto-detect drift…" />
          <button class="btn btn-sm btn-secondary" id="dwParseDrift">Auto-Detect</button>
        </div>
      </div>
      <div class="grid-2">
        <input id="dwActTitle" placeholder="Actual title mentioned" value="${esc(reality.actualTitle || '')}" />
        <input id="dwActSal" placeholder="Actual salary mentioned" value="${esc(reality.actualSalaryRange || '')}" />
        <input id="dwActMode" placeholder="Actual mode (remote/hybrid/onsite)" value="${esc(reality.actualWorkMode || '')}" />
        <input id="dwActFlag" placeholder="Bait-and-switch / red-flag note" value="${esc(reality.redFlagNotes || '')}" />
      </div>
      <div class="btn-row" style="margin-top:6px;">
        <button class="btn btn-sm btn-secondary" id="dwSaveDrift">Save Reality Check</button>
        <button class="btn btn-sm btn-ghost" id="dwLogAutopsy">+ Log Stumbled Question</button>
      </div>
    </div>

    <div class="card">
      <h3>Activity Timeline</h3>
      <div class="btn-row" style="margin-bottom:8px;">
        <input type="text" id="dwNoteInput" placeholder="Add a quick note…" style="flex:1;" />
        <button class="btn btn-sm btn-primary" id="dwAddNote">Add</button>
      </div>
      ${a.activities.map((ev) => `<div class="timeline-item">${esc(ev.message)}<small>${esc(ev.kind)} · ${fmtDate(ev.createdAt)}</small></div>`).join('')}
    </div>`;

  $('drawer').classList.remove('hidden');

  $('dwStatus').onchange = async (e) => {
    await api(`/api/applications/${id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) });
    toast('Status updated');
    loadPipeline();
    openAppDrawer(id);
  };
  $('dwMinutes').onchange = async (e) => {
    await api(`/api/applications/${id}`, { method: 'PATCH', body: JSON.stringify({ minutesSpent: Number(e.target.value) || 20 }) });
    toast('Effort minutes updated for ROI tracking');
  };
  $('dwSaveDrift').onclick = async () => {
    await api(`/api/applications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        interviewReality: {
          actualTitle: $('dwActTitle').value.trim(),
          actualSalaryRange: $('dwActSal').value.trim(),
          actualWorkMode: $('dwActMode').value.trim(),
          redFlagNotes: $('dwActFlag').value.trim(),
        },
      }),
    });
    toast('Role-drift reality check saved');
    openAppDrawer(id);
  };
  $('dwParseDrift').onclick = async () => {
    const notes = $('dwDriftNotes').value.trim();
    if (!notes) { toast('Paste call notes first', true); return; }
    const res = await api(`/api/applications/${id}/drift/parse`, { method: 'POST', body: JSON.stringify({ notes }) });
    toast(res.drift.flags.length ? `Detected ${res.drift.flags.length} role-drift signal(s)!` : 'No drift detected — saved notes.');
    openAppDrawer(id);
    loadPipeline();
  };
  $('dwLogAutopsy').onclick = () => openAutopsyModal(id, a.company);
  $('dwRescore').onclick = async () => {
    await api(`/api/applications/${id}/score`, { method: 'POST' });
    toast('Application re-scored');
    loadPipeline();
    openAppDrawer(id);
  };
  $('dwDelete').onclick = async () => {
    const snapshot = {
      company: a.company,
      role: a.role,
      url: a.url,
      source: a.source,
      location: a.location,
      workMode: a.workMode,
      salaryRange: a.salaryRange,
      priority: a.priority,
      tags: a.tags,
      notes: a.notes,
      companyNotes: a.companyNotes,
      jobDescription: a.jobDescription,
      status: a.status,
      followUpDate: a.followUpDate,
      skipScore: true,
    };
    await api(`/api/applications/${id}`, { method: 'DELETE' });
    $('drawer').classList.add('hidden');
    loadPipeline();
    toast(`Deleted "${a.role}" at ${a.company}`, false, {
      actionLabel: 'Undo',
      duration: 7000,
      onAction: async () => {
        try {
          await api('/api/applications', { method: 'POST', body: JSON.stringify(snapshot) });
          toast('Application restored ✓');
          loadPipeline();
        } catch (err) { toast(err.message, true); }
      },
    });
  };
  $('dwTailorCv').onclick = () => {
    $('drawer').classList.add('hidden');
    switchView('studio');
    switchStudioTab('generate');
    $('stTargetRole').value = a.role || '';
    $('stJd').value = a.jobDescription || '';
    $('studioAppLink').value = a.id;
    toast('Loaded JD into CV Studio — choose formats and click Generate!');
  };
  $('drawerBody').querySelectorAll('[data-dl-ics]').forEach((b) => {
    b.onclick = () => authDownload(`/api/interviews/${b.dataset.dlIcs}/ics`, 'interview.ics');
  });
  $('drawerBody').querySelectorAll('[data-edit-v]').forEach((b) => {
    b.onclick = () => { $('drawer').classList.add('hidden'); switchView('studio'); openVariantEditor(b.dataset.editV); };
  });
  $('drawerBody').querySelectorAll('[data-gen-out]').forEach((b) => {
    b.onclick = async () => {
      const r = await api(`/api/applications/${id}/outreach`, { method: 'POST', body: JSON.stringify({ kind: b.dataset.genOut }) });
      $('dwOutreachBox').textContent = r.content;
      toast(`Draft ready (${r.provider})`);
    };
  });
  $('dwGenPrep').onclick = async () => {
    const prep = await api(`/api/applications/${id}/interview-prep`, { method: 'POST' });
    $('dwPrepBox').innerHTML = renderPrepHtml(prep);
    toast('Interview prep kit generated');
  };
  $('dwAddNote').onclick = async () => {
    const msg = $('dwNoteInput').value.trim();
    if (!msg) return;
    await api(`/api/applications/${id}/notes`, { method: 'POST', body: JSON.stringify({ message: msg }) });
    openAppDrawer(id);
  };
  $('dwAddIv').onclick = () => openModal('Schedule Interview Round', `
    <div class="field"><label>Round Name</label><input id="ivName" placeholder="Technical Screen" /></div>
    <div class="field"><label>Type</label><select id="ivType"><option value="recruiter">Recruiter</option><option value="technical" selected>Technical</option><option value="system_design">System Design</option><option value="behavioral">Behavioral</option><option value="final">Final</option></select></div>
    <div class="field"><label>Date &amp; Time</label><input id="ivAt" type="datetime-local" /></div>
    <div class="field"><label>Interviewers</label><input id="ivWho" placeholder="Alex, Priya" /></div>
    <div class="field"><label>Meeting Link</label><input id="ivUrl" placeholder="https://meet.google.com/…" /></div>
    <button class="btn btn-primary" id="btnSaveIv">Save Round</button>
  `, () => {
    $('btnSaveIv').onclick = async () => {
      const roundName = $('ivName').value.trim();
      if (!roundName) return;
      await api('/api/interviews', {
        method: 'POST',
        body: JSON.stringify({
          applicationId: id,
          roundName,
          roundType: $('ivType').value,
          scheduledAt: $('ivAt').value ? new Date($('ivAt').value).toISOString() : null,
          interviewers: $('ivWho').value.trim(),
          meetingUrl: $('ivUrl').value.trim(),
        }),
      });
      closeModal();
      openAppDrawer(id);
      toast('Interview scheduled');
    };
  });
}

function renderHorizontalBarSvg(title, items, unit = '') {
  if (!items.length) return '';
  const maxVal = Math.max(1, ...items.map((x) => x.value));
  const rowH = 26;
  const labelW = 115;
  const chartW = 280;
  const valW = 54;
  const totalW = labelW + chartW + valW;
  const totalH = items.length * rowH + 6;
  const rows = items.map((item, idx) => {
    const y = idx * rowH + 4;
    const barW = Math.max(2, Math.round((item.value / maxVal) * chartW));
    const safeLabel = esc(String(item.label).slice(0, 18));
    return `<g transform="translate(0,${y})">
      <text x="0" y="14" font-size="11.5" fill="var(--text)" font-weight="600">${safeLabel}</text>
      <rect x="${labelW}" y="4" width="${chartW}" height="14" rx="4" fill="var(--border)" opacity="0.45"></rect>
      <rect x="${labelW}" y="4" width="${barW}" height="14" rx="4" fill="${item.color || 'var(--primary)'}"></rect>
      <text x="${labelW + chartW + 8}" y="14" font-size="11" fill="var(--muted)" font-weight="600">${esc(`${item.value}${unit}`)}</text>
    </g>`;
  }).join('');
  return `<div class="svg-chart-wrap"><div class="hint" style="margin:0 0 6px;font-weight:700;">${esc(title)}</div><svg viewBox="0 0 ${totalW} ${totalH}" role="img" aria-label="${esc(title)}">${rows}</svg></div>`;
}

// ─── Unique Career Insights ──────────────────────────────
async function loadInsights() {
  const [roi, ghost, aut, brief, stats] = await Promise.all([
    api('/api/intelligence/roi'),
    api('/api/intelligence/ghost-rates'),
    api('/api/autopsies'),
    api('/api/intelligence/offer-brief'),
    api('/api/stats'),
  ]);

  const funnel = stats.funnel || {};
  const funnelChart = renderHorizontalBarSvg('Application Funnel', [
    { label: 'Applied', value: funnel.applied || 0, color: '#3b82f6' },
    { label: 'Screening', value: funnel.screening || 0, color: '#6366f1' },
    { label: 'Interviewing', value: funnel.interviewing || 0, color: '#8b5cf6' },
    { label: 'Final', value: funnel.final || 0, color: '#f59e0b' },
    { label: 'Offer', value: funnel.offer || 0, color: '#10b981' },
  ]);
  const roiChart = roi.bySource.length
    ? renderHorizontalBarSvg('Callback Rate by Source', roi.bySource.slice(0, 6).map((r) => ({
      label: r.key,
      value: r.callbackRatePct || 0,
      color: r.callbackRatePct >= 20 ? '#10b981' : '#3b82f6',
    })), '%')
    : '';

  $('roiBox').innerHTML = `
    ${roi.lowSample ? `<div class="warning-box"><strong>Low Sample Guardrail:</strong> ${esc(roi.confidenceNote)}</div>` : `<div class="insights-box">${(roi.insights || []).map((i) => `<div>• ${esc(i)}</div>`).join('')}</div>`}
    ${funnelChart}
    ${roiChart}
    <p class="hint"><strong>Total logged effort:</strong> ${roi.totalHoursSpent} hrs across ${roi.totalApplications} application(s)</p>
    <h4 style="margin:8px 0 4px;font-size:12.5px;">By Source</h4>
    ${roi.bySource.length ? `<table><thead><tr><th>Source</th><th>Apps</th><th>Hrs</th><th>Callback</th><th>/Hr</th></tr></thead><tbody>${roi.bySource.map((r) => `<tr><td>${esc(r.key)}${r.lowSample ? ' <small class="hint">(n&lt;30)</small>' : ''}</td><td>${r.applied}</td><td>${r.hours}</td><td>${r.callbackRatePct}%</td><td>${r.callbacksPerHour}</td></tr>`).join('')}</tbody></table>` : '<p class="hint">No data yet.</p>'}
    <h4 style="margin:10px 0 4px;font-size:12.5px;">By CV Theme</h4>
    ${roi.byTheme.length ? `<table><thead><tr><th>Theme</th><th>Apps</th><th>Callback</th><th>Offers</th></tr></thead><tbody>${roi.byTheme.map((r) => `<tr><td><code>${esc(r.key)}</code></td><td>${r.applied}</td><td>${r.callbackRatePct}%</td><td>${r.offerRatePct}%</td></tr>`).join('')}</tbody></table>` : '<p class="hint">Link CV variants to applications to compare themes.</p>'}`;

  $('ghostBox').innerHTML = `
    <div class="hint" style="margin-bottom:6px;">${esc(ghost.sampleCaveat || '')}</div>
    <h4 style="margin:0 0 4px;font-size:12.5px;">By Company</h4>
    ${ghost.byCompany.length ? `<table><thead><tr><th>Company</th><th>Total</th><th>Ghost %</th><th>Avg Reply</th></tr></thead><tbody>${ghost.byCompany.map((r) => `<tr><td>${esc(r.key)}${r.lowSample ? ' <small class="hint">(anecdotal)</small>' : ''}</td><td>${r.total}</td><td><span class="badge ${r.ghostRatePct >= 50 ? 'badge-red' : r.ghostRatePct > 0 ? 'badge-amber' : 'badge-green'}">${r.ghostRatePct}%</span></td><td>${r.avgResponseDays !== null ? `${r.avgResponseDays}d` : '—'}</td></tr>`).join('')}</tbody></table>` : '<p class="hint">No applications tracked yet.</p>'}
    <h4 style="margin:10px 0 4px;font-size:12.5px;">By Source / ATS</h4>
    ${ghost.bySource.length ? `<table><thead><tr><th>Source</th><th>Total</th><th>Ghost %</th><th>Avg Reply</th></tr></thead><tbody>${ghost.bySource.map((r) => `<tr><td>${esc(r.key)}</td><td>${r.total}</td><td>${r.ghostRatePct}%</td><td>${r.avgResponseDays !== null ? `${r.avgResponseDays}d` : '—'}</td></tr>`).join('')}</tbody></table>` : ''}`;

  const sum = aut.summary || { totalLogged: 0, openWeakSpots: 0, masteredCount: 0, heatmap: [] };
  $('autopsyBox').innerHTML = `
    <div class="btn-row" style="margin-bottom:8px;">
      <span class="badge">Logged: ${sum.totalLogged}</span>
      <span class="badge badge-amber">Open Weak Spots: ${sum.openWeakSpots}</span>
      <span class="badge badge-green">Mastered: ${sum.masteredCount}</span>
    </div>
    ${sum.heatmap.length ? `<div class="kw-chips" style="margin-bottom:10px;">${sum.heatmap.map((h) => `<span class="kw ${h.open ? 'miss' : 'hit'}">${esc(h.topic)} (${h.open} open · conf ${h.avgConfidence}/5)</span>`).join('')}</div>` : ''}
    ${aut.autopsies.length ? aut.autopsies.map((a) => `
      <div class="list-row">
        <div>
          <strong>[${esc(a.topic)}] ${esc(a.question)}</strong> ${a.mastered ? '<span class="badge badge-green">Mastered</span>' : `<span class="badge badge-amber">Conf ${a.confidence}/5</span>`}
          <br><small class="hint">${a.company ? `${esc(a.company)} · ` : ''}${esc(a.whatWentWrong || '')}</small>
        </div>
        <div class="btn-row">
          <button class="btn btn-sm btn-secondary" data-toggle-aut="${a.id}" data-cur="${a.mastered ? '1' : '0'}">${a.mastered ? 'Reopen' : 'Mastered'}</button>
          <button class="btn btn-sm btn-danger" data-del-aut="${a.id}">×</button>
        </div>
      </div>`).join('') : '<p class="hint">No interview autopsies logged yet. Add questions you struggled with and HireOS will drill them before your next interview.</p>'}`;

  $('autopsyBox').querySelectorAll('[data-toggle-aut]').forEach((b) => {
    b.onclick = async () => {
      await api(`/api/autopsies/${b.dataset.toggleAut}`, { method: 'PATCH', body: JSON.stringify({ mastered: b.dataset.cur !== '1' }) });
      loadInsights();
    };
  });
  $('autopsyBox').querySelectorAll('[data-del-aut]').forEach((b) => {
    b.onclick = async () => { await api(`/api/autopsies/${b.dataset.delAut}`, { method: 'DELETE' }); loadInsights(); };
  });

  $('offerBriefBox').innerHTML = `
    <div class="btn-row" style="margin-bottom:8px;">
      <span class="badge ${brief.hasLeverage ? 'badge-green' : 'badge-blue'}">${brief.activeCount} active late-stage process(es)${brief.hasLeverage ? ' · Leverage Ready' : ''}</span>
    </div>
    ${brief.processes.length ? `<table><thead><tr><th>Company</th><th>Role</th><th>Stage</th><th>Comp</th><th>Mode</th><th>Role Drift</th></tr></thead><tbody>${brief.processes.map((p) => `<tr><td><strong>${esc(p.company)}</strong></td><td>${esc(p.role)}</td><td><span class="badge">${esc(p.status)}</span></td><td>${esc(p.salaryRange)}</td><td>${esc(p.workMode)}</td><td>${p.drift.severity === 'none' ? '<span class="badge badge-green">Aligned</span>' : `<span class="badge ${p.drift.severity === 'high' ? 'badge-red' : 'badge-amber'}">${esc(p.drift.severity)} (${p.drift.flags.length})</span>`}</td></tr>`).join('')}</tbody></table>` : ''}
    <pre class="draft-box" style="margin-top:8px;">${esc(brief.script)}</pre>`;
}

function openAutopsyModal(applicationId = null, company = '') {
  openModal('Log Interview Question Autopsy', `
    <div class="field"><label>Question you stumbled on *</label><textarea id="auQ" rows="2" placeholder="e.g., How does Kubernetes handle DNS resolution failures during pod eviction?"></textarea></div>
    <div class="grid-2">
      <div class="field"><label>Topic / Skill Tag</label><input id="auTopic" placeholder="Kubernetes, System Design, SQL…" /></div>
      <div class="field"><label>Confidence (1–5)</label><input id="auConf" type="number" min="1" max="5" value="2" /></div>
    </div>
    <div class="field"><label>Company (optional)</label><input id="auCompany" value="${esc(company)}" /></div>
    <div class="field"><label>What went wrong / Gap</label><textarea id="auWrong" rows="2" placeholder="Forgot CoreDNS ndots behavior…"></textarea></div>
    <div class="field"><label>Better Answer / Study Note</label><textarea id="auBetter" rows="2" placeholder="Key points to hit next time…"></textarea></div>
    <button class="btn btn-primary" id="btnSaveAut">Save to Weak-Spot Loop</button>
  `, () => {
    $('btnSaveAut').onclick = async () => {
      const question = $('auQ').value.trim();
      if (!question) { toast('Question is required', true); return; }
      await api('/api/autopsies', {
        method: 'POST',
        body: JSON.stringify({
          applicationId,
          company: $('auCompany').value.trim() || null,
          question,
          topic: $('auTopic').value.trim() || 'General',
          confidence: Number($('auConf').value) || 2,
          whatWentWrong: $('auWrong').value.trim(),
          betterAnswer: $('auBetter').value.trim(),
        }),
      });
      closeModal();
      toast('Saved! Will auto-inject into your next Interview Prep Kit.');
      if (state.view === 'insights') loadInsights();
    };
  });
}

function renderPrepHtml(p) {
  const drills = (p.weakSpotDrills || []).length
    ? `<strong>Weak-Spot Drills (from past interviews)</strong><ul>${p.weakSpotDrills.map((d) => `<li><em>[${esc(d.topic)}]</em> ${esc(d.question)}</li>`).join('')}</ul>`
    : '';
  return `
    ${drills}
    <strong>Technical Questions</strong><ul>${(p.technicalQuestions || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
    <strong>Behavioral (STAR)</strong><ul>${(p.behavioralQuestions || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
    <strong>Questions to Ask</strong><ul>${(p.questionsToAsk || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul>`;
}

// ─── Leads ───────────────────────────────────────────────
async function loadLeads() {
  const q = $('leadSearch').value.trim();
  const { leads } = await api(`/api/leads${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  state.leads = leads;
  const el = $('leadsList');
  if (!leads.length) {
    state.selectedLeads.clear();
    el.innerHTML = '<p class="empty-state">No leads saved yet. Add a lead or import a job URL.</p>';
    return;
  }
  const visibleIds = new Set(leads.map((l) => l.id));
  for (const id of [...state.selectedLeads]) if (!visibleIds.has(id)) state.selectedLeads.delete(id);
  const selCount = state.selectedLeads.size;
  const allChecked = selCount > 0 && selCount === leads.length;
  const LEAD_STATUSES = ['considering', 'saved', 'applied', 'archived'];
  const bulkBar = selCount ? `<div class="bulk-bar">
    <span class="bulk-count">${selCount} selected</span>
    <select id="bulkLeadStatus">${LEAD_STATUSES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
    <button type="button" class="btn btn-sm btn-secondary" id="btnBulkLeadStatus">Set Status</button>
    <button type="button" class="btn btn-sm btn-danger" id="btnBulkLeadDelete">Delete</button>
    <button type="button" class="btn btn-sm btn-ghost" id="btnBulkLeadClear">Clear</button>
  </div>` : '';
  el.innerHTML = `${bulkBar}<table>
    <thead><tr><th style="width:32px;"><input type="checkbox" class="row-check" id="checkAllLeads" aria-label="Select all leads" ${allChecked ? 'checked' : ''} /></th><th>Role</th><th>Company</th><th>Source</th><th>Mode / Comp</th><th>Status</th><th>Red Flags</th><th>Actions</th></tr></thead>
    <tbody>${leads.map((l) => `<tr>
      <td><input type="checkbox" class="row-check" data-sel-lead="${l.id}" aria-label="Select ${esc(l.role)}" ${state.selectedLeads.has(l.id) ? 'checked' : ''} /></td>
      <td><strong>${esc(l.role)}</strong></td>
      <td>${esc(l.company)}</td>
      <td>${esc(l.source || '—')}</td>
      <td>${esc([l.workMode, l.salaryRange].filter(Boolean).join(' · ') || '—')}</td>
      <td><span class="badge">${esc(l.status)}</span></td>
      <td>${l.jdAnalysis?.redFlags?.length ? `<span class="badge badge-amber">${l.jdAnalysis.redFlags.length} note(s)</span>` : '—'}</td>
      <td class="btn-row">
        ${l.status !== 'applied' ? `<button class="btn btn-sm btn-primary" data-apply-lead="${l.id}">Apply</button>` : ''}
        <button class="btn btn-sm btn-secondary" data-cv-lead="${l.id}">CV Studio</button>
        <button class="btn btn-sm btn-danger" data-del-lead="${l.id}">×</button>
      </td>
    </tr>`).join('')}</tbody></table>`;

  const checkAllLeads = $('checkAllLeads');
  if (checkAllLeads) {
    checkAllLeads.onchange = () => {
      if (checkAllLeads.checked) state.leads.forEach((l) => state.selectedLeads.add(l.id));
      else state.selectedLeads.clear();
      loadLeads();
    };
  }
  el.querySelectorAll('[data-sel-lead]').forEach((cb) => {
    cb.onchange = () => {
      if (cb.checked) state.selectedLeads.add(cb.dataset.selLead);
      else state.selectedLeads.delete(cb.dataset.selLead);
      loadLeads();
    };
  });
  if (selCount) {
    $('btnBulkLeadClear').onclick = () => { state.selectedLeads.clear(); loadLeads(); };
    $('btnBulkLeadStatus').onclick = async () => {
      const status = $('bulkLeadStatus').value;
      try {
        const res = await api('/api/leads/bulk', {
          method: 'POST',
          body: JSON.stringify({ ids: [...state.selectedLeads], action: 'status', status }),
        });
        toast(`Updated ${res.updated} lead(s) to "${status}"`);
        state.selectedLeads.clear();
        loadLeads();
      } catch (err) { toast(err.message, true); }
    };
    $('btnBulkLeadDelete').onclick = async () => {
      if (!confirm(`Delete ${selCount} selected lead(s)?`)) return;
      try {
        const res = await api('/api/leads/bulk', {
          method: 'POST',
          body: JSON.stringify({ ids: [...state.selectedLeads], action: 'delete' }),
        });
        toast(`Deleted ${res.deleted} lead(s)`);
        state.selectedLeads.clear();
        loadLeads();
      } catch (err) { toast(err.message, true); }
    };
  }

  el.querySelectorAll('[data-apply-lead]').forEach((b) => b.onclick = async () => {
    try {
      await api(`/api/leads/${b.dataset.applyLead}/apply`, { method: 'POST' });
      toast('Converted lead to application & scored!');
      loadLeads();
    } catch (e) { toast(e.message, true); }
  });
  el.querySelectorAll('[data-cv-lead]').forEach((b) => b.onclick = () => {
    const l = state.leads.find((x) => x.id === b.dataset.cvLead);
    if (!l) return;
    switchView('studio'); switchStudioTab('generate');
    $('stTargetRole').value = l.role; $('stJd').value = l.jobDescription || '';
    toast('Loaded lead JD into CV Studio');
  });
  el.querySelectorAll('[data-del-lead]').forEach((b) => b.onclick = async () => {
    const id = b.dataset.delLead;
    const snap = state.leads.find((x) => x.id === id);
    await api(`/api/leads/${id}`, { method: 'DELETE' });
    loadLeads();
    if (snap) {
      toast(`Deleted lead "${snap.role}"`, false, {
        actionLabel: 'Undo',
        duration: 7000,
        onAction: async () => {
          try {
            await api('/api/leads', {
              method: 'POST',
              body: JSON.stringify({
                company: snap.company,
                role: snap.role,
                url: snap.url,
                source: snap.source,
                location: snap.location,
                workMode: snap.workMode,
                salaryRange: snap.salaryRange,
                priority: snap.priority,
                notes: snap.notes,
                jobDescription: snap.jobDescription,
                status: snap.status,
              }),
            });
            toast('Lead restored ✓');
            loadLeads();
          } catch (err) { toast(err.message, true); }
        },
      });
    }
  });
}

// ─── Contacts & Referral Outreach Hub ────────────────────
function buildOutreachTemplates(contact, me = {}) {
  const first = String(contact.name || 'there').split(/\s+/)[0];
  const company = contact.company || 'your team';
  const myName = me.name || '[Your Name]';
  const myHeadline = me.headline || 'engineer';
  const link = me.website || (me.social_links && me.social_links[0] ? `https://github.com/${me.social_links[0].username}` : '');
  const linkLine = link ? `\nBackground: ${link}` : '';
  return {
    cold: `Hi ${first},\n\nI noticed the work ${company} is doing and wanted to reach out directly. I'm a ${myHeadline} with hands-on experience closely matching what your team builds.${linkLine}\n\nWould you be open to a quick 10-minute chat or pointing me to the right hiring manager?\n\nBest,\n${myName}`,
    referral: `Hi ${first},\n\nHope your week is going well! I saw an open role at ${company} that lines up closely with my background as a ${myHeadline}. Before I apply cold, would you feel comfortable putting in a quick referral or sharing who owns the team?${linkLine}\n\nTotally understand if not — appreciate your time either way!\n\nBest,\n${myName}`,
    followup: `Hi ${first},\n\nFollowing up briefly on my note about ${company}. I'm still very excited about the team and happy to send over a tailored CV or answer any quick questions.\n\nBest,\n${myName}`,
    thankyou: `Hi ${first},\n\nThanks again for taking the time to speak with me today about ${company}. I enjoyed learning more about the role and how the team works — looking forward to next steps!\n\nBest,\n${myName}`,
  };
}

async function loadContacts() {
  const q = $('contactSearch').value.trim();
  const { contacts } = await api(`/api/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  state.contacts = contacts;
  const REF_STATES = ['none', 'requested', 'referred', 'replied', 'declined'];
  $('contactsList').innerHTML = contacts.length
    ? `<table><thead><tr><th>Name</th><th>Company</th><th>Title</th><th>Type</th><th>Outreach Status</th><th>Last Contact</th><th>Email</th><th>Actions</th></tr></thead>
      <tbody>${contacts.map((c) => `<tr>
        <td><strong>${esc(c.name)}</strong></td><td>${esc(c.company || '—')}</td><td>${esc(c.title || '—')}</td>
        <td><span class="badge">${esc(c.relationship)}</span></td>
        <td><select class="ref-sel" data-ref-id="${c.id}" aria-label="Outreach status for ${esc(c.name)}" style="width:auto;padding:3px 6px;font-size:12px;">${REF_STATES.map((st) => `<option value="${st}" ${c.referralStatus === st ? 'selected' : ''}>${st}</option>`).join('')}</select></td>
        <td>${c.lastContactedAt ? fmtDate(c.lastContactedAt) : '—'}</td>
        <td>${esc(c.email || '—')}</td>
        <td class="btn-row">
          <button type="button" class="btn btn-sm btn-secondary" data-draft-c="${c.id}">Outreach</button>
          <button type="button" class="btn btn-sm btn-danger" data-del-c="${c.id}">×</button>
        </td>
      </tr>`).join('')}</tbody></table>`
    : '<p class="empty-state">No contacts yet. Track recruiters, hiring managers, and referral contacts here.</p>';

  $('contactsList').querySelectorAll('[data-ref-id]').forEach((sel) => {
    sel.onchange = async () => {
      const id = sel.dataset.refId;
      const patch = { referralStatus: sel.value };
      if (['requested', 'replied', 'referred'].includes(sel.value)) {
        patch.lastContactedAt = new Date().toISOString();
      }
      await api(`/api/contacts/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      toast(`Updated outreach status → ${sel.value}`);
      loadContacts();
    };
  });
  $('contactsList').querySelectorAll('[data-draft-c]').forEach((b) => {
    b.onclick = async () => {
      const c = state.contacts.find((x) => x.id === b.dataset.draftC);
      if (!c) return;
      if (!state.masterProfile) {
        state.masterProfile = await api('/api/profile/master').catch(() => null);
      }
      const templates = buildOutreachTemplates(c, (state.masterProfile && state.masterProfile.data) || {});
      openModal(`Outreach Templates — ${c.name}`, `
        <div class="btn-row" style="margin-bottom:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-secondary" data-tpl="cold">Cold DM</button>
          <button type="button" class="btn btn-sm btn-secondary" data-tpl="referral">Referral Ask</button>
          <button type="button" class="btn btn-sm btn-secondary" data-tpl="followup">7-Day Follow-up</button>
          <button type="button" class="btn btn-sm btn-secondary" data-tpl="thankyou">Thank-You</button>
        </div>
        <textarea id="outreachTplText" rows="8" style="width:100%;">${esc(templates.referral)}</textarea>
        <div class="btn-row" style="margin-top:10px;">
          <button type="button" class="btn btn-primary" id="btnCopyMarkSent">Copy &amp; Mark Requested</button>
          <button type="button" class="btn btn-secondary" id="btnCopyOnly">Copy Only</button>
        </div>`, () => {
        $('modalBody').querySelectorAll('[data-tpl]').forEach((tb) => {
          tb.onclick = () => { $('outreachTplText').value = templates[tb.dataset.tpl]; };
        });
        $('btnCopyOnly').onclick = async () => {
          await navigator.clipboard.writeText($('outreachTplText').value).catch(() => {});
          toast('Outreach message copied!');
        };
        $('btnCopyMarkSent').onclick = async () => {
          await navigator.clipboard.writeText($('outreachTplText').value).catch(() => {});
          await api(`/api/contacts/${c.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ referralStatus: 'requested', lastContactedAt: new Date().toISOString() }),
          });
          toast('Copied & marked as requested ✓');
          closeModal();
          loadContacts();
        };
      });
    };
  });
  $('contactsList').querySelectorAll('[data-del-c]').forEach((b) => b.onclick = async () => {
    await api(`/api/contacts/${b.dataset.delC}`, { method: 'DELETE' }); loadContacts();
  });
}

// ─── CV Studio ───────────────────────────────────────────
function skillsArrayToText(arr) {
  return (arr || []).map((g) => `${g.label}: ${g.details}`).join('\n');
}
function textToSkillsArray(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const idx = line.indexOf(':');
    return idx === -1 ? { label: 'Skills', details: line } : { label: line.slice(0, idx).trim(), details: line.slice(idx + 1).trim() };
  }).filter((g) => g.details);
}

function renderRepeatItem(container, type, item = {}) {
  const div = document.createElement('div');
  div.className = 'repeat-item';
  if (type === 'social') {
    const nets = ['LinkedIn', 'GitHub', 'GitLab', 'Portfolio', 'StackOverflow', 'LeetCode', 'X', 'YouTube', 'ORCID', 'Telegram'];
    div.innerHTML = `<div class="btn-row">
      <select class="f-net" style="width:140px;">${nets.map((n) => `<option value="${n}" ${item.network === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <input class="f-user" style="flex:1;" placeholder="username or full URL" value="${esc(item.username || '')}" />
      <button type="button" class="link-btn rm-item">Remove</button>
    </div>`;
  } else if (type === 'custom') {
    div.innerHTML = `<div class="repeat-head"><span>Custom Section</span><button type="button" class="link-btn rm-item">Remove</button></div>
      <input class="f-ctitle" placeholder="Section Title (e.g., Awards, Publications, Volunteer, Languages)" value="${esc(item.title || '')}" />
      <textarea class="f-citems" rows="3" style="margin-top:6px;" placeholder="One item or bullet per line…">${esc((item.items || []).join('\n'))}</textarea>`;
  } else if (type === 'exp') {
    div.innerHTML = `<div class="repeat-head"><span>Role</span><button type="button" class="link-btn rm-item">Remove</button></div>
      <div class="grid-2">
        <input class="f-company" placeholder="Company" value="${esc(item.company || '')}" />
        <input class="f-position" placeholder="Title" value="${esc(item.position || '')}" />
        <input class="f-location" placeholder="Location" value="${esc(item.location || '')}" />
        <div class="btn-row"><input class="f-start" placeholder="Start (2022-01)" value="${esc(item.start_date || '')}" /><input class="f-end" placeholder="End (present)" value="${esc(item.end_date || 'present')}" /></div>
      </div>
      <input class="f-summary" style="margin-top:6px;" placeholder="Optional 1-line role summary / scope…" value="${esc(item.summary || '')}" />
      <textarea class="f-bullets" rows="3" style="margin-top:6px;" placeholder="One achievement bullet per line…">${esc((item.highlights || []).join('\n'))}</textarea>`;
  } else if (type === 'proj') {
    div.innerHTML = `<div class="repeat-head"><span>Project</span><button type="button" class="link-btn rm-item">Remove</button></div>
      <div class="grid-2">
        <input class="f-name" placeholder="Project Name" value="${esc(item.name || '')}" />
        <input class="f-url" placeholder="URL (optional)" value="${esc(item.url || '')}" />
      </div>
      <input class="f-summary" style="margin-top:6px;" placeholder="Optional 1-line project summary…" value="${esc(item.summary || '')}" />
      <textarea class="f-bullets" rows="2" style="margin-top:6px;" placeholder="One bullet per line…">${esc((item.highlights || []).join('\n'))}</textarea>`;
  } else {
    div.innerHTML = `<div class="repeat-head"><span>Education</span><button type="button" class="link-btn rm-item">Remove</button></div>
      <div class="grid-2">
        <input class="f-inst" placeholder="Institution" value="${esc(item.institution || '')}" />
        <input class="f-deg" placeholder="Degree (e.g., B.S.)" value="${esc(item.degree || '')}" />
        <input class="f-area" placeholder="Field of Study" value="${esc(item.area || '')}" />
        <input class="f-date" placeholder="Year / Range" value="${esc(item.date || item.end_date || '')}" />
      </div>
      <input class="f-summary" style="margin-top:6px;" placeholder="Optional GPA, honors, or coursework…" value="${esc(item.summary || '')}" />`;
  }
  div.querySelector('.rm-item').onclick = () => div.remove();
  container.appendChild(div);
}

function populateMasterForm(data = {}) {
  $('mpName').value = data.name || '';
  $('mpHeadline').value = data.headline || '';
  $('mpEmail').value = data.email || '';
  $('mpPhone').value = data.phone || '';
  $('mpLocation').value = data.location || '';
  $('mpWebsite').value = data.website || '';
  $('mpSocialList').innerHTML = '';
  (data.social_links || []).forEach((s) => renderRepeatItem($('mpSocialList'), 'social', s));
  $('mpSummary').value = data.summary || '';
  $('mpSkills').value = skillsArrayToText(data.skills);
  renderSkillChips();
  $('mpCerts').value = (data.certifications || []).join('\n');

  $('mpExpList').innerHTML = '';
  (data.experience || []).forEach((e) => renderRepeatItem($('mpExpList'), 'exp', e));
  $('mpProjList').innerHTML = '';
  (data.projects || []).forEach((p) => renderRepeatItem($('mpProjList'), 'proj', p));
  $('mpEduList').innerHTML = '';
  (data.education || []).forEach((e) => renderRepeatItem($('mpEduList'), 'edu', e));
  $('mpCustomList').innerHTML = '';
  (data.custom_sections || []).forEach((cs) => renderRepeatItem($('mpCustomList'), 'custom', cs));
}

function collectMasterForm() {
  return {
    name: $('mpName').value.trim(),
    headline: $('mpHeadline').value.trim(),
    email: $('mpEmail').value.trim(),
    phone: $('mpPhone').value.trim(),
    location: $('mpLocation').value.trim(),
    website: $('mpWebsite').value.trim(),
    social_links: [...$('mpSocialList').querySelectorAll('.repeat-item')].map((el) => ({
      network: el.querySelector('.f-net').value,
      username: el.querySelector('.f-user').value.trim(),
    })).filter((s) => s.username),
    summary: $('mpSummary').value.trim(),
    skills: textToSkillsArray($('mpSkills').value),
    experience: [...$('mpExpList').querySelectorAll('.repeat-item')].map((el) => ({
      company: el.querySelector('.f-company').value.trim(),
      position: el.querySelector('.f-position').value.trim(),
      location: el.querySelector('.f-location').value.trim(),
      start_date: el.querySelector('.f-start').value.trim(),
      end_date: el.querySelector('.f-end').value.trim(),
      summary: el.querySelector('.f-summary').value.trim(),
      highlights: el.querySelector('.f-bullets').value.split('\n').map((l) => l.trim()).filter(Boolean),
    })).filter((e) => e.company || e.position),
    projects: [...$('mpProjList').querySelectorAll('.repeat-item')].map((el) => ({
      name: el.querySelector('.f-name').value.trim(),
      url: el.querySelector('.f-url').value.trim(),
      summary: el.querySelector('.f-summary').value.trim(),
      highlights: el.querySelector('.f-bullets').value.split('\n').map((l) => l.trim()).filter(Boolean),
    })).filter((p) => p.name),
    education: [...$('mpEduList').querySelectorAll('.repeat-item')].map((el) => ({
      institution: el.querySelector('.f-inst').value.trim(),
      degree: el.querySelector('.f-deg').value.trim(),
      area: el.querySelector('.f-area').value.trim(),
      date: el.querySelector('.f-date').value.trim(),
      summary: el.querySelector('.f-summary').value.trim(),
    })).filter((e) => e.institution || e.area),
    certifications: $('mpCerts').value.split('\n').map((l) => l.trim()).filter(Boolean),
    custom_sections: [...$('mpCustomList').querySelectorAll('.repeat-item')].map((el) => ({
      title: el.querySelector('.f-ctitle').value.trim(),
      items: el.querySelector('.f-citems').value.split('\n').map((l) => l.trim()).filter(Boolean),
    })).filter((cs) => cs.title && cs.items.length),
  };
}

async function loadStudio() {
  const [master, profilesRes, themesRes, appsRes, varsRes] = await Promise.all([
    api('/api/profile/master'),
    api('/api/profiles'),
    api('/api/themes'),
    api('/api/applications'),
    api('/api/cv/variants'),
  ]);
  state.masterProfile = master;
  state.profiles = profilesRes.profiles || [master];
  state.themes = themesRes.themes;
  state.strategies = themesRes.strategies;
  state.applications = appsRes.applications;
  state.variants = varsRes.variants;

  let initialProfileData = master.data || {};
  if (!initialProfileData.name) {
    try {
      const savedDraft = JSON.parse(localStorage.getItem('hireos_master_draft') || 'null');
      if (savedDraft && typeof savedDraft === 'object' && (savedDraft.name || savedDraft.email || savedDraft.headline)) {
        initialProfileData = savedDraft;
        toast('Restored unsaved Master Profile draft', 'info');
      }
    } catch { /* ignore corrupt draft */ }
  }
  populateMasterForm(initialProfileData);
  renderMasterStatusStrip(master);
  $('profileSwitcher').innerHTML = state.profiles.map((p) => `<option value="${p.id}" ${p.id === master.id ? 'selected' : ''}>${p.isMaster ? '★ ' : ''}${esc(p.label)}</option>`).join('');
  $('variantCountBadge').textContent = state.variants.length;

  const appOpts = `<option value="">None (standalone)</option>${state.applications.map((a) => `<option value="${a.id}">${esc(a.company)} — ${esc(a.role)}</option>`).join('')}`;
  $('studioAppLink').innerHTML = appOpts;
  $('edAppLink').innerHTML = appOpts;

  $('edTheme').innerHTML = state.themes.map((t) => `<option value="${t.id}">${esc(t.name)} — ${esc(t.badge)}</option>`).join('');

  if (!$('strategyCheckboxes').dataset.init) {
    $('strategyCheckboxes').dataset.init = '1';
    $('strategyCheckboxes').innerHTML = state.strategies.map((s, i) => `
      <label class="strategy-item">
        <input type="checkbox" class="strat-check" value="${s.id}" data-theme="${s.theme}" data-name="${esc(s.name)}" ${i < 4 ? 'checked' : ''} />
        <div><strong>${esc(s.name)}</strong><small>${esc(s.description)} (Theme: <code>${s.theme}</code>)</small></div>
      </label>`).join('');
  }
  renderVariantsGrid();
}

function renderMasterStatusStrip(profileObj) {
  const d = (profileObj && profileObj.data) || {};
  const filled = [d.name, d.email, d.headline, d.summary, (d.skills || []).length, (d.experience || []).length, (d.education || []).length].filter(Boolean).length;
  const pct = Math.round((filled / 7) * 100);
  const when = profileObj && profileObj.updatedAt ? new Date(profileObj.updatedAt).toLocaleString() : 'Never';
  const strip = $('masterStatusStrip');
  if (!strip) return;
  strip.innerHTML = d.name
    ? `<span><strong>Saved:</strong> ${esc(profileObj.label || 'Master Profile')} (${esc(d.name)}) · <strong>${pct}%</strong> core filled · Updated ${esc(when)}</span><span class="badge badge-green">Editable &amp; Persisted</span>`
    : `<span><strong>No Master Profile saved yet</strong> — upload your CV or fill details below, then click <strong>Save Master</strong>.</span><span class="badge badge-amber">Empty</span>`;
}

function renderVariantsGrid() {
  const el = $('variantsGrid');
  $('variantCountBadge').textContent = state.variants.length;
  if (!state.variants.length) {
    el.innerHTML = '<p class="empty-state">No CV variants generated yet. Fill in your details + JD and click <strong>Generate CV Variants</strong>.</p>';
    return;
  }
  el.innerHTML = state.variants.map((v) => {
    const score = v.atsReport?.overall_score ?? '—';
    const kwPct = v.atsReport?.keyword_match_pct ?? '—';
    return `<div class="variant-card ${v.isPicked ? 'picked' : ''}">
      <div class="variant-head">
        <div>
          <strong>${esc(v.name)}</strong> ${v.isPicked ? '<span class="badge badge-green">Picked</span>' : ''}<br>
          <small class="hint">Theme: <code>${esc(v.theme)}</code> · ~${v.atsReport?.estimated_pages ?? 1}p</small>
        </div>
        <div class="variant-score">${score}%</div>
      </div>
      <div class="hint">Keywords matched: <strong>${kwPct}%</strong> (${v.atsReport?.matched_keywords?.length || 0}/${v.atsReport?.jd_keywords?.length || 0}) · ${v.aiUsed ? 'AI-tailored' : 'Deterministic ATS'}</div>
      ${v.diffWarnings?.length ? `<div class="warning-box" style="margin:0;">${v.diffWarnings.length} verification warning(s) — inspect in Editor</div>` : ''}
      <div class="btn-row">
        <button class="btn btn-sm btn-primary" data-edit-var="${v.id}">Edit &amp; Preview</button>
        <button class="btn btn-sm btn-secondary" data-audit-var="${v.id}">Audit</button>
        <button class="btn btn-sm btn-secondary" data-pick-var="${v.id}">${v.isPicked ? 'Winner' : 'Pick'}</button>
        <button class="btn btn-sm btn-ghost" data-dup-var="${v.id}">Copy</button>
        <button type="button" class="btn btn-sm btn-ghost" data-exp-var="${v.id}:pdf">PDF</button>
        <button type="button" class="btn btn-sm btn-ghost" data-exp-var="${v.id}:docx">DOCX</button>
        <button class="btn btn-sm btn-danger" data-del-var="${v.id}">×</button>
      </div>
    </div>`;
  }).join('');

  el.querySelectorAll('[data-exp-var]').forEach((b) => {
    b.onclick = () => {
      const [id, fmt] = b.dataset.expVar.split(':');
      authDownload(`/api/cv/variants/${id}/export/${fmt}`, `cv.${fmt}`, { openInTab: fmt === 'pdf' });
    };
  });

  el.querySelectorAll('[data-edit-var]').forEach((b) => b.onclick = () => openVariantEditor(b.dataset.editVar));
  el.querySelectorAll('[data-audit-var]').forEach((b) => b.onclick = async () => {
    await openVariantEditor(b.dataset.auditVar);
    $('btnEdLandmines').click();
  });
  el.querySelectorAll('[data-pick-var]').forEach((b) => b.onclick = async () => {
    await api(`/api/cv/variants/${b.dataset.pickVar}/pick`, { method: 'POST', body: JSON.stringify({}) });
    toast('Marked as winning CV variant!');
    loadStudio();
  });
  el.querySelectorAll('[data-dup-var]').forEach((b) => b.onclick = async () => {
    await api(`/api/cv/variants/${b.dataset.dupVar}/duplicate`, { method: 'POST' });
    toast('Duplicated variant');
    loadStudio();
  });
  el.querySelectorAll('[data-del-var]').forEach((b) => b.onclick = async () => {
    await api(`/api/cv/variants/${b.dataset.delVar}`, { method: 'DELETE' });
    if (state.activeVariant?.id === b.dataset.delVar) state.activeVariant = null;
    loadStudio();
  });
}

async function openVariantEditor(id) {
  const v = await api(`/api/cv/variants/${id}`);
  state.activeVariant = v;
  switchStudioTab('editor');
  $('editorEmpty').classList.add('hidden');
  $('editorWorkspace').classList.remove('hidden');

  $('edTitle').textContent = v.name;
  $('edName').value = v.name;
  $('edTheme').value = v.theme;
  $('edColor').value = v.accentColor || '';
  $('edPageSize').value = v.pageSize || 'us-letter';
  $('edBoldKw').checked = Boolean(v.boldMatchedKeywords);
  $('edSectionOrder').value = (v.profile.section_order || ['summary', 'experience', 'skills', 'projects', 'education', 'certifications', 'custom_sections']).join(', ');
  $('edPName').value = v.profile.name || '';
  $('edPHeadline').value = v.profile.headline || '';
  $('edPSummary').value = v.profile.summary || '';
  $('edPSkills').value = skillsArrayToText(v.profile.skills);
  $('edPCerts').value = (v.profile.certifications || []).join('\n');
  $('edAppLink').value = v.applicationId || '';

  $('edExpEditor').innerHTML = '';
  (v.profile.experience || []).forEach((e) => renderRepeatItem($('edExpEditor'), 'exp', e));
  $('edProjEditor').innerHTML = '';
  (v.profile.projects || []).forEach((p) => renderRepeatItem($('edProjEditor'), 'proj', p));
  $('edCustomEditor').innerHTML = '';
  (v.profile.custom_sections || []).forEach((cs) => renderRepeatItem($('edCustomEditor'), 'custom', cs));

  renderEditorMeta(v.atsReport, v.diffWarnings);
  scheduleLivePreview();
}

function collectEditorProfile() {
  const base = JSON.parse(JSON.stringify(state.activeVariant.profile || {}));
  base.name = $('edPName').value.trim();
  base.headline = $('edPHeadline').value.trim();
  base.summary = $('edPSummary').value.trim();
  base.skills = textToSkillsArray($('edPSkills').value);
  base.certifications = $('edPCerts').value.split('\n').map((l) => l.trim()).filter(Boolean);
  base.section_order = $('edSectionOrder').value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  base.experience = [...$('edExpEditor').querySelectorAll('.repeat-item')].map((el) => ({
    company: el.querySelector('.f-company').value.trim(),
    position: el.querySelector('.f-position').value.trim(),
    location: el.querySelector('.f-location').value.trim(),
    start_date: el.querySelector('.f-start').value.trim(),
    end_date: el.querySelector('.f-end').value.trim(),
    summary: el.querySelector('.f-summary').value.trim(),
    highlights: el.querySelector('.f-bullets').value.split('\n').map((l) => l.trim()).filter(Boolean),
  })).filter((e) => e.company || e.position);
  base.projects = [...$('edProjEditor').querySelectorAll('.repeat-item')].map((el) => ({
    name: el.querySelector('.f-name').value.trim(),
    url: el.querySelector('.f-url').value.trim(),
    summary: el.querySelector('.f-summary').value.trim(),
    highlights: el.querySelector('.f-bullets').value.split('\n').map((l) => l.trim()).filter(Boolean),
  })).filter((p) => p.name);
  base.custom_sections = [...$('edCustomEditor').querySelectorAll('.repeat-item')].map((el) => ({
    title: el.querySelector('.f-ctitle').value.trim(),
    items: el.querySelector('.f-citems').value.split('\n').map((l) => l.trim()).filter(Boolean),
  })).filter((cs) => cs.title && cs.items.length);
  return base;
}

function renderEditorMeta(report, warnings) {
  if (report) {
    let words;
    try {
      const p = collectEditorProfile();
      const flat = [
        p.name, p.headline, p.summary,
        ...(p.skills || []).map((s) => `${s.label} ${s.details}`),
        ...(p.experience || []).flatMap((e) => [e.company, e.position, e.summary, ...(e.highlights || [])]),
        ...(p.projects || []).flatMap((x) => [x.name, x.summary, ...(x.highlights || [])]),
        ...(p.certifications || []),
      ].filter(Boolean).join(' ');
      words = flat.trim() ? flat.trim().split(/\s+/).length : 0;
    } catch { words = 0; }
    const estPages = report.estimated_pages || Math.max(0.4, Math.round((words / 520) * 100) / 100);
    const fillPct = Math.min(100, Math.round((estPages / 2) * 100));
    const isNearSpill = estPages > 1.0 && estPages <= 1.28;
    const isTooLong = estPages > 2.05;
    const barColor = isTooLong ? 'var(--red)' : isNearSpill ? 'var(--amber)' : 'var(--green)';
    const fitTip = isTooLong
      ? 'Over 2 pages — trim older bullets to keep recruiters reading.'
      : isNearSpill
        ? 'Spills just past 1 page — trimming 2–3 bullets gives a crisp 1-page CV!'
        : estPages <= 1.0
          ? 'Clean 1-page fit ✓'
          : 'Balanced 2-page fit ✓';

    $('edAtsSummary').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong>ATS Score: ${report.overall_score}% (Keywords: ${report.keyword_match_pct}%)</strong>
        <span class="hint" style="margin:0;">${words} words · ~${estPages} page(s)</span>
      </div>
      <div class="page-fit-wrap">
        <div class="page-fit-label"><span>Page-Fit Meter (1p / 2p target)</span><strong style="color:${barColor};">${fitTip}</strong></div>
        <div class="page-fit-track"><div class="page-fit-fill" style="width:${fillPct}%;background:${barColor};"></div></div>
      </div>
      <div class="kw-chips" style="margin-top:8px;">
        ${(report.matched_keywords || []).slice(0, 12).map((k) => `<span class="kw hit">${esc(k)}</span>`).join('')}
        ${(report.missing_keywords || []).slice(0, 8).map((k) => `<span class="kw miss">${esc(k)}</span>`).join('')}
      </div>`;
  }
  if (warnings && warnings.length) {
    $('edWarnings').classList.remove('hidden');
    $('edWarnings').innerHTML = `<strong>Verify before sending:</strong> ${warnings.map((w) => esc(w.message)).join(' · ')}`;
  } else {
    $('edWarnings').classList.add('hidden');
  }
}

function scheduleLivePreview() {
  if (!state.activeVariant) return;
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(async () => {
    try {
      const res = await api('/api/cv/preview', {
        method: 'POST',
        body: JSON.stringify({
          profile: collectEditorProfile(),
          theme: $('edTheme').value,
          pageSize: $('edPageSize').value,
          accentColor: $('edColor').value.trim(),
          boldMatchedKeywords: $('edBoldKw').checked,
          jobDescription: state.activeVariant.jobDescription,
          extraSkillsText: state.activeVariant.extraSkillsText,
          strategy: state.activeVariant.strategy,
        }),
      });
      $('cvPreviewFrame').srcdoc = res.html;
      renderEditorMeta(res.atsReport, res.diffWarnings);
    } catch { /* ignore transient preview errors */ }
  }, 280);
}

// ─── Settings ────────────────────────────────────────────
async function loadSettings() {
  const info = await api('/api/info');
  $('settingsStatus').innerHTML = `
    <div class="list-row"><span>Version</span><strong>${esc(info.app)} v${esc(info.version)}</strong></div>
    <div class="list-row"><span>Auth Token Protection</span><strong>${info.authRequired ? 'Enabled' : 'Disabled (open local mode)'}</strong></div>
    <div class="list-row"><span>Active AI Provider</span><strong>${esc(info.ai.activeProvider)}</strong></div>
    ${Object.entries(info.ai.providers).map(([k, v]) => `<div class="list-row"><span>${esc(k)} (${esc(v.model)})</span><span class="badge ${v.configured ? 'badge-green' : ''}">${v.configured ? 'Configured' : 'Not set'}</span></div>`).join('')}`;
  renderLayoutPanel();
  try {
    const hook = await api('/api/webhooks');
    const inp = $('webhookUrlInput');
    if (inp) inp.value = hook.url || '';
  } catch { /* ignore */ }
}

// ─── Modal helper ────────────────────────────────────────
function openModal(title, html, bind) {
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modalBackdrop').classList.remove('hidden');
  if (bind) bind();
}
function closeModal() { $('modalBackdrop').classList.add('hidden'); }

function openAddJobModal(isLead = false) {
  openModal(isLead ? 'Add Job Lead' : 'Add Application', `
    <div class="field">
      <label>Paste Job URL to Auto-Fill (optional — works across ATS &amp; career sites)</label>
      <div class="btn-row">
        <input id="mUrl" type="url" style="flex:1;" placeholder="https://boards.greenhouse.io/company/jobs/…" />
        <button type="button" class="btn btn-sm btn-secondary" id="mFetchUrl">Auto-Fill</button>
      </div>
      <div id="mUrlStatus" class="hint" style="margin:4px 0 0;"></div>
    </div>
    <div class="grid-2">
      <div class="field"><label>Company *</label><input id="mCompany" /></div>
      <div class="field"><label>Role *</label><input id="mRole" /></div>
      <div class="field"><label>Source</label><input id="mSource" placeholder="LinkedIn, Greenhouse, Referral…" /></div>
      <div class="field"><label>Location / Mode</label><input id="mLocation" placeholder="Remote / NYC" /></div>
    </div>
    <div class="field"><label>Salary Range (optional)</label><input id="mSalary" placeholder="$150k - $180k" /></div>
    <div class="field"><label>Job Description</label><textarea id="mJd" rows="5" placeholder="Auto-filled from URL or paste JD for AI scoring &amp; red-flag checks…"></textarea></div>
    <button class="btn btn-primary" id="mSaveJob">${isLead ? 'Save Lead' : 'Add & Score Application'}</button>
  `, () => {
    $('mFetchUrl').onclick = async () => {
      const url = $('mUrl').value.trim();
      if (!url) { toast('Paste a job URL first', true); return; }
      const btn = $('mFetchUrl');
      const status = $('mUrlStatus');
      btn.disabled = true; btn.textContent = 'Fetching…';
      status.textContent = '';
      try {
        const res = await api('/api/jd/import-url', { method: 'POST', body: JSON.stringify({ url }) });
        if (res.company) $('mCompany').value = res.company;
        if (res.role) $('mRole').value = res.role;
        if (res.source) $('mSource').value = res.source;
        if (res.location) $('mLocation').value = res.location;
        if (res.salaryRange) $('mSalary').value = res.salaryRange;
        if (res.jobDescription) $('mJd').value = res.jobDescription;
        status.textContent = `Extracted via ${res.extractor} (${(res.keywords || []).length} keywords detected).`;
        toast('Job details auto-filled!');
      } catch (e) {
        status.textContent = e.message;
        toast('Could not auto-fetch — paste JD text below', true);
      } finally {
        btn.disabled = false; btn.textContent = 'Auto-Fill';
      }
    };
    $('mSaveJob').onclick = async () => {
      const payload = {
        company: $('mCompany').value.trim(),
        role: $('mRole').value.trim(),
        source: $('mSource').value.trim(),
        location: $('mLocation').value.trim(),
        salaryRange: $('mSalary').value.trim(),
        url: $('mUrl').value.trim(),
        jobDescription: $('mJd').value.trim(),
      };
      if (!payload.company || !payload.role) { toast('Company and role are required', true); return; }
      try {
        await api(isLead ? '/api/leads' : '/api/applications', { method: 'POST', body: JSON.stringify(payload) });
        closeModal();
        toast(isLead ? 'Lead saved!' : 'Application added & scored!');
        isLead ? loadLeads() : loadPipeline();
      } catch (e) { toast(e.message, true); }
    };
  });
}

// ─── Wire up events ──────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  document.querySelectorAll('.nav-btn').forEach((b) => b.onclick = () => switchView(b.dataset.view));
  document.querySelectorAll('[data-jump-view]').forEach((b) => b.onclick = () => switchView(b.dataset.jumpView));
  document.querySelectorAll('.subtab').forEach((b) => b.onclick = () => switchStudioTab(b.dataset.studioTab));

  // Portals controls
  $('btnAddPortal').onclick = () => openPortalModal(null);
  $('btnPortalChatSend').onclick = () => runPortalChat();
  $('portalChatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runPortalChat(); });
  document.querySelectorAll('[data-chat-prompt]').forEach((b) => {
    b.onclick = () => { $('portalChatInput').value = b.dataset.chatPrompt; runPortalChat(); };
  });
  ['portalRoleQuery', 'portalLocQuery', 'portalFilterText'].forEach((id) => $(id).addEventListener('input', () => loadPortals()));
  $('portalRegionFilter').onchange = () => loadPortals();
  $('portalRemoteOnly').onchange = () => loadPortals();
  document.querySelectorAll('.seg-btn').forEach((b) => b.onclick = () => {
    document.querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    state.pipeMode = b.dataset.pipeMode;
    renderPipeline();
  });

  $('btnUnlock').onclick = async () => {
    state.token = $('authTokenInput').value.trim();
    localStorage.setItem('hireos_token', state.token);
    $('authGate').classList.add('hidden');
    boot();
  };
  $('btnCloseDrawer').onclick = () => $('drawer').classList.add('hidden');
  $('btnCloseModal').onclick = closeModal;
  $('btnQuickAddApp').onclick = () => openAddJobModal(false);
  $('btnNewLead').onclick = () => openAddJobModal(true);

  $('btnEditGoals').onclick = () => openModal('Weekly Goals', `
    <div class="field"><label>Weekly Applications Target</label><input id="gApps" type="number" value="10" min="1" /></div>
    <div class="field"><label>Weekly Networking Touches</label><input id="gNet" type="number" value="5" min="0" /></div>
    <button class="btn btn-primary" id="btnSaveGoals">Save Goals</button>
  `, () => {
    $('btnSaveGoals').onclick = async () => {
      await api('/api/goals', { method: 'PUT', body: JSON.stringify({ applications: Number($('gApps').value), networking: Number($('gNet').value) }) });
      closeModal(); loadDashboard(); toast('Goals updated');
    };
  });

  $('pipeSearch').oninput = () => loadPipeline();
  $('pipeStatusFilter').onchange = () => loadPipeline();
  $('pipeSort').onchange = () => loadPipeline();
  $('leadSearch').oninput = () => loadLeads();
  $('contactSearch').oninput = () => loadContacts();

  $('btnImportUrl').onclick = () => openModal('Import Job from Any URL', `
    <div class="field">
      <label>Public Job Posting URL</label>
      <input id="impUrl" type="url" placeholder="https://boards.greenhouse.io/… or Lever, Ashby, Workday, career site" />
    </div>
    <div id="impPreview" class="insights-box hidden"></div>
    <div class="btn-row">
      <button class="btn btn-primary" id="btnRunImportUrl">Fetch Details</button>
      <button class="btn btn-secondary hidden" id="btnImpSaveLead">Save as Lead</button>
      <button class="btn btn-secondary hidden" id="btnImpToStudio">Open in CV Studio</button>
    </div>
  `, () => {
    let fetched = null;
    $('btnRunImportUrl').onclick = async () => {
      const btn = $('btnRunImportUrl');
      btn.disabled = true; btn.textContent = 'Fetching…';
      try {
        fetched = await api('/api/jd/import-url', { method: 'POST', body: JSON.stringify({ url: $('impUrl').value.trim() }) });
        $('impPreview').classList.remove('hidden');
        $('impPreview').innerHTML = `
          <div><strong>${esc(fetched.role || 'Role detected')}</strong>${fetched.company ? ` — ${esc(fetched.company)}` : ''}</div>
          <div class="hint" style="margin:2px 0;">Source: ${esc(fetched.source || '—')} · ${esc(fetched.location || 'location unspecified')} · ${esc(fetched.salaryRange || 'no salary listed')} · via <code>${esc(fetched.extractor)}</code></div>
          <div class="kw-chips">${(fetched.keywords || []).slice(0, 12).map((k) => `<span class="kw">${esc(k)}</span>`).join('')}</div>`;
        $('btnImpSaveLead').classList.remove('hidden');
        $('btnImpToStudio').classList.remove('hidden');
        toast('Extracted job details!');
      } catch (e) {
        $('impPreview').classList.remove('hidden');
        $('impPreview').innerHTML = `<strong>Couldn't auto-fetch:</strong> ${esc(e.message)}`;
      } finally {
        btn.disabled = false; btn.textContent = 'Fetch Details';
      }
    };
    $('btnImpSaveLead').onclick = async () => {
      if (!fetched) return;
      try {
        await api('/api/leads', {
          method: 'POST',
          body: JSON.stringify({
            company: fetched.company || 'Unknown Company',
            role: fetched.role || 'Target Role',
            url: fetched.url,
            source: fetched.source,
            location: fetched.location,
            workMode: fetched.workMode,
            salaryRange: fetched.salaryRange,
            jobDescription: fetched.jobDescription,
          }),
        });
        closeModal(); loadLeads(); toast('Saved extracted job as Lead!');
      } catch (e) { toast(e.message, true); }
    };
    $('btnImpToStudio').onclick = () => {
      if (!fetched) return;
      closeModal(); switchView('studio'); switchStudioTab('generate');
      $('stJobUrl').value = fetched.url || '';
      $('stTargetRole').value = fetched.role || '';
      $('stJd').value = fetched.jobDescription || '';
      toast('Loaded extracted JD into CV Studio!');
    };
  });

  $('btnNewContact').onclick = () => openModal('Add Contact / Referral', `
    <div class="grid-2">
      <div class="field"><label>Name *</label><input id="cName" /></div>
      <div class="field"><label>Company</label><input id="cCompany" /></div>
      <div class="field"><label>Title</label><input id="cTitle" placeholder="Senior Recruiter" /></div>
      <div class="field"><label>Relationship</label><select id="cRel"><option value="recruiter">Recruiter</option><option value="hiring_manager">Hiring Manager</option><option value="referral">Referral</option><option value="peer">Peer</option></select></div>
    </div>
    <div class="field"><label>Email</label><input id="cEmail" type="email" /></div>
    <div class="field"><label>LinkedIn URL</label><input id="cLi" /></div>
    <button class="btn btn-primary" id="btnSaveContact">Save Contact</button>
  `, () => {
    $('btnSaveContact').onclick = async () => {
      const name = $('cName').value.trim();
      if (!name) return;
      await api('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({
          name, company: $('cCompany').value.trim(), title: $('cTitle').value.trim(),
          relationship: $('cRel').value, email: $('cEmail').value.trim(), linkedinUrl: $('cLi').value.trim(),
        }),
      });
      closeModal(); loadContacts(); toast('Contact saved');
    };
  });

  // Studio controls
  $('inputUploadCv').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const status = $('cvUploadStatus');
    status.classList.remove('hidden');
    status.innerHTML = `Parsing <strong>${esc(file.name)}</strong>…`;
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      const res = await api('/api/profile/import-cv', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          contentBase64: dataUrl,
          saveToMaster: true,
          useAi: true,
        }),
      });
      populateMasterForm(res.profile || {});
      const warnHtml = (res.warnings || []).length
        ? `<div style="margin-top:4px;"><strong>Check:</strong> ${res.warnings.map((w) => esc(w)).join(' · ')}</div>`
        : '';
      status.innerHTML = `<div><strong>Loaded &amp; saved from ${esc(file.name)}</strong> (via <code>${esc(res.provider)}</code>) — review fields below and add anything missing.</div>${warnHtml}`;
      toast('CV uploaded & Master Profile auto-filled!');
    } catch (err) {
      status.innerHTML = `<strong>Upload failed:</strong> ${esc(err.message)}`;
      toast(err.message, true);
    }
    e.target.value = '';
  };

  $('btnFetchStudioUrl').onclick = async () => {
    const url = $('stJobUrl').value.trim();
    if (!url) { toast('Paste a job URL first', true); return; }
    const btn = $('btnFetchStudioUrl');
    btn.disabled = true; btn.textContent = 'Fetching…';
    try {
      const res = await api('/api/jd/import-url', { method: 'POST', body: JSON.stringify({ url }) });
      if (res.role) $('stTargetRole').value = res.role;
      if (res.jobDescription) $('stJd').value = res.jobDescription;
      const box = $('jdInsightsBox');
      box.classList.remove('hidden');
      box.innerHTML = `
        <div><strong>Fetched:</strong> ${esc(res.role || 'Role')}${res.company ? ` @ ${esc(res.company)}` : ''} · <code>${esc(res.extractor)}</code></div>
        <div><strong>Mode:</strong> ${esc(res.workMode || 'unspecified')} · <strong>Salary:</strong> ${esc(res.salaryRange || 'not listed')}</div>
        <div class="kw-chips">${(res.keywords || []).map((k) => `<span class="kw">${esc(k)}</span>`).join('')}</div>`;
      toast('Job details fetched into CV Studio!');
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false; btn.textContent = 'Fetch Details';
    }
  };

  $('btnAddSocial').onclick = () => renderRepeatItem($('mpSocialList'), 'social');
  $('btnAddExp').onclick = () => renderRepeatItem($('mpExpList'), 'exp');
  $('btnAddProj').onclick = () => renderRepeatItem($('mpProjList'), 'proj');
  $('btnAddEdu').onclick = () => renderRepeatItem($('mpEduList'), 'edu');
  $('btnAddCustom').onclick = () => renderRepeatItem($('mpCustomList'), 'custom');
  $('btnEdAddExp').onclick = () => { renderRepeatItem($('edExpEditor'), 'exp'); scheduleLivePreview(); };
  $('btnEdAddProj').onclick = () => { renderRepeatItem($('edProjEditor'), 'proj'); scheduleLivePreview(); };
  $('btnEdAddCustom').onclick = () => { renderRepeatItem($('edCustomEditor'), 'custom'); scheduleLivePreview(); };
  $('btnSyncToMaster').onclick = async () => {
    if (!state.activeVariant) return;
    const data = collectEditorProfile();
    await api('/api/profile/master', { method: 'PUT', body: JSON.stringify({ data }) });
    populateMasterForm(data);
    toast('Synced edited CV changes back to Master Profile!');
  };
  $('btnExportProfile').onclick = () => {
    const data = collectMasterForm();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(data.name || 'profile').replace(/[^a-z0-9]+/gi, '_')}_master.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('inputImportProfile').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      populateMasterForm(json.profile || json.data || json);
      toast('Profile JSON loaded — click Save Master to persist.');
    } catch (err) { toast(`Invalid JSON: ${err.message}`, true); }
    e.target.value = '';
  };

  $('btnSaveMaster').onclick = async () => {
    const data = collectMasterForm();
    if (!data.name) { toast('Please enter your full name first.', true); return; }
    const saved = await api('/api/profile/master', { method: 'PUT', body: JSON.stringify({ data }) });
    localStorage.removeItem('hireos_master_draft');
    const dbBadge = $('mpDraftBadge');
    if (dbBadge) dbBadge.textContent = `Saved to DB ✓ ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    state.masterProfile = saved;
    renderMasterStatusStrip(saved);
    toast('Master profile saved! You can edit & re-save anytime.');
  };
  $('btnSaveAsProfile').onclick = () => openModal('Save Named Profile Snapshot', `
    <p class="hint">Keep separate editable profiles (e.g., SRE, DevOps, Platform, Cloud Engineer) while preserving your Master Profile.</p>
    <div class="field"><label>Snapshot Name *</label><input id="pfSnapName" placeholder="e.g., Senior SRE Profile" /></div>
    <button type="button" class="btn btn-primary" id="btnConfirmSnap">Save Snapshot</button>
  `, () => {
    $('btnConfirmSnap').onclick = async () => {
      const label = $('pfSnapName').value.trim();
      const data = collectMasterForm();
      if (!label) { toast('Enter a snapshot name', true); return; }
      await api('/api/profiles', { method: 'POST', body: JSON.stringify({ label, data }) });
      closeModal();
      await loadStudio();
      toast(`Saved snapshot "${label}"!`);
    };
  });
  $('profileSwitcher').onchange = async (e) => {
    const picked = (state.profiles || []).find((p) => p.id === e.target.value);
    if (!picked) return;
    populateMasterForm(picked.data || {});
    renderMasterStatusStrip(picked);
    toast(`Loaded "${picked.label}" — edit and click Save Master or + Save Copy.`);
  };

  $('btnLoadSample').onclick = () => {
    populateMasterForm({
      name: 'Alex Rivera',
      headline: 'Senior Site Reliability Engineer',
      location: 'Austin, TX',
      email: 'alex.rivera@example.com',
      phone: '+1 512 555 0199',
      website: 'https://alexrivera.dev',
      social_links: [{ network: 'LinkedIn', username: 'alexrivera' }, { network: 'GitHub', username: 'alexrivera' }],
      summary: 'Site Reliability Engineer with 6+ years running high-availability Kubernetes platforms on AWS, automating incident response, and reducing MTTR across global services.',
      skills: [
        { label: 'Cloud & Containers', details: 'AWS, Kubernetes, Docker, Terraform, Helm' },
        { label: 'Observability & SRE', details: 'Prometheus, Grafana, OpenTelemetry, Incident Management, SLOs' },
        { label: 'Languages & CI/CD', details: 'Python, Go, Bash, GitHub Actions, Argo CD' },
      ],
      experience: [{
        company: 'CloudScale Systems',
        position: 'Senior SRE',
        location: 'Remote',
        start_date: '2022-03',
        end_date: 'present',
        highlights: [
          'Reduced incident MTTR by 42% by deploying Prometheus, Grafana, and automated Slack runbooks across 45 microservices.',
          'Migrated 120+ workloads to AWS EKS with Terraform and GitHub Actions, cutting cloud spend by $180k/year.',
          'Led quarterly chaos engineering and disaster recovery drills achieving 99.98% uptime SLA.',
        ],
      }],
      projects: [{
        name: 'kube-preflight',
        url: 'https://github.com/example/kube-preflight',
        highlights: ['Built a Kubernetes preflight validator with Kyverno policies, Helm charts, and k6 chaos tests.'],
      }],
      education: [{ institution: 'University of Texas at Austin', degree: 'B.S.', area: 'Computer Science', date: '2019' }],
      certifications: ['AWS Certified Solutions Architect', 'CKA — Certified Kubernetes Administrator'],
    });
    $('stTargetRole').value = 'Staff Platform / Site Reliability Engineer';
    $('stJd').value = 'We are seeking a Senior Site Reliability Engineer to own Kubernetes, AWS, Terraform, CI/CD, observability (Prometheus, Grafana), incident response, and resiliency testing. Strong Python or Go skills required. Remote, $160k - $195k.';
    toast('Loaded sample profile & JD!');
  };

  $('btnScanJd').onclick = async () => {
    const res = await api('/api/jd/analyze', { method: 'POST', body: JSON.stringify({ jobDescription: $('stJd').value }) });
    const box = $('jdInsightsBox');
    box.classList.remove('hidden');
    box.innerHTML = `
      <div><strong>Seniority:</strong> ${esc(res.seniority)} · <strong>Mode:</strong> ${esc(res.workMode || 'unspecified')} · <strong>Salary clue:</strong> ${esc(res.salaryClue || 'none')}</div>
      <div class="kw-chips">${res.keywords.map((k) => `<span class="kw">${esc(k)}</span>`).join('')}</div>
      ${res.redFlags.length ? `<div style="margin-top:6px;"><strong>Notes:</strong> ${res.redFlags.map((f) => esc(f)).join(' · ')}</div>` : ''}`;
  };

  $('btnQuickGenerate').onclick = async () => {
    const data = collectMasterForm();
    if (!data.name) { toast('Add your Full Name in Master Profile first!', true); return; }
    const btn = $('btnQuickGenerate');
    btn.disabled = true; btn.textContent = 'Generating…';
    try {
      await api('/api/profile/master', { method: 'PUT', body: JSON.stringify({ data }) });
      const res = await api('/api/cv/generate', {
        method: 'POST',
        body: JSON.stringify({
          profile: data,
          jobDescription: $('stJd').value,
          targetRole: $('stTargetRole').value.trim(),
          extraSkillsText: $('stExtraSkills').value.trim(),
          pageSize: $('stPageSize').value,
          boldMatchedKeywords: true,
          useAi: $('stUseAi').checked,
          humanize: true,
          applicationId: $('studioAppLink').value || null,
          variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Best Match (Humanized ATS)' }],
        }),
      });
      await loadStudio();
      if (res.variants && res.variants[0]) {
        await openVariantEditor(res.variants[0].id);
        switchStudioTab('editor');
      } else {
        switchStudioTab('variants');
      }
      toast('Generated Best Match humanized ATS CV — ready to review & export!');
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Quick Generate (Best Match)'; }
  };

  $('btnGenerateVariants').onclick = async () => {
    const data = collectMasterForm();
    if (!data.name) { toast('Add your Full Name in Master Profile first!', true); return; }
    const checked = [...document.querySelectorAll('.strat-check:checked')].map((c) => ({
      strategy: c.value, theme: c.dataset.theme, name: c.dataset.name,
    }));
    if (!checked.length) { toast('Select at least one CV format to generate.', true); return; }

    const btn = $('btnGenerateVariants');
    btn.disabled = true; btn.textContent = 'Generating…';
    try {
      await api('/api/profile/master', { method: 'PUT', body: JSON.stringify({ data }) });
      const res = await api('/api/cv/generate', {
        method: 'POST',
        body: JSON.stringify({
          profile: data,
          jobDescription: $('stJd').value,
          targetRole: $('stTargetRole').value.trim(),
          extraSkillsText: $('stExtraSkills').value.trim(),
          pageSize: $('stPageSize').value,
          boldMatchedKeywords: $('stBoldKw').checked,
          useAi: $('stUseAi').checked,
          humanize: $('stHumanize').checked,
          applicationId: $('studioAppLink').value || null,
          variants: checked,
        }),
      });
      await loadStudio();
      switchStudioTab('variants');
      toast(`Generated ${res.variants.length} editable CV variants!`);
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Generate CV Variants'; }
  };

  // Live preview inputs in editor
  ['edName', 'edTheme', 'edColor', 'edPageSize', 'edBoldKw', 'edSectionOrder', 'edPName', 'edPHeadline', 'edPSummary', 'edPSkills', 'edPCerts']
    .forEach((id) => { $(id).addEventListener('input', scheduleLivePreview); $(id).addEventListener('change', scheduleLivePreview); });
  $('edExpEditor').addEventListener('input', scheduleLivePreview);
  $('edProjEditor').addEventListener('input', scheduleLivePreview);
  $('edCustomEditor').addEventListener('input', scheduleLivePreview);

  $('btnEdSave').onclick = async () => {
    if (!state.activeVariant) return;
    const updated = await api(`/api/cv/variants/${state.activeVariant.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('edName').value.trim(),
        theme: $('edTheme').value,
        accentColor: $('edColor').value.trim(),
        pageSize: $('edPageSize').value,
        boldMatchedKeywords: $('edBoldKw').checked,
        applicationId: $('edAppLink').value || null,
        profile: collectEditorProfile(),
      }),
    });
    state.activeVariant = updated;
    $('edTitle').textContent = updated.name;
    renderEditorMeta(updated.atsReport, updated.diffWarnings);
    await loadStudio();
    toast('Variant saved & ATS score updated!');
  };

  $('btnAddAutopsy').onclick = () => openAutopsyModal(null, '');
  $('btnParseAutopsy').onclick = () => openModal('Paste Raw Interview Notes (1-Click Autopsy)', `
    <p class="hint">Dump messy notes right after a call (one question or topic per line). HireOS auto-tags topics, flags confidence, and adds them to your Weak-Spot Loop.</p>
    <div class="field"><label>Company (optional)</label><input id="bpCompany" placeholder="e.g., Stripe" /></div>
    <div class="field"><label>Raw Interview Notes *</label><textarea id="bpText" rows="6" placeholder="- Blanked on CoreDNS ndots:5 during EKS pod failure question&#10;- Forgot how Terraform state locking avoids concurrent applies&#10;- Stumbled explaining Prometheus PromQL rate() on counters"></textarea></div>
    <button class="btn btn-primary" id="btnRunBrainDump">Parse &amp; Save Weak Spots</button>
  `, () => {
    $('btnRunBrainDump').onclick = async () => {
      const text = $('bpText').value.trim();
      if (!text) { toast('Paste your notes first', true); return; }
      const res = await api('/api/autopsies/parse', {
        method: 'POST',
        body: JSON.stringify({ text, company: $('bpCompany').value.trim(), save: true }),
      });
      closeModal();
      toast(`Saved ${res.saved.length} weak-spot drill(s) — auto-injected into future prep kits!`);
      loadInsights();
    };
  });
  $('btnRefreshOfferBrief').onclick = () => loadInsights();
  $('btnEdDiff').onclick = () => {
    if (!state.activeVariant || !state.masterProfile) {
      toast('Open a CV variant first.', true);
      return;
    }
    const master = state.masterProfile.data || {};
    const cur = collectEditorProfile();
    const flattenSkills = (p) => new Set(
      (p.skills || [])
        .flatMap((g) => String(g.details || '').split(/[,;]+/))
        .map((s) => s.trim())
        .filter(Boolean)
    );
    const mSkills = flattenSkills(master);
    const cSkills = flattenSkills(cur);
    const addedSkills = [...cSkills].filter((s) => ![...mSkills].some((m) => m.toLowerCase() === s.toLowerCase()));
    const removedSkills = [...mSkills].filter((s) => ![...cSkills].some((c) => c.toLowerCase() === s.toLowerCase()));

    const flattenBullets = (p) => new Set([
      ...(p.experience || []).flatMap((e) => e.highlights || []),
      ...(p.projects || []).flatMap((x) => x.highlights || []),
    ].map((b) => String(b).trim()).filter(Boolean));
    const mBullets = flattenBullets(master);
    const cBullets = flattenBullets(cur);
    const addedBullets = [...cBullets].filter((b) => !mBullets.has(b));
    const removedBullets = [...mBullets].filter((b) => !cBullets.has(b));

    const summaryChanged = String(master.summary || '').trim() !== String(cur.summary || '').trim();
    const headlineChanged = String(master.headline || '').trim() !== String(cur.headline || '').trim();

    openModal('Before / After Diff vs Master Profile', `
      <div class="diff-section">
        <h4>Headline</h4>
        ${headlineChanged
          ? `<div class="diff-grid"><div class="diff-col">${esc(master.headline || '(empty)')}</div><div class="diff-col after">${esc(cur.headline || '(empty)')}</div></div>`
          : '<p class="hint">Unchanged.</p>'}
      </div>
      <div class="diff-section">
        <h4>Summary</h4>
        ${summaryChanged
          ? `<div class="diff-grid"><div class="diff-col">${esc(master.summary || '(empty)')}</div><div class="diff-col after">${esc(cur.summary || '(empty)')}</div></div>`
          : '<p class="hint">Unchanged.</p>'}
      </div>
      <div class="diff-section">
        <h4>Skills Delta</h4>
        <div class="kw-chips">
          ${addedSkills.map((s) => `<span class="kw hit">+ ${esc(s)}</span>`).join('')}
          ${removedSkills.map((s) => `<span class="kw miss">− ${esc(s)}</span>`).join('')}
          ${!addedSkills.length && !removedSkills.length ? '<span class="hint">Identical skill set.</span>' : ''}
        </div>
      </div>
      <div class="diff-section">
        <h4>Changed / Rewritten Bullets (${addedBullets.length} new, ${removedBullets.length} replaced)</h4>
        ${addedBullets.length || removedBullets.length
          ? `${removedBullets.slice(0, 12).map((b) => `<div class="diff-line-rem">− ${esc(b)}</div>`).join('')}
             ${addedBullets.slice(0, 12).map((b) => `<div class="diff-line-add">+ ${esc(b)}</div>`).join('')}`
          : '<p class="hint">All bullets match your Master Profile word-for-word.</p>'}
      </div>`);
  };

  $('btnEdAtsView').onclick = async () => {
    if (!state.activeVariant) {
      toast('Open a CV variant first.', true);
      return;
    }
    try {
      const { blob } = await authFetchBlob(`/api/cv/variants/${state.activeVariant.id}/export/txt`);
      const text = await blob.text();
      const checks = [
        ['Email detected', /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)],
        ['Experience header', /experience/i.test(text)],
        ['Skills header', /skills/i.test(text)],
        ['Education header', /education/i.test(text)],
        ['Clean plain text (no tables/HTML tags)', !/<(table|div|span|img)/i.test(text)],
      ];
      openModal('Raw ATS Parser View (Workday / Greenhouse Preview)', `
        <p class="hint">This is the exact plain-text stream an automated ATS parser extracts from your saved variant.</p>
        <div class="btn-row" style="margin-bottom:8px;flex-wrap:wrap;">
          ${checks.map(([label, ok]) => `<span class="badge ${ok ? 'badge-green' : 'badge-amber'}">${ok ? '✓' : '!'} ${esc(label)}</span>`).join('')}
        </div>
        <pre class="ats-raw-pre" id="atsRawText">${esc(text)}</pre>
        <div class="btn-row" style="margin-top:10px;">
          <button type="button" class="btn btn-primary btn-sm" id="btnCopyAtsRaw">Copy Plain Text</button>
        </div>`, () => {
        $('btnCopyAtsRaw').onclick = async () => {
          await navigator.clipboard.writeText(text).catch(() => {});
          toast('Copied ATS plain text!');
        };
      });
    } catch (err) { toast(err.message, true); }
  };

  $('btnEdHumanize').onclick = async () => {
    if (!state.activeVariant) return;
    const btn = $('btnEdHumanize');
    btn.disabled = true; btn.textContent = 'Humanizing…';
    try {
      const res = await api('/api/cv/humanize', {
        method: 'POST',
        body: JSON.stringify({ profile: collectEditorProfile(), useAi: $('stUseAi').checked }),
      });
      state.activeVariant.profile = res.profile;
      $('edPSummary').value = res.profile.summary || '';
      $('edExpEditor').innerHTML = '';
      (res.profile.experience || []).forEach((e) => renderRepeatItem($('edExpEditor'), 'exp', e));
      $('edProjEditor').innerHTML = '';
      (res.profile.projects || []).forEach((p) => renderRepeatItem($('edProjEditor'), 'proj', p));
      renderHumanizeReport($('edLandminesBox'), res);
      scheduleLivePreview();
      toast(`Humanized! Score ${res.beforeHumanScore} → ${res.afterHumanScore}/100 (${res.changes.length} edit(s)) — click Save Variant to keep.`);
    } finally {
      btn.disabled = false; btn.textContent = 'Humanize';
    }
  };
  $('btnEdLandmines').onclick = async () => {
    if (!state.activeVariant) return;
    const mode = $('edAuditMode').value;
    const btn = $('btnEdLandmines');
    btn.disabled = true; btn.textContent = 'Auditing…';
    try {
      const res = await api('/api/cv/landmines', {
        method: 'POST',
        body: JSON.stringify({
          profile: collectEditorProfile(),
          jobDescription: state.activeVariant.jobDescription,
          mode,
        }),
      });
      renderLandmineReport($('edLandminesBox'), res, mode);
      toast(`Bluff Risk: ${res.overall_bluff_risk} (${res.landmines.length} landmine(s))`);
    } finally {
      btn.disabled = false; btn.textContent = 'Landmine Check';
    }
  };
  $('btnEdDefenseSheet').onclick = () => {
    if (!state.activeVariant) return;
    const mode = $('edAuditMode').value;
    authDownload(`/api/cv/variants/${state.activeVariant.id}/defense-sheet?format=html&mode=${mode}`, `defense-sheet.html`, { openInTab: true });
  };
  $('btnEdShareCard').onclick = () => {
    if (!state.activeVariant) return;
    openShareCardModal(state.activeVariant.profile, state.activeVariant.jobDescription, state.activeVariant.id);
  };

  // Direct Master Profile Landmine Audit controls (Tab 1 — no variant required!)
  $('btnMpHumanize').onclick = async () => {
    const profile = collectMasterForm();
    if (!profile.name && !(profile.experience || []).length && !profile.summary) {
      toast('Upload a CV or enter details first (or click Load Sample).', true);
      return;
    }
    const btn = $('btnMpHumanize');
    btn.disabled = true; btn.textContent = 'Humanizing…';
    try {
      const res = await api('/api/cv/humanize', {
        method: 'POST',
        body: JSON.stringify({ profile, useAi: $('stUseAi').checked }),
      });
      populateMasterForm(res.profile);
      renderHumanizeReport($('mpLandminesBox'), res);
      toast(`Humanized! Score ${res.beforeHumanScore} → ${res.afterHumanScore}/100 (${res.changes.length} edit(s)) — click Save Master to keep.`);
    } finally {
      btn.disabled = false; btn.textContent = 'Humanize CV';
    }
  };
  $('btnMpLandmines').onclick = async () => {
    const profile = collectMasterForm();
    if (!profile.name && !(profile.experience || []).length && !(profile.skills || []).length) {
      toast('Upload a CV or enter your details first (or click Load Sample).', true);
      return;
    }
    const mode = $('mpAuditMode').value;
    const btn = $('btnMpLandmines');
    btn.disabled = true; btn.textContent = 'Auditing…';
    try {
      const res = await api('/api/cv/landmines', {
        method: 'POST',
        body: JSON.stringify({ profile, jobDescription: $('stJd').value, mode }),
      });
      renderLandmineReport($('mpLandminesBox'), res, mode);
      toast(`Bluff Risk: ${res.overall_bluff_risk} (${res.landmines.length} landmine(s))`);
    } finally {
      btn.disabled = false; btn.textContent = 'Landmine Check';
    }
  };
  $('btnMpDefenseSheet').onclick = () => {
    const profile = collectMasterForm();
    openDefenseSheetForProfile(profile, $('stJd').value, $('mpAuditMode').value);
  };
  $('btnMpShareCard').onclick = () => {
    openShareCardModal(collectMasterForm(), $('stJd').value, null);
  };

  // Empty Editor action buttons (zero dead-ends!)
  $('btnEmptyCreateDraft').onclick = async () => {
    const data = collectMasterForm();
    if (!data.name) {
      toast('Loading sample profile so you can start right away!');
      $('btnLoadSample').click();
    }
    const profile = collectMasterForm();
    await api('/api/profile/master', { method: 'PUT', body: JSON.stringify({ data: profile }) });
    const res = await api('/api/cv/generate', {
      method: 'POST',
      body: JSON.stringify({
        profile,
        jobDescription: $('stJd').value,
        useAi: false,
        variants: [{ strategy: 'ats-balanced', theme: 'engineeringresumes', name: 'Master Editable CV' }],
      }),
    });
    await loadStudio();
    if (res.variants.length) await openVariantEditor(res.variants[0].id);
  };
  $('btnEmptyLoadSample').onclick = async () => {
    $('btnLoadSample').click();
    await $('btnGenerateVariants').click();
    if (state.variants.length) await openVariantEditor(state.variants[0].id);
  };
  $('btnEmptyRunLandmine').onclick = async () => {
    const profile = collectMasterForm();
    if (!profile.name) {
      toast('No Master Profile yet — loading sample first!');
      $('btnLoadSample').click();
    }
    const res = await api('/api/cv/landmines', {
      method: 'POST',
      body: JSON.stringify({ profile: collectMasterForm(), jobDescription: $('stJd').value, mode: 'candidate' }),
    });
    renderLandmineReport($('emptyLandminesBox'), res, 'candidate');
  };

  $('btnEdPick').onclick = async () => {
    if (!state.activeVariant) return;
    await api(`/api/cv/variants/${state.activeVariant.id}/pick`, {
      method: 'POST',
      body: JSON.stringify({ applicationId: $('edAppLink').value || null }),
    });
    toast('Picked winning CV variant!');
    loadStudio();
  };

  $('exportButtons').querySelectorAll('[data-export]').forEach((btn) => {
    btn.onclick = () => {
      if (!state.activeVariant) return;
      const fmt = btn.dataset.export;
      authDownload(`/api/cv/variants/${state.activeVariant.id}/export/${fmt}`, `cv.${fmt}`, { openInTab: fmt === 'pdf' });
    };
  });

  // Backup & CSV Portability
  $('btnExportBackup').onclick = () => {
    authDownload('/api/export', 'hireos-backup.json');
  };
  $('btnExportAppsCsv').onclick = () => authDownload('/api/applications/export.csv', 'hireos-applications.csv');
  $('btnExportLeadsCsv').onclick = () => authDownload('/api/leads/export.csv', 'hireos-leads.csv');
  $('inputImportAppsCsv').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const csv = await file.text();
      const res = await api('/api/applications/import-csv', { method: 'POST', body: JSON.stringify({ csv }) });
      toast(`Apps CSV: ${res.imported} imported, ${res.skipped} duplicate(s) skipped${res.errors.length ? `, ${res.errors.length} error(s)` : ''}`);
    } catch (err) { toast(err.message, true); }
    e.target.value = '';
  };
  $('inputImportLeadsCsv').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const csv = await file.text();
      const res = await api('/api/leads/import-csv', { method: 'POST', body: JSON.stringify({ csv }) });
      toast(`Leads CSV: ${res.imported} imported, ${res.skipped} duplicate(s) skipped${res.errors.length ? `, ${res.errors.length} error(s)` : ''}`);
    } catch (err) { toast(err.message, true); }
    e.target.value = '';
  };
  const btnBm = $('btnCopyBookmarklet');
  if (btnBm) {
    btnBm.onclick = async () => {
      const origin = window.location.origin;
      const code = `javascript:window.open(${JSON.stringify(origin + '/?capture=')}+encodeURIComponent(location.href),'_blank')`;
      try {
        await navigator.clipboard.writeText(code);
        toast('Bookmarklet copied! Paste it as the URL of a new browser bookmark.');
      } catch {
        openModal('1-Click Capture Bookmarklet', `<p class="hint">Create a new browser bookmark and paste this code into its URL field:</p><textarea readonly style="width:100%;min-height:80px;font-family:monospace;font-size:12px;">${esc(code)}</textarea>`);
      }
    };
  }
  const btnSaveHook = $('btnSaveWebhook');
  if (btnSaveHook) {
    btnSaveHook.onclick = async () => {
      try {
        await api('/api/webhooks', { method: 'PUT', body: JSON.stringify({ url: $('webhookUrlInput').value.trim() }) });
        toast('Webhook saved!');
      } catch (err) { toast(err.message, true); }
    };
  }
  const btnTestHook = $('btnTestWebhook');
  if (btnTestHook) {
    btnTestHook.onclick = async () => {
      try {
        const res = await api('/api/webhooks/test', { method: 'POST' });
        toast(res.ok ? `Webhook delivered (HTTP ${res.status})` : `Webhook returned HTTP ${res.status}`, !res.ok);
      } catch (err) { toast(err.message, true); }
    };
  }
  const btnFindDups = $('btnFindDuplicates');
  if (btnFindDups) {
    btnFindDups.onclick = async () => {
      try {
        const { groups } = await api('/api/applications/duplicates');
        if (!groups.length) {
          toast('No duplicate applications found!');
          return;
        }
        openModal(`Duplicate Applications (${groups.length})`, groups.map((g) => {
          const [keep, drop] = g.applications;
          return `<div class="list-row" style="align-items:center;gap:10px;">
            <div><strong>${esc(g.role)}</strong> at ${esc(g.company)}<div class="hint">${g.applications.length} copies found</div></div>
            <button type="button" class="btn btn-sm btn-primary" data-merge-keep="${keep.id}" data-merge-drop="${drop.id}">Merge</button>
          </div>`;
        }).join(''), () => {
          $('modalBody').querySelectorAll('[data-merge-keep]').forEach((b) => {
            b.onclick = async () => {
              await api('/api/applications/merge', {
                method: 'POST',
                body: JSON.stringify({ keepId: b.dataset.mergeKeep, mergeId: b.dataset.mergeDrop }),
              });
              toast('Merged duplicate application!');
              closeModal();
              if (state.view === 'pipeline') loadPipeline();
            };
          });
        });
      } catch (err) { toast(err.message, true); }
    };
  }
  document.querySelectorAll('.mobile-nav-btn').forEach((b) => {
    b.onclick = () => switchView(b.dataset.view);
  });

  const btnNotifs = $('btnEnableNotifs');
  if (btnNotifs) {
    const syncNotifBtn = () => {
      const enabled = localStorage.getItem('hireos_notifs') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
      btnNotifs.textContent = enabled ? 'Reminders On ✓' : 'Enable Follow-up Reminders';
    };
    syncNotifBtn();
    btnNotifs.onclick = async () => {
      if (typeof Notification === 'undefined') {
        toast('Browser notifications are not supported in this browser.', true);
        return;
      }
      if (localStorage.getItem('hireos_notifs') === '1') {
        localStorage.removeItem('hireos_notifs');
        syncNotifBtn();
        toast('Follow-up reminders disabled');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm === 'granted') {
        localStorage.setItem('hireos_notifs', '1');
        syncNotifBtn();
        toast('Follow-up & interview reminders enabled (max 1 nudge/day)');
      } else {
        toast('Notification permission denied by browser', true);
      }
    };
  }
  $('inputImportBackup').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const res = await api('/api/import', { method: 'POST', body: JSON.stringify({ data: payload, replace: false }) });
      toast(`Imported: ${res.counts.applications} apps, ${res.counts.leads} leads, ${res.counts.cvVariants} CVs`);
    } catch (err) { toast(err.message, true); }
    e.target.value = '';
  };

  $('btnOpenCmdK').onclick = () => openCmdK();
  $('btnCloseCmdK').onclick = () => $('cmdKBackdrop').classList.add('hidden');
  $('cmdKInput').addEventListener('input', (e) => {
    clearTimeout(state._cmdkT);
    const q = e.target.value.trim();
    state._cmdkT = setTimeout(() => runCmdKSearch(q), 180);
  });
  function openShortcutsModal() {
    const shortcuts = [
      ['Cmd / Ctrl + K', 'Global search palette'],
      ['?', 'Open this shortcuts sheet'],
      ['n', 'Add new job / application'],
      ['Esc', 'Close modals, drawers & search'],
      ['g then o', 'Go to Portals & ATS Radar'],
      ['g then d', 'Go to Dashboard'],
      ['g then p', 'Go to Applied (Pipeline)'],
      ['g then l', 'Go to Leads'],
      ['g then c', 'Go to CV Studio'],
      ['g then i', 'Go to Insights'],
      ['g then t', 'Go to Contacts'],
      ['g then g', 'Go to Guide'],
      ['g then s', 'Go to Settings'],
    ];
    openModal('Keyboard Shortcuts', `<div class="shortcut-grid">${shortcuts.map(([k, desc]) =>
      `<div class="shortcut-row"><span>${esc(desc)}</span><kbd>${esc(k)}</kbd></div>`
    ).join('')}</div>`);
  }
  const btnShortcuts = $('btnShortcuts');
  if (btnShortcuts) btnShortcuts.onclick = openShortcutsModal;

  const G_SHORTCUT_VIEWS = {
    d: 'dashboard', o: 'portals', p: 'pipeline', l: 'leads',
    c: 'studio', i: 'insights', t: 'contacts', g: 'guide', s: 'settings',
  };
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCmdK();
      return;
    }
    if (e.key === 'Escape') {
      $('cmdKBackdrop').classList.add('hidden');
      $('modalBackdrop').classList.add('hidden');
      $('drawer').classList.add('hidden');
      $('filterDrawer').classList.add('hidden');
      state._gChordAt = 0;
      return;
    }
    const target = e.target;
    const isTyping = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;

    const key = e.key.toLowerCase();
    if (state._gChordAt && Date.now() - state._gChordAt < 1000 && G_SHORTCUT_VIEWS[key]) {
      e.preventDefault();
      state._gChordAt = 0;
      switchView(G_SHORTCUT_VIEWS[key]);
      return;
    }
    if (key === 'g') {
      state._gChordAt = Date.now();
    } else if (key === 'n') {
      e.preventDefault();
      openAddJobModal(false);
    } else if (e.key === '?') {
      e.preventDefault();
      openShortcutsModal();
    } else {
      state._gChordAt = 0;
    }
  });

  // Autosave Master Profile draft to localStorage on edits
  const studioGen = $('studio-generate');
  if (studioGen) {
    studioGen.addEventListener('input', () => {
      clearTimeout(state._draftT);
      state._draftT = setTimeout(() => {
        try {
          const draft = collectMasterForm();
          if (draft.name || draft.email || (draft.skills || []).length) {
            localStorage.setItem('hireos_master_draft', JSON.stringify(draft));
            const badge = $('mpDraftBadge');
            if (badge) badge.textContent = `Draft autosaved locally ✓ ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
          }
        } catch { /* ignore quota errors */ }
      }, 600);
    });
  }

  $('btnThemeToggle').onclick = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  };
  document.querySelectorAll('[data-disc-mode]').forEach((b) => {
    b.onclick = () => {
      state.discMode = b.dataset.discMode;
      document.querySelectorAll('[data-disc-mode]').forEach((x) => x.classList.toggle('active', x.dataset.discMode === state.discMode));
      $('discRadarPane').classList.toggle('hidden', state.discMode !== 'radar');
      $('discPortalsPane').classList.toggle('hidden', state.discMode !== 'portals');
    };
  });
  $('btnRescoreRadar').onclick = async () => {
    const res = await api('/api/radar/rescore', { method: 'POST' });
    toast(`Re-scored ${res.rescored} live job(s) against your Master Profile!`);
    loadRadar();
  };
  $('btnOpenTopPortals').onclick = () => {
    const top = state.portals.slice(0, 3);
    if (!top.length) { toast('No portals match current filter', true); return; }
    top.forEach((p) => window.open(p.searchUrl || p.baseUrl, '_blank', 'noopener'));
    toast(`Opened top ${top.length} matching portals!`);
  };
  $('btnManageRadarCompanies').onclick = () => openRadarCompaniesModal();
  $('btnScanRadar').onclick = async () => {
    const btn = $('btnScanRadar');
    btn.disabled = true; btn.textContent = 'Starting scan…';
    try {
      let job = await api('/api/radar/scan?async=true', { method: 'POST', body: JSON.stringify({}) });
      const jobId = job.jobId;
      while (job.status === 'running') {
        btn.textContent = `Scanning ${job.done || 0}/${job.total || '?'}…`;
        await new Promise((r) => setTimeout(r, 700));
        job = await api(`/api/radar/scan/${jobId}`, { noCache: true });
      }
      if (job.status === 'failed') {
        throw new Error(job.errors?.[0]?.error || 'Radar scan failed');
      }
      toast(`Scanned ${job.scannedCompanies} boards · ${job.foundJobs} roles (${job.newJobs} new)${job.errors?.length ? ` · ${job.errors.length} board error(s)` : ''}`);
      _apiCache.clear();
      await loadRadar();
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; btn.textContent = 'Scan Open Roles'; }
  };
  $('radarSearchInput').addEventListener('input', (e) => {
    state.radarFilters.q = e.target.value.trim();
    clearTimeout(state._rqT);
    state._rqT = setTimeout(loadRadar, 180);
  });
  $('btnOpenRadarFilters').onclick = () => $('filterDrawer').classList.remove('hidden');
  $('btnCloseFilterDrawer').onclick = () => $('filterDrawer').classList.add('hidden');
  $('rfMinScore').oninput = (e) => { $('rfMinScoreLabel').textContent = `${e.target.value}%`; };
  $('btnApplyRadarFilters').onclick = () => {
    state.radarFilters.verdict = $('rfVerdict').value;
    state.radarFilters.workMode = $('rfWorkMode').value;
    state.radarFilters.ats = $('rfAts').value;
    state.radarFilters.triageStatus = $('rfStatus').value;
    state.radarFilters.minScore = Number($('rfMinScore').value) || 0;
    state.radarFilters.maxAgeDays = Number($('rfMaxAge').value) || 0;
    state.radarFilters.minSalary = Number($('rfMinSalary').value) || 0;
    state.radarFilters.exclude = $('rfExclude').value.trim();
    state.radarFilters.sort = $('rfSort').value;
    $('filterDrawer').classList.add('hidden');
    loadRadar();
  };
  const btnSaveAlert = $('btnSaveRadarAlert');
  if (btnSaveAlert) {
    btnSaveAlert.onclick = async () => {
      const name = prompt('Name this Job Alert (e.g. "Remote SRE $160k+"):');
      if (!name || !name.trim()) return;
      try {
        await api('/api/radar/alerts', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            q: $('radarSearchInput').value.trim(),
            workMode: $('rfWorkMode').value,
            minScore: Number($('rfMinScore').value) || 0,
            minSalary: Number($('rfMinSalary').value) || 0,
            exclude: $('rfExclude').value.trim(),
          }),
        });
        toast(`Saved alert "${name.trim()}"!`);
        loadRadar();
      } catch (err) { toast(err.message, true); }
    };
  }
  const btnResetData = $('btnResetAllData');
  if (btnResetData) {
    btnResetData.onclick = async () => {
      const typed = prompt('This permanently deletes ALL profiles, CVs, leads, applications, contacts, and interviews.\n\nType DELETE_ALL_DATA to confirm:');
      if (typed !== 'DELETE_ALL_DATA') {
        if (typed !== null) toast('Confirmation phrase did not match — nothing deleted.', true);
        return;
      }
      try {
        await api('/api/data/reset', { method: 'POST', body: JSON.stringify({ confirm: 'DELETE_ALL_DATA' }) });
        localStorage.removeItem('hireos_master_draft');
        toast('All personal data wiped cleanly.');
        switchView('dashboard');
      } catch (err) { toast(err.message, true); }
    };
  }
  $('btnResetRadarFilters').onclick = () => {
    state.radarFilters = { q: '', verdict: 'all', workMode: 'all', ats: 'all', triageStatus: '', minScore: 0, maxAgeDays: 0, minSalary: 0, exclude: '', sort: 'fit_desc' };
    $('radarSearchInput').value = '';
    $('rfVerdict').value = 'all';
    $('rfWorkMode').value = 'all';
    $('rfAts').value = 'all';
    $('rfStatus').value = '';
    $('rfMinScore').value = '0';
    $('rfMinScoreLabel').textContent = '0%';
    $('rfMaxAge').value = '0';
    $('rfMinSalary').value = '';
    $('rfExclude').value = '';
    $('rfSort').value = 'fit_desc';
    $('filterDrawer').classList.add('hidden');
    loadRadar();
  };

  $('btnToggleSidebar').onclick = () => {
    const prefs = loadLayoutPrefs();
    prefs.sidebar = !prefs.sidebar;
    saveLayoutPrefs(prefs);
    toast(prefs.sidebar ? 'Moved menu to left sidebar' : 'Moved menu to top bar');
  };
  $('btnCustomizeLayout').onclick = () => {
    switchView('settings');
    setTimeout(() => $('settingsLayoutPanel')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  };
  $('btnResetLayout').onclick = () => {
    localStorage.removeItem('hireos_layout_prefs');
    applyLayoutPrefs();
    renderLayoutPanel();
    toast('Layout reset to defaults (Portals first, Dashboard + Applied + CV Studio at end)');
  };

  // Interactive skill tag chips synced bidirectionally with #mpSkills
  const addSkillFromInput = () => {
    const raw = ($('skillTagInput')?.value || '').trim();
    if (!raw) return;
    const cat = $('skillTagCat')?.value || 'Core Skills';
    const itemsToAdd = raw.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!itemsToAdd.length) return;
    const groups = textToSkillsArray($('mpSkills').value);
    let grp = groups.find((g) => g.label.toLowerCase() === cat.toLowerCase());
    if (!grp) { grp = { label: cat, details: '' }; groups.push(grp); }
    const existing = grp.details ? grp.details.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const seen = new Set(existing.map((s) => s.toLowerCase()));
    for (const sk of itemsToAdd) {
      if (!seen.has(sk.toLowerCase())) {
        existing.push(sk);
        seen.add(sk.toLowerCase());
      }
    }
    grp.details = existing.join(', ');
    $('mpSkills').value = skillsArrayToText(groups);
    $('skillTagInput').value = '';
    renderSkillChips();
    $('studio-generate')?.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if ($('btnAddSkillTag')) $('btnAddSkillTag').onclick = addSkillFromInput;
  if ($('skillTagInput')) {
    $('skillTagInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addSkillFromInput(); }
    });
  }
  if ($('mpSkills')) $('mpSkills').addEventListener('input', renderSkillChips);

  boot();
});

function updateNavBadges(stats) {
  const alertCount = (stats.dueFollowUps?.length || 0) + (stats.staleApplications?.length || 0);
  const ivCount = stats.upcomingInterviews?.length || 0;
  const setBadge = (view, count) => {
    const btn = document.querySelector(`.nav-btn[data-view="${view}"]`);
    if (!btn) return;
    let b = btn.querySelector('.nav-badge');
    if (count > 0) {
      if (!b) { b = document.createElement('span'); b.className = 'nav-badge'; btn.appendChild(b); }
      b.textContent = count > 99 ? '99+' : String(count);
    } else if (b) {
      b.remove();
    }
  };
  setBadge('dashboard', alertCount);
  setBadge('pipeline', ivCount);

  // Optional daily browser notification nudge when user explicitly opted in
  try {
    const today = new Date().toISOString().slice(0, 10);
    if (
      (alertCount > 0 || ivCount > 0) &&
      localStorage.getItem('hireos_notifs') === '1' &&
      localStorage.getItem('hireos_notifs_last') !== today &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      localStorage.setItem('hireos_notifs_last', today);
      const parts = [];
      if (ivCount > 0) parts.push(`${ivCount} upcoming interview(s)`);
      if (alertCount > 0) parts.push(`${alertCount} follow-up / stale alert(s)`);
      new Notification('HireOS Daily Check-in', { body: `Needs attention: ${parts.join(' · ')}` });
    }
  } catch { /* ignore notification errors */ }
}

function openCmdK() {
  $('cmdKBackdrop').classList.remove('hidden');
  $('cmdKInput').value = '';
  $('cmdKResults').innerHTML = '<p class="hint">Type at least 2 characters to search across applications, leads, radar jobs, contacts, CVs, and portals.</p>';
  setTimeout(() => $('cmdKInput').focus(), 20);
}

async function runCmdKSearch(q) {
  const el = $('cmdKResults');
  if (q.length < 2) {
    el.innerHTML = '<p class="hint">Type at least 2 characters to search…</p>';
    return;
  }
  try {
    const { results } = await api(`/api/search?q=${encodeURIComponent(q)}`);
    const sections = [];
    if (results.applications.length) {
      sections.push(`<h4 class="hint"><strong>Applied Jobs</strong></h4>${results.applications.map((a) => `<div class="list-row"><button type="button" class="link-btn" data-ck-app="${a.id}">${esc(a.role)} — ${esc(a.company)}</button><span class="badge">${esc(a.status)}</span></div>`).join('')}`);
    }
    if (results.radarJobs.length) {
      sections.push(`<h4 class="hint"><strong>Live Radar Jobs</strong></h4>${results.radarJobs.map((j) => `<div class="list-row"><button type="button" class="link-btn" data-ck-view="portals">${esc(j.role)} — ${esc(j.company)}</button><span class="badge badge-blue">${j.fitScore}%</span></div>`).join('')}`);
    }
    if (results.leads.length) {
      sections.push(`<h4 class="hint"><strong>Leads</strong></h4>${results.leads.map((l) => `<div class="list-row"><button type="button" class="link-btn" data-ck-view="leads">${esc(l.role)} — ${esc(l.company)}</button><span class="badge">${esc(l.status)}</span></div>`).join('')}`);
    }
    if (results.variants.length) {
      sections.push(`<h4 class="hint"><strong>CV Variants</strong></h4>${results.variants.map((v) => `<div class="list-row"><button type="button" class="link-btn" data-ck-var="${v.id}">${esc(v.name)}</button><span class="badge">${esc(v.theme)}</span></div>`).join('')}`);
    }
    if (results.contacts.length) {
      sections.push(`<h4 class="hint"><strong>Contacts</strong></h4>${results.contacts.map((c) => `<div class="list-row"><button type="button" class="link-btn" data-ck-view="contacts">${esc(c.name)}${c.company ? ` (${esc(c.company)})` : ''}</button><span class="badge">${esc(c.relationship)}</span></div>`).join('')}`);
    }
    if (results.portals.length) {
      sections.push(`<h4 class="hint"><strong>Portals</strong></h4>${results.portals.map((p) => `<div class="list-row"><a class="link-btn" href="${esc(p.baseUrl)}" target="_blank" rel="noopener">${esc(p.name)} ↗</a><span class="badge">${esc(p.category)}</span></div>`).join('')}`);
    }
    el.innerHTML = sections.length ? sections.join('') : '<p class="empty-state">No matches found.</p>';
    el.querySelectorAll('[data-ck-app]').forEach((b) => { b.onclick = () => { $('cmdKBackdrop').classList.add('hidden'); switchView('pipeline'); openAppDrawer(b.dataset.ckApp); }; });
    el.querySelectorAll('[data-ck-var]').forEach((b) => { b.onclick = () => { $('cmdKBackdrop').classList.add('hidden'); switchView('studio'); openVariantEditor(b.dataset.ckVar); }; });
    el.querySelectorAll('[data-ck-view]').forEach((b) => { b.onclick = () => { $('cmdKBackdrop').classList.add('hidden'); switchView(b.dataset.ckView); }; });
  } catch (e) {
    el.innerHTML = `<p class="error-text">${esc(e.message)}</p>`;
  }
}

function renderSkillChips() {
  const wrap = $('skillChips');
  if (!wrap) return;
  const groups = textToSkillsArray($('mpSkills')?.value || '');
  const chips = [];
  groups.forEach((g, gi) => {
    g.details.split(',').map((s) => s.trim()).filter(Boolean).forEach((skill, si) => {
      chips.push(`<span class="skill-chip"><small>${esc(g.label)}:</small> ${esc(skill)} <button type="button" aria-label="Remove ${esc(skill)}" data-rm-sk="${gi}:${si}">&times;</button></span>`);
    });
  });
  wrap.innerHTML = chips.length ? chips.join('') : '<span class="hint">No skills yet — type above and hit Enter.</span>';
  wrap.querySelectorAll('[data-rm-sk]').forEach((btn) => {
    btn.onclick = () => {
      const [gi, si] = btn.dataset.rmSk.split(':').map(Number);
      const next = textToSkillsArray($('mpSkills').value);
      if (!next[gi]) return;
      const list = next[gi].details.split(',').map((s) => s.trim()).filter(Boolean);
      list.splice(si, 1);
      if (list.length) next[gi].details = list.join(', ');
      else next.splice(gi, 1);
      $('mpSkills').value = skillsArrayToText(next);
      renderSkillChips();
      $('studio-generate')?.dispatchEvent(new Event('input', { bubbles: true }));
    };
  });
}

async function boot() {
  applyTheme(localStorage.getItem('hireos_theme') || 'light');
  applyLayoutPrefs();
  if (
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  try {
    const info = await api('/api/info');
    $('aiBadge').textContent = `AI: ${info.ai.activeProvider}`;
    const check = await api('/api/auth/check');
    if (check.authRequired && !check.authenticated) {
      $('authGate').classList.remove('hidden');
      return;
    }
    const prefs = loadLayoutPrefs();
    const captureUrl = new URLSearchParams(window.location.search).get('capture');
    if (captureUrl) {
      window.history.replaceState({}, '', window.location.pathname);
      switchView('leads');
      $('btnImportUrl').click();
      setTimeout(() => {
        const inp = $('impUrl');
        if (inp) { inp.value = captureUrl; inp.focus(); }
      }, 40);
      toast('Captured job URL — click Fetch Details to import!');
    } else {
      switchView(prefs.defaultView || 'portals');
    }
  } catch (e) {
    if (e.message !== 'Unauthorized') toast(e.message, true);
  }
}
