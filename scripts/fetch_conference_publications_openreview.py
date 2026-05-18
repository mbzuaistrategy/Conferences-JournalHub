from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from fetch_openreview import (  # noqa: E402
    CORE_FIELDS,
    DEFAULT_API_BASE,
    OpenReviewGateway,
    build_analytics,
    build_failure_outputs,
    build_records,
    attach_author_profile_affiliations,
    content_value,
    determine_fields_missing,
    fetch_accepted_notes,
    load_author_profiles,
    normalize_openreview_object,
    raw_fetch_json,
    try_group_candidates,
    write_csv,
    write_json,
)


DEFAULT_SOURCE_MAP_PATH = ROOT / "data" / "conference_publication_sources.json"
DEFAULT_MASTER_VENUES_PATH = ROOT / "data" / "venues.csv"
DEFAULT_OUTPUT_JSON = ROOT / "data" / "conference_publications.json"
DEFAULT_OUTPUT_CSV = ROOT / "data" / "conference_publications.csv"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Fetch conference publication records from OpenReview for OpenReview-supported conference venues."
    )
    parser.add_argument("--venue", required=True, help="Conference display name, for example: NeurIPS")
    parser.add_argument("--year", required=True, type=int, help="Conference cycle year, for example: 2025")
    parser.add_argument("--source-map", default=str(DEFAULT_SOURCE_MAP_PATH), help="Path to data/conference_publication_sources.json")
    parser.add_argument("--master-venues", default=str(DEFAULT_MASTER_VENUES_PATH), help="Path to data/venues.csv")
    parser.add_argument("--output-json", default=str(DEFAULT_OUTPUT_JSON), help="Path to data/conference_publications.json")
    parser.add_argument("--output-csv", default=str(DEFAULT_OUTPUT_CSV), help="Path to data/conference_publications.csv")
    return parser.parse_args()


def parse_csv(text: str) -> list[dict[str, str]]:
    rows: list[list[str]] = []
    row: list[str] = []
    value = ""
    in_quotes = False

    for index, char in enumerate(text):
        nxt = text[index + 1] if index + 1 < len(text) else ""
        if char == '"' and in_quotes and nxt == '"':
            value += '"'
        elif char == '"':
            in_quotes = not in_quotes
        elif char == "," and not in_quotes:
            row.append(value)
            value = ""
        elif char in ("\n", "\r") and not in_quotes:
            if char == "\r" and nxt == "\n":
                continue
            row.append(value)
            if any(cell.strip() for cell in row):
                rows.append(row)
            row = []
            value = ""
        else:
            value += char

    if value or row:
        row.append(value)
        rows.append(row)

    headers, *records = rows
    return [
        {headers[i]: record[i] if i < len(record) else "" for i in range(len(headers))}
        for record in records
    ]


