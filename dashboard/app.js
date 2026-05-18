const DATA_PATHS = {
  venues: "../data/venues.csv",
  profiles: "../data/venue_profiles.json",
  conferencePublications: "../data/conference_publications.json",
  conferencePublicationSources: "../data/conference_publication_sources.json"
};

const DATA_CACHE_BUST = "20260518-conference-publications-3";
const OPENREVIEW_API_BASE = `http://${window.location.hostname || "127.0.0.1"}:8001/api/conferences/openreview`;

const TIER_OPTIONS = [
  "Tier 1",
  "Tier 2",
  "Tier 3",
  "Tier 4",
  "Needs classification"
];

const STANDARD_FIELD_OPTIONS = [
  "Machine Learning",
  "AI for Science & Discovery",
  "Computer Vision",
  "Robotics",
  "Natural Language Processing",
  "Multimodal Learning",
  "Ethics, Governance & Responsible AI",
  "Mathematical & Theoretical Foundations",
  "Data Mining & Information Systems",
  "Foundation Models & Large-Scale AI",
  "Human-AI Interaction & Design",
  "Multi-Agent Systems",
  "AI Safety & Alignment",
  "Knowledge Representation & Reasoning",
  "AI Agents & Autonomous Systems",
  "Reasoning under Uncertainty",
  "Speech & Audio Processing",
  "Game Theory & Computational Economics"
];

const VENUE_FIELD_OVERRIDES = {
  neurips: "Machine Learning",
  icml: "Machine Learning",
  iclr: "Machine Learning",
  aistats: "Machine Learning",
  cvpr: "Computer Vision",
  iccv: "Computer Vision",
  eccv: "Computer Vision",
  acl: "Natural Language Processing",
  emnlp: "Natural Language Processing",
  naacl: "Natural Language Processing",
  rss: "Robotics",
  icra: "Robotics",
  iros: "Robotics",
  uai: "Reasoning under Uncertainty",
  kdd: "Data Mining & Information Systems",
  www: "Data Mining & Information Systems",
  icde: "Data Mining & Information Systems",
  pods: "Data Mining & Information Systems",
  sigmod: "Data Mining & Information Systems",
  vldb: "Data Mining & Information Systems",
  wsdm: "Data Mining & Information Systems",
  sigir: "Data Mining & Information Systems",
  chi: "Human-AI Interaction & Design",
  uist: "Human-AI Interaction & Design",
  cscw: "Human-AI Interaction & Design",
  recomp: "AI for Science & Discovery",
  recomb: "AI for Science & Discovery",
  ismb: "AI for Science & Discovery",
  "acm-multimedia": "Multimodal Learning",
  stoc: "Mathematical & Theoretical Foundations",
  focs: "Mathematical & Theoretical Foundations",
  soda: "Mathematical & Theoretical Foundations",
  lics: "Mathematical & Theoretical Foundations",
  ccc: "Mathematical & Theoretical Foundations",
  jmlr: "Machine Learning",
  "ieee-tpami": "Computer Vision",
  "science-robotics": "Robotics",
  "nature-machine-intelligence": "Machine Learning",
  "fields-medal": "Mathematical & Theoretical Foundations",
  "helmholtz-prize-test-of-time": "Machine Learning",
  "overton-prize": "AI for Science & Discovery",
  "iscb-fellow": "AI for Science & Discovery",
  "acl-fellow": "Natural Language Processing",
  "ims-fellow": "Mathematical & Theoretical Foundations",
  "asa-fellow": "Mathematical & Theoretical Foundations"
};

const state = {
  masterVenues: [],
  filteredVenues: [],
  profileVenueIds: new Set(),
  openreviewPapers: [],
  filteredOpenreviewPapers: [],
  conferencePublicationRuns: [],
  conferencePublicationSources: [],
  openreviewStatus: {},
  openreviewAnalytics: {},
  openreviewApiAvailable: false,
  currentOpenreviewSummary: {}
};

let openreviewInfoBound = false;

const els = {
  totalVenues: document.querySelector("#totalVenues"),
  tierOneVenues: document.querySelector("#tierOneVenues"),
  averageH5: document.querySelector("#averageH5"),
  needsVerification: document.querySelector("#needsVerification"),
  searchFilter: document.querySelector("#searchFilter"),
  fieldFilter: document.querySelector("#fieldFilter"),
  typeFilter: document.querySelector("#typeFilter"),
  tierFilter: document.querySelector("#tierFilter"),
  treemapSearchFilter: document.querySelector("#treemapSearchFilter"),
  treemapTypeFilter: document.querySelector("#treemapTypeFilter"),
  treemapTierFilter: document.querySelector("#treemapTierFilter"),
  treemapYearFilter: document.querySelector("#treemapYearFilter"),
  treemapClearFilters: document.querySelector("#treemapClearFilters"),
  treemapResultCount: document.querySelector("#treemapResultCount"),
  treemapDebugCounts: document.querySelector("#treemapDebugCounts"),
  conferenceTreemap: document.querySelector("#conferenceTreemap"),
  treemapTooltip: document.querySelector("#treemapTooltip"),
  indexIntegrity: document.querySelector("#indexIntegrity"),
  venueTableBody: document.querySelector("#venueTableBody"),
  resultCount: document.querySelector("#resultCount"),
  emptyState: document.querySelector("#emptyState"),
  openreviewVenueFilter: document.querySelector("#openreviewVenueFilter"),
  openreviewYearFilter: document.querySelector("#openreviewYearFilter"),
  openreviewAuthorFilter: document.querySelector("#openreviewAuthorFilter"),
  openreviewInstitutionFilter: document.querySelector("#openreviewInstitutionFilter"),
  openreviewThemeFilter: document.querySelector("#openreviewThemeFilter"),
  openreviewDecisionFilter: document.querySelector("#openreviewDecisionFilter"),
  openreviewStatusFilter: document.querySelector("#openreviewStatusFilter"),
  openreviewVerificationFilter: document.querySelector("#openreviewVerificationFilter"),
  openreviewRefreshSelected: document.querySelector("#openreviewRefreshSelected"),
  openreviewRefreshAll: document.querySelector("#openreviewRefreshAll"),
  openreviewSummarySource: document.querySelector("#openreviewSummarySource"),
  openreviewSummaryVenueYear: document.querySelector("#openreviewSummaryVenueYear"),
  openreviewSummaryFetchDate: document.querySelector("#openreviewSummaryFetchDate"),
  openreviewSummaryVerification: document.querySelector("#openreviewSummaryVerification"),
  openreviewPapersResultCount: document.querySelector("#openreviewPapersResultCount"),
  openreviewEmptyState: document.querySelector("#openreviewEmptyState"),
  openreviewPapersBody: document.querySelector("#openreviewPapersBody"),
  openreviewRecurringAuthorsBody: document.querySelector("#openreviewRecurringAuthorsBody"),
  openreviewTopInstitutionsBody: document.querySelector("#openreviewTopInstitutionsBody"),
  openreviewResearchThemesBody: document.querySelector("#openreviewResearchThemesBody"),
  openreviewSectorSplitBody: document.querySelector("#openreviewSectorSplitBody"),
  openreviewGeographyBody: document.querySelector("#openreviewGeographyBody"),
  openreviewInfoTooltip: document.querySelector("#openreviewInfoTooltip")
};

init();

async function init() {
  try {
    const [csv, profileData, conferencePublicationData, conferencePublicationSourceData] = await Promise.all([
      fetchText(DATA_PATHS.venues),
      fetchJson(DATA_PATHS.profiles).catch(() => ({ profiles: [] })),
      fetchJson(DATA_PATHS.conferencePublications).catch(() => ({ records: [], fetch_runs: [], analytics_by_venue_year: {} })),
      fetchJson(DATA_PATHS.conferencePublicationSources).catch(() => ({ sources: [] }))
    ]);
    state.masterVenues = parseCsv(csv).map(normalizeVenueRow);
    state.profileVenueIds = new Set((profileData.profiles || []).map((profile) => profile.venue_id));
    state.filteredVenues = state.masterVenues;
    state.openreviewPapers = normalizePaperRecords(conferencePublicationData.records || []);
    state.filteredOpenreviewPapers = state.openreviewPapers;
    state.conferencePublicationRuns = conferencePublicationData.fetch_runs || [];
    state.conferencePublicationSources = conferencePublicationSourceData.sources || [];
    state.openreviewStatus = getLatestConferenceFetchRun(state.conferencePublicationRuns);
    state.openreviewAnalytics = conferencePublicationData.analytics_by_venue_year || {};
    await hydrateConferencePublicationApiData();
    console.log("Venue map total records:", state.masterVenues.length);
    console.log("Journal records:", state.masterVenues.filter((record) => String(record.venue_type).toLowerCase().trim() === "journal").length);
    console.log("Venue type values:", [...new Set(state.masterVenues.map((record) => record.venue_type))]);
    populateFilters();
    render();
    bindFilters();
    bindOpenreviewInfoIcons();
    await refreshOpenreviewSearchData();
  } catch (error) {
    document.querySelector("main").innerHTML = `
      <div class="error">
        Dashboard data could not be loaded. Run a local web server from the project root and open
        <strong>http://localhost:8080/dashboard/</strong>.
      </div>
    `;
  }
}

