from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = ROOT / "data" / "openreview_supported_venues.json"
DEFAULT_INDEX = ROOT / "data" / "openreview_summary_index.json"


def fetch_json(url: str) -> dict:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "AcademicVenueIntelligenceHub/1.0 (+OpenReview sync)"
        },
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def content_value(value):
    if isinstance(value, dict) and "value" in value:
        return value["value"]
    return value


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def get_group(api_base: str, venue_id: str) -> dict:
    url = f"{api_base}/groups?id={urllib.parse.quote(venue_id, safe='')}"
    payload = fetch_json(url)
    groups = payload.get("groups", [])
    if not groups:
        raise RuntimeError(f"No OpenReview group returned for {venue_id}")
    return groups[0]


def fetch_all_notes(api_base: str, venueid: str, batch_size: int = 1000) -> list[dict]:
    notes: list[dict] = []
    offset = 0

    while True:
        query = urllib.parse.urlencode(
            {
                "content.venueid": venueid,
                "limit": batch_size,
                "offset": offset,
            }
        )
        payload = fetch_json(f"{api_base}/notes?{query}")
        batch = payload.get("notes", [])
        if not batch:
            break
        notes.extend(batch)
        if len(batch) < batch_size:
            break
        offset += batch_size

    return notes


def fetch_all_notes_by_invitation(api_base: str, invitation: str, batch_size: int = 1000) -> list[dict]:
    notes: list[dict] = []
    offset = 0

    while True:
        query = urllib.parse.urlencode(
            {
                "invitation": invitation,
                "limit": batch_size,
                "offset": offset,
            }
        )
        payload = fetch_json(f"{api_base}/notes?{query}")
        batch = payload.get("notes", [])
        if not batch:
            break
        notes.extend(batch)
        if len(batch) < batch_size:
            break
        offset += batch_size

    return notes


def infer_presentation_bucket(venue_label: str) -> str:
    text = (venue_label or "").lower()
    if "oral" in text:
        return "oral"
    if "spotlight" in text:
        return "spotlight"
    if "poster" in text:
        return "poster"
    return "other"


