import { DEFAULT_INCLUDE_PATTERNS, extractDomain, parseCsv, runAnalysis, summaryHtml, toCsv } from './shared/analysis.js';

const GEMINI_MODELS = [
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
  { id: 'gemini-3-pro-preview', label: 'Gemini 3 Pro Preview' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
  { id: 'gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash-Lite' }
];

const state = {
  records: [],
  recordSource: '',
  domains: [],
  clientDomains: [],
  excludedCompetitors: [],
  inputMode: 'csv',
  result: null,
  selectedCluster: null,
  selectedPillar: null,
  activeView: 'overview',
  setupCollapsed: false,
  summaryCollapsed: false,
  geminiModel: 'gemini-2.5-flash',
  apiKey: '',
  aiEnhanced: false
};

const els = {
  inputMode: document.querySelector('#inputMode'),
  fileInput: document.querySelector('#csvFile'),
  csvInputSection: document.querySelector('#csvInputSection'),
  sitemapInputSection: document.querySelector('#sitemapInputSection'),
  includePatterns: document.querySelector('#includePatterns'),
  excludePatterns: document.querySelector('#excludePatterns'),
  modelSelect: document.querySelector('#modelSelect'),
  apiKey: document.querySelector('#apiKey'),
  calendarHorizon: document.querySelector('#calendarHorizon'),
  calendarMode: document.querySelector('#calendarMode'),
  clusterSearch: document.querySelector('#clusterSearch'),
  domainSearch: document.querySelector('#domainSearch'),
  priorityThreshold: document.querySelector('#priorityThreshold'),
  domainRoleFilter: document.querySelector('#domainRoleFilter'),
  domainPillarFilter: document.querySelector('#domainPillarFilter'),
  domainOriginFilter: document.querySelector('#domainOriginFilter'),
  domainSortBy: document.querySelector('#domainSortBy'),
  toggleSetup: document.querySelector('#toggleSetup'),
  toggleSummary: document.querySelector('#toggleSummary'),
  controlsBody: document.querySelector('#controlsBody'),
  summaryBody: document.querySelector('#summaryBody'),
  viewTabs: document.querySelector('#viewTabs'),
  domainPanel: document.querySelector('#domainPanel'),
  competitorPanel: document.querySelector('#competitorPanel'),
  runButton: document.querySelector('#runAnalysis'),
  progress: document.querySelector('#progress'),
  status: document.querySelector('#status'),
  summary: document.querySelector('#summaryCards'),
  bubbleFilters: document.querySelector('#bubbleFilters'),
  chart: document.querySelector('#chart'),
  roadmap: document.querySelector('#roadmap'),
  calendar: document.querySelector('#calendar'),
  pillars: document.querySelector('#pillars'),
  coverage: document.querySelector('#coverage'),
  domainsBoard: document.querySelector('#domainsBoard'),
  evidence: document.querySelector('#evidence'),
  exports: document.querySelector('#exports')
};

els.includePatterns.value = DEFAULT_INCLUDE_PATTERNS.join('\n');
els.modelSelect.innerHTML = GEMINI_MODELS.map((model) => `<option value="${model.id}" ${model.id === state.geminiModel ? 'selected' : ''}>${model.label}</option>`).join('');

function setStatus(message) {
  els.status.textContent = message;
}

function updateProgress(value) {
  els.progress.style.setProperty('--progress', `${value}%`);
}

function splitPatterns(value) {
  return String(value || '').split(/\n+/).map((item) => item.trim()).filter(Boolean);
}

function splitPiped(value) {
  return String(value || '').split(/\s*\|\s*/).map((item) => item.trim()).filter(Boolean);
}

function deriveDomains(records, preferredClients = []) {
  const domains = Array.from(new Set(records
    .map((record) => Object.values(record).find((value) => /^https?:\/\//i.test(value || '')))
    .map((url) => extractDomain(url || ''))
    .filter(Boolean))).sort();
  state.domains = domains;
  const selectedClients = preferredClients.filter((domain) => domains.includes(domain));
  state.clientDomains = selectedClients.length ? selectedClients : domains.slice(0, 1);
  renderDomainSelectors();
}

function renderDomainSelectors() {
  els.domainPanel.innerHTML = '';
  els.competitorPanel.innerHTML = '';
  state.domains.forEach((domain) => {
    const clientLabel = document.createElement('label');
    clientLabel.className = 'option-pill';
    clientLabel.innerHTML = `<input type="checkbox" data-role="client" value="${domain}" ${state.clientDomains.includes(domain) ? 'checked' : ''}> <span>${domain}</span>`;
    els.domainPanel.appendChild(clientLabel);

    const competitorLabel = document.createElement('label');
    competitorLabel.className = 'option-pill muted';
    competitorLabel.innerHTML = `<input type="checkbox" data-role="exclude-competitor" value="${domain}" ${state.excludedCompetitors.includes(domain) ? 'checked' : ''}> <span>${domain}</span>`;
    els.competitorPanel.appendChild(competitorLabel);
  });
}

function bindInputs() {
  els.inputMode.addEventListener('change', (event) => {
    state.inputMode = event.target.value;
    renderInputMode();
  });
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.dataset.role === 'client') {
      state.clientDomains = Array.from(document.querySelectorAll('input[data-role="client"]:checked')).map((item) => item.value);
    }
    if (input.dataset.role === 'exclude-competitor') {
      state.excludedCompetitors = Array.from(document.querySelectorAll('input[data-role="exclude-competitor"]:checked')).map((item) => item.value);
    }
  });

  els.modelSelect.addEventListener('change', (event) => {
    state.geminiModel = event.target.value;
  });
  els.apiKey.addEventListener('input', (event) => {
    state.apiKey = event.target.value.trim();
  });
  [els.clusterSearch, els.domainSearch, els.priorityThreshold].forEach((input) => input.addEventListener('input', renderDerivedViews));
  [els.domainRoleFilter, els.domainPillarFilter, els.domainOriginFilter, els.domainSortBy].forEach((input) => input.addEventListener('change', renderDerivedViews));
  els.toggleSetup.addEventListener('click', () => {
    state.setupCollapsed = !state.setupCollapsed;
    renderChromeState();
  });
  els.toggleSummary.addEventListener('click', () => {
    state.summaryCollapsed = !state.summaryCollapsed;
    renderChromeState();
  });
  els.viewTabs.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
    state.activeView = button.getAttribute('data-view');
    renderChromeState();
  }));
}

