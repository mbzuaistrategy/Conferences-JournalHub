const DATA_PATHS = {
  profiles: "../data/venue_profiles.json?v=20260518-1",
  sourceMappings: "../data/source_mappings.json?v=20260514-4",
  conferencePublications: "../data/conference_publications.json?v=20260518-3",
  conferencePublicationSources: "../data/conference_publication_sources.json?v=20260518-3"
};
const OPENREVIEW_API_BASE = `http://${window.location.hostname || "127.0.0.1"}:8001/api/conferences/openreview`;

let sourceMappings = {};
let conferencePublicationFeedState = {
  records: [],
  filteredRecords: [],
  summary: {},
  metadata: {},
  selectedInstitution: ""
};

const params = new URLSearchParams(window.location.search);
const venueId = params.get("id") || "neurips";

init();

async function init() {
  try {
    const [profilesData, mappingsData, conferencePublicationData, conferencePublicationSourceData] = await Promise.all([
      fetchJson(DATA_PATHS.profiles),
      fetchJson(DATA_PATHS.sourceMappings),
      fetchJson(DATA_PATHS.conferencePublications).catch(() => ({ records: [], fetch_runs: [], analytics_by_venue_year: {} })),
      fetchJson(DATA_PATHS.conferencePublicationSources).catch(() => ({ sources: [] }))
    ]);
    sourceMappings = mappingsData || {};
    const profile = profilesData.profiles.find((item) => item.venue_id === venueId);
    if (!profile) {
      throw new Error(`No venue profile found for ${venueId}`);
    }
    const publicationContext = getConferencePublicationContext(
      profile,
      conferencePublicationData,
      conferencePublicationSourceData
    );
    const mergedProfile = applyConferencePublicationOverlay(profile, publicationContext);
    renderProfile(mergedProfile);
    pruneSections();
    bindInfoIcons();
    await loadConferencePublicationFeed(profile, publicationContext);
  } catch (error) {
    document.querySelector("#profileRoot").innerHTML = `
      <div class="error">
        Venue profile could not be loaded. Confirm the venue exists in <strong>data/venue_profiles.json</strong>
        and open this page through the local web server.
      </div>
    `;
  }
}

function getConferencePublicationContext(profile, publicationData, publicationSourceData) {
  const isConference = String(profile?.venue_type || "").trim() === "Conference";
  const records = normalizeConferencePublicationRecords(publicationData?.records || []);
  const fetchRuns = normalizeConferenceFetchRuns(publicationData?.fetch_runs || []);
  const sourceEntries = normalizeConferenceSourceEntries(publicationSourceData?.sources || []);
  const analyticsByKey = publicationData?.analytics_by_venue_year || {};
  const matchingRecords = records.filter((record) => matchesConferenceVenue(record.venue, profile));
  const matchingFetchRuns = fetchRuns.filter((run) => matchesConferenceVenue(run.venue, profile));
  const matchingSourceEntries = sourceEntries.filter(
    (entry) =>
      matchesConferenceVenue(entry.venue, profile) ||
      String(entry.venue_id || "").trim().toLowerCase() === String(profile.venue_id || "").trim().toLowerCase()
  );
  const analyticsByYear = {};

  Object.entries(analyticsByKey).forEach(([key, summary]) => {
    const [venueKey, yearKey] = String(key).split("::");
    if (
      venueKey === String(profile.venue_name || "").trim().toLowerCase() ||
      venueKey === String(profile.venue_id || "").trim().toLowerCase()
    ) {
      analyticsByYear[String(yearKey || "")] = summary || {};
    }
  });

  return {
    isConference,
    supported: isConference && matchingSourceEntries.some((entry) => entry.openreview_supported),
    records: matchingRecords,
    fetchRuns: sortFetchRuns(matchingFetchRuns),
    sourceEntries: matchingSourceEntries,
    analyticsByYear,
    latestFetchRun: sortFetchRuns(matchingFetchRuns)[0] || null
  };
}

function normalizeConferencePublicationRecords(records) {
  return records.map((record) => ({
    ...record,
    venue: String(record.venue || "").trim(),
    year: String(record.year || "").trim(),
    authors: normalizeList(record.authors),
    affiliations: normalizeList(record.affiliations),
    keywords: normalizeList(record.keywords),
    subject_areas: normalizeList(record.subject_areas),
    decision: String(record.decision || "Needs verification").trim(),
    status: String(record.status || "Needs verification").trim(),
    verification_status: String(record.verification_status || "Needs verification").trim()
  }));
}

function normalizeConferenceFetchRuns(runs) {
  return runs.map((run) => ({
    ...run,
    venue: String(run.venue || "").trim(),
    year: String(run.year || "").trim(),
    fields_retrieved: Array.isArray(run.fields_retrieved) ? run.fields_retrieved : [],
    fields_missing: Array.isArray(run.fields_missing) ? run.fields_missing : [],
    verification_status: String(run.verification_status || "Needs verification").trim()
  }));
}

function normalizeConferenceSourceEntries(entries) {
  return entries.map((entry) => ({
    ...entry,
    venue: String(entry.venue || "").trim(),
    venue_id: String(entry.venue_id || "").trim(),
    year: String(entry.year || "").trim(),
    verification_status: String(entry.verification_status || "Needs verification").trim()
  }));
}

function matchesConferenceVenue(candidate, profile) {
  const normalized = String(candidate || "").trim().toLowerCase();
  return normalized === String(profile.venue_name || "").trim().toLowerCase()
    || normalized === String(profile.venue_id || "").trim().toLowerCase();
}

function sortFetchRuns(runs) {
  return [...runs].sort((left, right) => {
    const leftDate = String(left.last_fetch_date || "");
    const rightDate = String(right.last_fetch_date || "");
    if (leftDate !== rightDate) {
      return rightDate.localeCompare(leftDate);
    }
    return String(right.year || "").localeCompare(String(left.year || ""));
  });
}

