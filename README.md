# Academic Venue Intelligence Hub

An MVP knowledge base for assessing academic conferences and journals, deciding what information MBZUAI should retain from each venue, identifying the most relevant indicators, and connecting venue intelligence to MBZUAI strategic priorities.

The first detailed venue profile is NeurIPS.

## Files

- `data/criteria.json` - assessment criteria, evidence expectations, scoring guidance, and the overall relevance scoring model.
- `data/venues.csv` - lightweight venue index for comparison and dashboard ingestion.
- `data/venue_profiles.json` - detailed venue profile data, starting with NeurIPS.
- `reports/neurips_deep_dive.md` - internal strategy deep dive for NeurIPS.
- `templates/weekly_deep_dive_template.md` - repeatable weekly update template.
- `dashboard/index.html` - browser dashboard with KPIs, filters, and venue table.
- `dashboard/venue.html` - individual venue profile view, starting with NeurIPS.
- `dashboard/data-sources.html` - admin page listing tracked data sources.
- `data/openreview_supported_venues.json` - supported OpenReview venue-cycle config for sync.
- `data/openreview_neurips_2025_summary.json` - latest normalized NeurIPS OpenReview sync summary.
- `python/openreview_sync.py` - local sync script for pulling public venue metadata from OpenReview.
- `data/openreview_venue_map.json` - venue/year to OpenReview group mapping used by the fetch connector.
- `data/openreview_papers.json` and `data/openreview_papers.csv` - exported OpenReview paper records.
- `data/openreview_fetch_status.json` - latest fetch status, group IDs, field coverage, and verification notes.
- `data/openreview_analytics.json` - recurring authors, top institutions, themes, sector split, and geography summaries derived from the latest OpenReview export.
- `scripts/fetch_openreview.py` - fetches venue/year paper data from OpenReview and writes the dashboard-ready exports.
- `data/conference_publication_sources.json` - conference-only publication source map, including which conferences are OpenReview-supported.
- `data/conference_publications.json` and `data/conference_publications.csv` - conference-only publication records used by the dashboard.
- `scripts/fetch_conference_publications_openreview.py` - conference-only OpenReview fetcher that updates the publication exports and source metadata.
- `scripts/sync_conference_publications.py` - scheduler-ready runner that refreshes all configured OpenReview-supported conference cycles in one command.
- `scripts/openreview_api.py` - live FastAPI backend for conference-only OpenReview search, summaries, years, and refresh endpoints.

## Dashboard

Run a local web server from this folder, then open:

```text
http://localhost:8080/dashboard/
```

The dashboard reads directly from the `data` folder:

- Edit `data/venues.csv` to add venues, update the home-page KPI table fields, assign tiers, and power home-page filters.
- Edit `data/venue_profiles.json` to power the NeurIPS profile page and report sections.
- Run `python scripts/openreview_api.py` to expose live OpenReview-backed conference publication search and summary endpoints on `http://127.0.0.1:8001`.
- Edit `data/criteria.json` only when the underlying assessment framework changes. The current profile page no longer displays a separate assessment-criteria block.
- OpenReview is now a backend data source for conference publication records only, not a standalone page. The home dashboard reads the latest conference publication export and joins it into conference-facing search and treemap behavior behind the scenes.
- The home-page `Research Prestige Map: Venues, Journals & Distinctions` is a single treemap driven from the full master venue list in `data/venues.csv`, with OpenReview paper data joined in where available.
- Journals and distinctions are included in the same treemap, not in separate maps.
- Use the treemap `Venue Type` filter to switch between `Conference`, `Journal`, `Distinction`, or the combined view.
- Journals and distinctions do not use OpenReview. Their publication/source state remains curated local data unless updated manually.
- The dashboard uses a standardized field taxonomy across conferences, journals, and distinctions. Records that do not clearly fit one of the supported fields remain `Needs classification`.
- Treemap filters work together:
  - `Venue Type` filters by the venue record type
  - `Field` filters by the standardized field taxonomy
  - `Tier` filters by the internal venue tier
  - `Date / Year` uses the years currently available in the connected OpenReview data
  - `Search` matches across venue name, venue ID/acronym, paper title, author, institution / affiliation, year, topic, tier, and venue type