def load_json(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def load_source_entry(path: Path, venue: str, year: int) -> dict[str, Any]:
    payload = load_json(path)
    for entry in payload.get("sources", []):
        if str(entry.get("venue", "")).lower() == venue.lower() and int(entry.get("year", 0)) == year:
            return entry
    raise SystemExit(f"No conference publication source mapping found for venue={venue!r}, year={year}.")


def load_master_venue(path: Path, venue: str) -> dict[str, str]:
    rows = parse_csv(path.read_text(encoding="utf-8-sig"))
    for row in rows:
        if str(row.get("venue_name", "")).lower() == venue.lower() or str(row.get("venue_id", "")).lower() == venue.lower():
            return row
    raise SystemExit(f"No master venue record found for {venue!r}.")


def fetch_notes(api_base: str, *, invitation: str | None = None, content: dict[str, str] | None = None, batch_size: int = 1000) -> list[dict[str, Any]]:
    import urllib.parse

    notes: list[dict[str, Any]] = []
    offset = 0
    while True:
        query: dict[str, str] = {"limit": str(batch_size), "offset": str(offset)}
        if invitation:
            query["invitation"] = invitation
        if content:
            for key, value in content.items():
                query[f"content.{key}"] = value
        payload = raw_fetch_json(f"{api_base}/notes?{urllib.parse.urlencode(query)}")
        batch = payload.get("notes", [])
        if not batch:
            break
        notes.extend([normalize_openreview_object(note) for note in batch])
        if len(batch) < batch_size:
            break
        offset += batch_size
    return notes


def update_source_mapping(path: Path, updated_entry: dict[str, Any]) -> None:
    payload = load_json(path)
    sources = payload.get("sources", [])
    new_sources = []
    for entry in sources:
        if str(entry.get("venue", "")).lower() == str(updated_entry.get("venue", "")).lower() and int(entry.get("year", 0)) == int(updated_entry.get("year", 0)):
            new_sources.append(updated_entry)
        else:
            new_sources.append(entry)
    payload["sources"] = new_sources
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def update_master_venues(path: Path, source_entry: dict[str, Any]) -> None:
    rows = parse_csv(path.read_text(encoding="utf-8-sig"))
    headers = list(rows[0].keys()) if rows else []
    for column in [
        "primary_publication_source",
        "openreview_supported",
        "openreview_group_id",
        "openreview_submission_invitation",
        "openreview_decision_invitation",
        "publication_data_status",
        "last_publication_fetch_date",
    ]:
        if column not in headers:
            headers.append(column)

    venue_id = str(source_entry.get("venue_id", "")).lower()
    for row in rows:
        if str(row.get("venue_id", "")).lower() != venue_id:
            continue
        row["primary_publication_source"] = str(source_entry.get("primary_publication_source", "Needs verification"))
        row["openreview_supported"] = "true" if bool(source_entry.get("openreview_supported")) else "false"
        row["openreview_group_id"] = str(source_entry.get("openreview_group_id", "Needs verification"))
        row["openreview_submission_invitation"] = str(source_entry.get("openreview_submission_invitation", "Needs verification"))
        row["openreview_decision_invitation"] = str(source_entry.get("openreview_decision_invitation", "Needs verification"))
        row["publication_data_status"] = str(source_entry.get("publication_data_status", "Needs verification"))
        row["last_publication_fetch_date"] = str(source_entry.get("last_publication_fetch_date", ""))

    lines = [",".join(f'"{header}"' for header in headers)]
    for row in rows:
        values = []
        for header in headers:
            value = str(row.get(header, ""))
            values.append('"' + value.replace('"', '""') + '"')
        lines.append(",".join(values))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def merge_publication_payload(path: Path, venue: str, year: int, records: list[dict[str, Any]], fetch_status: dict[str, Any], analytics: dict[str, Any]) -> dict[str, Any]:
    payload = load_json(path) or {
        "source": "Conference publication records",
        "updated_at": "Needs verification",
        "records": [],
        "fetch_runs": [],
        "analytics_by_venue_year": {},
    }

    key = f"{venue.lower()}::{year}"
    existing_records = [
        record for record in payload.get("records", [])
        if not (str(record.get("venue", "")).lower() == venue.lower() and int(record.get("year", 0) or 0) == year)
    ]
    existing_records.extend(records)
    payload["records"] = existing_records

    fetch_runs = [
        run for run in payload.get("fetch_runs", [])
        if not (str(run.get("venue", "")).lower() == venue.lower() and int(run.get("year", 0) or 0) == year)
    ]
    fetch_runs.append(fetch_status)
    payload["fetch_runs"] = sorted(
        fetch_runs,
        key=lambda run: (str(run.get("venue", "")).lower(), int(run.get("year", 0) or 0)),
    )

    analytics_by_key = payload.get("analytics_by_venue_year", {})
    analytics_by_key[key] = analytics.get("summary", {})
    payload["analytics_by_venue_year"] = analytics_by_key
    payload["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return payload


def get_existing_cycle_context(path: Path, venue: str, year: int) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    payload = load_json(path)
    records = [
        record for record in payload.get("records", [])
        if str(record.get("venue", "")).lower() == venue.lower() and int(record.get("year", 0) or 0) == year
    ]
    summary = payload.get("analytics_by_venue_year", {}).get(f"{venue.lower()}::{year}", {})
    return records, summary


def extract_group_fields(gateway: OpenReviewGateway, mapping: dict[str, Any]) -> tuple[str, str, str, str]:
    group, selected_group_id = try_group_candidates(gateway, mapping)
    submission_invitation = "Needs verification"
    decision_invitation = str(mapping.get("decision_invitation_id", "Needs verification"))
    rejected_venueid = "Needs verification"

    if group:
        group_content = group.get("content", {})
        submission_invitation = str(content_value(group_content.get("submission_id")) or "Needs verification")
        rejected_venueid = str(content_value(group_content.get("rejected_venue_id")) or "Needs verification")
        if decision_invitation == "Needs verification":
            decision_invitation = str(content_value(group_content.get("decision_invitation_id")) or "Needs verification")

    return selected_group_id, submission_invitation, decision_invitation, rejected_venueid


def run_fetch(
    *,
    venue: str,
    year: int,
    source_map_path: Path = DEFAULT_SOURCE_MAP_PATH,
    master_venues_path: Path = DEFAULT_MASTER_VENUES_PATH,
    output_json_path: Path = DEFAULT_OUTPUT_JSON,
    output_csv_path: Path = DEFAULT_OUTPUT_CSV,
) -> dict[str, Any]:
    source_entry = load_source_entry(source_map_path, venue, year)
    master_venue = load_master_venue(master_venues_path, venue)

    if str(master_venue.get("venue_type", "")) != "Conference":
        raise SystemExit(f"{venue} is not a Conference in the master venue list.")

    if not bool(source_entry.get("openreview_supported")):
        return {
            "venue": venue,
            "year": year,
            "supported": False,
            "message": "OpenReview not supported for this conference. Needs alternate source.",
            "records_fetched": 0,
            "csv_updated": False,
            "json_updated": False,
        }

    mapping = {
        "venue": source_entry["venue"],
        "year": int(source_entry["year"]),
        "group_id": source_entry.get("openreview_group_id", "Needs verification"),
        "note_venueid": source_entry.get("openreview_note_venueid", "Needs verification"),
        "accepted_invitation_id": source_entry.get("accepted_invitation_id", "Needs verification"),
        "decision_invitation_id": source_entry.get("openreview_decision_invitation", "Needs verification"),
    }

    gateway = OpenReviewGateway(DEFAULT_API_BASE)
    selected_group_id = source_entry.get("openreview_group_id", "Needs verification")
    selected_note_venueid = source_entry.get("openreview_note_venueid", "Needs verification")
    csv_updated = False
    json_updated = False

    try:
        selected_group_id, submission_invitation, decision_invitation, rejected_venueid = extract_group_fields(gateway, mapping)
        accepted_notes, selected_note_venueid = fetch_accepted_notes(gateway, mapping, selected_group_id)
        submissions = gateway.get_all_notes(invitation=submission_invitation) if submission_invitation != "Needs verification" else []
        rejected_notes = fetch_notes(DEFAULT_API_BASE, content={"venueid": rejected_venueid}) if rejected_venueid != "Needs verification" else []
        decision_notes = gateway.get_all_notes(invitation=decision_invitation) if decision_invitation != "Needs verification" else []

        records = build_records(
            mapping["venue"],
            int(mapping["year"]),
            submissions,
            accepted_notes,
            rejected_notes,
            decision_notes,
            gateway.mode,
        )
        author_profiles = load_author_profiles(gateway, records)
        records = attach_author_profile_affiliations(records, author_profiles)
        fields_missing = determine_fields_missing(records or [{field: "Needs verification" for field in CORE_FIELDS}])
        analytics = build_analytics(records, mapping, gateway.mode, selected_group_id, fields_missing, author_profiles)
        analytics["fetch_status"]["selected_note_venueid"] = selected_note_venueid or "Needs verification"
        analytics["fetch_status"]["submission_invitation_id"] = submission_invitation
        fetch_status = analytics["fetch_status"]
    except Exception as exc:
        papers_payload, analytics = build_failure_outputs(mapping, f"{type(exc).__name__}: {exc}")
        records = papers_payload["records"]
        fetch_status = analytics["fetch_status"]
        fetch_status["selected_note_venueid"] = selected_note_venueid or "Needs verification"

    existing_records, existing_summary = get_existing_cycle_context(output_json_path, venue, year)
    preserve_existing_records = fetch_status.get("fetch_status") == "Fetch failed" and bool(existing_records)
    records_to_write = existing_records if preserve_existing_records else records
    analytics_summary = analytics.get("summary", {})
    if preserve_existing_records:
        existing_fields_missing = determine_fields_missing(
            existing_records or [{field: "Needs verification" for field in CORE_FIELDS}]
        )
        rebuilt_analytics = build_analytics(
            existing_records,
            mapping,
            gateway.mode,
            selected_group_id or mapping.get("group_id", "Needs verification"),
            existing_fields_missing,
            {},
        )
        analytics_summary = rebuilt_analytics.get("summary", {}) or existing_summary
    analytics_to_write = {"summary": analytics_summary}
    if preserve_existing_records:
        fetch_status["preserved_existing_records"] = len(existing_records)
        fetch_status["preserved_cached_summary"] = bool(existing_summary)

    merged_payload = merge_publication_payload(
        output_json_path,
        venue,
        year,
        records_to_write,
        fetch_status,
        analytics_to_write
    )
    write_json(output_json_path, merged_payload)
    write_csv(output_csv_path, merged_payload["records"])
    csv_updated = True
    json_updated = True

    source_entry["primary_publication_source"] = "OpenReview"
    source_entry["openreview_supported"] = True
    source_entry["openreview_group_id"] = selected_group_id or source_entry.get("openreview_group_id", "Needs verification")
    source_entry["openreview_submission_invitation"] = fetch_status.get("submission_invitation_id", "Needs verification")
    source_entry["openreview_decision_invitation"] = fetch_status.get("decision_invitation_id", "Needs verification")
    source_entry["publication_data_status"] = fetch_status.get("fetch_status", "Needs verification")
    source_entry["last_publication_fetch_date"] = fetch_status.get("last_fetch_date", "")
    source_entry["verification_status"] = fetch_status.get("verification_status", "Needs verification")
    update_source_mapping(source_map_path, source_entry)
    update_master_venues(master_venues_path, source_entry)

    first_five_titles = [record.get("title", "Needs verification") for record in records_to_write[:5]]
    return {
        "venue": venue,
        "year": year,
        "supported": True,
        "group_id_used": selected_group_id,
        "records_fetched": len(records),
        "records_written": len(records_to_write),
        "preserved_existing_records": len(existing_records) if preserve_existing_records else 0,
        "first_five_titles": first_five_titles,
        "missing_field_counts": fetch_status.get("missing_fields_count", "Needs verification"),
        "csv_updated": csv_updated,
        "json_updated": json_updated,
        "fetch_status": fetch_status,
        "analytics_summary": analytics_to_write.get("summary", {}),
        "message": "Completed" if fetch_status.get("fetch_status") != "Fetch failed" else "Fetch failed",
    }


def main() -> int:
    args = parse_args()
    result = run_fetch(
        venue=args.venue,
        year=args.year,
        source_map_path=Path(args.source_map),
        master_venues_path=Path(args.master_venues),
        output_json_path=Path(args.output_json),
        output_csv_path=Path(args.output_csv),
    )
    if not result.get("supported", True):
        print(result["message"])
        return 0
    print(f"Group ID used: {result.get('group_id_used', 'Needs verification')}")
    print(f"Number of papers fetched: {result.get('records_fetched', 0)}")
    if result.get("preserved_existing_records"):
        print(f"Cached records retained after fetch failure: {result['preserved_existing_records']}")
    print("First 5 paper titles:")
    for title in result.get("first_five_titles", []):
        print(f"- {title}")
    print(f"Missing-field counts: {result.get('missing_field_counts', 'Needs verification')}")
    print(f"CSV updated: {result.get('csv_updated', False)}")
    print(f"JSON updated: {result.get('json_updated', False)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
