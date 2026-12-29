'use strict';

const { extractJdKeywords, profileToSearchableText } = require('./atsAnalyzer');

// All 9 ATS-verified themes modeled after ats-cv-builder (RenderCV)
const AVAILABLE_THEMES = [
  {
    id: 'engineeringresumes',
    name: 'Engineering Resumes',
    badge: 'Top ATS Pick',
    description: 'Single-column classic serif layout modeled after r/engineeringresumes. Ultra-clean, zero clutter.',
    font: 'Georgia, "Times New Roman", serif',
    defaultColor: '#000000',
    headerAlign: 'center',
    ruleStyle: 'bottom',
  },
  {
    id: 'sb2nov',
    name: 'Jake / SB2Nov Minimal',
    badge: 'FAANG Favorite',
    description: 'Minimalist layout with crisp full-width section rules and tight bullet hierarchy.',
    font: '"Computer Modern", Georgia, "Liberation Serif", serif',
    defaultColor: '#000000',
    headerAlign: 'center',
    ruleStyle: 'bottom-thin',
  },
  {
    id: 'harvard',
    name: 'Harvard Executive',
    badge: 'Leadership & Consulting',
    description: 'Traditional Harvard-style compact margins and authoritative serif hierarchy.',
    font: '"Palatino Linotype", "Book Antiqua", Georgia, serif',
    defaultColor: '#000000',
    headerAlign: 'center',
    ruleStyle: 'caps-bottom',
  },
  {
    id: 'classic',
    name: 'Classic Navy',
    badge: 'Balanced All-Rounder',
    description: 'Timeless structured CV with subtle accent headings and clean date alignment.',
    font: '"Segoe UI", "Inter", Arial, sans-serif',
    defaultColor: '#004f90',
    headerAlign: 'center',
    ruleStyle: 'accent-bottom',
  },
  {
    id: 'engineeringclassic',
    name: 'Engineering Modern Sans',
    badge: 'Modern Tech',
    description: 'Left-aligned modern sans-serif header with crisp full-line section dividers.',
    font: '"Inter", "Helvetica Neue", Arial, sans-serif',
    defaultColor: '#004f90',
    headerAlign: 'left',
    ruleStyle: 'accent-bottom',
  },
  {
    id: 'opal',
    name: 'Opal Clean',
    badge: 'Product & Startup',
    description: 'Airy sans-serif design with generous whitespace and modern legibility.',
    font: '"Lato", "Segoe UI", Arial, sans-serif',
    defaultColor: '#1e3a5f',
    headerAlign: 'left',
    ruleStyle: 'subtle',
  },
  {
    id: 'moderncv',
    name: 'ModernCV Accent',
    badge: 'Structured Accent',
    description: 'Inspired by LaTeX moderncv with crisp accent bar headings and strong visual rhythm.',
    font: '"Segoe UI", "Calibri", Arial, sans-serif',
    defaultColor: '#0e5a8a',
    headerAlign: 'left',
    ruleStyle: 'left-bar',
  },
  {
    id: 'ember',
    name: 'Ember Editorial',
    badge: 'Distinctive',
    description: 'Warm serif display name paired with crisp modern body copy.',
    font: '"Ubuntu", "Segoe UI", Arial, sans-serif',
    defaultColor: '#9a3412',
    headerAlign: 'left',
    ruleStyle: 'accent-bottom',
  },
  {
    id: 'ink',
    name: 'Ink Serif',
    badge: 'Academic & Research',
    description: 'Refined garamond-style serif typography suited for senior engineers and researchers.',
    font: '"EB Garamond", Garamond, Georgia, serif',
    defaultColor: '#1f2937',
    headerAlign: 'center',
    ruleStyle: 'subtle',
  },
];

const VARIANT_STRATEGIES = [
  {
    id: 'ats-balanced',
    name: 'ATS Clean Balanced',
    theme: 'engineeringresumes',
    description: 'Maximum ATS readability with balanced summary, experience, skills, and projects.',
  },
  {
    id: 'technical-focus',
    name: 'Technical / Skills-First',
    theme: 'engineeringclassic',
    description: 'Leads with categorized JD-matched technical skills right below the summary.',
  },
  {
    id: 'impact-focus',
    name: 'Impact & Metrics',
    theme: 'classic',
    description: 'Prioritizes quantified achievements and business-outcome bullets first in every role.',
  },
  {
    id: 'compact-1page',
    name: 'Compact 1-Page',
    theme: 'sb2nov',
    description: 'Trims to the highest-relevance bullets per role for a crisp single-page recruiter scan.',
  },
  {
    id: 'executive',
    name: 'Executive / Leadership',
    theme: 'harvard',
    description: 'Formal layout emphasizing scope, ownership, architecture, and strategic outcomes.',
  },
];