function renderInputMode() {
  const sitemapMode = state.inputMode === 'sitemaps';
  els.csvInputSection.classList.toggle('is-collapsed', sitemapMode);
  els.sitemapInputSection.classList.toggle('is-collapsed', !sitemapMode);
  setStatus(sitemapMode ? 'Enter one client sitemap set and up to three competitor sitemap sets, then run the analysis.' : 'Upload a CSV to start.');
}

function searchQuery() {
  return els.clusterSearch.value.trim().toLowerCase();
}

function splitLines(value) {
  return String(value || '').split(/\n+/).map((item) => item.trim()).filter(Boolean);
}

function normalizeDomainHint(value) {
  const trimmed = String(value || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!trimmed) return '';
  return extractDomain(`https://${trimmed}`) || trimmed.toLowerCase();
}

function dedupe(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function readSitemapGroups() {
  return Array.from(document.querySelectorAll('.sitemap-group')).map((group) => ({
    role: group.getAttribute('data-role') || 'competitor',
    domain: normalizeDomainHint(group.querySelector('.sitemap-domain')?.value || ''),
    sitemapUrls: dedupe(splitLines(group.querySelector('.sitemap-list')?.value || ''))
  })).filter((group) => group.domain || group.sitemapUrls.length);
}

function parseSitemapXml(xmlText) {
  const parser = new DOMParser();
  const xml = parser.parseFromString(String(xmlText || ''), 'application/xml');
  const parserError = xml.querySelector('parsererror');
  if (parserError) {
    const fallbackLocs = Array.from(String(xmlText || '').matchAll(/<loc>([\s\S]*?)<\/loc>/gi)).map((match) => match[1].trim()).filter(Boolean);
    return { sitemapUrls: [], pageUrls: fallbackLocs };
  }
  const sitemapUrls = Array.from(xml.getElementsByTagName('sitemap'))
    .map((node) => node.getElementsByTagName('loc')[0]?.textContent?.trim() || '')
    .filter(Boolean);
  const pageUrls = Array.from(xml.getElementsByTagName('url'))
    .map((node) => node.getElementsByTagName('loc')[0]?.textContent?.trim() || '')
    .filter(Boolean);
  if (!sitemapUrls.length && !pageUrls.length) {
    const fallbackLocs = Array.from(String(xmlText || '').matchAll(/<loc>([\s\S]*?)<\/loc>/gi)).map((match) => match[1].trim()).filter(Boolean);
    return { sitemapUrls: [], pageUrls: fallbackLocs };
  }
  return { sitemapUrls, pageUrls };
}

async function crawlSitemapInBrowser(url, visited = new Set(), depth = 0) {
  if (!url || visited.has(url) || depth > 6) return { pageUrls: [], fetchedSitemaps: [], errors: [] };
  visited.add(url);
  try {
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xmlText = await response.text();
    const parsed = parseSitemapXml(xmlText);
    const childResults = [];
    for (const sitemapUrl of parsed.sitemapUrls) {
      childResults.push(await crawlSitemapInBrowser(sitemapUrl, visited, depth + 1));
    }
    return {
      pageUrls: dedupe([...(parsed.pageUrls || []), ...childResults.flatMap((result) => result.pageUrls)]),
      fetchedSitemaps: dedupe([response.url || url, ...childResults.flatMap((result) => result.fetchedSitemaps)]),
      errors: childResults.flatMap((result) => result.errors)
    };
  } catch (error) {
    return {
      pageUrls: [],
      fetchedSitemaps: [],
      errors: [{ sitemapUrl: url, message: error instanceof Error ? error.message : 'Fetch failed' }]
    };
  }
}

function filterGroupUrlsByDomain(urls, domainHint) {
  const expectedDomain = normalizeDomainHint(domainHint);
  const normalizedUrls = dedupe(urls);
  if (!expectedDomain) return normalizedUrls;
  return normalizedUrls.filter((url) => extractDomain(url) === expectedDomain);
}

async function fetchSitemapsInBrowser(groups) {
  const resolvedGroups = [];
  for (const group of groups) {
    const groupResults = [];
    for (const sitemapUrl of group.sitemapUrls) {
      groupResults.push(await crawlSitemapInBrowser(sitemapUrl));
    }
    const pageUrls = filterGroupUrlsByDomain(groupResults.flatMap((result) => result.pageUrls), group.domain);
    const resolvedDomain = group.domain || normalizeDomainHint(pageUrls[0] || '');
    resolvedGroups.push({
      ...group,
      resolvedDomain,
      urls: pageUrls,
      urlCount: pageUrls.length,
      fetchedSitemaps: dedupe(groupResults.flatMap((result) => result.fetchedSitemaps)),
      errors: groupResults.flatMap((result) => result.errors)
    });
  }
  return {
    source: 'browser',
    groups: resolvedGroups,
    records: resolvedGroups.flatMap((group) => group.urls.map((url) => ({ URL: url })))
  };
}

async function fetchSitemapRecords(groups) {
  try {
    const response = await fetch('/api/sitemaps', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groups })
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    setStatus(`Sitemap API unavailable, trying browser fetches. ${error instanceof Error ? error.message : ''}`);
    return fetchSitemapsInBrowser(groups);
  }
}