async function fetchText(path) {
  const response = await fetch(withCacheBust(path));
  if (!response.ok) {
    throw new Error(`Failed to load ${path}`);
  }
  return response.text();
}

async function fetchJson(path) {
  const response = await fetch(withCacheBust(path));
  if (!response.ok) {
    throw new Error(`Failed to load ${path}`);
  }
  return response.json();
}

async function fetchApi(path, options = {}) {
  const response = await fetch(`${OPENREVIEW_API_BASE}${path}`, {
    headers: {
      Accept: "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  if (!response.ok) {
    throw new Error(`API request failed for ${path}`);
  }
  return response.json();
}

async function hydrateConferencePublicationApiData() {
  try {
    const payload = await fetchApi("/search");
    if (Array.isArray(payload.records)) {
      state.openreviewPapers = normalizePaperRecords(payload.records);
      state.filteredOpenreviewPapers = state.openreviewPapers;
      state.openreviewApiAvailable = true;
      state.openreviewStatus = normalizeOpenreviewSourceMetadata(payload.source_metadata || state.openreviewStatus);
    }
  } catch (error) {
    state.openreviewApiAvailable = false;
  }
}

function withCacheBust(path) {
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}v=${DATA_CACHE_BUST}`;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && inQuotes && next === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      row.push(value);
      value = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") {
        i += 1;
      }
      row.push(value);
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
      row = [];
      value = "";
    } else {
      value += char;
    }
  }

  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }

  const [headers, ...records] = rows;
  return records.map((record) =>
    Object.fromEntries(headers.map((header, index) => [header, record[index] ?? ""]))
  );
}

function normalizeVenueRow(venue) {
  const tier = normalizeTier(venue.tier);
  return {
    ...venue,
    venue_type: normalizeVenueType(venue.venue_type),
    field: normalizeField(venue.field || venue.field_or_discipline || venue.primary_domain, venue),
    tier,
    profile_status: normalizeProfileStatus(venue.profile_status),
    tier_description: venue.tier_description || deriveTierDescription(tier),
    tier_source: venue.tier_source || "Needs verification",
    tier_verification_status: venue.tier_verification_status || "Needs verification",
    verification_status: venue.verification_status || venue.score_status || venue.tier_verification_status || "Needs verification"
  };
}

function populateFilters() {
  resetSelect(els.fieldFilter, "All fields");
  resetSelect(els.typeFilter, "All types");
  resetSelect(els.tierFilter, "All tiers");
  resetSelect(els.treemapTypeFilter, "All");
  resetSelect(els.treemapTierFilter, "All tiers");
  resetSelect(els.treemapYearFilter, "All years");

  fillSelect(els.fieldFilter, STANDARD_FIELD_OPTIONS);
  fillSelect(els.typeFilter, ["Conference", "Journal", "Distinction"]);
  fillSelect(els.tierFilter, TIER_OPTIONS);
  // Add new distinctions in ../data/venues.csv using the same master venue schema as conferences and journals.
  fillSelect(els.treemapTypeFilter, ["Conference", "Journal", "Distinction"]);
  fillSelect(els.treemapTierFilter, TIER_OPTIONS);
  fillSelect(els.treemapYearFilter, getTreemapYearOptions());
  fillSelect(els.openreviewVenueFilter, getOpenreviewVenueOptions());
  fillSelect(els.openreviewYearFilter, getOpenreviewYearOptions());
}

function fillSelect(select, values) {
  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });
}

function resetSelect(select, defaultLabel) {
  select.innerHTML = "";
  const option = document.createElement("option");
  option.value = "";
  option.textContent = defaultLabel;
  select.appendChild(option);
}

function bindFilters() {
  [els.searchFilter, els.fieldFilter, els.typeFilter, els.tierFilter].forEach((control) => {
    control.addEventListener(control === els.searchFilter ? "input" : "change", () => {
      state.filteredVenues = state.masterVenues.filter(matchesFilters);
      render();
    });
  });

  els.treemapSearchFilter.addEventListener("input", () => {
    renderConferenceTreemap();
  });

  els.treemapTypeFilter.addEventListener("change", () => {
    if (["Journal", "Distinction"].includes(els.treemapTypeFilter.value) && els.treemapTierFilter.value === "Tier 4") {
      els.treemapTierFilter.value = "";
    }
    renderConferenceTreemap();
  });

  [els.treemapTierFilter, els.treemapYearFilter].forEach((control) => {
    control.addEventListener("change", () => {
      renderConferenceTreemap();
    });
  });

  els.treemapClearFilters.addEventListener("click", () => {
    els.treemapSearchFilter.value = "";
    els.treemapTypeFilter.value = "";
    els.treemapTierFilter.value = "";
    els.treemapYearFilter.value = "";
    renderConferenceTreemap();
  });

  [
    els.openreviewVenueFilter,
    els.openreviewYearFilter,
    els.openreviewAuthorFilter,
    els.openreviewInstitutionFilter,
    els.openreviewThemeFilter,
    els.openreviewDecisionFilter,
    els.openreviewStatusFilter,
    els.openreviewVerificationFilter
  ].forEach((control) => {
    if (!control) {
      return;
    }
    control.addEventListener(control.tagName === "INPUT" ? "input" : "change", async () => {
      if (control === els.openreviewVenueFilter) {
        await updateOpenreviewYearOptions();
      }
      await refreshOpenreviewSearchData();
    });
  });

  els.openreviewRefreshSelected?.addEventListener("click", async () => {
    await refreshOpenreviewSearchData({ forceSelectedRefresh: true });
  });

  els.openreviewRefreshAll?.addEventListener("click", async () => {
    await refreshOpenreviewSearchData({ forceAllRefresh: true });
  });
}

function matchesFilters(venue) {
  const query = String(els.searchFilter.value || "").trim().toLowerCase();
  return (
    (!query || String(venue.venue_name || "").toLowerCase().includes(query)) &&
    (!els.fieldFilter.value || venue.field === els.fieldFilter.value) &&
    (!els.typeFilter.value || venue.venue_type === els.typeFilter.value) &&
    (!els.tierFilter.value || venue.tier === els.tierFilter.value)
  );
}

function render() {
  renderKpis();
  renderConferenceTreemap();
  renderTable();
  renderIndexIntegrity();
  renderOpenreviewSummaryCards();
  renderOpenreviewSection();
}

function renderIndexIntegrity() {
  const masterCount = state.masterVenues.length;
  const displayedCount = state.filteredVenues.length;
  const filtersActive =
    Boolean(String(els.searchFilter.value || "").trim()) ||
    Boolean(els.fieldFilter.value) ||
    Boolean(els.typeFilter.value) ||
    Boolean(els.tierFilter.value);

  if (filtersActive) {
    els.indexIntegrity.textContent = `Showing ${displayedCount} of ${masterCount} venues. Filters are active.`;
    return;
  }

  const status = masterCount === displayedCount ? "Integrity check: OK." : "Integrity check: Check required.";
  els.indexIntegrity.textContent = `Showing ${displayedCount} of ${masterCount} venues. ${status}`;
}

function renderKpis() {
  const h5Values = state.masterVenues
    .map((venue) => Number(venue.google_scholar_h5_index))
    .filter(Number.isFinite);

  els.totalVenues.textContent = state.masterVenues.length;
  els.tierOneVenues.textContent = state.masterVenues.filter((venue) => venue.tier === "Tier 1").length;
  els.averageH5.textContent = h5Values.length
    ? Math.round(h5Values.reduce((sum, value) => sum + value, 0) / h5Values.length).toLocaleString()
    : "Needs verification";
  els.needsVerification.textContent = state.masterVenues.filter(hasNeedsVerification).length;
}

function hasNeedsVerification(venue) {
  return Object.values(venue).some((value) => String(value).toLowerCase().includes("needs verification"));
}

function renderTable() {
  els.venueTableBody.innerHTML = "";
  const totalRows = state.filteredVenues.length;
  els.resultCount.textContent = `${totalRows} venue${totalRows === 1 ? "" : "s"}`;
  els.emptyState.hidden = state.filteredVenues.length > 0;

  state.filteredVenues.forEach((venue) => {
    const hasProfile = state.profileVenueIds.has(venue.venue_id);
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>${renderVenueName(venue, hasProfile)}</td>
      <td>${escapeHtml(hasProfile ? venue.profile_status : "Not started")}</td>
      <td>${escapeHtml(venue.venue_type)}</td>
      <td>${formatTextField(venue.field)}</td>
      <td>${formatNumber(venue.google_scholar_h5_index)}</td>
      <td>${formatTextField(venue.acceptance_rate_2025 || venue.main_track_acceptance_rate_2024)}</td>
      <td><span class="pill tier">${escapeHtml(venue.tier || "Needs classification")}</span></td>
      <td>${formatScore(venue.overall_venue_relevance_score)}</td>
      <td>${formatTextField(venue.last_reviewed)}</td>
    `;
    els.venueTableBody.appendChild(row);
  });
}