function getThemeById(themeId) {
  return AVAILABLE_THEMES.find((t) => t.id === themeId) || AVAILABLE_THEMES[0];
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(s)) return `https://${s}`;
  return '';
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((x) => String(x || '').trim()).filter(Boolean);
}

function normalizeProfile(raw = {}) {
  return {
    name: String(raw.name || '').trim(),
    headline: String(raw.headline || '').trim(),
    location: String(raw.location || '').trim(),
    email: String(raw.email || '').trim(),
    phone: String(raw.phone || '').trim(),
    website: String(raw.website || '').trim(),
    social_links: Array.isArray(raw.social_links)
      ? raw.social_links
          .map((s) => ({
            network: String(s.network || 'LinkedIn').trim(),
            username: String(s.username || '').trim(),
          }))
          .filter((s) => s.username)
      : [],
    summary: String(raw.summary || '').trim(),
    skills: Array.isArray(raw.skills)
      ? raw.skills
          .map((g) => ({
            label: String(g.label || '').trim(),
            details: String(g.details || '').trim(),
          }))
          .filter((g) => g.label && g.details)
      : [],
    extra_skills_text: String(raw.extra_skills_text || '').trim(),
    experience: Array.isArray(raw.experience)
      ? raw.experience
          .map((e) => ({
            company: String(e.company || '').trim(),
            position: String(e.position || '').trim(),
            location: String(e.location || '').trim(),
            start_date: String(e.start_date || '').trim(),
            end_date: String(e.end_date || 'present').trim(),
            summary: String(e.summary || '').trim(),
            highlights: normalizeStringArray(e.highlights),
          }))
          .filter((e) => e.company || e.position)
      : [],
    education: Array.isArray(raw.education)
      ? raw.education
          .map((e) => ({
            institution: String(e.institution || '').trim(),
            area: String(e.area || '').trim(),
            degree: String(e.degree || '').trim(),
            location: String(e.location || '').trim(),
            start_date: String(e.start_date || '').trim(),
            end_date: String(e.end_date || '').trim(),
            date: String(e.date || '').trim(),
            summary: String(e.summary || '').trim(),
            highlights: normalizeStringArray(e.highlights),
          }))
          .filter((e) => e.institution || e.area)
      : [],
    projects: Array.isArray(raw.projects)
      ? raw.projects
          .map((p) => ({
            name: String(p.name || '').trim(),
            url: String(p.url || '').trim(),
            start_date: String(p.start_date || '').trim(),
            end_date: String(p.end_date || '').trim(),
            date: String(p.date || '').trim(),
            location: String(p.location || '').trim(),
            summary: String(p.summary || '').trim(),
            highlights: normalizeStringArray(p.highlights),
          }))
          .filter((p) => p.name)
      : [],
    certifications: normalizeStringArray(raw.certifications),
    custom_sections: Array.isArray(raw.custom_sections)
      ? raw.custom_sections
          .map((cs) => ({
            title: String(cs.title || '').trim(),
            items: normalizeStringArray(cs.items),
          }))
          .filter((cs) => cs.title && cs.items.length)
      : [],
    section_order: Array.isArray(raw.section_order) && raw.section_order.length
      ? raw.section_order
      : ['summary', 'experience', 'skills', 'projects', 'education', 'certifications', 'custom_sections'],
  };
}

