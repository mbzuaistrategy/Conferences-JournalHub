from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_MAP_PATH = ROOT / "data" / "openreview_venue_map.json"
DEFAULT_JSON_PATH = ROOT / "data" / "openreview_papers.json"
DEFAULT_CSV_PATH = ROOT / "data" / "openreview_papers.csv"
DEFAULT_STATUS_PATH = ROOT / "data" / "openreview_fetch_status.json"
DEFAULT_ANALYTICS_PATH = ROOT / "data" / "openreview_analytics.json"
DEFAULT_API_BASE = "https://api2.openreview.net"
MAX_AUTHOR_PROFILES = 5000
MAX_TOP_INSTITUTIONS = 50

INSTITUTION_ALIASES = {
    "sun yat-sen university": "Sun Yat-Sen University",
    "sun yat sen university": "Sun Yat-Sen University",
    "sun yat-sen university, sun yat-sen university": "Sun Yat-Sen University",
    "sunyat-sen university": "Sun Yat-Sen University",
    "university of california berkeley": "University of California, Berkeley",
    "uc berkeley": "University of California, Berkeley",
    "tsinghua university, tsinghua university": "Tsinghua University",
    "harbin institute of technology (shenzhen": "Harbin Institute of Technology (Shenzhen)",
    "department of computer science and engineering, the chinese university of hong kong": "Chinese University of Hong Kong",
    "the chinese university of hong kong": "Chinese University of Hong Kong",
    "korea advanced institute of science & technology": "KAIST",
    "mohamed bin zayed university of artificial intelligence": "Mohamed bin Zayed University of Artificial Intelligence",
}

CORE_FIELDS = [
    "venue",
    "year",
    "paper_id",
    "forum_id",
    "title",
    "authors",
    "affiliations",
    "abstract",
    "keywords",
    "subject_areas",
    "decision",
    "status",
    "openreview_url",
    "source",
    "fetch_date",
    "verification_status",
]

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is",
    "it", "of", "on", "or", "our", "that", "the", "their", "this", "to", "towards", "using",
    "via", "with", "we", "your"
}

INDUSTRY_KEYWORDS = {
    "google", "meta", "openai", "microsoft", "amazon", "apple", "nvidia", "ibm", "adobe",
    "bytedance", "alibaba", "tencent", "huawei", "intel", "qualcomm", "samsung", "salesforce"
}
ACADEMIA_KEYWORDS = {
    "university", "universite", "universidad", "universita", "universitat", "college", "school",
    "polytechnic", "institute of technology", "academy"
}
RESEARCH_INSTITUTE_KEYWORDS = {
    "research", "laboratory", "laboratories", "lab", "inria", "max planck", "riken", "mila",
    "vector institute", "allen institute"
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch OpenReview paper metadata for a venue/year and export dashboard-ready files."
    )
    parser.add_argument("--venue", required=True, help="Venue display name, for example: NeurIPS")
    parser.add_argument("--year", required=True, type=int, help="Conference or journal cycle year, for example: 2025")
    parser.add_argument("--map-path", default=str(DEFAULT_MAP_PATH), help="Path to the OpenReview venue mapping file.")
    parser.add_argument("--output-json", default=str(DEFAULT_JSON_PATH), help="Path for data/openreview_papers.json")
    parser.add_argument("--output-csv", default=str(DEFAULT_CSV_PATH), help="Path for data/openreview_papers.csv")
    parser.add_argument("--status-json", default=str(DEFAULT_STATUS_PATH), help="Path for data/openreview_fetch_status.json")
    parser.add_argument("--analytics-json", default=str(DEFAULT_ANALYTICS_PATH), help="Path for data/openreview_analytics.json")
    return parser.parse_args()


class OpenReviewGateway:
    """Use openreview-py when available, then fall back to the raw API v2."""

    def __init__(self, api_base: str) -> None:
        self.api_base = api_base.rstrip("/")
        self.client = None
        self.mode = "raw_api_v2"
        try:
            import openreview  # type: ignore

            self.client = openreview.api.OpenReviewClient(baseurl=self.api_base)
            self.mode = "openreview-py + API v2"
        except Exception:
            self.client = None

    def get_group(self, group_id: str) -> dict[str, Any] | None:
        if self.client is not None:
            try:
                group = self.client.get_group(group_id)
                return normalize_openreview_object(group)
            except Exception:
                pass
        return raw_get_group(self.api_base, group_id)

    def get_all_notes(
        self,
        *,
        invitation: str | None = None,
        content: dict[str, str] | None = None,
    ) -> list[dict[str, Any]]:
        if self.client is not None:
            try:
                notes = self.client.get_all_notes(invitation=invitation, content=content)
                return [normalize_openreview_object(note) for note in notes]
            except Exception:
                pass
        return raw_get_all_notes(self.api_base, invitation=invitation, content=content)

    def get_profile(self, profile_id: str) -> dict[str, Any] | None:
        if self.client is not None:
            try:
                profile = self.client.get_profile(profile_id)
                return normalize_openreview_object(profile)
            except Exception:
                pass
        return raw_get_profile(self.api_base, profile_id)


