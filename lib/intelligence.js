'use strict';

const { containsKeyword } = require('./atsAnalyzer');
const { callLlm, detectProvider, extractJsonObject } = require('./ai');

const RESPONSE_STATUSES = new Set(['screening', 'interviewing', 'final', 'offer']);
const LATE_STAGE_STATUSES = new Set(['interviewing', 'final', 'offer']);

/**
 * 1. Interview Landmine Check (CV Claim Auditor)
 * Finds unbacked "naked" skills, superlatives, and vague buzzword bullets
 * that interviewers love to poke at — and generates tough follow-up questions.
 */
function auditCvLandmines(profile = {}, jobDescription = '') {
  const landmines = [];
  const evidenceParts = [
    ...(profile.experience || []).flatMap((e) => [e.position, e.company, e.summary, ...(e.highlights || [])]),
    ...(profile.projects || []).flatMap((p) => [p.name, p.summary, ...(p.highlights || [])]),
    ...(profile.education || []).flatMap((ed) => [ed.degree, ed.area, ed.summary, ...(ed.highlights || [])]),
    ...(profile.certifications || []),
    ...(profile.custom_sections || []).flatMap((cs) => [cs.title, ...(cs.items || [])]),
  ];
  const evidenceText = evidenceParts.filter(Boolean).join(' ').toLowerCase();

  // Check for "naked skills": listed in Skills section with zero backing in experience/projects/certs
  const nakedSkills = [];
  for (const sg of profile.skills || []) {
    const items = String(sg.details || '')
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const skill of items) {
      if (!containsKeyword(evidenceText, skill)) {
        nakedSkills.push(skill);
        if (landmines.length < 18) {
          landmines.push({
            severity: 'high',
            category: 'unbacked_skill',
            claim: skill,
            location: `Skills (${sg.label})`,
            why: `"${skill}" appears in your Skills list, but zero bullets, projects, or certifications mention using it.`,
            followUpQuestion: `I see ${skill} on your resume, though none of your roles describe it. Walk me through a concrete production problem you solved with ${skill}—what broke and how did you fix it?`,
          });
        }
      }
    }
  }

  // Check bullets for superlatives / extreme claims / vague buzzwords
  const extremeClaims = [
    { re: /\b100%\s*(?:uptime|availability|reliable|error[- ]free|automated|coverage)\b/i, msg: 'Absolute 100% claim invites immediate edge-case probing.' },
    { re: /\bzero\s+(?:downtime|incidents?|bugs?|failures?|errors?)\b/i, msg: '"Zero downtime/incidents" sounds optimistic — interviewers will test how you handled partial failures.' },
    { re: /\b(?:single[- ]handedly|solely|entire\s+(?:platform|system|architecture))\b/i, msg: 'Sole-ownership claim triggers team-collaboration and scope questions.' },
  ];
  const vagueClaims = [
    { re: /\b(?:responsible for|worked on|helped with|assisted in|involved in|familiar with)\b/i, msg: 'Passive phrasing hides your actual decision-making and impact.' },
    { re: /\b(?:spearheaded|revolutionized|synergized|championed)\b/i, msg: 'Buzzword verb without a concrete number or artifact sounds inflated.' },
  ];

  const allEntries = [
    ...(profile.experience || []).map((e) => ({ label: `${e.position || 'Role'} @ ${e.company || 'Company'}`, bullets: e.highlights || [] })),
    ...(profile.projects || []).map((p) => ({ label: `Project: ${p.name || 'Project'}`, bullets: p.highlights || [] })),
  ];

  for (const entry of allEntries) {
    for (const bullet of entry.bullets) {
      for (const rule of extremeClaims) {
        if (rule.re.test(bullet)) {
          landmines.push({
            severity: 'high',
            category: 'extreme_claim',
            claim: bullet,
            location: entry.label,
            why: rule.msg,
            followUpQuestion: `On this bullet ("${bullet.slice(0, 90)}${bullet.length > 90 ? '…' : ''}") — what exact boundary conditions, trade-offs, or failures happened, and what did you NOT control?`,
          });
          break;
        }
      }
      for (const rule of vagueClaims) {
        if (rule.re.test(bullet) && !/\d+%|\$\d+|\d+\s*(?:ms|s|x|k|m|users|services|nodes|hosts)/i.test(bullet)) {
          landmines.push({
            severity: 'medium',
            category: 'vague_bullet',
            claim: bullet,
            location: entry.label,
            why: rule.msg,
            followUpQuestion: `What specific technical decision did YOU personally make here, and how did you measure whether it succeeded?`,
          });
          break;
        }
      }
    }
  }

  // Flag JD keywords mentioned only in summary/skills if JD provided
  const highCount = landmines.filter((l) => l.severity === 'high').length;
  const medCount = landmines.filter((l) => l.severity === 'medium').length;
  const riskScore = Math.min(100, highCount * 16 + medCount * 7);

  return {
    riskScore,
    riskLabel: riskScore >= 60 ? 'High Risk' : riskScore >= 25 ? 'Moderate' : 'Clean & Defensible',
    nakedSkillsCount: nakedSkills.length,
    nakedSkills: nakedSkills.slice(0, 20),
    jdProvided: Boolean(String(jobDescription || '').trim()),
    landmines: landmines.slice(0, 25),
  };
}