function mergeExtraSkills(skills, extraSkillsText, jdKeywords) {
  const groups = (skills || []).map((g) => ({ label: g.label, details: g.details }));
  if (!extraSkillsText || !extraSkillsText.trim()) return groups;

  const extras = extraSkillsText
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const existingLower = new Set();
  for (const g of groups) {
    for (const item of g.details.split(/[,;]+/)) {
      if (item.trim()) existingLower.add(item.trim().toLowerCase());
    }
  }

  const jdLow = new Set((jdKeywords || []).map((k) => k.toLowerCase()));
  const additions = [];
  for (const sk of extras) {
    if (!existingLower.has(sk.toLowerCase())) {
      existingLower.add(sk.toLowerCase());
      additions.push(sk);
    }
  }

  if (additions.length) {
    additions.sort((a, b) => {
      const aMatch = jdLow.has(a.toLowerCase()) ? 0 : 1;
      const bMatch = jdLow.has(b.toLowerCase()) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return a.localeCompare(b);
    });
    groups.unshift({
      label: 'Target Role & Technical Skills',
      details: additions.join(', '),
    });
  }
  return groups;
}

function bulletRelevanceScore(bullet, jdLower, preferMetrics) {
  const low = String(bullet || '').toLowerCase();
  let score = 0;
  for (const kw of jdLower) {
    if (low.includes(kw)) score += 3;
  }
  const hasMetric = /\d+%|\$\d+|\d+\+?|\d+x/i.test(bullet);
  if (hasMetric) score += preferMetrics ? 6 : 2;
  return score;
}

function deterministicTailor(profileInput, jobDescription = '', targetRole = '', extraSkillsText = '', strategy = 'ats-balanced') {
  const updated = normalizeProfile(deepClone(profileInput || {}));
  const jdKeywords = extractJdKeywords(jobDescription);
  const jdLower = jdKeywords.map((k) => k.toLowerCase());
  const mergedExtras = [updated.extra_skills_text, extraSkillsText].filter(Boolean).join(', ');

  if (targetRole && targetRole.trim()) {
    updated.headline = targetRole.trim();
  }

  updated.skills = mergeExtraSkills(updated.skills, mergedExtras, jdKeywords);
  // Sort skills inside each group so JD matches float to the front
  updated.skills = updated.skills.map((g) => {
    const items = g.details.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    if (jdLower.length && items.length > 1) {
      items.sort((a, b) => {
        const aHit = jdLower.some((kw) => a.toLowerCase().includes(kw)) ? 0 : 1;
        const bHit = jdLower.some((kw) => b.toLowerCase().includes(kw)) ? 0 : 1;
        return aHit - bHit;
      });
    }
    return { label: g.label, details: items.join(', ') };
  });

  const preferMetrics = strategy === 'impact-focus' || strategy === 'executive';

  updated.experience = updated.experience.map((exp) => {
    let highlights = [...exp.highlights];
    if (highlights.length > 1) {
      highlights.sort((a, b) => bulletRelevanceScore(b, jdLower, preferMetrics) - bulletRelevanceScore(a, jdLower, preferMetrics));
    }
    if (strategy === 'compact-1page' && highlights.length > 3) {
      highlights = highlights.slice(0, 3);
    }
    return { ...exp, highlights };
  });

  updated.projects = updated.projects.map((proj) => {
    let highlights = [...proj.highlights];
    if (highlights.length > 1) {
      highlights.sort((a, b) => bulletRelevanceScore(b, jdLower, preferMetrics) - bulletRelevanceScore(a, jdLower, preferMetrics));
    }
    if (strategy === 'compact-1page' && highlights.length > 2) {
      highlights = highlights.slice(0, 2);
    }
    return { ...proj, highlights };
  });

  if (strategy === 'technical-focus') {
    updated.section_order = ['summary', 'skills', 'experience', 'projects', 'certifications', 'education'];
  } else if (strategy === 'executive') {
    updated.section_order = ['summary', 'experience', 'skills', 'education', 'projects', 'certifications'];
  } else if (strategy === 'compact-1page') {
    updated.section_order = ['summary', 'skills', 'experience', 'education', 'projects', 'certifications'];
  } else {
    updated.section_order = ['summary', 'experience', 'skills', 'projects', 'education', 'certifications'];
  }

  if (!updated.summary && (targetRole || jdKeywords.length)) {
    const roleLabel = updated.headline || 'Engineering Professional';
    const topSkills = updated.skills
      .slice(0, 2)
      .flatMap((g) => g.details.split(/[,;]+/).map((s) => s.trim()).filter(Boolean))
      .slice(0, 6);
    if (topSkills.length) {
      updated.summary = `Results-driven ${roleLabel} with hands-on expertise in ${topSkills.join(', ')}. Proven track record of delivering reliable, scalable systems aligned with business objectives.`;
    }
  }

  updated.extra_skills_text = '';
  const strategyMeta = VARIANT_STRATEGIES.find((s) => s.id === strategy);
  return {
    profile: updated,
    aiUsed: false,
    aiNotes: `Applied deterministic "${strategyMeta ? strategyMeta.name : strategy}" ATS keyword prioritization and layout tuning.`,
  };
}

