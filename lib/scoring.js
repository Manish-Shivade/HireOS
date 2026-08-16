const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-sonnet-5';

/**
 * Estimates hire probability by comparing a resume against a job description
 * using the Anthropic API. Returns { probability, reasoning, scoredAt }.
 * probability is null (with an explanatory reasoning string) if scoring
 * can't run — e.g. no API key configured, no resume on file, or no JD.
 */
async function scoreApplication({ resumeText, jobDescription, company, role }) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return {
      probability: null,
      reasoning: 'ANTHROPIC_API_KEY is not set — configure it in your environment to enable AI scoring.',
      scoredAt: null
    };
  }
  if (!resumeText) {
    return {
      probability: null,
      reasoning: 'No resume on file yet — set one with PUT /api/resume, then re-score.',
      scoredAt: null
    };
  }
  if (!jobDescription) {
    return {
      probability: null,
      reasoning: 'This entry has no job description to score against.',
      scoredAt: null
    };
  }

  const prompt = `You are an experienced technical recruiter. Compare the candidate's resume against the job description and estimate their probability of being hired for this specific role, as a percentage.

Respond with ONLY a JSON object and nothing else, in exactly this shape:
{"probability": <integer 0-100>, "reasoning": "<2-3 sentence explanation citing specific matches or gaps>"}

ROLE: ${role} at ${company}

JOB DESCRIPTION:
${jobDescription}

CANDIDATE RESUME:
${resumeText}`;

  const response = await fetch(ANTHROPIC_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
      max_tokens: 300,
      messages: [{ role: 'user', content: prompt }]
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errText}`);
  }

  const data = await response.json();
  const textBlock = data.content.find((block) => block.type === 'text');
  if (!textBlock) {
    throw new Error('Anthropic API returned no text content');
  }

  const cleaned = textBlock.text.replace(/```json|```/g, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`Could not parse scoring response as JSON: ${cleaned.slice(0, 200)}`);
  }

  if (typeof parsed.probability !== 'number' || parsed.probability < 0 || parsed.probability > 100) {
    throw new Error(`Scoring response had an invalid probability value: ${JSON.stringify(parsed)}`);
  }

  return {
    probability: Math.round(parsed.probability),
    reasoning: parsed.reasoning || null,
    scoredAt: new Date().toISOString()
  };
}

module.exports = { scoreApplication };
