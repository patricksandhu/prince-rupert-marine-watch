
import fs from 'node:fs/promises';

const PRPA_URL = 'https://www.rupertport.com/arrivals-departures/';
const AIS_URL = 'https://transportial.com/en-us/tools/freight-map/port/prince-rupert';

const TIMEZONE = 'America/Vancouver';

const TERMINALS = {
  'Fairview North': [54.2902, -130.3545],
  'Fairview South': [54.2836, -130.3528],
  'Westview Terminal': [54.2954, -130.3515],
  'Prince Rupert Grain': [54.2294, -130.3272],
  'Trigon Pacific Terminal': [54.2206, -130.3248],
  'Watson Island Bulk Terminal': [54.2348, -130.2896],
  'AltaGas Ridley Island': [54.2155, -130.3195],
  'Northland Cruise Terminal': [54.3118, -130.3325]
};

const ANCHOR = {
  '01': [54.303, -130.362],
  '02': [54.306, -130.370],
  '03': [54.299, -130.376],
  '04': [54.294, -130.382],
  '05': [54.288, -130.388],
  '06': [54.281, -130.394],
  '07': [54.274, -130.402],
  '08': [54.267, -130.409],
  '09': [54.260, -130.415],
  '10': [54.253, -130.422],
  '16': [54.238, -130.448],
  '18': [54.228, -130.462],
  '20': [54.219, -130.475],
  '21': [54.212, -130.486],
  '25': [54.198, -130.510],
  '28': [54.185, -130.532]
};

// Clean HTML and normalize text
const clean = value =>
  String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCodePoint(Number(n))
    )
    .replace(/\s+/g, ' ')
    .trim();

const norm = value =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

function localTime(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'medium'
  }).format(date);
}

// Fetch with timeout and one retry
async function fetchText(url) {
  let lastError;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          'user-agent':
            'Mozilla/5.0 (compatible; PrinceRupertMarineWatch/3.0)',
          accept: 'text/html,application/xhtml+xml',
          'accept-language': 'en-CA,en;q=0.9'
        },
        signal: AbortSignal.timeout(30000)
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const html = await response.text();

      if (!html || html.length < 100) {
        throw new Error('Source returned an empty or incomplete page');
      }

      return html;

    } catch (error) {
      lastError = error;
      console.error(`Fetch attempt ${attempt} failed:`, error.message);

      if (attempt < 2) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }
  }

  throw lastError;
}

// Extract PRPA vessel information
function parsePrpa(html) {
  const tableMatch = html.match(
    /<table\b[^>]*id=["']shippingChart["'][^>]*>([\s\S]*?)<\/table>/i
  );

  if (!tableMatch) {
    throw new Error('PRPA shippingChart table not found');
  }

  const block = tableMatch[1];

  const body =
    block.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i)?.[1] ||
    block;

  const vessels = [];

  for (const row of body.matchAll(
    /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  )) {
    const cells = [
      ...row[1].matchAll(
        /<td\b[^>]*>([\s\S]*?)<\/td>/gi
      )
    ].map(match => clean(match[1]));

    if (cells.length < 6 || !cells[1]) continue;

    if (/vessel\s*name/i.test(cells[1])) continue;

    vessels.push({
      status: cells[0] || 'Unknown',
      name: cells[1],
      arrival: cells[2] || '',
      berth: cells[3] || '',
      cargo: cells[4] || 'Unspecified',
      departure: cells[5] || '',
      source: 'PRPA'
    });
  }

  return vessels;
}

// Extract embedded AIS JSON
function extractJsonObject(html, marker) {
  const markerIndex = html.indexOf(marker);

  if (markerIndex < 0) {
    throw new Error('AIS embedded vessel data not found');
  }

  const start = html.indexOf('{', markerIndex);

  if (start < 0) {
    throw new Error('AIS JSON object not found');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < Math.min(html.length, start + 100000); i++) {
    const char = html[i];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === '\\' && inString) {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (!inString) {
      if (char === '{') depth++;

      if (char === '}') {
        depth--;

        if (depth === 0) {
          return JSON.parse(html.slice(start, i + 1));
        }
      }
    }
  }

  throw new Error('AIS JSON is incomplete');
}

function parseAis(html) {
  const data = extractJsonObject(html, '"vessels"');

  const list =
    Array.isArray(data.list) ? data.list :
    Array.isArray(data.vessels) ? data.vessels :
    Array.isArray(data.data?.list) ? data.data.list :
    null;

  if (!list) {
    throw new Error('AIS vessel list missing or changed');
  }

  return list;
}

