const DATA_PATHS = {
  profiles: "../data/venue_profiles.json?v=20260514-9",
  sourceMappings: "../data/source_mappings.json?v=20260514-4",
  openreviewIndex: "../data/openreview_summary_index.json?v=20260514-1"
};

let sourceMappings = {};

const params = new URLSearchParams(window.location.search);
const venueId = params.get("id") || "neurips";

init();

async function init() {
  try {
    const [profilesData, mappingsData, openreviewIndex] = await Promise.all([
      fetchJson(DATA_PATHS.profiles),
      fetchJson(DATA_PATHS.sourceMappings),
      fetchJson(DATA_PATHS.openreviewIndex)
    ]);
    sourceMappings = mappingsData || {};
    const profile = profilesData.profiles.find((item) => item.venue_id === venueId);
    if (!profile) {
      throw new Error(`No venue profile found for ${venueId}`);
    }
    const cachedOpenReview = await loadOpenReviewSummary(openreviewIndex, venueId);
    const mergedProfile = applyOpenReviewOverlay(profile, cachedOpenReview || {});
    renderProfile(mergedProfile);
    renderOpenReviewSnapshot(cachedOpenReview || {});
    pruneSections();
    bindInfoIcons();
    refreshWithLiveOpenReview(profile, cachedOpenReview);
  } catch (error) {
    document.querySelector("#profileRoot").innerHTML = `
      <div class="error">
        Venue profile could not be loaded. Confirm the venue exists in <strong>data/venue_profiles.json</strong>
        and open this page through the local web server.
      </div>
    `;
  }
}

async function loadOpenReviewSummary(indexData, targetVenueId) {
  const venues = indexData?.venues || [];
  const match = venues.find((item) => item.hub_venue_id === targetVenueId && item.output_summary);
  if (!match) {
    return null;
  }

  const relativePath = String(match.output_summary).replace(/^data[\\/]/i, "../data/");
  const cacheBust = encodeURIComponent(match.last_synced_utc || "latest");
  return fetchJson(`${relativePath}?v=${cacheBust}`);
}

async function refreshWithLiveOpenReview(profile, cachedOpenReview) {
  const liveOpenReview = await loadLiveOpenReviewBundle(profile.openreview || {});
  if (!liveOpenReview) {
    return;
  }

  const mergedOpenReview = mergeOpenReviewData(liveOpenReview, cachedOpenReview);
  const mergedProfile = applyOpenReviewOverlay(profile, mergedOpenReview);
  renderProfile(mergedProfile);
  renderOpenReviewSnapshot(mergedOpenReview);
  pruneSections();
  bindInfoIcons();
}

function applyOpenReviewOverlay(profile, openreviewData) {
  if (!profile || venueId !== "neurips") {
    return profile;
  }

  const merged = JSON.parse(JSON.stringify(profile));
  const summary = openreviewData?.summary || {};
  const historyByYear = openreviewData?.historyByYear || {};
  const presentation = summary.presentation_breakdown_public || {};
  const acceptedCount = summary.accepted_paper_count_public;

  if (merged.known_metrics?.accepted_papers_2025 && Number.isFinite(acceptedCount)) {
    merged.known_metrics.accepted_papers_2025.value = acceptedCount;
    merged.known_metrics.accepted_papers_2025.source_status = "OpenReview public accepted-note count";
  }

  const row2025 = (merged.submission_acceptance_statistics || []).find((row) => row.year === "2025");
  if (row2025) {
    row2025.total_acceptances = Number.isFinite(acceptedCount)
      ? formatNumber(acceptedCount)
      : row2025.total_acceptances;
    row2025.oral_papers = Number.isFinite(presentation.oral) ? formatNumber(presentation.oral) : row2025.oral_papers;
    row2025.spotlight_papers = Number.isFinite(presentation.spotlight) ? formatNumber(presentation.spotlight) : row2025.spotlight_papers;
    row2025.poster_papers = Number.isFinite(presentation.poster) ? formatNumber(presentation.poster) : row2025.poster_papers;
    row2025.source = "Official NeurIPS submissions; OpenReview public accepted-note sync for accepted, oral, spotlight, and poster counts";
    row2025.verification_status = "OpenReview overlay applied for public accepted-paper and presentation-label counts";
  }

  for (const row of merged.submission_acceptance_statistics || []) {
    const liveYear = historyByYear[row.year];
    if (!liveYear) {
      continue;
    }

    const livePresentation = liveYear.presentation_breakdown_public || {};
    if (Number.isFinite(liveYear.accepted_paper_count_public)) {
      row.total_acceptances = formatNumber(liveYear.accepted_paper_count_public);
    }
    if (Number.isFinite(livePresentation.oral)) {
      row.oral_papers = formatNumber(livePresentation.oral);
    }
    if (Number.isFinite(livePresentation.spotlight)) {
      row.spotlight_papers = formatNumber(livePresentation.spotlight);
    }
    if (Number.isFinite(livePresentation.poster)) {
      row.poster_papers = formatNumber(livePresentation.poster);
    }
    row.source = "Official NeurIPS submissions where needed; OpenReview live accepted-note fetch for acceptance and presentation-label counts";
    row.verification_status = `OpenReview live overlay applied for ${row.year}`;
  }

  if (Array.isArray(summary.top_keywords_public) && summary.top_keywords_public.length >= 3) {
    merged.trending_topic_highlights = summary.top_keywords_public.slice(0, 3).map((item, index) => ({
      rank: `#${index + 1}`,
      topic: item.keyword || "Needs verification",
      share: `${formatNumber(item.papers)} keyword-tagged papers`
    }));
  }

  return merged;
}

