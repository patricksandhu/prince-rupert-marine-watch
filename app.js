
(() => {
  const DATA_URL = './data/snapshot.json';
  const REFRESH_INTERVAL = 60 * 1000; // 60 seconds
  const STALE_AFTER = 30 * 60 * 1000; // 30 minutes

  const state = {
    data: null,
    filter: 'all',
    query: '',
    map: null,
    markers: null,
    terminalLayer: null,
    loading: false,
    lastChecked: null,
    refreshTimer: null
  };

  const $ = id => document.getElementById(id);

  const esc = value =>
    String(value ?? '').replace(/[&<>"']/g, c => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));

  const labels = {
    in_dock: 'In port / alongside',
    anchored: 'At anchor',
    inbound: 'Inbound',
    departed: 'Departed',
    unknown: 'Unconfirmed'
  };

  const terminalRefs = [
    ['Fairview North', 54.2902, -130.3545],
    ['Fairview South', 54.2836, -130.3528],
    ['Westview Terminal', 54.2954, -130.3515],
    ['Prince Rupert Grain', 54.2294, -130.3272],
    ['Trigon Pacific Terminal', 54.2206, -130.3248],
    ['Watson Island Bulk Terminal', 54.2348, -130.2896],
    ['AltaGas Ridley Island', 54.2155, -130.3195],
    ['Northland Cruise Terminal', 54.3118, -130.3325]
  ];

  function getSnapshotAge(data) {
    const timestamp = data?.updatedAt;
    if (!timestamp) return null;

    const parsed = new Date(timestamp).getTime();
    if (!Number.isFinite(parsed)) return null;

    return Math.max(0, Date.now() - parsed);
  }

  function formatAge(age) {
    if (age === null) return 'unknown';
    const minutes = Math.floor(age / 60000);

    if (minutes < 1) return 'less than a minute';
    if (minutes < 60) return `${minutes} minute(s)`;

    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;

    return `${hours} hour(s) ${remainingMinutes} minute(s)`;
  }

  function updateHealth() {
    if (!state.data) return;

    const d = state.data;
    const prpaOK = Boolean(d.feeds?.prpa?.ok);
    const age = getSnapshotAge(d);
    const stale = age === null || age > STALE_AFTER;

    let message = 'PRPA snapshot available';
    let healthy = true;

    if (stale) {
      message = `WARNING: Snapshot is stale (${formatAge(age)} old)`;
      healthy = false;
    } else if (!prpaOK) {
      message = 'WARNING: PRPA feed unavailable';
      healthy = false;
    }

    if (state.lastChecked && !stale && prpaOK) {
      message += ' · Automatic refresh enabled';
    }

    $('healthDot').className = 'dot ' + (healthy ? 'ok' : 'bad');
    $('healthText').textContent = message;

    const updated = d.updatedAtLocal || d.updatedAt || 'unknown';
    const checked = state.lastChecked
      ? state.lastChecked.toLocaleTimeString('en-CA', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZone: 'America/Vancouver'
        })
      : 'not checked';

    $('updatedText').textContent =
      `Snapshot: ${updated} · ${d.timezone || 'America/Vancouver'} · Last browser check: ${checked}`;

    $('sourceState').textContent =
      `PRPA ${prpaOK ? 'OK' : 'DOWN'} · AIS ${d.feeds?.transportial?.ok ? 'OK' : 'UNAVAILABLE'}`;
  }

  function initMap() {
    if (!window.L || !$('map')) return;

    state.map = L.map('map').setView([54.265, -130.39], 11);

    L.tileLayer(
      'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      {
        attribution: '© OpenStreetMap © CARTO',
        maxZoom: 18
      }
    ).addTo(state.map);

    L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
      attribution: '© OpenSeaMap',
      opacity: 0.7,
      maxZoom: 18
    }).addTo(state.map);

    state.markers = L.layerGroup().addTo(state.map);
    state.terminalLayer = L.layerGroup().addTo(state.map);

    terminalRefs.forEach(([name, lat, lon]) => {
      L.circleMarker([lat, lon], {
        radius: 5,
        color: '#e5d5ff',
        fillColor: '#a879e8',
        fillOpacity: 0.9
      })
        .bindTooltip(name)
        .addTo(state.terminalLayer);
    });
  }

  function visible() {
    const all = state.data?.vessels || [];

    return all.filter(v =>
      (state.filter === 'all' || v.category === state.filter) &&
      (!state.query ||
        [
          v.name,
          v.status,
          v.berth,
          v.cargo,
          v.mmsi
        ].join(' ').toLowerCase().includes(state.query))
    );
  }

  function render() {
    if (!state.data) return;

    const d = state.data;
    const c = d.counts || {};

    $('countAll').textContent = c.total ?? d.vessels.length;
    $('countDock').textContent = c.in_dock ?? 0;
    $('countAnchor').textContent = c.anchored ?? 0;
    $('countInbound').textContent = c.inbound ?? 0;
    $('countDeparted').textContent = c.departed ?? 0;

    const rows = visible();

    $('tableCount').textContent =
      `Showing ${rows.length} of ${d.vessels.length} vessel records`;

    $('vesselRows').innerHTML = rows.length
      ? rows.map(v => `
          <tr>
            <td>
              <strong>${esc(v.name)}</strong>
              ${v.liveAis ? '<small class="ais-tag"> · AIS match</small>' : ''}
            </td>
            <td>
              <span class="status ${esc(v.category)}">
                ${esc(labels[v.category] || v.status || 'Unconfirmed')}
              </span>
            </td>
            <td>${esc(v.berth || 'Unassigned')}</td>
            <td>${esc(v.cargo || 'Unspecified')}</td>
            <td>${esc(v.arrival || '—')}</td>
            <td>${esc(v.departure || '—')}</td>
          </tr>
        `).join('')
      : '<tr><td colspan="6" class="empty">No records match this filter. This is not evidence that no vessels are present.</td></tr>';

    if (state.markers) {
      state.markers.clearLayers();

      rows.forEach(v => {
        if (
          !Number.isFinite(v.lat) ||
          !Number.isFinite(v.lon) ||
          !v.locationVerified
        ) return;

        const col =
          v.category === 'anchored' ? '#efb34f' :
          v.category === 'in_dock' ? '#65b8ee' :
          v.category === 'departed' ? '#999999' :
          '#43c69a';

        L.circleMarker([v.lat, v.lon], {
          radius: 7,
          color: '#0b1420',
          weight: 1.5,
          fillColor: col,
          fillOpacity: 0.95
        })
          .bindPopup(
            `<b>${esc(v.name)}</b><br>${esc(v.berth)}<br>` +
            '<small>Berth/anchorage reference only — not live GPS.</small>'
          )
          .addTo(state.markers);
      });
    }

    const feeds = d.feeds || {};

    const feedNames = [
      ['PRPA schedule', feeds.prpa],
      ['Transportial AIS enrichment', feeds.transportial],
      ['Snapshot', {
        ok: getSnapshotAge(d) !== null &&
            getSnapshotAge(d) <= STALE_AFTER,
        count: d.vessels.length,
        updatedAt: d.updatedAt
      }]
    ];

    $('feedCards').innerHTML = feedNames.map(([name, feed]) => `
      <div class="feed">
        <strong>
          <span class="dot ${feed?.ok ? 'ok' : 'bad'}"></span>
          ${esc(name)}
        </strong>
        <small>
          ${feed?.ok ? 'Available' : 'Unavailable / not verified'}
          · ${esc(feed?.count ?? '—')} records<br>
          ${esc(feed?.checkedAt || feed?.updatedAt || 'No successful check recorded')}
        </small>
      </div>
    `).join('');

    updateHealth();
    renderBriefing();
  }

  function renderBriefing() {
    const d = state.data;
    const c = d.counts || {};

    $('briefDate').textContent =
      `Snapshot generated ${d.updatedAtLocal || d.updatedAt || 'at an unknown time'} · Times follow the source's published format.`;

    $('overview').innerHTML = `
      <ul>
        <li><b>${c.total ?? d.vessels.length}</b> vessel records in this snapshot.</li>
        <li><b>${c.in_dock ?? 0}</b> classified in port / alongside.</li>
        <li><b>${c.anchored ?? 0}</b> classified at anchor.</li>
        <li><b>${c.inbound ?? 0}</b> classified inbound.</li>
        <li><b>${c.departed ?? 0}</b> classified departed.</li>
      </ul>
    `;

    $('sourceNotes').innerHTML = `
      <ul>
        <li>PRPA schedule: <b>${d.feeds?.prpa?.ok ? 'available' : 'unavailable'}</b> (${d.feeds?.prpa?.count ?? 0} parsed records).</li>
        <li>Transportial enrichment: <b>${d.feeds?.transportial?.ok ? 'available' : 'unavailable'}</b> (${d.feeds?.transportial?.count ?? 0} parsed records).</li>
        <li>Snapshot created by GitHub Actions. Scheduled runs can be delayed by GitHub.</li>
        <li>Vessel dots on the map represent published berth/anchorage references, not AIS GPS positions.</li>
      </ul>
    `;

    const watch = (d.vessels || [])
      .filter(v => ['inbound', 'anchored', 'in_dock'].includes(v.category))
      .slice(0, 25);

    $('watchlist').innerHTML = watch.length
      ? `
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Vessel</th>
                <th>Status</th>
                <th>Location</th>
                <th>Arrival</th>
                <th>Departure</th>
              </tr>
            </thead>
            <tbody>
              ${watch.map(v => `
                <tr>
                  <td>${esc(v.name)}</td>
                  <td>${esc(labels[v.category] || v.status)}</td>
                  <td>${esc(v.berth)}</td>
                  <td>${esc(v.arrival || '—')}</td>
                  <td>${esc(v.departure || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `
      : 'No active records in this snapshot. Check source health before drawing conclusions.';
  }

  async function load(options = {}) {
    const silent = options.silent === true;

    if (state.loading) return;

    state.loading = true;

    if (!silent) {
      $('healthText').textContent = 'Loading published snapshot';
    }

    try {
      const response = await fetch(
        `${DATA_URL}?t=${Date.now()}`,
        { cache: 'no-store' }
      );

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();

      if (!Array.isArray(data.vessels)) {
        throw new Error('Snapshot format is invalid');
      }

      state.data = data;
      state.lastChecked = new Date();

      render();

    } catch (error) {
      console.error('Marine Watch refresh failed:', error);

      if (state.data) {
        $('healthDot').className = 'dot bad';
        $('healthText').textContent =
          `Refresh failed: ${error.message}. Showing last available snapshot.`;

        updateHealth();

        $('healthDot').className = 'dot bad';
        $('healthText').textContent =
          `Refresh failed: ${error.message}. Showing last available snapshot.`;

      } else {
        $('healthDot').className = 'dot bad';
        $('healthText').textContent = 'Unable to load snapshot';
        $('updatedText').textContent = error.message;

        $('vesselRows').innerHTML =
          '<tr><td colspan="6" class="empty">Data snapshot unavailable. Try Reload or check the GitHub Actions workflow.</td></tr>';

        $('feedCards').textContent = 'No snapshot is available.';
      }

    } finally {
      state.loading = false;
    }
  }

  function startAutomaticRefresh() {
    if (state.refreshTimer) {
      clearInterval(state.refreshTimer);
    }

    state.refreshTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        load({ silent: true });
      }
    }, REFRESH_INTERVAL);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      load({ silent: true });
    }
  });

  function exportCsv() {
    if (!state.data) return;

    const columns = [
      'name',
      'status',
      'category',
      'berth',
      'cargo',
      'arrival',
      'departure',
      'mmsi',
      'liveAis',
      'locationVerified'
    ];

    const quote = value =>
      `"${String(value ?? '').replace(/"/g, '""')}"`;

    const csv = [
      columns.join(','),
      ...state.data.vessels.map(v =>
        columns.map(key => quote(v[key])).join(',')
      )
    ].join('\r\n');

    const link = document.createElement('a');
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' })
    );

    link.href = url;
    link.download = 'prince-rupert-vessel-snapshot.csv';
    link.click();

    URL.revokeObjectURL(url);
  }

  function copyBrief() {
    const d = state.data;
    if (!d) return;

    const c = d.counts || {};

    const briefing = `
PRINCE RUPERT MARINE SHIFT BRIEFING
Snapshot: ${d.updatedAtLocal || d.updatedAt}
Vessel records: ${c.total ?? 0}
In port / alongside: ${c.in_dock ?? 0}
At anchor: ${c.anchored ?? 0}
Inbound: ${c.inbound ?? 0}
Departed: ${c.departed ?? 0}
PRPA feed: ${d.feeds?.prpa?.ok ? 'available' : 'unavailable'}
AIS enrichment: ${d.feeds?.transportial?.ok ? 'available' : 'unavailable'}

Public-source situational awareness only. Verify all information in authoritative systems.
`.trim();

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(briefing)
        .then(() => alert('Briefing copied.'))
        .catch(() => alert(briefing));
    } else {
      alert(briefing);
    }
  }

  document.querySelectorAll('.tab').forEach(button => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(item =>
        item.classList.toggle('active', item === button)
      );

      document.querySelectorAll('.view').forEach(view =>
        view.classList.toggle(
          'active',
          view.id === `view-${button.dataset.view}`
        )
      );

      if (button.dataset.view === 'operations' && state.map) {
        setTimeout(() => state.map.invalidateSize(), 100);
      }
    });
  });

  document.querySelectorAll('.kpi').forEach(button => {
    button.addEventListener('click', () => {
      state.filter = button.dataset.filter;

      document.querySelectorAll('.kpi').forEach(item =>
        item.classList.toggle('active', item === button)
      );

      render();
    });
  });

  $('search').addEventListener('input', event => {
    state.query = event.target.value.toLowerCase().trim();
    render();
  });

  $('reloadBtn').addEventListener('click', () => load());
  $('csvBtn').addEventListener('click', exportCsv);
  $('copyBrief').addEventListener('click', copyBrief);
  $('printBtn').addEventListener('click', () => window.print());

  initMap();
  load();
  startAutomaticRefresh();
})();
