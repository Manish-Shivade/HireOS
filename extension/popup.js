'use strict';

const $ = (id) => document.getElementById(id);

function setStatus(msg, isErr = false) {
  const el = $('status');
  el.textContent = msg;
  el.className = isErr ? 'err' : '';
}

function detectSource(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h.includes('linkedin')) return 'LinkedIn';
    if (h.includes('greenhouse')) return 'Greenhouse';
    if (h.includes('lever.co')) return 'Lever';
    if (h.includes('ashbyhq')) return 'Ashby';
    if (h.includes('indeed')) return 'Indeed';
    if (h.includes('workday')) return 'Workday';
    return h.replace(/^www\./, '');
  } catch {
    return 'extension';
  }
}

function scrapeActivePage() {
  const pick = (selectors) => {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) return el.textContent.trim();
    }
    return '';
  };

  const title = pick([
    'h1.top-card-layout__title',
    'h1.app-title',
    'h1[data-qa="posting-name"]',
    '.posting-headline h2',
    'h1',
  ]) || document.title;

  const company = pick([
    '.topcard__org-name-link',
    'a.topcard__flavor--link',
    '.company-name',
    '[data-qa="company-name"]',
    'meta[property="og:site_name"]',
  ]) || document.querySelector('meta[property="og:site_name"]')?.content || '';

  const jd = pick([
    '.description__text',
    '#content',
    '.posting-description',
    '[data-testid="jobDescriptionText"]',
    'main',
    'article',
  ]).slice(0, 6000);

  return {
    role: title.slice(0, 140),
    company: company.slice(0, 120),
    url: location.href,
    jobDescription: jd,
  };
}

async function saveJob(target) {
  const serverUrl = ($('serverUrl').value || 'http://localhost:3000').trim().replace(/\/+$/, '');
  const token = ($('token').value || '').trim();
  const role = $('role').value.trim();
  const company = $('company').value.trim();
  const url = $('url').value.trim();
  const jobDescription = $('jd').value.trim();

  if (!role || !company) {
    setStatus('Role and Company are required.', true);
    return;
  }

  await chrome.storage.local.set({ hireosServerUrl: serverUrl, hireosToken: token });
  const endpoint = target === 'app' ? '/api/applications' : '/api/leads';
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  setStatus('Saving…');
  try {
    const res = await fetch(`${serverUrl}${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        company,
        role,
        url: url || undefined,
        source: detectSource(url),
        jobDescription: jobDescription || undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      setStatus('Already saved in HireOS!');
      return;
    }
    if (!res.ok) {
      setStatus(data.error || `Failed (${res.status})`, true);
      return;
    }
    setStatus(target === 'app' ? 'Saved to Applied ✓' : 'Saved to Leads ✓');
  } catch (err) {
    setStatus(`Could not reach HireOS: ${err.message}`, true);
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await chrome.storage.local.get(['hireosServerUrl', 'hireosToken']);
  if (stored.hireosServerUrl) $('serverUrl').value = stored.hireosServerUrl;
  if (stored.hireosToken) $('token').value = stored.hireosToken;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    $('url').value = tab.url || '';
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: scrapeActivePage,
      });
      if (result) {
        if (result.role) $('role').value = result.role;
        if (result.company) $('company').value = result.company;
        if (result.url) $('url').value = result.url;
        if (result.jobDescription) $('jd').value = result.jobDescription;
      }
    } catch {
      setStatus('Could not auto-read this tab — fill details manually.');
    }
  }

  $('btnSaveLead').onclick = () => saveJob('lead');
  $('btnSaveApp').onclick = () => saveJob('app');
});
