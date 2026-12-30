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

function fillFormWithProfile(profile) {
  const fullName = String(profile.name || '').trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  const firstName = parts[0] || '';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : '';
  const social = Array.isArray(profile.social_links) ? profile.social_links : [];
  const findSocial = (key) => {
    const hit = social.find((s) => String(s.network || '').toLowerCase().includes(key));
    if (!hit || !hit.username) return '';
    const u = String(hit.username).trim();
    if (/^https?:\/\//i.test(u)) return u;
    if (key === 'linkedin') return `https://linkedin.com/in/${u}`;
    if (key === 'github') return `https://github.com/${u}`;
    return u;
  };

  const fields = {
    fullName,
    firstName,
    lastName,
    email: profile.email || '',
    phone: profile.phone || '',
    location: profile.location || '',
    linkedin: findSocial('linkedin'),
    github: findSocial('github'),
    website: profile.website || '',
  };

  const setVal = (el, val) => {
    if (!el || !val || (el.value && el.value.trim().length > 0)) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };

  let filled = 0;
  const inputs = [...document.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input[type="url"], input:not([type])')];
  for (const el of inputs) {
    const sig = `${el.name || ''} ${el.id || ''} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('autocomplete') || ''}`.toLowerCase();
    if (/first.?name|given.?name|fname/.test(sig)) {
      if (setVal(el, fields.firstName)) filled += 1;
    } else if (/last.?name|family.?name|surname|lname/.test(sig)) {
      if (setVal(el, fields.lastName)) filled += 1;
    } else if (/\bname\b|full.?name/.test(sig) && !/company|org|user|card|refer/.test(sig)) {
      if (setVal(el, fields.fullName)) filled += 1;
    } else if (/email|e-mail/.test(sig) || el.type === 'email') {
      if (setVal(el, fields.email)) filled += 1;
    } else if (/phone|mobile|tel/.test(sig) || el.type === 'tel') {
      if (setVal(el, fields.phone)) filled += 1;
    } else if (/linkedin/.test(sig)) {
      if (setVal(el, fields.linkedin)) filled += 1;
    } else if (/github/.test(sig)) {
      if (setVal(el, fields.github)) filled += 1;
    } else if (/portfolio|website|personal.?site|urls\[other\]/.test(sig)) {
      if (setVal(el, fields.website)) filled += 1;
    } else if (/location|city|address/.test(sig) && !/street|zip|postal/.test(sig)) {
      if (setVal(el, fields.location)) filled += 1;
    }
  }
  return filled;
}

async function autofillActiveForm() {
  const serverUrl = ($('serverUrl').value || 'http://localhost:3000').trim().replace(/\/+$/, '');
  const token = ($('token').value || '').trim();
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  setStatus('Fetching Master Profile…');
  try {
    const res = await fetch(`${serverUrl}/api/profile/master`, { headers });
    if (!res.ok) {
      setStatus(`Failed to load profile (HTTP ${res.status})`, true);
      return;
    }
    const master = await res.json();
    const profile = (master && master.data) || {};
    if (!profile.name && !profile.email) {
      setStatus('Save your Master Profile in HireOS first!', true);
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) {
      setStatus('No active browser tab found.', true);
      return;
    }
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: fillFormWithProfile,
      args: [profile],
    });
    setStatus(result > 0 ? `Autofilled ${result} field(s) ✓` : 'No matching blank inputs found on this page.');
  } catch (err) {
    setStatus(`Autofill failed: ${err.message}`, true);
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
  if ($('btnAutofill')) $('btnAutofill').onclick = () => autofillActiveForm();
});
