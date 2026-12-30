(() => {
  "use strict";

  const DATA_URL = "./data/snapshot.json";
  const STORAGE_KEY = "princeRupertMarineWatch.personalRisk.v1";
  const REFRESH_MS = 60000;

  let vessels = [];
  let snapshot = null;
  let lastError = null;
  let lastUpdatedLocal = null;
  let riskStore = readRiskStore();
  let pendingRenderWhileEditing = false;

  const $ = id => document.getElementById(id);

  const esc = v =>
    String(v ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));

  const csvCell = v => {
    const s = String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const first = (...values) =>
    values.find(v => v !== undefined && v !== null && String(v).trim() !== "");

  function setText(elOrId, text) {
    const el = typeof elOrId === "string" ? $(elOrId) : elOrId;
    if (el) el.textContent = String(text ?? "");
  }

  function setHtml(elOrId, html) {
    const el = typeof elOrId === "string" ? $(elOrId) : elOrId;
    if (el) el.innerHTML = String(html ?? "");
  }

  function showStorageWarning(message) {
    const el = $("storage-warning");
    if (!el) return;
    if (message) {
      el.textContent = message;
      el.classList.remove("warning-hidden");
    } else {
      el.textContent = "";
      el.classList.add("warning-hidden");
    }
  }

  function readRiskStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveRiskStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(riskStore));
      showStorageWarning("");
    } catch {
      showStorageWarning("This browser could not save your ratings. Check browser storage settings.");
    }
  }

  function vesselKey(v, fallbackIndex = 0) {
    const imo = first(v.imo, v.IMO, v.imo_number, v.imoNumber);
    if (imo) {
      const digits = String(imo).replace(/\D/g, "");
      if (digits) return "imo:" + digits;
    }

    const mmsi = first(v.mmsi, v.MMSI);
    if (mmsi) {
      const digits = String(mmsi).replace(/\D/g, "");
      if (digits) return "mmsi:" + digits;
    }

    const name = first(v.name, v.vessel_name, v.ship_name, v.vessel, v.title);
    if (name) {
      return "name:" + String(name).trim().toLowerCase();
    }

    return "row:" + fallbackIndex;
  }

  function getName(v) {
    return first(v.name, v.vessel_name, v.ship_name, v.vessel, v.title, "Unknown vessel");
  }

  function getStatus(v) {
    const raw = String(
      first(v.status, v.movement_status, v.state, v.category, "unknown")
    )
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .trim();

    const loc = String(
      first(v.berth, v.location, v.anchorage, v.port_location, "")
    )
      .toLowerCase()
      .trim();

    if (/\b(departed|sailed|outbound|left port)\b/.test(raw)) return "departed";
    if (/\b(inbound|approach|approaching|expected|en route|incoming|arriving)\b/.test(raw)) return "inbound";
    if (/\b(anchored|anchorage|at anchor|anchor)\b/.test(raw)) return "anchored";
    if (/\b(in port|berthed|berth|docked|dock|alongside|in dock|moored)\b/.test(raw)) {
      return /\b(anchor|anchorage)\b/.test(loc) ? "anchored" : "in port";
    }

    if (/\b(arrived|arrival)\b/.test(raw)) {
      return /\b(anchor|anchorage)\b/.test(loc) ? "anchored" : "in port";
    }

    return raw || "unknown";
  }

  function statusClass(status) {
    const slug = String(status).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (slug === "in-port" || slug === "inbound" || slug === "anchored" || slug === "departed") {
      return "status-" + slug;
    }
    return "status-unknown";
  }

  function uniqueVessels(input) {
    const map = new Map();
    input.forEach((v, idx) => {
      if (!v || typeof v !== "object") return;
      const key = vesselKey(v, idx);
      if (!map.has(key)) {
        map.set(key, { ...v, __key: key });
      } else {
        const old = map.get(key);
        const score = x => Object.values(x).filter(y => y !== null && y !== undefined && y !== "").length;
        if (score(v) > score(old)) {
          map.set(key, { ...v, __key: key });
        }
      }
    });
    return [...map.values()];
  }

  function extractVessels(data) {
    const candidates = Array.isArray(data)
      ? data
      : [
          data?.vessels,
          data?.ships,
          data?.schedule,
          data?.arrivals,
          data?.departures,
          data?.data?.vessels,
          data?.data?.ships
        ].find(Array.isArray);
    return uniqueVessels(candidates || []);
  }

  function counts() {
    const c = { "in port": 0, inbound: 0, anchored: 0, departed: 0 };
    for (const v of vessels) {
      const s = getStatus(v);
      if (s in c) c[s]++;
    }
    return c;
  }

  function matchesQuery(v, query) {
    if (!query) return true;
    const saved = riskStore[v.__key] || {};
    const haystack = [
      getName(v),
      getStatus(v),
      first(v.berth, v.location, v.anchorage, v.port_location, ""),
      first(v.origin, v.last_port, v.from, ""),
      first(v.arrival, v.eta, v.arrival_time, ""),
      first(v.departure, v.etd, v.departure_time, ""),
      first(v.imo, v.IMO, v.imo_number, ""),
      first(v.mmsi, v.MMSI, ""),
      saved.rating || "",
      saved.note || ""
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  }

  function renderKpis() {
    const c = counts();
    setText("count-port", c["in port"]);
    setText("count-inbound", c.inbound);
    setText("count-anchored", c.anchored);
    setText("count-departed", c.departed);
    setText("count-total", vessels.length);
  }

  function vesselRows(list) {
    if (!list.length) {
      const msg = lastError
        ? `Unable to load vessel data (${lastError}).`
        : vessels.length
          ? "No vessels match this search."
          : "No vessels found in current snapshot.";
      return `<tr><td colspan="6" class="empty">${esc(msg)}</td></tr>`;
    }
    return list
      .map(v => {
        const status = getStatus(v);
        return `<tr>
          <td><strong>${esc(getName(v))}</strong></td>
          <td><span class="status ${esc(statusClass(status))}">${esc(status)}</span></td>
          <td>${esc(first(v.berth, v.location, v.anchorage, v.port_location, "—"))}</td>
          <td>${esc(first(v.origin, v.last_port, v.from, "—"))}</td>
          <td>${esc(first(v.arrival, v.eta, v.arrival_time, "—"))}</td>
          <td>${esc(first(v.departure, v.etd, v.departure_time, "—"))}</td>
        </tr>`;
      })
      .join("");
  }

  function renderSchedule() {
    const q = ($("search")?.value || "").trim().toLowerCase();
    setHtml("vessel-rows", vesselRows(vessels.filter(v => matchesQuery(v, q))));
  }

  function renderRiskCountsOnly() {
    const c = { high: 0, medium: 0, low: 0, unrated: 0 };
    for (const v of vessels) {
      const r = riskStore[v.__key]?.rating;
      if (r in c) c[r]++;
      else c.unrated++;
    }
    setText("risk-high", c.high);
    setText("risk-medium", c.medium);
    setText("risk-low", c.low);
    setText("risk-unrated", c.unrated);
  }

  function isEditingRiskTable() {
    const rowsEl = $("risk-rows");
    const active = document.activeElement;
    return Boolean(rowsEl && active && rowsEl.contains(active));
  }

  function renderRisk(force = false) {
    const rowsEl = $("risk-rows");
    if (!rowsEl) return;

    if (!force && isEditingRiskTable()) {
      pendingRenderWhileEditing = true;
      renderRiskCountsOnly();
      return;
    }
    pendingRenderWhileEditing = false;

    const q = ($("risk-search")?.value || "").trim().toLowerCase();
    const visible = vessels.filter(v => matchesQuery(v, q));
    renderRiskCountsOnly();

    if (!visible.length) {
      const msg = lastError
        ? `Unable to load vessels (${lastError}).`
        : "No vessels match this search.";
      setHtml(rowsEl, `<tr><td colspan="5" class="empty">${esc(msg)}</td></tr>`);
      return;
    }

    setHtml(
      rowsEl,
      visible
        .map(v => {
          const key = v.__key;
          const saved = riskStore[key] || {};
          const id = esc(key);
          const ident = first(v.imo, v.IMO, v.imo_number, v.mmsi, v.MMSI, "—");
          const status = getStatus(v);
          const ratingState = saved.rating || "";
          return `<tr>
            <td><strong>${esc(getName(v))}</strong></td>
            <td>${esc(ident)}</td>
            <td><span class="status ${esc(statusClass(status))}">${esc(status)}</span></td>
            <td>
              <select class="rating" data-risk="${id}" data-state="${esc(ratingState)}" aria-label="Personal rating for ${esc(getName(v))}">
                <option value="">Not rated</option>
                <option value="high" ${ratingState === "high" ? "selected" : ""}>🔴 High</option>
                <option value="medium" ${ratingState === "medium" ? "selected" : ""}>🟡 Medium</option>
                <option value="low" ${ratingState === "low" ? "selected" : ""}>🟢 Low</option>
              </select>
            </td>
            <td>
              <input class="note-input" data-note="${id}" maxlength="300" placeholder="Personal note…" value="${esc(saved.note || "")}">
            </td>
          </tr>`;
        })
        .join("")
    );

    rowsEl.querySelectorAll("[data-risk]").forEach(el => {
      el.addEventListener("change", () => {
        const k = el.dataset.risk;
        riskStore[k] = riskStore[k] || {};
        riskStore[k].rating = el.value;
        el.dataset.state = el.value;
        saveRiskStore();
        renderRiskCountsOnly();
      });
    });

    rowsEl.querySelectorAll("[data-note]").forEach(el => {
      el.addEventListener("input", () => {
        const k = el.dataset.note;
        riskStore[k] = riskStore[k] || {};
        riskStore[k].note = el.value;
        saveRiskStore();
      });
      el.addEventListener("blur", () => {
        if (pendingRenderWhileEditing && !isEditingRiskTable()) {
          renderRisk(true);
        }
      });
    });
  }

  function renderBriefing() {
    const c = counts();
    const updated = first(
      snapshot?.generated_at,
      snapshot?.updated_at,
      snapshot?.timestamp,
      snapshot?.last_updated
    );

    const summaryText = lastError
      ? `Snapshot fetch failed (${lastError}). Showing ${vessels.length} cached vessel(s) if any.`
      : `The current snapshot lists ${vessels.length} unique vessels: ${c["in port"]} in port, ${c.inbound} inbound, ${c.anchored} anchored, and ${c.departed} departed.`;

    const obsText = lastError
      ? `Check that ${DATA_URL} exists, is valid JSON, and is reachable over HTTP/HTTPS.`
      : updated
        ? `Snapshot timestamp: ${updated} (checked ${lastUpdatedLocal || "just now"}).`
        : `No timestamp field in snapshot (checked ${lastUpdatedLocal || "just now"}).`;

    setText("brief-summary", summaryText);
    setText("brief-observations", obsText);

    const statusBadge =
      $("connection-status") ||
      $("status-badge") ||
      document.querySelector("[data-status]");
    if (statusBadge) {
      statusBadge.textContent = lastError ? "Snapshot error" : "Snapshot loaded";
    }

    const sourceHealth =
      $("source-health") ||
      $("health-status") ||
      document.querySelector("[data-source-health]");
    if (sourceHealth) {
      sourceHealth.textContent = lastError
        ? `Error loading ${DATA_URL}: ${lastError}`
        : `OK · ${vessels.length} vessels · ${updated || lastUpdatedLocal || "active"}`;
    }
  }

  function renderAll() {
    renderKpis();
    renderSchedule();
    renderRisk();
    renderBriefing();
  }

  async function loadSnapshot() {
    try {
      const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      snapshot = data;
      vessels = extractVessels(data);
      lastError = null;
      lastUpdatedLocal = new Date().toLocaleTimeString();
      renderAll();
    } catch (err) {
      lastError = err?.message || String(err);
      lastUpdatedLocal = new Date().toLocaleTimeString();
      renderAll();
    }
  }

  function exportRatingsCsv() {
    const rows = [
      ["Vessel", "IMO / MMSI", "Status", "Personal Rating", "Personal Note"].map(csvCell).join(",")
    ];
    for (const v of vessels) {
      const saved = riskStore[v.__key] || {};
      const ident = first(v.imo, v.IMO, v.imo_number, v.mmsi, v.MMSI, "");
      rows.push(
        [getName(v), ident, getStatus(v), saved.rating || "", saved.note || ""]
          .map(csvCell)
          .join(",")
      );
    }
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "prince-rupert-vessel-ratings.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function copyBriefing() {
    const summary = $("brief-summary")?.textContent || "";
    const obs = $("brief-observations")?.textContent || "";
    const text = [summary, obs].filter(Boolean).join("\n");
    if (!text) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
  }

  function wireTabs() {
    const tabButtons = [...document.querySelectorAll("[role='tab'], [data-tab]")];
    if (!tabButtons.length) return;

    tabButtons.forEach(btn => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.tab || btn.getAttribute("aria-controls");
        tabButtons.forEach(b => {
          const active = b === btn;
          b.setAttribute("aria-selected", String(active));
          b.classList.toggle("active", active);
        });
        if (!targetId) return;
        document.querySelectorAll("[role='tabpanel'], [data-panel]").forEach(panel => {
          const match = panel.id === targetId || panel.dataset.panel === targetId;
          panel.hidden = !match;
          panel.classList.toggle("active", match);
        });
      });
    });
  }

  function init() {
    $("search")?.addEventListener("input", renderSchedule);
    $("risk-search")?.addEventListener("input", () => renderRisk(true));
    $("refresh-btn")?.addEventListener("click", loadSnapshot);

    const exportBtn = $("export-csv") || $("export-ratings") || [...document.querySelectorAll("button")].find(b => /export/i.test(b.textContent));
    exportBtn?.addEventListener("click", exportRatingsCsv);

    const copyBtn = $("copy-briefing") || [...document.querySelectorAll("button")].find(b => /copy briefing/i.test(b.textContent));
    copyBtn?.addEventListener("click", copyBriefing);

    const printBtn = $("print-btn") || [...document.querySelectorAll("button")].find(b => /^print$/i.test(b.textContent.trim()));
    printBtn?.addEventListener("click", () => window.print());

    wireTabs();
    loadSnapshot();
    setInterval(loadSnapshot, REFRESH_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();