async function prepareSitemapRecords() {
  const groups = readSitemapGroups();
  const clientGroups = groups.filter((group) => group.role === 'client' && group.sitemapUrls.length);
  const competitorGroups = groups.filter((group) => group.role === 'competitor' && group.sitemapUrls.length);

  if (!clientGroups.length) {
    throw new Error('Add at least one client sitemap URL.');
  }

  if (!competitorGroups.length) {
    throw new Error('Add at least one competitor sitemap URL.');
  }

  setStatus('Fetching sitemap URLs and resolving sitemap indexes.');
  updateProgress(15);
  const payload = await fetchSitemapRecords(groups);
  const records = Array.isArray(payload.records) ? payload.records : [];
  if (!records.length) {
    throw new Error('No URLs were extracted from the supplied sitemaps.');
  }
  const resolvedClientDomains = (payload.groups || [])
    .filter((group) => group.role === 'client')
    .map((group) => normalizeDomainHint(group.resolvedDomain || group.domain))
    .filter(Boolean);
  deriveDomains(records, resolvedClientDomains);
  state.records = records;
  state.recordSource = 'sitemaps';
  state.excludedCompetitors = [];
  renderDomainSelectors();
  const summary = (payload.groups || []).map((group) => `${group.resolvedDomain || group.domain || 'unknown'}: ${group.urlCount || 0}`).join(' · ');
  setStatus(`Loaded ${records.length} URLs from sitemaps. ${summary}`);
  updateProgress(32);
}

function priorityThreshold() {
  const rows = state.result?.outputs?.roadmap || [];
  const max = Math.max(...rows.map((row) => Number(row.priority_score || 0)), 1);
  return (Number(els.priorityThreshold.value || 0) / 100) * max;
}

function escapeJsonText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function buildGeminiPayload(result) {
  return {
    clusters: result.detail.slice(0, 180).map((cluster) => ({
      cluster_id: cluster.cluster_id,
      current_label: cluster.cluster_label,
      current_description: cluster.description,
      pillar_label: cluster.pillar_label,
      gap_type: cluster.gap_type,
      topic_type: cluster.topic_type,
      top_competitor_titles: cluster.top_competitor_urls.slice(0, 6).map((item) => escapeJsonText(item.title || item.url)),
      client_title: escapeJsonText(cluster.closest_client_title || ''),
      common_headings: cluster.common_headings.slice(0, 8).map((item) => escapeJsonText(item)),
      missing_subtopics: cluster.missing_subtopics.slice(0, 8).map((item) => escapeJsonText(item))
    })),
    pillars: result.pillars.slice(0, 40).map((pillar) => ({
      pillar_id: pillar.pillar_id,
      current_label: pillar.pillar_label,
      cluster_labels: pillar.clusters.slice(0, 15).map((cluster) => escapeJsonText(cluster.cluster_label))
    }))
  };
}