function formatDateRange(item) {
  if (item.date) return item.date;
  const s = item.start_date || '';
  const e = item.end_date || '';
  if (s && e) return `${s} – ${e}`;
  return s || e || '';
}

function highlightKeywordsInHtml(escapedText, boldKeywords) {
  if (!boldKeywords || !boldKeywords.length) return escapedText;
  let out = escapedText;
  for (const kw of boldKeywords.slice(0, 14)) {
    if (!kw || kw.length < 3) continue;
    const re = new RegExp(`(?<![A-Za-z0-9])(${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![A-Za-z0-9])`, 'gi');
    out = out.replace(re, '<strong>$1</strong>');
  }
  return out;
}

function profileToMarkdown(profileInput) {
  const p = normalizeProfile(profileInput);
  const lines = [];
  if (p.name) lines.push(`# ${p.name}`);
  if (p.headline) lines.push(`**${p.headline}**`);
  const contact = [
    p.location,
    p.email,
    p.phone,
    p.website,
    ...p.social_links.map((s) => `${s.network}: ${s.username}`),
  ].filter(Boolean);
  if (contact.length) lines.push(contact.join(' | '));
  lines.push('');

  const sectionRenderers = {
    summary: () => {
      if (!p.summary) return;
      lines.push('## Summary', p.summary, '');
    },
    skills: () => {
      if (!p.skills.length) return;
      lines.push('## Skills');
      for (const g of p.skills) lines.push(`- **${g.label}:** ${g.details}`);
      lines.push('');
    },
    experience: () => {
      if (!p.experience.length) return;
      lines.push('## Experience');
      for (const e of p.experience) {
        const meta = [e.location, formatDateRange(e)].filter(Boolean).join(' | ');
        lines.push(`### ${e.position} — ${e.company}${meta ? ` (${meta})` : ''}`);
        if (e.summary) lines.push(e.summary);
        for (const h of e.highlights) lines.push(`- ${h}`);
        lines.push('');
      }
    },
    projects: () => {
      if (!p.projects.length) return;
      lines.push('## Projects');
      for (const proj of p.projects) {
        const title = proj.url ? `[${proj.name}](${proj.url})` : proj.name;
        const dt = formatDateRange(proj);
        lines.push(`### ${title}${dt ? ` (${dt})` : ''}`);
        if (proj.summary) lines.push(proj.summary);
        for (const h of proj.highlights) lines.push(`- ${h}`);
        lines.push('');
      }
    },
    education: () => {
      if (!p.education.length) return;
      lines.push('## Education');
      for (const edu of p.education) {
        const deg = [edu.degree, edu.area].filter(Boolean).join(' in ');
        const meta = [edu.location, formatDateRange(edu)].filter(Boolean).join(' | ');
        lines.push(`### ${edu.institution}${deg ? ` — ${deg}` : ''}${meta ? ` (${meta})` : ''}`);
        if (edu.summary) lines.push(edu.summary);
        for (const h of edu.highlights) lines.push(`- ${h}`);
        lines.push('');
      }
    },
    certifications: () => {
      if (!p.certifications.length) return;
      lines.push('## Certifications');
      for (const c of p.certifications) lines.push(`- ${c}`);
      lines.push('');
    },
    custom_sections: () => {
      for (const cs of p.custom_sections) {
        lines.push(`## ${cs.title}`);
        for (const item of cs.items) lines.push(`- ${item}`);
        lines.push('');
      }
    },
  };

  for (const key of p.section_order) {
    if (sectionRenderers[key]) sectionRenderers[key]();
  }
  if (!p.section_order.includes('custom_sections') && p.custom_sections.length) {
    sectionRenderers.custom_sections();
  }
  return lines.join('\n').trim() + '\n';
}

