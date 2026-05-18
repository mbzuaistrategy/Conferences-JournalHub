const fs = require("fs");
const path = require("path");

const root = "C:/Users/Carly.Bunni/OneDrive - Mohamed Bin Zayed University of Artificial Intelligence/Desktop";
const venuesPath = path.join(root, "data", "venues.csv");
const profilesPath = path.join(root, "data", "venue_profiles.json");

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

const venuesCsv = fs.readFileSync(venuesPath, "utf8");
const venueProfiles = JSON.parse(fs.readFileSync(profilesPath, "utf8"));

const masterVenues = parseCsv(venuesCsv);
const renderedVenues = masterVenues.map((venue) => ({
  venue_id: venue.venue_id,
  venue_name: venue.venue_name,
  hasProfile: (venueProfiles.profiles || []).some((profile) => profile.venue_id === venue.venue_id)
}));

const masterNames = masterVenues.map((venue) => venue.venue_name);
const renderedNames = renderedVenues.map((venue) => venue.venue_name);
const missingNames = masterNames.filter((name) => !renderedNames.includes(name));

const report = {
  masterVenueCount: masterNames.length,
  renderedVenueCount: renderedNames.length,
  first10Master: masterNames.slice(0, 10),
  last10Master: masterNames.slice(-10),
  first10Rendered: renderedNames.slice(0, 10),
  last10Rendered: renderedNames.slice(-10),
  missingFromVenueIndex: missingNames
};

console.log(JSON.stringify(report, null, 2));

if (renderedNames.length !== masterNames.length || missingNames.length > 0) {
  process.exit(1);
}
