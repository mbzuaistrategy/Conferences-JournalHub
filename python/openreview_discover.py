from __future__ import annotations

import json
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / "data" / "openreview_active_venues.json"
SUPPORTED_PATH = ROOT / "data" / "openreview_supported_venues.json"
API_BASE = "https://api2.openreview.net"


def fetch_json(url: str) -> dict:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "AcademicVenueIntelligenceHub/1.0 (+OpenReview discovery)"},
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def humanize_venue_id(venue_id: str) -> str:
    parts = [part for part in venue_id.split("/") if part]
    if not parts:
        return venue_id

    head = parts[0].replace(".cc", "")
    head = re.sub(r"[_\-]+", " ", head).strip()

    if len(parts) >= 3 and parts[1].isdigit():
        tail = re.sub(r"[_\-]+", " ", parts[2]).strip()
        return f"{head} {parts[1]} {tail}".strip()

    if len(parts) >= 2:
        tail = re.sub(r"[_\-]+", " ", parts[-1]).strip()
        return f"{head} {tail}".strip()

    return head or venue_id


def infer_kind(venue_id: str) -> str:
    text = venue_id.lower()
    if any(token in text for token in ["journal", "transactions", "tmlr", "dmlr", "computo"]):
        return "Journal"
    if "workshop" in text:
        return "Workshop"
    if "symposium" in text or "meeting" in text:
        return "Symposium"
    if "challenge" in text:
        return "Challenge"
    if "conference" in text or re.search(r"/\d{4}/conference$", text):
        return "Conference"
    return "Venue"


def load_supported_map() -> dict[str, dict]:
    if not SUPPORTED_PATH.exists():
        return {}
    payload = json.loads(SUPPORTED_PATH.read_text(encoding="utf-8"))
    rows = payload.get("venues", [])
    return {str(row.get("openreview_venue_id")): row for row in rows if row.get("openreview_venue_id")}


def build_rows(venue_ids: list[str]) -> list[dict]:
    supported = load_supported_map()
    rows = []

    for venue_id in venue_ids:
        registered = supported.get(venue_id)
        row = {
            "slug": slugify(venue_id),
            "display_name": humanize_venue_id(venue_id),
            "openreview_venue_id": venue_id,
            "venue_kind": infer_kind(venue_id),
            "status": "Active public venue",
            "openreview_group_url": f"https://openreview.net/group?id={venue_id}",
            "registered_in_hub": bool(registered),
            "registered_key": registered.get("key") if registered else "",
            "hub_venue_id": registered.get("hub_venue_id") if registered else "",
            "output_summary": registered.get("output_summary") if registered else "",
        }
        rows.append(row)

    rows.sort(key=lambda item: (item.get("venue_kind", "Venue"), item.get("display_name", "")))
    return rows


def main() -> int:
    payload = fetch_json(f"{API_BASE}/groups?id=active_venues")
    groups = payload.get("groups", [])
    venue_ids = groups[0].get("members", []) if groups else []
    rows = build_rows(venue_ids)

    counts_by_kind = {}
    for row in rows:
        kind = row.get("venue_kind", "Venue")
        counts_by_kind[kind] = counts_by_kind.get(kind, 0) + 1

    output = {
        "last_updated_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": {
            "name": "OpenReview active_venues group",
            "url": "https://openreview.net/group?id=active_venues",
            "api_url": f"{API_BASE}/groups?id=active_venues",
        },
        "total_active_venues": len(rows),
        "registered_in_hub_count": sum(1 for row in rows if row.get("registered_in_hub")),
        "counts_by_kind": counts_by_kind,
        "venues": rows,
    }
    OUTPUT_PATH.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_PATH}")
    print(f"Discovered {len(rows)} active OpenReview venues")
    return 0


if __name__ == "__main__":
    sys.exit(main())
