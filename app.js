(() => {
  "use strict";

  const DATA_URL = "./data/snapshot.json";
  const STORAGE_KEY = "princeRupertMarineWatch.personalRisk.v1";
  const REFRESH_MS = 60000;

  let vessels = [];
  let snapshot = null;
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

  const first = (...values) =>
    values.find(v => v !== undefined && v !== null && String(v).trim() !== "");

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

    if (/\b(departed|sailed|outbound|left port)\b/.test(raw)) return "departed";
    if (/\b(anchored|anchorage|at anchor|anchor)\b/.test(raw)) return "anchored";
    if (/\b(inbound|approach|approaching|expected|en route|incoming|arriving)\b/.test(raw)) return "inbound";
    if (/\b(in port|berthed|berth|docked|dock|alongside|in dock|moored)\b/.test(raw)) return "in port";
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
    $("count-port").textContent = c["in port"];
    $("count-inbound").textContent = c.inbound;
    $("count-anchored").textContent = c.anchored;
    $("count-departed").textContent = c.departed;
    $("count-total").textContent = vessels.length;
  }

  function vesselRows(list) {
    if (!list.length) {
      return '<tr><td colspan="6" class="empty">No vessels match this search.</td></tr>';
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
    const q = $("search").value.trim().toLowerCase();
    $("vessel-rows").innerHTML = vesselRows(vessels.filter(v => matchesQuery(v, q)));
  }

  function renderRiskCountsOnly() {
    const c = { high: 0, medium: 0, low: 0, unrated: 0 };
    for (const v of vessels) {
      const r = riskStore[v.__key]?.rating;
      if (r in c) c[r]++;
      else c.unrated++;
    }
    $("risk-high").textContent = c.high;
    $("risk-medium").textContent = c.medium;
    $("risk-low").textContent = c.low;
    $("risk-unrated").textContent = c.unrated;
  }

  function isEditingRiskTable() {
    const active = document.activeElement;
    return Boolean(active && $("risk-rows").contains(active));
  }

  function renderRisk(force = false) {
    if (!force && isEditingRiskTable()) {
      pendingRenderWhileEditing = true;
      renderRiskCountsOnly();
      return;
    }
    pendingRenderWhileEditing = false;

    const q = $("risk-search").value.trim().toLowerCase();
    const visible = vessels.filter(v => matchesQuery(v, q));
    renderRiskCountsOnly();

    $("risk-rows").innerHTML = visible.length
      ? visible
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
      : '<tr><td colspan="5" class="empty">No vessels match this search.</td></tr>';

    $("risk-rows")
      .querySelectorAll("[data-risk]")
      .forEach(el => {
        el.addEventListener("change", () => {
          const k = el.dataset.risk;
          riskStore[k] = riskStore[k] || {};
          riskStore[k].rating = el.value;
          el.dataset.state = el.value;
          saveRiskStore();
          renderRiskCountsOnly();
        });
      });

    $("risk-rows")
      .querySelectorAll("[data-note]")
      .forEach(el => {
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
    $("brief-summary").textContent = `The current snapshot lists ${vessels.length} unique vessels: ${c["in port"]} in port, ${c.inbound} inbound, ${c.anchored} anchored, and ${c.departed} departed.`;
    $("brief-observations").textContent = updated
      ? `Snapshot timestamp: ${updated}`
      : "Snapshot timestamp was not supplied in the data.";
  }

  function setHealth(text, stateClass = "") {
    const el = $("health");
    el.textContent = text;
    el.className = "health" + (stateClass ? " " + stateClass : "");
  }

  function renderHealth() {
    const updated = first(
      snapshot?.generated_at,
      snapshot?.updated_at,
      snapshot?.timestamp,
      snapshot?.last_updated
    );
    setHealth("Snapshot loaded", "is-ok");
    $("updated").textContent = updated
      ? `Source timestamp: ${updated}`
      : `Last checked: ${new Date().toLocaleString()}`;
    $("source-health").textContent = `Loaded ${vessels.length} unique vessel records from ${DATA_URL}. Browser checked at ${new Date().toLocaleString()}.`;
  }

  function render() {
    renderKpis();
    renderSchedule();
    renderRisk();
    renderBriefing();
    renderHealth();
  }

  async function load() {
    setHealth("Refreshing…", "is-loading");
    try {
      const response = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      snapshot = await response.json();
      vessels = extractVessels(snapshot);
      render();
    } catch (e) {
      setHealth("Data unavailable", "is-error");
      $("source-health").textContent = `Could not load ${DATA_URL}: ${e.message}. Check that data/snapshot.json exists and is valid JSON.`;
      if (!vessels.length) {
        $("vessel-rows").innerHTML = '<tr><td colspan="6" class="empty">Unable to load snapshot.json.</td></tr>';
      }
    }
  }

  function csvCell(v) {
    let s = String(v ?? "");
    // Prevent spreadsheet formula injection
    if (/^[=+\-@]/.test(s)) {
      s = "'" + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function downloadCsv(name, rows) {
    const csv = rows.map(r => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportRisk() {
    const rows = [["Vessel", "IMO", "MMSI", "Status", "Personal rating", "Personal note"]];
    vessels.forEach(v => {
      const r = riskStore[v.__key] || {};
      rows.push([
        getName(v),
        first(v.imo, v.IMO, v.imo_number, ""),
        first(v.mmsi, v.MMSI, ""),
        getStatus(v),
        r.rating || "Not rated",
        r.note || ""
      ]);
    });
    downloadCsv("prince-rupert-personal-risk-register.csv", rows);
  }

  function switchTab(name) {
    document.querySelectorAll(".tab").forEach(b => {
      const active = b.dataset.tab === name;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".view").forEach(v => {
      v.classList.toggle("active", v.id === name);
    });
  }

  document.querySelectorAll(".tab").forEach(b =>
    b.addEventListener("click", () => switchTab(b.dataset.tab))
  );
  $("reload").addEventListener("click", load);
  $("search").addEventListener("input", renderSchedule);
  $("risk-search").addEventListener("input", () => renderRisk(true));
  $("export-risk").addEventListener("click", exportRisk);
  $("copy-brief").addEventListener("click", () => {
    const status = $("copy-status");
    if (!navigator.clipboard?.writeText) {
      status.textContent = "Copy was not available in this browser.";
      return;
    }
    navigator.clipboard.writeText($("brief-summary").textContent).then(
      () => { status.textContent = "Briefing copied to clipboard."; },
      () => { status.textContent = "Copy was blocked by the browser."; }
    );
  });
  $("print-brief").addEventListener("click", () => window.print());

  load();
  setInterval(load, REFRESH_MS);
})();