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

function matchOne(html, regex) {
  return (html.match(regex)?.[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchMany(html, regex) {
  return [...html.matchAll(regex)].map((item) => item[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 280)
    .join(' ');
}

async function scrape(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; ContentGapBot/0.3; +https://netlify.com)'
    }
  });

  const html = await response.text();
  return {
    url,
    finalUrl: response.url,
    httpStatus: response.status,
    canonicalUrl: matchOne(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i),
    title: matchOne(html, /<title>([\s\S]*?)<\/title>/i),
    metaDescription: matchOne(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i),
    h1: matchOne(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i),
    headings: [
      ...matchMany(html, /<h2[^>]*>([\s\S]*?)<\/h2>/gi),
      ...matchMany(html, /<h3[^>]*>([\s\S]*?)<\/h3>/gi)
    ],
    extract: visibleText(html),
    fetchedAt: new Date().toISOString()
  };
}

export default async function handler(event) {
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' });

  const body = event.body ? JSON.parse(event.body) : {};
  const urls = Array.isArray(body.urls) ? body.urls : [];
  if (!urls.length) return json(400, { error: 'No URLs provided.' });

  const results = [];
  for (const url of urls) {
    try {
      results.push(await scrape(url));
    } catch (error) {
      results.push({
        url,
        errorReason: error instanceof Error ? error.message : 'Fetch failed',
        fetchedAt: new Date().toISOString()
      });
    }
  }

  return json(200, { results });
}
