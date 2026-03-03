import { extractDomain } from '../../shared/analysis.js';

const MAX_SITEMAPS_PER_GROUP = 80;
const MAX_SITEMAP_DEPTH = 6;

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

function normalizeDomainHint(value) {
  const trimmed = String(value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!trimmed) return '';
  return extractDomain(`https://${trimmed}`) || trimmed.toLowerCase();
}

function dedupe(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function extractLocs(xmlText) {
  return Array.from(String(xmlText || '').matchAll(/<loc>([\s\S]*?)<\/loc>/gi))
    .map((match) => match[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim())
    .filter(Boolean);
}

function parseSitemapXml(xmlText) {
  const xml = String(xmlText || '');
  const sitemapBlocks = Array.from(xml.matchAll(/<sitemap\b[\s\S]*?>([\s\S]*?)<\/sitemap>/gi));
  const urlBlocks = Array.from(xml.matchAll(/<url\b[\s\S]*?>([\s\S]*?)<\/url>/gi));

  if (!sitemapBlocks.length && !urlBlocks.length) {
    return { sitemapUrls: [], pageUrls: extractLocs(xml) };
  }

  return {
    sitemapUrls: sitemapBlocks.flatMap((match) => extractLocs(match[1])),
    pageUrls: urlBlocks.flatMap((match) => extractLocs(match[1]))
  };
}

async function fetchSitemapTree(url, visited = new Set(), depth = 0, limitState = { count: 0 }) {
  if (!url || visited.has(url) || depth > MAX_SITEMAP_DEPTH || limitState.count >= MAX_SITEMAPS_PER_GROUP) {
    return { pageUrls: [], fetchedSitemaps: [], errors: [] };
  }

  visited.add(url);
  limitState.count += 1;

  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; ContentGapBot/0.3; +https://netlify.com)'
      }
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xmlText = await response.text();
    const parsed = parseSitemapXml(xmlText);
    const children = [];
    for (const sitemapUrl of parsed.sitemapUrls) {
      children.push(await fetchSitemapTree(sitemapUrl, visited, depth + 1, limitState));
    }
    return {
      pageUrls: dedupe([...(parsed.pageUrls || []), ...children.flatMap((child) => child.pageUrls)]),
      fetchedSitemaps: dedupe([response.url || url, ...children.flatMap((child) => child.fetchedSitemaps)]),
      errors: children.flatMap((child) => child.errors)
    };
  } catch (error) {
    return {
      pageUrls: [],
      fetchedSitemaps: [],
      errors: [{ sitemapUrl: url, message: error instanceof Error ? error.message : 'Fetch failed' }]
    };
  }
}

function filterUrlsByDomain(urls, domainHint) {
  const expectedDomain = normalizeDomainHint(domainHint);
  const normalized = dedupe(urls);
  if (!expectedDomain) return normalized;
  return normalized.filter((url) => extractDomain(url) === expectedDomain);
}

export default async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  const body = await parseBody(event);
  const groups = Array.isArray(body.groups) ? body.groups : [];
  if (!groups.length) return json(400, { error: 'No sitemap groups supplied.' });

  const results = [];
  for (const group of groups) {
    const sitemapUrls = dedupe(Array.isArray(group.sitemapUrls) ? group.sitemapUrls.map((item) => String(item || '').trim()) : []);
    if (!sitemapUrls.length) continue;
    const groupResults = [];
    for (const sitemapUrl of sitemapUrls) {
      groupResults.push(await fetchSitemapTree(sitemapUrl));
    }
    const urls = filterUrlsByDomain(groupResults.flatMap((result) => result.pageUrls), group.domain);
    const resolvedDomain = normalizeDomainHint(group.domain || urls[0] || '');
    results.push({
      role: group.role === 'client' ? 'client' : 'competitor',
      domain: normalizeDomainHint(group.domain),
      resolvedDomain,
      sitemapCount: sitemapUrls.length,
      urlCount: urls.length,
      urls,
      fetchedSitemaps: dedupe(groupResults.flatMap((result) => result.fetchedSitemaps)),
      errors: groupResults.flatMap((result) => result.errors)
    });
  }

  return json(200, {
    source: 'api',
    groups: results,
    records: results.flatMap((group) => group.urls.map((url) => ({ URL: url })))
  });
}