async function callGeminiModel({ apiKey, model, payload }) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: [
        'You are refining SEO topic analysis output.',
        'Return strict JSON only.',
        'For each cluster return cluster_id, refined_label, description, topic_type, pillar_label, suggested_title_angle.',
        'For each pillar return pillar_id, refined_label, description.',
        'Keep labels concise and distinct. Do not invent ids or omit ids.',
        `Input: ${JSON.stringify(payload)}`
      ].join('\n') }] }],
      generationConfig: { responseMimeType: 'application/json' }
    })
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gemini request failed (${response.status}): ${text.slice(0, 200)}`);
  }
  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '{}';
  return JSON.parse(text);
}

function applyGeminiEnrichment(result, enrichment) {
  const clusterMap = new Map((enrichment.clusters || []).map((item) => [item.cluster_id, item]));
  const pillarMap = new Map((enrichment.pillars || []).map((item) => [item.pillar_id, item]));

  const updateClusterRow = (row) => {
    const cluster = clusterMap.get(row.cluster_id);
    const pillar = row.pillar_id ? pillarMap.get(row.pillar_id) : null;
    if (cluster?.refined_label) row.cluster_label = cluster.refined_label;
    if (cluster?.description) row.description = cluster.description;
    if (cluster?.topic_type) row.topic_type = cluster.topic_type;
    if (cluster?.suggested_title_angle && row.suggested_title_angle !== undefined) row.suggested_title_angle = cluster.suggested_title_angle;
    if (cluster?.pillar_label) row.pillar_label = cluster.pillar_label;
    if (pillar?.refined_label) row.pillar_label = pillar.refined_label;
    if (pillar?.description && row.pillar_description !== undefined) row.pillar_description = pillar.description;
  };

  ['gaps', 'clusters', 'cluster_urls', 'pillar_urls', 'roadmap', 'calendar', 'chart', 'heatmap', 'coverage', 'briefs'].forEach((key) => {
    (result.outputs[key] || []).forEach(updateClusterRow);
  });

  (result.outputs.pillars || []).forEach((row) => {
    const pillar = pillarMap.get(row.pillar_id);
    if (pillar?.refined_label) row.pillar_label = pillar.refined_label;
    if (pillar?.description) row.pillar_description = pillar.description;
  });

  result.pillars.forEach((pillar) => {
    const pillarUpdate = pillarMap.get(pillar.pillar_id);
    if (pillarUpdate?.refined_label) pillar.pillar_label = pillarUpdate.refined_label;
    if (pillarUpdate?.description) pillar.description = pillarUpdate.description;
    pillar.calendar_slots.forEach(updateClusterRow);
    pillar.clusters.forEach(updateClusterRow);
    pillar.urls_by_domain.forEach((entry) => entry.urls.forEach(updateClusterRow));
  });

  result.detail.forEach(updateClusterRow);
  state.aiEnhanced = true;
  return result;
}

async function maybeEnhanceWithGemini(result) {
  if (!state.apiKey) {
    state.aiEnhanced = false;
    return result;
  }
  try {
    setStatus(`Running AI cluster classification with ${state.geminiModel}.`);
    updateProgress(88);
    const enrichment = await callGeminiModel({ apiKey: state.apiKey, model: state.geminiModel, payload: buildGeminiPayload(result) });
    updateProgress(95);
    return applyGeminiEnrichment(result, enrichment);
  } catch (error) {
    state.aiEnhanced = false;
    setStatus(`Analysis complete. AI enrichment skipped: ${error instanceof Error ? error.message : 'Unknown error'}`);
    return result;
  }
}

function renderChartFilters() {
  if (!state.result) return;
  const pillars = Array.from(new Set(state.result.outputs.chart.map((item) => item.pillar_label))).sort();
  const competitorDomains = state.result.config.competitorDomains;
  els.bubbleFilters.innerHTML = `
    <label>
      <span>Pillar</span>
      <select id="filterPillar">
        <option value="">All pillars</option>
        ${pillars.map((pillar) => `<option value="${pillar}">${pillar}</option>`).join('')}
      </select>
    </label>
    <label>
      <span>Gap type</span>
      <select id="filterGapType">
        <option value="">All states</option>
        <option value="missing">Missing</option>
        <option value="weak">Weak</option>
        <option value="covered">Covered</option>
        <option value="leader">Leader</option>
        <option value="client_only">Client only</option>
      </select>
    </label>
    <label>
      <span>Competitor</span>
      <select id="filterCompetitor">
        <option value="">All competitors</option>
        ${competitorDomains.map((domain) => `<option value="${domain}">${domain}</option>`).join('')}
      </select>
    </label>
    <label>
      <span>Client</span>
      <select id="filterClient">
        <option value="">All selected clients</option>
        ${state.result.config.clientDomains.map((domain) => `<option value="${domain}">${domain}</option>`).join('')}
      </select>
    </label>
  `;
  els.bubbleFilters.querySelectorAll('select').forEach((select) => select.addEventListener('change', renderDerivedViews));
  els.domainPillarFilter.innerHTML = `<option value="">All pillars</option>${pillars.map((pillar) => `<option value="${pillar}">${pillar}</option>`).join('')}`;
}

function filterResultRows(rows, accessors = []) {
  const query = searchQuery();
  const minPriority = priorityThreshold();
  return rows.filter((row) => {
    if (minPriority && Number(row.priority_score || 0) < minPriority) return false;
    if (!query) return true;
    return accessors.some((accessor) => String(accessor(row) || '').toLowerCase().includes(query));
  });
}

function filteredChartData() {
  const pillar = document.querySelector('#filterPillar')?.value || '';
  const gapType = document.querySelector('#filterGapType')?.value || '';
  const competitor = document.querySelector('#filterCompetitor')?.value || '';
  const client = document.querySelector('#filterClient')?.value || '';
  return filterResultRows(state.result.outputs.chart, [
    (point) => point.cluster_label,
    (point) => point.pillar_label,
    (point) => point.closest_client_url,
    (point) => point.competitor_domains.join(' ')
  ]).filter((point) => {
    if (pillar && point.pillar_label !== pillar) return false;
    if (gapType && point.gap_type !== gapType) return false;
    if (competitor && !point.competitor_domains.includes(competitor)) return false;
    if (client && !point.client_domains_present.includes(client)) return false;
    return true;
  });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function truncateLabel(label, max = 22) {
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

function buildChartLayout(data, width, height, padding) {
  const maxY = Math.max(...data.map((point) => point.y), 1);
  const maxSize = Math.max(...data.map((point) => point.size), 1);
  const bins = new Map();
  const laidOut = data.map((point) => {
    const baseX = padding + point.x * (width - padding * 2);
    const baseY = height - padding - ((point.y / maxY) * (height - padding * 2));
    const radius = 9 + ((point.size / maxSize) * 20);
    const bucket = `${Math.round(baseX / 42)}-${Math.round(baseY / 42)}`;
    const index = bins.get(bucket) || 0;
    bins.set(bucket, index + 1);
    const ring = Math.floor(index / 6);
    const angle = (index % 6) * (Math.PI / 3);
    const spread = index === 0 ? 0 : 18 + (ring * 15);
    return {
      ...point,
      drawX: clamp(baseX + (Math.cos(angle) * spread), padding + radius, width - padding - radius),
      drawY: clamp(baseY + (Math.sin(angle) * spread), padding + radius, height - padding - radius),
      radius
    };
  });
  return { laidOut, maxY };
}

function gapColor(gapType) {
  return ({ missing: 'var(--accent-red)', weak: 'var(--accent-teal)', covered: 'var(--accent-blue)', leader: 'var(--accent-gold)', client_only: 'var(--ink)' }[gapType] || 'var(--accent-teal)');
}

function renderChart() {
  if (!state.result) return;
  const data = filteredChartData();
  const width = 900;
  const height = 460;
  const padding = 54;
  const { laidOut } = buildChartLayout(data, width, height, padding);
  const circles = laidOut.map((point) => `
    <g class="bubble-point ${point.cluster_id === state.selectedCluster ? 'is-active' : ''}" data-cluster="${point.cluster_id}">
      <circle cx="${point.drawX}" cy="${point.drawY}" r="${point.radius}" fill="${gapColor(point.gap_type)}" fill-opacity="0.78" stroke="rgba(8,15,26,.9)" stroke-width="2"></circle>
      <text x="${point.drawX}" y="${point.drawY - point.radius - 10}" text-anchor="middle" class="bubble-label">${truncateLabel(point.cluster_label)}</text>
    </g>
  `).join('');

  els.chart.innerHTML = `
    <div class="chart-legend">
      <span><i class="legend-dot missing"></i> Missing</span>
      <span><i class="legend-dot weak"></i> Weak</span>
      <span><i class="legend-dot covered"></i> Covered</span>
      <span><i class="legend-dot leader"></i> Leader</span>
      <span><i class="legend-dot client_only"></i> Client only</span>
      <span><i class="legend-size"></i> Larger bubble = higher opportunity</span>
    </div>
    <div class="chart-tooltip" id="chartTooltip" hidden></div>
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Topic gap quadrant chart">
      <rect x="0" y="0" width="${width}" height="${height}" fill="rgba(255,255,255,.02)"></rect>
      <line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" class="axis"></line>
      <line x1="${padding}" y1="${padding}" x2="${padding}" y2="${height - padding}" class="axis"></line>
      <line x1="${width / 2}" y1="${padding}" x2="${width / 2}" y2="${height - padding}" class="axis ghost"></line>
      <line x1="${padding}" y1="${height / 2}" x2="${width - padding}" y2="${height / 2}" class="axis ghost"></line>
      <text x="${width / 2}" y="${height - 12}" text-anchor="middle" class="axis-label">Client coverage strength</text>
      <text x="18" y="${height / 2}" transform="rotate(-90 18 ${height / 2})" text-anchor="middle" class="axis-label">Competitor consensus</text>
      <text x="${padding}" y="${padding - 12}" class="quadrant-label">High pressure / low coverage</text>
      <text x="${width - padding}" y="${padding - 12}" text-anchor="end" class="quadrant-label">High pressure / strong coverage</text>
      ${circles}
    </svg>
  `;

  const tooltip = document.querySelector('#chartTooltip');
  els.chart.querySelectorAll('.bubble-point').forEach((node) => {
    node.addEventListener('mouseenter', () => {
      const point = laidOut.find((item) => item.cluster_id === node.getAttribute('data-cluster'));
      if (!point || !tooltip) return;
      const detail = state.result.detail.find((item) => item.cluster_id === point.cluster_id);
      tooltip.hidden = false;
      tooltip.innerHTML = `
        <strong>${point.cluster_label}</strong>
        <span>${point.pillar_label}</span>
        <span>${String(point.gap_type).replace(/_/g, ' ')} · ${detail?.topic_type || 'topic'} · Priority ${point.size}</span>
        <span>Coverage ${Math.round(point.x * 100)}% · Consensus ${point.y}</span>
        <span>${detail?.description || ''}</span>
      `;
    });
    node.addEventListener('mousemove', (event) => {
      if (!tooltip) return;
      const bounds = els.chart.getBoundingClientRect();
      tooltip.style.left = `${event.clientX - bounds.left + 16}px`;
      tooltip.style.top = `${event.clientY - bounds.top - 8}px`;
    });
    node.addEventListener('mouseleave', () => {
      if (tooltip) tooltip.hidden = true;
    });
    node.addEventListener('click', () => {
      state.selectedCluster = node.getAttribute('data-cluster');
      renderEvidence();
      renderChart();
    });
  });
}

function renderRoadmap() {
  if (!state.result) return;
  const rows = filterResultRows(state.result.outputs.roadmap, [
    (row) => row.cluster_label,
    (row) => row.pillar_label,
    (row) => row.closest_client_url,
    (row) => row.top_competitor_urls,
    (row) => row.rationale
  ]);
  els.roadmap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Topic</th>
          <th>Pillar</th>
          <th>Action</th>
          <th>Priority</th>
          <th>Why now</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((row) => `
          <tr>
            <td><button class="table-link roadmap-link" data-cluster="${row.cluster_id}">${row.cluster_label}</button></td>
            <td>${row.pillar_label}<div class="table-meta">${row.topic_type}</div></td>
            <td><span class="tag ${row.gap_type}">${row.recommended_action.replace(/_/g, ' ')}</span><div class="table-meta">${String(row.cluster_origin || '').replace(/_/g, ' ')}</div></td>
            <td>${row.priority_score}</td>
            <td>${row.rationale}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  els.roadmap.querySelectorAll('.roadmap-link').forEach((button) => button.addEventListener('click', () => {
    state.selectedCluster = button.getAttribute('data-cluster');
    renderEvidence();
    renderChart();
  }));
}