function renderConferenceTreemap() {
  const debugStats = getTreemapDebugStats();
  const rows = debugStats.finalRows;
  console.log("Venue map total records:", debugStats.totalRecords);
  console.log("Journal records:", debugStats.journalRecords);
  console.log("Distinction records:", debugStats.distinctionRecords);
  console.log("Venue type values:", debugStats.venueTypeValues);
  console.log("Records after Venue Type filter:", debugStats.afterTypeFilter);
  console.log("Records after all filters:", debugStats.afterAllFilters);
  if (els.treemapDebugCounts) {
    els.treemapDebugCounts.textContent = `Total records before filter: ${debugStats.totalRecords}. Records after Venue Type filter: ${debugStats.afterTypeFilter}. Records after all filters: ${debugStats.afterAllFilters}. Journal records available: ${debugStats.journalRecords}. Distinction records available: ${debugStats.distinctionRecords}.`;
  }
  els.treemapResultCount.textContent = getTreemapResultLabel(rows.length);

  if (!rows.length) {
    els.conferenceTreemap.innerHTML = '<p class="empty-state">No matching records found.</p>';
    return;
  }

  const tiles = rows
    .sort(compareTreemapVenues)
    .map((row) => {
      const { venue, metrics, matchContext } = row;
      const hasProfile = state.profileVenueIds.has(venue.venue_id);
      const metricWeight = getTreemapWeight(venue, metrics);
      const variant = getTreemapVariantFromWeight(metricWeight);
      const elementTag = hasProfile ? "a" : "div";
      const href = hasProfile ? ` href="venue.html?id=${encodeURIComponent(venue.venue_id)}"` : "";
      const profileStatus = hasProfile ? normalizeProfileStatus(venue.profile_status) : "Not started";
      const verificationStatus = getVenueVerificationStatus(venue);
      const acceptanceRate = getAcceptanceRateDisplay(venue);
      const h5Index = getDisplayValue(venue.google_scholar_h5_index);
      const h5Median = getDisplayValue(venue.google_scholar_h5_median);
      const impactFactor = getDisplayValue(venue.impact_factor);
      const fiveYearImpactFactor = getDisplayValue(venue.five_year_impact_factor);
      const sjr = getDisplayValue(venue.sjr);
      const journalHIndex = getDisplayValue(venue.journal_h_index);
      const field = getTreemapFieldCategoryLabel(venue);
      const venueType = getTreemapVenueTypeLabel(venue.venue_type);
      const yearDisplay = metrics.yearDisplay;
      const paperCount = metrics.paperCountDisplay;
      const publicationMetadata = getConferencePublicationMetadata(venue);
      const tooltipPayload = escapeHtml(JSON.stringify({
        venueName: venue.venue_name,
        venueType,
        tier: venue.tier || "Needs classification",
        tierDescription: venue.tier_description || deriveTierDescription(venue.tier),
        yearDisplay,
        paperCount,
        field,
        h5Index,
        h5Median,
        acceptanceRate,
        impactFactor,
        fiveYearImpactFactor,
        sjr,
        journalHIndex,
        category: getDisplayValue(venue.category),
        region: getDisplayValue(venue.region),
        awardingBody: getDisplayValue(venue.awarding_body),
        publicationSource: publicationMetadata.source,
        publicationVenueYear: publicationMetadata.venueYear,
        publicationGroupId: publicationMetadata.groupId,
        publicationFetchDate: publicationMetadata.fetchDate,
        publicationFieldsAvailable: publicationMetadata.fieldsAvailable,
        publicationFieldsMissing: publicationMetadata.fieldsMissing,
        publicationVerificationStatus: publicationMetadata.verificationStatus,
        topMatchedAuthor: matchContext.topMatchedAuthor,
        topMatchedPaperTitle: matchContext.topMatchedPaperTitle,
        profileStatus,
        verificationStatus
      }));
      return `
        <${elementTag}
          class="treemap-tile ${variant}"
          data-tier="${escapeHtml(escapeSlug(venue.tier || "Needs classification"))}"
          data-tooltip="${tooltipPayload}"${href}
        >
          <span class="treemap-tile-name">${escapeHtml(venue.venue_name)}</span>
          <span class="treemap-tile-meta">${escapeHtml(`${venueType} | ${venue.tier || "Needs classification"}`)}</span>
        </${elementTag}>
      `;
    })
    .join("");

  els.conferenceTreemap.innerHTML = `
    <div class="treemap-summary">
      <span>${rows.length} venue${rows.length === 1 ? "" : "s"}</span>
      <span>${buildTreemapSummaryLabel()}</span>
    </div>
    <div class="treemap-unified-grid">${tiles}</div>
  `;

  bindTreemapTooltips();
}

function normalizePaperRecords(records) {
  return records.map((record) => ({
    ...record,
    authors: normalizeList(record.authors),
    affiliations: normalizeList(record.affiliations),
    keywords: normalizeList(record.keywords),
    subject_areas: normalizeList(record.subject_areas),
    venue: record.venue || "Needs verification",
    year: String(record.year || "Needs verification"),
    verification_status: record.verification_status || "Needs verification"
  }));
}

function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.length ? value : ["Needs verification"];
  }
  if (!value || value === "Needs verification") {
    return ["Needs verification"];
  }
  return String(value)
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getOpenreviewVenueOptions() {
  return Array.from(new Set([
    ...state.openreviewPapers.map((record) => record.venue),
    state.openreviewStatus.venue
  ].filter(Boolean))).sort();
}

function getOpenreviewYearOptions() {
  return Array.from(new Set([
    ...state.openreviewPapers.map((record) => String(record.year)),
    state.openreviewStatus.year ? String(state.openreviewStatus.year) : ""
  ].filter(Boolean))).sort((left, right) => Number(right) - Number(left));
}

async function updateOpenreviewYearOptions() {
  const current = els.openreviewYearFilter.value;
  resetSelect(els.openreviewYearFilter, "All years");
  if (!els.openreviewVenueFilter.value) {
    fillSelect(els.openreviewYearFilter, getOpenreviewYearOptions());
    els.openreviewYearFilter.value = current;
    return;
  }

  if (state.openreviewApiAvailable) {
    try {
      const payload = await fetchApi(`/years?venue=${encodeURIComponent(els.openreviewVenueFilter.value)}`);
      fillSelect(els.openreviewYearFilter, (payload.years || []).map((value) => String(value)).sort((left, right) => Number(right) - Number(left)));
      if (current && Array.from(els.openreviewYearFilter.options).some((option) => option.value === current)) {
        els.openreviewYearFilter.value = current;
      }
      return;
    } catch (error) {
      state.openreviewApiAvailable = false;
    }
  }

  const years = Array.from(new Set(
    state.openreviewPapers
      .filter((record) => record.venue === els.openreviewVenueFilter.value)
      .map((record) => String(record.year))
  )).sort((left, right) => Number(right) - Number(left));
  fillSelect(els.openreviewYearFilter, years);
  if (current && Array.from(els.openreviewYearFilter.options).some((option) => option.value === current)) {
    els.openreviewYearFilter.value = current;
  }
}

