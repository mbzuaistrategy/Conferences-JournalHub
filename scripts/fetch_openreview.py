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
    return cleaned or "Needs verification"


def classify_institution(name: str) -> str:
    lowered = name.lower()
    if any(keyword in lowered for keyword in INDUSTRY_KEYWORDS):
        return "Industry"
    if any(keyword in lowered for keyword in ACADEMIA_KEYWORDS):
        return "Academia"
    if any(keyword in lowered for keyword in RESEARCH_INSTITUTE_KEYWORDS):
        return "Research institute / nonprofit"
    return "Needs verification"


def token_themes(title: str, abstract: str) -> list[str]:
    text = f"{title} {abstract}".lower()
    text = re.sub(r"[^a-z0-9\s-]", " ", text)
    tokens = [token for token in text.split() if len(token) > 2 and token not in STOPWORDS]
    return tokens[:20]


def build_analytics(records: list[dict[str, Any]], mapping: dict[str, Any], mode: str, selected_group_id: str, fields_missing: list[str]) -> dict[str, Any]:
    total_records = len(records)
    accepted_papers = sum(1 for record in records if str(record["decision"]).lower().startswith("accepted"))
    missing_fields_count = 0
    verification_needed_count = 0

    recurring_authors = Counter()
    institution_counter = Counter()
    affiliation_rows = []
    theme_counter = Counter()
    theme_examples: dict[str, list[str]] = defaultdict(list)

    for record in records:
        if record["verification_status"] == "Needs verification":
            verification_needed_count += 1

        for field in CORE_FIELDS:
            value = record.get(field, "Needs verification")
            if value == "Needs verification" or value == ["Needs verification"]:
                missing_fields_count += 1

        for author in record.get("authors", []):
            if author != "Needs verification":
                recurring_authors[author] += 1

        for affiliation in record.get("affiliations", []):
            if affiliation != "Needs verification":
                normalized = normalize_institution(affiliation)
                institution_counter[normalized] += 1
                affiliation_rows.append(normalized)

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

    top_institutions = [
        {
            "institution": institution,
            "paper_count": count,
            "verification_status": "Needs verification",
        }
        for institution, count in institution_counter.most_common(25)
    ]

    if not affiliation_rows:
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
            "recurring_authors": recurring_rows,
            "top_institutions": top_institutions,
            "industry_vs_academia_split": sector_split,
            "research_themes": research_themes,
            "geographic_distribution": geographic_distribution,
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
            "recurring_authors": [],
            "top_institutions": [],
            "industry_vs_academia_split": [
                {
                    "category": "Needs verification",
                    "paper_count": "Needs verification",
                    "notes": error_message,
                    "verification_status": "Needs verification",
                }
            ],
            "research_themes": [],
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