- The treemap `Clear filters` button resets all treemap-specific controls without changing the main Venue Index filters.
- Missing treemap metrics are handled conservatively:
  - venues remain visible even when they have no paper data
  - missing counts, affiliations, or paper metadata stay as `Needs verification`
  - venues with no weightable metric still render with a default value of `1`
  - missing journal metrics such as Impact Factor, 5-year Impact Factor, SJR, or journal h-index stay marked as `Needs verification`
  - distinction fields such as awarding body, source support, or category notes stay marked as `Needs verification` until reviewed

Standardized field taxonomy:

- `Machine Learning`
- `AI for Science & Discovery`
- `Computer Vision`
- `Robotics`
- `Natural Language Processing`
- `Multimodal Learning`
- `Ethics, Governance & Responsible AI`
- `Mathematical & Theoretical Foundations`
- `Data Mining & Information Systems`
- `Foundation Models & Large-Scale AI`
- `Human-AI Interaction & Design`
- `Multi-Agent Systems`
- `AI Safety & Alignment`
- `Knowledge Representation & Reasoning`
- `AI Agents & Autonomous Systems`
- `Reasoning under Uncertainty`
- `Speech & Audio Processing`
- `Game Theory & Computational Economics`

Mapping helper used by the dashboard and data cleanup:

- `NLP` -> `Natural Language Processing`
- `CV` -> `Computer Vision`
- `HCI` -> `Human-AI Interaction & Design`
- `IR / Search / Retrieval` -> `Data Mining & Information Systems`
- `LLMs / Foundation Models` -> `Foundation Models & Large-Scale AI`
- `Safety / Alignment` -> `AI Safety & Alignment`
- `Responsible AI / Governance / Ethics` -> `Ethics, Governance & Responsible AI`
- `Theory / Optimization / Statistics` -> `Mathematical & Theoretical Foundations`
- `Agents` -> `AI Agents & Autonomous Systems`
- `Speech / Audio` -> `Speech & Audio Processing`
- `Game Theory / Economics` -> `Game Theory & Computational Economics`

The `Venue Index` is based on the full master venue list in `data/venues.csv`, not only the venues that already have populated metrics or completed profile pages. This means:

- every venue in the master list should appear in the `Venue Index`
- missing fields can remain blank in `data/venues.csv` and will render in the dashboard as `No data yet` or `Needs verification`
- venue names stay clickable only when a matching record exists in `data/venue_profiles.json`
- venues without a detailed profile page are still shown in the index with profile status `Not started`

Do not edit dashboard JavaScript for routine weekly data updates unless you are changing the OpenReview integration or UI behavior.

## Tier Framework

The dashboard includes an internal 4-tier conference framework that is separate from CORE ranking and separate from h5-index.

Internal note shown in the dashboard:

```text
Tier classification is an internal assessment framework informed by venue prestige, selectivity, citation impact, field reputation, and strategic relevance.
```

Edit these `data/venues.csv` fields for each venue:

- `tier`
- `tier_description`
- `tier_source`
- `tier_verification_status`

Allowed tier values:

- `Tier 1`
- `Tier 2`
- `Tier 3`
- `Tier 4`
- `Needs classification`

Use `Needs classification` when a venue is not yet placed in the internal framework examples list or has not been reviewed yet.

For the current framework:

- `Tier 1` = Top flagship conferences
- `Tier 2` = High-impact and visibility conferences
- `Tier 3` = Strong specialized conferences
- `Tier 4` = Emerging / narrower specialized conferences

The same `tier` field is also used for journal and distinction records in `data/venues.csv`:

- Journal `Tier 1` = Top flagship journals
- Journal `Tier 2` = High-impact core journals
- Journal `Tier 3` = Established field journals
- Distinction `Tier 1` = Global Top Distinctions
- Distinction `Tier 2` = High Prestige Distinctions & Leadership
- Distinction `Tier 3` = Professional Recognition

Recommended editing pattern in `data/venues.csv`:

- `tier`: the tier label, such as `Tier 1`
- `tier_description`: a short plain-language description, such as `Top flagship conferences`
- `tier_source`: `Internal Academic Venue Intelligence Hub tier framework`
- `tier_verification_status`: `Internal classification` or `Needs verification`

## OpenReview Integration

The hub now includes a lightweight OpenReview workflow for supported venues.

Current integration files:

- `data/openreview_supported_venues.json` - which venue cycles the sync script supports.
- `data/openreview_neurips_2025_summary.json` - normalized output from the latest NeurIPS OpenReview sync.
- `python/openreview_sync.py` - pulls public venue metadata from the OpenReview API.

Run the sync like this:

```text
python python/openreview_sync.py --venue-key neurips_2025
```

