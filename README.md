# SEO Blog Content Gap Analysis Tool

A zero-dependency MVP for the PRD v0.3 flow:

- Upload a CSV with a detected URL column.
- Or pull URLs from one client sitemap set plus up to three competitor sitemap sets, with multiple sitemap URLs per domain.
- Select one or more client domains.
- Apply include/exclude regexes for blog-only filtering.
- Generate cluster-based gap analysis, pillars, briefs, CSV exports, and an in-app dashboard.
- Deploy as a static site on Netlify with optional server-side fingerprint extraction via Netlify Functions.

## Files

- `index.html`: dashboard shell and job controls.
- `app.js`: browser workflow, filtering, chart, heatmap, evidence panel, CSV downloads.
- `shared/analysis.js`: shared CSV parsing, deterministic vectorisation, clustering, gap scoring, pillar generation, and briefs.
- `netlify/functions/analyze.js`: server-side analysis endpoint.
- `netlify/functions/fingerprint.js`: server-side page fingerprint extractor for deployed runs.
- `netlify/functions/sitemaps.js`: server-side sitemap fetcher/parser for sitemap-mode ingestion.

## Run locally

```bash
npm run start
```

Open [http://localhost:4173](http://localhost:4173).

## Notes

- The frontend run works directly from a URL CSV and uses deterministic hashed vectors derived from page fields or URL slug text. This keeps the MVP functional without external dependencies.
- Sitemap mode supports multiple sitemap URLs per domain and sitemap indexes. In a Netlify-served environment it uses the `/api/sitemaps` function; in plain local static mode it falls back to direct browser fetches when the remote site allows CORS.
- The Netlify fingerprint function is the path toward the PRD's richer page fingerprinting flow. In deployment, feed those fields back into the analysis endpoint for stronger clustering and brief quality.
- CSV export is fully implemented. Static PNG export is not implemented in this MVP.