def normalize_openreview_object(value: Any) -> Any:
    if hasattr(value, "to_json"):
        return value.to_json()
    if isinstance(value, list):
        return [normalize_openreview_object(item) for item in value]
    if isinstance(value, dict):
        return {key: normalize_openreview_object(item) for key, item in value.items()}
    return value


def raw_fetch_json(url: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "AcademicVenueIntelligenceHub/1.0 (+OpenReview connector)"},
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        return json.load(response)


def raw_get_group(api_base: str, group_id: str) -> dict[str, Any] | None:
    url = f"{api_base}/groups?id={urllib.parse.quote(group_id, safe='')}"
    payload = raw_fetch_json(url)
    groups = payload.get("groups", [])
    return groups[0] if groups else None


def raw_get_all_notes(
    api_base: str,
    *,
    invitation: str | None = None,
    content: dict[str, str] | None = None,
    batch_size: int = 1000,
) -> list[dict[str, Any]]:
    notes: list[dict[str, Any]] = []
    offset = 0

    while True:
        query: dict[str, str] = {"limit": str(batch_size), "offset": str(offset)}
        if invitation:
            query["invitation"] = invitation
        if content:
            for key, value in content.items():
                query[f"content.{key}"] = value

        url = f"{api_base}/notes?{urllib.parse.urlencode(query)}"
        payload = raw_fetch_json(url)
        batch = payload.get("notes", [])
        if not batch:
            break
        notes.extend(batch)
        if len(batch) < batch_size:
            break
        offset += batch_size

    return notes


def raw_get_profile(api_base: str, profile_id: str) -> dict[str, Any] | None:
    url = f"{api_base}/profiles?id={urllib.parse.quote(profile_id, safe='')}"
    payload = raw_fetch_json(url)
    profiles = payload.get("profiles", [])
    return profiles[0] if profiles else None


def content_value(value: Any) -> Any:
    if isinstance(value, dict) and "value" in value:
        return value["value"]
    return value


def load_mapping(map_path: Path, venue: str, year: int) -> dict[str, Any]:
    mapping = json.loads(map_path.read_text(encoding="utf-8"))
    for entry in mapping.get("venues", []):
        if str(entry.get("venue", "")).lower() == venue.lower() and int(entry.get("year")) == year:
            return entry
    raise SystemExit(f"No OpenReview mapping found for venue={venue!r}, year={year}.")