/**
 * 2. Application Effort-to-Callback ROI Analyzer
 */
function computeRoiReport(applications = [], variants = []) {
  const variantById = new Map(variants.map((v) => [v.id, v]));

  function groupStats(items, keyFn) {
    const map = new Map();
    for (const a of items) {
      const key = keyFn(a) || 'unspecified';
      if (!map.has(key)) {
        map.set(key, { key, applied: 0, callbacks: 0, interviews: 0, offers: 0, minutes: 0 });
      }
      const g = map.get(key);
      g.applied += 1;
      g.minutes += Number(a.minutesSpent) || 20;
      if (RESPONSE_STATUSES.has(a.status)) g.callbacks += 1;
      if (LATE_STAGE_STATUSES.has(a.status)) g.interviews += 1;
      if (a.status === 'offer') g.offers += 1;
    }
    return [...map.values()]
      .map((g) => {
        const hours = Math.round((g.minutes / 60) * 10) / 10;
        return {
          ...g,
          hours,
          callbackRatePct: g.applied ? Math.round((g.callbacks / g.applied) * 100) : 0,
          interviewRatePct: g.applied ? Math.round((g.interviews / g.applied) * 100) : 0,
          offerRatePct: g.applied ? Math.round((g.offers / g.applied) * 100) : 0,
          callbacksPerHour: hours > 0 ? Math.round((g.callbacks / hours) * 100) / 100 : 0,
        };
      })
      .sort((a, b) => b.callbackRatePct - a.callbackRatePct || b.applied - a.applied);
  }

  const bySource = groupStats(applications, (a) => a.source || 'unspecified');
  const byTheme = groupStats(applications, (a) => {
    const v = a.linkedVariantId && variantById.get(a.linkedVariantId);
    return v ? v.theme : 'unlinked';
  });
  const byStrategy = groupStats(applications, (a) => {
    const v = a.linkedVariantId && variantById.get(a.linkedVariantId);
    return v ? v.strategy : 'unlinked';
  });

  const insights = [];
  if (bySource.length >= 2) {
    const best = bySource.find((x) => x.applied >= 2 && x.callbacks > 0);
    const worst = [...bySource].reverse().find((x) => x.applied >= 2 && x.callbackRatePct === 0);
    if (best && worst && best.key !== worst.key) {
      insights.push(`Focus more effort on "${best.key}" (${best.callbackRatePct}% callback) — "${worst.key}" has ${worst.applied} applies and 0% callbacks so far.`);
    }
  }
  const bestTheme = byTheme.find((x) => x.key !== 'unlinked' && x.applied >= 1 && x.callbacks > 0);
  if (bestTheme) {
    insights.push(`CV theme "${bestTheme.key}" is converting best at ${bestTheme.callbackRatePct}% callback rate.`);
  }
  if (!insights.length) {
    insights.push('Log minutes spent and link CV variants to each application to unlock source & theme ROI comparisons.');
  }

  const totalMinutes = applications.reduce((sum, a) => sum + (Number(a.minutesSpent) || 20), 0);
  return {
    totalApplications: applications.length,
    totalHoursSpent: Math.round((totalMinutes / 60) * 10) / 10,
    bySource,
    byTheme,
    byStrategy,
    insights,
  };
}

