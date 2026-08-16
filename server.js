const express = require('express');
const { randomUUID } = require('crypto');
const { scoreApplication } = require('./lib/scoring');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// ─── In-memory data store ──────────────────────────────
// NOTE: resets on restart — this is a single-user personal tracker,
// not a multi-tenant service. Swap for a real DB before relying on it.
let resume = { text: '', updatedAt: null };
let leads = [];         // jobs you're considering — not yet applied
let applications = [];  // jobs you've actually applied to

const VALID_STATUSES = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn'];

// ─── Helpers ────────────────────────────────────────────
function findOr404(collection, id, res) {
  const item = collection.find((x) => x.id === id);
  if (!item) {
    res.status(404).json({ error: 'Not found', id });
    return null;
  }
  return item;
}

async function runScoring(target) {
  try {
    const score = await scoreApplication({
      resumeText: resume.text,
      jobDescription: target.jobDescription,
      company: target.company,
      role: target.role
    });
    Object.assign(target, score);
  } catch (err) {
    target.probability = null;
    target.reasoning = `Scoring failed: ${err.message}`;
    target.scoredAt = null;
  }
}

// ─── Health check (infra — used by Docker/load balancers, not app data) ──
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    app: 'HireOS',
    timestamp: new Date().toISOString(),
    uptime: process.uptime()
  });
});

// ─── Root ───────────────────────────────────────────────
app.get('/', (req, res) => {
  res.status(200).json({
    message: 'Welcome to HireOS',
    version: '2.0.0',
    description: 'Personal job search tracker with AI-estimated hire probability',
    endpoints: {
      health: 'GET    /health',
      resume: 'GET    /api/resume\nPUT    /api/resume',
      leads: 'GET    /api/leads\nPOST   /api/leads\nPATCH  /api/leads/:id\nDELETE /api/leads/:id\nPOST   /api/leads/:id/apply',
      applications: 'GET    /api/applications\nGET    /api/applications/:id\nPOST   /api/applications\nPATCH  /api/applications/:id\nPOST   /api/applications/:id/score',
      stats: 'GET    /api/stats'
    }
  });
});

// ─── Resume ─────────────────────────────────────────────
app.get('/api/resume', (req, res) => {
  res.json(resume);
});

app.put('/api/resume', (req, res) => {
  const { text } = req.body;
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'text (string) is required' });
  }
  resume = { text, updatedAt: new Date().toISOString() };
  res.json(resume);
});

// ─── Leads (jobs you're considering) ───────────────────
app.get('/api/leads', (req, res) => {
  res.json({ leads });
});

app.post('/api/leads', (req, res) => {
  const { company, role, source, notes, jobDescription } = req.body;
  if (!company || !role) {
    return res.status(400).json({ error: 'company and role are required' });
  }
  const lead = {
    id: randomUUID(),
    company,
    role,
    source: source || null,
    notes: notes || null,
    jobDescription: jobDescription || null,
    status: 'considering',
    dateFound: new Date().toISOString()
  };
  leads.push(lead);
  res.status(201).json(lead);
});

app.patch('/api/leads/:id', (req, res) => {
  const lead = findOr404(leads, req.params.id, res);
  if (!lead) return;
  Object.assign(lead, req.body, { id: lead.id });
  res.json(lead);
});

app.delete('/api/leads/:id', (req, res) => {
  const idx = leads.findIndex((x) => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });
  leads.splice(idx, 1);
  res.status(204).send();
});

// Convert a lead into an application and auto-score it
app.post('/api/leads/:id/apply', async (req, res) => {
  const lead = findOr404(leads, req.params.id, res);
  if (!lead) return;

  const application = {
    id: randomUUID(),
    leadId: lead.id,
    company: lead.company,
    role: lead.role,
    jobDescription: lead.jobDescription,
    status: 'applied',
    dateApplied: new Date().toISOString(),
    probability: null,
    reasoning: null,
    scoredAt: null
  };
  applications.push(application);
  lead.status = 'applied';

  await runScoring(application);
  res.status(201).json(application);
});

// ─── Applications (jobs you've applied to) ─────────────
app.get('/api/applications', (req, res) => {
  res.json({ applications });
});

app.get('/api/applications/:id', (req, res) => {
  const application = findOr404(applications, req.params.id, res);
  if (application) res.json(application);
});

app.post('/api/applications', async (req, res) => {
  const { company, role, jobDescription, status } = req.body;
  if (!company || !role) {
    return res.status(400).json({ error: 'company and role are required' });
  }
  if (status && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
  }
  const application = {
    id: randomUUID(),
    leadId: null,
    company,
    role,
    jobDescription: jobDescription || null,
    status: status || 'applied',
    dateApplied: new Date().toISOString(),
    probability: null,
    reasoning: null,
    scoredAt: null
  };
  applications.push(application);

  await runScoring(application);
  res.status(201).json(application);
});

app.patch('/api/applications/:id', (req, res) => {
  const application = findOr404(applications, req.params.id, res);
  if (!application) return;
  const { status } = req.body;
  if (status && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` });
  }
  Object.assign(application, req.body, { id: application.id });
  res.json(application);
});

app.post('/api/applications/:id/score', async (req, res) => {
  const application = findOr404(applications, req.params.id, res);
  if (!application) return;
  await runScoring(application);
  res.json(application);
});

// ─── Stats (counts, statuses, top opportunities) ───────
app.get('/api/stats', (req, res) => {
  const byStatus = VALID_STATUSES.reduce((acc, s) => {
    acc[s] = applications.filter((a) => a.status === s).length;
    return acc;
  }, {});

  const scored = applications.filter((a) => typeof a.probability === 'number');
  const averageProbability = scored.length
    ? Math.round(scored.reduce((sum, a) => sum + a.probability, 0) / scored.length)
    : null;

  res.json({
    totalLeads: leads.length,
    totalApplications: applications.length,
    byStatus,
    averageProbability,
    topOpportunities: [...scored]
      .sort((a, b) => b.probability - a.probability)
      .slice(0, 5)
      .map((a) => ({
        id: a.id,
        company: a.company,
        role: a.role,
        probability: a.probability,
        status: a.status
      }))
  });
});

// ─── 404 handler ────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found', path: req.path });
});

// ─── Start Server ───────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log(`HireOS running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});