// Corrected vessel classification
function classify(vessel) {
  const status = String(vessel.status || '').toLowerCase().trim();
  const berth = String(vessel.berth || '').toLowerCase().trim();

  // 1. Explicit departure
  if (
    /\b(departed|departure|sailed|cleared|left port)\b/.test(status) ||
    /\b(departed|sailed|left port)\b/.test(berth)
  ) {
    return 'departed';
  }

  // 2. Inbound BEFORE anchorage
  if (
    /\b(pending|expected|inbound|arriving|approaching)\b/.test(status) ||
    /\barrives to\b/.test(berth) ||
    /\binbound to\b/.test(berth) ||
    berth.includes('pilot station')
  ) {
    return 'inbound';
  }

  // 3. Anchored
  if (
    berth.includes('anchorage') ||
    /\b(anchor|anchored)\b/.test(status)
  ) {
    return 'anchored';
  }

  // 4. Confirmed terminal berth
  for (const name of Object.keys(TERMINALS)) {
    if (berth.includes(name.toLowerCase())) {
      return 'in_dock';
    }
  }

  return 'unknown';
}

// Identify berth or anchorage reference
function locationFromBerth(raw) {
  const berth = String(raw || '')
    .replace(/^Arrives to\s+/i, '')
    .trim()
    .toLowerCase();

  for (const [name, coordinates] of Object.entries(TERMINALS)) {
    if (berth.includes(name.toLowerCase())) {
      return {
        lat: coordinates[0],
        lon: coordinates[1],
        locationVerified: true,
        locationLabel: name,
        locationType: 'published berth reference'
      };
    }
  }

  const match = berth.match(
    /anchorage\s*(?:no\.?|number|#)?\s*0?(\d+)/i
  );

  if (match) {
    const id = match[1].padStart(2, '0');

    if (ANCHOR[id]) {
      return {
        lat: ANCHOR[id][0],
        lon: ANCHOR[id][1],
        locationVerified: true,
        locationLabel: `Anchorage ${id}`,
        locationType: 'published anchorage reference'
      };
    }
  }

  return {
    lat: null,
    lon: null,
    locationVerified: false,
    locationLabel: raw || 'Unspecified',
    locationType: 'not mapped'
  };
}

// Validate AIS coordinates
function aisPosition(vessel) {
  const lat = Number(vessel.lat ?? vessel.latitude);
  const lon = Number(
    vessel.lon ?? vessel.lng ?? vessel.longitude
  );

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180 ||
    (lat === 0 && lon === 0)
  ) {
    return null;
  }

  return { lat, lon };
}

// Main collection
const checkedAt = new Date();

let prpa = [];
let ais = [];

let prpaError = null;
let aisError = null;

try {
  prpa = parsePrpa(await fetchText(PRPA_URL));
} catch (error) {
  prpaError = error.message;
  console.error('PRPA ERROR:', prpaError);
}

try {
  ais = parseAis(await fetchText(AIS_URL));
} catch (error) {
  aisError = error.message;
  console.error('AIS ERROR:', aisError);
}

// Do not publish a misleading empty snapshot if both sources fail
if (prpaError && aisError) {
  throw new Error(
    `Both data feeds failed. PRPA: ${prpaError}. AIS: ${aisError}`
  );
}

// Index AIS observations by normalized vessel name
const aisByName = new Map();

for (const vessel of ais) {
  const key = norm(vessel.name);

  if (key && !aisByName.has(key)) {
    aisByName.set(key, vessel);
  }
}

const matched = new Set();
const vessels = [];
const vesselIds = new Set();

// Process PRPA vessels
for (const [index, vessel] of prpa.entries()) {
  const key = norm(vessel.name);

  if (!key || vesselIds.has(key)) continue;

  vesselIds.add(key);

  const live = aisByName.get(key) || null;

  if (live) matched.add(key);

  const location = locationFromBerth(vessel.berth);

  vessels.push({
    id: key || `VESSEL-${index}`,
    name: vessel.name,
    status: vessel.status,
    category: classify(vessel),
    berth: vessel.berth || 'Unassigned',
    cargo: vessel.cargo || 'Unspecified',
    arrival: vessel.arrival,
    departure: vessel.departure,

    liveAis: Boolean(live),
    mmsi: live?.mmsi || null,
    vesselType: live?.category || null,
    lengthM: live?.lengthM || null,
    aisDestination: live?.destination || null,

    ...location,

    sources: live
      ? ['PRPA', 'Transportial']
      : ['PRPA']
  });
}

// Add unique AIS-only observations
const aisSeen = new Set();