function normalizeOpenreviewSourceMetadata(metadata = {}) {
  return {
    venue: metadata.venue || state.openreviewStatus.venue || "",
    year: metadata.year || state.openreviewStatus.year || "",
    group_id: metadata.group_id || state.openreviewStatus.group_id || "Needs verification",
    last_fetch_date: metadata.fetch_date || state.openreviewStatus.last_fetch_date || "",
    fields_retrieved: Array.isArray(metadata.fields_available) ? metadata.fields_available : (state.openreviewStatus.fields_retrieved || []),
    fields_missing: Array.isArray(metadata.fields_missing) ? metadata.fields_missing : (state.openreviewStatus.fields_missing || []),
    verification_status: metadata.verification_status || state.openreviewStatus.verification_status || "Needs verification",
    api_endpoint: OPENREVIEW_API_BASE,
    publication_data_status: metadata.publication_data_status || state.openreviewStatus.fetch_status || "Needs verification"
  };
}

async function refreshOpenreviewSearchData({ forceSelectedRefresh = false, forceAllRefresh = false } = {}) {
  const selectedVenue = els.openreviewVenueFilter.value;
  const selectedYear = els.openreviewYearFilter.value;

  try {
    if (state.openreviewApiAvailable && forceAllRefresh) {
      await fetchApi("/refresh-all", { method: "POST" });
    } else if (state.openreviewApiAvailable && forceSelectedRefresh && selectedVenue && selectedYear) {
      await fetchApi(`/refresh?venue=${encodeURIComponent(selectedVenue)}&year=${encodeURIComponent(selectedYear)}`, { method: "POST" });
    }

    if (state.openreviewApiAvailable) {
      const params = new URLSearchParams();
      if (selectedVenue) params.set("venue", selectedVenue);
      if (selectedYear) params.set("year", selectedYear);
      if (els.openreviewAuthorFilter.value) params.set("author", els.openreviewAuthorFilter.value);
      if (els.openreviewInstitutionFilter.value) params.set("institution", els.openreviewInstitutionFilter.value);
      if (els.openreviewThemeFilter.value) params.set("topic", els.openreviewThemeFilter.value);
      if (els.openreviewDecisionFilter.value) params.set("decision", els.openreviewDecisionFilter.value);
      if (els.openreviewStatusFilter.value) params.set("status", els.openreviewStatusFilter.value);
      const payload = await fetchApi(`/search?${params.toString()}`);
      state.openreviewPapers = selectedVenue || selectedYear || els.openreviewAuthorFilter.value || els.openreviewInstitutionFilter.value || els.openreviewThemeFilter.value || els.openreviewDecisionFilter.value || els.openreviewStatusFilter.value
        ? state.openreviewPapers
        : normalizePaperRecords(payload.records || []);
      state.filteredOpenreviewPapers = normalizePaperRecords(payload.records || []);
      state.openreviewStatus = normalizeOpenreviewSourceMetadata(payload.source_metadata || {});
      if (selectedVenue && selectedYear) {
        const summaryPayload = await fetchApi(`/summary?venue=${encodeURIComponent(selectedVenue)}&year=${encodeURIComponent(selectedYear)}`);
        state.currentOpenreviewSummary = summaryPayload.summary || {};
        state.openreviewStatus = normalizeOpenreviewSourceMetadata(summaryPayload.source_metadata || payload.source_metadata || {});
      } else {
        state.currentOpenreviewSummary = {};
      }
      renderOpenreviewSummaryCards();
      renderOpenreviewSection();
      bindOpenreviewInfoIcons();
      return;
    }
  } catch (error) {
    state.openreviewApiAvailable = false;
  }

  state.filteredOpenreviewPapers = state.openreviewPapers.filter((record) => matchesOpenreviewFilters(record));
  state.currentOpenreviewSummary = {};
  renderOpenreviewSummaryCards();
  renderOpenreviewSection();
  bindOpenreviewInfoIcons();
}

function getTreemapYearOptions() {
  return getOpenreviewYearOptions();
}

function getFilteredTreemapVenues() {
  const query = String(els.treemapSearchFilter.value || "").trim().toLowerCase();
  const typeFilter = els.treemapTypeFilter.value;
  const tierFilter = els.treemapTierFilter.value;
  const yearFilter = els.treemapYearFilter.value;

  return getUniqueTreemapVenues()
    .map((venue) => {
      const venuePapers = getVenueOpenreviewRecords(venue, yearFilter);
      const searchContext = buildTreemapSearchContext(venue, venuePapers);
      const metrics = buildTreemapMetrics(venue, venuePapers, yearFilter);
      const matchContext = buildTreemapMatchContext(venuePapers, query);
      return { venue, venuePapers, searchContext, metrics, matchContext };
    })
    .filter((row) => {
      const typeMatch = !typeFilter || getTreemapVenueTypeLabel(row.venue.venue_type) === typeFilter;
      const tierMatch = !tierFilter || row.venue.tier === tierFilter;
      const yearMatch = !yearFilter || row.venuePapers.length > 0 || !hasAnyOpenreviewRecords(row.venue);
      const searchMatch = !query || row.searchContext.includes(query);
      return typeMatch && tierMatch && yearMatch && searchMatch;
    });
}

function getTreemapDebugStats() {
  const query = String(els.treemapSearchFilter.value || "").trim().toLowerCase();
  const typeFilter = els.treemapTypeFilter.value;
  const tierFilter = els.treemapTierFilter.value;
  const yearFilter = els.treemapYearFilter.value;
  const baseRows = getUniqueTreemapVenues().map((venue) => {
    const venuePapers = getVenueOpenreviewRecords(venue, yearFilter);
    const searchContext = buildTreemapSearchContext(venue, venuePapers);
    const metrics = buildTreemapMetrics(venue, venuePapers, yearFilter);
    const matchContext = buildTreemapMatchContext(venuePapers, query);
    return { venue, venuePapers, searchContext, metrics, matchContext };
  });

  const afterTypeRows = baseRows.filter((row) => {
    if (!typeFilter) {
      return true;
    }
    return String(getTreemapVenueTypeLabel(row.venue.venue_type)).toLowerCase().trim() === String(typeFilter).toLowerCase().trim();
  });

  const finalRows = afterTypeRows.filter((row) => {
    const tierMatch = !tierFilter || row.venue.tier === tierFilter;
    const yearMatch = !yearFilter || row.venuePapers.length > 0 || !hasAnyOpenreviewRecords(row.venue);
    const searchMatch = !query || row.searchContext.includes(query);
    return tierMatch && yearMatch && searchMatch;
  });

  return {
    totalRecords: baseRows.length,
    journalRecords: baseRows.filter((row) => String(getTreemapVenueTypeLabel(row.venue.venue_type)).toLowerCase().trim() === "journal").length,
    distinctionRecords: baseRows.filter((row) => String(getTreemapVenueTypeLabel(row.venue.venue_type)).toLowerCase().trim() === "distinction").length,
    venueTypeValues: [...new Set(baseRows.map((row) => getTreemapVenueTypeLabel(row.venue.venue_type)))],
    afterTypeFilter: afterTypeRows.length,
    afterAllFilters: finalRows.length,
    finalRows
  };
}

function getVenueOpenreviewRecords(venue, yearFilter = "") {
  const venueName = String(venue.venue_name || "").trim().toLowerCase();
  const venueId = String(venue.venue_id || "").trim().toLowerCase();
  return state.openreviewPapers.filter((record) => {
    const recordVenue = String(record.venue || "").trim().toLowerCase();
    const venueMatch = recordVenue === venueName || recordVenue === venueId;
    const yearMatch = !yearFilter || String(record.year) === String(yearFilter);
    return venueMatch && yearMatch;
  });
}

function hasAnyOpenreviewRecords(venue) {
  const venueName = String(venue.venue_name || "").trim().toLowerCase();
  const venueId = String(venue.venue_id || "").trim().toLowerCase();
  return state.openreviewPapers.some((record) => {
    const recordVenue = String(record.venue || "").trim().toLowerCase();
    return recordVenue === venueName || recordVenue === venueId;
  });
}