function renderCalendar() {
  if (!state.result) return;
  const rows = filterResultRows(state.result.outputs.calendar, [
    (row) => row.cluster_label,
    (row) => row.pillar_label,
    (row) => row.suggested_title_angle,
    (row) => row.target_url_candidate
  ]);
  const grouped = new Map();
  rows.forEach((row) => {
    const current = grouped.get(row.month_index) || { label: row.month_label, rows: [] };
    current.rows.push(row);
    grouped.set(row.month_index, current);
  });
  els.calendar.innerHTML = Array.from(grouped.entries()).sort((a, b) => a[0] - b[0]).map(([, month]) => `
    <section class="calendar-month">
      <div class="calendar-header">
        <p class="eyebrow">Calendar</p>
        <h3>${month.label}</h3>
      </div>
      <div class="calendar-cards">
        ${month.rows.map((row) => `
          <article class="calendar-card">
            <span class="tag ${state.result.detail.find((item) => item.cluster_id === row.cluster_id)?.gap_type || 'weak'}">${row.recommended_action.replace(/_/g, ' ')}</span>
            <strong>${row.cluster_label}</strong>
            <p>${row.pillar_label}</p>
            <p>${String(row.cluster_origin || '').replace(/_/g, ' ')}</p>
            <p>${row.suggested_title_angle}</p>
            <button class="table-link calendar-link" data-cluster="${row.cluster_id}">Open cluster</button>
          </article>
        `).join('')}
      </div>
    </section>
  `).join('');
  els.calendar.querySelectorAll('.calendar-link').forEach((button) => button.addEventListener('click', () => {
    state.selectedCluster = button.getAttribute('data-cluster');
    renderEvidence();
    renderChart();
  }));
}