/**
 * 3. Personal Company Ghost-Rate & Response-Time Memory
 */
function computeGhostRates(applications = []) {
  const nowMs = Date.now();
  const GHOST_DAYS = 14;

  function bucket(keyFn) {
    const map = new Map();
    for (const a of applications) {
      const k = keyFn(a) || 'unspecified';
      if (!map.has(k)) {
        map.set(k, { key: k, total: 0, responded: 0, ghosted: 0, responseDaysSum: 0, responseDaysCount: 0, pendingOver14d: 0 });
      }
      const b = map.get(k);
      b.total += 1;
      const appliedMs = Date.parse(a.dateApplied);
      const ageDays = Number.isNaN(appliedMs) ? 0 : Math.max(0, Math.floor((nowMs - appliedMs) / 86400_000));

      if (a.status === 'ghosted') {
        b.ghosted += 1;
      } else if (a.status === 'applied' && ageDays >= GHOST_DAYS) {
        b.ghosted += 1;
        b.pendingOver14d += 1;
      } else if (RESPONSE_STATUSES.has(a.status) || a.status === 'rejected') {
        b.responded += 1;
        const respIso = a.firstResponseAt || a.lastActivityAt;
        const respMs = respIso ? Date.parse(respIso) : NaN;
        if (!Number.isNaN(respMs) && !Number.isNaN(appliedMs) && respMs >= appliedMs) {
          b.responseDaysSum += Math.round((respMs - appliedMs) / 86400_000);
          b.responseDaysCount += 1;
        }
      }
    }
    return [...map.values()]
      .map((b) => ({
        key: b.key,
        total: b.total,
        responded: b.responded,
        ghosted: b.ghosted,
        pendingOver14d: b.pendingOver14d,
        ghostRatePct: b.total ? Math.round((b.ghosted / b.total) * 100) : 0,
        avgResponseDays: b.responseDaysCount ? Math.round((b.responseDaysSum / b.responseDaysCount) * 10) / 10 : null,
      }))
      .sort((a, b) => b.ghostRatePct - a.ghostRatePct || b.total - a.total);
  }

  return {
    thresholdDays: GHOST_DAYS,
    byCompany: bucket((a) => a.company),
    bySource: bucket((a) => a.source || 'unspecified'),
  };
}

/**
 * 4. Role-Drift Detector & Competing-Offer Alignment Brief
 */
function parseSalaryNumber(str) {
  const m = String(str || '').replace(/,/g, '').match(/(\d{2,6})\s*k?/i);
  if (!m) return null;
  let val = Number(m[1]);
  if (/k/i.test(m[0]) || val < 1000) val *= 1000;
  return val;
}

function evaluateRoleDrift(application) {
  const reality = application && application.interviewReality;
  if (!reality || (!reality.actualTitle && !reality.actualSalaryRange && !reality.actualWorkMode && !reality.actualScope)) {
    return { severity: 'none', flags: [] };
  }
  const flags = [];

  if (reality.actualWorkMode && application.workMode && reality.actualWorkMode.toLowerCase() !== application.workMode.toLowerCase()) {
    flags.push(`Work mode drifted: applied as "${application.workMode}", interview described "${reality.actualWorkMode}".`);
  }
  if (reality.actualTitle && application.role && reality.actualTitle.toLowerCase() !== application.role.toLowerCase()) {
    flags.push(`Title changed: applied for "${application.role}", interview described "${reality.actualTitle}".`);
  }
  const appliedSal = parseSalaryNumber(application.salaryRange);
  const actualSal = parseSalaryNumber(reality.actualSalaryRange);
  if (appliedSal && actualSal && actualSal < appliedSal * 0.9) {
    flags.push(`Compensation dropped >10%: listed ${application.salaryRange}, interview mentioned ${reality.actualSalaryRange}.`);
  }
  if (reality.redFlagNotes && String(reality.redFlagNotes).trim()) {
    flags.push(`Personal red-flag note: ${String(reality.redFlagNotes).trim()}`);
  }

  const severity = flags.length >= 2 || flags.some((f) => f.startsWith('Compensation dropped') || f.startsWith('Work mode drifted'))
    ? 'high'
    : flags.length === 1
    ? 'low'
    : 'none';
  return { severity, flags };
}