function applyConferencePublicationOverlay(profile, publicationContext) {
  if (!profile || !publicationContext.isConference) {
    return profile;
  }

  const merged = JSON.parse(JSON.stringify(profile));
  const latestRun = publicationContext.latestFetchRun;
  const latestYear = latestRun?.year || "";

  if (latestYear) {
    const acceptedCount = getAcceptedConferencePaperCount(publicationContext, latestYear);
    if (merged.known_metrics?.[`accepted_papers_${latestYear}`] && Number.isFinite(acceptedCount)) {
      merged.known_metrics[`accepted_papers_${latestYear}`].value = acceptedCount;
      merged.known_metrics[`accepted_papers_${latestYear}`].source_status = "Conference publication backend (OpenReview cached sync)";
    }
  }

  for (const row of merged.submission_acceptance_statistics || []) {
    const year = String(row.year || "").trim();
    if (!year) {
      continue;
    }

    const acceptedCount = getAcceptedConferencePaperCount(publicationContext, year);
    const yearSummary = publicationContext.analyticsByYear[year] || {};
    if (Number.isFinite(acceptedCount)) {
      row.total_acceptances = formatNumber(acceptedCount);
      row.source = appendPublicationSourceNote(
        row.source,
        "Accepted-paper count refreshed from cached OpenReview conference publication sync."
      );
      row.verification_status = latestRun?.verification_status || row.verification_status || "Needs verification";
    }
    if (!row.oral_papers || !String(row.oral_papers).trim()) {
      row.oral_papers = "Needs verification";
    }
    if (!row.spotlight_papers || !String(row.spotlight_papers).trim()) {
      row.spotlight_papers = "Needs verification";
    }
    if (!row.poster_papers || !String(row.poster_papers).trim()) {
      row.poster_papers = "Needs verification";
    }

    if (Number.isFinite(acceptedCount) && yearSummary?.accepted_papers) {
      row.update_note = `Conference publication backend reports ${formatNumber(yearSummary.accepted_papers)} accepted papers for ${year}.`;
    }
  }

  const latestAnalytics = publicationContext.analyticsByYear[latestYear] || {};
  if (Array.isArray(latestAnalytics.research_themes) && latestAnalytics.research_themes.length) {
    merged.trending_topic_highlights = latestAnalytics.research_themes.slice(0, 3).map((item, index) => ({
      rank: `#${index + 1}`,
      topic: item.theme || "Needs verification",
      share: `${formatNumber(item.paper_count)} tagged papers`
    }));
  }

  if (Array.isArray(latestAnalytics.top_institutions) && latestAnalytics.top_institutions.length) {
    merged.competitive_benchmarking = latestAnalytics.top_institutions.slice(0, 10).map((item) => ({
      institution_or_lab: item.institution || "Needs verification",
      paper_count: formatValue(item.paper_count),
      sector: classifyInstitution(item.institution || ""),
      comparison_note: "Derived from cached OpenReview affiliation strings. Confirm normalization before treating as final.",
      criterion_covered: item.verification_status || "Needs verification"
    }));
  }

  if (Array.isArray(latestAnalytics.author_background) && latestAnalytics.author_background.length) {
    merged.author_background_analysis = merged.author_background_analysis || {};
    merged.author_background_analysis.verified_author_profiles = latestAnalytics.author_background.slice(0, 10).map((item) => ({
      author: item.author || "Needs verification",
      background: item.background || "OpenReview-derived authorship summary",
      university_affiliation: item.dominant_affiliation || "Needs verification",
      expertise: item.institution_type || "Needs verification",
      accepted_papers: formatValue(item.accepted_papers)
    }));
    merged.author_background_analysis.industry_vs_academia_split = Array.isArray(latestAnalytics.industry_vs_academia_split)
      ? latestAnalytics.industry_vs_academia_split.map((item) => ({
          category: item.category || "Needs verification",
          details: formatValue(item.paper_count),
          data_sensitivity: item.notes || "Needs verification"
        }))
      : [];
    merged.author_background_analysis.geographical_distribution = Array.isArray(latestAnalytics.geographic_distribution)
      ? latestAnalytics.geographic_distribution.map((item) => ({
          region_or_country: item.location || "Needs verification",
          papers: formatValue(item.paper_count),
          data_sensitivity: item.notes || "Needs verification"
        }))
      : [];
  }

  return merged;
}

function getAcceptedConferencePaperCount(publicationContext, year) {
  const matchingRecords = publicationContext.records.filter((record) => String(record.year) === String(year));
  const acceptedRecords = matchingRecords.filter((record) => {
    const decision = String(record.decision || "").toLowerCase();
    const status = String(record.status || "").toLowerCase();
    return decision.startsWith("accepted") || status.startsWith("accepted");
  });
  if (acceptedRecords.length) {
    return acceptedRecords.length;
  }
  const summary = publicationContext.analyticsByYear[String(year)] || {};
  const summaryValue = Number(summary.accepted_papers);
  return Number.isFinite(summaryValue) ? summaryValue : null;
}

function appendPublicationSourceNote(existingValue, addition) {
  const base = String(existingValue || "").trim();
  if (!base) {
    return addition;
  }
  if (base.includes(addition)) {
    return base;
  }
  return `${base} ${addition}`;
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

async function fetchJson(path) {
  const response = await fetch(path);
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
    throw new Error(`Failed to load API path ${path}`);
  }
  return response.json();
}

async function loadConferencePublicationFeed(profile, publicationContext) {
  if (String(profile.venue_type || "") !== "Conference") {
    const section = document.querySelector("#conferencePublicationFeed");
    if (section) {
      section.hidden = true;
    }
    return;
  }

  const section = document.querySelector("#conferencePublicationFeed");
  if (section) {
    section.hidden = false;
  }

  const searchRoot = document.querySelector("#conferencePublicationSearch");
  const yearRoot = document.querySelector("#conferencePublicationYear");
  const noteRoot = document.querySelector("#conferencePublicationNote");
  try {
    const yearsPayload = await fetchApi(`/years?venue=${encodeURIComponent(profile.venue_name)}`);
    const supportedYears = (yearsPayload.supported_years || []).map((value) => String(value)).sort((left, right) => Number(right) - Number(left));
    yearRoot.innerHTML = `<option value="">All years</option>${supportedYears.map((year) => `<option value="${escapeHtml(year)}">${escapeHtml(year)}</option>`).join("")}`;

    const latestYear = supportedYears[0] || "";
    if (latestYear) {
      yearRoot.value = latestYear;
    }
    const [searchPayload, summaryPayload] = await Promise.all([
      fetchApi(`/search?venue=${encodeURIComponent(profile.venue_name)}${latestYear ? `&year=${encodeURIComponent(latestYear)}` : ""}`),
      latestYear
        ? fetchApi(`/summary?venue=${encodeURIComponent(profile.venue_name)}&year=${encodeURIComponent(latestYear)}`)
        : Promise.resolve({ summary: {}, source_metadata: {} })
    ]);
    conferencePublicationFeedState = {
      records: normalizeConferenceFeedRecords(searchPayload.records || []),
      filteredRecords: normalizeConferenceFeedRecords(searchPayload.records || []),
      summary: summaryPayload.summary || {},
      metadata: summaryPayload.source_metadata || searchPayload.source_metadata || {},
      selectedInstitution: ""
    };
    noteRoot.textContent = latestYear
      ? `Live conference publication data is backed by OpenReview for ${profile.venue_name}. Showing ${latestYear} by default so paper totals, accepted papers, authors, and university affiliations line up to the same cycle.`
      : "This conference is configured for publication syncing, but no OpenReview-backed years are currently available in the API.";

    searchRoot.addEventListener("input", () => {
      filterConferencePublicationFeed();
    });
    yearRoot.addEventListener("change", async () => {
      const selectedYear = yearRoot.value;
      await refreshConferencePublicationFeed(profile, selectedYear);
    });
    section?.addEventListener("click", handleConferencePublicationInteraction);

    renderConferencePublicationFeed();
  } catch (error) {
    const fallbackRecords = (publicationContext.records || []).map((record) => ({
      ...record,
      year: String(record.year || ""),
      authors: normalizeList(record.authors),
      affiliations: normalizeList(record.affiliations)
    }));
    conferencePublicationFeedState = {
      records: fallbackRecords,
      filteredRecords: fallbackRecords,
      summary: publicationContext.analyticsByYear[publicationContext.latestFetchRun?.year || ""] || {},
      metadata: publicationContext.latestFetchRun || {},
      selectedInstitution: ""
    };
    noteRoot.textContent = "The live OpenReview API is not available right now. Showing the latest cached conference publication export instead.";
    section?.addEventListener("click", handleConferencePublicationInteraction);
    renderConferencePublicationFeed();
  }
}