function buildTreemapSearchContext(venue, venuePapers) {
  const parts = [
    venue.venue_name,
    venue.venue_id,
    venue.tier,
    venue.tier_description,
    getTreemapVenueTypeLabel(venue.venue_type),
    venue.field,
    venue.category,
    venue.field_or_discipline,
    venue.region,
    venue.awarding_body,
    venue.primary_domain,
    venue.last_reviewed,
    venue.weekly_update_notes
  ];

  venuePapers.forEach((record) => {
    parts.push(
      record.title,
      record.year,
      joinList(record.authors),
      joinList(record.affiliations),
      joinList(record.keywords),
      joinList(record.subject_areas),
      record.abstract
    );
  });

  return parts
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function buildTreemapMetrics(venue, venuePapers, yearFilter) {
  const paperCount = venuePapers.length;
  return {
    paperCount,
    paperCountDisplay: paperCount > 0 ? String(paperCount) : "Needs verification",
    yearDisplay: yearFilter || getPrimaryTreemapYear(venuePapers) || "Needs verification"
  };
}

function getPrimaryTreemapYear(venuePapers) {
  if (!venuePapers.length) {
    return "";
  }
  const counts = new Map();
  venuePapers.forEach((record) => {
    const year = String(record.year || "").trim();
    if (year) {
      counts.set(year, (counts.get(year) || 0) + 1);
    }
  });
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

function buildTreemapMatchContext(venuePapers, query) {
  const defaultContext = {
    topMatchedAuthor: query ? "Needs verification" : "No data yet",
    topMatchedPaperTitle: query ? "Needs verification" : "No data yet"
  };
  if (!query || !venuePapers.length) {
    return defaultContext;
  }

  for (const record of venuePapers) {
    const matchedAuthor = record.authors.find((author) => String(author).toLowerCase().includes(query) && author !== "Needs verification");
    if (matchedAuthor) {
      return {
        topMatchedAuthor: matchedAuthor,
        topMatchedPaperTitle: record.title || "Needs verification"
      };
    }
  }

  for (const record of venuePapers) {
    if (String(record.title || "").toLowerCase().includes(query)) {
      return {
        topMatchedAuthor: joinList(record.authors),
        topMatchedPaperTitle: record.title || "Needs verification"
      };
    }
  }

  return defaultContext;
}

function getTreemapVenueTypeLabel(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "conferences" || normalized === "conference") {
    return "Conference";
  }
  if (normalized === "journals" || normalized === "journal") {
    return "Journal";
  }
  if (normalized === "distinction" || normalized === "distinctions") {
    return "Distinction";
  }
  if (
    normalized === "fellowship/awards" ||
    normalized === "fellowship / awards" ||
    normalized === "fellowships/awards" ||
    normalized === "fellowships / awards" ||
    normalized === "award" ||
    normalized === "awards" ||
    normalized === "fellowship" ||
    normalized === "fellowships"
  ) {
    return "Fellowship/Awards";
  }
  return normalized ? String(value).trim() : "Needs verification";
}

function buildTreemapSummaryLabel() {
  const type = els.treemapTypeFilter.value || "All venue types";
  const tier = els.treemapTierFilter.value || "All tiers";
  const year = els.treemapYearFilter.value || "All years";
  return `${type} | ${tier} | ${year}`;
}

function getTreemapResultLabel(count) {
  if (els.treemapTypeFilter.value === "Journal") {
    return `Showing ${count} journal venue${count === 1 ? "" : "s"}`;
  }
  if (els.treemapTypeFilter.value === "Conference") {
    return `Showing ${count} conference venue${count === 1 ? "" : "s"}`;
  }
  if (els.treemapTypeFilter.value === "Distinction") {
    return `Showing ${count} distinction${count === 1 ? "" : "s"}`;
  }
  return `Showing ${count} record${count === 1 ? "" : "s"}`;
}

function getLatestConferenceFetchRun(runs) {
  if (!Array.isArray(runs) || !runs.length) {
    return {};
  }
  return [...runs].sort((left, right) => {
    const leftDate = String(left.last_fetch_date || "");
    const rightDate = String(right.last_fetch_date || "");
    return rightDate.localeCompare(leftDate);
  })[0];
}

function getConferencePublicationSourceEntry(venue) {
  return state.conferencePublicationSources.find((entry) => String(entry.venue_id || "").toLowerCase() === String(venue.venue_id || "").toLowerCase())
    || null;
}

function getConferencePublicationFetchRun(venue) {
  const matches = state.conferencePublicationRuns.filter((run) => String(run.venue || "").toLowerCase() === String(venue.venue_name || "").toLowerCase());
  if (!matches.length) {
    return null;
  }
  return matches.sort((left, right) => String(right.last_fetch_date || "").localeCompare(String(left.last_fetch_date || "")))[0];
}

function getConferencePublicationMetadata(venue) {
  if (getTreemapVenueTypeLabel(venue.venue_type) !== "Conference") {
    return {
      source: getDisplayValue(venue.primary_publication_source || "Curated local data"),
      venueYear: "No data yet",
      groupId: "No data yet",
      fetchDate: "No data yet",
      fieldsAvailable: "No data yet",
      fieldsMissing: "No data yet",
      verificationStatus: getVenueVerificationStatus(venue)
    };
  }

  const sourceEntry = getConferencePublicationSourceEntry(venue);
  const fetchRun = getConferencePublicationFetchRun(venue);
  return {
    source: getDisplayValue(sourceEntry?.primary_publication_source || venue.primary_publication_source || "Needs verification"),
    venueYear: fetchRun ? `${fetchRun.venue || venue.venue_name} ${fetchRun.year || "Needs verification"}` : `${venue.venue_name} Needs verification`,
    groupId: getDisplayValue(fetchRun?.selected_group_id || sourceEntry?.openreview_group_id || venue.openreview_group_id || "Needs verification"),
    fetchDate: getDisplayValue(fetchRun?.last_fetch_date || venue.last_publication_fetch_date || "Needs verification"),
    fieldsAvailable: Array.isArray(fetchRun?.fields_retrieved) && fetchRun.fields_retrieved.length
      ? fetchRun.fields_retrieved.join(", ")
      : "Needs verification",
    fieldsMissing: Array.isArray(fetchRun?.fields_missing) && fetchRun.fields_missing.length
      ? fetchRun.fields_missing.join(", ")
      : "Needs verification",
    verificationStatus: getDisplayValue(fetchRun?.verification_status || sourceEntry?.verification_status || venue.publication_data_status || "Needs verification")
  };
}

function matchesOpenreviewFilters(record) {
  const venueMatch = !els.openreviewVenueFilter.value || record.venue === els.openreviewVenueFilter.value;
  const yearMatch = !els.openreviewYearFilter.value || String(record.year) === String(els.openreviewYearFilter.value);
  const authorQuery = String(els.openreviewAuthorFilter.value || "").trim().toLowerCase();
  const institutionQuery = String(els.openreviewInstitutionFilter.value || "").trim().toLowerCase();
  const themeQuery = String(els.openreviewThemeFilter.value || "").trim().toLowerCase();
  const decisionMatch = !els.openreviewDecisionFilter.value || String(record.decision || "").toLowerCase().includes(String(els.openreviewDecisionFilter.value).toLowerCase());
  const statusMatch = !els.openreviewStatusFilter.value || String(record.status || "").toLowerCase().includes(String(els.openreviewStatusFilter.value).toLowerCase());
  const verificationMatch = !els.openreviewVerificationFilter.value || record.verification_status === els.openreviewVerificationFilter.value;

  const authorMatch = !authorQuery || record.authors.some((author) => String(author).toLowerCase().includes(authorQuery));
  const institutionMatch = !institutionQuery || record.affiliations.some((affiliation) => String(affiliation).toLowerCase().includes(institutionQuery));
  const themeMatch =
    !themeQuery ||
    record.keywords.some((keyword) => String(keyword).toLowerCase().includes(themeQuery)) ||
    record.subject_areas.some((area) => String(area).toLowerCase().includes(themeQuery)) ||
    String(record.title || "").toLowerCase().includes(themeQuery) ||
    String(record.abstract || "").toLowerCase().includes(themeQuery);

  return venueMatch && yearMatch && authorMatch && institutionMatch && themeMatch && decisionMatch && statusMatch && verificationMatch;
}

function renderOpenreviewSummaryCards() {
  const venue = els.openreviewVenueFilter.value || state.openreviewStatus.venue || "All supported conferences";
  const year = els.openreviewYearFilter.value || state.openreviewStatus.year || "All years";
  const source = state.openreviewApiAvailable ? "OpenReview API + cache" : "Cached conference export";
  const verification = state.openreviewStatus.verification_status || "Needs verification";
  const fetchDate = state.openreviewStatus.last_fetch_date || "Needs verification";

  els.openreviewSummarySource.textContent = source;
  els.openreviewSummaryVenueYear.textContent = `${venue} | ${year}`;
  els.openreviewSummaryFetchDate.textContent = formatDateValue(fetchDate);
  els.openreviewSummaryVerification.textContent = verification;
}

function renderOpenreviewSection() {
  renderOpenreviewPapers();
  renderOpenreviewRecurringAuthors();
  renderOpenreviewTopInstitutions();
  renderOpenreviewResearchThemes();
  renderOpenreviewSectorSplit();
  renderOpenreviewGeography();
}

function renderOpenreviewPapers() {
  const rows = state.filteredOpenreviewPapers;
  els.openreviewPapersResultCount.textContent = `${rows.length} paper row${rows.length === 1 ? "" : "s"}`;
  els.openreviewEmptyState.hidden = rows.length > 0;
  els.openreviewPapersBody.innerHTML = rows.length
    ? rows
        .map((record) => `
          <tr>
            <td>${escapeHtml(record.venue)}</td>
            <td>${escapeHtml(record.year)}</td>
            <td>${escapeHtml(record.title || "Needs verification")}</td>
            <td>${escapeHtml(joinList(record.authors))}</td>
            <td>${escapeHtml(joinList(record.affiliations))}</td>
            <td>${escapeHtml(record.abstract || "Needs verification")}</td>
            <td>${escapeHtml(joinList([...record.keywords, ...record.subject_areas]))}</td>
            <td>${escapeHtml(record.decision || "Needs verification")}</td>
            <td>${escapeHtml(record.status || "Needs verification")}</td>
            <td>${escapeHtml(record.verification_status || "Needs verification")}</td>
            <td>${renderLink(record.openreview_url)}</td>
          </tr>
        `)
        .join("")
    : renderNoDataRow(11, "No data yet");
}

function renderOpenreviewRecurringAuthors() {
  const counts = new Map();
  state.filteredOpenreviewPapers.forEach((record) => {
    record.authors.forEach((author) => {
      if (author && author !== "Needs verification") {
        counts.set(author, (counts.get(author) || 0) + 1);
      }
    });
  });

  const rows = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20);
  els.openreviewRecurringAuthorsBody.innerHTML = rows.length
    ? rows.map(([author, count]) => `
        <tr>
          <td>${escapeHtml(author)}</td>
          <td>${escapeHtml(formatValue(count))}</td>
          <td>${escapeHtml(getOpenreviewVerificationSummary())}</td>
        </tr>
      `).join("")
    : renderNoDataRow(3, "No data yet");
}

