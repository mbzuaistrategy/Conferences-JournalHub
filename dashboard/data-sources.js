const DATA_PATH = "../data/source_mappings.json?v=20260514-4";

init();

async function init() {
  try {
    const mappings = await fetchJson(DATA_PATH);
    renderTable(mappings || {});
  } catch (error) {
    document.querySelector("main").innerHTML = `
      <div class="error">
        Data sources could not be loaded. Confirm <strong>data/source_mappings.json</strong> exists and open this page through the local web server.
      </div>
    `;
  }
}

async function fetchJson(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}`);
  }
  return response.json();
}

function renderTable(mappings) {
  const body = document.querySelector("#dataSourcesBody");
  const rows = Object.entries(mappings)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dataField, meta]) => {
      const url = meta.source_url || "";
      const linkedUrl = /^https?:\/\//i.test(url)
        ? `<a class="venue-link" href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(url)}</a>`
        : escapeHtml(url || "Needs verification");

      return `
        <tr>
          <td>${escapeHtml(dataField)}</td>
          <td>${escapeHtml(meta.source_name || "Needs verification")}</td>
          <td>${linkedUrl}</td>
          <td>${escapeHtml(meta.update_frequency || "Needs verification")}</td>
          <td>${escapeHtml(meta.last_updated || "Needs verification")}</td>
        </tr>
      `;
    })
    .join("");

  body.innerHTML = rows;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