def unique_keep_order(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        if not value or value in seen or value == "Needs verification":
            continue
        seen.add(value)
        result.append(value)
    return result


def try_group_candidates(gateway: OpenReviewGateway, mapping: dict[str, Any]) -> tuple[dict[str, Any] | None, str]:
    group_candidates = unique_keep_order(
        [
            str(mapping.get("group_id", "")),
            str(mapping.get("note_venueid", "")),
            f"{mapping.get('group_id', '')}/Conference",
            f"{mapping.get('group_id', '')}/Journal",
        ]
    )
    for group_id in group_candidates:
        group = gateway.get_group(group_id)
        if group:
            return group, group_id
    return None, str(mapping.get("group_id", "Needs verification"))


def fetch_accepted_notes(
    gateway: OpenReviewGateway,
    mapping: dict[str, Any],
    group_id_used: str,
) -> tuple[list[dict[str, Any]], str]:
    accepted_invitation = str(mapping.get("accepted_invitation_id", "Needs verification"))
    if accepted_invitation and accepted_invitation != "Needs verification":
        notes = gateway.get_all_notes(invitation=accepted_invitation)
        if notes:
            return notes, accepted_invitation

    venueid_candidates = unique_keep_order(
        [
            str(mapping.get("note_venueid", "")),
            group_id_used,
            f"{group_id_used}/Conference",
            f"{group_id_used}/Journal",
        ]
    )

    best_notes: list[dict[str, Any]] = []
    best_candidate = "Needs verification"
    for candidate in venueid_candidates:
        notes = gateway.get_all_notes(content={"venueid": candidate})
        if len(notes) > len(best_notes):
            best_notes = notes
            best_candidate = candidate
    return best_notes, best_candidate


def normalize_list_field(value: Any) -> list[str]:
    raw = content_value(value)
    if isinstance(raw, list):
        return [str(item).strip() for item in raw if str(item).strip()]
    if isinstance(raw, str) and raw.strip():
        return [raw.strip()]
    return []


def normalize_string_field(value: Any) -> str:
    raw = content_value(value)
    if raw is None:
        return "Needs verification"
    text = str(raw).strip()
    return text or "Needs verification"


def extract_affiliations(content: dict[str, Any]) -> list[str]:
    explicit_keys = [
        "affiliations",
        "author_affiliations",
        "institution",
        "institutions",
        "author_institutions",
    ]
    for key in explicit_keys:
        values = normalize_list_field(content.get(key))
        if values:
            return values
    return []


def extract_author_ids(content: dict[str, Any]) -> list[str]:
    return normalize_list_field(content.get("authorids"))


def extract_subject_areas(content: dict[str, Any]) -> list[str]:
    values = normalize_list_field(content.get("subject_areas"))
    if values:
        return values
    primary_area = normalize_string_field(content.get("primary_area"))
    if primary_area != "Needs verification":
        return [primary_area]
    return []


def infer_decision(
    forum_id: str,
    accepted_forums: set[str],
    rejected_forums: set[str],
    decision_by_forum: dict[str, str],
) -> tuple[str, str]:
    if forum_id in decision_by_forum:
        decision = decision_by_forum[forum_id]
        return decision, decision
    if forum_id in accepted_forums:
        return "Accepted", "Accepted"
    if forum_id in rejected_forums:
        return "Rejected", "Rejected"
    return "Needs verification", "Needs verification"


def build_records(
    venue: str,
    year: int,
    submissions: list[dict[str, Any]],
    accepted_notes: list[dict[str, Any]],
    rejected_notes: list[dict[str, Any]],
    decision_notes: list[dict[str, Any]],
    gateway_mode: str,
) -> list[dict[str, Any]]:
    accepted_forums = {str(note.get("forum") or note.get("id") or "") for note in accepted_notes}
    rejected_forums = {str(note.get("forum") or note.get("id") or "") for note in rejected_notes}
    decision_by_forum: dict[str, str] = {}

    for note in decision_notes:
        forum_id = str(note.get("forum") or note.get("id") or "")
        content = note.get("content", {})
        decision_text = normalize_string_field(
            content.get("decision") or content.get("recommendation") or content.get("title")
        )
        if forum_id:
            decision_by_forum[forum_id] = decision_text

    fetch_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    base_notes = submissions or accepted_notes
    records: list[dict[str, Any]] = []

    for note in base_notes:
        content = note.get("content", {})
        forum_id = str(note.get("forum") or note.get("id") or "")
        paper_id = str(note.get("id") or forum_id or "Needs verification")
        title = normalize_string_field(content.get("title"))
        authors = normalize_list_field(content.get("authors"))
        author_ids = extract_author_ids(content)
        affiliations = extract_affiliations(content)
        abstract = normalize_string_field(content.get("abstract"))
        keywords = normalize_list_field(content.get("keywords"))
        subject_areas = extract_subject_areas(content)
        decision, status = infer_decision(forum_id, accepted_forums, rejected_forums, decision_by_forum)
        openreview_url = f"https://openreview.net/forum?id={forum_id}" if forum_id else "Needs verification"

        record = {
            "venue": venue,
            "year": year,
            "paper_id": paper_id or "Needs verification",
            "forum_id": forum_id or "Needs verification",
            "title": title,
            "authors": authors or ["Needs verification"],
            "author_ids": author_ids or ["Needs verification"],
            "affiliations": affiliations or ["Needs verification"],
            "abstract": abstract,
            "keywords": keywords or ["Needs verification"],
            "subject_areas": subject_areas or ["Needs verification"],
            "decision": decision,
            "status": status,
            "openreview_url": openreview_url,
            "source": f"OpenReview ({gateway_mode})",
            "fetch_date": fetch_date,
            "verification_status": "Needs verification",
        }

        required_values = [
            record["paper_id"],
            record["forum_id"],
            record["title"],
            record["authors"],
            record["abstract"],
            record["decision"],
            record["status"],
            record["openreview_url"],
        ]
        if not any(value == "Needs verification" or value == ["Needs verification"] for value in required_values):
            record["verification_status"] = "Fetched from OpenReview"

        records.append(record)

    return records


def normalize_institution(name: str) -> str:
    cleaned = re.sub(r"\s+", " ", name.strip())
    cleaned = re.sub(r"^[^A-Za-z0-9]+|[^A-Za-z0-9]+$", "", cleaned)
    if not cleaned:
        return "Needs verification"
    alias_key = cleaned.lower()
    if alias_key in INSTITUTION_ALIASES:
        return INSTITUTION_ALIASES[alias_key]
    return cleaned


def extract_profile_row_name(value: Any) -> str:
    raw = content_value(value)
    if isinstance(raw, dict):
        for key in ("name", "institution", "affiliation", "organization", "employer", "company", "school", "university"):
            candidate = raw.get(key)
            if isinstance(candidate, str) and candidate.strip():
                return normalize_institution(candidate)
            if isinstance(candidate, dict):
                nested_name = candidate.get("name")
                if isinstance(nested_name, str) and nested_name.strip():
                    return normalize_institution(nested_name)
    if isinstance(raw, str):
        return normalize_institution(raw)
    return "Needs verification"


def dedupe_profile_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[str, int, Any, str]] = set()
    deduped: list[dict[str, Any]] = []
    for row in rows:
        institution = normalize_institution(str(row.get("institution", "Needs verification")))
        if institution == "Needs verification":
            continue
        key = (
            institution,
            int(row.get("start", 0) or 0),
            row.get("end"),
            str(row.get("position", "Needs verification")),
        )
        if key in seen:
            continue
        seen.add(key)
        deduped.append(
            {
                "institution": institution,
                "institution_type": classify_institution(institution),
                "position": str(row.get("position", "Needs verification")) or "Needs verification",
                "start": int(row.get("start", 0) or 0),
                "end": row.get("end"),
                "source": str(row.get("source", "Needs verification")) or "Needs verification",
            }
        )
    deduped.sort(
        key=lambda item: (
            0 if item.get("end") is None else 1,
            -(int(item.get("end", 0) or 0) if item.get("end") is not None else 9999),
            -int(item.get("start", 0) or 0),
        )
    )
    return deduped