function mergeOpenReviewData(liveData, cachedData) {
  if (!liveData && !cachedData) {
    return null;
  }
  if (!liveData) {
    return {
      ...(cachedData || {}),
      _mode: "cached",
      _status_note: "Showing the last synced OpenReview cache because a live fetch was not available."
    };
  }

  const merged = {
    ...(cachedData || {}),
    ...liveData,
    summary: {
      ...(cachedData?.summary || {}),
      ...(liveData.summary || {})
    },
    historyByYear: {
      ...(cachedData?.historyByYear || {}),
      ...(liveData.historyByYear || {})
    },
    _mode: "live",
    _status_note: "Live OpenReview data loaded directly in the dashboard."
  };
  return merged;
}

async function loadLiveOpenReviewBundle(config) {
  if (!config?.group_pattern || !Array.isArray(config.years) || !config.years.length) {
    return null;
  }

  const apiBase = config.api_base || "https://api2.openreview.net";
  const historyByYear = {};
  let snapshotSummary = null;
  let anyLive = false;

  for (const year of config.years) {
    const openreviewVenueId = String(config.group_pattern).replace("{year}", year);
    const yearSummary = await summarizeOpenReviewVenue(apiBase, openreviewVenueId, year === config.snapshot_year);
    if (!yearSummary) {
      continue;
    }
    historyByYear[String(year)] = yearSummary;
    if (year === config.snapshot_year) {
      snapshotSummary = yearSummary;
    }
    anyLive = true;
  }

  if (!anyLive) {
    return null;
  }

  return {
    integration: "OpenReview live browser fetch",
    openreview_venue_id: String(config.group_pattern).replace("{year}", config.snapshot_year || config.years[0]),
    last_synced_utc: new Date().toISOString(),
    summary: snapshotSummary || {},
    historyByYear
  };
}

async function summarizeOpenReviewVenue(apiBase, openreviewVenueId, includeDeepFields) {
  const acceptedNotes = await fetchAllOpenReviewNotesByVenue(apiBase, openreviewVenueId);
  if (!acceptedNotes) {
    return null;
  }

  const presentation = { oral: 0, spotlight: 0, poster: 0, other: 0 };
  const uniqueAuthors = new Set();
  let authorSlots = 0;
  const keywordCounts = new Map();
  const areaCounts = new Map();

  for (const note of acceptedNotes) {
    const content = note.content || {};
    const venueLabel = contentValue(content.venue) || "";
    const bucket = inferPresentationBucket(venueLabel);
    presentation[bucket] = (presentation[bucket] || 0) + 1;

    if (!includeDeepFields) {
      continue;
    }

    const authors = contentValue(content.authors) || [];
    const keywords = contentValue(content.keywords) || [];
    const primaryArea = contentValue(content.primary_area) || "";

    for (const author of authors) {
      uniqueAuthors.add(author);
    }
    authorSlots += authors.length;

    for (const keyword of keywords) {
      if (!keyword) {
        continue;
      }
      keywordCounts.set(String(keyword), (keywordCounts.get(String(keyword)) || 0) + 1);
    }

    if (primaryArea) {
      areaCounts.set(String(primaryArea), (areaCounts.get(String(primaryArea)) || 0) + 1);
    }
  }

  return {
    openreview_venue_id: openreviewVenueId,
    accepted_paper_count_public: acceptedNotes.length,
    unique_authors_public: includeDeepFields ? uniqueAuthors.size : undefined,
    author_slots_public: includeDeepFields ? authorSlots : undefined,
    average_authors_per_paper_public: includeDeepFields && acceptedNotes.length
      ? roundToTwo(authorSlots / acceptedNotes.length)
      : undefined,
    presentation_breakdown_public: presentation,
    top_keywords_public: includeDeepFields ? topEntries(keywordCounts, "keyword") : [],
    top_primary_areas_public: includeDeepFields ? topEntries(areaCounts, "area") : []
  };
}