function profileToPlainText(profileInput) {
  const p = normalizeProfile(profileInput);
  const lines = [];
  if (p.name) lines.push(p.name.toUpperCase());
  if (p.headline) lines.push(p.headline);
  const contact = [
    p.location,
    p.email,
    p.phone,
    p.website,
    ...p.social_links.map((s) => `${s.network}: ${s.username}`),
  ].filter(Boolean);
  if (contact.length) lines.push(contact.join(' | '));
  lines.push('');

  const sectionRenderers = {
    summary: () => {
      if (!p.summary) return;
      lines.push('SUMMARY', '-------', p.summary, '');
    },
    skills: () => {
      if (!p.skills.length) return;
      lines.push('SKILLS', '------');
      for (const g of p.skills) lines.push(`${g.label}: ${g.details}`);
      lines.push('');
    },
    experience: () => {
      if (!p.experience.length) return;
      lines.push('EXPERIENCE', '----------');
      for (const e of p.experience) {
        const meta = [e.location, formatDateRange(e)].filter(Boolean).join(' | ');
        lines.push(`${e.position} | ${e.company}${meta ? ` | ${meta}` : ''}`);
        if (e.summary) lines.push(e.summary);
        for (const h of e.highlights) lines.push(`* ${h}`);
        lines.push('');
      }
    },
    projects: () => {
      if (!p.projects.length) return;
      lines.push('PROJECTS', '--------');
      for (const proj of p.projects) {
        const dt = formatDateRange(proj);
        lines.push(`${proj.name}${proj.url ? ` (${proj.url})` : ''}${dt ? ` | ${dt}` : ''}`);
        if (proj.summary) lines.push(proj.summary);
        for (const h of proj.highlights) lines.push(`* ${h}`);
        lines.push('');
      }
    },
    education: () => {
      if (!p.education.length) return;
      lines.push('EDUCATION', '---------');
      for (const edu of p.education) {
        const deg = [edu.degree, edu.area].filter(Boolean).join(' in ');
        const meta = [edu.location, formatDateRange(edu)].filter(Boolean).join(' | ');
        lines.push(`${edu.institution}${deg ? ` | ${deg}` : ''}${meta ? ` | ${meta}` : ''}`);
        if (edu.summary) lines.push(edu.summary);
        for (const h of edu.highlights) lines.push(`* ${h}`);
        lines.push('');
      }
    },
    certifications: () => {
      if (!p.certifications.length) return;
      lines.push('CERTIFICATIONS', '--------------');
      for (const c of p.certifications) lines.push(`* ${c}`);
      lines.push('');
    },
    custom_sections: () => {
      for (const cs of p.custom_sections) {
        const up = cs.title.toUpperCase();
        lines.push(up, '-'.repeat(Math.max(up.length, 6)));
        for (const item of cs.items) lines.push(`* ${item}`);
        lines.push('');
      }
    },
  };

  for (const key of p.section_order) {
    if (sectionRenderers[key]) sectionRenderers[key]();
  }
  if (!p.section_order.includes('custom_sections') && p.custom_sections.length) {
    sectionRenderers.custom_sections();
  }
  return lines.join('\n').trim() + '\n';
}