def extract_current_profile_affiliations(profile: dict[str, Any]) -> list[dict[str, Any]]:
    content = profile.get("content", {}) if isinstance(profile, dict) else {}
    rows: list[dict[str, Any]] = []
    candidate_keys = [
        "institution",
        "institutions",
        "affiliation",
        "affiliations",
        "current_affiliation",
        "current_affiliations",
        "organization",
        "organizations",
        "employer",
        "employers",
        "employment",
        "education",
        "school",
        "schools",
        "university",
        "universities",
    ]
    for key in candidate_keys:
        raw_value = content_value(content.get(key))
        values = raw_value if isinstance(raw_value, list) else [raw_value]
        for item in values:
            institution_name = extract_profile_row_name(item)
            if institution_name == "Needs verification":
                continue
            position = "Needs verification"
            if isinstance(item, dict):
                position = str(item.get("position") or item.get("title") or item.get("role") or "Needs verification")
            rows.append(
                {
                    "institution": institution_name,
                    "institution_type": classify_institution(institution_name),
                    "position": position,
                    "start": 0,
                    "end": None,
                    "source": f"profile_content:{key}",
                }
            )
    return dedupe_profile_rows(rows)


def classify_institution(name: str) -> str:
    lowered = name.lower()
    normalized = re.sub(r"[^a-z0-9]+", " ", lowered).strip()
    tokens = set(normalized.split())
    if any((keyword in tokens) or (f" {keyword} " in f" {normalized} ") for keyword in INDUSTRY_KEYWORDS):
        return "Industry"
    if any(keyword in lowered for keyword in ACADEMIA_KEYWORDS):
        return "Academia"
    if any(keyword in lowered for keyword in RESEARCH_INSTITUTE_KEYWORDS):
        return "Research institute / nonprofit"
    return "Needs verification"