async function fetchAllOpenReviewNotesByVenue(apiBase, openreviewVenueId) {
  const batchSize = 1000;
  const notes = [];
  let offset = 0;
  let total = null;

  while (true) {
    const query = new URLSearchParams({
      "content.venueid": openreviewVenueId,
      limit: String(batchSize),
      offset: String(offset)
    });
    const payload = await fetchOpenReviewJson(`${apiBase}/notes?${query.toString()}`);
    if (!payload) {
      return null;
    }

    const batch = payload.notes || [];
    if (!batch.length) {
      break;
    }

    notes.push(...batch);
    total = Number.isFinite(payload.count) ? payload.count : total;
    offset += batch.length;

    if ((Number.isFinite(total) && offset >= total) || batch.length < batchSize) {
      break;
    }
  }

  return notes;
}

async function fetchOpenReviewJson(url, attempt = 0) {
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) {
      if (response.status === 429 && attempt < 2) {
        await wait(900 * (attempt + 1));
        return fetchOpenReviewJson(url, attempt + 1);
      }
      return null;
    }
    return response.json();
  } catch (error) {
    return null;
  }
}

function topEntries(map, labelKey) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([label, papers]) => ({ [labelKey]: label, papers }));
}

function inferPresentationBucket(venueLabel) {
  const text = String(venueLabel || "").toLowerCase();
  if (text.includes("oral")) {
    return "oral";
  }
  if (text.includes("spotlight")) {
    return "spotlight";
  }
  if (text.includes("poster")) {
    return "poster";
  }
  return "other";
}

function contentValue(value) {
  return value && typeof value === "object" && "value" in value ? value.value : value;
}

function roundToTwo(value) {
  return Math.round(value * 100) / 100;
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}`);
  }
  return response.json();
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

function renderOpenReviewSnapshot(data) {
  const summary = data.summary || {};
  const metricsRoot = document.querySelector("#openreviewSnapshotMetrics");
  const bodyRoot = document.querySelector("#openreviewSnapshotBody");
  const noteRoot = document.querySelector("#openreviewSnapshotNote");
  if (!metricsRoot || !bodyRoot || !noteRoot) {
    return;
  }

  metricsRoot.innerHTML = [
    ["Accepted public notes", summary.accepted_paper_count_public],
    ["Public submission-side records", summary.submission_count_public],
    ["Unique authors", summary.unique_authors_public],
    ["Author slots", summary.author_slots_public]
  ]
    .map(
      ([label, value]) => `
        <article class="metric-card mini-metric">
          <span>${escapeHtml(label)}</span>
          <strong>${escapeHtml(formatValue(value))}</strong>
        </article>
      `
    )
    .join("");

  const presentation = summary.presentation_breakdown_public || {};
  const topAreas = (summary.top_primary_areas_public || [])
    .slice(0, 3)
    .map((item) => `${item.area}: ${item.papers}`)
    .join(" | ");

  bodyRoot.innerHTML = `
    <tr>
      <td>Source mode</td>
      <td>${escapeHtml(data._mode || "cached")}</td>
    </tr>
    <tr>
      <td>Last synced</td>
      <td>${escapeHtml(data.last_synced_utc || "Needs verification")}</td>
    </tr>
    <tr>
      <td>Presentation breakdown</td>
      <td>${escapeHtml(`Oral ${presentation.oral ?? "Needs verification"} | Spotlight ${presentation.spotlight ?? "Needs verification"} | Poster ${presentation.poster ?? "Needs verification"}`)}</td>
    </tr>
    <tr>
      <td>Top primary areas</td>
      <td>${escapeHtml(topAreas || "Needs verification")}</td>
    </tr>
    <tr>
      <td>OpenReview venue ID</td>
      <td>${escapeHtml(data.openreview_venue_id || "Needs verification")}</td>
    </tr>
  `;

  noteRoot.textContent = data._status_note || "This panel is pulled from the latest OpenReview sync output for supported venues and is used for venue monitoring and evidence collection inside the main dashboard workflow. Accepted-note and presentation-label counts are also overlaid into the NeurIPS statistics row.";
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
