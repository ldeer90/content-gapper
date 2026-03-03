# Embeddings-First Content Gap Analysis Plan

## Objective
Build a production-grade content gap analysis tool that accepts a CSV of URLs across multiple domains, groups pages into granular topic clusters, rolls those into editorial pillars, measures coverage by domain, and outputs a clear action plan for what the client should publish or expand.

## Product outcome
The finished tool should let an SEO:

- upload a CSV of page URLs
- select one or more client domains
- run a crawl and analysis job asynchronously
- inspect granular topic clusters and higher-level pillars
- see every URL attached to each cluster and pillar by domain
- identify missing, weak, covered, and leading topics
- export a roadmap of what to write next and why

## Why the current MVP is not enough
The current MVP clusters pages from lightweight deterministic vectors. That is useful for proving the workflow, but not accurate enough for granular planning because:

- semantically similar topics are not separated cleanly enough
- broad topics can collapse many subtopics into one cluster
- labels are shallow and often derived from slugs rather than page meaning
- URL drill-down exists now, but the underlying grouping quality needs improvement

## Architecture direction

### Frontend
- Keep the static Netlify-hosted frontend
- Add dashboard views for pillar explorer, cluster explorer, roadmap, and job progress
- Read all views directly from analysis artifacts so the UI is never a separate source of truth

### Backend
- Move analysis to async job workers
- Netlify Functions can accept jobs, but large crawls should run in a worker service
- Persist job state, artifacts, progress, and logs in a database plus object storage

### Storage
- Database: job config, page metadata, cluster metadata, pillar metadata, progress
- Object storage: CSV/JSON artifacts and optional screenshot/image exports
- Cache fingerprints and embeddings by normalized URL + content hash

## Analysis pipeline

### Phase 1: ingestion
1. Upload CSV
2. Detect URL column
3. Normalize URLs
4. Collapse subdomains into registrable domains
5. Apply include/exclude rules
6. Deduplicate via canonical URL or normalized final URL

### Phase 2: page fingerprinting
For each URL, collect:
- original URL
- final URL
- canonical URL
- HTTP status
- title
- meta description
- H1
- H2/H3
- cleaned body extract, target 400 to 800 words
- visible word count
- headings count
- fetch timestamp
- fetch failure reason if any

### Phase 3: embeddings
Create one combined text field:
- title
- H1
- headings
- summary extract
- normalized slug

Embed that field with an API model.

Recommended first implementation:
- OpenAI embeddings API

Store:
- embedding vector
- model name
- embedding timestamp
- content hash used for generation

### Phase 4: clustering
Use a two-stage clustering system.

#### Stage A: fine topic clusters
Goal: small, semantically tight groups.

Rules:
- prefer more clusters initially
- split oversized clusters automatically
- flag low-cohesion clusters for re-clustering
- keep centroid and cohesion metrics per cluster

#### Stage B: pillar grouping
Goal: merge fine clusters into editorial themes.

Rules:
- use cluster centroids rather than page vectors
- target a manageable number of pillars
- store pillar centroid and constituent clusters

### Phase 5: gap scoring
For each cluster and domain compute:
- URL count
- best similarity to cluster centroid
- average/median content depth
- heading breadth
- domain participation
- client vs competitor ratio

Classification states:
- missing
- weak
- covered
- leader

Priority score inputs:
- competitor consensus
- competitor volume
- client deficit
- cluster size
- cluster cohesion confidence

### Phase 6: strategy output
For each high-priority cluster generate:
- action: new post or expand existing
- target angle
- proposed outline
- competitor evidence URLs
- missing subtopics
- internal link suggestions from nearest client URLs

For each pillar generate:
- total opportunity score
- missing cluster count
- weak cluster count
- top recommended clusters
- all URLs by domain

## AI usage plan

### Use AI for
- embeddings
- cluster label cleanup
- pillar label cleanup
- brief generation for top N clusters
- optional outline polishing

### Do not use AI for
- domain normalization
- page deduplication
- scoring logic
- coverage math
- artifact structure

This keeps the analysis explainable and stable.

## Required output artifacts

### Existing artifacts to keep
- `gaps.csv`
- `pages.csv`
- `clusters.csv`
- `pillars.csv`
- `briefs.csv`
- `errors.csv`

### New artifacts to add
- `cluster_urls.csv`
  - one row per URL in a cluster
  - includes role, domain, title, cluster, pillar, similarity