function renderCoverage() {
  if (!state.result) return;
  const rows = filterResultRows(state.result.outputs.coverage, [
    (row) => row.cluster_label,
    (row) => row.pillar_label,
    (row) => row.domain,
    (row) => row.coverage_status
  ]);
  const domains = [...state.result.config.clientDomains, ...state.result.config.competitorDomains];
  const byCluster = new Map();
  rows.forEach((row) => {
    const cluster = byCluster.get(row.cluster_id) || { cluster_id: row.cluster_id, cluster_label: row.cluster_label, pillar_label: row.pillar_label, topic_type: row.topic_type, cells: new Map() };
    cluster.cells.set(row.domain, row);
    byCluster.set(row.cluster_id, cluster);
  });
  const clusterRows = Array.from(byCluster.values()).sort((a, b) => {
    const pa = state.result.outputs.roadmap.find((row) => row.cluster_id === a.cluster_id)?.priority_score || 0;
    const pb = state.result.outputs.roadmap.find((row) => row.cluster_id === b.cluster_id)?.priority_score || 0;
    return pb - pa;
  });

  els.coverage.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Cluster</th>
          <th>Pillar</th>
          ${domains.map((domain) => `<th>${domain}</th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${clusterRows.map((row) => `
          <tr>
            <td><button class="table-link coverage-link" data-cluster="${row.cluster_id}">${row.cluster_label}</button></td>
            <td>${row.pillar_label}</td>
            ${domains.map((domain) => {
              const cell = row.cells.get(domain);
              if (!cell) return '<td><span class="coverage-cell missing">missing · 0 pages</span></td>';
              return `<td><span class="coverage-cell ${cell.coverage_status}">${cell.coverage_status}</span><div class="table-meta">${cell.url_count} pages · ${cell.median_word_count} words · sim ${cell.best_similarity}</div></td>`;
            }).join('')}
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  els.coverage.querySelectorAll('.coverage-link').forEach((button) => button.addEventListener('click', () => {
    state.selectedCluster = button.getAttribute('data-cluster');
    renderEvidence();
    renderChart();
  }));
}

function renderDomainsBoard() {
  if (!state.result) return;
  const roleFilter = els.domainRoleFilter.value;
  const pillarFilter = els.domainPillarFilter.value;
  const originFilter = els.domainOriginFilter.value;
  const sortBy = els.domainSortBy.value;
  const domainQuery = els.domainSearch.value.trim().toLowerCase();
  const query = searchQuery();
  const minPriority = priorityThreshold();
  const detailByCluster = new Map(state.result.detail.map((item) => [item.cluster_id, item]));

  const rows = state.result.outputs.cluster_urls.filter((row) => {
    const detail = detailByCluster.get(row.cluster_id);
    const priority = detail?.priority_score || 0;
    if (minPriority && priority < minPriority) return false;
    if (roleFilter !== 'all' && row.role !== roleFilter) return false;
    if (pillarFilter && row.pillar_label !== pillarFilter) return false;
    if (originFilter && row.cluster_origin !== originFilter) return false;
    if (domainQuery && ![row.title, row.url, row.cluster_label, row.pillar_label].some((value) => String(value || '').toLowerCase().includes(domainQuery))) return false;
    if (!query) return true;
    return [row.title, row.url, row.cluster_label, row.pillar_label, row.domain].some((value) => String(value || '').toLowerCase().includes(query));
  });

  const sorters = {
    priority: (a, b) => (detailByCluster.get(b.cluster_id)?.priority_score || 0) - (detailByCluster.get(a.cluster_id)?.priority_score || 0),
    similarity: (a, b) => Number(b.similarity_to_cluster || 0) - Number(a.similarity_to_cluster || 0),
    word_count: (a, b) => Number(b.word_count || 0) - Number(a.word_count || 0),
    title: (a, b) => String(a.title || '').localeCompare(String(b.title || ''))
  };

  const byDomain = new Map();
  rows.forEach((row) => {
    const current = byDomain.get(row.domain) || [];
    current.push(row);
    byDomain.set(row.domain, current);
  });

  const orderedDomains = Array.from(byDomain.keys()).sort((a, b) => {
    const aClient = state.result.config.clientDomains.includes(a);
    const bClient = state.result.config.clientDomains.includes(b);
    if (aClient !== bClient) return aClient ? -1 : 1;
    return a.localeCompare(b);
  });

  els.domainsBoard.innerHTML = orderedDomains.map((domain) => {
    const domainRows = (byDomain.get(domain) || []).slice().sort(sorters[sortBy] || sorters.priority);
    return `
      <section class="domain-board-column">
        <div class="domain-board-header">
          <div>
            <p class="eyebrow">${state.result.config.clientDomains.includes(domain) ? 'Client' : 'Competitor'}</p>
            <h3>${domain}</h3>
          </div>
          <span class="tag ${state.result.config.clientDomains.includes(domain) ? 'covered' : 'missing'}">${domainRows.length} URLs</span>
        </div>
        <div class="domain-board-list">
          ${domainRows.map((row) => {
            const detail = detailByCluster.get(row.cluster_id);
            return `
              <article class="domain-board-card">
                <button class="table-link domain-board-link" data-cluster="${row.cluster_id}">${row.title || row.url}</button>
                <p>${row.cluster_label}</p>
                <p>${row.pillar_label}</p>
                <div class="domain-board-meta">
                  <span class="tag ${detail?.gap_type || 'weak'}">${String(detail?.gap_type || '').replace(/_/g, ' ') || 'topic'}</span>
                  <span>Priority ${detail?.priority_score || 0}</span>
                </div>
                <div class="domain-board-meta">
                  <span>${row.word_count} words</span>
                  <span>sim ${row.similarity_to_cluster}</span>
                  <span>${String(row.cluster_origin || '').replace(/_/g, ' ')}</span>
                </div>
                <a href="${row.url}" target="_blank" rel="noreferrer">${row.url}</a>
              </article>
            `;
          }).join('') || '<p class="field-note">No URLs match the current filters.</p>'}
        </div>
      </section>
    `;
  }).join('') || '<p class="field-note">No URLs match the current filters.</p>';

  els.domainsBoard.querySelectorAll('.domain-board-link').forEach((button) => button.addEventListener('click', () => {
    state.selectedCluster = button.getAttribute('data-cluster');
    renderEvidence();
    renderChart();
  }));
}

function renderPillars() {
  if (!state.result) return;
  const pillars = state.result.pillars.slice().sort((a, b) => b.total_priority_score - a.total_priority_score);
  const pillar = pillars.find((item) => item.pillar_id === state.selectedPillar) || pillars[0];
  state.selectedPillar = pillar?.pillar_id || null;
  if (!pillar) {
    els.pillars.innerHTML = '<p>No pillars available for this run.</p>';
    return;
  }

  els.pillars.innerHTML = `
    <div class="pillars-layout">
      <aside class="pillar-list">
        ${pillars.map((item) => `
          <button class="pillar-card ${item.pillar_id === pillar.pillar_id ? 'is-active' : ''}" data-pill="${item.pillar_id}">
            <strong>${item.pillar_label}</strong>
            <span>Priority ${item.total_priority_score}</span>
            <span>${item.missing_clusters} missing · ${item.weak_clusters} weak · ${item.covered_clusters} covered · ${item.leader_clusters} leader</span>
          </button>
        `).join('')}
      </aside>
      <section class="pillar-detail">
        <div class="pillar-summary-grid">
          <article class="mini-stat"><span class="stat-label">Pillar</span><strong>${pillar.pillar_label}</strong><span>${pillar.description || ''}</span></article>
          <article class="mini-stat"><span class="stat-label">Priority</span><strong>${pillar.total_priority_score}</strong></article>
          <article class="mini-stat"><span class="stat-label">Coverage mix</span><strong>${pillar.missing_clusters}/${pillar.weak_clusters}/${pillar.covered_clusters}/${pillar.leader_clusters}</strong><span>Missing / Weak / Covered / Leader</span></article>
          <article class="mini-stat"><span class="stat-label">Calendar slots</span><strong>${pillar.calendar_slots.length}</strong></article>
        </div>
        <div class="pillar-sections">
          <section class="pillar-box">
            <h3>Top clusters</h3>
            <ul class="cluster-list">
              ${pillar.clusters.map((cluster) => `
                <li>
                  <button class="table-link pillar-cluster-link" data-cluster="${cluster.cluster_id}">${cluster.cluster_label}</button>
                  <span class="tag ${cluster.gap_type}">${String(cluster.gap_type).replace(/_/g, ' ')}</span>
                  <span>${cluster.topic_type} · ${cluster.recommended_action.replace(/_/g, ' ')}</span>
                  ${cluster.description ? `<span>${cluster.description}</span>` : ''}
                  <span>Priority ${cluster.priority_score}</span>
                </li>
              `).join('')}
            </ul>
          </section>
          <section class="pillar-box">
            <h3>URLs by domain</h3>
            <div class="domain-columns">
              ${pillar.urls_by_domain.filter((entry) => entry.urls.length).map((entry) => `
                <article class="domain-card">
                  <div class="domain-card-header">
                    <strong>${entry.domain}</strong>
                    <span class="tag ${entry.role === 'client' ? 'covered' : 'missing'}">${entry.role}</span>
                  </div>
                  <ul>
                    ${entry.urls.slice(0, 12).map((url) => `
                      <li>
                        <a href="${url.url}" target="_blank" rel="noreferrer">${url.title || url.url}</a>
                        <span>${url.cluster_label} · ${url.topic_type}</span>
                      </li>
                    `).join('')}
                  </ul>
                  ${entry.urls.length > 12 ? `<p class="more-note">Showing 12 of ${entry.urls.length} URLs in this pillar.</p>` : ''}
                </article>
              `).join('')}
            </div>
          </section>
          <section class="pillar-box">
            <h3>Calendar slots</h3>
            <ul class="cluster-list">
              ${pillar.calendar_slots.map((slot) => `
                <li>
                  <strong>${slot.month_label}</strong>
                  <span>${slot.cluster_label}</span>
                  <span>${slot.recommended_action.replace(/_/g, ' ')}</span>
                </li>
              `).join('') || '<li>No calendar slots generated for this pillar.</li>'}
            </ul>
          </section>
        </div>
      </section>
    </div>
  `;

  els.pillars.querySelectorAll('[data-pill]').forEach((button) => button.addEventListener('click', () => {
    state.selectedPillar = button.getAttribute('data-pill');
    renderPillars();
  }));
  els.pillars.querySelectorAll('.pillar-cluster-link').forEach((button) => button.addEventListener('click', () => {
    state.selectedCluster = button.getAttribute('data-cluster');
    renderEvidence();
    renderChart();
  }));
}

function renderEvidence() {
  if (!state.result) return;
  const cluster = state.result.detail.find((item) => item.cluster_id === state.selectedCluster) || state.result.detail[0];
  if (!cluster) {
    els.evidence.innerHTML = '<p>No cluster selected.</p>';
    return;
  }
  state.selectedCluster = cluster.cluster_id;
  const pagesByDomain = new Map();
  cluster.pages.forEach((page) => {
    const current = pagesByDomain.get(page.domain) || [];
    current.push(page);
    pagesByDomain.set(page.domain, current);
  });

  els.evidence.innerHTML = `
    <div class="evidence-header">
      <div>
        <p class="eyebrow">Cluster explorer</p>
        <h3>${cluster.cluster_label}</h3>
        <p>${cluster.pillar_label} · <span class="tag ${cluster.gap_type}">${String(cluster.gap_type).replace(/_/g, ' ')}</span> · ${cluster.topic_type} · Priority ${cluster.priority_score}</p>
        ${cluster.description ? `<p class="cluster-description">${cluster.description}</p>` : ''}
        <p class="cluster-description">Recommended action: <strong>${cluster.recommended_action.replace(/_/g, ' ')}</strong></p>
      </div>
      <div>
        <p class="eyebrow">Closest client page</p>
        <p>${cluster.closest_client_title || 'No client page mapped yet'}</p>
        <a href="${cluster.closest_client_url || '#'}" target="_blank" rel="noreferrer">${cluster.closest_client_url || ''}</a>
      </div>
    </div>
    <div class="evidence-grid">
      <section>
        <h4>Coverage by domain</h4>
        <ul>
          ${cluster.coverage_by_domain.map((row) => `<li><span>${row.domain}</span><span class="coverage-cell ${row.coverage_status}">${row.coverage_status}</span><span>${row.url_count} pages · ${row.median_word_count} words · sim ${row.best_similarity}</span></li>`).join('')}
        </ul>
      </section>
      <section>
        <h4>Top competitor URLs</h4>
        <ul>
          ${cluster.top_competitor_urls.map((item) => `<li><a href="${item.url}" target="_blank" rel="noreferrer">${item.title || item.url}</a><span>${item.domain}</span></li>`).join('')}
        </ul>
      </section>
      <section>
        <h4>Subtopics and internal links</h4>
        <ul>
          ${(cluster.missing_subtopics || []).slice(0, 6).map((heading) => `<li>${heading}</li>`).join('') || '<li>No missing subtopics detected.</li>'}
        </ul>
        <h4>Internal link targets</h4>
        <ul>
          ${cluster.internal_link_targets.map((item) => `<li><a href="${item.url}" target="_blank" rel="noreferrer">${item.title}</a><span>${item.domain}</span></li>`).join('') || '<li>No nearby internal link targets found.</li>'}
        </ul>
      </section>
    </div>
    <div class="pillar-box cluster-domains-box">
      <h3>All URLs in this cluster</h3>
      <div class="domain-columns">
        ${Array.from(pagesByDomain.entries()).map(([domain, pages]) => `
          <article class="domain-card">
            <div class="domain-card-header">
              <strong>${domain}</strong>
              <span class="tag ${state.result.config.clientDomains.includes(domain) ? 'covered' : 'missing'}">${state.result.config.clientDomains.includes(domain) ? 'client' : 'competitor'}</span>
            </div>
            <ul>
              ${pages.sort((a, b) => (b.similarity_to_cluster || 0) - (a.similarity_to_cluster || 0)).map((page) => `
                <li>
                  <a href="${page.url}" target="_blank" rel="noreferrer">${page.title || page.url}</a>
                  <span>${page.word_count} words · ${page.heading_count} headings · sim ${page.similarity_to_cluster}</span>
                </li>
              `).join('')}
            </ul>
          </article>
        `).join('')}
      </div>
    </div>
  `;
}

function createDownload(name, rows) {
  const csv = toCsv(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.className = 'export-button';
  anchor.textContent = name;
  return anchor;
}

function renderExports() {
  if (!state.result) return;
  els.exports.innerHTML = '';
  Object.entries({
    'gaps.csv': state.result.outputs.gaps,
    'pages.csv': state.result.outputs.pages,
    'clusters.csv': state.result.outputs.clusters,
    'cluster_urls.csv': state.result.outputs.cluster_urls,
    'coverage.csv': state.result.outputs.coverage,
    'roadmap.csv': state.result.outputs.roadmap,
    'calendar.csv': state.result.outputs.calendar,
    'errors.csv': state.result.outputs.errors,
    'pillars.csv': state.result.outputs.pillars,
    'pillar_urls.csv': state.result.outputs.pillar_urls,
    'briefs.csv': state.result.outputs.briefs,
    'chart.csv': state.result.outputs.chart
  }).forEach(([name, rows]) => els.exports.appendChild(createDownload(name, rows)));
}

function renderDerivedViews() {
  if (!state.result) return;
  renderChart();
  renderRoadmap();
  renderCalendar();
  renderCoverage();
  renderDomainsBoard();
}

function renderChromeState() {
  els.controlsBody.classList.toggle('is-collapsed', state.setupCollapsed);
  els.summaryBody.classList.toggle('is-collapsed', state.summaryCollapsed);
  els.toggleSetup.textContent = state.setupCollapsed ? 'Expand' : 'Collapse';
  els.toggleSummary.textContent = state.summaryCollapsed ? 'Expand' : 'Collapse';

  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.classList.toggle('is-hidden', panel.getAttribute('data-view-panel') !== state.activeView);
  });
  els.viewTabs.querySelectorAll('[data-view]').forEach((button) => {
    button.classList.toggle('is-active', button.getAttribute('data-view') === state.activeView);
  });
}

function renderResult() {
  els.summary.innerHTML = summaryHtml(state.result);
  renderChartFilters();
  renderDerivedViews();
  renderPillars();
  renderEvidence();
  renderExports();
  renderChromeState();
}

async function handleFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  setStatus('Parsing CSV and deriving domains.');
  updateProgress(15);
  state.records = parseCsv(await file.text());
  state.recordSource = 'csv';
  deriveDomains(state.records);
  setStatus(`Loaded ${state.records.length} rows. Select client domains and run the analysis.`);
  updateProgress(30);
}

