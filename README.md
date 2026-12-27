# Prince Rupert Marine Watch — Independent GitHub Edition

A standalone, public-source marine operations dashboard. It is designed to be hosted on **GitHub Pages** and to collect a refreshed public-data snapshot with **GitHub Actions**. It does not require Cloudflare, a Cloudflare account, a separate server, or a paid backend.

## What it does

- Reads the PRPA arrivals/departures page and parses its published shipping table.
- Attempts to enrich schedule records using the public Transportial Prince Rupert page.
- Publishes a JSON snapshot in `data/snapshot.json`.
- Displays vessel schedule, category counts, feed health, a port map, shift briefing, CSV export and print-to-PDF.
- Uses `America/Vancouver` for the collection timestamp.
- Plots vessel locations only when there is a named berth/anchorage reference, or actual coordinates supplied by the AIS source. Berth-reference dots are explicitly labelled as references, not live GPS.

## Important limitations

1. PRPA and Transportial are third-party sources. Their page structure, availability, terms and access controls can change. The collector reports errors instead of pretending a failed feed is healthy.
2. GitHub scheduled Actions are best-effort and can be delayed. A 15-minute cron schedule is an attempt, not a guaranteed refresh SLA. You can also run the workflow manually from the Actions tab.
3. The public Transportial page may not expose actual latitude/longitude for every vessel. No coordinates are invented when they are absent.
4. This is a public-information awareness dashboard only. It is not affiliated with PRPA, CBSA, the Canadian Coast Guard or any terminal operator. It is not an official navigation, clearance, targeting, enforcement or intelligence system. Do not add protected operational, personal, crew, passenger, cargo-manifest or enforcement information.
5. The browser map uses Leaflet, CARTO basemap tiles and OpenSeaMap tiles from external providers; an internet connection is required for those map tiles.

## Publish it on GitHub Pages

1. Create a new GitHub repository. For a public repository on a free GitHub account, set visibility to **Public**.
2. Upload the contents of this folder to the repository root (not the containing folder).
3. Ensure the default branch is named `main`.
4. Open **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
5. Open **Actions** and enable workflows if GitHub asks.
6. Open **Collect public port data and deploy site** and select **Run workflow** for the first collection/deployment.
7. When it succeeds, GitHub displays the Pages URL in the workflow deployment environment and under Settings → Pages.

The workflow runs on every push to `main`, can be run manually, and is scheduled every 15 minutes. The collector commits the latest public snapshot to `data/snapshot.json`, then deploys the static site.

## Project files

- `index.html` — dashboard structure
- `styles.css` — responsive dark interface
- `app.js` — browser-side filtering, map, briefing and exports
- `scripts/collect-data.mjs` — Node.js public-source collector
- `.github/workflows/deploy.yml` — collection, snapshot commit and GitHub Pages deployment
- `data/snapshot.json` — latest collected data; starts as an explicitly empty/unverified snapshot

## Local preview

From this folder, run a simple static server, for example:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. To test data collection (requires Node.js 22 and internet access):

```bash
node scripts/collect-data.mjs
```

## Data interpretation

Vessel categories are heuristically classified from the PRPA status and berth text. Always confirm important details with the original source and authoritative operational systems. The map does not infer a ship's position from its category or index in a list.