function renderOpenreviewTopInstitutions() {
  const counts = new Map();
  state.filteredOpenreviewPapers.forEach((record) => {
    record.affiliations.forEach((affiliation) => {
      if (affiliation && affiliation !== "Needs verification") {
        counts.set(affiliation, (counts.get(affiliation) || 0) + 1);
      }
    });
  });

  const rows = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20);
  els.openreviewTopInstitutionsBody.innerHTML = rows.length
    ? rows.map(([institution, count]) => `
        <tr>
          <td>${escapeHtml(institution)}</td>
          <td>${escapeHtml(formatValue(count))}</td>
          <td>${escapeHtml(getOpenreviewVerificationSummary())}</td>
        </tr>
      `).join("")
    : renderNoDataRow(3, "Needs verification");
}

function renderOpenreviewResearchThemes() {
  const counts = new Map();
  state.filteredOpenreviewPapers.forEach((record) => {
    collectThemes(record).forEach((theme) => {
      counts.set(theme, (counts.get(theme) || 0) + 1);
    });
  });

  const rows = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 20);
  els.openreviewResearchThemesBody.innerHTML = rows.length
    ? rows.map(([theme, count]) => `
        <tr>
          <td>${escapeHtml(theme)}</td>
          <td>${escapeHtml(formatValue(count))}</td>
          <td>${escapeHtml(getOpenreviewVerificationSummary())}</td>
        </tr>
      `).join("")
    : renderNoDataRow(3, "No data yet");
}

function renderOpenreviewSectorSplit() {
  const affiliations = [];
  state.filteredOpenreviewPapers.forEach((record) => {
    record.affiliations.forEach((affiliation) => {
      if (affiliation && affiliation !== "Needs verification") {
        affiliations.push(affiliation);
      }
    });
  });

  if (!affiliations.length) {
    els.openreviewSectorSplitBody.innerHTML = renderNoDataRow(3, "Needs verification");
    return;
  }

  const counts = { "Academia": 0, "Industry": 0, "Research institute / nonprofit": 0, "Needs verification": 0 };
  affiliations.forEach((affiliation) => {
    counts[classifyInstitution(affiliation)] += 1;
  });

  els.openreviewSectorSplitBody.innerHTML = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .map(([category, count]) => `
      <tr>
        <td>${escapeHtml(category)}</td>
        <td>${escapeHtml(formatValue(count))}</td>
        <td>Needs verification</td>
      </tr>
    `)
    .join("");
}

function renderOpenreviewGeography() {
  const rows = state.currentOpenreviewSummary?.geographic_distribution || [];
  els.openreviewGeographyBody.innerHTML = rows.length
    ? rows.map((row) => `
        <tr>
          <td>${escapeHtml(row.location || "Needs verification")}</td>
          <td>${escapeHtml(formatValue(row.paper_count))}</td>
          <td>${escapeHtml(row.verification_status || "Needs verification")}</td>
        </tr>
      `).join("")
    : renderNoDataRow(3, "Needs verification");
}

function getOpenreviewVerificationSummary() {
  return els.openreviewVerificationFilter.value || state.openreviewStatus.verification_status || "Needs verification";
}

function formatNumber(value) {
  const number = Number(value);
  if (Number.isFinite(number)) {
    return number.toLocaleString();
  }
  if (!value || String(value).trim() === "") {
    return "No data yet";
  }
  if (String(value).toLowerCase().includes("needs verification")) {
    return "Needs verification";
  }
  return escapeHtml(value);
}

function formatScore(value) {
  if (!value || String(value).trim() === "") {
    return "No data yet";
  }
  if (String(value).toLowerCase().includes("needs verification")) {
    return "Needs verification";
  }
  return escapeHtml(value);
}

function formatTextField(value) {
  if (!value || String(value).trim() === "") {
    return "No data yet";
  }
  if (String(value).toLowerCase().includes("needs verification")) {
    return "Needs verification";
  }
  return escapeHtml(value);
}

function normalizeVenueType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "conference" || normalized === "conferences") {
    return "Conference";
  }
  if (normalized === "journal" || normalized === "journals") {
    return "Journal";
  }
  if (normalized === "distinction" || normalized === "distinctions") {
    return "Distinction";
  }
  if (normalized === "workshop" || normalized === "workshops") {
    return "Workshops";
  }
  if (normalized === "symposium" || normalized === "symposia") {
    return "Symposium";
  }
  if (
    normalized === "fellowship/awards" ||
    normalized === "fellowship / awards" ||
    normalized === "fellowships/awards" ||
    normalized === "fellowships / awards" ||
    normalized === "award" ||
    normalized === "awards" ||
    normalized === "fellowship" ||
    normalized === "fellowships"
  ) {
    return "Fellowship/Awards";
  }
  return value || "Needs verification";
}

function normalizeField(value, venue = {}) {
  const override = VENUE_FIELD_OVERRIDES[String(venue.venue_id || "").trim().toLowerCase()];
  if (override) {
    return override;
  }

  const raw = String(value || "").trim();
  if (!raw || raw.toLowerCase().includes("needs verification")) {
    return "Needs classification";
  }

  if (STANDARD_FIELD_OPTIONS.includes(raw)) {
    return raw;
  }

  const normalized = raw.toLowerCase();

  // Mapping helper:
  // NLP -> Natural Language Processing
  // CV -> Computer Vision
  // HCI -> Human-AI Interaction & Design
  // IR / Search / Retrieval -> Data Mining & Information Systems
  // LLMs / Foundation Models -> Foundation Models & Large-Scale AI
  // Safety / Alignment -> AI Safety & Alignment
  // Responsible AI / Governance / Ethics -> Ethics, Governance & Responsible AI
  // Theory / Optimization / Statistics -> Mathematical & Theoretical Foundations
  // Agents -> AI Agents & Autonomous Systems
  // Speech / Audio -> Speech & Audio Processing
  // Game Theory / Economics -> Game Theory & Computational Economics
  if (normalized === "nlp" || normalized.includes("natural language processing")) {
    return "Natural Language Processing";
  }
  if (normalized === "cv" || normalized.includes("computer vision")) {
    return "Computer Vision";
  }
  if (normalized.includes("robotics")) {
    return "Robotics";
  }
  if (normalized.includes("multimodal")) {
    return "Multimodal Learning";
  }
  if (normalized.includes("responsible ai") || normalized.includes("governance") || normalized.includes("ethic")) {
    return "Ethics, Governance & Responsible AI";
  }
  if (
    normalized.includes("theory") ||
    normalized.includes("optimization") ||
    normalized.includes("statistics") ||
    normalized.includes("mathematics") ||
    normalized.includes("probability")
  ) {
    return "Mathematical & Theoretical Foundations";
  }
  if (
    normalized.includes("ir") ||
    normalized.includes("information systems") ||
    normalized.includes("search") ||
    normalized.includes("retrieval") ||
    normalized.includes("data mining") ||
    normalized.includes("database")
  ) {
    return "Data Mining & Information Systems";
  }
  if (
    normalized.includes("foundation model") ||
    normalized.includes("large-scale ai") ||
    normalized.includes("llm") ||
    normalized.includes("large language model")
  ) {
    return "Foundation Models & Large-Scale AI";
  }
  if (normalized === "hci" || normalized.includes("human-ai interaction") || normalized.includes("interaction") || normalized.includes("design")) {
    return "Human-AI Interaction & Design";
  }
  if (normalized.includes("multi-agent")) {
    return "Multi-Agent Systems";
  }
  if (normalized.includes("safety") || normalized.includes("alignment")) {
    return "AI Safety & Alignment";
  }
  if (normalized.includes("knowledge representation") || normalized.includes("reasoning")) {
    return "Knowledge Representation & Reasoning";
  }
  if (normalized.includes("agent") || normalized.includes("autonomous")) {
    return "AI Agents & Autonomous Systems";
  }
  if (normalized.includes("uncertainty")) {
    return "Reasoning under Uncertainty";
  }
  if (normalized.includes("speech") || normalized.includes("audio")) {
    return "Speech & Audio Processing";
  }
  if (normalized.includes("game theory") || normalized.includes("economics")) {
    return "Game Theory & Computational Economics";
  }
  if (normalized.includes("machine learning") || normalized.includes("artificial intelligence")) {
    return "Machine Learning";
  }
  if (
    normalized.includes("science discovery") ||
    normalized.includes("ai for science") ||
    normalized.includes("computational biology")
  ) {
    return "AI for Science & Discovery";
  }
  return "Needs classification";
}