What the sync currently collects where public metadata is available:

- accepted-paper metadata
- author names and author-slot counts
- presentation labels such as oral, spotlight, and poster
- primary areas and keyword evidence
- evidence samples for monitoring
- venue group identifiers for submission, withdrawn, desk-rejected, and rejected states

Important caveats:

- OpenReview is now a live data source for supported venues, but it does not replace broader coverage from OpenAlex, Semantic Scholar, DBLP, proceedings pages, or internal records.
- For some venue cycles, public OpenReview access may expose accepted papers cleanly while broader submission or decision-state data remains partially visible or unavailable.

### OpenReview Paper Connector

The paper-level OpenReview connector is now treated as the primary publication-data source for conference venues that are configured as OpenReview-supported. It does not apply to journals or distinctions.

The website does not call OpenReview directly in the browser for conference publication updates. Instead:

- `scripts/openreview_api.py` provides a live backend API for conference-only OpenReview data
- request-time backend fetches use caching so they do not hammer OpenReview
- `data/conference_publications.json` and `data/conference_publications.csv` remain file-backed cache/export artifacts
- both the home dashboard and conference detail pages read conference publication data through the backend when it is available, and fall back to cached exports if the API is down

Install dependency:

```text
pip install openreview-py
```

Run the live backend API:

```text
python scripts/openreview_api.py
```

Key endpoints:

- `GET /api/conferences/openreview/search`
- `GET /api/conferences/openreview/summary`
- `GET /api/conferences/openreview/years`
- `POST /api/conferences/openreview/refresh`
- `POST /api/conferences/openreview/refresh-all`

Run the conference publication fetch script:

```text
python scripts/fetch_conference_publications_openreview.py --venue NeurIPS --year 2025
```

Run the scheduler-ready nightly sync for all configured OpenReview-supported conferences:

```text
python scripts/sync_conference_publications.py
```

The fetch command prints:

- group ID used
- number of papers fetched
- first 5 paper titles
- missing-field counts
- whether CSV/JSON were updated

What to update when the venue/year changes or when adding another OpenReview-supported conference:

- edit `data/conference_publication_sources.json`
- add or update the conference `venue`
- add or update the `year`
- set `openreview_supported` to `true` only for conference venues confirmed to use OpenReview
- set `openreview_group_id`
- update `openreview_note_venueid` if accepted papers appear under a different OpenReview venue label
- keep uncertain invitation IDs as `Needs verification` until confirmed

What the script writes:

- `data/conference_publications.json`
- `data/conference_publications.csv`
- updated fetch metadata back into `data/conference_publication_sources.json`
- updated conference publication-source fields in `data/venues.csv`

What the nightly sync does:

- reads `data/conference_publication_sources.json`
- selects only records where `venue_type = Conference` and `openreview_supported = true`
- runs the per-venue fetcher for each configured venue/year
- refreshes the shared conference publication cache used by the website

How the live backend behaves:

- conferences only
- journals and distinctions do not use OpenReview
- public OpenReview data only
- if a conference/year is supported and stale, the backend refreshes it on demand
- if OpenReview does not publicly expose the full submission pool, the dashboard keeps those values as `Needs verification` or `Not publicly available`
- if a live fetch fails, the backend preserves previously good cached records where possible

How the dashboard uses those files:

- `dashboard/index.html` reads the conference publication export in the background
- `dashboard/venue.html` reads the same conference publication export for supported conference profile pages
- when `scripts/openreview_api.py` is running, both pages prefer the live backend API and use the cached exports as fallback
- conference publication records power conference-only paper joins for:
  - publication count
  - accepted paper count
  - paper titles
  - authors
  - affiliations if available
  - abstracts if available
  - keywords / subject areas if available
  - decision / status
  - recurring authors
  - research themes
  - top institutions where affiliations exist
  - industry vs academia split where affiliations exist
- journals and distinctions stay on curated local data and show `Needs verification` or `No data yet` where publication fields are missing

Fields that often require manual verification:

- affiliations
- subject areas when not explicitly present in the note content
- decision labels when invitation IDs are not confirmed
- institution sector classification
- geographic distribution
- any conference marked `Needs alternate source`
- any year where OpenReview does not publicly expose paper-level records

After each conference cycle:

