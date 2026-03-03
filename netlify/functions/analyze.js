import { parseCsv, runAnalysis } from '../../shared/analysis.js';

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store'
    },
    body: JSON.stringify(body)
  };
}

async function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.body);
  } catch {
    return {};
  }
}

export default async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  const body = await parseBody(event);
  const records = Array.isArray(body.records) ? body.records : parseCsv(String(body.csvText || ''));

  if (!records.length) {
    return json(400, { error: 'No records supplied.' });
  }

  if (!Array.isArray(body.clientDomains) || !body.clientDomains.length) {
    return json(400, { error: 'Select at least one client domain.' });
  }

  try {
    const result = await runAnalysis({
      records,
      clientDomains: body.clientDomains,
      includePatterns: body.includePatterns,
      excludePatterns: body.excludePatterns,
      excludedCompetitors: body.excludedCompetitors,
      topBriefCount: Number(body.topBriefCount || 50),
      calendarHorizon: Number(body.calendarHorizon || 3),
      embeddingConfig: body.embeddingConfig || {}
    });

    return json(200, result);
  } catch (error) {
    return json(500, { error: error instanceof Error ? error.message : 'Analysis failed' });
  }
}
