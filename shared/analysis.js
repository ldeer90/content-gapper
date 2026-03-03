const DEFAULT_INCLUDE_PATTERNS = ['/blog', '/blogs', '/news', '/articles'];
const LOCAL_VECTOR_SIZE = 256;
const LOCAL_CLUSTER_SIMILARITY = 0.5;
const LOCAL_PILLAR_SIMILARITY = 0.56;
const GEMINI_CLUSTER_SIMILARITY = 0.88;
const GEMINI_SPLIT_SIMILARITIES = [0.9, 0.92, 0.94];
const GEMINI_PILLAR_SIMILARITY = 0.93;
const MAX_CLUSTER_SIZE = 28;
const COHESION_FLOOR = 0.58;
const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
const GEMINI_EMBEDDING_DIMENSION = 768;
const EMBEDDING_BATCH_SIZE = 40;
const STOPWORDS = new Set([
  'a', 'about', 'after', 'all', 'also', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'best', 'blog',
  'by', 'can', 'case', 'com', 'company', 'content', 'for', 'from', 'get', 'guide', 'how', 'in', 'into', 'is',
  'it', 'its', 'learn', 'more', 'need', 'new', 'of', 'on', 'or', 'our', 'out', 'page', 'post', 'posts', 'seo',
  'site', 'that', 'the', 'their', 'this', 'to', 'up', 'url', 'using', 'what', 'when', 'why', 'with', 'your',
  'travel', 'travelling', 'trip', 'tips', 'things'
]);
const MULTIPART_PUBLIC_SUFFIXES = new Set([
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'asn.au', 'id.au', 'co.nz', 'org.nz', 'gov.nz', 'com.sg',
  'com.my', 'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'co.jp', 'com.br', 'com.mx', 'co.in', 'com.tr'
]);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>\"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char] || char));
}

export function parseCsv(text) {
  const rows = [];
  let cell = '';
  let row = [];
  let quote = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];
    if (char === '"') {
      if (quote && next === '"') {
        cell += '"';
        i += 1;
      } else {
        quote = !quote;
      }
      continue;
    }
    if (char === ',' && !quote) {
      row.push(cell);
      cell = '';
      continue;
    }
    if ((char === '\n' || char === '\r') && !quote) {
      if (char === '\r' && next === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += char;
  }

  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }

  if (!rows.length) return [];
  const headers = rows[0].map((header, index) => String(header || `column_${index + 1}`).trim() || `column_${index + 1}`);
  return rows.slice(1)
    .filter((currentRow) => currentRow.some((value) => String(value || '').trim()))
    .map((currentRow) => Object.fromEntries(headers.map((header, index) => [header, String(currentRow[index] || '').trim()])));
}

export function detectUrlColumn(records) {
  if (!records.length) return null;
  const candidates = Object.keys(records[0]);
  return candidates.find((key) => /url|link/i.test(key)) || candidates[0] || null;
}