def summarize_author_background(
    author_paper_counts: Counter,
    author_accepted_counts: Counter,
    author_affiliations: dict[str, Counter],
    author_id_counter: dict[str, Counter],
    author_profiles: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for author, paper_count in author_paper_counts.most_common(25):
        affiliation_counter = author_affiliations.get(author, Counter())
        dominant_affiliation = "Needs verification"
        institution_type = "Needs verification"
        observed_affiliations: list[str] = []
        dominant_author_id = ""
        profile_position = "Needs verification"

        if author_id_counter.get(author):
            dominant_author_id = author_id_counter[author].most_common(1)[0][0]
        if dominant_author_id and dominant_author_id in author_profiles:
            profile = author_profiles[dominant_author_id]
            history_rows = profile.get("history", []) if isinstance(profile, dict) else []
            current_rows = profile.get("current_affiliations", []) if isinstance(profile, dict) else []
            if history_rows:
                dominant_affiliation = history_rows[0].get("institution", "Needs verification")
                institution_type = history_rows[0].get("institution_type", "Needs verification")
                profile_position = history_rows[0].get("position", "Needs verification")
                observed_affiliations = [
                    row.get("institution", "Needs verification")
                    for row in history_rows[:3]
                    if row.get("institution")
                ] or ["Needs verification"]
            elif current_rows:
                dominant_affiliation = current_rows[0].get("institution", "Needs verification")
                institution_type = current_rows[0].get("institution_type", "Needs verification")
                profile_position = current_rows[0].get("position", "Needs verification")
                observed_affiliations = [
                    row.get("institution", "Needs verification")
                    for row in current_rows[:3]
                    if row.get("institution")
                ] or ["Needs verification"]

        if dominant_affiliation == "Needs verification" and affiliation_counter:
            observed_affiliations = [name for name, _count in affiliation_counter.most_common(3)]
            dominant_affiliation = observed_affiliations[0]
            institution_type = classify_institution(dominant_affiliation)

        rows.append(
            {
                "author": author,
                "paper_count": paper_count,
                "accepted_papers": author_accepted_counts.get(author, 0),
                "dominant_affiliation": dominant_affiliation,
                "observed_affiliations": observed_affiliations or ["Needs verification"],
                "institution_type": institution_type,
                "author_id": dominant_author_id or "Needs verification",
                "background": (
                    f"OpenReview-derived authorship summary; latest profile role: {profile_position}"
                    if profile_position != "Needs verification"
                    else "OpenReview-derived authorship summary"
                ),
                "verification_status": (
                    "Fetched from OpenReview"
                    if dominant_affiliation != "Needs verification"
                    else "Needs verification"
                ),
            }
        )
    return rows


def token_themes(title: str, abstract: str) -> list[str]:
    text = f"{title} {abstract}".lower()
    text = re.sub(r"[^a-z0-9\s-]", " ", text)
    tokens = [token for token in text.split() if len(token) > 2 and token not in STOPWORDS]
    return tokens[:20]


def extract_profile_history(profile: dict[str, Any]) -> list[dict[str, Any]]:
    content = profile.get("content", {}) if isinstance(profile, dict) else {}
    history = content_value(content.get("history")) or []
    rows: list[dict[str, Any]] = []
    for entry in history:
        institution = entry.get("institution", {}) or {}
        if not institution.get("name"):
            continue
        institution_name = normalize_institution(str(institution.get("name", "Needs verification")))
        rows.append(
            {
                "institution": institution_name,
                "institution_type": classify_institution(institution_name),
                "position": str(entry.get("position", "Needs verification")) or "Needs verification",
                "start": int(entry.get("start", 0) or 0),
                "end": None if entry.get("end") in (None, "", 0) else int(entry.get("end")),
                "source": "profile_history",
            }
        )
    rows.extend(extract_current_profile_affiliations(profile))
    return dedupe_profile_rows(rows)


def select_profile_institutions_for_year(profile_rows: list[dict[str, Any]], year: int) -> list[dict[str, Any]]:
    matching = [
        row for row in profile_rows
        if row.get("start", 0) <= year and (row.get("end") is None or year <= row.get("end"))
    ]
    if matching:
        return matching
    current_rows = [row for row in profile_rows if row.get("end") is None]
    if current_rows:
        return current_rows
    return profile_rows[:1]


def load_author_profiles(gateway: OpenReviewGateway, records: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    author_id_counter = Counter()
    for record in records:
        valid_authors = [author for author in record.get("authors", []) if author != "Needs verification"]
        valid_author_ids = [author_id for author_id in record.get("author_ids", []) if author_id != "Needs verification"]
        if valid_authors and valid_author_ids and len(valid_authors) == len(valid_author_ids):
            for author_id in valid_author_ids:
                author_id_counter[author_id] += 1

    profiles: dict[str, dict[str, Any]] = {}
    for author_id, _count in author_id_counter.most_common(MAX_AUTHOR_PROFILES):
        try:
            profile = gateway.get_profile(author_id)
        except Exception:
            profile = None
        if profile:
            profiles[author_id] = {
                "history": extract_profile_history(profile),
                "current_affiliations": extract_current_profile_affiliations(profile),
            }
    return profiles


def attach_author_profile_affiliations(
    records: list[dict[str, Any]],
    author_profiles: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    enriched_records: list[dict[str, Any]] = []
    for record in records:
        authors = [author for author in record.get("authors", []) if author != "Needs verification"]
        author_ids = [author_id for author_id in record.get("author_ids", []) if author_id != "Needs verification"]
        derived_rows: list[dict[str, Any]] = []

        if authors and author_ids and len(authors) == len(author_ids):
            for index, author in enumerate(authors):
                author_id = author_ids[index]
                profile_summary = author_profiles.get(author_id, {}) or {}
                history_rows = select_profile_institutions_for_year(
                    profile_summary.get("history", []),
                    int(record.get("year", 0) or 0),
                )
                if history_rows:
                    for history_row in history_rows:
                        institution = history_row.get("institution", "Needs verification")
                        institution_type = history_row.get("institution_type", "Needs verification")
                        position = history_row.get("position", "Needs verification")
                        derived_rows.append(
                                {
                                    "author": author,
                                    "author_id": author_id,
                                    "institution": institution,
                                    "institution_type": institution_type,
                                    "position": position,
                                    "evidence_source": history_row.get("source", "profile_history"),
                                    "verification_status": (
                                        "Fetched from OpenReview"
                                        if institution != "Needs verification"
                                        else "Needs verification"
                                    ),
                            }
                        )
                else:
                    derived_rows.append(
                        {
                            "author": author,
                            "author_id": author_id,
                            "institution": "Needs verification",
                            "institution_type": "Needs verification",
                            "position": "Needs verification",
                            "evidence_source": "profile_missing",
                            "verification_status": "Needs verification",
                        }
                    )

        enriched_records.append(
            {
                **record,
                "derived_author_affiliations": derived_rows,
            }
        )
    return enriched_records


def build_analytics(
    records: list[dict[str, Any]],
    mapping: dict[str, Any],
    mode: str,
    selected_group_id: str,
    fields_missing: list[str],
    author_profiles: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    total_records = len(records)
    accepted_papers = sum(1 for record in records if str(record["decision"]).lower().startswith("accepted"))
    missing_fields_count = 0
    verification_needed_count = 0
    missing_field_counts_by_name = {field: 0 for field in CORE_FIELDS}

    recurring_authors = Counter()
    author_accepted_counts = Counter()
    author_affiliations: dict[str, Counter] = defaultdict(Counter)
    author_id_counter: dict[str, Counter] = defaultdict(Counter)
    institution_counter = Counter()
    affiliation_rows = []
    institution_paper_map: dict[str, set[str]] = defaultdict(set)
    accepted_institution_paper_map: dict[str, set[str]] = defaultdict(set)
    accepted_institution_author_map: dict[str, set[str]] = defaultdict(set)
    sector_paper_map: dict[str, set[str]] = defaultdict(set)
    theme_counter = Counter()
    theme_examples: dict[str, list[str]] = defaultdict(list)

    for record in records:
        if record["verification_status"] == "Needs verification":
            verification_needed_count += 1

        for field in CORE_FIELDS:
            value = record.get(field, "Needs verification")
            if value == "Needs verification" or value == ["Needs verification"]:
                missing_fields_count += 1
                missing_field_counts_by_name[field] += 1

        valid_authors = [author for author in record.get("authors", []) if author != "Needs verification"]
        valid_author_ids = [author_id for author_id in record.get("author_ids", []) if author_id != "Needs verification"]
        valid_affiliations = [affiliation for affiliation in record.get("affiliations", []) if affiliation != "Needs verification"]

        for author in valid_authors:
            if author != "Needs verification":
                recurring_authors[author] += 1
                if str(record.get("decision", "")).lower().startswith("accepted"):
                    author_accepted_counts[author] += 1

        # Map affiliations to authors only when the pairing is explicit enough to avoid inventing matches.
        if valid_authors and valid_affiliations:
            if len(valid_authors) == len(valid_affiliations):
                for index, author in enumerate(valid_authors):
                    author_affiliations[author][normalize_institution(valid_affiliations[index])] += 1
            elif len(valid_authors) == 1 and len(valid_affiliations) == 1:
                author_affiliations[valid_authors[0]][normalize_institution(valid_affiliations[0])] += 1
        if valid_authors and valid_author_ids and len(valid_authors) == len(valid_author_ids):
            for index, author in enumerate(valid_authors):
                author_id_counter[author][valid_author_ids[index]] += 1

        for affiliation in valid_affiliations:
            if affiliation != "Needs verification":
                normalized = normalize_institution(affiliation)
                institution_counter[normalized] += 1
                affiliation_rows.append(normalized)
                institution_paper_map[normalized].add(record.get("paper_id", "Needs verification"))
                sector_paper_map[classify_institution(normalized)].add(record.get("paper_id", "Needs verification"))

        derived_rows = record.get("derived_author_affiliations", []) if isinstance(record.get("derived_author_affiliations"), list) else []
        for derived_row in derived_rows:
            institution = normalize_institution(str(derived_row.get("institution", "Needs verification")))
            if institution == "Needs verification":
                continue
            institution_counter[institution] += 1
            institution_paper_map[institution].add(record.get("paper_id", "Needs verification"))
            sector_paper_map[classify_institution(institution)].add(record.get("paper_id", "Needs verification"))
            if str(record.get("decision", "")).lower().startswith("accepted") or str(record.get("status", "")).lower().startswith("accepted"):
                accepted_institution_paper_map[institution].add(record.get("paper_id", "Needs verification"))
                author_name = str(derived_row.get("author", "")).strip()
                if author_name:
                    accepted_institution_author_map[institution].add(author_name)

        themes = []
        for keyword in record.get("keywords", []):
            if keyword != "Needs verification":
                themes.append(keyword)
        for area in record.get("subject_areas", []):
            if area != "Needs verification":
                themes.append(area)
        if not themes:
            themes = token_themes(record.get("title", ""), record.get("abstract", ""))

        for theme in themes[:8]:
            theme_counter[theme] += 1
            if len(theme_examples[theme]) < 3 and record.get("title") not in theme_examples[theme]:
                theme_examples[theme].append(record.get("title", "Needs verification"))

    recurring_rows = [
        {
            "author": author,
            "paper_count": count,
            "verification_status": "Needs verification" if count and any(record.get("affiliations") == ["Needs verification"] for record in records) else "Fetched from OpenReview",
        }
        for author, count in recurring_authors.most_common(25)
    ]

    all_institutions = list(institution_paper_map.keys()) or [institution for institution, _count in institution_counter.items()]
    top_institutions = [
        {
            "institution": institution,
            "paper_count": len(institution_paper_map.get(institution, set())) or institution_counter.get(institution, 0),
            "institution_type": classify_institution(institution),
            "verification_status": "Fetched from OpenReview" if institution_paper_map.get(institution) else "Needs verification",
            "notes": "Computed from OpenReview paper metadata and author-profile institution history.",
        }
        for institution in all_institutions
    ]
    top_institutions.sort(key=lambda row: int(row.get("paper_count", 0) or 0), reverse=True)
    top_institutions = top_institutions[:MAX_TOP_INSTITUTIONS]
    top_universities = [
        row
        for row in top_institutions
        if classify_institution(str(row.get("institution", ""))) == "Academia"
    ][:MAX_TOP_INSTITUTIONS]
    top_companies = [
        row
        for row in top_institutions
        if classify_institution(str(row.get("institution", ""))) == "Industry"
    ][:MAX_TOP_INSTITUTIONS]
    accepted_top_institutions = [
        {
            "institution": institution,
            "institution_type": classify_institution(institution),
            "accepted_paper_count": len(paper_ids),
            "accepted_paper_percentage": (len(paper_ids) / accepted_papers * 100) if accepted_papers else 0,
            "paper_ids": sorted(paper_ids),
            "authors": sorted(accepted_institution_author_map.get(institution, set())),
            "verification_status": "Fetched from OpenReview",
            "evidence_mode": "OpenReview author-profile history",
        }
        for institution, paper_ids in accepted_institution_paper_map.items()
    ]
    accepted_top_institutions.sort(key=lambda row: int(row.get("accepted_paper_count", 0) or 0), reverse=True)
    accepted_top_institutions = accepted_top_institutions[:MAX_TOP_INSTITUTIONS]
    accepted_top_universities = [
        row
        for row in accepted_top_institutions
        if classify_institution(str(row.get("institution", ""))) == "Academia"
    ][:MAX_TOP_INSTITUTIONS]
    author_background = summarize_author_background(
        recurring_authors,
        author_accepted_counts,
        author_affiliations,
        author_id_counter,
        author_profiles or {},
    )

    if not affiliation_rows:
        if sector_paper_map:
            sector_split = [
                {
                    "category": category,
                    "paper_count": len(paper_ids),
                    "notes": "Derived from OpenReview author-profile institution history when paper affiliations were missing.",
                    "verification_status": "Fetched from OpenReview",
                }
                for category, paper_ids in sorted(sector_paper_map.items(), key=lambda item: len(item[1]), reverse=True)
            ]
        else:
            sector_split = [
                {
                    "category": "Needs verification",
                    "paper_count": "Needs verification",
                    "notes": "Affiliation data was not available in the fetched OpenReview notes.",
                    "verification_status": "Needs verification",
                }
            ]
        geographic_distribution = [
            {
                "location": "Needs verification",
                "paper_count": "Needs verification",
                "notes": "Country or region data was not available in the fetched OpenReview notes.",
                "verification_status": "Needs verification",
            }
        ]
    else:
        sector_counter = Counter(classify_institution(affiliation) for affiliation in affiliation_rows)
        sector_split = [
            {
                "category": category,
                "paper_count": count,
                "notes": "Derived from available affiliation strings. Confirm manually before treating this as final.",
                "verification_status": "Needs verification",
            }
            for category, count in sector_counter.most_common()
        ]
        geographic_distribution = [
            {
                "location": "Needs verification",
                "paper_count": len(affiliation_rows),
                "notes": "Affiliation country parsing is not yet automated.",
                "verification_status": "Needs verification",
            }
        ]

    research_themes = [
        {
            "theme": theme,
            "paper_count": count,
            "example_titles": theme_examples.get(theme, []),
            "verification_status": "Fetched from OpenReview" if theme not in STOPWORDS else "Needs verification",
        }
        for theme, count in theme_counter.most_common(20)
    ]

    fields_retrieved = [field for field in CORE_FIELDS if field not in fields_missing]

    fetch_date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    fetch_status = {
        "venue": mapping["venue"],
        "year": mapping["year"],
        "group_id": mapping.get("group_id", "Needs verification"),
        "selected_group_id": selected_group_id,
        "note_venueid": mapping.get("note_venueid", "Needs verification"),
        "accepted_invitation_id": mapping.get("accepted_invitation_id", "Needs verification"),
        "decision_invitation_id": mapping.get("decision_invitation_id", "Needs verification"),
        "fetch_status": "Completed" if records else "No data yet",
        "last_fetch_date": fetch_date,
        "total_records_fetched": total_records,
        "accepted_papers": accepted_papers,
        "missing_fields_count": missing_fields_count,
        "needs_verification_count": verification_needed_count,
        "source": "OpenReview",
        "source_mode": mode,
        "api_endpoint": DEFAULT_API_BASE,
        "fields_retrieved": fields_retrieved,
        "fields_missing": fields_missing,
        "verification_status": "Needs verification" if fields_missing else "Fetched from OpenReview",
    }

    return {
        "fetch_status": fetch_status,
        "summary": {
            "total_papers_fetched": total_records,
            "accepted_papers": accepted_papers,
            "paper_list_count": total_records,
            "author_count": len(recurring_authors),
            "recurring_authors": recurring_rows,
            "author_background": author_background,
            "top_institutions": top_institutions,
            "top_universities": top_universities,
            "accepted_top_institutions": accepted_top_institutions,
            "accepted_top_universities": accepted_top_universities,
            "top_companies": top_companies,
            "industry_vs_academia_split": sector_split,
            "research_themes": research_themes,
            "geographic_distribution": geographic_distribution,
            "missing_field_counts": missing_field_counts_by_name,
        },
    }


def determine_fields_missing(records: list[dict[str, Any]]) -> list[str]:
    missing = []
    for field in CORE_FIELDS:
        all_missing = True
        for record in records:
            value = record.get(field, "Needs verification")
            if value not in ("Needs verification", ["Needs verification"]):
                all_missing = False
                break
        if all_missing:
            missing.append(field)
    return missing


def write_csv(path: Path, records: list[dict[str, Any]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=CORE_FIELDS)
        writer.writeheader()
        for record in records:
            row = {}
            for field in CORE_FIELDS:
                value = record.get(field, "Needs verification")
                if isinstance(value, list):
                    row[field] = " | ".join(value)
                else:
                    row[field] = value
            writer.writerow(row)


def write_json(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def build_failure_outputs(mapping: dict[str, Any], error_message: str) -> tuple[dict[str, Any], dict[str, Any]]:
    fetch_date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    papers_payload = {
        "venue": mapping["venue"],
        "year": int(mapping["year"]),
        "group_id": mapping.get("group_id", "Needs verification"),
        "selected_group_id": mapping.get("group_id", "Needs verification"),
        "selected_note_venueid": mapping.get("note_venueid", "Needs verification"),
        "source": "OpenReview",
        "source_mode": "Needs verification",
        "fetch_date": fetch_date,
        "records": [],
    }
    analytics = {
        "fetch_status": {
            "venue": mapping["venue"],
            "year": mapping["year"],
            "group_id": mapping.get("group_id", "Needs verification"),
            "selected_group_id": mapping.get("group_id", "Needs verification"),
            "note_venueid": mapping.get("note_venueid", "Needs verification"),
            "selected_note_venueid": mapping.get("note_venueid", "Needs verification"),
            "accepted_invitation_id": mapping.get("accepted_invitation_id", "Needs verification"),
            "decision_invitation_id": mapping.get("decision_invitation_id", "Needs verification"),
            "submission_invitation_id": "Needs verification",
        "fetch_status": "Fetch failed",
        "last_fetch_date": fetch_date,
        "total_records_fetched": 0,
        "accepted_papers": 0,
        "missing_fields_count": len(CORE_FIELDS),
        "needs_verification_count": len(CORE_FIELDS),
            "source": "OpenReview",
            "source_mode": "Needs verification",
            "api_endpoint": DEFAULT_API_BASE,
            "fields_retrieved": [],
            "fields_missing": CORE_FIELDS,
            "verification_status": "Needs verification",
            "error": error_message,
        },
        "summary": {
            "total_papers_fetched": 0,
            "accepted_papers": 0,
            "paper_list_count": 0,
            "author_count": 0,
            "recurring_authors": [],
            "author_background": [],
            "top_institutions": [],
            "top_universities": [],
            "accepted_top_institutions": [],
            "accepted_top_universities": [],
            "top_companies": [],
            "industry_vs_academia_split": [
                {
                    "category": "Needs verification",
                    "paper_count": "Needs verification",
                    "notes": error_message,
                    "verification_status": "Needs verification",
                }
            ],
            "research_themes": [],
            "missing_field_counts": {field: 1 for field in CORE_FIELDS},
            "geographic_distribution": [
                {
                    "location": "Needs verification",
                    "paper_count": "Needs verification",
                    "notes": error_message,
                    "verification_status": "Needs verification",
                }
            ],
        },
    }
    return papers_payload, analytics


def main() -> int:
    args = parse_args()
    mapping = load_mapping(Path(args.map_path), args.venue, args.year)
    gateway = OpenReviewGateway(DEFAULT_API_BASE)

    try:
        group, selected_group_id = try_group_candidates(gateway, mapping)
        submission_invitation = "Needs verification"
        rejected_venueid = "Needs verification"
        decision_invitation = str(mapping.get("decision_invitation_id", "Needs verification"))

        if group:
            group_content = group.get("content", {})
            submission_invitation = str(content_value(group_content.get("submission_id")) or "Needs verification")
            rejected_venueid = str(content_value(group_content.get("rejected_venue_id")) or "Needs verification")
            if decision_invitation == "Needs verification":
                decision_invitation = str(content_value(group_content.get("decision_invitation_id")) or "Needs verification")

        accepted_notes, selected_note_venueid = fetch_accepted_notes(gateway, mapping, selected_group_id)
        submissions = (
            gateway.get_all_notes(invitation=submission_invitation)
            if submission_invitation != "Needs verification"
            else []
        )
        rejected_notes = (
            gateway.get_all_notes(content={"venueid": rejected_venueid})
            if rejected_venueid != "Needs verification"
            else []
        )
        decision_notes = (
            gateway.get_all_notes(invitation=decision_invitation)
            if decision_invitation != "Needs verification"
            else []
        )

        records = build_records(
            mapping["venue"],
            int(mapping["year"]),
            submissions,
            accepted_notes,
            rejected_notes,
            decision_notes,
            gateway.mode,
        )

        fields_missing = determine_fields_missing(records or [{field: "Needs verification" for field in CORE_FIELDS}])
        analytics = build_analytics(records, mapping, gateway.mode, selected_group_id, fields_missing)
        analytics["fetch_status"]["selected_note_venueid"] = selected_note_venueid or "Needs verification"
        analytics["fetch_status"]["submission_invitation_id"] = submission_invitation

        papers_payload = {
            "venue": mapping["venue"],
            "year": int(mapping["year"]),
            "group_id": mapping.get("group_id", "Needs verification"),
            "selected_group_id": selected_group_id,
            "selected_note_venueid": selected_note_venueid or "Needs verification",
            "source": "OpenReview",
            "source_mode": gateway.mode,
            "fetch_date": analytics["fetch_status"]["last_fetch_date"],
            "records": records,
        }
    except Exception as exc:
        papers_payload, analytics = build_failure_outputs(mapping, f"{type(exc).__name__}: {exc}")

    write_json(Path(args.output_json), papers_payload)
    write_csv(Path(args.output_csv), papers_payload["records"])
    write_json(Path(args.status_json), analytics["fetch_status"])
    write_json(Path(args.analytics_json), analytics)

    print(f"Fetched {len(papers_payload['records'])} records for {mapping['venue']} {mapping['year']}.")
    print(f"JSON: {args.output_json}")
    print(f"CSV: {args.output_csv}")
    print(f"Status: {args.status_json}")
    print(f"Analytics: {args.analytics_json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