for (const vessel of ais) {
  const key = norm(vessel.name);
  const mmsi = String(vessel.mmsi || '').trim();

  if (!key && !mmsi) continue;

  const identity = mmsi
    ? `MMSI-${mmsi}`
    : `NAME-${key}`;

  if (aisSeen.has(identity)) continue;
  aisSeen.add(identity);

  if (key && matched.has(key)) continue;

  const position = aisPosition(vessel);

  // AIS-only observations are not confirmed port arrivals.
  // Do not automatically count stationary vessels as in-port
  // or moving vessels as inbound.
  vessels.push({
    id: `AIS-${mmsi || key}`,
    name: vessel.name || 'AIS vessel',
    status: vessel.stationary
      ? 'Stationary (AIS)'
      : 'Underway (AIS)',

    category: 'unknown',
    berth: 'AIS-only observation',
    cargo: vessel.category || 'Unspecified',

    arrival: '',
    departure: '',

    liveAis: true,
    mmsi: vessel.mmsi || null,
    vesselType: vessel.category || null,
    lengthM: vessel.lengthM || null,
    aisDestination: vessel.destination || null,

    lat: position?.lat ?? null,
    lon: position?.lon ?? null,

    locationVerified: Boolean(position),
    locationLabel: position
      ? 'AIS-reported position'
      : 'No position supplied',

    locationType: position
      ? 'AIS-reported position'
      : 'not mapped',

    sources: ['Transportial']
  });
}

// Count vessels by mutually exclusive category
const counts = {
  total: vessels.length,

  in_dock: vessels.filter(
    v => v.category === 'in_dock'
  ).length,

  anchored: vessels.filter(
    v => v.category === 'anchored'
  ).length,

  inbound: vessels.filter(
    v => v.category === 'inbound'
  ).length,

  departed: vessels.filter(
    v => v.category === 'departed'
  ).length,

  unknown: vessels.filter(
    v => v.category === 'unknown'
  ).length,

  liveAisMatched: vessels.filter(
    v => v.liveAis && v.sources.includes('PRPA')
  ).length,

  aisOnly: vessels.filter(
    v => v.sources.length === 1 &&
         v.sources[0] === 'Transportial'
  ).length
};

// Verify category totals
const classifiedTotal =
  counts.in_dock +
  counts.anchored +
  counts.inbound +
  counts.departed +
  counts.unknown;

if (classifiedTotal !== counts.total) {
  throw new Error('Vessel counting validation failed');
}

// Feed health
function feedStatus(error, count) {
  if (error) return 'error';
  if (count === 0) return 'empty';
  return 'ok';
}

const prpaStatus = feedStatus(prpaError, prpa.length);
const aisStatus = feedStatus(aisError, ais.length);

const feeds = {
  prpa: {
    ok: !prpaError,
    status: prpaStatus,
    count: prpa.length,
    checkedAt: checkedAt.toISOString(),
    error: prpaError,
    url: PRPA_URL
  },

  transportial: {
    ok: !aisError,
    status: aisStatus,
    count: ais.length,
    checkedAt: checkedAt.toISOString(),
    error: aisError,
    url: AIS_URL
  }
};

// Overall health
const health =
  prpaError || aisError ? 'error' :
  prpa.length === 0 || ais.length === 0 ? 'warning' :
  'ok';

// Final snapshot
const snapshot = {
  schemaVersion: 2,

  updatedAt: checkedAt.toISOString(),
  updatedAtLocal: localTime(checkedAt),
  timezone: TIMEZONE,

  health,

  feeds,
  counts,
  vessels,

  notes: [
    'A failed feed must never be interpreted as zero vessel activity.',
    'An empty feed means extraction succeeded but returned no vessels.',
    'Inbound classification takes priority over anchorage berth descriptions.',
    'AIS-only observations are not confirmed PRPA arrivals or departures.',
    'AIS-only observations remain unknown until independently classified.',
    'Each vessel is assigned one classification only.',
    'Vessels are matched between sources using normalized names.',
    'Map coordinates are shown only for named PRPA berth or anchorage references or actual AIS coordinates.',
    'Published berth and anchorage coordinates are reference locations, not independently verified GPS positions.',
    'Unknown classifications must not be silently counted as inbound.',
    'A successful snapshot records the actual collection timestamp.'
  ]
};

// Save snapshot
await fs.mkdir('data', { recursive: true });

await fs.writeFile(
  'data/snapshot.json',
  JSON.stringify(snapshot, null, 2) + '\n'
);

// Console report
console.log('\n======================================');
console.log(' PRINCE RUPERT MARINE WATCH');
console.log('======================================');

console.log('Updated:', snapshot.updatedAtLocal);
console.log('Overall health:', health);

console.log('\nPRPA:', prpaStatus, '| Vessels:', prpa.length);
console.log('AIS:', aisStatus, '| Vessels:', ais.length);

console.log('\nVESSEL COUNTS');
console.log('Total:', counts.total);
console.log('Alongside:', counts.in_dock);
console.log('Anchored:', counts.anchored);
console.log('Inbound:', counts.inbound);
console.log('Departed:', counts.departed);
console.log('Unknown:', counts.unknown);
console.log('AIS matched:', counts.liveAisMatched);
console.log('AIS only:', counts.aisOnly);

if (prpaError) console.error('\nPRPA ERROR:', prpaError);
if (aisError) console.error('\nAIS ERROR:', aisError);

console.log('\nSnapshot saved: data/snapshot.json');
console.log('======================================\n');