async function runLocalAnalysis() {
  if (state.inputMode === 'sitemaps') {
    try {
      await prepareSitemapRecords();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Sitemap ingestion failed.');
      return;
    }
  } else if (state.recordSource !== 'csv' || !state.records.length) {
    setStatus('Upload a CSV first.');
    return;
  }
  if (!state.clientDomains.length) {
    setStatus('Select at least one client domain.');
    return;
  }

  setStatus('Running embeddings-first clustering, coverage scoring, roadmap, and calendar generation.');
  updateProgress(45);
  const embeddingConfig = state.apiKey ? { type: 'gemini', apiKey: state.apiKey } : { type: 'local' };

  try {
    try {
      state.result = await runAnalysis({
        records: state.records,
        clientDomains: state.clientDomains,
        includePatterns: splitPatterns(els.includePatterns.value),
        excludePatterns: splitPatterns(els.excludePatterns.value),
        excludedCompetitors: state.excludedCompetitors,
        calendarHorizon: Number(els.calendarHorizon.value || 3),
        embeddingConfig,
        onEmbeddingProgress: (processed, total) => {
          const progress = 45 + Math.round((processed / total) * 25);
          updateProgress(progress);
          setStatus(`Generating embeddings for ${processed}/${total} pages.`);
        }
      });
    } catch (error) {
      if (!state.apiKey) throw error;
      setStatus(`Embedding API unavailable, falling back to local clustering. ${error instanceof Error ? error.message : ''}`);
      state.result = await runAnalysis({
        records: state.records,
        clientDomains: state.clientDomains,
        includePatterns: splitPatterns(els.includePatterns.value),
        excludePatterns: splitPatterns(els.excludePatterns.value),
        excludedCompetitors: state.excludedCompetitors,
        calendarHorizon: Number(els.calendarHorizon.value || 3),
        embeddingConfig: { type: 'local' }
      });
    }

    state.result = await maybeEnhanceWithGemini(state.result);
    state.selectedPillar = state.result.pillars[0]?.pillar_id || null;
    state.selectedCluster = state.result.detail[0]?.cluster_id || null;
    state.setupCollapsed = true;
    state.summaryCollapsed = false;
    state.activeView = 'overview';
    updateProgress(100);
    setStatus(`Analysis complete${state.aiEnhanced ? ` with ${state.geminiModel} enrichment` : ''}. Coverage, roadmap, and calendar are ready.`);
    renderResult();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Analysis failed.');
  }
}

bindInputs();
renderInputMode();
els.fileInput.addEventListener('change', handleFileUpload);
els.runButton.addEventListener('click', runLocalAnalysis);