export function toCsv(rows) {
  if (!rows.length) return '';
  const headers = Array.from(rows.reduce((set, row) => {
    Object.keys(row).forEach((key) => set.add(key));
    return set;
  }, new Set()));
  return [headers, ...rows.map((row) => headers.map((header) => row[header] ?? ''))]
    .map((cols) => cols.map((value) => {
      const text = String(value ?? '');
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(','))
    .join('\n');
}

export function normalizeUrl(input) {
  try {
    const url = new URL(input.trim());
    url.hash = '';
    if (url.pathname !== '/') url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString();
  } catch {
    return '';
  }
}

function toRegistrableDomain(hostname) {
  const host = String(hostname || '').replace(/^www\./, '').toLowerCase();
  if (!host) return '';
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join('.');
  const lastThree = parts.slice(-3).join('.');
  if (MULTIPART_PUBLIC_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.');
  if (MULTIPART_PUBLIC_SUFFIXES.has(lastThree) && parts.length >= 4) return parts.slice(-4).join('.');
  return lastTwo;
}

export function extractDomain(input) {
  try {
    return toRegistrableDomain(new URL(input).hostname);
  } catch {
    return '';
  }
}

function normalisePath(input) {
  try {
    return new URL(input).pathname.toLowerCase();
  } catch {
    return '';
  }
}

function slugTokens(url) {
  return normalisePath(url)
    .split('/')
    .flatMap((part) => part.split(/[-_]+/))
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part && !STOPWORDS.has(part) && !/^\d+$/.test(part));
}

function normaliseText(value) {
  return String(value || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value) {
  return normaliseText(value)
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !STOPWORDS.has(token) && !/^\d+$/.test(token));
}

function hashToken(token) {
  let hash = 0;
  for (let i = 0; i < token.length; i += 1) hash = ((hash << 5) - hash + token.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

function buildLocalVector(tokens, size = LOCAL_VECTOR_SIZE) {
  const vector = Array.from({ length: size }, () => 0);
  tokens.forEach((token) => {
    const index = hashToken(token) % size;
    vector[index] += 1;
  });
  return normaliseVector(vector);
}

function cosineSimilarity(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += a[i] * b[i];
  return total;
}

function normaliseVector(vector) {
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / magnitude);
}

function averageVector(vectors) {
  if (!vectors.length) return [];
  const output = Array.from({ length: vectors[0].length }, () => 0);
  vectors.forEach((vector) => {
    for (let i = 0; i < output.length; i += 1) output[i] += vector[i] || 0;
  });
  return normaliseVector(output);
}

function compileRegexes(patterns) {
  return (patterns || []).map((pattern) => String(pattern || '').trim()).filter(Boolean).map((pattern) => {
    try {
      return new RegExp(pattern, 'i');
    } catch {
      return null;
    }
  }).filter(Boolean);
}

function shouldInclude(url, includeRegexes, excludeRegexes) {
  const path = normalisePath(url);
  const included = !includeRegexes.length || includeRegexes.some((regex) => regex.test(path));
  const excluded = excludeRegexes.some((regex) => regex.test(path));
  return included && !excluded;
}

function computeTextRepresentation(page) {
  return [
    page.title,
    page.metaDescription,
    page.h1,
    Array.isArray(page.headings) ? page.headings.join(' ') : page.headings,
    page.extract,
    slugTokens(page.url).join(' ')
  ].filter(Boolean).join(' | ');
}

function labelTerms(pages) {
  const weights = new Map();
  pages.forEach((page) => {
    const tokens = tokenize([
      page.title,
      page.h1,
      Array.isArray(page.headings) ? page.headings.join(' ') : page.headings,
      page.extract,
      slugTokens(page.url).join(' ')
    ].filter(Boolean).join(' '));
    new Set(tokens).forEach((token) => weights.set(token, (weights.get(token) || 0) + 1));
  });
  return [...weights.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([token]) => token);
}

function titleCase(value) {
  return value.replace(/\b\w/g, (char) => char.toUpperCase());
}

function summariseHeadings(pages) {
  const counts = new Map();
  pages.forEach((page) => {
    (page.headings || []).forEach((heading) => {
      const key = normaliseText(heading);
      if (!key) return;
      counts.set(key, { raw: heading.trim(), count: (counts.get(key)?.count || 0) + 1 });
    });
  });
  return [...counts.values()].sort((a, b) => b.count - a.count || a.raw.localeCompare(b.raw)).slice(0, 10).map((entry) => entry.raw);
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentileScale(value, max) {
  if (!max) return 0;
  return Math.max(0, Math.min(1, value / max));
}

function buildDeterministicDescription(cluster) {
  const parts = [];
  if (cluster.labelTerms?.length) parts.push(`Covers ${cluster.labelTerms.slice(0, 3).join(', ')} topics`);
  if (cluster.commonHeadings?.length) parts.push(`Common subtopics include ${cluster.commonHeadings.slice(0, 2).join(' and ')}`);
  return `${parts.join('. ')}.`.replace(/\.\./g, '.');
}

function deriveTopicType(cluster) {
  const text = normaliseText(`${cluster.label} ${cluster.commonHeadings.join(' ')} ${cluster.pages.map((page) => page.title).join(' ')}`);
  if (/esim|sim card|roaming|data|phone|qr code|network/.test(text)) return 'esim';
  if (/itinerary|week|day by day|road trip/.test(text)) return 'itinerary';
  if (/how to|install|activate|does|can i|what is|guide|setup/.test(text)) return 'how_to';
  if (/vs |versus|comparison|better/.test(text)) return 'comparison';
  if (/error|not working|warning|support|problem/.test(text)) return 'support';
  if (/city|beach|island|country|tokyo|japan|vietnam|thailand|europe|bali|singapore|phuket/.test(text)) return 'destination';
  if (/travel|holiday|vacation|trip|tour/.test(text)) return 'broader_travel';
  return 'misc';
}

async function batchGeminiEmbeddings(texts, apiKey, onProgress) {
  const outputs = [];
  for (let index = 0; index < texts.length; index += EMBEDDING_BATCH_SIZE) {
    const slice = texts.slice(index, index + EMBEDDING_BATCH_SIZE);
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBEDDING_MODEL}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: slice.map((text) => ({
          model: `models/${GEMINI_EMBEDDING_MODEL}`,
          content: { parts: [{ text }] },
          taskType: 'SEMANTIC_SIMILARITY',
          outputDimensionality: GEMINI_EMBEDDING_DIMENSION
        }))
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Gemini embeddings failed (${response.status}): ${body.slice(0, 240)}`);
    }

    const payload = await response.json();
    const values = payload.embeddings?.map((item) => normaliseVector(item.values || [])) || [];
    outputs.push(...values);
    if (onProgress) onProgress(index + slice.length, texts.length);
  }
  return outputs;
}

function createEmbeddingProvider(config = {}) {
  if (config?.type === 'gemini' && config.apiKey) {
    return {
      name: 'gemini',
      model: config.model || GEMINI_EMBEDDING_MODEL,
      async embedTexts(texts) {
        const vectors = await batchGeminiEmbeddings(texts, config.apiKey, config.onProgress);
        return vectors.map((vector, index) => ({
          text_id: `text_${index + 1}`,
          vector,
          model: GEMINI_EMBEDDING_MODEL,
          token_estimate: Math.ceil((texts[index] || '').length / 4),
          generated_at: new Date().toISOString()
        }));
      }
    };
  }

  return {
    name: 'local',
    model: 'local-hash-v1',
    async embedTexts(texts) {
      return texts.map((text, index) => ({
        text_id: `text_${index + 1}`,
        vector: buildLocalVector(tokenize(text)),
        model: 'local-hash-v1',
        token_estimate: Math.ceil((text || '').length / 4),
        generated_at: new Date().toISOString()
      }));
    }
  };
}

function assignClustersFromVectors(pages, threshold) {
  const clusters = [];
  pages.forEach((page) => {
    let bestCluster = null;
    let bestSimilarity = -1;
    clusters.forEach((cluster) => {
      const similarity = cosineSimilarity(page.vector, cluster.centroid);
      if (similarity > bestSimilarity) {
        bestSimilarity = similarity;
        bestCluster = cluster;
      }
    });

    if (!bestCluster || bestSimilarity < threshold) {
      const cluster = { id: `cluster_${clusters.length + 1}`, pages: [page], centroid: page.vector };
      clusters.push(cluster);
      page.clusterId = cluster.id;
      page.clusterSimilarity = 1;
      return;
    }

    bestCluster.pages.push(page);
    bestCluster.centroid = averageVector(bestCluster.pages.map((item) => item.vector));
    page.clusterId = bestCluster.id;
    page.clusterSimilarity = bestSimilarity;
  });
  return clusters;
}

function splitCluster(cluster, thresholds, depth = 0) {
  if (cluster.pages.length <= MAX_CLUSTER_SIZE && (cluster.cohesionScore || 1) >= COHESION_FLOOR) return [cluster];
  if (depth >= thresholds.length) return [cluster];

  const subclusters = assignClustersFromVectors(cluster.pages, thresholds[depth]);
  if (subclusters.length <= 1) return splitCluster(cluster, thresholds, depth + 1);

  return subclusters.flatMap((subcluster) => {
    const finalized = finalizeCluster({ ...subcluster, pages: subcluster.pages.slice() }, 0);
    if (finalized.pages.length <= MAX_CLUSTER_SIZE && finalized.cohesionScore >= COHESION_FLOOR) return [subcluster];
    return splitCluster(subcluster, thresholds, depth + 1);
  });
}

function finalizeCluster(cluster, index) {
  cluster.id = `cluster_${index + 1}`;
  cluster.centroid = averageVector(cluster.pages.map((item) => item.vector));
  cluster.labelTerms = labelTerms(cluster.pages);
  cluster.label = titleCase(cluster.labelTerms.slice(0, 3).join(' ')) || cluster.id;
  cluster.commonHeadings = summariseHeadings(cluster.pages);
  cluster.cohesionScore = Number((median(cluster.pages.map((page) => cosineSimilarity(page.vector, cluster.centroid))) || 0).toFixed(2));
  cluster.description = buildDeterministicDescription(cluster);
  cluster.topicType = deriveTopicType(cluster);
  cluster.pages.forEach((page) => {
    page.clusterId = cluster.id;
    page.clusterSimilarity = cosineSimilarity(page.vector, cluster.centroid);
  });
  return cluster;
}

function buildFineClusters(pages, providerName) {
  const baseThreshold = providerName === 'gemini' ? GEMINI_CLUSTER_SIMILARITY : LOCAL_CLUSTER_SIMILARITY;
  const initial = assignClustersFromVectors(pages, baseThreshold);
  const splitThresholds = providerName === 'gemini'
    ? GEMINI_SPLIT_SIMILARITIES
    : [Math.min(0.62, baseThreshold + 0.06), Math.min(0.7, baseThreshold + 0.12)];
  const split = initial.flatMap((cluster) => splitCluster(cluster, splitThresholds));
  return split.map((cluster, index) => finalizeCluster(cluster, index));
}

function buildPillars(clusters, providerName) {
  const threshold = providerName === 'gemini' ? GEMINI_PILLAR_SIMILARITY : LOCAL_PILLAR_SIMILARITY;
  const pillarSeedPages = clusters.map((cluster) => ({ id: cluster.id, vector: cluster.centroid, label: cluster.label, labelTerms: cluster.labelTerms }));
  const assigned = assignClustersFromVectors(pillarSeedPages, threshold);
  return assigned.map((pillarSeed, index) => {
    const pillarClusters = pillarSeed.pages.map((page) => clusters.find((cluster) => cluster.id === page.id)).filter(Boolean);
    const terms = labelTerms(pillarClusters.flatMap((cluster) => cluster.pages));
    const pillar = {
      id: `pillar_${index + 1}`,
      label: titleCase(terms.slice(0, 2).join(' ')) || `Pillar ${index + 1}`,
      description: `Theme grouping for ${terms.slice(0, 4).join(', ')} content opportunities.`,
      centroid: averageVector(pillarClusters.map((cluster) => cluster.centroid)),
      terms,
      clusters: pillarClusters
    };
    pillarClusters.forEach((cluster) => {
      cluster.pillarId = pillar.id;
      cluster.pillarLabel = pillar.label;
      cluster.pillarDescription = pillar.description;
    });
    return pillar;
  });
}

function calculateCoverageStatus(score, urlCount, competitorUrlCount, bestSimilarity) {
  if (!urlCount || bestSimilarity < 0.42 || score < 0.28) return 'missing';
  if (score < 0.58 || urlCount < Math.max(1, Math.ceil(competitorUrlCount * 0.34))) return 'weak';
  if (score >= 0.9 && urlCount >= competitorUrlCount) return 'leader';
  return 'covered';
}

function clusterEvidence(cluster, clientDomains, competitorDomains, availableDomains) {
  const byDomain = new Map();
  availableDomains.forEach((domain) => byDomain.set(domain, { pages: [], wordCounts: [], headingCounts: [] }));
  cluster.pages.forEach((page) => {
    const entry = byDomain.get(page.domain) || { pages: [], wordCounts: [], headingCounts: [] };
    entry.pages.push(page);
    entry.wordCounts.push(page.wordCount || 0);
    entry.headingCounts.push((page.headings || []).length || 0);
    byDomain.set(page.domain, entry);
  });

  const clientPages = cluster.pages.filter((page) => clientDomains.includes(page.domain));
  const competitorPages = cluster.pages.filter((page) => competitorDomains.includes(page.domain));
  const bestClientPage = clientPages
    .map((page) => ({ page, similarity: cosineSimilarity(page.vector, cluster.centroid) }))
    .sort((a, b) => b.similarity - a.similarity)[0] || null;

  const competitorDomainCount = new Set(competitorPages.map((page) => page.domain)).size;
  const competitorUrlCount = competitorPages.length;
  const clientUrlCount = clientPages.length;
  const clientMedianWords = median(clientPages.map((page) => page.wordCount || 0));
  const competitorMedianWords = median(competitorPages.map((page) => page.wordCount || 0));
  const clientMedianHeadings = median(clientPages.map((page) => (page.headings || []).length || 0));
  const competitorMedianHeadings = median(competitorPages.map((page) => (page.headings || []).length || 0));
  const clientBestSimilarity = bestClientPage?.similarity || 0;
  const clusterOrigin = competitorPages.length && clientPages.length
    ? 'shared'
    : clientPages.length
      ? 'client_only'
      : 'competitor_only';

  const coverageDepth = [
    clientBestSimilarity,
    competitorMedianWords ? Math.min(1.2, clientMedianWords / competitorMedianWords) : clientUrlCount ? 1 : 0,
    competitorMedianHeadings ? Math.min(1.2, clientMedianHeadings / competitorMedianHeadings) : clientUrlCount ? 1 : 0,
    competitorUrlCount ? Math.min(1.2, clientUrlCount / competitorUrlCount) : clientUrlCount ? 1 : 0,
    cluster.cohesionScore || COHESION_FLOOR
  ];
  const coverageStrength = coverageDepth.reduce((sum, value) => sum + value, 0) / coverageDepth.length;
  const deficit = 1 - Math.min(1, coverageStrength);
  const consensusScore = (competitorDomainCount * 18) + (competitorUrlCount * 3);
  const priorityScore = Math.round(consensusScore + (deficit * 55) + ((1 - (cluster.cohesionScore || COHESION_FLOOR)) * 10) + (cluster.pages.length * 2));
  const gapType = clusterOrigin === 'client_only'
    ? 'client_only'
    : !clientPages.length || clientBestSimilarity < 0.42
      ? 'missing'
      : coverageStrength < 0.8
        ? 'weak'
        : coverageStrength >= 0.98
          ? 'leader'
          : 'covered';

  const coverageRows = availableDomains.map((domain) => {
    const entry = byDomain.get(domain) || { pages: [], wordCounts: [], headingCounts: [] };
    const urlCount = entry.pages.length;
    const bestSimilarity = urlCount ? Math.max(...entry.pages.map((page) => cosineSimilarity(page.vector, cluster.centroid))) : 0;
    const medianWordCount = median(entry.wordCounts);
    const medianHeadingCount = median(entry.headingCounts);
    const competitorDepthBaseline = competitorMedianWords || 1;
    const competitorHeadingBaseline = competitorMedianHeadings || 1;
    const competitorCountBaseline = competitorUrlCount || 1;
    const score = urlCount
      ? (
        (bestSimilarity * 0.42) +
        (Math.min(1.1, medianWordCount / competitorDepthBaseline) * 0.22) +
        (Math.min(1.1, medianHeadingCount / competitorHeadingBaseline) * 0.16) +
        (Math.min(1.1, urlCount / competitorCountBaseline) * 0.20)
      )
      : 0;
    const coverageStatus = calculateCoverageStatus(score, urlCount, competitorUrlCount, bestSimilarity);
    return {
      cluster_id: cluster.id,
      cluster_label: cluster.label,
      pillar_id: cluster.pillarId,
      pillar_label: cluster.pillarLabel,
      domain,
      role: clientDomains.includes(domain) ? 'client' : 'competitor',
      url_count: urlCount,
      best_similarity: Number(bestSimilarity.toFixed(2)),
      median_word_count: Math.round(medianWordCount),
      median_heading_count: Math.round(medianHeadingCount),
      coverage_status: coverageStatus,
      coverage_score: Number(score.toFixed(2))
    };
  });

  return {
    byDomain,
    clientPages,
    competitorPages,
    bestClientPage,
    competitorDomainCount,
    competitorUrlCount,
    clientUrlCount,
    clientMedianWords,
    competitorMedianWords,
    clientMedianHeadings,
    competitorMedianHeadings,
    clientBestSimilarity,
    coverageStrength: Number(Math.min(1, coverageStrength).toFixed(2)),
    deficit: Number(deficit.toFixed(2)),
    clusterOrigin,
    gapType,
    priorityScore,
    coverageRows
  };
}

function getMissingSubtopics(cluster, evidence) {
  const clientHeadingSet = new Set((evidence.bestClientPage?.page.headings || []).map((heading) => normaliseText(heading)));
  const competitorHeadingSet = new Map();
  evidence.competitorPages.forEach((page) => {
    (page.headings || []).forEach((heading) => {
      const key = normaliseText(heading);
      if (!key || clientHeadingSet.has(key)) return;
      competitorHeadingSet.set(key, heading.trim());
    });
  });
  return [...competitorHeadingSet.values()].slice(0, 10);
}

function nearestClientPages(cluster, clusters, clientDomains) {
  return clusters
    .flatMap((otherCluster) => otherCluster.pages)
    .filter((page) => clientDomains.includes(page.domain) && page.clusterId !== cluster.id)
    .map((page) => ({ page, similarity: cosineSimilarity(page.vector, cluster.centroid) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 3)
    .map(({ page }) => ({ title: page.title || page.url, url: page.url, domain: page.domain }));
}

function recommendedAction(cluster, evidence) {
  if (evidence.clusterOrigin === 'client_only') return 'defend_topic';
  if (evidence.gapType === 'missing') return 'new_post';
  if (evidence.clientUrlCount > 1 && evidence.clientBestSimilarity < 0.55) return 'consolidate_overlap';
  if (evidence.clientMedianWords < evidence.competitorMedianWords * 0.7) return 'expand_existing';
  return 'refresh_existing';
}

function buildBrief(cluster, evidence, clusters, clientDomains) {
  const missingSubtopics = getMissingSubtopics(cluster, evidence);
  const internalLinks = nearestClientPages(cluster, clusters, clientDomains);
  const suggestedOutline = cluster.commonHeadings.length ? cluster.commonHeadings.slice(0, 6) : cluster.labelTerms.map((term) => titleCase(term));
  const action = recommendedAction(cluster, evidence);
  return {
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    pillar_id: cluster.pillarId,
    pillar_label: cluster.pillarLabel,
    recommended_action: action,
    suggested_angle: action === 'new_post'
      ? `Create a focused piece covering ${cluster.label.toLowerCase()} with better depth and breadth than competitor pages.`
      : `Improve the strongest client page for ${cluster.label.toLowerCase()} and close the remaining subtopic gaps.`,
    proposed_outline: suggestedOutline.join(' | '),
    missing_subtopics: missingSubtopics.join(' | '),
    evidence_urls: evidence.competitorPages.slice(0, 5).map((page) => page.url).join(' | '),
    closest_client_url: evidence.bestClientPage?.page.url || '',
    internal_link_suggestions: internalLinks.map((item) => `${item.title} (${item.url})`).join(' | ')
  };
}

function derivePageWordCount(page) {
  if (page.wordCount) return page.wordCount;
  return tokenize(page.extract || page.title || slugTokens(page.url).join(' ')).length;
}

function buildCoverageMatrix(relevantClusters, availableDomains) {
  return relevantClusters.map((cluster) => {
    const row = {
      cluster_id: cluster.id,
      cluster_label: cluster.label,
      pillar_id: cluster.pillarId,
      pillar_label: cluster.pillarLabel,
      gap_type: cluster.evidence.gapType,
      priority_score: cluster.evidence.priorityScore,
      topic_type: cluster.topicType
    };
    availableDomains.forEach((domain) => {
      const coverage = cluster.evidence.coverageRows.find((item) => item.domain === domain);
      row[domain] = coverage ? `${coverage.coverage_status} · ${coverage.url_count} pages · ${coverage.median_word_count} words` : 'missing · 0 pages · 0 words';
    });
    return row;
  });
}

function buildRoadmap(clusters, clientDomains) {
  return clusters
    .slice()
    .sort((a, b) => b.evidence.priorityScore - a.evidence.priorityScore)
    .map((cluster) => {
      const missingSubtopics = getMissingSubtopics(cluster, cluster.evidence);
      const internalLinks = nearestClientPages(cluster, clusters, clientDomains);
      const action = recommendedAction(cluster, cluster.evidence);
      const rationale = [
        cluster.evidence.clusterOrigin === 'client_only'
          ? 'This topic is currently unique to the client set'
          : `${cluster.evidence.competitorDomainCount} competitor domains cover this topic`,
        `${cluster.evidence.competitorUrlCount} competitor URLs vs ${cluster.evidence.clientUrlCount} client URLs`,
        `Client best similarity is ${cluster.evidence.clientBestSimilarity.toFixed(2)}`,
        missingSubtopics.length ? `Missing subtopics include ${missingSubtopics.slice(0, 3).join(', ')}` : 'Competitor subtopics overlap strongly'
      ].join('. ');

      return {
        pillar_id: cluster.pillarId,
        pillar_label: cluster.pillarLabel,
        cluster_id: cluster.id,
        cluster_label: cluster.label,
        topic_type: cluster.topicType,
        cluster_origin: cluster.evidence.clusterOrigin,
        gap_type: cluster.evidence.gapType,
        priority_score: cluster.evidence.priorityScore,
        recommended_action: action,
        closest_client_url: cluster.evidence.bestClientPage?.page.url || '',
        top_competitor_urls: cluster.evidence.competitorPages.slice(0, 5).map((page) => page.url).join(' | '),
        missing_subtopics: missingSubtopics.join(' | '),
        internal_link_targets: internalLinks.map((item) => item.url).join(' | '),
        rationale,
        suggested_title_angle: action === 'new_post'
          ? `${cluster.label}: complete guide for travellers`
          : `Improve ${cluster.evidence.bestClientPage?.page.title || cluster.label} to cover key missing subtopics`
      };
    });
}

function buildCalendar(roadmap, horizon = 3) {
  const monthNames = ['Month 1', 'Month 2', 'Month 3', 'Month 4', 'Month 5', 'Month 6'];
  const pillarUsage = new Map();
  return roadmap.slice(0, horizon * 8).map((row, index) => {
    const pillarCount = pillarUsage.get(row.pillar_id) || 0;
    const monthIndex = Math.min(horizon - 1, row.gap_type === 'missing' ? Math.floor(index / 5) : Math.max(1, Math.floor(index / 6)));
    pillarUsage.set(row.pillar_id, pillarCount + 1);
    return {
      month_index: monthIndex + 1,
      month_label: monthNames[monthIndex],
      pillar_id: row.pillar_id,
      pillar_label: row.pillar_label,
      cluster_id: row.cluster_id,
      cluster_label: row.cluster_label,
      cluster_origin: row.cluster_origin,
      recommended_action: row.recommended_action,
      priority_score: row.priority_score,
      content_slot_order: pillarCount + 1,
      suggested_title_angle: row.suggested_title_angle,
      target_url_candidate: row.closest_client_url,
      supporting_internal_links: row.internal_link_targets,
      notes: row.gap_type === 'missing'
        ? 'Lead with this topic early in the calendar because the client has no credible coverage yet.'
        : 'Use this slot to reinforce pillar depth and support new-post publishing in the same theme.'
    };
  }).sort((a, b) => a.month_index - b.month_index || b.priority_score - a.priority_score);
}

function buildStrategySummary(clusters, coverageRows) {
  const statusCounts = coverageRows.reduce((acc, row) => {
    if (row.role === 'client') acc[row.coverage_status] = (acc[row.coverage_status] || 0) + 1;
    return acc;
  }, {});
  return {
    covered_clusters: statusCounts.covered || 0,
    leader_clusters: statusCounts.leader || 0,
    average_cohesion: Number((median(clusters.map((cluster) => cluster.cohesionScore)) || 0).toFixed(2))
  };
}

function enrichClusterAndPillarExports(relevantClusters, pillars) {
  const clustersExport = relevantClusters.map((cluster) => ({
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    cluster_description: cluster.description,
    pillar_id: cluster.pillarId,
    pillar_label: cluster.pillarLabel,
    cluster_size: cluster.pages.length,
    cluster_cohesion_score: cluster.cohesionScore,
    topic_type: cluster.topicType,
    top_terms: cluster.labelTerms.join(' | '),
    common_headings: cluster.commonHeadings.join(' | '),
    gap_type: cluster.evidence.gapType,
    priority_score: cluster.evidence.priorityScore
  }));

  const pillarsExport = pillars.map((pillar) => ({
    pillar_id: pillar.id,
    pillar_label: pillar.label,
    pillar_description: pillar.description,
    cluster_count: pillar.clusters.length,
    missing_clusters: pillar.clusters.filter((cluster) => cluster.evidence.gapType === 'missing').length,
    weak_clusters: pillar.clusters.filter((cluster) => cluster.evidence.gapType === 'weak').length,
    covered_clusters: pillar.clusters.filter((cluster) => cluster.evidence.gapType === 'covered').length,
    leader_clusters: pillar.clusters.filter((cluster) => cluster.evidence.gapType === 'leader').length,
    total_priority_score: pillar.clusters.reduce((sum, cluster) => sum + cluster.evidence.priorityScore, 0),
    top_recommended_clusters: pillar.clusters.slice().sort((a, b) => b.evidence.priorityScore - a.evidence.priorityScore).slice(0, 5).map((cluster) => cluster.label).join(' | ')
  }));

  return { clustersExport, pillarsExport };
}

export async function runAnalysis({
  records,
  clientDomains,
  includePatterns = DEFAULT_INCLUDE_PATTERNS,
  excludePatterns = [],
  excludedCompetitors = [],
  topBriefCount = 50,
  calendarHorizon = 3,
  embeddingConfig = {},
  onEmbeddingProgress
}) {
  const urlColumn = detectUrlColumn(records);
  if (!urlColumn) throw new Error('No URL column detected in the CSV.');

  const includeRegexes = compileRegexes(includePatterns.length ? includePatterns : DEFAULT_INCLUDE_PATTERNS.map((pattern) => pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const excludeRegexes = compileRegexes(excludePatterns);
  const errors = [];
  const pages = [];
  const dedupe = new Map();

  records.forEach((record, index) => {
    const rawUrl = record[urlColumn];
    const normalizedUrl = normalizeUrl(rawUrl);
    if (!normalizedUrl) {
      errors.push({ row: index + 2, url: rawUrl, error_reason: 'Invalid URL' });
      return;
    }
    const domain = extractDomain(normalizedUrl);
    if (!domain) {
      errors.push({ row: index + 2, url: rawUrl, error_reason: 'Unable to derive domain' });
      return;
    }
    if (!shouldInclude(normalizedUrl, includeRegexes, excludeRegexes)) return;
    if (excludedCompetitors.includes(domain)) return;

    const dedupeKey = normalizeUrl(record.canonicalUrl || record.finalUrl || normalizedUrl);
    const existing = dedupe.get(dedupeKey);
    if (existing) {
      existing.inputRows.push(index + 2);
      existing.originalUrls.push(rawUrl);
      return;
    }

    const headings = [record.h1, record.h2, record.h3, record.headings]
      .flatMap((value) => String(value || '').split(/\s*\|\s*|\n+/))
      .map((value) => value.trim())
      .filter(Boolean);

    const page = {
      id: `page_${pages.length + 1}`,
      rowNumber: index + 2,
      inputRows: [index + 2],
      originalUrls: [rawUrl],
      url: normalizedUrl,
      finalUrl: normalizeUrl(record.finalUrl || normalizedUrl) || normalizedUrl,
      canonicalUrl: normalizeUrl(record.canonicalUrl || '') || '',
      domain,
      title: record.title || titleCase(slugTokens(normalizedUrl).slice(0, 6).join(' ')),
      metaDescription: record.metaDescription || '',
      h1: record.h1 || '',
      headings,
      extract: record.extract || '',
      wordCount: Number(record.wordCount || 0),
      headingCount: headings.length,
      httpStatus: record.httpStatus || '',
      fetchedAt: record.fetchedAt || '',
      errorReason: record.errorReason || ''
    };

    page.textRepresentation = computeTextRepresentation(page);
    page.tokens = tokenize(page.textRepresentation);
    page.wordCount = derivePageWordCount(page);
    dedupe.set(dedupeKey, page);
    pages.push(page);
  });

  const embeddingProvider = createEmbeddingProvider({ ...embeddingConfig, onProgress: onEmbeddingProgress });
  const embeddings = await embeddingProvider.embedTexts(pages.map((page) => page.textRepresentation));
  pages.forEach((page, index) => {
    page.vector = embeddings[index]?.vector || buildLocalVector(page.tokens);
    page.embeddingModel = embeddings[index]?.model || embeddingProvider.model;
  });

  const availableDomains = Array.from(new Set(pages.map((page) => page.domain))).sort();
  const competitorDomains = availableDomains.filter((domain) => !clientDomains.includes(domain));
  const clusters = buildFineClusters(pages, embeddingProvider.name).map((cluster) => ({
    ...cluster,
    evidence: null
  }));
  const relevantClusters = clusters.filter((cluster) => cluster.pages.length > 0);
  const pillars = buildPillars(relevantClusters, embeddingProvider.name);
  relevantClusters.forEach((cluster) => {
    cluster.evidence = clusterEvidence(cluster, clientDomains, competitorDomains, availableDomains);
    if (!cluster.pillarId) {
      const pillar = pillars.find((item) => item.clusters.some((candidate) => candidate.id === cluster.id));
      cluster.pillarId = pillar?.id || 'pillar_unassigned';
      cluster.pillarLabel = pillar?.label || 'Unassigned';
      cluster.pillarDescription = pillar?.description || '';
    }
  });

  const analysisClusters = relevantClusters;
  const coverageRows = analysisClusters.flatMap((cluster) => cluster.evidence.coverageRows);
  const maxPriority = Math.max(...analysisClusters.map((cluster) => cluster.evidence.priorityScore), 1);
  const roadmap = buildRoadmap(analysisClusters, clientDomains);
  const calendar = buildCalendar(roadmap, calendarHorizon);
  const strategySummary = buildStrategySummary(analysisClusters, coverageRows);
  const { clustersExport, pillarsExport } = enrichClusterAndPillarExports(analysisClusters, pillars);

  const gaps = analysisClusters.slice().sort((a, b) => b.evidence.priorityScore - a.evidence.priorityScore).map((cluster) => ({
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    pillar_id: cluster.pillarId,
    pillar_label: cluster.pillarLabel,
    cluster_origin: cluster.evidence.clusterOrigin,
    gap_type: cluster.evidence.gapType,
    topic_type: cluster.topicType,
    priority_score: cluster.evidence.priorityScore,
    opportunity_size: percentileScale(cluster.evidence.priorityScore, maxPriority).toFixed(2),
    coverage_strength: cluster.evidence.coverageStrength.toFixed(2),
    competitor_consensus: cluster.evidence.competitorDomainCount,
    competitor_urls: cluster.evidence.competitorUrlCount,
    client_urls: cluster.evidence.clientUrlCount,
    client_best_similarity: cluster.evidence.clientBestSimilarity.toFixed(2),
    client_median_words: Math.round(cluster.evidence.clientMedianWords),
    competitor_median_words: Math.round(cluster.evidence.competitorMedianWords),
    client_median_headings: Math.round(cluster.evidence.clientMedianHeadings),
    competitor_median_headings: Math.round(cluster.evidence.competitorMedianHeadings),
    cluster_size: cluster.pages.length,
    cluster_cohesion_score: cluster.cohesionScore,
    top_terms: cluster.labelTerms.join(' | '),
    top_competitor_urls: cluster.evidence.competitorPages.slice(0, 5).map((page) => page.url).join(' | '),
    closest_client_url: cluster.evidence.bestClientPage?.page.url || ''
  }));

  const pagesExport = pages.map((page) => ({
    page_id: page.id,
    row_number: page.rowNumber,
    original_urls: page.originalUrls.join(' | '),
    final_url: page.finalUrl,
    canonical_url: page.canonicalUrl,
    domain: page.domain,
    status: page.httpStatus,
    title: page.title,
    meta_description: page.metaDescription,
    h1: page.h1,
    headings: page.headings.join(' | '),
    extract: page.extract,
    word_count: page.wordCount,
    heading_count: page.headingCount,
    fetched_at: page.fetchedAt,
    embedding_model: page.embeddingModel,
    cluster_id: page.clusterId,
    cluster_similarity: page.clusterSimilarity?.toFixed(2) || '',
    pillar_id: analysisClusters.find((cluster) => cluster.id === page.clusterId)?.pillarId || '',
    pillar_label: analysisClusters.find((cluster) => cluster.id === page.clusterId)?.pillarLabel || ''
  }));

  const clusterUrls = analysisClusters.flatMap((cluster) => cluster.pages.slice().sort((a, b) => a.domain.localeCompare(b.domain) || a.title.localeCompare(b.title)).map((page) => ({
    pillar_id: cluster.pillarId,
    pillar_label: cluster.pillarLabel,
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    topic_type: cluster.topicType,
    cluster_origin: cluster.evidence.clusterOrigin,
    domain: page.domain,
    role: clientDomains.includes(page.domain) ? 'client' : 'competitor',
    url: page.url,
    title: page.title,
    word_count: page.wordCount,
    heading_count: page.headingCount,
    similarity_to_cluster: cosineSimilarity(page.vector, cluster.centroid).toFixed(2)
  })));

  const pillarUrls = pillars.flatMap((pillar) => pillar.clusters.flatMap((cluster) => cluster.pages.slice().sort((a, b) => a.domain.localeCompare(b.domain) || a.title.localeCompare(b.title)).map((page) => ({
    pillar_id: pillar.id,
    pillar_label: pillar.label,
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    topic_type: cluster.topicType,
    domain: page.domain,
    role: clientDomains.includes(page.domain) ? 'client' : 'competitor',
    url: page.url,
    title: page.title,
    gap_type: cluster.evidence?.gapType || '',
    priority_score: cluster.evidence?.priorityScore || 0
  }))));

  const briefs = analysisClusters.slice().sort((a, b) => b.evidence.priorityScore - a.evidence.priorityScore).slice(0, topBriefCount).map((cluster) => buildBrief(cluster, cluster.evidence, analysisClusters, clientDomains));
  const heatmap = buildCoverageMatrix(analysisClusters, availableDomains);
  const chart = analysisClusters.map((cluster) => ({
    cluster_id: cluster.id,
    cluster_label: cluster.label,
    pillar_label: cluster.pillarLabel,
    cluster_origin: cluster.evidence.clusterOrigin,
    gap_type: cluster.evidence.gapType,
    topic_type: cluster.topicType,
    x: Number(cluster.evidence.coverageStrength.toFixed(2)),
    y: cluster.evidence.competitorDomainCount,
    size: cluster.evidence.priorityScore,
    top_competitor_urls: cluster.evidence.competitorPages.slice(0, 5).map((page) => page.url),
    closest_client_url: cluster.evidence.bestClientPage?.page.url || '',
    common_headings: cluster.commonHeadings,
    competitor_domains: Array.from(new Set(cluster.evidence.competitorPages.map((page) => page.domain))),
    client_domains_present: Array.from(new Set(cluster.evidence.clientPages.map((page) => page.domain)))
  }));

  return {
    summary: {
      total_pages: pages.length,
      total_clusters: analysisClusters.length,
      total_pillars: pillars.length,
      missing_clusters: analysisClusters.filter((cluster) => cluster.evidence.gapType === 'missing').length,
      weak_clusters: analysisClusters.filter((cluster) => cluster.evidence.gapType === 'weak').length,
      client_only_clusters: analysisClusters.filter((cluster) => cluster.evidence.gapType === 'client_only').length,
      covered_clusters: strategySummary.covered_clusters,
      leader_clusters: strategySummary.leader_clusters,
      average_cohesion: strategySummary.average_cohesion,
      available_domains: availableDomains.length,
      embedding_provider: embeddingProvider.name,
      embedding_model: embeddingProvider.model
    },
    config: {
      clientDomains,
      competitorDomains,
      includePatterns,
      excludePatterns,
      excludedCompetitors,
      detectedUrlColumn: urlColumn,
      defaultIncludePatterns: DEFAULT_INCLUDE_PATTERNS,
      calendarHorizon,
      calendarMode: 'monthly_themes'
    },
    outputs: {
      gaps,
      pages: pagesExport,
      clusters: clustersExport,
      pillars: pillarsExport,
      pillar_urls: pillarUrls,
      cluster_urls: clusterUrls,
      coverage: coverageRows,
      roadmap,
      calendar,
      briefs,
      errors,
      heatmap,
      chart
    },
    pillars: pillars.map((pillar) => ({
      pillar_id: pillar.id,
      pillar_label: pillar.label,
      description: pillar.description,
      total_priority_score: pillar.clusters.reduce((sum, cluster) => sum + (cluster.evidence?.priorityScore || 0), 0),
      missing_clusters: pillar.clusters.filter((cluster) => cluster.evidence?.gapType === 'missing').length,
      weak_clusters: pillar.clusters.filter((cluster) => cluster.evidence?.gapType === 'weak').length,
      covered_clusters: pillar.clusters.filter((cluster) => cluster.evidence?.gapType === 'covered').length,
      leader_clusters: pillar.clusters.filter((cluster) => cluster.evidence?.gapType === 'leader').length,
      calendar_slots: calendar.filter((row) => row.pillar_id === pillar.id),
      clusters: pillar.clusters.slice().sort((a, b) => (b.evidence?.priorityScore || 0) - (a.evidence?.priorityScore || 0)).map((cluster) => ({
        cluster_id: cluster.id,
        cluster_label: cluster.label,
        description: cluster.description,
        topic_type: cluster.topicType,
        gap_type: cluster.evidence?.gapType,
        priority_score: cluster.evidence?.priorityScore || 0,
        recommended_action: recommendedAction(cluster, cluster.evidence),
        client_urls: cluster.pages.filter((page) => clientDomains.includes(page.domain)).map((page) => ({ domain: page.domain, url: page.url, title: page.title })),
        competitor_urls: cluster.pages.filter((page) => !clientDomains.includes(page.domain)).map((page) => ({ domain: page.domain, url: page.url, title: page.title }))
      })),
      urls_by_domain: availableDomains.map((domain) => ({
        domain,
        role: clientDomains.includes(domain) ? 'client' : 'competitor',
        urls: pillar.clusters.flatMap((cluster) => cluster.pages.filter((page) => page.domain === domain).map((page) => ({
          cluster_id: cluster.id,
          cluster_label: cluster.label,
          url: page.url,
          title: page.title,
          topic_type: cluster.topicType
        })))
      }))
    })),
    detail: analysisClusters.map((cluster) => ({
      cluster_id: cluster.id,
      cluster_label: cluster.label,
      description: cluster.description,
      topic_type: cluster.topicType,
      pillar_id: cluster.pillarId,
      pillar_label: cluster.pillarLabel,
      cluster_origin: cluster.evidence.clusterOrigin,
      gap_type: cluster.evidence.gapType,
      priority_score: cluster.evidence.priorityScore,
      recommended_action: recommendedAction(cluster, cluster.evidence),
      coverage_strength: cluster.evidence.coverageStrength,
      cohesion_score: cluster.cohesionScore,
      competitor_consensus: cluster.evidence.competitorDomainCount,
      competitor_urls: cluster.evidence.competitorUrlCount,
      closest_client_url: cluster.evidence.bestClientPage?.page.url || '',
      closest_client_title: cluster.evidence.bestClientPage?.page.title || '',
      top_competitor_urls: cluster.evidence.competitorPages.slice(0, 8).map((page) => ({ url: page.url, title: page.title, domain: page.domain })),
      common_headings: cluster.commonHeadings,
      missing_subtopics: getMissingSubtopics(cluster, cluster.evidence),
      internal_link_targets: nearestClientPages(cluster, analysisClusters, clientDomains),
      coverage_by_domain: cluster.evidence.coverageRows,
      calendar_slots: calendar.filter((row) => row.cluster_id === cluster.id),
      pages: cluster.pages.map((page) => ({
        url: page.url,
        title: page.title,
        domain: page.domain,
        word_count: page.wordCount,
        heading_count: page.headingCount,
        similarity_to_cluster: Number(cosineSimilarity(page.vector, cluster.centroid).toFixed(2))
      }))
    }))
  };
}

export function summaryHtml(result) {
  const cards = [
    ['Pages', result.summary.total_pages],
    ['Clusters', result.summary.total_clusters],
    ['Pillars', result.summary.total_pillars],
    ['Missing', result.summary.missing_clusters],
    ['Weak', result.summary.weak_clusters],
    ['Client-Only', result.summary.client_only_clusters],
    ['Covered', result.summary.covered_clusters],
    ['Leader', result.summary.leader_clusters],
    ['Cohesion', result.summary.average_cohesion]
  ];
  return cards.map(([label, value]) => `
    <article class="stat-card">
      <span class="stat-label">${escapeHtml(label)}</span>
      <strong class="stat-value">${escapeHtml(value)}</strong>
    </article>
  `).join('');
}

export { DEFAULT_INCLUDE_PATTERNS, GEMINI_EMBEDDING_MODEL };
