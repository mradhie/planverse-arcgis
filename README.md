# PLANVERSE AI — ArcGIS edition

GeoAI spatial-planning decision support that runs **entirely in the browser**.
It uses the **ArcGIS Maps SDK for JavaScript** and **ArcGIS Living Atlas** data.
There is no server, no database and no localhost: the app is a set of static
files that can be hosted free (for example on GitHub Pages) and embedded in
**ArcGIS StoryMaps**, **Experience Builder** or **Dashboards**.

> Draw a development site → live data discovery → STATE 0 (current) →
> proposed development (STATE 1) → LLM-assisted AHP (CR ≤ 0.10) →
> spatial MCDA + statutory constraints → PLANVERSE score → AI-optimized
> scenario (STATE 2) → NBS tree planting → publish to ArcGIS Online.

## Three pages

| Page | What it is |
|---|---|
| `index.html` | **Analysis**: the 8-step tool. First visit shows a welcome card; `?site=sample` runs the Putrajaya case study automatically. |
| `story.html` | **Story**: a scrollytelling page (EN / BM) over a full-screen ArcGIS map. It covers built-up growth 2017→2024 measured live from Living Atlas land cover, the site, State 0, WorldPop population, the proposal, AHP weights, the MCDA score and the AI-optimized plan. A *Try it yourself* chapter runs the real engines on sliders. Deep links work, e.g. `story.html#ch-explore`. |
| `dashboard.html` | **Dashboard**: KPI cards, an ArcGIS map with current / proposed / optimized / suitability views and click-to-isolate classes, an indicator table for the three states, AHP weights, suitability mix, recommendations, NBS and data sources. It can be printed or saved as PDF. |

Story and Dashboard read `assets/data/sample.json` (a real run for Putrajaya
Presint 16). After a visitor runs their own analysis, the tool saves a
snapshot in their browser; `dashboard.html?src=last` and
`story.html?src=last` then show that run instead. To rebuild the sample, run
`node tools/make-sample.js`.

## Esri technology used

| Part | Esri technology |
|---|---|
| 2D map, AOI drawing, before/after | ArcGIS Maps SDK for JavaScript 4.32: `MapView`, `Sketch`, `Swipe`, client-side `FeatureLayer` with popups |
| 3D scene | `SceneView` on **World Elevation (Terrain3D)**, extruded analysis cells |
| Land cover (GeoAI) | **Esri Sentinel-2 10 m Land Cover** (Impact Observatory · Microsoft · Esri), 2017–2024, Living Atlas ImageServer |
| Population | **WorldPop 100 m Total Population** (Living Atlas ImageServer) |
| Elevation / slope | **World Elevation Terrain3D** (`ElevationLayer.queryElevation`) |
| Basemaps | Esri World Street Map, World Imagery, World Boundaries & Places |
| Sharing results | **ArcGIS Online**: hosted feature layers (Grid + Summary) and a Web Map, created with OAuth 2.0 sign-in |

Other open data, all fetched live from the browser: OpenStreetMap (Overpass),
ECMWF ERA5 (Open-Meteo), NASA CMR (HLS Sentinel-2 / Landsat metadata) and
Nominatim (place search).

## Project layout

```
index.html              app shell (ArcGIS SDK from js.arcgis.com)
oauth-callback.html     ArcGIS OAuth popup callback (for Publish)
assets/js/config.js     public settings: ArcGIS Online App ID, portal URL
assets/js/core/util.js        helpers (PHP-compatible rounding, point-in-polygon …)
assets/js/core/providers.js   data access: Living Atlas rasters, OSM, ERA5, CMR, LLM
assets/js/core/engines.js     analysis engines (Discovery, STATE 0, Context,
                              Constraints, Predict, AHP, MCDA, Optimize, Explain, NBS)
assets/js/core/species.js     tree species database (NBS)
assets/js/api.js        in-browser router with the same API.call() interface as the PHP back end
assets/js/map.js        ArcGIS 2D map (PVMap)
assets/js/globe3d.js    ArcGIS 3D scene (Globe3D)
assets/js/agol.js       GeoJSON export + Publish to ArcGIS Online
assets/js/ui.js, app.js, charts.js, export.js   UI, workflow, charts, Excel/PDF export
assets/js/snapshot.js   compact run snapshot shared by the tool, Story and Dashboard
assets/js/story.js, dashboard.js   Story and Dashboard pages
assets/css/atlas.css    shared design tokens (navy / teal / sand, Space Grotesk, Inter, JetBrains Mono)
assets/data/sample.json case-study run used by Story and Dashboard
tools/node-test.js      headless end-to-end test against the live services
tools/make-sample.js    rebuilds assets/data/sample.json
```

## Deploy on GitHub Pages (free, public URL)