1. update `data/conference_publication_sources.json`
2. run `python scripts/fetch_conference_publications_openreview.py --venue <VenueName> --year <Year>` for a single conference cycle, or `python scripts/sync_conference_publications.py` to refresh every configured OpenReview-supported conference
3. run `python scripts/openreview_api.py` if you want live conference publication search in the dashboard
4. refresh `dashboard/index.html`
5. if the connector reports missing fields, keep those cells as `Needs verification`
6. use the exported conference publication data to supplement curated venue records rather than overwriting verified manual records blindly

## Section Updates

The NeurIPS profile page and report now share the same 16-section structure. Update these sections in `data/venue_profiles.json`:

- `basic_venue_information`: venue identity, organizing body, strategic tier, and source quality.
- `submission_acceptance_statistics`: submissions, acceptances, acceptance rate, and recognition-format counts.
- `prestige_impact_metrics`: h5-index, h5-median, rankings, and venue-list inclusion.
- `key_dates`: deadlines, notifications, and conference timing.
- `departmental_relevance`: MBZUAI research focus areas and strategic rationale.
- `trending_topics`: topic signals, representative papers, methodology notes, and verification status.
- `review_process_quality`: review-process, committee, and peer-review quality context.
- `cost_logistics`: registration, location, and travel-planning items.
- `mbzuai_university_performance`: MBZUAI submissions, acceptances, authorship, chairs, and awards.
- `competitive_benchmarking`: peer institution and lab comparison rows.
- `author_background_analysis`: top institutions, sector split, geography, co-authorship, and advanced or sensitive analysis placeholders.
- `historical_trends`: multi-year scale and impact trend rows.
- `alerts_automation`: official alerts and monitoring sources.
- `data_collection_automation_guide`: APIs, structured sources, manual verification fields, and warnings.
- `update_schedule_summary`: section-by-section refresh cadence.
- `quick_reference_sources`: grouped source lists by purpose.

## Data Standard

Do not invent missing data. Any uncertain, unavailable, or unverified field should remain:

```text
Needs verification
```

For weekly updates, record the source, date checked, and whether the field changed. Factual metrics should come from official venue pages, proceedings, indexing services, or MBZUAI internal records. Analyst scores are allowed, but they need a short rationale and confidence status.

## Assessment Criteria

The content remains aligned to these criteria:

1. Venue prestige
2. Citation impact
3. Selectivity and scale
4. Paper type / recognition
5. Research area fit
6. Trend signal
7. Adoption and reproducibility
8. MBZUAI relevance
9. MBZUAI participation
10. Author & affiliation background
11. Industry vs academia split
12. Monitoring value

## Overall Venue Relevance Score

The MVP score uses a 1 to 5 scale:

```text
overall_score =
  (prestige * 0.20)
  + (citation_impact * 0.15)
  + (selectivity_and_scale * 0.15)
  + (research_area_fit * 0.15)
  + (mbzuai_relevance * 0.20)
  + (adoption_and_monitoring_value * 0.15)
```

Weights:

- Prestige: 20%
- Citation impact: 15%
- Selectivity and scale: 15%
- Research area fit: 15%
- MBZUAI relevance: 20%
- Adoption and monitoring value: 15%

If any weighted input is not verified, keep the final score as `Needs verification`.

## NeurIPS Starting Metrics

The NeurIPS profile currently includes the provided metrics:

- Google Scholar h5-index: 371
- Google Scholar h5-median: 637
- 2025 submissions: 21,575
- 2025 accepted papers: 5,290
- 2025 acceptance rate: approximately 24.5%
- 2025 registrants: approximately 26,382
- 2024 main-track submissions: 15,671
- 2024 main-track acceptance rate: 25.8%

These metrics are stored as known starting values, with source status set to `Needs verification` until checked against official or indexing sources.

## Weekly Update Workflow

1. Open `templates/weekly_deep_dive_template.md`.
2. Review official venue pages, indexing sources, proceedings, OpenReview where applicable, and MBZUAI internal records.
3. If the venue is supported by OpenReview, run `python python/openreview_sync.py --venue-key <venue_key>` before editing profile fields.
4. Update `data/venues.csv` for dashboard-friendly summary fields.
5. Update `data/venue_profiles.json` for detailed evidence, rationale, participation, and scoring.
6. Write or refresh the weekly report in `reports/`.
7. Recalculate the overall relevance score only when all weighted inputs have numeric scores and evidence status.

## Professional Use Notes

This MVP is designed for internal strategy use. It separates factual venue metrics from analyst judgment, preserves uncertainty, and makes weekly refresh steps explicit so the hub can mature into a maintained research intelligence workflow.