function normalizeProfileStatus(value) {
  if (!value || String(value).trim() === "") {
    return "Not started";
  }
  return String(value).trim();
}

function getUniqueTreemapVenues() {
  const seen = new Set();
  return state.masterVenues.filter((venue) => {
    const key = String(venue.venue_id || venue.venue_name || "").toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function renderVenueName(venue, hasProfile) {
  const safeName = escapeHtml(venue.venue_name);
  if (!hasProfile) {
    return `<span>${safeName}</span>`;
  }
  return `<a class="venue-link" href="venue.html?id=${encodeURIComponent(venue.venue_id)}">${safeName}</a>`;
}

function normalizeTier(value) {
  const clean = String(value || "").trim();
  return TIER_OPTIONS.includes(clean) ? clean : "Needs classification";
}

function deriveTierDescription(tier) {
  const descriptions = {
    "Tier 1": "Top flagship conferences",
    "Tier 2": "High-impact and visibility conferences",
    "Tier 3": "Strong specialized conferences",
    "Tier 4": "Emerging / narrower specialized conferences"
  };
  return descriptions[tier] || "Needs classification";
}

function compareTreemapVenues(left, right) {
  const leftVenue = left.venue || left;
  const rightVenue = right.venue || right;
  const tierOrder = ["Tier 1", "Tier 2", "Tier 3", "Tier 4", "Needs classification"];
  const leftTierIndex = Math.max(tierOrder.indexOf(leftVenue.tier), 0);
  const rightTierIndex = Math.max(tierOrder.indexOf(rightVenue.tier), 0);
  if (leftTierIndex !== rightTierIndex) {
    return leftTierIndex - rightTierIndex;
  }
  const typeOrder = ["Distinction", "Journal", "Conference", "Fellowship/Awards", "Needs verification"];
  const leftTypeIndex = Math.max(typeOrder.indexOf(getTreemapVenueTypeLabel(leftVenue.venue_type)), 0);
  const rightTypeIndex = Math.max(typeOrder.indexOf(getTreemapVenueTypeLabel(rightVenue.venue_type)), 0);
  if (leftTypeIndex !== rightTypeIndex) {
    return leftTypeIndex - rightTypeIndex;
  }
  return String(leftVenue.venue_name || "").localeCompare(String(rightVenue.venue_name || ""));
}

function getTreemapWeight(venue, metrics = {}) {
  const explicitValue = Number(venue.value);
  if (Number.isFinite(explicitValue) && explicitValue > 0) {
    return explicitValue;
  }
  const paperCount = Number(metrics.paperCount);
  if (Number.isFinite(paperCount) && paperCount > 0) {
    return paperCount;
  }
  const impactFactor = Number(venue.impact_factor);
  if (Number.isFinite(impactFactor) && impactFactor > 0) {
    return impactFactor;
  }
  const fiveYearImpactFactor = Number(venue.five_year_impact_factor);
  if (Number.isFinite(fiveYearImpactFactor) && fiveYearImpactFactor > 0) {
    return fiveYearImpactFactor;
  }
  const sjr = Number(venue.sjr);
  if (Number.isFinite(sjr) && sjr > 0) {
    return sjr;
  }
  const journalHIndex = Number(venue.journal_h_index);
  if (Number.isFinite(journalHIndex) && journalHIndex > 0) {
    return journalHIndex;
  }
  const h5Index = Number(venue.google_scholar_h5_index);
  if (Number.isFinite(h5Index) && h5Index > 0) {
    return h5Index;
  }
  return 1;
}

function getTreemapVariantFromWeight(weight) {
  if (weight >= 250) {
    return "tile-xl";
  }
  if (weight >= 100) {
    return "tile-lg";
  }
  if (weight >= 25) {
    return "tile-md";
  }
  return "tile-sm";
}

function getDisplayValue(value) {
  if (!value || String(value).trim() === "") {
    return "No data yet";
  }
  if (String(value).toLowerCase().includes("needs verification")) {
    return "Needs verification";
  }
  return String(value).trim();
}

function getAcceptanceRateDisplay(venue) {
  return getDisplayValue(venue.acceptance_rate_2025 || venue.main_track_acceptance_rate_2024);
}

function getVenueVerificationStatus(venue) {
  const candidates = [
    venue.verification_status,
    venue.score_status,
    venue.tier_verification_status
  ].filter((value) => value && String(value).trim() !== "");

  if (candidates.length) {
    return String(candidates[0]).trim();
  }
  if (hasNeedsVerification(venue)) {
    return "Needs verification";
  }
  return "No data yet";
}

function bindTreemapTooltips() {
  const tiles = els.conferenceTreemap.querySelectorAll(".treemap-tile[data-tooltip]");
  tiles.forEach((tile) => {
    tile.addEventListener("mouseenter", (event) => showTreemapTooltip(event.currentTarget));
    tile.addEventListener("focus", (event) => showTreemapTooltip(event.currentTarget));
    tile.addEventListener("mousemove", moveTreemapTooltip);
    tile.addEventListener("mouseleave", hideTreemapTooltip);
    tile.addEventListener("blur", hideTreemapTooltip);
  });
}

function showTreemapTooltip(tile) {
  const payload = JSON.parse(tile.dataset.tooltip || "{}");
  const venueSpecificMetrics = payload.venueType === "Distinction"
    ? `
      <div class="info-tooltip-row"><strong>Tier definition:</strong> ${escapeHtml(payload.tierDescription || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Category:</strong> ${escapeHtml(payload.category || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Region:</strong> ${escapeHtml(payload.region || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Awarding body:</strong> ${escapeHtml(payload.awardingBody || "Needs verification")}</div>
    `
    : payload.venueType === "Journal"
    ? `
      <div class="info-tooltip-row"><strong>Impact Factor:</strong> ${escapeHtml(payload.impactFactor || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>5-year Impact Factor:</strong> ${escapeHtml(payload.fiveYearImpactFactor || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>SJR:</strong> ${escapeHtml(payload.sjr || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Journal h-index:</strong> ${escapeHtml(payload.journalHIndex || "Needs verification")}</div>
    `
    : `
      <div class="info-tooltip-row"><strong>h5-index:</strong> ${escapeHtml(payload.h5Index || "No data yet")}</div>
      <div class="info-tooltip-row"><strong>h5-median:</strong> ${escapeHtml(payload.h5Median || "No data yet")}</div>
      <div class="info-tooltip-row"><strong>Acceptance rate:</strong> ${escapeHtml(payload.acceptanceRate || "No data yet")}</div>
      <div class="info-tooltip-row"><strong>Source:</strong> ${escapeHtml(payload.publicationSource || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Venue / year:</strong> ${escapeHtml(payload.publicationVenueYear || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Group ID:</strong> ${escapeHtml(payload.publicationGroupId || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Fetch date:</strong> ${escapeHtml(payload.publicationFetchDate || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Fields available:</strong> ${escapeHtml(payload.publicationFieldsAvailable || "Needs verification")}</div>
      <div class="info-tooltip-row"><strong>Fields missing:</strong> ${escapeHtml(payload.publicationFieldsMissing || "Needs verification")}</div>
    `;
  els.treemapTooltip.innerHTML = `
    <div class="info-tooltip-title">${escapeHtml(payload.venueName || "Venue")}</div>
    <div class="info-tooltip-row"><strong>Venue type:</strong> ${escapeHtml(payload.venueType || "Needs verification")}</div>
    <div class="info-tooltip-row"><strong>Tier:</strong> ${escapeHtml(payload.tier || "Needs classification")}</div>
    ${payload.venueType === "Distinction" ? "" : `<div class="info-tooltip-row"><strong>Year / date:</strong> ${escapeHtml(payload.yearDisplay || "Needs verification")}</div>`}
    ${payload.venueType === "Distinction" ? "" : `<div class="info-tooltip-row"><strong>Paper count:</strong> ${escapeHtml(payload.paperCount || "Needs verification")}</div>`}
    <div class="info-tooltip-row"><strong>Field / category:</strong> ${escapeHtml(payload.field || "No data yet")}</div>
    ${venueSpecificMetrics}
    ${payload.venueType === "Distinction" ? "" : `<div class="info-tooltip-row"><strong>Top matched author:</strong> ${escapeHtml(payload.topMatchedAuthor || "No data yet")}</div>`}
    ${payload.venueType === "Distinction" ? "" : `<div class="info-tooltip-row"><strong>Top matched paper title:</strong> ${escapeHtml(payload.topMatchedPaperTitle || "No data yet")}</div>`}
    ${payload.venueType === "Distinction" ? "" : `<div class="info-tooltip-row"><strong>Profile status:</strong> ${escapeHtml(payload.profileStatus || "Not started")}</div>`}
    <div class="info-tooltip-row"><strong>Verification status:</strong> ${escapeHtml(payload.verificationStatus || "Needs verification")}</div>
  `;
  els.treemapTooltip.hidden = false;
  const rect = tile.getBoundingClientRect();
  const syntheticEvent = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  moveTreemapTooltip(syntheticEvent);
}

function moveTreemapTooltip(event) {
  const tooltip = els.treemapTooltip;
  if (tooltip.hidden) {
    return;
  }
  const offset = 18;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const tooltipRect = tooltip.getBoundingClientRect();
  let left = event.clientX + offset;
  let top = event.clientY + offset;

  if (left + tooltipRect.width > viewportWidth - 12) {
    left = Math.max(12, event.clientX - tooltipRect.width - offset);
  }
  if (top + tooltipRect.height > viewportHeight - 12) {
    top = Math.max(12, event.clientY - tooltipRect.height - offset);
  }

  tooltip.style.left = `${left + window.scrollX}px`;
  tooltip.style.top = `${top + window.scrollY}px`;
}

function hideTreemapTooltip() {
  els.treemapTooltip.hidden = true;
}

function getTreemapFieldCategoryLabel(venue) {
  return getDisplayValue(venue.field || "Needs classification");
}

function collectThemes(record) {
  const keywords = record.keywords.filter((value) => value !== "Needs verification");
  const subjectAreas = record.subject_areas.filter((value) => value !== "Needs verification");
  const fromText = extractTextTokens(`${record.title || ""} ${record.abstract || ""}`);
  return Array.from(new Set([...keywords, ...subjectAreas, ...fromText])).slice(0, 12);
}

function extractTextTokens(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !["the", "and", "for", "with", "from", "into", "using"].includes(token))
    .slice(0, 12);
}

function classifyInstitution(value) {
  const text = String(value || "").toLowerCase();
  if (["google", "meta", "openai", "microsoft", "amazon", "apple", "nvidia", "adobe", "bytedance", "alibaba", "tencent", "huawei"].some((keyword) => text.includes(keyword))) {
    return "Industry";
  }
  if (["university", "college", "school", "institute of technology", "universite", "universidad", "universita"].some((keyword) => text.includes(keyword))) {
    return "Academia";
  }
  if (["research", "lab", "laboratory", "inria", "riken", "mila", "vector institute"].some((keyword) => text.includes(keyword))) {
    return "Research institute / nonprofit";
  }
  return "Needs verification";
}

function bindOpenreviewInfoIcons() {
  if (openreviewInfoBound) {
    return;
  }
  openreviewInfoBound = true;
  document.querySelectorAll("[data-openreview-info]").forEach((icon) => {
    icon.addEventListener("mouseenter", () => showOpenreviewTooltip(icon));
    icon.addEventListener("focus", () => showOpenreviewTooltip(icon));
    icon.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showOpenreviewTooltip(icon);
    });
  });

  document.addEventListener("mouseover", (event) => {
    if (!event.target.closest("[data-openreview-info]") && !event.target.closest("#openreviewInfoTooltip")) {
      hideOpenreviewTooltip();
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-openreview-info]") && !event.target.closest("#openreviewInfoTooltip")) {
      hideOpenreviewTooltip();
    }
  });
}