- `pillar_urls.csv`
  - one row per URL in a pillar
  - includes cluster and domain membership
- `coverage.csv`
  - one row per cluster x domain
  - includes counts, similarity, depth, status
- `roadmap.csv`
  - one row per prioritized cluster
  - includes pillar, action, reason, target page suggestion
- `job.json`
  - machine-readable summary for UI hydration

## UI plan

### 1. Summary panel
Keep the existing top-line cards but add:
- covered clusters
- leader clusters
- average cluster cohesion

### 2. Bubble chart
Keep it as the top visualization but improve filtering:
- pillar filter
- gap state filter
- domain filter
- priority threshold filter
- search by cluster name

### 3. Pillar explorer
This should become a primary planning view.

For each pillar show:
- label
- total priority
- missing vs weak counts
- clusters within the pillar
- all URLs by domain
- top action recommendations

### 4. Cluster explorer
For each cluster show:
- cluster label
- status
- priority
- evidence URLs by domain
- cluster coverage matrix
- common subtopics
- missing subtopics
- recommended action

### 5. Coverage matrix
Rows:
- clusters or pillars

Columns:
- domains

Cells:
- URL count
- best similarity
- median words
- coverage status color

### 6. Roadmap view
Group recommendations by pillar.

Each row should show:
- pillar
- cluster
- action type
- priority
- closest client URL
- top competitor URLs
- suggested internal links

## API design

### `POST /api/jobs`
Create a job.

Input:
- CSV file or parsed records
- client domains
- include patterns
- exclude patterns
- excluded competitors
- enhanced mode flag
- optional API key for the run only

Output:
- job id
- initial status

### `GET /api/jobs/:id`
Return job state.

Output:
- phase
- processed count
- total count
- failure count
- current artifact readiness

### `GET /api/jobs/:id/results`
Return signed artifact URLs or JSON summaries.

### `POST /api/fingerprint-batch`
Scrape a batch of URLs with throttling and retries.

### `POST /api/embed-batch`
Embed fingerprint texts in batches.

## Data model changes

### Job table
- id
- created_at
- status
- config_json
- progress_json
- artifact_manifest_json
- enhanced_mode

### Page table
- id
- job_id
- original_url
- final_url
- canonical_url
- registrable_domain
- title
- meta_description
- h1
- headings_json
- extract
- word_count
- heading_count
- status_code
- fetch_error
- embedding_model
- embedding_vector_ref
- content_hash

### Cluster table
- id
- job_id
- label
- label_source
- centroid_vector_ref
- cohesion_score
- gap_type
- priority_score
- pillar_id

### Pillar table
- id
- job_id
- label
- centroid_vector_ref
- total_priority_score

### Membership tables
- page_cluster
- cluster_pillar

## Rollout plan

### Stage 1: quality foundation
- add embedding provider integration
- store fingerprints and embeddings
- replace current clustering logic with semantic clustering
- keep current UI and exports compatible

### Stage 2: coverage precision
- add `coverage.csv`
- add cluster cohesion metrics
- add `covered` and `leader` states
- add auto-splitting for oversized or low-cohesion clusters

### Stage 3: drill-down and planning
- expand pillar explorer
- add full cluster explorer
- show all URLs by pillar and by cluster
- add roadmap grouped by pillar
- add improved brief generation

### Stage 4: async productionization
- background jobs
- resumable progress
- caching
- object storage
- signed download links
- rate limiting and retry logic

## Immediate implementation order for this repo
1. Keep the current drill-down UI and new pillar/cluster URL outputs
2. Introduce a provider interface for embeddings
3. Add a server-side analysis path that can call the embedding API
4. Save enriched analysis artifacts as JSON and CSV
5. Add coverage status and roadmap outputs
6. Replace the current clustering engine without changing the UI contract

## Acceptance criteria for the next real milestone
- embeddings are used for clustering
- clusters are noticeably more granular than the current MVP
- every pillar exposes all URLs by domain
- every cluster exposes all URLs by domain
- the dashboard can explain why a topic is missing or weak
- roadmap output is grouped by pillar and usable as an editorial plan

## Suggested next code task
Implement the embedding provider abstraction and a server-side analysis mode that reads fingerprinted pages, generates embeddings, and writes enriched `cluster_urls`, `pillar_urls`, and `coverage` outputs.