async function buildCompetingOfferBrief(applications = [], interviews = []) {
  const activeLate = applications
    .filter((a) => ['screening', 'interviewing', 'final', 'offer'].includes(a.status))
    .map((a) => {
      const ivs = interviews.filter((i) => i.applicationId === a.id && i.outcome === 'scheduled');
      return {
        id: a.id,
        company: a.company,
        role: a.role,
        status: a.status,
        salaryRange: (a.interviewReality && a.interviewReality.actualSalaryRange) || a.salaryRange || 'Unspecified',
        workMode: (a.interviewReality && a.interviewReality.actualWorkMode) || a.workMode || 'Unspecified',
        drift: evaluateRoleDrift(a),
        nextInterviewAt: ivs.length ? ivs[0].scheduledAt : null,
      };
    });

  const hasLeverage = activeLate.length >= 2;
  const offerNames = activeLate.map((a) => `${a.company} (${a.status}${a.salaryRange !== 'Unspecified' ? `, ${a.salaryRange}` : ''})`).join(', ');

  let script = '';
  if (!activeLate.length) {
    script = 'No active screening/interview/offer processes yet. Once you reach late stages, HireOS builds a timeline & negotiation brief automatically.';
  } else if (!hasLeverage) {
    const solo = activeLate[0];
    script = `You have 1 active late-stage process (${solo.company} — ${solo.role}). Keep building 1–2 parallel pipelines before negotiating; if asked about timeline, say: "I'm excited about ${solo.company} and actively progressing conversations this week, so I'd love to understand your decision timeline."`;
  } else {
    const lead = activeLate.find((a) => a.status === 'offer') || activeLate[0];
    const others = activeLate.filter((a) => a.id !== lead.id).map((a) => a.company).join(' and ');
    script = `Subject: Quick update on my interview timeline\n\nHi [Recruiter at ${others}],\n\nI wanted to be transparent as I'm genuinely excited about the ${lead.role} opportunity with your team. I'm currently in late stages / offer review with ${lead.company} and expect to make a decision soon.\n\nIf it's possible to accelerate our next round over the next few days, I'd love to keep you firmly in consideration!\n\nBest regards,\n[Your Name]`;

    const provider = detectProvider();
    if (provider !== 'deterministic') {
      try {
        const prompt = `Write a concise 4-sentence competing-offer alignment script so the candidate can ethically speed up slower interviews and strengthen leverage.
Active processes: ${offerNames}. Return ONLY plain text.`;
        const { text } = await callLlm(prompt, { provider, maxTokens: 350 });
        if (text && text.trim()) script = text.trim();
      } catch { /* keep template script */ }
    }
  }

  return {
    activeCount: activeLate.length,
    hasLeverage,
    processes: activeLate,
    script,
  };
}

/**
 * 5. Autopsy Weak-Spot Heatmap helper
 */
function summarizeAutopsies(autopsies = []) {
  const byTopic = new Map();
  for (const a of autopsies) {
    const topic = (a.topic || 'General').trim();
    if (!byTopic.has(topic)) {
      byTopic.set(topic, { topic, total: 0, open: 0, mastered: 0, confSum: 0, questions: [] });
    }
    const g = byTopic.get(topic);
    g.total += 1;
    g.confSum += Number(a.confidence) || 2;
    if (a.mastered) g.mastered += 1;
    else {
      g.open += 1;
      g.questions.push(a.question);
    }
  }
  const heatmap = [...byTopic.values()]
    .map((g) => ({
      topic: g.topic,
      total: g.total,
      open: g.open,
      mastered: g.mastered,
      avgConfidence: g.total ? Math.round((g.confSum / g.total) * 10) / 10 : 0,
      sampleOpenQuestions: g.questions.slice(0, 3),
    }))
    .sort((a, b) => b.open - a.open || a.avgConfidence - b.avgConfidence);

  return {
    totalLogged: autopsies.length,
    openWeakSpots: autopsies.filter((a) => !a.mastered).length,
    masteredCount: autopsies.filter((a) => a.mastered).length,
    heatmap,
  };
}

module.exports = {
  auditCvLandmines,
  computeRoiReport,
  computeGhostRates,
  evaluateRoleDrift,
  buildCompetingOfferBrief,
  summarizeAutopsies,
};
