/* PLANVERSE AI — ArcGIS edition
 * 2D map built on the ArcGIS Maps SDK for JavaScript (4.x, AMD CDN).
 * Same public API as the original Leaflet PVMap, so app.js / ui.js work
 * unchanged:  init · enableDraw · enableEdit · collectAoi · setLandCover …
 *
 *  - Basemaps: Esri World Street Map / World Imagery (no API key needed)
 *  - AOI drawing: ArcGIS Sketch widget
 *  - Analysis grid: client-side FeatureLayers (popups on every cell)
 *  - Before/after: ArcGIS Swipe widget
 *  - Elevation: ArcGIS World Elevation (Terrain3D) injected into PVP
 */
const PVMap = (() => {
  let M = null;               // loaded SDK modules
  let map = null, view = null;
  let aoiLayer = null, constraintsLayer = null, bufferCircleLayer = null, nbsLayer = null;
  let gridLayer = null, gridLayerLeft = null, ringLayer = null;
  let sketch = null, swipe = null;
  let aoiChangeCb = null;
  let ready = false;
  const readyWaiters = [];
  let basemaps = {};

  const LC_COLORS = {
    'Building': '#c0392b', 'Road / Impervious': '#7f8c8d', 'Other Impervious': '#95a5a6',
    'Tree Canopy': '#145a32', 'Vegetation': '#27ae60', 'Grass / Open': '#a9dfbf',
    'Agriculture': '#e6c14f', 'Bare Land': '#c8a165', 'Water': '#3498db',
  };
  window.PVColors = window.PVColors || { landcover: LC_COLORS };

  const state = {
    mode: 'landcover', mapState: 'current', swipeMode: false, swipeLeft: 'current', swipeRight: 'developed',
    cells: [], stepM: 25, cellStepM: null, bufferCells: [], bufferStepM: 100,
    devCells: {}, optCells: {}, suitability: null,
    layers: {
      landcover: true, green: false, impervious: false, agriculture: false, water: false, tree: false,
      slope: false, elevation: false, transit: false, uhi: false, runoff: false, traffic: false,
      constraints: true, buffer: true,
    },
    trafficCur: null, trafficDev: null, bufferM: 0, constraints: [],
  };

  // ------------------------------------------------------------ styling
  const CLASS_GROUP = {
    green: ['Tree Canopy', 'Vegetation', 'Grass / Open', 'Agriculture'],
    impervious: ['Building', 'Road / Impervious', 'Other Impervious'],
    agriculture: ['Agriculture'], water: ['Water'], tree: ['Tree Canopy'],
  };
  const HL_PRIORITY = ['tree', 'water', 'agriculture', 'green', 'impervious'];
  const HL_COLORS = { green: '#22c55e', impervious: '#f43f5e', agriculture: '#facc15', water: '#0ea5e9', tree: '#15803d' };
  const SLOPE_RAMP = [['#16a34a', '0 – 2%'], ['#84cc16', '2 – 5%'], ['#eab308', '5 – 10%'], ['#f97316', '10 – 20%'], ['#dc2626', '> 20%']];
  const TRAFFIC_RAMP = [['#dc2626', '1 Very High'], ['#f97316', '2 Very Low'], ['#eab308', '3 High'], ['#84cc16', '4 Low'], ['#22c55e', '5 Moderate (best)']];
  const ELEV_RAMP = [['#0ea5e9', '< 25 m'], ['#38bdf8', '25 – 50 m'], ['#fbbf24', '50 – 100 m'], ['#d97706', '100 – 200 m'], ['#92400e', '> 200 m']];
  const TRANSIT_RAMP = [['#16a34a', '≤ 250 m'], ['#84cc16', '≤ 500 m'], ['#eab308', '≤ 1000 m'], ['#f97316', '≤ 2000 m'], ['#dc2626', '> 2000 m']];
  const UHI_HEAT = { 'Building': 0.85, 'Road / Impervious': 0.80, 'Other Impervious': 0.80, 'Bare Land': 0.62, 'Agriculture': 0.45, 'Grass / Open': 0.40, 'Vegetation': 0.34, 'Tree Canopy': 0.30, 'Water': 0.25 };
  const UHI_RAMP = [['#38bdf8', 'Cool (0.25–0.35)'], ['#4ade80', 'Mild (0.35–0.45)'], ['#facc15', 'Warm (0.45–0.60)'], ['#fb923c', 'Hot (0.60–0.75)'], ['#dc2626', 'Hottest (≥ 0.75)']];
  const RUNOFF_C_MAP = { 'Building': 0.90, 'Road / Impervious': 0.85, 'Other Impervious': 0.85, 'Bare Land': 0.55, 'Agriculture': 0.42, 'Grass / Open': 0.35, 'Vegetation': 0.30, 'Tree Canopy': 0.25, 'Water': 1.00 };
  const RUNOFF_RAMP = [['#16a34a', 'Low (≤ 0.30)'], ['#84cc16', 'Moderate (≤ 0.40)'], ['#eab308', 'Medium (≤ 0.50)'], ['#f97316', 'High (≤ 0.70)'], ['#dc2626', 'Very high (> 0.70)']];
  function classHeat(cls) {
    const h = UHI_HEAT[cls];
    if (h == null) return '#eab308';
    if (h < 0.35) return UHI_RAMP[0][0]; if (h < 0.45) return UHI_RAMP[1][0];
    if (h < 0.60) return UHI_RAMP[2][0]; if (h < 0.75) return UHI_RAMP[3][0];
    return UHI_RAMP[4][0];
  }
  function classRunoff(cls) {
    const c = RUNOFF_C_MAP[cls];
    if (c == null) return '#eab308';
    if (c <= 0.30) return RUNOFF_RAMP[0][0]; if (c <= 0.40) return RUNOFF_RAMP[1][0];
    if (c <= 0.50) return RUNOFF_RAMP[2][0]; if (c <= 0.70) return RUNOFF_RAMP[3][0];
    return RUNOFF_RAMP[4][0];
  }
  function rampColor(ramp, breaks, v) {
    if (v == null) return null;
    for (let i = 0; i < 4; i++) if (v <= breaks[i]) return ramp[i][0];
    return ramp[4][0];
  }
  const slopeColor = v => rampColor(SLOPE_RAMP, [2, 5, 10, 20], v);
  const transitColor = v => rampColor(TRANSIT_RAMP, [250, 500, 1000, 2000], v);
  function elevColor(v) {
    if (v == null) return null;
    if (v < 25) return ELEV_RAMP[0][0]; if (v < 50) return ELEV_RAMP[1][0];
    if (v < 100) return ELEV_RAMP[2][0]; if (v < 200) return ELEV_RAMP[3][0];
    return ELEV_RAMP[4][0];
  }
  function trafficColor(score) {
    if (score == null) return '#64748b';
    if (score >= 4.8) return '#22c55e'; if (score >= 3.8) return '#84cc16';
    if (score >= 2.8) return '#eab308'; if (score >= 1.8) return '#f97316';
    return '#dc2626';
  }
  function suitColor(s) {
    if (s >= 0.75) return '#16a34a'; if (s >= 0.62) return '#84cc16';
    if (s >= 0.48) return '#eab308'; if (s >= 0.34) return '#f97316';
    return '#dc2626';
  }
  const isGreen = (cls) => ['Tree Canopy', 'Vegetation', 'Grass / Open', 'Agriculture'].includes(cls);

  function cellStyle(c, mapState) {
    const L = state.layers;
    if (L.slope && c.slope_pct != null) return { color: slopeColor(c.slope_pct), alpha: 0.75 };
    if (L.elevation && c.elev != null) return { color: elevColor(c.elev), alpha: 0.75 };
    if (L.transit && c.transit_m != null) return { color: transitColor(c.transit_m), alpha: 0.75 };
    if (L.traffic) {
      const idx = (mapState === 'developed' || mapState === 'optimized') ? state.trafficDev : state.trafficCur;
      return { color: trafficColor(idx), alpha: 0.8 };
    }
    if (L.uhi) return { color: classHeat(c.class), alpha: 0.8 };
    if (L.runoff) return { color: classRunoff(c.class), alpha: 0.8 };
    for (const k of HL_PRIORITY) if (L[k] && CLASS_GROUP[k].includes(c.class)) return { color: HL_COLORS[k], alpha: 0.8 };
    if (L.landcover) return { color: LC_COLORS[c.class] || '#999', alpha: 0.85 };
    return null;
  }

  /** Styled AOI cells for one map state: [{cell, cls, color, alpha, s}] */
  function styledCells(mapState) {
    const cells = state.cells;
    if (!cells.length) return [];
    if (state.mode === 'suitability' && state.suitability) {
      const grid = state.suitability[mapState] || state.suitability.current;
      const byId = new Map(cells.map(c => [c.id, c]));
      return grid.filter(g => byId.has(g.id)).map(g => ({ cell: byId.get(g.id), cls: g.class || byId.get(g.id).class, color: suitColor(g.s), alpha: 0.92, s: g.s }));
    }
    if (mapState === 'difference') {
      const out = [];
      const byId = new Map(cells.map(c => [String(c.id), c]));
      const ids = new Set([...Object.keys(state.devCells), ...Object.keys(state.optCells)]);
      for (const id of ids) {
        const b = byId.get(String(id));
        if (!b) continue;
        const d = state.devCells[id], o = state.optCells[id];
        let color = null, change = '';
        if (d && isGreen(b.class) && !isGreen(d)) { color = '#ef4444'; change = 'Green removed by development'; }
        else if (d && !isGreen(b.class) && isGreen(d)) { color = '#4ade80'; change = 'Green added'; }
        else if (d) { color = '#f59e0b'; change = 'Built surface replaced'; }
        if (o && isGreen(o)) { color = '#38bdf8'; change = 'Green restored (AI optimized)'; }
        if (!color) continue;
        out.push({ cell: b, cls: o || d || b.class, color, alpha: 0.9, change });
      }
      return out;
    }
    const overrides = mapState === 'developed' ? state.devCells : (mapState === 'optimized' ? state.optCells : {});
    const fallback = mapState === 'optimized' ? state.devCells : {};
    const out = [];
    for (const c of cells) {
      const cls = overrides[c.id] || fallback[c.id] || c.class;
      const st = cellStyle({ ...c, class: cls }, mapState);
      if (!st) continue;
      out.push({ cell: c, cls, color: st.color, alpha: st.alpha });
    }
    return out;
  }

  // ------------------------------------------------------------ geometry
  const R = 6378137;
  const toMerc = (lng, lat) => {
    const x = lng * Math.PI / 180 * R;
    const y = Math.log(Math.tan(Math.PI / 4 + Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 360)) * R;
    return [x, y];
  };
  const fromMerc = (x, y) => [x / R * 180 / Math.PI, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI];

  function cellRing(lat, lng, dLat, dLng) {
    return [
      toMerc(lng - dLng / 2, lat + dLat / 2), toMerc(lng + dLng / 2, lat + dLat / 2),
      toMerc(lng + dLng / 2, lat - dLat / 2), toMerc(lng - dLng / 2, lat - dLat / 2),
      toMerc(lng - dLng / 2, lat + dLat / 2),
    ];
  }
  /** Grid spacing in degrees, measured from the cell centres (so cells tile exactly). */
  function gridSpacing(cells, stepM) {
    const meanLat = cells.reduce((a, c) => a + c.lat, 0) / Math.max(1, cells.length);
    const fb = { dLat: stepM / 111320.0, dLng: stepM / (111320.0 * Math.cos(meanLat * Math.PI / 180)) };
    const mode = (vals, guess) => {
      const u = [...new Set(vals.map(v => Math.round(v * 1e7)))].sort((a, b) => a - b);
      const hist = new Map();
      for (let i = 1; i < u.length; i++) { const d = u[i] - u[i - 1]; if (d > guess * 1e7 * 0.5 && d < guess * 1e7 * 1.5) hist.set(d, (hist.get(d) || 0) + 1); }
      let best = null, n = 0;
      hist.forEach((c, d) => { if (c > n) { n = c; best = d; } });
      return best ? best / 1e7 : guess;
    };
    if (cells.length < 4) return fb;
    return { dLat: mode(cells.map(c => c.lat), fb.dLat), dLng: mode(cells.map(c => c.lng), fb.dLng) };
  }
  function stepDeg(cells, stepM) { return gridSpacing(cells, stepM); }
  // geodesic area / length — same formulas as turf (used by the Leaflet version)
  function ringAreaM2(ring) {
    let area = 0;
    const n = ring.length;
    if (n < 3) return 0;
    const rad = Math.PI / 180;
    for (let i = 0; i < n; i++) {
      const p1 = ring[i], p2 = ring[(i + 1) % n], p3 = ring[(i + 2) % n];
      area += (p3[0] * rad - p1[0] * rad) * Math.sin(p2[1] * rad);
    }
    return Math.abs(area * R * R / 2);
  }
  function lineLengthM(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) {
      const [lo1, la1] = pts[i - 1], [lo2, la2] = pts[i];
      const dLat = (la2 - la1) * Math.PI / 180, dLon = (lo2 - lo1) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(la1 * Math.PI / 180) * Math.cos(la2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
      d += 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 6371008.8;
    }
    return d;
  }
  function geodesicCircle(lat, lng, radiusM, n = 96) {
    const pts = [];
    const d = radiusM / 6371008.8, la1 = lat * Math.PI / 180, lo1 = lng * Math.PI / 180;
    for (let i = 0; i <= n; i++) {
      const brg = (i / n) * 2 * Math.PI;
      const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(brg));
      const lo2 = lo1 + Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
      pts.push(toMerc(lo2 * 180 / Math.PI, la2 * 180 / Math.PI));
    }
    return pts;
  }
  const SR = { wkid: 3857 };

  // ------------------------------------------------------------ grid layers
  const FIELDS = [
    { name: 'oid', type: 'oid' }, { name: 'cell_id', type: 'string' }, { name: 'class', type: 'string' },
    { name: 'prev_class', type: 'string' }, { name: 'color', type: 'string' }, { name: 'elev_m', type: 'double' },
    { name: 'slope_pct', type: 'double' }, { name: 'transit_m', type: 'double' }, { name: 'suitability', type: 'double' },
    { name: 'change', type: 'string' }, { name: 'zone', type: 'string' },
  ];
  function hexA(hex, a) {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a];
  }
  function makeGridLayer(items, dLat, dLng, title, zone) {
    const colors = new Map();
    const source = items.map((it, i) => {
      const key = it.color + '|' + it.alpha;
      colors.set(key, it);
      const c = it.cell;
      return new M.Graphic({
        geometry: { type: 'polygon', rings: [cellRing(c.lat, c.lng, dLat, dLng)], spatialReference: SR },
        attributes: {
          oid: i + 1, cell_id: String(c.id), class: it.cls, prev_class: c.class, color: key,
          elev_m: c.elev ?? null, slope_pct: c.slope_pct ?? null, transit_m: c.transit_m ?? null,
          suitability: it.s ?? null, change: it.change || null, zone,
        },
      });
    });
    const renderer = {
      type: 'unique-value', field: 'color',
      uniqueValueInfos: [...colors.entries()].map(([key, it]) => ({
        value: key, symbol: { type: 'simple-fill', color: hexA(it.color, it.alpha), outline: { width: 0, color: [0, 0, 0, 0] } },
      })),
    };
    return new M.FeatureLayer({
      title, source, fields: FIELDS, objectIdField: 'oid', geometryType: 'polygon', spatialReference: SR,
      renderer, legendEnabled: false, outFields: ['*'],
      popupTemplate: {
        title: '{class}',
        content: [{ type: 'fields', fieldInfos: [
          { fieldName: 'zone', label: 'Zone' }, { fieldName: 'prev_class', label: 'Current land cover' },
          { fieldName: 'change', label: 'Change' }, { fieldName: 'suitability', label: 'Suitability (0–1)', format: { places: 3 } },
          { fieldName: 'elev_m', label: 'Elevation (m)', format: { places: 1 } }, { fieldName: 'slope_pct', label: 'Slope (%)', format: { places: 2 } },
          { fieldName: 'transit_m', label: 'Distance to transit stop (m)', format: { places: 0, digitSeparator: true } },
          { fieldName: 'cell_id', label: 'Cell ID' },
        ] }],
      },
    });
  }

  function buildMainGrid(mapState) {
    const items = styledCells(mapState);
    if (!items.length) return null;
    const { dLat, dLng } = stepDeg(state.cells, state.cellStepM || state.stepM);
    return makeGridLayer(items, dLat, dLng, 'PLANVERSE grid — ' + mapState, 'AOI');
  }
  function buildRingGrid() {
    if (!state.bufferCells.length) return null;
    const items = [];
    for (const c of state.bufferCells) {
      const st = cellStyle(c, 'current');
      if (st) items.push({ cell: c, cls: c.class, color: st.color, alpha: 0.75 });
    }
    if (!items.length) return null;
    const { dLat, dLng } = stepDeg(state.bufferCells, state.bufferStepM || 100);
    return makeGridLayer(items, dLat, dLng, 'Analysis buffer cells', 'Buffer');
  }

  let redrawTimer = 0;
  function redrawGrids() {
    if (!ready) return;
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(doRedraw, 30);
  }
  function doRedraw() {
    [gridLayer, gridLayerLeft, ringLayer].forEach(l => { if (l) { map.remove(l); l.destroy(); } });
    gridLayer = gridLayerLeft = ringLayer = null;
    ringLayer = buildRingGrid();
    if (ringLayer) map.add(ringLayer, 0);
    gridLayer = buildMainGrid(state.mapState);
    if (gridLayer) map.add(gridLayer, ringLayer ? 1 : 0);
    if (state.swipeMode) {
      gridLayerLeft = buildMainGrid(state.swipeLeft);
      if (gridLayerLeft) map.add(gridLayerLeft, map.layers.indexOf(gridLayer));
      if (swipe) {
        swipe.leadingLayers.removeAll(); swipe.trailingLayers.removeAll();
        if (gridLayerLeft) swipe.leadingLayers.add(gridLayerLeft);
        if (gridLayer) swipe.trailingLayers.add(gridLayer);
      }
    }
    if (window.Globe3D && Globe3D.isActive()) Globe3D.syncFrom2D(state.mode, state.mapState);
  }

  // ------------------------------------------------------------ init
  function loadModules() {
    const names = ['Map', 'views/MapView', 'Basemap', 'layers/TileLayer', 'layers/GraphicsLayer', 'layers/FeatureLayer',
      'layers/ElevationLayer', 'Graphic', 'widgets/Sketch', 'widgets/Swipe', 'widgets/ScaleBar', 'widgets/Home',
      'geometry/Multipoint', 'geometry/Extent', 'geometry/geometryEngine'];
    return new Promise((resolve, reject) => {
      if (typeof window.require !== 'function') { reject(new Error('ArcGIS Maps SDK failed to load')); return; }
      window.require(names.map(n => 'esri/' + n), (...mods) => {
        const keys = ['Map', 'MapView', 'Basemap', 'TileLayer', 'GraphicsLayer', 'FeatureLayer', 'ElevationLayer', 'Graphic',
          'Sketch', 'Swipe', 'ScaleBar', 'Home', 'Multipoint', 'Extent', 'geometryEngine'];
        resolve(Object.fromEntries(keys.map((k, i) => [k, mods[i]])));
      }, reject);
    });
  }

  function init() {
    loadModules().then(mods => {
      M = mods;
      const AGS = 'https://services.arcgisonline.com/arcgis/rest/services/';
      basemaps = {
        osm: new M.Basemap({ title: 'World Street Map', baseLayers: [new M.TileLayer({ url: AGS + 'World_Street_Map/MapServer' })] }),
        sat: new M.Basemap({
          title: 'World Imagery',
          baseLayers: [new M.TileLayer({ url: AGS + 'World_Imagery/MapServer' })],
          referenceLayers: [new M.TileLayer({ url: AGS + 'Reference/World_Boundaries_and_Places/MapServer' })],
        }),
      };
      constraintsLayer = new M.GraphicsLayer({ title: 'Planning constraints' });
      bufferCircleLayer = new M.GraphicsLayer({ title: 'Analysis buffer' });
      nbsLayer = new M.GraphicsLayer({ title: 'NBS planting' });
      aoiLayer = new M.GraphicsLayer({ title: 'AOI' });
      map = new M.Map({ basemap: basemaps.osm, layers: [constraintsLayer, bufferCircleLayer, nbsLayer, aoiLayer] });
      view = new M.MapView({
        container: 'map', map, center: [101.6869, 3.139], zoom: 14,
        constraints: { snapToZoom: false },
        popup: { dockEnabled: false, defaultPopupTemplateEnabled: false },
      });
      view.ui.move('zoom', 'top-left');
      view.ui.add(new M.Home({ view }), 'top-left');
      view.ui.add(new M.ScaleBar({ view, unit: 'metric' }), 'bottom-left');

      sketch = new M.Sketch({
        view, layer: aoiLayer, creationMode: 'update',
        availableCreateTools: ['polygon', 'rectangle'],
        visibleElements: { selectionTools: { 'lasso-selection': false, 'rectangle-selection': false }, settingsMenu: false },
      });
      sketch.viewModel.polygonSymbol = { type: 'simple-fill', color: [34, 197, 94, 0.08], outline: { color: [34, 197, 94, 1], width: 2 } };
      sketch.viewModel.updateOnGraphicClick = false;
      view.ui.add(sketch, 'top-left');
      const changed = () => { if (aoiChangeCb) aoiChangeCb(collectAoi()); };
      sketch.on('create', (e) => { if (e.state === 'complete') { styleAoi(e.graphic); fitAoi(); changed(); } });
      sketch.on('update', (e) => { if (e.state === 'complete') changed(); });
      sketch.on('delete', changed);
      sketch.on(['undo', 'redo'], changed);

      // ArcGIS World Elevation for every cell (replaces the Terrarium tiles)
      const elev = new M.ElevationLayer({ url: 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer' });
      if (window.PVP) {
        PVP.Elevation.queryFn = async (pts) => {
          const out = [];
          for (let i = 0; i < pts.length; i += 4000) {
            const mp = new M.Multipoint({ points: pts.slice(i, i + 4000), spatialReference: { wkid: 4326 } });
            const r = await elev.queryElevation(mp, { demResolution: 'finest-contiguous', noDataValue: -9999 });
            for (const p of r.geometry.points) out.push(p[2] === -9999 ? null : p[2]);
          }
          return out;
        };
      }

      view.when(() => {
        ready = true;
        readyWaiters.splice(0).forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
        redrawGrids();
        applyConstraints();
        drawBufferCircle();
      });
    }).catch(err => {
      console.error('[PVMap]', err);
      const el = document.getElementById('js-error-banner');
      if (el) { el.textContent = 'Map failed to load: ' + err.message + ' — check your internet connection.'; el.classList.remove('hidden'); }
    });

    document.querySelectorAll('.ms-btn[data-state]').forEach(btn => btn.addEventListener('click', () => {
      if (state.swipeMode) { state.swipeRight = btn.dataset.state === 'current' ? 'developed' : btn.dataset.state; setState(state.swipeRight); updateSwipeTags(); return; }
      setState(btn.dataset.state);
    }));
    document.getElementById('suit-btn').addEventListener('click', () => setMode(state.mode === 'landcover' ? 'suitability' : 'landcover'));
    document.getElementById('swipe-btn').addEventListener('click', () => (state.swipeMode ? disableSwipe() : enableSwipe()));
    document.getElementById('btn-3d').addEventListener('click', () => { if (window.Globe3D) Globe3D.toggle(); });
    const baseBtn = (name) => {
      if (map && basemaps[name]) map.basemap = basemaps[name];
      document.getElementById('base-osm').classList.toggle('active', name === 'osm');
      document.getElementById('base-sat').classList.toggle('active', name === 'sat');
    };
    document.getElementById('base-osm').addEventListener('click', () => baseBtn('osm'));
    document.getElementById('base-sat').addEventListener('click', () => baseBtn('sat'));
    wireLayersPanel();
  }
  function whenReady(fn) { if (ready) fn(); else readyWaiters.push(fn); }
  function styleAoi(g) {
    if (g) g.symbol = { type: 'simple-fill', color: [34, 197, 94, 0.08], outline: { color: [34, 197, 94, 1], width: 2 } };
  }

  // ------------------------------------------------------------ state & legend
  function setState(s) {
    state.mapState = s;
    document.querySelectorAll('.ms-btn[data-state]').forEach(b => b.classList.toggle('active', b.dataset.state === s));
    refreshLegend();
    redrawGrids();
    if (window.Globe3D) Globe3D.syncFrom2D(state.mode, s);
  }
  function setMode(m) {
    state.mode = m;
    document.getElementById('suit-btn').classList.toggle('active', m === 'suitability');
    refreshLegend();
    redrawGrids();
    if (window.Globe3D) Globe3D.syncFrom2D(m, state.mapState);
  }
  function refreshLegend() {
    const el = document.getElementById('legend');
    if (!state.cells.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    let title = '', items = [];
    const single = (label, color) => `<div class="lg-item"><span class="sw" style="background:${color}"></span>${label}</div>`;
    if (state.mode === 'suitability') {
      title = 'DEVELOPMENT SUITABILITY';
      items = [['#16a34a', '≥ 0.75 Highly suitable'], ['#84cc16', '0.62 – 0.75 Suitable'], ['#eab308', '0.48 – 0.62 Moderate'], ['#f97316', '0.34 – 0.48 Marginal'], ['#dc2626', '< 0.34 Unsuitable']].map(([c, t]) => single(t, c));
    } else if (state.mapState === 'difference') {
      title = 'BEFORE/AFTER DIFFERENCE';
      items = [['#ef4444', 'Green removed by development'], ['#f59e0b', 'Built surface replaced'], ['#4ade80', 'Green added'], ['#38bdf8', 'Green restored (AI optimized)']].map(([c, t]) => single(t, c));
    } else {
      const L = state.layers;
      title = 'ACTIVE OVERLAYS';
      const rampItems = (name, ramp) => `<div style="margin-top:5px;font-weight:700;color:var(--text)">${name}</div>` + ramp.map(([c, t]) => single(t, c)).join('');
      if (L.slope) items.push(rampItems('SLOPE', SLOPE_RAMP));
      if (L.elevation) items.push(rampItems('ELEVATION', ELEV_RAMP));
      if (L.transit) items.push(rampItems('TRANSIT ACCESS', TRANSIT_RAMP));
      if (L.traffic) items.push(rampItems('TRAFFIC EXPOSURE', TRAFFIC_RAMP));
      if (L.uhi) items.push(rampItems('UHI / HEAT', UHI_RAMP));
      if (L.runoff) items.push(rampItems('PEAK RUNOFF (C)', RUNOFF_RAMP));
      for (const k of HL_PRIORITY) if (L[k]) items.push(single({ green: 'Green coverage', impervious: 'Impervious surface', agriculture: 'Agriculture / food', water: 'Water bodies', tree: 'Tree canopy' }[k], HL_COLORS[k]));
      if (L.landcover) items.push(Object.entries(LC_COLORS).map(([k, c]) => single(k, c)).join(''));
      if (L.buffer) items.push(single('Analysis buffer', '#a78bfa'));
    }
    el.innerHTML = `<div style="font-weight:700;margin-bottom:5px;letter-spacing:.8px">${title}</div>` + items.join('') +
      '<div class="hint" style="margin-top:6px;font-size:10px">Click any cell for its attributes</div>';
  }

  // ------------------------------------------------------------ swipe
  function swipeLabel(s) { return s === 'optimized' ? 'AI OPTIMIZED' : s.toUpperCase(); }
  function updateSwipeTags() {
    const t = document.getElementById('swipe-tags');
    if (t) t.innerHTML = `<span class="sw-tag" style="left:12px">CURRENT — BEFORE</span><span class="sw-tag" style="right:12px">${swipeLabel(state.swipeRight)} — AFTER</span>`;
  }
  function enableSwipe() {
    if (!ready || !state.cells.length || state.swipeMode) return;
    state.swipeMode = true;
    state.swipeLeft = 'current';
    state.swipeRight = state.mapState === 'current' ? 'developed' : state.mapState;
    state.mapState = state.swipeRight;
    document.querySelectorAll('.ms-btn[data-state]').forEach(b => b.classList.toggle('active', b.dataset.state === state.swipeRight));
    swipe = new M.Swipe({ view, leadingLayers: [], trailingLayers: [], position: 50, direction: 'horizontal' });
    view.ui.add(swipe);
    let tags = document.getElementById('swipe-tags');
    if (!tags) {
      tags = document.createElement('div');
      tags.id = 'swipe-tags';
      tags.style.cssText = 'position:absolute;top:58px;left:0;right:0;pointer-events:none;z-index:500';
      document.getElementById('map-wrap').appendChild(tags);
    }
    updateSwipeTags();
    document.getElementById('swipe-btn').classList.add('active');
    refreshLegend();
    doRedraw();
  }
  function disableSwipe() {
    state.swipeMode = false;
    if (swipe) { view.ui.remove(swipe); swipe.destroy(); swipe = null; }
    const tags = document.getElementById('swipe-tags');
    if (tags) tags.remove();
    document.getElementById('swipe-btn').classList.remove('active');
    refreshLegend();
    doRedraw();
  }

  // ------------------------------------------------------------ layers panel
  function setLayer(name, on) {
    if (!(name in state.layers)) return state.layers;
    if (on && HL_PRIORITY.includes(name)) state.layers.landcover = false;
    if (on && name === 'landcover') HL_PRIORITY.forEach(k => { state.layers[k] = false; });
    state.layers[name] = !!on;
    if (!on && HL_PRIORITY.includes(name) && !HL_PRIORITY.some(k => state.layers[k])) state.layers.landcover = true;
    if (name === 'constraints' && constraintsLayer) constraintsLayer.visible = !!on;
    if (name === 'buffer' && bufferCircleLayer) bufferCircleLayer.visible = !!on;
    syncLayerCheckboxes();
    refreshLegend();
    redrawGrids();
    return state.layers;
  }
  function syncLayerCheckboxes() {
    document.querySelectorAll('#layers-panel input[data-ly]').forEach(cb => { cb.checked = !!state.layers[cb.dataset.ly]; });
  }
  function wireLayersPanel() {
    const btn = document.getElementById('layers-btn');
    const panel = document.getElementById('layers-panel');
    if (!btn || !panel) return;
    const defs = [
      ['landcover', 'Land cover (all classes)'], ['green', 'Green coverage'], ['impervious', 'Impervious surface'],
      ['agriculture', 'Agriculture / food'], ['water', 'Water bodies'], ['tree', 'Tree canopy'],
      ['slope', 'Slope (%)'], ['elevation', 'Elevation (m)'], ['transit', 'Transit access'],
      ['uhi', 'UHI / heat'], ['runoff', 'Peak runoff potential'], ['traffic', 'Traffic exposure (expert class)'],
      ['constraints', 'Planning constraints'], ['buffer', 'Analysis buffer'],
    ];
    panel.innerHTML = defs.map(([k, label]) => `
      <label class="ly-row"><input type="checkbox" data-ly="${k}" ${state.layers[k] ? 'checked' : ''}><span class="ck"></span>${label}</label>`).join('');
    btn.addEventListener('click', (e) => { e.stopPropagation(); panel.classList.toggle('hidden'); });
    panel.addEventListener('click', (e) => {
      const cb = e.target.closest('input[data-ly]');
      if (cb) setLayer(cb.dataset.ly, cb.checked);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#layers-btn') && !e.target.closest('#layers-panel')) panel.classList.add('hidden');
    });
  }

  // ------------------------------------------------------------ data setters
  function setLandCover(cells, stepM, bufferCells, bufferStepM, cellStepM) {
    state.cells = Array.isArray(cells) ? cells : [];
    if (stepM) state.stepM = stepM;
    state.cellStepM = cellStepM || null;
    state.bufferCells = Array.isArray(bufferCells) ? bufferCells : [];
    state.bufferStepM = bufferStepM || 100;
    refreshLegend();
    redrawGrids();
  }
  function setDeveloped(dev) { state.devCells = {}; (dev || []).forEach(d => { state.devCells[d.id] = d.class; }); refreshLegend(); redrawGrids(); }
  function setOptimized(opt) { state.optCells = {}; (opt || []).forEach(d => { state.optCells[d.id] = d.class; }); refreshLegend(); redrawGrids(); }
  function setTraffic(cur, dev) {
    state.trafficCur = cur != null ? +cur : null;
    state.trafficDev = dev != null ? +dev : null;
    refreshLegend(); redrawGrids();
  }
  function setSuitability(grid) { state.suitability = grid; refreshLegend(); redrawGrids(); }

  function drawBufferCircle() {
    if (!ready) return;
    bufferCircleLayer.removeAll();
    if (!(state.bufferM > 0)) return;
    const a = collectAoi();
    if (!a) return;
    // buffer = band of width bufferM around the AOI boundary (as the engines measure it)
    let geom = null;
    try {
      const polys = aoiLayer.graphics.toArray().map(g => g.geometry).filter(Boolean);
      const buf = M.geometryEngine.geodesicBuffer(polys, state.bufferM, 'meters', true);
      geom = Array.isArray(buf) ? buf[0] : buf;
    } catch (e) { geom = null; }
    if (!geom) geom = { type: 'polygon', rings: [geodesicCircle(a.centroid.lat, a.centroid.lng, state.bufferM)], spatialReference: SR };
    bufferCircleLayer.add(new M.Graphic({
      geometry: geom,
      symbol: { type: 'simple-fill', color: [0, 0, 0, 0], outline: { color: '#a78bfa', width: 2, style: 'dash' } },
      attributes: { name: `Analysis buffer ${state.bufferM} m` },
      popupTemplate: { title: '{name}', content: 'Cells inside this buffer (AOI excluded) are included in every indicator.' },
    }));
  }
  function setAnalysisBuffer(m) { state.bufferM = +m || 0; whenReady(drawBufferCircle); }
  function setRing() { /* context ring == analysis buffer in this edition */ }

  function applyConstraints() {
    if (!ready) return;
    constraintsLayer.removeAll();
    for (const l of state.constraints || []) {
      for (const poly of l.polygons || []) {
        const ring = poly.map(p => toMerc(p.lng, p.lat));
        constraintsLayer.add(new M.Graphic({
          geometry: { type: 'polygon', rings: [ring], spatialReference: SR },
          symbol: { type: 'simple-fill', color: hexA(l.color, 0.12), outline: { color: l.color, width: 1.6 } },
          attributes: { name: l.name, type: l.type, overlap: l.overlap_pct, source: l.source },
          popupTemplate: { title: '{name}', content: '{type} constraint — overlap {overlap}% of AOI<br>Source: {source}' },
        }));
      }
    }
  }
  function setConstraints(layers) { state.constraints = layers || []; whenReady(applyConstraints); }

  // ------------------------------------------------------------ NBS
  function setNbsData(nbs) {
    whenReady(() => {
      nbsLayer.removeAll();
      if (!nbs || !nbs.planting_plan || !(nbs.planting_plan.total_trees > 0)) return;
      const plantable = state.cells.filter(c => ['Grass / Open', 'Bare Land', 'Agriculture'].includes(c.class));
      const species = nbs.planting_plan.species || [];
      const n = Math.min(plantable.length, 400);
      for (let i = 0; i < n; i++) {
        const c = plantable[Math.floor(i * plantable.length / n)];
        const sp = species[i % Math.max(1, species.length)] || {};
        const [x, y] = toMerc(c.lng, c.lat);
        nbsLayer.add(new M.Graphic({
          geometry: { type: 'point', x, y, spatialReference: SR },
          symbol: { type: 'simple-marker', size: 7, color: [34, 197, 94, 0.85], outline: { color: [21, 128, 61, 1], width: 1 } },
          attributes: { common: sp.common_name || 'Tree', sci: sp.scientific_name || '' },
          popupTemplate: { title: '{common}', content: '<i>{sci}</i> — candidate planting location' },
        }));
      }
    });
  }
  function clearNbs() { if (nbsLayer) nbsLayer.removeAll(); }

  // ------------------------------------------------------------ AOI
  function collectAoi() {
    if (!aoiLayer || !aoiLayer.graphics.length) return null;
    const rings = [];
    let totalArea = 0, perim = 0;
    aoiLayer.graphics.forEach(g => {
      const geom = g.geometry;
      if (!geom || geom.type !== 'polygon' || !geom.rings.length) return;
      const merc = geom.spatialReference && geom.spatialReference.isWGS84 ? null : true;
      const ll = geom.rings[0].map(([x, y]) => (merc ? fromMerc(x, y) : [x, y]));
      if (ll.length < 4) return;
      const first = ll[0], last = ll[ll.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) ll.push(first);
      rings.push(ll.map(([lng, lat]) => ({ lat, lng })));
      totalArea += ringAreaM2(ll);
      perim += lineLengthM(ll);
    });
    if (!rings.length) return null;
    const flat = rings.flat();
    const lats = flat.map(p => p.lat), lngs = flat.map(p => p.lng);
    // centroid = mean of all ring points incl. the closing one (as the Leaflet version)
    const centroid = { lat: lats.reduce((a, b) => a + b, 0) / lats.length, lng: lngs.reduce((a, b) => a + b, 0) / lngs.length };
    return {
      rings, bbox: [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], centroid,
      area_ha: +(totalArea / 10000).toFixed(2), perimeter_m: +perim.toFixed(1),
    };
  }
  function fitAoi() {
    whenReady(() => {
      const gs = aoiLayer.graphics.toArray().filter(g => g.geometry && g.geometry.extent);
      if (!gs.length) return;
      let ext = gs[0].geometry.extent.clone();
      gs.slice(1).forEach(g => { ext = ext.union(g.geometry.extent); });
      view.goTo(ext.expand(1.35), { duration: 900 }).catch(() => {});
    });
  }
  function flyTo(lat, lng, bbox, zoom = 15) {
    whenReady(() => {
      if (bbox) {
        const ext = new M.Extent({ xmin: bbox[2], ymin: bbox[0], xmax: bbox[3], ymax: bbox[1], spatialReference: { wkid: 4326 } });
        view.goTo(ext.expand(1.2), { duration: 1200 }).then(() => { if (view.zoom > 17) view.zoom = 17; }).catch(() => {});
      } else {
        view.goTo({ center: [lng, lat], zoom }, { duration: 1200 }).catch(() => {});
      }
    });
    if (window.Globe3D && Globe3D.isActive()) Globe3D.flyTo(lat, lng, bbox, zoom);
  }
  function clearAoi() {
    if (aoiLayer) aoiLayer.removeAll();
    if (bufferCircleLayer) bufferCircleLayer.removeAll();
    clearNbs();
    state.cells = []; state.bufferCells = []; state.devCells = {}; state.optCells = {}; state.suitability = null;
    if (state.swipeMode) disableSwipe();
    refreshLegend();
    redrawGrids();
  }
  function onAoiChange(cb) { aoiChangeCb = cb; }
  function enableDraw() { whenReady(() => sketch.create('polygon')); }
  function enableEdit() {
    whenReady(() => {
      if (!aoiLayer.graphics.length) { enableDraw(); return; }
      sketch.update(aoiLayer.graphics.toArray(), { tool: 'reshape' });
    });
  }
  /** latlngs: [[lat,lng], …] (Leaflet order, as the original API) */
  function addTestPolygon(latlngs) {
    whenReady(() => {
      const ring = latlngs.map(([lat, lng]) => toMerc(lng, lat));
      ring.push(ring[0]);
      const g = new M.Graphic({ geometry: { type: 'polygon', rings: [ring], spatialReference: SR } });
      styleAoi(g);
      aoiLayer.add(g);
      fitAoi();
      if (aoiChangeCb) aoiChangeCb(collectAoi());
    });
  }
  /** Add an AOI from GeoJSON-style rings [[lng,lat],…] (used by "load sample site"). */
  function setAoiRings(rings) {
    whenReady(() => {
      aoiLayer.removeAll();
      for (const r of rings) {
        const g = new M.Graphic({ geometry: { type: 'polygon', rings: [r.map(([lng, lat]) => toMerc(lng, lat))], spatialReference: SR } });
        styleAoi(g);
        aoiLayer.add(g);
      }
      fitAoi();
      if (aoiChangeCb) aoiChangeCb(collectAoi());
    });
  }

  return {
    init, enableDraw, enableEdit, onAoiChange, collectAoi, fitAoi, clearAoi, flyTo,
    setBufferToggles() {}, setLandCover, setDeveloped, setOptimized, setTraffic,
    setSuitability, setConstraints, setRing, setAnalysisBuffer, setState, setMode, addTestPolygon, setAoiRings,
    setLayer, getLayers: () => ({ ...state.layers }),
    getState: () => ({ ...state, ringCells: state.bufferCells, ringStepM: state.bufferStepM }),
    setNbsData, clearNbs, whenReady,
    // satellite upload is not part of the ArcGIS edition — kept as no-ops for compatibility
    setSatelliteImage() {}, setSatelliteImageFromUrl() {}, clearSatelliteImage() {}, getSatelliteData: () => ({}),
    get map() { return map; }, get view() { return view; }, get modules() { return M; },
    styledCells, cellStyle, stepDeg, toMerc,
    getCenter: () => (view ? [view.center.latitude, view.center.longitude, view.zoom] : null),
  };
})();
window.PVMap = PVMap;