function renderCvHtml(profileInput, design = {}, options = {}) {
  const p = normalizeProfile(profileInput);
  const theme = getThemeById(design.theme);
  const color = /^#[0-9a-fA-F]{3,6}$/.test(design.accentColor || '')
    ? design.accentColor
    : theme.defaultColor;
  const pageSize = design.pageSize === 'a4' ? 'A4' : 'letter';
  const boldKw = design.boldMatchedKeywords ? (options.boldKeywords || []) : [];
  const compact = Boolean(options.compact || design.strategy === 'compact-1page');
  const title = escapeHtml(`${p.name || 'Candidate'} — CV`);

  const hRuleCss =
    theme.ruleStyle === 'left-bar'
      ? `border-left: 3.5px solid ${color}; padding-left: 8px; border-bottom: none;`
      : theme.ruleStyle === 'subtle'
      ? `border-bottom: 1px solid #cbd5e1;`
      : theme.ruleStyle === 'caps-bottom'
      ? `border-bottom: 1.5px solid ${color}; text-transform: uppercase; letter-spacing: 0.08em; font-size: 10.5pt;`
      : theme.ruleStyle === 'bottom-thin'
      ? `border-bottom: 1px solid #111;`
      : `border-bottom: 1.5px solid ${color};`;

  const contactItems = [];
  if (p.location) contactItems.push(`<span>${escapeHtml(p.location)}</span>`);
  if (p.email) contactItems.push(`<a href="mailto:${escapeHtml(p.email)}">${escapeHtml(p.email)}</a>`);
  if (p.phone) contactItems.push(`<span>${escapeHtml(p.phone)}</span>`);
  const siteUrl = sanitizeUrl(p.website);
  if (siteUrl) contactItems.push(`<a href="${escapeHtml(siteUrl)}" target="_blank" rel="noopener">${escapeHtml(p.website)}</a>`);
  for (const s of p.social_links) {
    contactItems.push(`<span>${escapeHtml(s.network)}: ${escapeHtml(s.username)}</span>`);
  }

  const sectionsHtml = [];
  const renderSection = {
    summary: () => {
      if (!p.summary) return;
      sectionsHtml.push(`
        <section>
          <h2>Summary</h2>
          <p class="summary">${highlightKeywordsInHtml(escapeHtml(p.summary), boldKw)}</p>
        </section>`);
    },
    experience: () => {
      if (!p.experience.length) return;
      const items = p.experience
        .map((e) => {
          const dt = formatDateRange(e);
          const bullets = e.highlights.length
            ? `<ul>${e.highlights.map((h) => `<li>${highlightKeywordsInHtml(escapeHtml(h), boldKw)}</li>`).join('')}</ul>`
            : '';
          return `
            <article class="entry">
              <div class="entry-head">
                <div><strong>${escapeHtml(e.position)}</strong>${e.company ? ` — <span class="company">${escapeHtml(e.company)}</span>` : ''}</div>
                <div class="meta">${escapeHtml([e.location, dt].filter(Boolean).join(' | '))}</div>
              </div>
              ${e.summary ? `<p class="entry-summary">${highlightKeywordsInHtml(escapeHtml(e.summary), boldKw)}</p>` : ''}
              ${bullets}
            </article>`;
        })
        .join('');
      sectionsHtml.push(`<section><h2>Experience</h2>${items}</section>`);
    },
    skills: () => {
      if (!p.skills.length) return;
      const rows = p.skills
        .map((g) => `<div class="skill-row"><strong>${escapeHtml(g.label)}:</strong> ${highlightKeywordsInHtml(escapeHtml(g.details), boldKw)}</div>`)
        .join('');
      sectionsHtml.push(`<section><h2>Skills</h2>${rows}</section>`);
    },
    projects: () => {
      if (!p.projects.length) return;
      const items = p.projects
        .map((proj) => {
          const url = sanitizeUrl(proj.url);
          const nameHtml = url
            ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener"><strong>${escapeHtml(proj.name)}</strong></a>`
            : `<strong>${escapeHtml(proj.name)}</strong>`;
          const bullets = proj.highlights.length
            ? `<ul>${proj.highlights.map((h) => `<li>${highlightKeywordsInHtml(escapeHtml(h), boldKw)}</li>`).join('')}</ul>`
            : '';
          return `
            <article class="entry">
              <div class="entry-head">
                <div>${nameHtml}</div>
                <div class="meta">${escapeHtml(formatDateRange(proj))}</div>
              </div>
              ${proj.summary ? `<p class="entry-summary">${highlightKeywordsInHtml(escapeHtml(proj.summary), boldKw)}</p>` : ''}
              ${bullets}
            </article>`;
        })
        .join('');
      sectionsHtml.push(`<section><h2>Projects</h2>${items}</section>`);
    },
    education: () => {
      if (!p.education.length) return;
      const items = p.education
        .map((edu) => {
          const deg = [edu.degree, edu.area].filter(Boolean).join(' in ');
          const bullets = edu.highlights.length
            ? `<ul>${edu.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
          return `
            <article class="entry">
              <div class="entry-head">
                <div><strong>${escapeHtml(edu.institution)}</strong>${deg ? ` — ${escapeHtml(deg)}` : ''}</div>
                <div class="meta">${escapeHtml([edu.location, formatDateRange(edu)].filter(Boolean).join(' | '))}</div>
              </div>
              ${edu.summary ? `<p class="entry-summary">${escapeHtml(edu.summary)}</p>` : ''}
              ${bullets}
            </article>`;
        })
        .join('');
      sectionsHtml.push(`<section><h2>Education</h2>${items}</section>`);
    },
    certifications: () => {
      if (!p.certifications.length) return;
      sectionsHtml.push(
        `<section><h2>Certifications</h2><ul class="compact-list">${p.certifications.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul></section>`
      );
    },
    custom_sections: () => {
      for (const cs of p.custom_sections) {
        sectionsHtml.push(
          `<section><h2>${escapeHtml(cs.title)}</h2><ul class="compact-list">${cs.items.map((item) => `<li>${highlightKeywordsInHtml(escapeHtml(item), boldKw)}</li>`).join('')}</ul></section>`
        );
      }
    },
  };

  for (const key of p.section_order) {
    if (renderSection[key]) renderSection[key]();
  }
  if (!p.section_order.includes('custom_sections') && p.custom_sections.length) {
    renderSection.custom_sections();
  }

  const autoPrintScript = options.autoPrint
    ? '<script>window.addEventListener("load", () => setTimeout(() => window.print(), 250));</script>'
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    @page { size: ${pageSize}; margin: ${compact ? '0.4in 0.45in' : '0.5in 0.55in'}; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: ${options.embedded ? '16px 18px' : '24px 28px'};
      font-family: ${theme.font};
      font-size: ${compact ? '9.2pt' : '9.8pt'};
      line-height: ${compact ? '1.3' : '1.38'};
      color: #111827;
      background: #ffffff;
    }
    .cv-sheet { max-width: 820px; margin: 0 auto; }
    header {
      text-align: ${theme.headerAlign};
      margin-bottom: ${compact ? '10px' : '14px'};
      padding-bottom: 8px;
      border-bottom: ${theme.ruleStyle === 'subtle' ? '1px solid #e2e8f0' : 'none'};
    }
    h1 {
      margin: 0;
      font-size: ${compact ? '19pt' : '22pt'};
      color: ${color};
      letter-spacing: 0.01em;
    }
    .headline {
      margin: 2px 0 6px;
      font-size: 10.5pt;
      color: ${color};
      font-weight: 600;
    }
    .contact {
      display: flex;
      flex-wrap: wrap;
      justify-content: ${theme.headerAlign === 'center' ? 'center' : 'flex-start'};
      gap: 4px 12px;
      font-size: 8.8pt;
      color: #374151;
    }
    .contact a { color: ${color}; text-decoration: none; }
    section { margin-bottom: ${compact ? '9px' : '12px'}; }
    h2 {
      margin: 0 0 6px;
      font-size: 11pt;
      color: ${color};
      padding-bottom: 2px;
      ${hRuleCss}
    }
    p.summary { margin: 0; }
    .entry { margin-bottom: ${compact ? '6px' : '8px'}; page-break-inside: avoid; }
    .entry-head {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
      flex-wrap: wrap;
    }
    .meta { font-size: 8.8pt; color: #4b5563; white-space: nowrap; }
    .company { color: #1f2937; }
    .entry-summary { margin: 2px 0 2px; font-style: italic; color: #374151; }
    ul { margin: 3px 0 0 18px; padding: 0; }
    li { margin-bottom: ${compact ? '1.5px' : '2.5px'}; }
    .compact-list { margin-left: 18px; }
    .skill-row { margin-bottom: 2.5px; }
    a { color: ${color}; }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
    .print-bar {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      max-width: 820px;
      margin: 0 auto 12px;
    }
    .print-btn {
      background: #1d4ed8;
      color: #fff;
      border: none;
      padding: 8px 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
  </style>
</head>
<body>
  ${options.showPrintBar ? '<div class="print-bar no-print"><button class="print-btn" onclick="window.print()">Print / Save as PDF</button></div>' : ''}
  <div class="cv-sheet">
    <header>
      <h1>${escapeHtml(p.name || 'Candidate Name')}</h1>
      ${p.headline ? `<div class="headline">${escapeHtml(p.headline)}</div>` : ''}
      ${contactItems.length ? `<div class="contact">${contactItems.join('')}</div>` : ''}
    </header>
    ${sectionsHtml.join('\n')}
  </div>
  ${autoPrintScript}
</body>
</html>`;
}

module.exports = {
  AVAILABLE_THEMES,
  VARIANT_STRATEGIES,
  getThemeById,
  normalizeProfile,
  deterministicTailor,
  profileToMarkdown,
  profileToPlainText,
  profileToSearchableText,
  renderCvHtml,
};
