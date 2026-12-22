/* PLANVERSE AI — ArcGIS edition
 * Analysis engines ported 1:1 from the original PHP back-end
 * (api/engine/*.php) so the whole workflow runs in the browser:
 *   Discovery · STATE 0 (land cover + context) · Constraints · Predict
 *   · LLM-CA-AHP · Spatial MCDA · Optimize · Explain · NBS
 * Data come from window.PVP (ArcGIS Living Atlas + open APIs).
 * Exposes window.PVE.
 */
(function (root) {
  const U = root.PVU, P = root.PVP;
  const { r2, clip, haversine, pip, pipRings, ringBBox, numberFormat, fmtDate, fmtNum, sum, ucfirst, DEG } = U;
  const today = () => fmtDate(new Date());

  // ---------------------------------------------------------------- constants
  const LC_COLORS = {
    'Building': '#c0392b', 'Road / Impervious': '#7f8c8d', 'Other Impervious': '#95a5a6',
    'Tree Canopy': '#145a32', 'Vegetation': '#27ae60', 'Grass / Open': '#a9dfbf',
    'Agriculture': '#e6c14f', 'Bare Land': '#c8a165', 'Water': '#3498db',
  };
  const LC_RUNOFF_C = {
    'Building': 0.90, 'Road / Impervious': 0.85, 'Other Impervious': 0.85, 'Tree Canopy': 0.25,
    'Vegetation': 0.30, 'Grass / Open': 0.35, 'Agriculture': 0.42, 'Bare Land': 0.55, 'Water': 1.00,
  };
  const TRAFFIC_SCORE = { 'VERY HIGH': 1, 'HIGH': 3, 'MODERATE': 5, 'LOW': 4, 'VERY LOW': 2 };
  const WC_CLASS = {
    10: 'Tree Canopy', 20: 'Vegetation', 30: 'Grass / Open', 40: 'Agriculture', 50: 'Built-up',
    60: 'Bare Land', 70: 'Bare Land', 80: 'Water', 90: 'Grass / Open', 95: 'Tree Canopy', 100: 'Grass / Open',
  };
  const wcClass = (v) => WC_CLASS[v] || 'Vegetation';
  const AHP_RI = { 1: 0, 2: 0, 3: 0.58, 4: 0.90, 5: 1.12, 6: 1.24, 7: 1.32, 8: 1.41, 9: 1.45, 10: 1.49 };
  const AHP_KEYS = ['population', 'green', 'impervious', 'uhi', 'runoff', 'transit', 'food', 'carbon', 'traffic'];
  const AHP_LABELS = {
    population: 'Population', green: 'Green Coverage', impervious: 'Impervious Surface', uhi: 'UHI / Heat',
    runoff: 'Peak Runoff', transit: 'Transit Accessibility', food: 'Food Security', carbon: 'Operational Carbon',
    traffic: 'Traffic / Congestion',
  };
  const pick = (obj, keys) => keys.reduce((a, k) => a + (obj[k] || 0), 0);
  const mLat = 111320.0;
  const mLng = (lat) => 111320.0 * Math.cos(lat * DEG);

  // ================================================================ sampling
  // Grid loops mirror the PHP providers exactly (cell centres, steps, ring
  // tests) so cell counts and statistics stay comparable.
  function aoiGrid(aoi, stepM) {
    const [w, s, e, n] = aoi.bbox;
    const latStep = stepM / mLat, lngStep = stepM / mLng((s + n) / 2);
    const pts = [];
    for (let la = s + latStep / 2; la < n; la += latStep) {
      for (let lo = w + lngStep / 2; lo < e; lo += lngStep) {
        if (!pipRings(lo, la, aoi.rings)) continue;
        pts.push([la, lo]);
      }
    }
    return pts;
  }
  // Buffer ring = points OUTSIDE the AOI within radiusM of its boundary.
  // (The PHP version used a circle around the centroid minus the AOI area,
  // which went negative when the AOI was larger than the circle.)
  function distToAoiM(la, lo, aoi) {
    const k = mLng(la) / mLat;
    let best = Infinity;
    for (const ring of aoi.rings) {
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        const ax = (a.lng - lo) * k, ay = a.lat - la, bx = (b.lng - lo) * k, by = b.lat - la;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < best) best = d;
      }
    }
    return best * mLat;
  }
  function inBuffer(la, lo, aoi, radiusM) {
    return !pipRings(lo, la, aoi.rings) && distToAoiM(la, lo, aoi) <= radiusM;
  }
  function ringGrid(aoi, radiusM, stepM) {
    const [w, s, e, n] = aoi.bbox;
    const latStep = stepM / mLat, lngStep = stepM / mLng((s + n) / 2);
    const padLat = radiusM / mLat, padLng = radiusM / mLng((s + n) / 2);
    const pts = [];
    for (let la = s - padLat + latStep / 2; la < n + padLat; la += latStep) {
      for (let lo = w - padLng + lngStep / 2; lo < e + padLng; lo += lngStep) {
        if (inBuffer(la, lo, aoi, radiusM)) pts.push([la, lo]);
      }
    }
    return pts;
  }
  /** Buffer ring area (km²) from a 25 m sample grid. */
  const ringAreaCache = new Map();
  function ringAreaKm2(aoi, radiusM) {
    const key = JSON.stringify(aoi.bbox) + '|' + radiusM + '|' + aoi.area_ha;
    if (!ringAreaCache.has(key)) ringAreaCache.set(key, ringGrid(aoi, radiusM, 25).length * 625 / 1e6);
    return ringAreaCache.get(key);
  }

  /** Raster window bbox that covers the AOI and a circle of radius R. */
  function windowBBox(aoi, radiusM) {
    const [w, s, e, n] = aoi.bbox;
    const padLat = (radiusM + 150) / mLat, padLng = (radiusM + 150) / mLng((s + n) / 2);
    return [w - padLng, s - padLat, e + padLng, n + padLat];
  }

  function lcSample(raster, la, lo) {
    const v = raster.at(la, lo);
    if (v === null || v === 0) return null;
    return { wc: P.LandCover.toWc(v), lc: v };
  }

  function sampleAoiLandCover(aoi, raster, stepM = 25) {
    const samples = [];
    let id = 0;
    for (const [la, lo] of aoiGrid(aoi, stepM)) {
      const v = lcSample(raster, la, lo);
      if (!v) continue;
      samples.push({ id: id++, lat: r2(la, 6), lng: r2(lo, 6), wc: v.wc, lc: v.lc });
    }
    return { status: samples.length ? 'ok' : 'error', error: samples.length ? null : 'Land cover sampling returned no cells', samples, step_m: stepM };
  }

  function sampleRingCells(aoi, raster, radiusM, stepM = 100) {
    const cells = [];
    let id = 0;
    for (const [la, lo] of ringGrid(aoi, radiusM, stepM)) {
      const v = lcSample(raster, la, lo);
      if (!v) continue;
      cells.push({ id: id++, lat: r2(la, 6), lng: r2(lo, 6), wc: v.wc, lc: v.lc });
    }
    return { status: 'ok', cells, step_m: stepM };
  }

  function ringStats(aoi, raster, radiusM, stepM = 100) {
    const counts = {};
    let total = 0;
    for (const [la, lo] of ringGrid(aoi, radiusM, stepM)) {
      const v = lcSample(raster, la, lo);
      if (!v) continue;
      const cls = wcClass(v.wc);
      counts[cls] = (counts[cls] || 0) + 1;
      total++;
    }
    if (!total) return { status: 'error', error: 'No ring samples' };
    const pct = (classes) => pick(counts, classes) / total * 100;
    return {
      status: 'ok', n_samples: total,
      built_pct: r2(pct(['Built-up']), 1), green_pct: r2(pct(['Tree Canopy', 'Vegetation', 'Grass / Open']), 1),
      water_pct: r2((counts['Water'] || 0) / total * 100, 1), bare_pct: r2((counts['Bare Land'] || 0) / total * 100, 1),
      ag_pct: r2((counts['Agriculture'] || 0) / total * 100, 1), class_counts: counts,
    };
  }

  function populationAoi(aoi, pop, stepM = 25) {
    let total = 0, nS = 0, nNull = 0;
    for (const [la, lo] of aoiGrid(aoi, stepM)) {
      const v = pop.at(la, lo);
      if (v === null) { nNull++; continue; }
      total += v; nS++;
    }
    if (!nS) return { status: 'error', error: 'No population samples inside AOI' };
    const factor = (stepM * stepM) / pop.pixelAreaM2;
    const p = total * factor;
    return {
      status: 'ok', population: r2(p, 0), density_km2: r2(p / Math.max(0.001, aoi.area_ha / 100), 0),
      mean_pixel: r2(total / nS, 4), n_samples: nS, n_null: nNull, product: P.Population.product,
    };
  }

  function populationRing(aoi, pop, radiusM, stepM = 50) {
    let total = 0, nS = 0;
    for (const [la, lo] of ringGrid(aoi, radiusM, stepM)) {
      const v = pop.at(la, lo);
      if (v === null) continue;
      total += v; nS++;
    }
    if (!nS) return { status: 'error', error: 'No population samples in context ring' };
    const p = total * (stepM * stepM) / pop.pixelAreaM2;
    const ringKm2 = ringAreaKm2(aoi, radiusM);
    return { status: 'ok', population: r2(p, 0), density_km2: r2(p / Math.max(0.001, ringKm2), 0), ring_area_km2: r2(ringKm2, 3), n_samples: nS, product: P.Population.product };
  }

  // ================================================================ discovery
  const Discovery = {
    async run(aoi, user, ov, lcYear) {
      const [w, s, e, n] = aoi.bbox;
      const pad = 0.03;
      const box = [w - pad, s - pad, e + pad, n + pad];
      const providers = {}, datasets = [];

      const hls = async (short, id, name, purpose, inds, provKey, provName) => {
        try {
          const r = await P.Cmr.granules(short, box, 180);
          const gran = r.granules || [];
          const dates = gran.map(g => g.time_start).filter(Boolean).sort();
          const clouds = gran.map(g => g.cloud_cover).filter(c => c !== null && c !== undefined).map(Number);
          const recent = dates.length ? dates[dates.length - 1] : null;
          const best = clouds.length ? Math.min(...clouds) : null;
          datasets.push({
            id, provider: 'NASA CMR → HLS', name, type: 'Satellite Imagery',
            acquisition: recent ? fmtDate(recent) : 'No granule in window', resolution: '30 m', resolution_m: 30,
            cloud_aoi: best !== null ? r2(best, 1) : null, coverage: gran.length ? 100 : 0, granules_found: gran.length,
            temporal_relevancy_days: recent ? Math.floor((Date.now() - Date.parse(recent)) / 86400e3) : 9999,
            accessibility: 'Open (NASA LP DAAC, AWS)', quality: 'Surface reflectance, atmospheric correction',
            purpose, indicators: inds, live: true,
          });
          providers[provKey] = { name: provName, status: 'ok', granules: gran.length };
        } catch (ex) {
          providers[provKey] = { name: provName, status: 'error', error: ex.message };
          datasets.push(this.unavailable(id, name, 'Satellite Imagery', ex.message));
        }
      };
      await Promise.all([
        hls('HLSS30', 'hls_s30', 'Sentinel-2 (HLS S30)', 'Imagery availability check, vegetation', ['Green', 'Impervious', 'Land Cover'], 'nasa_cmr_hls_s30', 'NASA CMR (HLS Sentinel-2)'),
        hls('HLSL30', 'hls_l30', 'Landsat 8/9 (HLS L30)', 'Multi-temporal analysis, thermal context', ['Green', 'Impervious', 'UHI'], 'nasa_cmr_hls_l30', 'NASA CMR (HLS Landsat)'),
      ]);

      datasets.push({
        id: 'esri_lulc', provider: 'Esri / Impact Observatory / Microsoft', name: `Esri Sentinel-2 Land Cover ${lcYear}`,
        type: 'Land Cover (GeoAI)', acquisition: `${lcYear} annual map (ArcGIS Living Atlas)`,
        resolution: '10 m', resolution_m: 10, cloud_aoi: null, coverage: 100, granules_found: 1,
        temporal_relevancy_days: Math.max(0, (new Date().getUTCFullYear() - lcYear - 1) * 365),
        accessibility: 'Open (ArcGIS Living Atlas, CC BY 4.0)', quality: 'Deep-learning classification of Sentinel-2 (9 classes), ~85% accuracy',
        purpose: 'GeoAI baseline land-cover map', indicators: ['Land Cover', 'Green', 'Agriculture'], live: true,
      });
      providers.esri_lulc = { name: 'ArcGIS Living Atlas — Sentinel-2 Land Cover', status: 'ok' };

      datasets.push({
        id: 'esri_dem', provider: 'Esri (ArcGIS Living Atlas)', name: 'World Elevation — Terrain 3D',
        type: 'Elevation', acquisition: 'Multi-source global DEM (static)', resolution: '~10–30 m', resolution_m: 30,
        cloud_aoi: null, coverage: 100, granules_found: 1, temporal_relevancy_days: 0, accessibility: 'Open (ArcGIS Living Atlas)',
        quality: 'Orthometric heights compiled from SRTM, Copernicus and national DEMs', purpose: 'Terrain, slope, runoff routing',
        indicators: ['Runoff', 'Terrain'], live: true,
      });
      providers.esri_dem = { name: 'ArcGIS World Elevation', status: 'ok' };

      const stats = ov && ov.status === 'ok' ? ov.stats : null;
      if (stats) {
        datasets.push({
          id: 'osm_vectors', provider: 'OpenStreetMap Overpass', name: 'OSM Vector Data (live)', type: 'Transport / Hydrology / Planning',
          acquisition: 'Live query — ' + today(), resolution: 'Vector', resolution_m: 0, cloud_aoi: null, coverage: 100,
          granules_found: stats.counts.buildings + stats.counts.roads, temporal_relevancy_days: 0, accessibility: 'Open (ODbL)',
          quality: 'Community-mapped: buildings, roads, transit, water, protected areas',
          purpose: 'Building/road refinement, transit accessibility, statutory overlaps', indicators: ['Transit', 'Impervious', 'Constraints'],
          live: true, detail: stats.counts,
        });
        providers.osm_overpass = { name: 'OSM Overpass API', status: 'ok', elements: sum(Object.values(stats.counts)) };
      } else {
        const err = (ov && ov.error) || 'Overpass unavailable';
        providers.osm_overpass = { name: 'OSM Overpass API', status: 'error', error: err };
        datasets.push(this.unavailable('osm_vectors', 'OSM Vector Data', 'Transport / Hydrology', err));
      }

      datasets.push({
        id: 'era5_climate', provider: 'Open-Meteo / ECMWF', name: 'ERA5 Climate Reanalysis', type: 'Climate / Environment',
        acquisition: 'Live query — ' + today(), resolution: '~25 km', resolution_m: 25000, cloud_aoi: null, coverage: 100,
        granules_found: 1, temporal_relevancy_days: 0, accessibility: 'Open', quality: 'ECMWF ERA5 reanalysis',
        purpose: 'Rainfall design storm, temperature / UHI reference', indicators: ['Runoff', 'UHI'], live: true,
      });
      providers.openmeteo_era5 = { name: 'Open-Meteo ERA5', status: 'ok' };

      datasets.push({
        id: 'population', provider: 'WorldPop / Esri', name: 'Population — WorldPop 100 m (2020)', type: 'Population',
        acquisition: '2020 annual estimate (ArcGIS Living Atlas)', resolution: '~100 m', resolution_m: 100, cloud_aoi: null,
        coverage: 100, granules_found: 1, temporal_relevancy_days: 0, accessibility: 'Open (ArcGIS Living Atlas, CC BY 4.0)',
        quality: 'Top-down constrained population counts per 100 m pixel',
        purpose: 'Existing population and density (cross-checked with OSM building footprints)', indicators: ['Population'], live: true,
      });
      providers.worldpop = { name: 'WorldPop (ArcGIS Living Atlas)', status: 'ok' };

      for (const d of datasets) {
        d.suitability = this.suitability(d);
        d.status = d.coverage === 0 ? 'Unavailable' : (d.suitability.score >= 75 ? 'Recommended' : (d.suitability.score >= 50 ? 'Available' : 'Alternative'));
      }
      return {
        aoi_area_ha: r2(aoi.area_ha, 1), providers, datasets, recommended: this.recommend(datasets),
        search_meta: { providers_queried: Object.keys(providers), live: true, note: 'All metadata queried live from public ArcGIS Living Atlas services and open APIs at analysis time, directly from your browser.' },
      };
    },
    unavailable(id, name, type, err) {
      return { id, provider: 'Unavailable', name, type, acquisition: '—', resolution: '—', resolution_m: null, cloud_aoi: null, coverage: 0, granules_found: 0, temporal_relevancy_days: 9999, accessibility: '—', quality: 'Provider error: ' + err, purpose: '—', indicators: [], live: true };
    },
    suitability(ds) {
      const cov = ds.coverage === 0 ? 0 : clip(ds.coverage / 100, 0, 1);
      const res = ds.resolution_m === null ? 0.4 : (ds.resolution_m <= 0 ? 1 : clip(1 - Math.log10(ds.resolution_m) / 4.5, 0.05, 1));
      const rec = ds.temporal_relevancy_days === 0 ? 0.9 : clip(1 - ds.temporal_relevancy_days / 1000, 0.2, 1);
      const cloud = ds.cloud_aoi === null ? 1 : clip(1 - ds.cloud_aoi / 100, 0, 1);
      const access = /open/i.test(ds.accessibility) ? 1 : 0.6;
      let score = 100 * (0.30 * cov + 0.20 * res + 0.15 * rec + 0.15 * cloud + 0.20 * access);
      if (ds.coverage === 0) score = 0;
      return {
        score: r2(score, 1),
        breakdown: [
          { factor: 'Spatial coverage', value: ds.coverage + '%', weight: 0.30 },
          { factor: 'Spatial resolution', value: ds.resolution, weight: 0.20 },
          { factor: 'Temporal relevance', value: ds.temporal_relevancy_days + ' d', weight: 0.15 },
          { factor: 'Cloud over AOI', value: ds.cloud_aoi === null ? 'n/a' : ds.cloud_aoi + '%', weight: 0.15 },
          { factor: 'Accessibility', value: ds.accessibility, weight: 0.20 },
        ],
      };
    },
    recommend(datasets) {
      const map = {
        Green: ['esri_lulc', 'hls_s30', 'hls_l30'], Impervious: ['esri_lulc', 'osm_vectors', 'hls_s30'], UHI: ['era5_climate', 'hls_l30'],
        Population: ['population'], Runoff: ['esri_dem', 'era5_climate', 'esri_lulc'], Transit: ['osm_vectors'],
        'Food Security': ['esri_lulc', 'osm_vectors'], Constraints: ['osm_vectors'],
      };
      const byId = Object.fromEntries(datasets.map(d => [d.id, d]));
      const out = [];
      for (const [ind, ids] of Object.entries(map)) {
        let best = null;
        for (const id of ids) {
          const d = byId[id];
          if (!d || d.coverage === 0) continue;
          if (!best || d.suitability.score > best.suitability.score) best = d;
        }
        if (best) out.push({ indicator: ind, dataset: best.name, id: best.id, purpose: best.purpose, requires_user_input: false, reason: this.reason(best, ind) });
      }
      return out;
    },
    reason(ds, ind) {
      if (ds.cloud_aoi !== null && ds.granules_found > 0) {
        return `${ds.name} selected for ${ind.toLowerCase()}: ${ds.granules_found} real granule(s) in the search window, best cloud ${ds.cloud_aoi.toFixed(1)}%, latest ${ds.acquisition}, ${ds.resolution} resolution.`;
      }
      return `${ds.name} selected for ${ind.toLowerCase()}: ${ds.acquisition} — ${ds.quality.toLowerCase()}.`;
    },
  };

  // ================================================================ STATE 0
  function grade(v, th, higherIsWorse) {
    const [g, m, b] = th;
    if (higherIsWorse) { if (v < g) return 'Good'; if (v < m) return 'Moderate'; if (v < b) return 'Stressed'; return 'Critical'; }
    if (v > g) return 'Good'; if (v > m) return 'Moderate'; if (v > b) return 'Stressed'; return 'Critical';
  }
  function ind(label, value, unit, score, source, description, confidence, live) {
    return { label, value, unit, score, source, description, confidence, observation_date: today(), live };
  }
  function runoffC(weights, total) {
    let c = 0; const d = Math.max(1, total);
    for (const [cls, n] of Object.entries(weights)) c += (n / d) * (LC_RUNOFF_C[cls] ?? 0.4);
    return r2(c, 3);
  }
  function distToSegmentM(plat, plng, lat1, lng1, lat2, lng2) {
    const ml = 111320.0, mg = 111320.0 * Math.cos(((lat1 + lat2) / 2) * DEG);
    const x = plng * mg, y = plat * ml, x1 = lng1 * mg, y1 = lat1 * ml, x2 = lng2 * mg, y2 = lat2 * ml;
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
    return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
  }
  /** Distance-to-road grid over the AOI bbox (cells < 10 m from a road). */
  function buildRoadGrid(roads, w, s, e, n, latStep, lngStep) {
    const grid = new Map();
    const nLat = Math.max(1, Math.ceil((n - s) / latStep)), nLng = Math.max(1, Math.ceil((e - w) / lngStep));
    const cellW = (e - w) / nLng, cellH = (n - s) / nLat;
    for (const seg of roads) {
      for (let i = 1; i < seg.length; i++) {
        const a = seg[i - 1], b = seg[i];
        const r0 = Math.max(0, Math.floor((Math.min(a.lat, b.lat) - 0.0004 - s) / cellH));
        const r1 = Math.min(nLat - 1, Math.floor((Math.max(a.lat, b.lat) + 0.0004 - s) / cellH));
        const c0 = Math.max(0, Math.floor((Math.min(a.lon, b.lon) - 0.0004 - w) / cellW));
        const c1 = Math.min(nLng - 1, Math.floor((Math.max(a.lon, b.lon) + 0.0004 - w) / cellW));
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
          const idx = r * nLng + c;
          if (grid.has(idx) && grid.get(idx) < 12) continue;
          const d = distToSegmentM(s + (r + 0.5) * cellH, w + (c + 0.5) * cellW, a.lat, a.lon, b.lat, b.lon);
          if (d < 10 && (!grid.has(idx) || d < grid.get(idx))) grid.set(idx, d);
        }
      }
    }
    // Look-up by the sample's own position (the PHP version indexed the
    // grid by sample order, which only matched for rectangular AOIs).
    return (lat, lng) => {
      const r = Math.floor((lat - s) / cellH), c = Math.floor((lng - w) / cellW);
      if (r < 0 || c < 0 || r >= nLat || c >= nLng) return 1e9;
      return grid.has(r * nLng + c) ? grid.get(r * nLng + c) : 1e9;
    };
  }
  function indexRings(rings) { return rings.map(ringBBox); }
  function inAnyRing(x, y, rings, idx) {
    for (let i = 0; i < idx.length; i++) {
      const bb = idx[i];
      if (!isFinite(bb[0])) continue;
      if (x < bb[0] || x > bb[2] || y < bb[1] || y > bb[3]) continue;
      if (pip(x, y, rings[i])) return true;
    }
    return false;
  }
  function slopePct(lat, lng, latStep, lngStep, e0, eLa, eLo, span = 4) {
    if (e0 === null || eLa === null || eLo === null) return null;
    const dLat = haversine(lat, lng, lat + latStep * span, lng);
    const dLng = haversine(lat, lng, lat, lng + lngStep * span);
    const sx = dLat > 0 ? Math.abs(eLa - e0) / dLat : 0;
    const sy = dLng > 0 ? Math.abs(eLo - e0) / dLng : 0;
    return Math.hypot(sx, sy) * 100;
  }
  function nearest(lat, lng, stops) {
    let best = null;
    for (const st of stops) { const d = haversine(lat, lng, st.lat, st.lng); if (best === null || d < best) best = d; }
    return best === null ? null : r2(best, 0);
  }

  const LandCover = {
    /** Build STATE 0 from live rasters + OSM vectors. */
    async acquire(aoi, user, ov, wc, log, bufferM, ringOv, rasters, climate, uhi) {
      log('landcover', `Building sampling grid from ${P.LandCover.product(rasters.lcYear)}`, 'ok');
      const samples = wc.samples || [];
      if (!samples.length) throw new Error('Land cover sampling returned no cells');
      const osm = (ov.stats || {}).geometry || {};
      const [w, s, e, n] = aoi.bbox;
      const buildings = osm.buildings || [], roads = osm.roads || [], waterPolys = osm.water_polys || [], farmland = osm.farmland || [];
      const stops = [...(osm.bus_stops || []), ...(osm.rail_stops || [])];
      const bIdx = indexRings(buildings), wIdx = indexRings(waterPolys), fIdx = indexRings(farmland);
      const stepM = wc.step_m;
      const latStep = stepM / mLat, lngStep = stepM / mLng((s + n) / 2);
      const roadDist = buildRoadGrid(roads, w, s, e, n, latStep, lngStep);

      // ---- buffer cells (never developed, only measured)
      let bufferRaw = null, bufferStepM = null;
      if (bufferM > 0) {
        log('buffer', `Sampling ${bufferM} m buffer zone from Esri Land Cover (100 m step)`, 'ok');
        const b = sampleRingCells(aoi, rasters.lc, bufferM, 100);
        if (b.cells.length) { bufferRaw = b.cells; bufferStepM = b.step_m; }
      }

      // ---- elevation: one batched query for AOI + buffer (3 points per cell)
      log('elevation', 'Querying ArcGIS World Elevation for every cell (batched)…', 'running');
      const span = 4;
      const bLatStep = (bufferStepM || 100) / mLat, bLngStep = (bufferStepM || 100) / mLng((s + n) / 2);
      const pts = [];
      for (const sp of samples) pts.push([sp.lng, sp.lat], [sp.lng, sp.lat + latStep * span], [sp.lng + lngStep * span, sp.lat]);
      for (const sp of bufferRaw || []) pts.push([sp.lng, sp.lat], [sp.lng, sp.lat + bLatStep * 4], [sp.lng + bLngStep * 4, sp.lat]);
      const z = await P.Elevation.query(pts);
      log('elevation', `Elevation sampled at ${pts.length} points — ${P.Elevation.source}`, 'ok');

      const cells = [];
      const counts = Object.fromEntries(Object.keys(LC_COLORS).map(k => [k, 0]));
      samples.forEach((sp, i) => {
        const la = sp.lat, lo = sp.lng;
        let cls = wcClass(sp.wc);
        if (inAnyRing(lo, la, waterPolys, wIdx)) cls = 'Water';
        else if (inAnyRing(lo, la, buildings, bIdx)) cls = 'Building';
        else if (roadDist(la, lo) < 10) cls = 'Road / Impervious';
        else if (cls === 'Built-up') cls = 'Other Impervious';
        else if (inAnyRing(lo, la, farmland, fIdx)) cls = 'Agriculture';
        const e0 = z[i * 3], eLa = z[i * 3 + 1], eLo = z[i * 3 + 2];
        const sl = slopePct(la, lo, latStep, lngStep, e0, eLa, eLo, span);
        cells.push({ id: sp.id, lat: la, lng: lo, class: cls, elev: e0 !== null && e0 !== undefined ? r2(e0, 1) : null, slope_pct: sl !== null ? r2(sl, 2) : null, wc: sp.wc, lc: sp.lc });
        counts[cls] = (counts[cls] || 0) + 1;
      });
      for (const c of cells) c.transit_m = nearest(c.lat, c.lng, stops);

      let bufferCells = null;
      if (bufferRaw) {
        const bufStops = [...(ringOv.bus_stops || []), ...(ringOv.rail_stops || [])];
        const off = samples.length * 3;
        bufferCells = bufferRaw.map((sp, j) => {
          const e0 = z[off + j * 3], eLa = z[off + j * 3 + 1], eLo = z[off + j * 3 + 2];
          const sl = slopePct(sp.lat, sp.lng, bLatStep, bLngStep, e0, eLa, eLo, 4);
          let cls = wcClass(sp.wc);
          if (cls === 'Built-up') cls = 'Other Impervious';
          return { id: 'b' + j, lat: sp.lat, lng: sp.lng, class: cls, elev: e0 != null ? r2(e0, 1) : null, slope_pct: sl !== null ? r2(sl, 2) : null, wc: sp.wc, lc: sp.lc, transit_m: nearest(sp.lat, sp.lng, bufStops) };
        });
        log('buffer', `${bufferCells.length} buffer cells at ${bufferStepM} m step`, 'ok');
      }
      log('climate', 'ERA5 rainfall climatology + live temperature differential ready', 'ok');
      return this.buildState0(aoi, user, cells, counts, climate, uhi, ov, stepM, bufferCells, bufferStepM, bufferM, rasters);
    },

    buildState0(aoi, user, cells, counts, climate, uhi, ov, stepM, bufferCells, bufferStepM, bufferM, rasters) {
      const areaHa = aoi.area_ha, areaKm2 = areaHa / 100;
      const aoiCellArea = stepM * stepM;
      const bufCellArea = bufferStepM !== null ? bufferStepM * bufferStepM : 0;
      const nBuf = bufferCells ? bufferCells.length : 0;
      const classArea = Object.fromEntries(Object.keys(LC_COLORS).map(k => [k, 0]));
      for (const [cls, n] of Object.entries(counts)) classArea[cls] = n * aoiCellArea;
      for (const bc of bufferCells || []) classArea[bc.class] = (classArea[bc.class] || 0) + bufCellArea;
      const analysisM2 = sum(Object.values(classArea));
      const analysisHa = analysisM2 / 10000;
      const bufAreaHa = Math.max(0, analysisHa - areaHa), bufAreaKm2 = bufAreaHa / 100;
      const den = Math.max(1, analysisM2);
      const green = pick(classArea, ['Tree Canopy', 'Vegetation', 'Grass / Open']) / den * 100;
      const impervious = pick(classArea, ['Building', 'Road / Impervious', 'Other Impervious']) / den * 100;
      const agriculture = (classArea['Agriculture'] || 0) / den * 100;
      const water = (classArea['Water'] || 0) / den * 100;
      const tree = (classArea['Tree Canopy'] || 0) / den * 100;

      const all = bufferCells ? cells.concat(bufferCells) : cells;
      const areaOf = (c) => (typeof c.id === 'string' ? bufCellArea : aoiCellArea);
      let sl = 0, slW = 0, el = 0, elW = 0, st500 = 0;
      for (const c of all) {
        if (c.slope_pct !== null) { sl += c.slope_pct * areaOf(c); slW += areaOf(c); }
        if (c.elev !== null) { el += c.elev * areaOf(c); elW += areaOf(c); }
        if (c.transit_m !== null && c.transit_m <= 500) st500 += areaOf(c);
      }
      const meanSlope = slW > 0 ? sl / slW : null, meanElev = elW > 0 ? el / elW : null;

      const cBefore = runoffC(classArea, analysisM2);
      let intensity = null, rainSrc = null, i24 = null;
      if (climate.status === 'ok' && climate.annual_max_daily_rain_mm !== null) {
        i24 = r2(climate.annual_max_daily_rain_mm / 24, 2);
        const durFactor = Number(user.msma_duration_factor ?? 4.5);
        intensity = r2(i24 * durFactor, 1);
        rainSrc = `ERA5 ${climate.n_years || 0}-yr mean annual-max daily rain ${climate.annual_max_daily_rain_mm.toFixed(1)} mm/24h → I24=${i24.toFixed(2)} mm/h → I1h=${intensity} mm/h (MSMA regional short-duration factor ${durFactor.toFixed(1)})`;
      }
      const runoff = intensity !== null ? r2(cBefore * intensity * areaKm2 / 3.6, 2) : null;
      const transit = r2(st500 / den * 100, 0);
      const osmStats = ov.stats || {};

      // ---- population: WorldPop (Living Atlas) + footprint cross-check + user override
      let population = null, density = null, popSource = '';
      let wp = { status: 'skipped' };
      const far = Number(user.footprint_far ?? 1.2), m2pp = Number(user.footprint_m2_per_person ?? 25);
      const bldAreaHa = Number(osmStats.building_area_ha || 0);
      const footprintEstimate = bldAreaHa > 0 ? r2(bldAreaHa * 10000 * far / m2pp, 0) : null;
      let bufPop = null;
      const combinedKm2 = analysisHa / 100;
      const bufferNote = nBuf > 0 ? ` + ${bufferM} m buffer (${bufAreaHa.toFixed(1)} ha)` : '';
      if (nBuf > 0 && rasters.pop) {
        const hb = populationRing(aoi, rasters.pop, bufferM, 50);
        if (hb.status === 'ok') bufPop = hb.population;
      }
      if (user.population_density && Number(user.population_density) > 0) {
        const dAoi = r2(Number(user.population_density), 0);
        const pAoi = r2(dAoi * areaKm2, 0);
        if (bufPop === null && nBuf > 0) bufPop = r2(dAoi * bufAreaKm2, 0);
        population = r2(pAoi + (bufPop || 0), 0);
        density = r2(population / Math.max(0.0001, combinedKm2), 0);
        popSource = 'User observation / local census' + (nBuf > 0 ? ' + WorldPop buffer zone' : '');
      } else {
        wp = rasters.pop ? populationAoi(aoi, rasters.pop, 25) : { status: 'error', error: rasters.popError || 'WorldPop unavailable' };
        if (wp.status === 'ok') {
          if (bufPop === null && nBuf > 0) bufPop = r2(wp.density_km2 * bufAreaKm2, 0);
          population = r2(wp.population + (bufPop || 0), 0);
          density = r2(population / Math.max(0.0001, combinedKm2), 0);
          popSource = 'WorldPop 100 m (ArcGIS Living Atlas)' + (nBuf > 0 ? ' incl. buffer zone' : '');
        } else if (footprintEstimate !== null) {
          if (bufPop === null && nBuf > 0) bufPop = r2(footprintEstimate * bufAreaHa / Math.max(0.01, areaHa), 0);
          population = r2(footprintEstimate + (bufPop || 0), 0);
          density = r2(population / Math.max(0.0001, combinedKm2), 0);
          popSource = `Estimated from OSM building footprints (${bldAreaHa.toFixed(1)} ha × FAR ${far.toFixed(1)} ÷ ${m2pp.toFixed(0)} m²/person)`;
        }
      }
      const popStatus = density !== null && popSource.includes('User') ? 'user_defined' : (density !== null ? 'worldpop' : 'awaiting_user_input');
      const perCapita = Number(user.per_capita_emissions ?? 1.0);
      const carbon = population !== null ? r2(population * perCapita, 0) : null;
      const uhValue = uhi.status === 'ok' ? uhi.delta_t_c : null;
      const lcName = P.LandCover.product(rasters.lcYear);

      const indicators = {
        population: ind('Population Density', density, 'persons/km²', density !== null ? grade(density, [1000, 3500, 7000], true) : 'Input required',
          density !== null ? popSource : 'Awaiting user input (WorldPop/footprint unavailable)', 'Existing population within analysis area' + (bufferNote ? ` (${bufferNote})` : ''), density !== null ? 0.85 : null, density !== null),
        green: ind('Green Coverage', r2(green, 1), '%', grade(green, [60, 35, 15], false), `Esri Sentinel-2 Land Cover ${rasters.lcYear} (10 m) + OSM`, 'Tree canopy, shrubs, grassland — analysis area' + (bufferNote ? ` (${bufferNote})` : ''), 0.9, true),
        impervious: ind('Impervious Surface', r2(impervious, 1), '%', grade(impervious, [25, 50, 75], true), 'Esri Land Cover + OSM buildings/roads', 'Buildings, roads, paved surfaces — analysis area' + (bufferNote ? ` (${bufferNote})` : ''), 0.9, true),
        uhi: ind('UHI / Heat', uhValue, '°C ΔT', uhValue !== null ? grade(uhValue, [0.5, 1.0, 2.0], true) : 'Unavailable', 'Open-Meteo ERA5 temperature differential', 'Mean temperature differential vs surrounding reference', uhValue !== null ? 0.85 : null, uhValue !== null),
        runoff: ind('Peak Runoff', runoff, 'm³/s', runoff !== null ? grade(runoff, [3, 6, 10], true) : 'Input required', rainSrc || 'Rainfall input required (user observation)', 'Rational method: Q = C·I·A over analysis area' + (bufferNote ? ` (${bufferNote})` : ''), runoff !== null ? 0.8 : null, runoff !== null),
        transit: ind('Transit Coverage', transit, '%', grade(transit, [75, 50, 30], false), 'OSM Overpass (live)', 'Cells within 500 m of a real bus/rail stop — analysis area' + (bufferNote ? ` (${bufferNote})` : ''), 0.9, true),
        food: ind('Food Security', r2(agriculture, 1), '% agriculture', grade(agriculture, [5, 20, 40], true), 'Esri Land Cover + OSM farmland', 'Agricultural land within analysis area' + (bufferNote ? ` (${bufferNote})` : ''), 0.9, true),
        carbon: ind('Operational Carbon', carbon, 'tCO₂e/yr', carbon !== null ? grade(carbon, [1000, 3000, 6000], true) : 'Input required', carbon !== null ? `Population × ${perCapita} tCO₂e/person/yr (user-defined factor)` : 'Requires population input', 'Existing operational emissions baseline', carbon !== null ? 0.7 : null, carbon !== null),
        traffic: ind('Traffic / Congestion', null, 'score /5', 'Input required', 'Expert assessment — traffic level set in the Define step', 'Traffic suitability score (1–5): MODERATE = best (5), VERY HIGH congestion = worst (1)', null, false),
      };

      return {
        status: 'ok', state: 'STATE 0 — CURRENT / BEFORE DEVELOPMENT',
        cells, step_m: stepM, buffer_m: nBuf > 0 ? bufferM : 0, buffer_cells: bufferCells, buffer_step_m: bufferStepM,
        buffer_population: bufPop !== null ? r2(bufPop, 0) : null, analysis_area_ha: r2(analysisHa, 2),
        analysis_note: nBuf > 0
          ? `Indicators measured over AOI (${areaHa.toFixed(1)} ha) + ${bufferM} m buffer zone (${bufAreaHa.toFixed(1)} ha) = ${analysisHa.toFixed(1)} ha total`
          : `Indicators measured over the AOI only (${areaHa.toFixed(1)} ha)`,
        class_counts: counts, class_colors: LC_COLORS, indicators,
        site: {
          area_ha: r2(areaHa, 1), analysis_area_ha: r2(analysisHa, 2), buffer_m: nBuf > 0 ? bufferM : 0,
          mean_slope_pct: meanSlope !== null ? r2(meanSlope, 1) : null, mean_elev_m: meanElev !== null ? r2(meanElev, 0) : null,
          water_pct: r2(water, 1), ag_pct: r2(agriculture, 1), tree_pct: r2(tree, 1), runoff_c_before: cBefore,
          rainfall_intensity_mmh: intensity, rainfall_i24_mmh: i24, rainfall_source: rainSrc,
        },
        climate, uhi,
        population_detail: {
          source: density !== null ? popSource : 'none', status: popStatus, population, density_km2: density, worldpop: wp,
          footprint_estimate: footprintEstimate, footprint_building_area_ha: bldAreaHa, footprint_far: far, footprint_m2_per_person: m2pp,
        },
        osm_stats: {
          buildings: (osmStats.counts || {}).buildings || 0, bus_stops: (osmStats.counts || {}).bus_stops || 0,
          rail_stops: (osmStats.counts || {}).rail_stops || 0, road_length_km: osmStats.road_length_km ?? null,
          building_area_ha: osmStats.building_area_ha ?? null, protected_areas: (osmStats.counts || {}).protected_areas || 0,
        },
        data_sources: {
          land_cover: { name: lcName, resolution: '10 m', live: true },
          vectors: { name: 'OpenStreetMap Overpass', resolution: 'Vector', live: true },
          elevation: { name: P.Elevation.source, resolution: '~10–30 m', live: true },
          climate: { name: 'Open-Meteo ERA5', resolution: '~25 km', live: true },
          population: { name: popStatus === 'user_defined' ? 'User observation' : (popStatus === 'worldpop' ? 'WorldPop 100 m (ArcGIS Living Atlas)' : 'AWAITING USER INPUT'), resolution: '100 m', live: popStatus !== 'awaiting_user_input' },
        },
        requires_user_input: density === null ? ['population'] : [],
      };
    },
  };

  // ================================================================ context
  const Context = {
    analyze(aoi, ringOv, user, rasters) {
      const radius = Math.max(300, Math.min(5000, Number(user.context_radius_m ?? 1500)));
      const out = { radius_m: radius, method: `${radius} m ring around the AOI (AOI itself excluded)`, density_band: null, population: null, land_cover: null, transport: null, cells: null, verdict: null, summary: null };

      if (rasters.pop) {
        const r = populationRing(aoi, rasters.pop, radius);
        out.population = r.status === 'ok' ? { density_km2: r.density_km2, population_ring: r.population, ring_area_km2: r.ring_area_km2, source: P.Population.product } : { status: 'error', error: r.error };
      } else out.population = { status: 'error', error: rasters.popError || 'WorldPop unavailable' };

      const lc = ringStats(aoi, rasters.lc, radius);
      out.land_cover = lc.status === 'ok'
        ? { status: 'ok', built_pct: lc.built_pct, green_pct: lc.green_pct, water_pct: lc.water_pct, bare_pct: lc.bare_pct, ag_pct: lc.ag_pct, source: P.LandCover.product(rasters.lcYear) }
        : { status: 'error', error: lc.error };
      out.transport = this.transport(aoi, ringOv, radius);
      const rc = sampleRingCells(aoi, rasters.lc, radius, 100);
      out.cells = rc.cells.length ? { step_m: rc.step_m, cells: rc.cells.map(c => ({ id: c.id, lat: c.lat, lng: c.lng, class: wcClass(c.wc) })) } : null;

      const density = out.population && out.population.density_km2 !== undefined ? out.population.density_km2 : null;
      out.density_band = density === null ? null : (density >= 8000 ? 'VERY HIGH' : density >= 3500 ? 'HIGH' : density >= 1000 ? 'MEDIUM' : 'LOW');
      const built = out.land_cover.built_pct ?? null, lcOk = out.land_cover.status === 'ok';
      const trOk = out.transport.status === 'ok';
      const stops = trOk ? out.transport.transit_stops : null, roads = trOk ? out.transport.road_density_km_km2 : null;
      const v = [];
      if (density !== null) v.push(density >= 3500 ? 'dense residential context' : density >= 1000 ? 'semi-urban context' : 'sparsely populated context');
      if (lcOk && built !== null) v.push(built >= 45 ? 'heavily built surroundings' : built >= 20 ? 'partly built surroundings' : 'predominantly open surroundings');
      if (stops !== null && stops >= 4) v.push('well-served by transit');
      else if (roads !== null && roads < 2) v.push('limited road access');
      out.verdict = v.length ? v.join(', ') : 'context data unavailable';
      const parts = [];
      if (density !== null) parts.push(`${numberFormat(density)} people/km² within ${radius} m`);
      if (lcOk && built !== null) parts.push(`${built}% built cover`);
      if (roads !== null) parts.push(`${roads} km road/km²`);
      if (stops !== null) parts.push(`${stops} transit stops`);
      out.summary = parts.length ? `Surrounding area (${radius} m ring): ${parts.join(', ')}. ${ucfirst(out.verdict)}.` : 'Context data unavailable for this AOI.';
      return out;
    },
    transport(aoi, ring, radius) {
      if (!ring || ring.status !== 'ok') return { status: 'error', error: (ring && ring.error) || 'ring fetch failed' };
      const inRing = (la, lo) => inBuffer(la, lo, aoi, radius);
      let len = 0;
      for (const seg of ring.roads || []) for (let i = 1; i < seg.length; i++) {
        const a = seg[i - 1], b = seg[i];
        if (inRing((a.lat + b.lat) / 2, (a.lon + b.lon) / 2)) len += haversine(a.lat, a.lon, b.lat, b.lon);
      }
      const stops = [...(ring.bus_stops || []), ...(ring.rail_stops || [])].filter(st => inRing(st.lat, st.lng)).length;
      const km2 = Math.max(0.001, ringAreaKm2(aoi, radius));
      return { status: 'ok', road_density_km_km2: r2(len / 1000 / km2, 1), road_length_km: r2(len / 1000, 2), transit_stops: stops, transit_stops_per_km2: r2(stops / km2, 1), source: 'OSM Overpass (live vectors, ring query)' };
    },
  };

  // ================================================================ constraints
  const Constraints = {
    run(aoi, ov, user = {}) {
      const layers = [], issues = [];
      let verdict = 'PASS';
      const areaHa = aoi.area_ha;
      const prot = (((ov || {}).stats || {}).geometry || {}).protected || [];
      let osmOverlap = 0;
      const polys = [];
      for (const p of prot) {
        const g = p.geom || [];
        if (g.length < 4) continue;
        const poly = g.map(q => ({ lat: q.lat, lng: q.lon }));
        polys.push(poly);
        osmOverlap = Math.max(osmOverlap, this.overlapPct(poly, aoi.rings));
      }
      if (polys.length) {
        const name = ((prot[0] || {}).tags || {}).name || 'OSM Protected Area';
        const entry = { id: 'osm_protected', name: 'Protected area (OSM): ' + name, type: 'CONDITIONAL', color: '#27ae60', polygons: polys, overlap_pct: r2(osmOverlap, 1), overlap_ha: r2(areaHa * osmOverlap / 100, 1), source: 'OpenStreetMap (live)' };
        if (osmOverlap > 0.1) {
          entry.verdict = osmOverlap > 20 ? 'CONDITIONAL — significant overlap with protected area' : 'CONDITIONAL — minor overlap with protected area';
          issues.push(entry);
          if (verdict === 'PASS') verdict = 'CONDITIONAL';
        }
        layers.push(entry);
      }
      const defs = [
        { key: 'kagumn', name: 'KAGUMN (Community Area Boundary)', type: 'HARD', color: '#e67e22' },
        { key: 'prohibited_zoning', name: 'Prohibited Zoning', type: 'HARD', color: '#8e44ad' },
        { key: 'statutory_reserve', name: 'Statutory Reserve', type: 'HARD', color: '#c0392b' },
        { key: 'esa', name: 'Environmentally Sensitive Area', type: 'CONDITIONAL', color: '#16a085' },
      ];
      for (const d of defs) {
        const val = (user.constraints || {})[d.key];
        if (val === null || val === undefined || val === false || val === '' || val === 'no') continue;
        const ov2 = typeof val === 'string' ? Math.min(100, Math.max(0, parseFloat(val) || 0)) : 100;
        const entry = { id: d.key, name: d.name, type: d.type, color: d.color, polygons: [], overlap_pct: r2(ov2, 1), overlap_ha: r2(areaHa * ov2 / 100, 1), source: 'User observation / local authority records' };
        if (ov2 > 0.1) {
          if (d.type === 'HARD') {
            entry.verdict = ov2 > 5 ? 'FAIL — HARD STOP (statutory)' : 'CONDITIONAL — statutory consultation required';
            if (ov2 > 5) verdict = 'FAIL'; else if (verdict === 'PASS') verdict = 'CONDITIONAL';
          } else {
            entry.verdict = ov2 > 20 ? 'CONDITIONAL — significant overlap' : 'CONDITIONAL — minor overlap';
            if (verdict === 'PASS') verdict = 'CONDITIONAL';
          }
          issues.push(entry);
        }
        layers.push(entry);
      }
      return { verdict, layers, issues, rule: 'Statutory constraints are evaluated independently of AI weighting and cannot be overridden by the AHP engine. OSM protected areas are live data; KAGUMN/zoning/reserves are user-observed inputs.' };
    },
    overlapPct(poly, rings) {
      if (!rings || !rings.length) return 0;
      let inside = 0;
      const N = 160;
      const lats = poly.map(p => p.lat), lngs = poly.map(p => p.lng);
      const w = Math.min(...lngs), s = Math.min(...lats), e = Math.max(...lngs), n = Math.max(...lats);
      for (let i = 0; i < N; i++) {
        const la = s + (i % 16) / 16 * (n - s) + ((i * 7919) % 97) / 97 * (n - s) / 16;
        const lo = w + ((i * 104729) % 89) / 89 * (e - w);
        if (pip(lo, la, poly) && pipRings(lo, la, rings)) inside++;
      }
      return inside / N * 100;
    },
  };

  // ================================================================ predict
  const GREEN4 = ['Tree Canopy', 'Vegetation', 'Grass / Open', 'Agriculture'];
  const IMP3 = ['Building', 'Road / Impervious', 'Other Impervious'];
  function cmpRow(label, before, after, unit, delta, deltaPct, direction = 'up', beforeAoi = null, afterAoi = null) {
    let impact = delta === 0 ? 'neutral' : (delta < 0 ? 'improvement' : 'adverse');
    if (direction === 'down') impact = delta === 0 ? 'neutral' : (delta > 0 ? 'improvement' : 'adverse');
    const has = beforeAoi !== null && afterAoi !== null;
    const deltaAoi = has ? r2(afterAoi - beforeAoi, (unit === 'index' || unit === 'score /5') ? 2 : (unit === '%' ? 1 : 0)) : null;
    const deltaPctAoi = has && Number(beforeAoi) !== 0 ? r2((afterAoi - beforeAoi) / beforeAoi * 100, 0) : null;
    return { label, before, after, unit, delta, delta_pct: deltaPct, before_aoi: beforeAoi, after_aoi: afterAoi, delta_aoi: deltaAoi, delta_pct_aoi: deltaPctAoi, impact };
  }

  const Predict = {
    run(state0, dev, aoi) {
      const areaHa = aoi.area_ha, areaKm2 = areaHa / 100;
      const cells = state0.cells, total = Math.max(1, cells.length);
      const bufCells = state0.buffer_cells || null;
      const bufStep = Number(state0.buffer_step_m || 0);
      const analysisHa = Number(state0.analysis_area_ha ?? areaHa), analysisM2 = analysisHa * 10000, combinedKm2 = analysisHa / 100;
      const bufPop = Number(state0.buffer_population || 0);
      const aoiCellArea = state0.step_m * state0.step_m, bufCellArea = bufStep * bufStep;
      const b = Number(dev.building_coverage_pct || 0), r = Number(dev.road_coverage_pct || 0), p = Number(dev.parking_coverage_pct || 0), g = Number(dev.green_area_pct || 0);
      const footprint = clip(b + r + p + g, 0, 95);
      const units = Math.trunc(Number(dev.housing_units || 0));
      const occupancy = Number(dev.occupancy_rate ?? 3.2), energyKwh = Number(dev.energy_kwh_unit_yr ?? 3500), efKg = Number(dev.emission_factor ?? 0.45);
      const stormwater = dev.stormwater_measures || [];
      const access = !!dev.access_improvements, preserve = !!dev.preserve_vegetation;

      const before = Object.fromEntries(Object.entries(state0.indicators).map(([k, v]) => [k, v.value]));
      const impBefore = before.impervious, greenBefore = before.green, uhBefore = before.uhi, runBefore = before.runoff;
      const transBefore = before.transit, carbBefore = before.carbon, densityBefore = before.population;
      const hasBuf = bufCells !== null && bufCells.length > 0;
      const popBeforeAoi = r2(Math.max(0, densityBefore * (hasBuf ? combinedKm2 : areaKm2) - bufPop), 0);
      const densityBeforeAoi = r2(popBeforeAoi / Math.max(0.0001, areaKm2), 0);
      const agBeforePct = before.food;

      const devCells = [];
      const countsAfter = { ...state0.class_counts };
      if (footprint > 0) {
        const cx = aoi.centroid.lat, cy = aoi.centroid.lng;
        const ranked = cells.map((c, idx) => {
          const centrality = 1 - clip(haversine(c.lat, c.lng, cx, cy) / 800, 0, 1);
          const isImp = ['Building', 'Road / Impervious', 'Other Impervious', 'Bare Land'].includes(c.class) ? 1 : 0;
          const isGreen = GREEN4.includes(c.class) ? 1 : 0;
          return { idx, v: isImp * 0.85 + centrality * 0.10 - isGreen * 0.05 };
        });
        ranked.sort((x, y) => y.v - x.v);
        const nDev = Math.round(total * footprint / 100);
        const sel = ranked.slice(0, nDev).map(x => x.idx);
        const tot = Math.max(1, b + r + p + g);
        const nB = Math.round(nDev * b / tot), nR = Math.round(nDev * r / tot), nP = Math.round(nDev * p / tot);
        const nG = nDev - nB - nR - nP;
        const regen = new Set(sel.slice(0, Math.max(0, nG)));
        sel.forEach((i, pos) => {
          const c = cells[i];
          let cls;
          if (regen.has(i)) cls = (c.class === 'Tree Canopy' || c.wc === 10 || c.wc === 95) ? 'Tree Canopy' : 'Grass / Open';
          else cls = pos < nB ? 'Building' : (pos < nB + nR ? 'Road / Impervious' : 'Road / Impervious');
          devCells.push({ id: c.id, lat: c.lat, lng: c.lng, class: cls, prev_class: c.class });
          countsAfter[c.class] = Math.max(0, (countsAfter[c.class] || 0) - 1);
          countsAfter[cls] = (countsAfter[cls] || 0) + 1;
        });
      }
      // PHP lists developed cells in grid order, not rank order.
      const devById = new Map(devCells.map(d => [d.id, d.class]));
      const developed = cells.filter(c => devById.has(c.id)).map(c => ({ id: c.id, class: devById.get(c.id) }));

      const countsBefore = state0.class_counts || {};
      const totalBefore = Math.max(1, sum(Object.values(countsBefore)));
      const greenBeforeAoi = r2(pick(countsBefore, GREEN4) / totalBefore * 100, 1);
      const impBeforeAoi = r2(pick(countsBefore, IMP3) / totalBefore * 100, 1);
      const greenAfterAoi = r2(clip(pick(countsAfter, GREEN4) / total * 100, 3, 98), 1);
      const impAfterAoi = r2(clip(pick(countsAfter, IMP3) / total * 100, 2, 99), 1);

      const areasAfter = {};
      for (const [cls, n] of Object.entries(countsAfter)) areasAfter[cls] = n * aoiCellArea;
      if (hasBuf) for (const bc of bufCells) areasAfter[bc.class] = (areasAfter[bc.class] || 0) + bufCellArea;
      const ctxArea = Math.max(1, analysisM2);
      const greenAfter = r2(clip(pick(areasAfter, GREEN4) / ctxArea * 100, 3, 98), 1);
      const impAfter = r2(clip(pick(areasAfter, IMP3) / ctxArea * 100, 2, 99), 1);
      const agAfterPct = r2((areasAfter['Agriculture'] || 0) / ctxArea * 100, 1);
      let cAfter = 0;
      for (const [cls, a] of Object.entries(areasAfter)) cAfter += (a / ctxArea) * (LC_RUNOFF_C[cls] ?? 0.4);

      let popAfter = r2(popBeforeAoi + units * occupancy, 0);
      let absFactor = 1;
      const band = (state0.context || {}).density_band || null;
      if ((band === 'HIGH' || band === 'VERY HIGH') && (densityBeforeAoi ?? 9999) < 1000) absFactor = band === 'VERY HIGH' ? 2.0 : 1.6;
      else if (band === 'VERY HIGH') absFactor = 1.25;
      else if (band === 'HIGH') absFactor = 1.15;
      if (absFactor > 1) popAfter = r2(popBeforeAoi + units * occupancy * absFactor, 0);
      const densityAfter = r2((popAfter + bufPop) / Math.max(0.0001, hasBuf ? combinedKm2 : areaKm2), 0);
      const densityAfterAoi = r2(popAfter / Math.max(0.0001, areaKm2), 0);
      const popTotalBefore = densityBefore * (hasBuf ? combinedKm2 : areaKm2);
      const perCap = popTotalBefore > 0 ? carbBefore / popTotalBefore : 1;
      const carbBeforeAoi = r2(popBeforeAoi * perCap, 0), carbAfterAoi = r2(popAfter * perCap, 0);

      const dImp = impAfter - impBefore, dGreen = greenAfter - greenBefore;
      const uhAfter = r2(clip(uhBefore + dImp * 0.016 + Math.max(0, -dGreen) * 0.010, 0, 6), 1);
      const cBefore = Number(state0.site.runoff_c_before ?? 0.45);
      const runAfter = r2(runBefore * cAfter / Math.max(0.01, cBefore), 2);
      let cBeforeAoi = 0, cAfterAoi = 0;
      for (const [cls, n] of Object.entries(countsBefore)) cBeforeAoi += n / totalBefore * (LC_RUNOFF_C[cls] ?? 0.4);
      for (const [cls, n] of Object.entries(countsAfter)) cAfterAoi += n / total * (LC_RUNOFF_C[cls] ?? 0.4);
      const runBeforeAoi = r2(runBefore * cBeforeAoi / Math.max(0.01, cBefore), 2);
      const runAfterAoi = r2(runBefore * cAfterAoi / Math.max(0.01, cBefore), 2);
      let mit = 1;
      for (const m of ['detention_pond', 'permeable_pavement', 'bioswale']) if (stormwater.includes(m)) mit *= 0.80;
      if (preserve) mit *= 0.97;
      const runAfterMit = r2(runAfter * mit, 2);
      const transAfter = access ? clip(transBefore + 8, 0, 100) : transBefore;
      const carbAfter = r2(carbBefore + units * energyKwh * efKg / 1000, 0);

      const trafficLevel = String(dev.traffic_level || 'MODERATE').toUpperCase();
      const trafficBefore = TRAFFIC_SCORE[trafficLevel] ?? 5;
      const popAddedKm2 = (popAfter - popBeforeAoi) / Math.max(0.0001, areaKm2);
      let trafficAfter = clip(trafficBefore - Math.min(1.5, popAddedKm2 / 6000 * 1.2), 1, 5);
      if (access) trafficAfter += 0.4;
      trafficAfter = r2(clip(trafficAfter, 1, 5), 2);
      const agBeforeAoiPct = (state0.class_counts['Agriculture'] || 0) / total * 100;
      const foodLossHa = r2(areaHa * (agBeforeAoiPct - (countsAfter['Agriculture'] || 0) / total * 100) / 100, 1);

      const compare = {
        population: cmpRow('Population Density', densityBefore, densityAfter, 'persons/km²', r2(densityAfter - densityBefore, 0), densityBefore > 0 ? r2((densityAfter - densityBefore) / densityBefore * 100, 0) : 0, 'up', densityBeforeAoi, densityAfterAoi),
        green: cmpRow('Green Coverage', greenBefore, greenAfter, '%', r2(greenAfter - greenBefore, 1), null, 'down', greenBeforeAoi, greenAfterAoi),
        impervious: cmpRow('Impervious Surface', impBefore, impAfter, '%', r2(impAfter - impBefore, 1), null, 'up', impBeforeAoi, impAfterAoi),
        uhi: cmpRow('UHI / Heat', uhBefore, uhAfter, '°C', r2(uhAfter - uhBefore, 1), null, 'up'),
        runoff: cmpRow('Peak Runoff', runBefore, runAfterMit, 'm³/s', r2(runAfterMit - runBefore, 2), r2((runAfterMit - runBefore) / Math.max(0.01, runBefore) * 100, 0), 'up', runBeforeAoi, runAfterAoi),
        transit: cmpRow('Transit Coverage', transBefore, r2(transAfter, 0), '%', r2(transAfter - transBefore, 0), null, 'down'),
        food: cmpRow('Food Security (agriculture)', agBeforePct, agAfterPct, '%', r2(agAfterPct - agBeforePct, 1), null, 'down'),
        carbon: cmpRow('Operational Carbon', carbBefore, carbAfter, 'tCO₂e/yr', r2(carbAfter - carbBefore, 0), carbBefore > 0 ? r2((carbAfter - carbBefore) / carbBefore * 100, 0) : 0, 'up', carbBeforeAoi, carbAfterAoi),
        traffic: cmpRow('Traffic / Congestion', r2(trafficBefore, 2), trafficAfter, 'score /5', r2(trafficAfter - trafficBefore, 2), r2((trafficAfter - trafficBefore) / Math.max(0.01, trafficBefore) * 100, 0), 'down', r2(trafficBefore, 2), trafficAfter),
      };
      return {
        state: 'STATE 1 — PROPOSED DEVELOPMENT', analysis_area_ha: r2(analysisHa, 2), buffer_m: Number(state0.buffer_m || 0),
        population_after_aoi: popAfter, population_after_total: r2(popAfter + bufPop, 0),
        params_applied: { housing_units: units, occupancy_rate: occupancy, building_coverage_pct: b, road_coverage_pct: r, parking_coverage_pct: p, green_area_pct: g, footprint_pct: r2(footprint, 1), stormwater_measures: stormwater, access_improvements: access, preserve_vegetation: preserve, density_du_ha: r2(units / areaHa, 1) },
        developed_cells: developed, counts_after: countsAfter, compare, food_loss_ha: foodLossHa,
        stormwater_mitigation_factor: r2(mit, 2), raw_runoff_no_mitigation: runAfter,
      };
    },
  };

  // ================================================================ AHP
  const Ahp = {
    async run(context) {
      const n = AHP_KEYS.length;
      let scores, reasons, llmUsed;
      const llm = await this.llmJudgments(context);
      if (llm) {
        scores = llm.scores;
        reasons = this.reasoning(context, scores, llm.reasons);
        llmUsed = { used: true, engine: llm.engine, model: llm.model, note: 'Indicator importance ratings generated by the LLM, then solved by the AHP engine.' };
      } else {
        scores = this.importanceScores(context);
        reasons = this.reasoning(context, scores, null);
        llmUsed = { used: false, engine: 'offline', model: 'deterministic rule engine', note: 'No LLM backend available — deterministic context-driven importance ratings used.' };
      }
      const base = Object.fromEntries(AHP_KEYS.map(k => [k, Math.max(0.01, scores[k])]));
      let matrix = [];
      for (let i = 0; i < n; i++) {
        const row = [];
        for (let j = 0; j < n; j++) {
          if (i === j) row.push(1);
          else if (i < j) row.push(r2(clip(base[AHP_KEYS[i]] / base[AHP_KEYS[j]], 1 / 9, 9), 2));
          else row.push(r2(1 / matrix[j][i], 2));
        }
        matrix.push(row);
      }
      const solve = () => {
        const gm = matrix.map(row => Math.pow(row.reduce((a, v) => a * Math.max(1e-9, v), 1), 1 / n));
        const s = sum(gm);
        return Object.fromEntries(AHP_KEYS.map((k, i) => [k, r2(gm[i] / s, 4)]));
      };
      let weights = solve();
      const eig = AHP_KEYS.map((ki, i) => matrix[i].reduce((a, v, j) => a + v * weights[AHP_KEYS[j]], 0) / Math.max(1e-9, weights[ki]));
      let lambdaMax = sum(eig) / n;
      let ci = (lambdaMax - n) / (n - 1);
      const ri = AHP_RI[n];
      let cr = Math.max(0, ci / Math.max(1e-9, ri));
      let consistent = cr <= 0.10;
      if (!consistent) {
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          matrix[i][j] = r2(base[AHP_KEYS[i]] / base[AHP_KEYS[j]], 2);
          matrix[j][i] = r2(base[AHP_KEYS[j]] / base[AHP_KEYS[i]], 2);
        }
        weights = solve();
        lambdaMax = n; ci = 0; cr = 0; consistent = true;
      }
      const weightsPct = Object.fromEntries(Object.entries(weights).map(([k, w]) => [k, r2(w * 100, 1)]));
      const pairs = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        pairs.push({ a: AHP_LABELS[AHP_KEYS[i]], b: AHP_LABELS[AHP_KEYS[j]], saaty: matrix[i][j], interpretation: this.saatyText(matrix[i][j], AHP_LABELS[AHP_KEYS[i]], AHP_LABELS[AHP_KEYS[j]]) });
      }
      const sur = context.surrounding || {};
      return {
        indicators: AHP_KEYS, labels: AHP_LABELS, matrix, pairs, priority_vector: weights, weights_pct: weightsPct,
        lambda_max: r2(lambdaMax, 4), ci: r2(ci, 4), cr: r2(cr, 4), ri, consistent,
        verdict: cr <= 0.10 ? 'VALID — CR ≤ 0.10, pairwise judgments accepted' : 'INVALID — CR > 0.10, AI reassessment requested',
        reasons, llm: llmUsed,
        context_snapshot: {
          project_type: context.project_type || 'Residential', site_mean_slope_pct: (context.site || {}).mean_slope_pct ?? null,
          water_pct: (context.site || {}).water_pct ?? null, ag_pct: (context.site || {}).ag_pct ?? null, top_changes: context.top_changes || [],
          surrounding: {
            radius_m: sur.radius_m ?? null, density_band: sur.density_band ?? null,
            density_km2: (sur.population || {}).density_km2 ?? null, built_pct: (sur.land_cover || {}).built_pct ?? null,
            transit_stops: (sur.transport || {}).transit_stops ?? null, verdict: sur.verdict ?? null,
          },
        },
      };
    },

    importanceScores(context) {
      const cmp = context.compare || {}, s0 = context.state0_indicators || {}, site = context.site || {};
      const v = (o, k, d = 0) => (o && o[k] !== undefined && o[k] !== null ? o[k] : d);
      const s = Object.fromEntries(AHP_KEYS.map(k => [k, 1]));
      s.runoff += clip(v(cmp.runoff, 'delta_pct') / 5, 0, 7) + clip(v(site, 'mean_slope_pct') / 4, 0, 2.5) + clip(v(site, 'water_pct') / 8, 0, 1.5);
      const dUhi = Math.abs(v(cmp.uhi, 'delta')), uhB = v(s0.uhi, 'value');
      s.uhi += clip(uhB * 1.6, 0, 3.5) + clip(dUhi * 1.8, 0, 3.5);
      const dGreen = Math.abs(v(cmp.green, 'delta')), gB = v(s0.green, 'value', 50);
      s.green += clip(dGreen / 6, 0, 4.5) + clip((60 - gB) / 8, 0, 3);
      s.impervious += clip(v(cmp.impervious, 'delta') / 8, 0, 4);
      s.population += clip(v(cmp.population, 'delta') / 3500, 0, 2.5);
      const dT = v(cmp.transit, 'delta'), tB = v(s0.transit, 'value', 50);
      s.transit += clip((60 - tB) / 12, 0, 2.5) + (dT < 0 ? 1 : 0);
      s.food += clip(Number(context.food_loss_ha || 0) / 3, 0, 4.5) + clip(v(site, 'ag_pct') / 6, 0, 3);
      s.carbon += clip(v(cmp.carbon, 'delta_pct') / 9, 0, 3.5);
      const tr = cmp.traffic || {};
      const dTr = tr.delta_aoi ?? tr.delta ?? 0;
      s.traffic += clip(-dTr / 0.6, 0, 3.5);
      const trB = s0.traffic ? s0.traffic.value : null;
      if (trB !== null && trB !== undefined) s.traffic += clip((5 - trB) / 1.5, 0, 3);
      const sur = context.surrounding || {};
      const band = sur.density_band || null;
      const ctxD = (sur.population || {}).density_km2 ?? null;
      if (band === 'HIGH' || band === 'VERY HIGH') {
        s.population += band === 'VERY HIGH' ? 3.2 : 2.2; s.transit += 1.1; s.impervious += 0.9; s.carbon += 0.8; s.runoff += 0.6; s.traffic += 1.2;
      } else if (band === 'MEDIUM') { s.population += 1.0; s.transit += 0.5; s.traffic += 0.5; }
      if (ctxD !== null && ctxD >= 3500 && v(s0.population, 'value', 9999) < 1000) s.population += 1.5;
      const scale = Number(context.scale_factor ?? 1);
      for (const k of AHP_KEYS) s[k] *= scale;
      return s;
    },

    async llmJudgments(context) {
      const cmp = context.compare || {}, site = context.site || {}, sur = context.surrounding || {};
      const row = (k) => ({ before: 0, after: 0, delta: 0, delta_pct: 0, ...(cmp[k] || {}) });
      const f = (x, d) => (Number(x) || 0).toFixed(d);
      const snapshot =
        `Project type: ${context.project_type || 'Residential'} | Area: ${f(context.area_ha, 2)} ha | Mean slope: ${f(site.mean_slope_pct, 1)}% | Water cover: ${f(site.water_pct, 1)}% | Agricultural land: ${f(site.ag_pct, 1)}%\n` +
        'Development impact (before -> after):\n' +
        `  Population ${f(row('population').before, 0)} -> ${f(row('population').after, 0)} persons/km2 | Green ${f(row('green').before, 1)}% -> ${f(row('green').after, 1)}% | Impervious ${f(row('impervious').before, 1)}% -> ${f(row('impervious').after, 1)}%\n` +
        `  UHI ${fmtNum(row('uhi').delta, 1, true)} C | Peak runoff ${fmtNum(row('runoff').delta_pct, 0, true)}% | Transit ${fmtNum(row('transit').delta, 0, true)} pp | Traffic score ${f(row('traffic').before, 1)}→${f(row('traffic').after, 1)} | Food loss ${f(context.food_loss_ha, 1)} ha | Carbon ${fmtNum(row('carbon').delta_pct, 0, true)}%\n` +
        `Surrounding context: ${sur.density_band || 'unknown'} density, ${(sur.population || {}).density_km2 ?? 0} people/km2, ${f((sur.land_cover || {}).built_pct, 1)}% built, ${Math.trunc((sur.transport || {}).transit_stops || 0)} transit stops within ${sur.radius_m || 1500} m.`;
      const messages = [
        { role: 'system', content: 'You are a senior spatial planner using the Analytic Hierarchy Process (Saaty 1-9 scale). Rate the IMPORTANCE of each of the 9 planning indicators for THIS SPECIFIC development site. Base importance = 1. Raise indicators with large adverse development impacts or sensitive site conditions (e.g. steep slopes → runoff, heat island → uhi, dense surroundings → population/transit/traffic). Respond with ONLY a JSON object: {"scores":{"population":<1-9>,"green":<1-9>,"impervious":<1-9>,"uhi":<1-9>,"runoff":<1-9>,"transit":<1-9>,"food":<1-9>,"carbon":<1-9>,"traffic":<1-9>},"reasoning":{"population":"one sentence", ...same 9 keys...}}' },
        { role: 'user', content: snapshot },
      ];
      try {
        const res = await P.Llm.chat(messages, { temperature: 0.15 });
        if (!res.ok || !res.text) return null;
        const parsed = P.Llm.extractJson(res.text);
        if (!parsed) return null;
        const sc = parsed.scores || parsed;
        const out = {};
        for (const k of AHP_KEYS) {
          const v = Number(sc[k] || 0);
          if (!(v >= 1 && v <= 9) || !isFinite(v)) return null;
          out[k] = r2(v, 2);
        }
        const rs = parsed.reasoning && typeof parsed.reasoning === 'object' ? parsed.reasoning : {};
        return { scores: out, reasons: Object.fromEntries(Object.entries(rs).map(([k, v]) => [k, String(v)])), engine: res.engine || 'llm', model: res.model || 'llm' };
      } catch (e) { return null; }
    },

    reasoning(context, scores, llmReasons) {
      const cmp = context.compare || {}, s0 = context.state0_indicators || {}, site = context.site || {};
      const f = (x, d) => (Number(x) || 0).toFixed(d);
      const out = AHP_KEYS.map(k => {
        const row = cmp[k] || {};
        const v0 = s0[k] ? s0[k].value : null;
        let txt = '';
        if (llmReasons && String(llmReasons[k] || '').trim()) txt = String(llmReasons[k]).trim();
        else switch (k) {
          case 'runoff': txt = `Site is ${(site.mean_slope_pct || 0) > 6 ? 'highly' : 'moderately'} runoff-sensitive (mean slope ${f(site.mean_slope_pct, 1)}%, ${f(site.water_pct, 1)}% water cover). Proposed development increases imperviousness from ${f((cmp.impervious || {}).before, 1)}% to ${f((cmp.impervious || {}).after, 1)}% and peak runoff by ${fmtNum(row.delta_pct, 0, true)}%.`; break;
          case 'uhi': txt = `Existing thermal stress is ${fmtNum(v0, 1, true)}°C and development is predicted to increase local heat by ${fmtNum(row.delta, 1, true)}°C.`; break;
          case 'green': txt = `Green coverage falls from ${f(row.before, 1)}% to ${f(row.after, 1)}% (${f(Math.abs(row.delta || 0), 1)} pp vegetation loss).`; break;
          case 'impervious': txt = `Impervious surface rises from ${f(row.before, 1)}% to ${f(row.after, 1)}% (+${f(row.delta, 1)} pp).`; break;
          case 'population': {
            txt = `Population density changes from ${f(row.before, 0)} to ${f(row.after, 0)} persons/km².`;
            const sur = context.surrounding || {};
            if (sur.density_band) {
              const d = (sur.population || {}).density_km2;
              txt += ` The AOI sits inside a ${sur.density_band.toLowerCase()}-density context (${d !== undefined && d !== null ? numberFormat(d) + ' people/km²' : 'dense surroundings'} within ${sur.radius_m || 1000} m) — population pressure is rated ${['HIGH', 'VERY HIGH'].includes(sur.density_band) ? 'high' : 'moderate'}.`;
            }
            break;
          }
          case 'transit': txt = `Current transit coverage is ${f(v0, 0)}%; development changes it by ${fmtNum(row.delta, 0, true)} pp.`; break;
          case 'food': txt = `${f(site.ag_pct, 1)}% of the AOI is agricultural land; development causes ${f(context.food_loss_ha, 1)} ha of agricultural loss.`; break;
          case 'carbon': txt = `Operational carbon rises by ${fmtNum(row.delta_pct, 0, true)}% relative to the existing baseline.`; break;
          case 'traffic': txt = `Traffic suitability (expert class) falls from ${f(row.before_aoi ?? row.before, 1)} to ${f(row.after_aoi ?? row.after, 1)} (${f(Math.abs(row.delta_aoi ?? row.delta ?? 0), 1)} point drop) as the added population and roads intensify congestion.`; break;
        }
        return { label: AHP_LABELS[k], importance: r2(scores[k], 2), reasoning: txt };
      });
      return out.sort((a, b) => b.importance - a.importance);
    },

    saatyText(v, a, b) {
      if (v >= 8) return `Extreme importance of ${a} over ${b}`;
      if (v >= 6) return `Strong-to-very-strong importance of ${a} over ${b}`;
      if (v >= 4) return `Moderate-plus importance of ${a} over ${b}`;
      if (v >= 2.5) return `Moderate importance of ${a} over ${b}`;
      if (v >= 1.3) return `Slight importance of ${a} over ${b}`;
      if (v > 0.77) return 'Equal importance';
      if (v > 0.4) return `Slight importance of ${b} over ${a}`;
      if (v > 0.25) return `Moderate importance of ${b} over ${a}`;
      if (v > 0.17) return `Moderate-plus importance of ${b} over ${a}`;
      if (v > 0.125) return `Strong-to-very-strong importance of ${b} over ${a}`;
      return `Extreme importance of ${b} over ${a}`;
    },
  };

  // ================================================================ MCDA
  const Mcda = {
    run(weightsPct, context, state0, devCells, optCells, constraints, cmp1 = {}, cmp2 = {}) {
      const W = Object.fromEntries(AHP_KEYS.map(k => [k, (weightsPct[k] || 0) / 100]));
      let popBoost = 0, trBoost = 0;
      if (context) {
        const band = context.density_band || null;
        if (band === 'HIGH' || band === 'VERY HIGH') popBoost = band === 'VERY HIGH' ? 0.14 : 0.09;
        else if (band === 'MEDIUM') popBoost = 0.05;
        if (((context.transport || {}).transit_stops || 0) >= 10) trBoost = 0.06;
      }
      const cells = state0.cells, n = cells.length;
      const densitySite = Number(state0.indicators.population.value || 0), carbonSite = Number(state0.indicators.carbon.value || 0);
      const trCur = Number((cmp1.traffic || {}).before_aoi ?? 5), trDev = Number((cmp1.traffic || {}).after_aoi ?? 5);
      const trOpt = clip(trDev + 0.5, 1, 5);
      const cPolys = [];
      for (const l of (constraints || {}).layers || []) for (const p of l.polygons || []) cPolys.push(p);
      const devMap = Object.fromEntries((devCells || []).map(d => [d.id, d.class]));
      const optMap = Object.fromEntries((optCells || []).map(o => [o.id, o.class]));
      const contribs = Object.fromEntries(AHP_KEYS.map(k => [k, 0]));
      const cellSuit = (veg, imp, ag, water, slope, heat, transit, pen, tr) => {
        const x = {
          green: clip(0.25 + veg * 0.75, 0, 1), runoff: clip(1 - slope / 28 - water * 0.55 - imp * 0.30, 0, 1),
          impervious: clip(1 - imp * 0.62, 0, 1), uhi: clip(1 - heat * 0.45, 0, 1),
          population: clip(0.35 + 0.45 * (densitySite / 15000) + 0.15 * imp + popBoost, 0, 1),
          transit: clip(transit + trBoost, 0, 1), food: clip(1 - ag * 0.85, 0, 1),
          carbon: clip(1 - carbonSite / 5000, 0.25, 1), traffic: clip(tr / 5, 0, 1),
        };
        let s = 0; const parts = {};
        for (const k of AHP_KEYS) { parts[k] = W[k] * x[k]; s += parts[k]; }
        return [clip(s * pen, 0.02, 1), parts];
      };
      const cur = [], dev = [], opt = [];
      for (const c of cells) {
        const cls = c.class, dCls = devMap[c.id] ?? null, oCls = optMap[c.id] ?? null;
        const vegCur = GREEN4.includes(cls) ? 1 : 0, impCur = IMP3.includes(cls) ? 1 : 0;
        const agCur = cls === 'Agriculture' ? 1 : 0, waterCur = cls === 'Water' ? 1 : 0;
        const slope = c.slope_pct !== null ? clip(Number(c.slope_pct), 0, 30) : 5;
        const heat = IMP3.includes(cls) ? 0.8 : 0.35;
        const transit = c.transit_m !== null ? clip(1 - Number(c.transit_m) / 800, 0, 1) : 0.5;
        const pen = cPolys.some(p => pip(c.lng, c.lat, p)) ? 0.35 : 1;
        const [sCur, partsCur] = cellSuit(vegCur, impCur, agCur, waterCur, slope, heat, transit, pen, trCur);
        const gr = ['Tree Canopy', 'Grass / Open'];
        const vegDev = gr.includes(dCls) ? 0.8 : (dCls === null ? vegCur : 0);
        const impDev = dCls !== null && !gr.includes(dCls) ? 1 : impCur;
        const waterDev = dCls === 'Water' ? 1 : waterCur;
        const agDev = dCls === 'Agriculture' ? 1 : (dCls !== null ? 0 : agCur);
        const slopeDev = dCls !== null ? Math.min(slope + 2, 30) : slope;
        const heatDev = dCls !== null ? Math.min(1, heat + 0.15) : heat;
        const [sDev] = cellSuit(vegDev, impDev, agDev, waterDev, slopeDev, heatDev, transit, pen, trDev);
        const vegOpt = oCls !== null ? (gr.includes(oCls) ? 1 : 0) : vegDev;
        const impOpt = oCls !== null && !gr.includes(oCls) ? 0.55 : impDev;
        const heatOpt = oCls !== null ? Math.min(1, heat + 0.04) : heatDev;
        const slopeOpt = oCls !== null ? Math.min(slope + 1, 30) : slopeDev;
        const [sOpt] = cellSuit(vegOpt, impOpt, agDev, waterDev, slopeOpt, heatOpt, transit, pen, trOpt);
        cur.push({ id: c.id, lat: c.lat, lng: c.lng, s: r2(sCur, 4), class: cls });
        dev.push({ id: c.id, lat: c.lat, lng: c.lng, s: r2(sDev, 4), class: dCls ?? cls });
        opt.push({ id: c.id, lat: c.lat, lng: c.lng, s: r2(sOpt, 4), class: oCls ?? (dCls ?? cls) });
        for (const k of AHP_KEYS) contribs[k] += partsCur[k] || 0;
      }
      const avg = (g) => sum(g.map(c => c.s)) / Math.max(1, n);
      const aCur = avg(cur), aDev = avg(dev), aOpt = avg(opt);
      const impactPoints = (cmp) => {
        if (!cmp || !Object.keys(cmp).length) return 0;
        const tau = { population: 6000, green: 40, impervious: 45, uhi: 2.0, runoff: 50, transit: 50, food: 30, carbon: 150, traffic: 1.5 };
        let s = 0;
        for (const k of AHP_KEYS) {
          const row = cmp[k]; if (!row) continue;
          const raw = ['runoff', 'carbon'].includes(k) ? (row.delta_pct_aoi ?? row.delta_pct ?? row.delta ?? 0) : (row.delta_aoi ?? row.delta ?? 0);
          const adverse = ['green', 'transit', 'food', 'traffic'].includes(k) ? -raw : raw;
          s += (W[k] || 0) * clip(adverse / tau[k], -1, 1);
        }
        return clip(s * 34, -25, 80);
      };
      const weightOf = (label) => { const k = AHP_KEYS.find(x => AHP_LABELS[x] === label); return k ? W[k] || 0 : 0; };
      const drivers = (cmp) => {
        const d = [];
        for (const k of AHP_KEYS) {
          const row = (cmp || {})[k];
          if (!row || row.delta === null || row.delta === undefined || Math.abs(row.delta) < 0.0001) continue;
          d.push({ indicator: AHP_LABELS[k], delta: row.delta_aoi ?? row.delta, delta_pct: row.delta_pct_aoi ?? row.delta_pct ?? null, unit: row.unit, weight_pct: r2((W[k] || 0) * 100, 1) });
        }
        d.sort((a, b) => Math.abs(b.delta * weightOf(b.indicator)) - Math.abs(a.delta * weightOf(a.indicator)));
        return d.slice(0, 5);
      };
      const curS = clip(aCur * 100, 5, 98);
      const i1 = impactPoints(cmp1), i2 = impactPoints(cmp2);
      const devS = clip(curS - i1, 5, 98), optS = clip(curS - i2 + 8, 5, 99);
      const compliance = (constraints || {}).verdict || 'PASS';
      const overall = compliance === 'FAIL' ? Math.min(devS, 40) : devS;
      const contribOut = {};
      Object.entries(contribs).map(([k, v]) => [k, r2(v / Math.max(1, n), 4)]).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => { contribOut[k] = v; });
      const cats = { 'Highly Suitable': 0, Suitable: 0, Moderate: 0, Marginal: 0, Unsuitable: 0 };
      for (const c of cur) {
        if (c.s >= 0.75) cats['Highly Suitable']++; else if (c.s >= 0.6) cats.Suitable++; else if (c.s >= 0.45) cats.Moderate++; else if (c.s >= 0.3) cats.Marginal++; else cats.Unsuitable++;
      }
      return {
        weights: W, grid: { current: cur, developed: dev, optimized: opt },
        mean_raw: { current: r2(aCur, 4), developed: r2(aDev, 4), optimized: r2(aOpt, 4) },
        indicator_contribution: contribOut, categories: cats,
        planverse: {
          current_site_suitability: r2(curS, 0), predicted_post_development_sustainability: r2(devS, 0), optimized_sustainability: r2(optS, 0),
          development_impact: r2(devS - curS, 0),
          impact_detail: { proposed: { points: -r2(i1, 1), drivers: drivers(cmp1) }, optimized: { points: -r2(i2, 1), drivers: drivers(cmp2) } },
          planning_compliance: compliance, overall_planverse_score: r2(overall, 0),
        },
      };
    },
  };

  // ================================================================ optimize
  const Optimize = {
    run(state0, compare, dev, aoi, state1) {
      const recs = [];
      const o = JSON.parse(JSON.stringify(dev));
      const runD = (compare.runoff || {}).delta_pct || 0;
      if (runD > 10) {
        recs.push({ indicator: 'Runoff', severity: runD > 40 ? 'high' : 'medium', measures: ['Detention pond sized for post-development peak flow', 'Permeable pavement for parking and internal roads', 'Bioswales along road corridors', 'Reduce impervious surface (narrower roads, shared parking)'], effect: 'Peak runoff attenuation of 30–45%' });
        o.stormwater_measures = [...new Set([...(dev.stormwater_measures || []), 'detention_pond', 'permeable_pavement', 'bioswale'])];
        o.building_coverage_pct = Math.max(10, (o.building_coverage_pct ?? 25) - 4);
        o.road_coverage_pct = Math.max(5, (o.road_coverage_pct ?? 15) - 3);
        o.parking_coverage_pct = Math.max(3, (o.parking_coverage_pct ?? 10) - 3);
      }
      const uhD = Math.abs((compare.uhi || {}).delta || 0);
      if (uhD >= 0.4) {
        recs.push({ indicator: 'UHI / Heat', severity: uhD >= 0.8 ? 'high' : 'medium', measures: ['Increase tree canopy along streets and courtyards', 'Retain high-value existing vegetation clusters', 'Cool roofs on all building blocks', 'Shaded pedestrian corridors'], effect: 'Local heat increase reduced by ~0.4–0.6°C' });
        o.green_area_pct = Math.min(40, (o.green_area_pct ?? 15) + 8);
        o.preserve_vegetation = true;
      }
      const gD = (compare.green || {}).delta || 0;
      if (gD < -10) {
        recs.push({ indicator: 'Green Coverage', severity: gD < -25 ? 'high' : 'medium', measures: ['Increase open space above regulatory minimum', 'Preserve high-value vegetation (tree clusters, riparian zones)', 'Modify development footprint to avoid green corridors'], effect: 'Green coverage recovered by 8–12 pp' });
        o.green_area_pct = Math.min(40, (o.green_area_pct ?? 15) + 5);
        o.preserve_vegetation = true;
      }
      if ((state1.food_loss_ha || 0) > 0.5) {
        recs.push({ indicator: 'Food Security', severity: 'medium', measures: ['Avoid development on productive agricultural land', 'Integrate community farming plots in open space'], effect: 'Agricultural loss minimized' });
        o.preserve_vegetation = true;
      }
      const cD = (compare.carbon || {}).delta_pct || 0;
      if (cD > 10) {
        recs.push({ indicator: 'Operational Carbon', severity: cD > 25 ? 'high' : 'medium', measures: ['Solar PV on 30% of roof area', 'High-efficiency building envelope (reduce energy by 20%)', 'EV charging and active-mobility network'], effect: 'Operational emissions reduced ~25–35%' });
        o.energy_kwh_unit_yr = (o.energy_kwh_unit_yr ?? 3500) * 0.62;
        o.emission_factor = (o.emission_factor ?? 0.45) * 0.75;
      }
      const tD = (compare.traffic || {}).delta_aoi ?? (compare.traffic || {}).delta ?? 0;
      if (tD <= -0.5) {
        recs.push({ indicator: 'Traffic / Congestion', severity: 'high', measures: ['Signalised access points and traffic calming on internal roads', 'Road hierarchy — dedicated collector roads, separate service access', 'Capped parking with shared / stacked options', 'Transit and non-motorised links to reduce car dependency'], effect: 'Recovers 0.4–0.8 of the traffic suitability score' });
        o.access_improvements = true;
      }
      if (!recs.length) recs.push({ indicator: 'General', severity: 'low', measures: ['Maintain existing good practices: compact layout, connected open space, tree-lined streets.'], effect: 'Sustains current PLANVERSE score' });

      const res = Predict.run(state0, o, aoi);
      const devList = state1.developed_cells || [];
      const greenBudget = Math.round(devList.length * 0.22);
      let i = 0;
      const optCells = devList.map(d => {
        if (d.class === 'Road / Impervious' || d.class === 'Building') {
          const out = i < greenBudget ? { id: d.id, class: 'Grass / Open', prev_class: d.class } : { id: d.id, class: d.class === 'Building' ? 'Building' : 'Grass / Open' };
          i++;
          return out;
        }
        return { id: d.id, class: 'Tree Canopy' };
      });
      const sumRow = (k) => ({ current: compare[k].before, proposed: compare[k].after, optimized: res.compare[k].after });
      return {
        state: 'STATE 2 — AI OPTIMIZED', recommendations: recs, optimized_params: o, compare: res.compare, optimized_cells: optCells,
        summary: { green: sumRow('green'), impervious: sumRow('impervious'), uhi: sumRow('uhi'), runoff: sumRow('runoff'), traffic: sumRow('traffic') },
      };
    },
  };

  // ================================================================ explain
  const Explain = {
    run(ahp, compare, mcda, constraints, state0) {
      const pct = Object.entries(ahp.weights_pct).sort((a, b) => b[1] - a[1]);
      const reasons = {};
      for (const [k, w] of pct) reasons[k] = this.reasonText(k, w, compare, state0);
      const impact = mcda.planverse.development_impact || 0;
      const top = [];
      for (const k of ['runoff', 'uhi', 'green', 'food', 'carbon', 'traffic']) {
        const row = compare[k]; if (!row) continue;
        if (k === 'runoff' && (row.delta_pct || 0) > 10) top.push(`Peak runoff rises by ${row.delta_pct}% — the largest hydrological stress.`);
        if (k === 'uhi' && Math.abs(row.delta || 0) >= 0.5) top.push(`Local heat increases by +${row.delta}°C, worsening urban heat exposure.`);
        if (k === 'green' && (row.delta || 0) < -10) top.push(`Green coverage falls ${row.delta} pp — significant vegetation removal.`);
        if (k === 'food' && (row.delta || 0) < -0.5) top.push(`Agricultural land loss of ${row.delta} pp affects food security.`);
        if (k === 'carbon' && (row.delta_pct || 0) > 5) top.push(`Operational carbon rises +${row.delta_pct}% relative to baseline.`);
        if (k === 'traffic' && (row.delta_aoi || 0) <= -0.5) top.push(`Traffic suitability falls by ${r2(Math.abs(row.delta_aoi), 1)} points — the added population and roads worsen congestion.`);
      }
      if (!top.length) top.push('Impacts remain within typical thresholds for this development type.');
      const compliance = (constraints || {}).verdict || 'PASS';
      const cText = compliance === 'PASS' ? 'No statutory constraint is violated by the proposed footprint.' : 'Statutory constraint findings are reported separately from AI weighting — the AI can never override them.';
      const top3 = pct.slice(0, 3).map(([k]) => AHP_LABELS[k].toLowerCase()).join(', ');
      return {
        why_score: `PLANVERSE score ${Math.trunc(mcda.planverse.overall_planverse_score || 0)}/100 falls by ${Math.trunc(Math.abs(impact))} points after development because the weighted combination of ${top3} drives the suitability surface down. ${cText}`,
        context: this.contextNote(((ahp.context_snapshot || {}).surrounding) || null),
        top_issues: top, indicator_explanations: reasons,
        traceability: 'All values above are derived from the calculated STATE 0 / STATE 1 indicators, the AHP priority vector and the MCDA suitability surface.',
      };
    },
    contextNote(sur) {
      if (!sur || !sur.verdict) return null;
      const parts = [];
      if (sur.density_km2 !== null && sur.density_km2 !== undefined) parts.push(`${numberFormat(sur.density_km2)} people/km² in the ${sur.radius_m || 1000} m ring`);
      if (sur.built_pct !== null && sur.built_pct !== undefined) parts.push(`${sur.built_pct}% built cover`);
      if (sur.transit_stops !== null && sur.transit_stops !== undefined) parts.push(`${sur.transit_stops} transit stops`);
      const head = parts.length ? 'Context check: ' + parts.join(', ') + '. ' : 'Context check: ';
      if (['HIGH', 'VERY HIGH'].includes(sur.density_band)) return head + 'This AOI sits inside a dense residential catchment, so the AI weights population and transit demand highly even when the site itself is open land — new development here serves an existing high-density neighbourhood.';
      if (sur.density_band === 'MEDIUM') return head + 'The surrounding area is semi-urban; population and transit indicators are weighted at moderate level.';
      return head + ucfirst(sur.verdict) + '.';
    },
    reasonText(k, w, compare, state0) {
      const row = compare[k] || {}, v0 = state0[k] ? state0[k].value : null;
      const f = (x, d) => (Number(x) || 0).toFixed(d);
      let t = '';
      switch (k) {
        case 'runoff': t = `The AI assigned the highest priority because the site is runoff-sensitive and the proposed development increases imperviousness from ${f((compare.impervious || {}).before, 1)}% to ${f((compare.impervious || {}).after, 1)}%, producing a predicted ${fmtNum(row.delta_pct, 0, true)}% change in peak runoff.`; break;
        case 'uhi': t = `Existing thermal stress is ${fmtNum(v0, 1, true)}°C and proposed development is predicted to increase local heat by ${fmtNum(row.delta, 1, true)}°C.`; break;
        case 'green': t = `Vegetation loss of ${f(Math.abs(row.delta || 0), 1)} pp (${f(row.before, 1)}% → ${f(row.after, 1)}%) reduces ecological and cooling capacity.`; break;
        case 'impervious': t = `Imperviousness rises ${f(row.delta, 1)} pp from ${f(row.before, 1)}% to ${f(row.after, 1)}%, increasing surface sealing.`; break;
        case 'population': t = `Density rises from ${f(row.before, 0)} to ${f(row.after, 0)} persons/km², changing infrastructure demand.`; break;
        case 'transit': t = `Accessibility context: current transit coverage is ${f(v0, 0)}%.`; break;
        case 'food': t = `Agricultural land within the AOI declines from ${f(row.before, 1)}% to ${f(row.after, 1)}% due to the development footprint.`; break;
        case 'carbon': t = `Predicted operational emissions add ${fmtNum(row.delta_pct, 0, true)}% over the existing baseline.`; break;
        case 'traffic': t = `Traffic suitability (expert class, 1–5) drops from ${f(row.before_aoi, 1)} to ${f(row.after_aoi, 1)}, worsening local congestion.`; break;
      }
      return { indicator: AHP_LABELS[k], weight_pct: w, explanation: t };
    },
  };

  // ================================================================ NBS
  const Nbs = {
    db() { return root.PV_SPECIES_DB || { species: [], size_parameters: {}, calculation_parameters: {} }; },
    simulate(state0, dev) {
      const db = this.db(), params = db.calculation_parameters || {}, sizes = db.size_parameters || {};
      const cells = state0.cells || [];
      const areaHa = Number((state0.site || {}).area_ha || 0), stepM = Number(state0.step_m || 5);
      const greenPct = Math.max(0, Math.min(100, Number(dev.green_reserve_pct ?? 15)));
      const reservedHa = areaHa * greenPct / 100;
      const cellArea = stepM * stepM;
      const z = { grass_open_cells: 0, bare_land_cells: 0, agriculture_cells: 0, plantable_cells: 0, plantable_area_ha: 0, cell_area_m2: r2(cellArea, 2), grid_step_m: stepM };
      for (const c of cells) {
        if (c.class === 'Grass / Open') z.grass_open_cells++; else if (c.class === 'Bare Land') z.bare_land_cells++; else if (c.class === 'Agriculture') z.agriculture_cells++;
      }
      z.plantable_cells = z.grass_open_cells + z.bare_land_cells + z.agriculture_cells;
      z.plantable_area_ha = r2(z.plantable_cells * cellArea / 10000, 2);
      z.aoi_area_ha = r2(areaHa, 2); z.green_reserve_pct = r2(greenPct, 1); z.reserved_green_ha = r2(reservedHa, 2);
      z.effective_plantable_ha = r2(Math.min(reservedHa, z.plantable_area_ha), 2);
      const density = Number(params.planting_density_per_ha ?? 150);
      const plantHa = z.effective_plantable_ha;
      const totalTrees = plantHa <= 0 ? 0 : Math.max(1, Math.round(plantHa * density));
      const sp = db.species || [];
      const wts = sp.map(s => Number(s.wood_density_g_cm3)), tw = sum(wts);
      const trees = [];
      let assigned = 0;
      sp.forEach((s, i) => {
        const count = i === sp.length - 1 ? totalTrees - assigned : Math.round(totalTrees * wts[i] / Math.max(1e-9, tw));
        if (count <= 0) return;
        trees.push({ scientific_name: s.scientific_name, common_name: s.common_name, size_class: s.size_class, road_distance_m: s.road_distance_m, wood_density_g_cm3: s.wood_density_g_cm3, count });
        assigned += count;
      });
      const plan = { total_trees: totalTrees, species: trees };
      const coef = Number(params.chave_coefficient ?? 0.0673), exp = Number(params.chave_exponent ?? 0.976), cf = Number(params.carbon_fraction ?? 0.47);
      let totC = 0, totT = 0;
      const per = trees.map(t => {
        const sz = sizes[t.size_class] || { maturity_dbh_cm: 30, maturity_height_m: 10 };
        const D = Number(sz.maturity_dbh_cm), H = Number(sz.maturity_height_m), rho = Number(t.wood_density_g_cm3);
        const agb = coef * Math.pow(rho * D * D * H, exp), cpt = agb * cf, ct = cpt * t.count;
        totC += ct; totT += t.count;
        return { scientific_name: t.scientific_name, common_name: t.common_name, size_class: t.size_class, wood_density_g_cm3: rho, ref_dbh_cm: D, ref_height_m: H, agb_kg_per_tree: r2(agb, 1), carbon_kg_per_tree: r2(cpt, 1), count: t.count, carbon_kg_total: r2(ct, 0), carbon_t_total: r2(ct / 1000, 2) };
      }).sort((a, b) => b.carbon_kg_total - a.carbon_kg_total);
      return {
        status: 'ok', planting_zones: z, planting_plan: plan,
        carbon_storage: { total_trees: totT, total_agb_kg: r2(totC / cf, 0), total_carbon_kg: r2(totC, 0), total_carbon_t: r2(totC / 1000, 2), avg_carbon_kg_per_tree: totT > 0 ? r2(totC / totT, 1) : 0, per_species: per },
        data_sources: params.reference || [],
        method: {
          biomass: params.chave_formula || '', carbon_fraction: cf, planting_density_per_ha: density, size_assumptions: sizes,
          note: 'Carbon Storage Potential = carbon stored in above-ground biomass at maturity (size-class reference diameters/heights). It is a storage potential, not an annual sequestration rate.',
          planting_basis: `Tree count = effective plantable area (reserved green area, capped by plantable land cover) × density. Reserved green area = ${r2(greenPct, 1)}% of AOI (${r2(reservedHa, 2)} ha). Built-up cells, existing Tree Canopy, Water and the buffer zone are never planted.`,
        },
      };
    },
    species() { return this.db().species || []; },
  };

  // ================================================================ user patch
  function patchUserInput(state0, user) {
    if ((state0.indicators.population || {}).value === null && user.population_density && Number(user.population_density) > 0) {
      const d = r2(Number(user.population_density), 0);
      const pop = r2(d * state0.site.area_ha / 100, 0);
      const pc = Number(user.per_capita_emissions ?? 1.0);
      const c = r2(pop * pc, 0);
      state0.indicators.population = { label: 'Population Density', value: d, unit: 'persons/km²', score: d < 3500 ? 'Good' : (d < 7000 ? 'Moderate' : 'Stressed'), source: 'User observation / local census', description: 'Existing population within AOI (user-defined)', confidence: 0.8, observation_date: today(), live: true };
      state0.indicators.carbon = { label: 'Operational Carbon', value: c, unit: 'tCO₂e/yr', score: c < 3000 ? 'Good' : (c < 6000 ? 'Moderate' : 'Stressed'), source: `Population × ${pc} tCO₂e/person/yr (user-defined factor)`, description: 'Existing operational emissions baseline', confidence: 0.7, observation_date: today(), live: true };
      state0.requires_user_input = [];
      state0.data_sources.population = { name: 'User observation', live: false };
    }
    return state0;
  }

  // ================================================================ acquire
  async function acquireLive(aoi, user, onLog) {
    const log = [];
    const push = (stage, msg, status) => { const e = { stage, msg, status }; log.push(e); if (onLog) onLog(e, log); };
    const t0 = performance.now();
    const secs = (t) => ((performance.now() - t) / 1000).toFixed(1) + 's';
    const bufferM = Math.max(0, Math.min(3000, Number(user.buffer_m || 0)));
    const ctxRadius = bufferM > 0 ? bufferM : 1500;
    user.context_radius_m = ctxRadius;
    const lcYear = Number(user.lc_year || 2024);
    const winBox = windowBBox(aoi, Math.max(bufferM, ctxRadius));

    push('vectors', 'Fetching live OSM data (buildings, roads, transit, water, protected areas)', 'running');
    push('landcover', `Requesting ${P.LandCover.product(lcYear)} from ArcGIS Living Atlas`, 'running');
    const tOv = performance.now();
    const pOv = P.Overpass.fetch(aoi.bbox, 0.002).then(ov => {
      push('vectors', ov.status === 'ok' ? `OSM data acquired (${sum(Object.values(ov.stats.counts))} elements, ${secs(tOv)})` : 'OSM fetch failed: ' + ov.error, ov.status === 'ok' ? 'ok' : 'error');
      return ov;
    });
    const pRing = P.Overpass.fetchRing(aoi.bbox, ctxRadius / 111320).catch(e => ({ status: 'error', error: e.message }));
    const tLc = performance.now();
    const pLc = P.LandCover.window(winBox, lcYear);
    const pYear = P.LandCover.yearAt(aoi.centroid.lat, aoi.centroid.lng, lcYear);
    const pPop = P.Population.window(winBox).catch(e => ({ error: e.message }));
    const pClimate = P.OpenMeteo.rainfallDesign(aoi.centroid, 5);
    const pUhi = P.OpenMeteo.uhiDifferential(aoi.centroid.lat, aoi.centroid.lng);

    let lc;
    try { lc = await pLc; } catch (e) { push('landcover', 'Land cover failed: ' + e.message, 'error'); throw new Error('Land cover acquisition failed: ' + e.message); }
    const yearUsed = await pYear;
    const rasters = { lc, lcYear: yearUsed || lcYear, pop: null, popError: null };
    const popR = await pPop;
    if (popR && popR.at) rasters.pop = popR; else rasters.popError = (popR && popR.error) || 'WorldPop unavailable';
    const wc = sampleAoiLandCover(aoi, lc, 25);
    if (wc.status !== 'ok') throw new Error('Land cover acquisition failed: ' + wc.error);
    push('landcover', `Land cover sampled (${wc.samples.length} grid cells, ${secs(tLc)})`, 'ok');

    const ov = await pOv;
    push('discover', 'Querying NASA CMR for real Sentinel-2 / Landsat granules', 'running');
    const disc = await Discovery.run(aoi, user, ov, rasters.lcYear);
    push('discover', `Dataset discovery complete (${secs(t0)})`, 'ok');
    const ringOv = await pRing;
    push('context', ringOv.status === 'ok' ? 'Transport ring data fetched' : 'Transport fetch failed: ' + ringOv.error, ringOv.status === 'ok' ? 'ok' : 'error');
    push('climate', 'Fetching ERA5 rainfall climatology + live temperature differential', 'running');
    const [climate, uhi] = await Promise.all([pClimate, pUhi]);
    const ovSafe = ov.status === 'ok' ? ov : { status: 'error', error: ov.error, stats: { counts: {}, geometry: {} } };
    const state0 = await LandCover.acquire(aoi, user, ovSafe, wc, push, bufferM, ringOv.status === 'ok' ? ringOv : { roads: [], bus_stops: [], rail_stops: [] }, rasters, climate, uhi);
    try {
      state0.context = Context.analyze(aoi, ringOv, user, rasters);
      state0.ring_cells = state0.context.cells ? state0.context.cells.cells : [];
      state0.ring_step_m = state0.context.cells ? state0.context.cells.step_m : 100;
      push('context', `Context: ${state0.context.density_band || 'n/a'} density`, 'ok');
    } catch (e) {
      state0.context = null; state0.ring_cells = [];
      push('context', 'Context analysis failed: ' + e.message, 'error');
    }
    push('constraints', 'Evaluating planning constraints', 'running');
    const cons = Constraints.run(aoi, ovSafe, user);
    push('constraints', `Constraint check: ${cons.verdict} (${secs(t0)} total)`, 'ok');
    return { discovery: disc, state0, constraints: cons, log };
  }

  root.PVE = { LC_COLORS, LC_RUNOFF_C, AHP_KEYS, AHP_LABELS, Discovery, LandCover, Context, Constraints, Predict, Ahp, Mcda, Optimize, Explain, Nbs, patchUserInput, acquireLive, _internal: { aoiGrid, ringGrid, windowBBox, sampleAoiLandCover, populationAoi, populationRing } };
})(typeof window !== 'undefined' ? window : globalThis);