function normalizeConferenceFeedRecords(records) {
  return records.map((record) => ({
    ...record,
    year: String(record.year || ""),
    authors: normalizeList(record.authors),
    affiliations: normalizeList(record.affiliations),
    keywords: normalizeList(record.keywords),
    subject_areas: normalizeList(record.subject_areas),
    derived_author_affiliations: Array.isArray(record.derived_author_affiliations) ? record.derived_author_affiliations : [],
    verification_status: String(record.verification_status || "Needs verification")
  }));
}

async function refreshConferencePublicationFeed(profile, year) {
  const query = new URLSearchParams({ venue: profile.venue_name });
  if (year) {
    query.set("year", year);
  }
  const payload = await fetchApi(`/search?${query.toString()}`);
  conferencePublicationFeedState.records = normalizeConferenceFeedRecords(payload.records || []);
  conferencePublicationFeedState.filteredRecords = conferencePublicationFeedState.records;
  conferencePublicationFeedState.selectedInstitution = "";
  if (year) {
    const summaryPayload = await fetchApi(`/summary?venue=${encodeURIComponent(profile.venue_name)}&year=${encodeURIComponent(year)}`);
    conferencePublicationFeedState.summary = summaryPayload.summary || {};
    conferencePublicationFeedState.metadata = summaryPayload.source_metadata || payload.source_metadata || {};
  } else {
    conferencePublicationFeedState.summary = {};
    conferencePublicationFeedState.metadata = payload.source_metadata || {};
  }
  filterConferencePublicationFeed();
}

function filterConferencePublicationFeed() {
  const query = String(document.querySelector("#conferencePublicationSearch")?.value || "").trim().toLowerCase();
  const queryTerms = expandVenueSearchTerms(query);
  conferencePublicationFeedState.filteredRecords = conferencePublicationFeedState.records.filter((record) => {
    if (!query) {
      return true;
    }
    const text = [
      record.title,
      record.year,
      record.decision,
      record.status,
      ...record.authors,
      ...record.affiliations,
      ...record.keywords,
      ...record.subject_areas,
      ...record.derived_author_affiliations.map((row) => `${row.author || ""} ${row.institution || ""} ${row.institution_type || ""}`)
    ].join(" ").toLowerCase();
    return queryTerms.some((term) => text.includes(term));
  });
  renderConferencePublicationFeed();
}

function isAcceptedConferenceRecord(record) {
  const decision = String(record?.decision || "").trim().toLowerCase();
  const status = String(record?.status || "").trim().toLowerCase();
  return decision.startsWith("accepted") || status.startsWith("accepted");
}

function buildAcceptedInstitutionAnalytics(rows, summary) {
  const acceptedRows = (rows || []).filter((record) => isAcceptedConferenceRecord(record));
  const totalAcceptedPapers = Number(summary?.accepted_papers) || acceptedRows.length || 0;
  const institutionMap = new Map();

  acceptedRows.forEach((record) => {
    const paperId = String(record.paper_id || record.forum_id || record.title || "").trim();
    if (!paperId) {
      return;
    }
    const derivedRows = Array.isArray(record.derived_author_affiliations) ? record.derived_author_affiliations : [];
    const groupedByInstitution = new Map();

    derivedRows.forEach((entry) => {
      const institution = String(entry?.institution || "").trim();
      if (!institution || institution === "Needs verification") {
        return;
      }
      if (!groupedByInstitution.has(institution)) {
        groupedByInstitution.set(institution, []);
      }
      groupedByInstitution.get(institution).push(entry);
    });

    groupedByInstitution.forEach((entries, institution) => {
      if (!institutionMap.has(institution)) {
        institutionMap.set(institution, {
          institution,
          institution_type: entries[0]?.institution_type || classifyInstitution(institution),
          paperIds: new Set(),
          authors: new Set(),
          verification_status: entries.some((entry) => entry?.verification_status === "Fetched from OpenReview")
            ? "Fetched from OpenReview"
            : "Needs verification",
          evidence_mode: "OpenReview author-profile history"
        });
      }
      const detail = institutionMap.get(institution);
      detail.paperIds.add(paperId);
      entries.forEach((entry) => {
        const author = String(entry?.author || "").trim();
        if (author) {
          detail.authors.add(author);
        }
      });
    });
  });

  const acceptedTopInstitutions = Array.from(institutionMap.values())
    .map((item) => {
      const acceptedPaperCount = item.paperIds.size;
      return {
        institution: item.institution,
        institution_type: item.institution_type || classifyInstitution(item.institution),
        accepted_paper_count: acceptedPaperCount,
        accepted_paper_percentage: totalAcceptedPapers > 0 ? (acceptedPaperCount / totalAcceptedPapers) * 100 : 0,
        paper_ids: Array.from(item.paperIds),
        authors: Array.from(item.authors).sort(),
          verification_status: item.verification_status,
          evidence_mode: item.evidence_mode
        };
    })
    .sort((left, right) => Number(right.accepted_paper_count || 0) - Number(left.accepted_paper_count || 0))
    .slice(0, 50);

  const acceptedTopUniversities = acceptedTopInstitutions.filter((item) => {
    const institutionType = String(item.institution_type || classifyInstitution(item.institution)).trim().toLowerCase();
    return institutionType === "academia";
  });

  return {
    acceptedRows,
    totalAcceptedPapers,
    acceptedTopInstitutions,
    acceptedTopUniversities
  };
}