function showOpenreviewTooltip(icon) {
  const key = icon.dataset.openreviewInfo;
  const fieldsBySection = {
    status: ["venue", "year", "paper_id", "forum_id", "title", "authors", "affiliations", "abstract", "keywords", "subject_areas", "decision", "status", "openreview_url"],
    papers: ["title", "authors", "affiliations", "abstract", "keywords", "subject_areas", "decision", "status", "openreview_url"],
    authors: ["authors", "paper_id", "title", "verification_status"],
    institutions: ["affiliations", "paper_id", "title", "verification_status"],
    themes: ["title", "abstract", "keywords", "subject_areas", "verification_status"],
    sector: ["affiliations", "verification_status"],
    geography: ["affiliations", "verification_status"]
  };
  const status = state.openreviewStatus;
  const fields = fieldsBySection[key] || [];
  const retrieved = status.fields_retrieved || [];
  const missing = status.fields_missing || [];
  const sourceUrl = status.group_id
    ? `https://openreview.net/group?id=${encodeURIComponent(status.group_id)}`
    : "https://openreview.net/";

  els.openreviewInfoTooltip.innerHTML = `
    <div class="info-tooltip-title">Source: OpenReview</div>
    <div class="info-tooltip-row"><strong>API / group:</strong> ${escapeHtml(status.api_endpoint || "Needs verification")} | ${escapeHtml(status.group_id || "Needs verification")}</div>
    <div class="info-tooltip-row"><strong>OpenReview URL:</strong> <a href="${escapeAttribute(sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(sourceUrl)}</a></div>
    <div class="info-tooltip-row"><strong>Fetch date:</strong> ${escapeHtml(formatDateValue(status.last_fetch_date))}</div>
    <div class="info-tooltip-row"><strong>Fields retrieved:</strong> ${escapeHtml(fields.filter((field) => retrieved.includes(field)).join(", ") || "No data yet")}</div>
    <div class="info-tooltip-row"><strong>Fields missing:</strong> ${escapeHtml(fields.filter((field) => missing.includes(field)).join(", ") || "Needs verification")}</div>
  `;
  els.openreviewInfoTooltip.hidden = false;

  const rect = icon.getBoundingClientRect();
  const top = window.scrollY + rect.bottom + 8;
  const left = Math.min(window.scrollX + rect.left, window.scrollX + window.innerWidth - 360);
  els.openreviewInfoTooltip.style.top = `${top}px`;
  els.openreviewInfoTooltip.style.left = `${Math.max(12, left)}px`;
}

function hideOpenreviewTooltip() {
  els.openreviewInfoTooltip.hidden = true;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeSlug(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function escapeAttribute(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderNoDataRow(columns, text) {
  return `<tr><td colspan="${columns}" class="muted">${escapeHtml(text)}</td></tr>`;
}

function joinList(values) {
  const filtered = values.filter((value) => value && value !== "Needs verification");
  if (!filtered.length) {
    return "Needs verification";
  }
  return filtered.join(", ");
}

function renderLink(url) {
  if (!url || url === "Needs verification") {
    return "Needs verification";
  }
  return `<a href="${escapeAttribute(url)}" target="_blank" rel="noreferrer">Open paper</a>`;
}

function formatValue(value) {
  if (typeof value === "number") {
    return value.toLocaleString();
  }
  if (!value || value === "") {
    return "No data yet";
  }
  return String(value);
}

function formatDateValue(value) {
  if (!value || value === "Needs verification") {
    return "Needs verification";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return date.toISOString().slice(0, 10);
}