def build_summary(config_entry: dict) -> dict:
    api_base = config_entry["api_base"]
    venue_id = config_entry["openreview_venue_id"]
    group = get_group(api_base, venue_id)
    group_content = group.get("content", {})

    submission_invitation = content_value(group_content.get("submission_id"))
    submission_venue_id = content_value(group_content.get("submission_venue_id"))
    withdrawn_venue_id = content_value(group_content.get("withdrawn_venue_id"))
    desk_rejected_venue_id = content_value(group_content.get("desk_rejected_venue_id"))
    rejected_venue_id = content_value(group_content.get("rejected_venue_id"))

    submission_notes = fetch_all_notes_by_invitation(api_base, submission_invitation) if submission_invitation else []
    accepted_notes = fetch_all_notes(api_base, venue_id)
    withdrawn_notes = fetch_all_notes(api_base, withdrawn_venue_id) if withdrawn_venue_id else []
    desk_rejected_notes = fetch_all_notes(api_base, desk_rejected_venue_id) if desk_rejected_venue_id else []
    rejected_notes = fetch_all_notes(api_base, rejected_venue_id) if rejected_venue_id else []

    unique_authors = set()
    total_author_slots = 0
    presentation_counter: Counter[str] = Counter()
    primary_area_counter: Counter[str] = Counter()
    keyword_counter: Counter[str] = Counter()

    evidence_sample = []

    for note in accepted_notes:
        content = note.get("content", {})
        authors = content_value(content.get("authors")) or []
        keywords = content_value(content.get("keywords")) or []
        primary_area = content_value(content.get("primary_area")) or "Needs verification"
        venue_label = content_value(content.get("venue")) or ""

        total_author_slots += len(authors)
        unique_authors.update(authors)
        presentation_counter[infer_presentation_bucket(venue_label)] += 1
        primary_area_counter[str(primary_area)] += 1
        keyword_counter.update([str(item) for item in keywords if item])

        if len(evidence_sample) < 25:
            evidence_sample.append(
                {
                    "number": note.get("number"),
                    "title": content_value(content.get("title")) or "Needs verification",
                    "authors": authors[:8],
                    "author_count": len(authors),
                    "primary_area": primary_area,
                    "venue_label": venue_label or "Needs verification",
                    "forum_id": note.get("forum"),
                    "note_id": note.get("id"),
                    "pdf_url": f"https://openreview.net{content_value(content.get('pdf'))}" if content_value(content.get("pdf")) else "Needs verification",
                }
            )

    sync_time = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    return {
        "key": config_entry.get("key"),
        "hub_venue_id": config_entry.get("hub_venue_id"),
        "integration": "OpenReview Venue Sync",
        "display_name": config_entry["display_name"],
        "venue_kind": config_entry.get("venue_kind", "Venue"),
        "openreview_venue_id": venue_id,
        "api_base": api_base,
        "last_synced_utc": sync_time,
        "source_urls": {
            "venue_group": f"https://openreview.net/group?id={venue_id}",
            "notes_api": f"{api_base}/notes?content.venueid={urllib.parse.quote(venue_id, safe='')}",
        },
        "venue_metadata": {
            "submission_invitation_id": submission_invitation,
            "submission_venue_id": submission_venue_id,
            "withdrawn_venue_id": withdrawn_venue_id,
            "desk_rejected_venue_id": desk_rejected_venue_id,
            "rejected_venue_id": rejected_venue_id,
            "website": content_value(group_content.get("website")) or "Needs verification",
            "location": content_value(group_content.get("location")) or "Needs verification",
            "contact": content_value(group_content.get("contact")) or "Needs verification",
        },
        "availability": {
            "accepted_paper_metadata": "Available",
            "author_metadata": "Available",
            "submission_metadata": "Public accepted-note sync only; broader submission-state access depends on venue visibility rules.",
            "decision_metadata": "Accepted-note venue labels are available; full decision-note harvesting is not included in this summary sync.",
        },
        "summary": {
            "submission_count_public": len(submission_notes),
            "accepted_paper_count_public": len(accepted_notes),
            "withdrawn_count_public": len(withdrawn_notes),
            "desk_rejected_count_public": len(desk_rejected_notes),
            "rejected_count_public": len(rejected_notes),
            "acceptance_rate_public": round((len(accepted_notes) / len(submission_notes)) * 100, 2) if submission_notes else 0,
            "unique_authors_public": len(unique_authors),
            "author_slots_public": total_author_slots,
            "average_authors_per_paper_public": round(total_author_slots / len(accepted_notes), 2) if accepted_notes else 0,
            "presentation_breakdown_public": {
                "oral": presentation_counter.get("oral", 0),
                "spotlight": presentation_counter.get("spotlight", 0),
                "poster": presentation_counter.get("poster", 0),
                "other": presentation_counter.get("other", 0),
            },
            "top_primary_areas_public": [
                {"area": area, "papers": count}
                for area, count in primary_area_counter.most_common(10)
            ],
            "top_keywords_public": [
                {"keyword": keyword, "papers": count}
                for keyword, count in keyword_counter.most_common(15)
            ],
        },
        "evidence_sample": evidence_sample,
        "update_instructions": [
            "Run this script again for the same venue-cycle after OpenReview updates public notes.",
            "Use the accepted-paper summary for monitoring and evidence collection.",
            "For institution- or geography-level benchmarking, enrich affiliations from OpenReview, proceedings, OpenAlex, or Semantic Scholar before treating counts as complete.",
        ],
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Sync public venue metadata from OpenReview into dashboard JSON.")
    parser.add_argument("--config", default=str(DEFAULT_CONFIG), help="Path to openreview_supported_venues.json")
    parser.add_argument("--venue-key", help="Specific venue key to sync, e.g. neurips_2025")
    parser.add_argument("--openreview-venue-id", help="Sync a public OpenReview venue directly without pre-registering it in the config.")
    parser.add_argument("--display-name", help="Display name to use when syncing a direct OpenReview venue.")
    parser.add_argument("--hub-venue-id", help="Hub venue id to attach to the synced direct OpenReview venue.")
    parser.add_argument("--venue-kind", default="Venue", help="Venue kind for direct OpenReview sync, e.g. Conference or Journal.")
    parser.add_argument("--output-summary", help="Output summary path for direct sync, relative to the project root.")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.openreview_venue_id:
        key = slugify(args.openreview_venue_id)
        output_summary = args.output_summary or f"data/openreview_{key}_summary.json"
        venues = [
            {
                "key": key,
                "hub_venue_id": args.hub_venue_id or key,
                "display_name": args.display_name or args.openreview_venue_id,
                "venue_kind": args.venue_kind,
                "openreview_venue_id": args.openreview_venue_id,
                "api_base": "https://api2.openreview.net",
                "status": "Active",
                "supports_public_accepted_notes": True,
                "output_summary": output_summary,
            }
        ]
    else:
        config_path = Path(args.config)
        config = json.loads(config_path.read_text(encoding="utf-8"))
        venues = config.get("venues", [])
        if args.venue_key:
            venues = [item for item in venues if item.get("key") == args.venue_key]
        if not venues:
            raise SystemExit("No matching OpenReview venues found in config.")

    index_rows = []

    for venue in venues:
        summary = build_summary(venue)
        output_path = ROOT / venue["output_summary"]
        output_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Wrote {output_path}")
        index_rows.append(
            {
                "key": venue.get("key"),
                "hub_venue_id": venue.get("hub_venue_id"),
                "display_name": venue.get("display_name"),
                "venue_kind": venue.get("venue_kind", "Venue"),
                "openreview_venue_id": venue.get("openreview_venue_id"),
                "status": venue.get("status"),
                "output_summary": venue.get("output_summary"),
                "last_synced_utc": summary.get("last_synced_utc"),
                "accepted_paper_count_public": summary.get("summary", {}).get("accepted_paper_count_public"),
                "supports_public_accepted_notes": venue.get("supports_public_accepted_notes"),
            }
        )

    index_payload = {
        "last_updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "venues": index_rows,
    }
    DEFAULT_INDEX.write_text(json.dumps(index_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {DEFAULT_INDEX}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