1. Create a free account at github.com, then create a **public** repository,
   for example `planverse-ai`.
2. Upload **the contents of this folder** (`index.html` must be at the
   repository root). Use *Add file → Upload files*, or with git:
   ```
   git init && git add . && git commit -m "PLANVERSE AI ArcGIS edition"
   git branch -M main
   git remote add origin https://github.com/<user>/planverse-ai.git
   git push -u origin main
   ```
3. In the repository, go to **Settings → Pages → Source: Deploy from a branch →
   `main` / root → Save**.
4. After about 1 minute the app is live at
   `https://<user>.github.io/planverse-ai/`.

Any static host works the same way (Netlify, Cloudflare Pages, Vercel).

## Enable "Publish to ArcGIS Online" (optional)

1. Sign in to ArcGIS Online and go to **Content → New item → Developer
   credentials → OAuth 2.0 credentials**.
2. Add this redirect URL: `https://<user>.github.io/planverse-ai/oauth-callback.html`.
3. Copy the **Client ID** into `assets/js/config.js` (`agolAppId`). The Client
   ID is public, not a secret. If you leave it empty, the app asks for it when
   you publish and stores it only in that browser.
4. In the app, after the SCORE step: **☁ PUBLISH TO ARCGIS ONLINE**. This creates:
   - `PV_<project>_Grid`: hosted feature layer, one polygon per analysed cell
     (`class_cur`, `class_dev`, `class_opt`, `suit_*`, `elev_m`, `slope_pct`,
     `transit_m`, `zone`).
   - `PV_<project>_Summary`: the AOI polygon with the PLANVERSE scores,
     indicators before / after / optimized, AHP weights and explanation.
   - `PLANVERSE — <project>`: a Web Map with current / proposed / optimized
     layers. Use it in Dashboards and StoryMaps.

   Publishing requires an account with the *publisher* role. A student or
   organisational account is fine.

Without publishing, **⬇ GeoJSON** downloads the same two layers. In ArcGIS
Online, use *Content → New item → drag the file → create a hosted feature
layer*.

## Embed in ArcGIS StoryMaps / Experience Builder

- **StoryMaps:** *Add block → Embed → paste the GitHub Pages URL*, and choose
  "Embed" (interactive), not "Card". `story.html` and `dashboard.html`
  can be embedded the same way.
- **Experience Builder:** add an *Embed* widget with the URL.
- **Dashboards:** use the published Web Map / layers (map element, indicators
  on `score_overall`, serial chart on the `*_before / *_after / *_opt` fields).

## LLM (optional)

The AHP weights are deterministic unless an LLM is configured in the DEFINE
step: Groq, Gemini or OpenRouter (free keys), or Ollama on the visitor's own
computer. The key is stored only in the visitor's browser (`localStorage`) and
sent only to the chosen provider. **Never put an API key in `config.js`**,
because that file is public.

## Testing

```
node tools/node-test.js [out.json]
```

This runs the whole pipeline (acquire → predict → AHP → optimize → MCDA →
explain → NBS) in Node against the live services. The engines were checked
against the original PHP engines on the same STATE 0. Predict, AHP, Optimize,
MCDA, Explain and NBS gave identical results.

## Differences from the original PHP/Leaflet version

- ESA WorldCover → **Esri Sentinel-2 10 m Land Cover** (selectable year 2017–2024).
  Classes are mapped to the WorldCover-equivalent codes, so the engine logic is unchanged.
- Meta HRSL → **WorldPop 100 m**. SRTM/Terrarium → **ArcGIS World Elevation**.
  Terrarium stays as an automatic fallback.
- Leaflet / MapLibre → ArcGIS Maps SDK (Sketch, Swipe, SceneView, popups on every cell).
- Satellite image upload / ML classification is not included (it needed a
  Python server).
- Projects are kept in the browser (`localStorage`) instead of SQLite.
- Text fix: the runoff explanation now quotes the real impervious-surface %
  (the original printed the runoff values there).

## Known limitations

- The public Overpass (OpenStreetMap) servers are sometimes busy (HTTP 429/504).
  The app retries and then continues without the OSM refinements: buildings,
  roads, transit stops and protected areas. It logs this in the acquisition
  pipeline. Run again later for the full result.
- Very large AOIs (thousands of ha) produce many 25 m cells. Analysis is
  slower, and the publish step can take a few minutes.

## Data credits

Esri, Impact Observatory, Microsoft (Sentinel-2 10 m Land Cover, CC BY 4.0) ·
WorldPop (CC BY 4.0) · Esri World Elevation · © OpenStreetMap contributors (ODbL) ·
ECMWF ERA5 via Open-Meteo (CC BY 4.0) · NASA LP DAAC (HLS) · Nominatim.