function renderConferencePublicationFeed() {
  const rows = conferencePublicationFeedState.filteredRecords || [];
  const bodyRoot = document.querySelector("#conferencePublicationFeedBody");
  const authorsRoot = document.querySelector("#conferencePublicationAuthors");
  const themesRoot = document.querySelector("#conferencePublicationThemes");
  const universitiesRoot = document.querySelector("#conferencePublicationUniversities");
  const sectorRoot = document.querySelector("#conferencePublicationSectorSplit");
  const authorBackgroundRoot = document.querySelector("#conferencePublicationAuthorBackground");
  const summaryRoot = document.querySelector("#conferencePublicationSummaryBody");
  const institutionsRoot = document.querySelector("#conferencePublicationInstitutions");
  const treemapGridRoot = document.querySelector("#conferencePublicationTreemapGrid");
  const treemapSummaryRoot = document.querySelector("#conferencePublicationTreemapSummary");
  const treemapCountRoot = document.querySelector("#conferencePublicationTreemapCount");
  const institutionDetailRoot = document.querySelector("#conferencePublicationInstitutionDetail");
  const institutionDetailTitle = document.querySelector("#conferencePublicationInstitutionTitle");
  const institutionDetailCount = document.querySelector("#conferencePublicationInstitutionCount");
  const institutionDetailNote = document.querySelector("#conferencePublicationInstitutionNote");
  const institutionDetailBody = document.querySelector("#conferencePublicationInstitutionBody");
  const countRoot = document.querySelector("#conferencePublicationResultCount");
  if (!bodyRoot || !authorsRoot || !themesRoot || !universitiesRoot || !sectorRoot || !authorBackgroundRoot || !summaryRoot || !institutionsRoot || !treemapGridRoot || !treemapSummaryRoot || !treemapCountRoot || !institutionDetailRoot || !institutionDetailTitle || !institutionDetailCount || !institutionDetailNote || !institutionDetailBody || !countRoot) {
    return;
  }

  const summary = conferencePublicationFeedState.summary || {};
  const metadata = conferencePublicationFeedState.metadata || {};
  const selectedYear = String(document.querySelector("#conferencePublicationYear")?.value || "").trim();
  const yearLabel = selectedYear || "All years";
  const allRows = conferencePublicationFeedState.records || [];
  const acceptedInstitutionAnalytics = buildAcceptedInstitutionAnalytics(allRows, summary);
  const acceptedRows = acceptedInstitutionAnalytics.acceptedRows;
  countRoot.textContent = `${rows.length} paper record${rows.length === 1 ? "" : "s"} (${yearLabel})`;
  bodyRoot.innerHTML = rows.length
    ? rows
        .slice(0, 100)
        .map((record) => `
          <tr>
            <td>${escapeHtml(record.year || "Needs verification")}</td>
            <td>${escapeHtml(record.title || "Needs verification")}</td>
            <td>${escapeHtml(joinValues(record.authors))}</td>
            <td>${escapeHtml(renderAffiliationEvidence(record))}</td>
            <td>${escapeHtml(record.decision || "Needs verification")}</td>
            <td>${escapeHtml(record.verification_status || "Needs verification")}</td>
            <td>${renderPaperLink(record.openreview_url)}</td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="7" class="muted">No conference publication records found.</td></tr>`;

  const authorCounts = new Map();
  rows.forEach((record) => {
    record.authors.forEach((author) => {
      if (author && author !== "Needs verification") {
        authorCounts.set(author, (authorCounts.get(author) || 0) + 1);
      }
    });
  });
  const topAuthors = Array.from(authorCounts.entries()).sort((left, right) => right[1] - left[1]).slice(0, 10);
  authorsRoot.innerHTML = topAuthors.length
    ? topAuthors.map(([author, count]) => `
        <tr>
          <td>${escapeHtml(author)}</td>
          <td>${escapeHtml(String(count))}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="2" class="muted">Needs verification</td></tr>`;

  const themeCounts = new Map();
  rows.forEach((record) => {
    [...record.keywords, ...record.subject_areas].forEach((theme) => {
      if (theme && theme !== "Needs verification") {
        themeCounts.set(theme, (themeCounts.get(theme) || 0) + 1);
      }
    });
  });
  const topThemes = Array.from(themeCounts.entries()).sort((left, right) => right[1] - left[1]).slice(0, 10);
  themesRoot.innerHTML = topThemes.length
    ? topThemes.map(([theme, count]) => `
        <tr>
          <td>${escapeHtml(theme)}</td>
          <td>${escapeHtml(String(count))}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="2" class="muted">Needs verification</td></tr>`;

  const authorBackgroundRows = Array.isArray(summary.author_background) ? summary.author_background : [];
  const institutionIndex = buildInstitutionIndex(acceptedRows);
  const fallbackUniversityCounts = new Map();
  const fallbackSectorCounts = new Map();
  authorBackgroundRows.forEach((item) => {
    const affiliation = String(item.dominant_affiliation || "").trim();
    const institutionType = String(item.institution_type || "").trim();
    if (affiliation && affiliation !== "Needs verification") {
      fallbackUniversityCounts.set(affiliation, (fallbackUniversityCounts.get(affiliation) || 0) + 1);
    }
    if (institutionType && institutionType !== "Needs verification") {
      fallbackSectorCounts.set(institutionType, (fallbackSectorCounts.get(institutionType) || 0) + 1);
    }
  });

  const indexedInstitutions = Array.from(institutionIndex.entries()).map(([institution, detail]) => ({
    institution,
    paper_count: detail.papers.length,
    verification_status: detail.verificationStatus,
    institution_type: detail.institutionType
  }));
  const topUniversities = Array.isArray(summary.accepted_top_universities) && summary.accepted_top_universities.length
    ? summary.accepted_top_universities
    : acceptedInstitutionAnalytics.acceptedTopUniversities;
  universitiesRoot.innerHTML = topUniversities.length
    ? topUniversities.map((item) => `
          <tr>
            <td>${renderInstitutionButton(item.institution || "Needs verification")}</td>
            <td>${escapeHtml(formatValue(item.accepted_paper_count ?? item.paper_count))}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="2" class="muted">Needs verification</td></tr>`;

  const sectorRows = Array.isArray(summary.industry_vs_academia_split) && summary.industry_vs_academia_split.length
    ? summary.industry_vs_academia_split
    : Array.from(fallbackSectorCounts.entries()).map(([category, paperCount]) => ({
        category,
        paper_count: paperCount
      }));
  sectorRoot.innerHTML = sectorRows.length
    ? sectorRows.map((item) => `
        <tr>
          <td>${escapeHtml(item.category || "Needs verification")}</td>
          <td>${escapeHtml(formatValue(item.paper_count))}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="2" class="muted">Needs verification</td></tr>`;

  authorBackgroundRoot.innerHTML = authorBackgroundRows.length
    ? authorBackgroundRows.slice(0, 15).map((item) => `
        <tr>
          <td>${escapeHtml(item.author || "Needs verification")}</td>
          <td>${escapeHtml(formatValue(item.paper_count))}</td>
          <td>${escapeHtml(formatValue(item.accepted_papers))}</td>
          <td>${escapeHtml(item.dominant_affiliation || "Needs verification")}</td>
          <td>${escapeHtml(item.institution_type || "Needs verification")}</td>
          <td>${escapeHtml(item.verification_status || "Needs verification")}</td>
        </tr>
      `).join("")
    : `<tr><td colspan="6" class="muted">Needs verification</td></tr>`;

  const summaryRows = [
    ["Venue / year", `${metadata.venue || "NeurIPS"} ${metadata.year || selectedYear || "Needs verification"}`.trim()],
    ["Amount of papers", summary.total_papers_fetched ?? rows.length ?? "Needs verification"],
    ["Accepted papers", summary.accepted_papers ?? "Needs verification"],
    ["Unique authors", summary.author_count ?? "Needs verification"],
    ["Group ID", metadata.group_id || "Needs verification"],
    ["Last fetch date", metadata.fetch_date || "Needs verification"],
    ["Missing fields", summary.missing_field_counts ? Object.entries(summary.missing_field_counts).filter(([, count]) => Number(count) > 0).map(([field, count]) => `${field}: ${count}`).join(", ") || "None" : "Needs verification"]
  ];
  summaryRoot.innerHTML = summaryRows
    .map(([label, value]) => `
      <tr>
        <td>${escapeHtml(String(label))}</td>
        <td>${escapeHtml(String(formatValue(value)))}</td>
      </tr>
    `)
    .join("");

  const topInstitutions = Array.isArray(summary.accepted_top_institutions) && summary.accepted_top_institutions.length
    ? summary.accepted_top_institutions
    : acceptedInstitutionAnalytics.acceptedTopInstitutions;
  institutionsRoot.innerHTML = topInstitutions.length
    ? topInstitutions.map((item) => `
          <tr>
            <td>${renderInstitutionButton(item.institution || "Needs verification")}</td>
            <td>${escapeHtml(formatValue(item.accepted_paper_count ?? item.paper_count))}</td>
            <td>${escapeHtml(item.verification_status || "Needs verification")}</td>
          </tr>
        `).join("")
      : `<tr><td colspan="3" class="muted">Needs verification</td></tr>`;

  renderInstitutionTreemap(topInstitutions, {
        grid: treemapGridRoot,
        summary: treemapSummaryRoot,
        count: treemapCountRoot
      }, acceptedInstitutionAnalytics.totalAcceptedPapers, yearLabel);

  renderInstitutionDrilldown(institutionIndex, {
    root: institutionDetailRoot,
    title: institutionDetailTitle,
    count: institutionDetailCount,
    note: institutionDetailNote,
    body: institutionDetailBody
  });
}

function joinValues(values) {
  const filtered = (values || []).filter((value) => value && value !== "Needs verification");
  return filtered.length ? filtered.join(", ") : "Needs verification";
}

function renderAffiliationEvidence(record) {
  const raw = (record.affiliations || []).filter((value) => value && value !== "Needs verification");
  if (raw.length) {
    return raw.join(", ");
  }
  const derived = Array.isArray(record.derived_author_affiliations) ? record.derived_author_affiliations : [];
  const resolved = derived
    .filter((row) => row && row.institution && row.institution !== "Needs verification")
    .map((row) => `${row.author || "Author"} (${row.institution})`);
  return resolved.length ? `Profile-derived: ${resolved.join("; ")}` : "Needs verification";
}

function expandVenueSearchTerms(query) {
  if (!query) {
    return [];
  }
  const aliases = {
    mbzuai: ["mohamed bin zayed university of artificial intelligence", "mohamed bin zayed univeristy of ai"],
    cmu: ["carnegie mellon university"],
    "uc berkeley": ["university of california berkeley"]
  };
  return [query, ...(aliases[query] || [])];
}

function renderInstitutionButton(institution) {
  if (!institution || institution === "Needs verification") {
    return "Needs verification";
  }
  const isSelected = conferencePublicationFeedState.selectedInstitution === String(institution).trim();
  return `<button type="button" class="table-link-button${isSelected ? " is-selected" : ""}" data-institution="${escapeHtml(institution)}" aria-pressed="${isSelected ? "true" : "false"}">${escapeHtml(institution)}</button>`;
}

function handleConferencePublicationInteraction(event) {
  const button = event.target.closest("[data-institution]");
  if (!button) {
    return;
  }
  const institution = String(button.getAttribute("data-institution") || "").trim();
  if (!institution) {
    return;
  }
  selectInstitution(institution);
}

function selectInstitution(institution) {
  conferencePublicationFeedState.selectedInstitution = institution;
  renderConferencePublicationFeed();
  const detailRoot = document.querySelector("#conferencePublicationInstitutionDetail");
  if (detailRoot && !detailRoot.hidden) {
    detailRoot.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function buildInstitutionIndex(rows) {
  const index = new Map();
  rows.forEach((record) => {
    const derived = Array.isArray(record.derived_author_affiliations) ? record.derived_author_affiliations : [];
    const grouped = new Map();
    derived.forEach((row) => {
      const institution = String(row.institution || "").trim();
      if (!institution || institution === "Needs verification") {
        return;
      }
      if (!grouped.has(institution)) {
        grouped.set(institution, []);
      }
      grouped.get(institution).push(row);
    });

    grouped.forEach((entries, institution) => {
      if (!index.has(institution)) {
        index.set(institution, {
          verificationStatus: entries.some((entry) => entry.verification_status === "Fetched from OpenReview")
            ? "Fetched from OpenReview"
            : "Needs verification",
          institutionType: entries[0]?.institution_type || "Needs verification",
          papers: []
        });
      }
        const detail = index.get(institution);
        detail.papers.push({
          year: record.year || "Needs verification",
          title: record.title || "Needs verification",
          authors: [...new Set(entries.map((entry) => entry.author).filter(Boolean))],
          evidence: [...new Set(entries.map((entry) => `${entry.author || "Author"} (${entry.institution || "Needs verification"})`))],
          decision: record.decision || "Needs verification",
          accepted: isAcceptedConferenceRecord(record),
          openreview_url: record.openreview_url || "Needs verification"
        });
      });
    });
  return index;
}

function renderInstitutionDrilldown(index, nodes) {
  const selectedInstitution = conferencePublicationFeedState.selectedInstitution;
  if (!selectedInstitution || !index.has(selectedInstitution)) {
    nodes.root.hidden = true;
    nodes.title.textContent = "Selected institution";
    nodes.count.textContent = "--";
    nodes.note.textContent = "Click an institution above to see the matching papers and authors.";
    nodes.body.innerHTML = "";
    return;
  }

  const detail = index.get(selectedInstitution);
  const papers = detail.papers || [];
  nodes.root.hidden = false;
  nodes.title.textContent = selectedInstitution;
  nodes.count.textContent = `${papers.length} institution-linked paper${papers.length === 1 ? "" : "s"}`;
  nodes.note.textContent = "These accepted papers are linked to the selected institution through current or historical OpenReview author-profile affiliation for the matching authors.";
  nodes.body.innerHTML = papers.length
    ? papers
        .map((paper) => `
          <tr>
            <td>${escapeHtml(paper.year || "Needs verification")}</td>
            <td>${escapeHtml(paper.title || "Needs verification")}</td>
            <td>${escapeHtml(joinValues(paper.authors || []))}</td>
            <td>${escapeHtml(joinValues(paper.evidence || []))}</td>
            <td>${escapeHtml(paper.decision || "Needs verification")}</td>
            <td>${renderPaperLink(paper.openreview_url)}</td>
          </tr>
        `)
        .join("")
    : `<tr><td colspan="6" class="muted">No paper evidence found for this institution.</td></tr>`;
}

function renderInstitutionTreemap(institutions, nodes, totalPapers, yearLabel) {
  const total = Number(totalPapers) || 0;
  nodes.count.textContent = `Top ${institutions.length} institutions`;
  nodes.summary.textContent = total
    ? `${yearLabel}: top institutions across ${formatNumber(total)} accepted NeurIPS papers, using OpenReview paper records and current or historical author-profile affiliation evidence`
    : `${yearLabel}: no institution evidence available`;

      nodes.grid.innerHTML = institutions.length
        ? institutions.map((item) => {
            const paperCount = Number(item.accepted_paper_count ?? item.paper_count ?? 0);
            const percentage = Number(item.accepted_paper_percentage ?? (total > 0 ? (paperCount / total) * 100 : 0));
            const variant = getInstitutionTreemapVariant(paperCount, total);
            const volumeKey = getInstitutionTreemapVolumeKey(paperCount, total);
            const isSelected = conferencePublicationFeedState.selectedInstitution === String(item.institution || "").trim();
            const tooltip = `${item.institution || "Needs verification"} | ${formatNumber(paperCount)} papers | ${percentage.toFixed(1)}% of ${yearLabel} NeurIPS papers`;
            return `
              <button
                type="button"
                class="treemap-tile ${variant}${isSelected ? " is-selected" : ""}"
                data-volume="${escapeHtml(volumeKey)}"
                data-institution="${escapeHtml(item.institution || "")}"
                aria-pressed="${isSelected ? "true" : "false"}"
                title="${escapeHtml(tooltip)}"
              >
              <span class="treemap-tile-name">${escapeHtml(item.institution || "Needs verification")}</span>
              <span class="institution-treemap-stats">
              <strong class="institution-treemap-value">${escapeHtml(formatNumber(paperCount))}</strong>
              <span class="institution-treemap-percent">${escapeHtml(`${percentage.toFixed(1)}% of papers`)}</span>
            </span>
            <span class="treemap-tile-meta">${escapeHtml(getInstitutionTreemapLabel(item.institution_type || item.sector || "Needs verification"))}</span>
          </button>
        `;
      }).join("")
      : `<div class="muted">No institution evidence available for this year.</div>`;
}

function getInstitutionTreemapVariant(paperCount, totalPapers) {
  if (!Number.isFinite(paperCount) || paperCount <= 0) {
    return "tile-sm";
  }
  const ratio = totalPapers > 0 ? paperCount / totalPapers : 0;
  if (ratio >= 0.004 || paperCount >= 22) {
    return "tile-xl";
  }
  if (ratio >= 0.0025 || paperCount >= 14) {
    return "tile-lg";
  }
  if (ratio >= 0.0015 || paperCount >= 8) {
    return "tile-md";
  }
  return "tile-sm";
}

function getInstitutionTreemapVolumeKey(paperCount, totalPapers) {
  if (!Number.isFinite(paperCount) || paperCount <= 0) {
    return "volume-1";
  }
  const ratio = totalPapers > 0 ? paperCount / totalPapers : 0;
  if (ratio >= 0.005 || paperCount >= 24) {
    return "volume-5";
  }
  if (ratio >= 0.003 || paperCount >= 16) {
    return "volume-4";
  }
  if (ratio >= 0.0018 || paperCount >= 10) {
    return "volume-3";
  }
  if (ratio >= 0.001 || paperCount >= 5) {
    return "volume-2";
  }
  return "volume-1";
}

function getInstitutionTreemapLabel(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "academia") {
    return "University";
  }
  if (normalized === "industry") {
    return "Industry";
  }
  if (normalized.includes("research")) {
    return "Research";
  }
  return "Needs verification";
}

function renderPaperLink(url) {
  if (!url || url === "Needs verification") {
    return "Needs verification";
  }
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">Open paper</a>`;
}

function renderProfile(profile) {
  document.title = `${profile.venue_name} | Academic Venue Intelligence Hub`;
  setText("#profileTitle", profile.venue_name);
  setText("#profileFullName", profile.full_name || profile.venue_name);
  setText("#profileMeta", `${profile.venue_type || "Venue"} | ${profile.venue_id}`);
  setText("#profileSummary", profile.summary || "Needs verification");
  setText("#profileStatus", profile.profile_status || "Needs verification");
  setText("#profileReviewed", `Last reviewed: ${profile.last_reviewed || "Needs verification"}`);

  renderNextConference(profile.next_conference || {});
  renderMetrics(profile.known_metrics || {});
  renderSectionNote("#noteBasic", profile.section_notes?.basic_venue_information);
  renderSectionNote("#noteSubmission", profile.section_notes?.submission_acceptance_statistics);
  renderSectionNote("#notePrestige", profile.section_notes?.prestige_impact_metrics);
  renderSectionNote("#noteDepartment", profile.section_notes?.departmental_relevance);
  renderSectionNote("#noteTrending", profile.section_notes?.trending_topics);
  renderSectionNote("#noteReview", profile.section_notes?.review_process_quality);
  renderSectionNote("#noteBenchmarking", profile.section_notes?.competitive_benchmarking);
  renderSectionNote("#noteAuthor", profile.section_notes?.author_background_analysis);

  renderBasicInfo(profile.basic_venue_information || []);
  renderSubmissionStats(profile.submission_acceptance_statistics || []);
  renderPrestige(profile.prestige_impact_metrics || []);
  renderDepartmentRelevance(profile.departmental_relevance || []);
  renderTrendingHighlights(profile.trending_topic_highlights || []);
  renderTrending(profile.trending_topics || []);
  renderReviewQuality(profile.review_process_quality || []);
  renderBenchmarking(profile.competitive_benchmarking || []);
  renderAuthorBackground(profile.author_background_analysis || {});
}

function pruneSections() {
  removeNode("#section-mbzuai");
  removeNode("#section-schedule");
  removeNode("#section-sources");
  removeQuickLink("#section-mbzuai");
  removeQuickLink("#section-schedule");
  removeQuickLink("#section-sources");

  setSectionNumber("#section-benchmarking", "7");
  setQuickLinkNumber("#section-benchmarking", "7");
  setSectionNumber("#section-author", "8");
  setQuickLinkNumber("#section-author", "8");

  renameSubsection("#section-author article:nth-of-type(1) h3", "9A.", "8A.");
  renameSubsection("#section-author article:nth-of-type(2) h3", "9B.", "8B.");
  renameSubsection("#section-author article:nth-of-type(3) h3", "9C.", "8C.");
}

function removeNode(selector) {
  document.querySelector(selector)?.remove();
}

function removeQuickLink(href) {
  document.querySelector(`.section-links a[href="${href}"]`)?.remove();
}

function setSectionNumber(sectionSelector, value) {
  const eyebrow = document.querySelector(`${sectionSelector} .section-heading .eyebrow`);
  if (eyebrow) {
    eyebrow.textContent = value;
  }
}

function setQuickLinkNumber(href, value) {
  const number = document.querySelector(`.section-links a[href="${href}"] .section-link-number`);
  if (number) {
    number.textContent = value;
  }
}

function renameSubsection(selector, fromPrefix, toPrefix) {
  const node = document.querySelector(selector);
  if (node) {
    node.innerHTML = node.innerHTML.replace(fromPrefix, toPrefix);
  }
}

function renderNextConference(data) {
  setText("#nextConferenceLabel", data.label || "Next conference");
  setText("#nextConferenceDates", data.dates || "Needs verification");
  setText("#nextConferenceLocation", data.location || "Needs verification");
  setText("#nextConferenceStatus", data.verification_status || "Needs verification");
  setText("#nextConferenceSource", data.source || "Needs verification");
}

function renderMetrics(metrics) {
  const metricMap = [
    ["google_scholar_h5_index", "Google Scholar h5-index", "h5_index"],
    ["google_scholar_h5_median", "Google Scholar h5-median", ""],
    ["submissions_2025", "2025 submissions", "total_submissions"],
    ["accepted_papers_2025", "2025 accepted papers", "total_acceptances"],
    ["acceptance_rate_2025", "2025 acceptance rate", "acceptance_rate"],
    ["registrants_2025", "2025 registrants", ""]
  ];

  const root = document.querySelector("#keyMetrics");
  root.innerHTML = metricMap
    .map(([key, label, fieldKey]) => {
      const metric = metrics[key] || {};
      return `
        <article class="metric-card">
          <span>${escapeHtml(label)}${renderInfoIcon(fieldKey)}</span>
          <strong>${escapeHtml(formatValue(metric.value))}</strong>
        </article>
      `;
    })
    .join("");
}

function renderBasicInfo(rows) {
  document.querySelector("#basicInfoBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.field || "Needs verification")}</td>
          <td>${escapeHtml(row.value || "Needs verification")}${renderInfoIcon(getBasicInfoFieldKey(row.field))}</td>
        </tr>
      `
    )
    .join("");
}

function renderSubmissionStats(rows) {
  document.querySelector("#submissionStatsBody").innerHTML = rows
    .map((row) => {
      const numeric = parseRate(row.acceptance_rate);
      return `
        <tr>
          <td>${escapeHtml(row.year || "Needs verification")}</td>
          <td>${escapeHtml(row.total_submissions || "Needs verification")}${renderInfoIcon("total_submissions")}</td>
          <td>${escapeHtml(row.total_acceptances || "Needs verification")}${renderInfoIcon("total_acceptances")}</td>
          <td>${escapeHtml(row.acceptance_rate || "Needs verification")}${renderInfoIcon("acceptance_rate")}</td>
          <td>${escapeHtml(row.oral_papers || "Needs verification")}${renderInfoIcon("oral_papers")}</td>
          <td>${escapeHtml(row.spotlight_papers || "Needs verification")}${renderInfoIcon("spotlight_papers")}</td>
          <td>${escapeHtml(row.poster_papers || "Needs verification")}${renderInfoIcon("poster_papers")}</td>
          <td>${renderRateBar(numeric)}</td>
        </tr>
      `;
    })
    .join("");
}

function renderPrestige(rows) {
  document.querySelector("#prestigeBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.metric || "Needs verification")}</td>
          <td>${escapeHtml(row.value || "Needs verification")}${renderInfoIcon(getPrestigeFieldKey(row.metric))}</td>
          <td>${escapeHtml(row.criterion_covered || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderDepartmentRelevance(rows) {
  document.querySelector("#departmentBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.research_focus_area || row.department_area || "Needs verification")}</td>
          <td>${escapeHtml(row.criterion_covered || "Needs verification")}</td>
          <td>${escapeHtml(row.strategic_rationale || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderTrending(rows) {
  document.querySelector("#trendingBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.topic || "Needs verification")}</td>
          <td>${escapeHtml(row.share_of_papers || "Needs verification")}${renderInfoIcon("topic_percentages")}</td>
          <td>${escapeHtml(row.representative_papers || "Needs verification")}</td>
          <td>${escapeHtml(row.strategic_signal || "Needs verification")}</td>
          <td>${escapeHtml(row.methodology_note || "Needs verification")}</td>
        </tr>
      `
    )
      .join("");
}

function renderTrendingHighlights(rows) {
  const root = document.querySelector("#trendingHighlights");
  if (!root) {
    return;
  }

  if (!rows.length) {
    root.innerHTML = "";
    root.hidden = true;
    return;
  }

  root.hidden = false;
  root.innerHTML = `
    <div class="highlights-title">Hot Topics (This Year) ${renderInfoIcon("topic_percentages")}</div>
    <ul class="highlights-list">
      ${rows
        .map(
          (row) => `
            <li>
              <strong>${escapeHtml(row.rank || "Needs verification")}:</strong>
              ${escapeHtml(row.topic || "Needs verification")}
              <span class="muted">(${escapeHtml(row.share || "Needs verification")})</span>
            </li>
          `
        )
        .join("")}
    </ul>
  `;
}

function renderReviewQuality(rows) {
  document.querySelector("#reviewBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.dimension || "Needs verification")}</td>
          <td>${escapeHtml(row.current_status || "Needs verification")}${renderInfoIcon(getReviewFieldKey(row.dimension))}</td>
          <td>${escapeHtml(row.relevance_to_assessment || "Needs verification")}</td>
          <td>${escapeHtml(row.notes || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderMbzuai(rows) {
  document.querySelector("#mbzuaiBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.year || "Needs verification")}</td>
          <td>${escapeHtml(row.papers_submitted || "Needs verification")}${renderInfoIcon("papers_submitted")}</td>
          <td>${escapeHtml(row.papers_accepted || "Needs verification")}${renderInfoIcon("papers_accepted")}</td>
          <td>${escapeHtml(row.faculty_authors || "Needs verification")}${renderInfoIcon("faculty_authors")}</td>
          <td>${escapeHtml(row.student_first_authors || "Needs verification")}${renderInfoIcon("student_first_authors")}</td>
          <td>${escapeHtml(row.area_chairs || "Needs verification")}${renderInfoIcon("area_chairs_your_univ")}</td>
          <td>${escapeHtml(row.best_paper_awards || "Needs verification")}${renderInfoIcon("best_paper_awards")}</td>
          <td>${escapeHtml(row.criterion_covered || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderBenchmarking(rows) {
  document.querySelector("#benchmarkingBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.institution_or_lab || "Needs verification")}</td>
          <td>${escapeHtml(row.paper_count || "Needs verification")}${renderInfoIcon("institution_paper_counts")}</td>
          <td>${escapeHtml(row.sector || "Needs verification")}</td>
          <td>${escapeHtml(row.comparison_note || "Needs verification")}</td>
          <td>${escapeHtml(row.criterion_covered || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderAuthorBackground(data) {
  document.querySelector("#authorProfilesBody").innerHTML = (data.verified_author_profiles || [])
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.author || "Needs verification")}${renderInfoIcon("institution_rankings")}</td>
          <td>${escapeHtml(row.background || "Needs verification")}</td>
          <td>${escapeHtml(row.university_affiliation || "Needs verification")}</td>
          <td>${escapeHtml(row.expertise || "Needs verification")}</td>
          <td>${escapeHtml(row.accepted_papers || "Needs verification")}${renderInfoIcon("prior_papers_count")}</td>
        </tr>
      `
    )
    .join("");

  document.querySelector("#sectorSplitBody").innerHTML = (data.industry_vs_academia_split || [])
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.category || "Needs verification")}${renderInfoIcon("institution_type")}</td>
          <td>${escapeHtml(row.details || "Needs verification")}</td>
          <td>${escapeHtml(row.data_sensitivity || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");

  document.querySelector("#geographyBody").innerHTML = (data.geographical_distribution || [])
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.region_or_country || "Needs verification")}${renderInfoIcon("regional_aggregation")}</td>
          <td>${escapeHtml(row.papers || "Needs verification")}</td>
          <td>${escapeHtml(row.data_sensitivity || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");

}

function renderSchedule(rows) {
  document.querySelector("#scheduleBody").innerHTML = rows
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(row.data_category || "Needs verification")}</td>
          <td>${escapeHtml(row.update_frequency || "Needs verification")}</td>
          <td>${escapeHtml(row.best_time_to_update || "Needs verification")}</td>
        </tr>
      `
    )
    .join("");
}

function renderSourceGroups(groups) {
  document.querySelector("#sourceGroups").innerHTML = groups
    .map(
      (group) => `
        <article class="source-card">
          <h3>${escapeHtml(group.group || "Needs verification")}</h3>
          <ul class="source-list">
            ${(group.items || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
          </ul>
        </article>
      `
    )
    .join("");
}

function renderSectionNote(selector, value) {
  setText(selector, value || "");
}

function setText(selector, value) {
  document.querySelector(selector).textContent = value;
}

function formatValue(value) {
  if (typeof value === "number") {
    return value.toLocaleString();
  }
  return value || "Needs verification";
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toLocaleString() : "Needs verification";
}

function renderRateBar(value) {
  if (!Number.isFinite(value)) {
    return `<span class="muted">Needs verification</span>`;
  }
  const width = Math.max(0, Math.min(100, value));
  return `<div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div>`;
}

function parseRate(value) {
  const match = String(value || "").match(/(\d+(\.\d+)?)/);
  return match ? Number(match[1]) : NaN;
}

function renderInfoIcon(fieldKey) {
  if (!fieldKey || !sourceMappings[fieldKey]) {
    return "";
  }
  return ` <button type="button" class="info-icon" data-info-field="${escapeHtml(fieldKey)}" aria-label="View data source information">ℹ️</button>`;
}

function getBasicInfoFieldKey(field) {
  const map = {
    "Full name": "full_name",
    "Founded": "founded_year",
    "Organizing body": "organizing_body",
    "CORE ranking": "core_ranking",
    "Primary field": "primary_field"
  };
  return map[field] || "";
}

function getPrestigeFieldKey(metric) {
  const map = {
    "Google Scholar h5-index": "h5_index",
    "Google Scholar ranking": "google_scholar_rank",
    "CORE ranking": "core_ranking",
    "All-time h-index": "all_time_h_index",
    "Citation range": "citation_range_5yr"
  };
  return map[metric] || "";
}

function getReviewFieldKey(dimension) {
  const map = {
    "Main-track review process": "review_model",
    "Area Chair count": "area_chairs_count",
    "Senior Area Chair count": "area_chairs_count",
    "Reviewer consistency / lottery effect": "reviewer_lottery_effect",
    "AI-assisted review risk": "ai_assisted_reviews"
  };
  return map[dimension] || "";
}

function bindInfoIcons() {
  const tooltip = document.querySelector("#infoTooltip");
  if (!tooltip) {
    return;
  }

  document.querySelectorAll(".info-icon").forEach((icon) => {
    icon.addEventListener("mouseenter", () => showInfoTooltip(icon, tooltip));
    icon.addEventListener("focus", () => showInfoTooltip(icon, tooltip));
    icon.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showInfoTooltip(icon, tooltip);
    });
  });

  document.addEventListener("mouseover", (event) => {
    if (!event.target.closest(".info-icon") && !event.target.closest(".info-tooltip")) {
      hideInfoTooltip(tooltip);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".info-icon") && !event.target.closest(".info-tooltip")) {
      hideInfoTooltip(tooltip);
    }
  });
}

function showInfoTooltip(icon, tooltip) {
  const fieldKey = icon.dataset.infoField;
  const mapping = sourceMappings[fieldKey];
  if (!mapping) {
    return;
  }

  const sourceLink = /^https?:\/\//i.test(mapping.source_url)
    ? `<a href="${escapeHtml(mapping.source_url)}" target="_blank" rel="noreferrer">${escapeHtml(mapping.source_url)}</a>`
    : `<span>${escapeHtml(mapping.source_url || "Needs verification")}</span>`;

  tooltip.innerHTML = `
    <div class="info-tooltip-title">Source: ${escapeHtml(mapping.source_name || "Needs verification")}</div>
    <div class="info-tooltip-row"><strong>URL:</strong> ${sourceLink}</div>
    <div class="info-tooltip-row"><strong>Last updated:</strong> ${escapeHtml(mapping.last_updated || "Needs verification")}</div>
    <div class="info-tooltip-row"><strong>How to update:</strong> ${escapeHtml(mapping.instructions || "Needs verification")}</div>
  `;
  tooltip.hidden = false;

  const rect = icon.getBoundingClientRect();
  const top = window.scrollY + rect.bottom + 8;
  const left = Math.min(window.scrollX + rect.left, window.scrollX + window.innerWidth - 360);
  tooltip.style.top = `${top}px`;
  tooltip.style.left = `${Math.max(12, left)}px`;
}

function hideInfoTooltip(tooltip) {
  tooltip.hidden = true;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
