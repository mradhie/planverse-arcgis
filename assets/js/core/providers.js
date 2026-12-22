/* PLANVERSE AI — ArcGIS edition
 * Live data providers that run entirely in the browser (CORS-enabled):
 *   - ArcGIS Living Atlas: Sentinel-2 10 m Land Cover (Impact Observatory /
 *     Microsoft / Esri) and WorldPop 100 m population (Esri-hosted)
 *   - ArcGIS World Elevation (Terrain3D) via the Maps SDK ElevationLayer,
 *     with AWS Terrarium tiles as a fallback
 *   - OpenStreetMap Overpass, Open-Meteo ERA5, NASA CMR, Nominatim
 *   - Optional LLM backends (key kept only in the user's browser)
 * Exposes window.PVP.
 */
(function (root) {
  const U = root.PVU;
  const { r2, clip, cached, fetchJson, fetchBuffer, DEG } = U;

  // ------------------------------------------------------------------
  // Minimal GeoTIFF reader (uncompressed, strip or tile layout) — enough
  // for ImageServer exportImage?format=tiff responses.
  // ------------------------------------------------------------------
  function readTiff(buf) {
    const dv = new DataView(buf);
    const le = dv.getUint16(0) === 0x4949;
    const u16 = o => dv.getUint16(o, le);
    const u32 = o => dv.getUint32(o, le);
    if (u16(2) !== 42) throw new Error('Not a classic TIFF');
    const ifd = u32(4);
    const n = u16(ifd);
    const tags = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const sz = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8 }[type] || 1;
      const off = count * sz <= 4 ? e + 8 : u32(e + 8);
      tags[tag] = { type, count, off };
    }
    const vals = (t) => {
      const d = tags[t]; if (!d) return null;
      const out = [];
      for (let k = 0; k < d.count; k++) {
        if (d.type === 3) out.push(u16(d.off + k * 2));
        else if (d.type === 4) out.push(u32(d.off + k * 4));
        else if (d.type === 12) out.push(dv.getFloat64(d.off + k * 8, le));
        else out.push(dv.getUint8(d.off + k));
      }
      return out;
    };
    const comp = (vals(259) || [1])[0];
    if (comp !== 1) throw new Error('Compressed TIFF not supported (compression=' + comp + ')');
    const w = vals(256)[0], h = vals(257)[0];
    const bps = (vals(258) || [8])[0];
    const fmt = (vals(339) || [1])[0];
    const bytes = bps / 8;
    const read = (o) => fmt === 3 ? (bytes === 4 ? dv.getFloat32(o, le) : dv.getFloat64(o, le))
      : (bytes === 1 ? dv.getUint8(o) : bytes === 2 ? dv.getUint16(o, le) : dv.getUint32(o, le));
    const data = new Float64Array(w * h);
    if (tags[322]) {
      const tw = vals(322)[0], th = vals(323)[0], offs = vals(324);
      const tpr = Math.ceil(w / tw);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const ti = Math.floor(y / th) * tpr + Math.floor(x / tw);
        data[y * w + x] = read(offs[ti] + ((y % th) * tw + (x % tw)) * bytes);
      }
    } else {
      const offs = vals(273), rps = (vals(278) || [h])[0];
      for (let y = 0; y < h; y++) {
        const si = Math.floor(y / rps), base = offs[si] + (y % rps) * w * bytes;
        for (let x = 0; x < w; x++) data[y * w + x] = read(base + x * bytes);
      }
    }
    return { w, h, data };
  }

  /** Export an ImageServer window as raw pixels; returns a lat/lng sampler. */
  async function exportRaster(serviceUrl, bbox, pxW, pxH, extra) {
    const [w, s, e, n] = bbox;
    const q = new URLSearchParams({
      bbox: `${w},${s},${e},${n}`, bboxSR: '4326', imageSR: '4326',
      size: `${pxW},${pxH}`, format: 'tiff', f: 'image',
      interpolation: 'RSP_NearestNeighbor', ...extra,
    });
    const buf = await fetchBuffer(serviceUrl + '/exportImage?' + q.toString(), {}, 120000);
    const img = readTiff(buf);
    const dx = (e - w) / img.w, dy = (n - s) / img.h;
    return {
      w: img.w, h: img.h, bbox, pixelDegX: dx, pixelDegY: dy,
      at(lat, lng) {
        const px = Math.floor((lng - w) / dx), py = Math.floor((n - lat) / dy);
        if (px < 0 || py < 0 || px >= img.w || py >= img.h) return null;
        return img.data[py * img.w + px];
      },
    };
  }

  // ------------------------------------------------------------------
  // ArcGIS Living Atlas — Sentinel-2 10 m Land Use/Land Cover
  // ------------------------------------------------------------------
  const LULC_URL = 'https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer';
  // Esri/IO class code → ESA-WorldCover-equivalent code (keeps the original
  // engine logic, which reasons in WorldCover codes) and PLANVERSE class.
  const LULC = {
    1: { wc: 80, name: 'Water' },
    2: { wc: 10, name: 'Trees' },
    4: { wc: 90, name: 'Flooded vegetation' },
    5: { wc: 40, name: 'Crops' },
    7: { wc: 50, name: 'Built area' },
    8: { wc: 60, name: 'Bare ground' },
    9: { wc: 70, name: 'Snow/ice' },
    10: { wc: 20, name: 'Clouds' },
    11: { wc: 30, name: 'Rangeland' },
  };

  const LandCover = {
    url: LULC_URL,
    product(year) { return `Esri Sentinel-2 10 m Land Cover ${year} (Impact Observatory, Microsoft, Esri — ArcGIS Living Atlas)`; },
    /** Raster window at ~10 m covering bbox. */
    async window(bbox, year) {
      const key = 'lulc_' + bbox.map(v => v.toFixed(4)).join(',') + '_' + year;
      return cached(key, 6 * 3600e3, async () => {
        const [w, s, e, n] = bbox;
        const latC = (s + n) / 2;
        let pxW = Math.ceil((e - w) * 111320 * Math.cos(latC * DEG) / 10);
        let pxH = Math.ceil((n - s) * 111320 / 10);
        const scale = Math.min(1, 4000 / Math.max(pxW, pxH));
        pxW = Math.max(2, Math.round(pxW * scale)); pxH = Math.max(2, Math.round(pxH * scale));
        const r = await exportRaster(LULC_URL, bbox, pxW, pxH, {
          pixelType: 'U8',
          mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicAttribute', sortField: 'Year', sortValue: String(year), ascending: true }),
          renderingRule: JSON.stringify({ rasterFunction: 'None' }),
        });
        r.year = year;
        return r;
      });
    },
    /** Which year the mosaic actually returns at a point (service metadata). */
    async yearAt(lat, lng, year) {
      try {
        const q = new URLSearchParams({
          geometry: JSON.stringify({ points: [[lng, lat]], spatialReference: { wkid: 4326 } }),
          geometryType: 'esriGeometryMultipoint', returnFirstValueOnly: 'true', outFields: 'Year', f: 'json',
          mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicAttribute', sortField: 'Year', sortValue: String(year), ascending: true }),
        });
        const j = await fetchJson(LULC_URL + '/getSamples?' + q.toString(), {}, 30000);
        return j.samples && j.samples[0] && j.samples[0].attributes ? j.samples[0].attributes.Year : year;
      } catch (e) { return year; }
    },
    toWc(code) { return (LULC[code] || LULC[11]).wc; },
    className(code) { return (LULC[code] || { name: 'Unknown' }).name; },
  };

  // ------------------------------------------------------------------
  // ArcGIS Living Atlas — WorldPop 100 m total population (Esri-hosted)
  // ------------------------------------------------------------------
  const POP_URL = 'https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Total_Population_100m/ImageServer';
  const POP_PIXEL = 8.333323579634333e-4;
  const Population = {
    url: POP_URL,
    year: 2020,
    product: 'WorldPop 100 m total population 2020 (ArcGIS Living Atlas)',
    async window(bbox) {
      const key = 'pop_' + bbox.map(v => v.toFixed(4)).join(',');
      return cached(key, 6 * 3600e3, async () => {
        const [w, s, e, n] = bbox;
        const pxW = Math.max(2, Math.min(4000, Math.ceil((e - w) / POP_PIXEL)));
        const pxH = Math.max(2, Math.min(4000, Math.ceil((n - s) / POP_PIXEL)));
        const r = await exportRaster(POP_URL, bbox, pxW, pxH, {
          pixelType: 'F32',
          mosaicRule: JSON.stringify({ multidimensionalDefinition: [{ variableName: '', dimensionName: 'StdTime', values: [Date.UTC(2020, 0, 1)] }] }),
        });
        const raw = r.at;
        r.at = (lat, lng) => {
          const v = raw(lat, lng);
          if (v === null) return null;
          if (!isFinite(v) || v < 0 || v > 1e30) return 0;
          return v;
        };
        // area of one population pixel (as exported) in m²
        r.pixelAreaM2 = (r.pixelDegX * 111320 * Math.cos(((s + n) / 2) * DEG)) * (r.pixelDegY * 111320);
        return r;
      });
    },
  };

  // ------------------------------------------------------------------
  // Elevation — ArcGIS World Elevation (Terrain3D) through the Maps SDK.
  // map.js injects PVP.Elevation.queryFn when the SDK is loaded; otherwise
  // AWS Terrarium tiles are decoded (zoom 13, bilinear) like the PHP code.
  // ------------------------------------------------------------------
  const TERRARIUM = 'https://elevation-tiles-prod.s3.amazonaws.com/terrarium';
  const terrTiles = new Map();
  async function terrTile(z, x, y) {
    const key = `${z}/${x}/${y}`;
    if (terrTiles.has(key)) return terrTiles.get(key);
    const p = (async () => {
      try {
        if (!Elevation.decodePng) return null;
        const buf = await fetchBuffer(`${TERRARIUM}/${key}.png`, {}, 45000);
        return await Elevation.decodePng(buf);
      } catch (e) { return null; }
    })();
    terrTiles.set(key, p);
    return p;
  }
  async function terrariumElevation(lat, lng, zoom = 13) {
    const n = 2 ** zoom;
    const x = (lng + 180) / 360 * n;
    const y = (1 - Math.log(Math.tan(lat * DEG) + 1 / Math.cos(lat * DEG)) / Math.PI) / 2 * n;
    const tx = Math.floor(x), ty = Math.floor(y);
    const fx = x - tx, fy = y - ty;
    const t = await terrTile(zoom, tx, ty);
    if (!t) return null;
    const px = Math.floor(fx * 256), py = Math.floor(fy * 256);
    const val = (ix, iy) => {
      ix = Math.max(0, Math.min(t.w - 1, ix)); iy = Math.max(0, Math.min(t.h - 1, iy));
      const i = (iy * t.w + ix) * t.bpp;
      const R = t.data[i], G = t.data[i + 1], B = t.data[i + 2];
      if (R === 0 && G === 0 && B === 0) return null;
      return R * 256 + G + B / 256 - 32768;
    };
    const v00 = val(px, py), v10 = val(px + 1, py), v01 = val(px, py + 1), v11 = val(px + 1, py + 1);
    if (v00 === null && v10 === null && v01 === null && v11 === null) return null;
    const a = v00 ?? 0, b = v10 ?? v00 ?? 0, c = v01 ?? v00 ?? 0, d = v11 ?? v10 ?? v01 ?? v00 ?? 0;
    const top = a + (b - a) * (fx * 256 - px);
    const bot = c + (d - c) * (fx * 256 - px);
    return top + (bot - top) * (fy * 256 - py);
  }

  const Elevation = {
    queryFn: null,        // async (points[[lng,lat]]) => [z|null] — set by map.js (ArcGIS)
    decodePng: null,      // async (ArrayBuffer) => {w,h,bpp,data} — browser canvas or node zlib
    source: 'AWS Terrarium tiles (SRTM/NED)',
    async query(points) {
      if (this.queryFn) {
        try {
          const z = await this.queryFn(points);
          if (z && z.length === points.length) { this.source = 'Esri World Elevation (Terrain3D, ArcGIS Living Atlas)'; return z; }
        } catch (e) { console.warn('[Elevation] ArcGIS query failed, using Terrarium', e); }
      }
      this.source = 'AWS Terrarium tiles (SRTM/NED)';
      const out = [];
      for (const [lng, lat] of points) out.push(await terrariumElevation(lat, lng, 13));
      return out;
    },
  };

  // Browser PNG decode for Terrarium fallback
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function') {
    Elevation.decodePng = async (buf) => {
      const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      return { w: c.width, h: c.height, bpp: 4, data: ctx.getImageData(0, 0, c.width, c.height).data };
    };
  }

  // ------------------------------------------------------------------
  // OpenStreetMap Overpass
  // ------------------------------------------------------------------
  const OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
  // Public Overpass servers allow ~2 concurrent slots per IP, so queries are
  // queued one at a time and retried with back-off on 429 / 504.
  let overpassChain = Promise.resolve();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const OVERPASS_BUDGET_MS = 80000;   // give up (and continue without OSM) after this
  async function overpassOnce(query) {
    let lastErr = null;
    const deadline = Date.now() + OVERPASS_BUDGET_MS;
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const ep of OVERPASS) {
        const left = deadline - Date.now();
        if (left < 3000) throw new Error('Overpass timed out after ' + Math.round(OVERPASS_BUDGET_MS / 1000) + ' s' + (lastErr ? ' (' + lastErr.message + ')' : ''));
        try {
          return await fetchJson(ep, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: 'data=' + encodeURIComponent(query),
          }, Math.min(40000, left));
        } catch (e) { lastErr = e; }
      }
      if (deadline - Date.now() < 8000) break;
      if (!/429|504|503|Too Many|timeout|abort/i.test(String(lastErr && lastErr.message))) break;
      await sleep(4000 * (attempt + 1));
    }
    throw new Error('All Overpass endpoints failed' + (lastErr ? ': ' + lastErr.message : ''));
  }
  function overpassQuery(query) {
    const run = overpassChain.then(() => overpassOnce(query));
    overpassChain = run.catch(() => {});
    return run;
  }

  function distM(a, b) { return U.haversine(a.lat, a.lon, b.lat, b.lon); }
  function polyAreaHa(ring) {
    let area = 0; const n = ring.length;
    for (let i = 0; i < n - 1; i++) area += ring[i].lon * ring[i + 1].lat - ring[i + 1].lon * ring[i].lat;
    return Math.abs(area) / 2 * 111320 * 111320 * Math.cos(((ring[0].lat + ring[n - 1].lat) / 2) * DEG) / 10000;
  }

  const Overpass = {
    async fetch(bbox, padDeg = 0) {
      let [w, s, e, n] = bbox;
      w -= padDeg; s -= padDeg; e += padDeg; n += padDeg;
      s = Math.max(-89.9, s); n = Math.min(89.9, n);
      const bb = `(${s},${w},${n},${e})`;
      const parts = [
        `way["building"]${bb};`, `way["highway"]${bb};`, `way["waterway"]${bb};`,
        `way["natural"="water"]${bb};`, `rel["natural"="water"]${bb};`,
        `way["landuse"]${bb};`, `rel["landuse"]${bb};`,
        `node["highway"="bus_stop"]${bb};`, `node["railway"~"station|halt|tram_stop"]${bb};`,
        `way["boundary"="protected_area"]${bb};`, `rel["boundary"="protected_area"]${bb};`,
        `way["leisure"="nature_reserve"]${bb};`, `rel["leisure"="nature_reserve"]${bb};`,
        `way["boundary"="administrative"]${bb};`,
      ];
      const query = '[out:json][timeout:90];(' + parts.join('\n') + ');out geom;';
      return cached('osm_' + query, 24 * 3600e3, async () => {
        try {
          const raw = await overpassQuery(query);
          return { status: 'ok', stats: this.summarize(raw) };
        } catch (e) { return { status: 'error', error: e.message }; }
      });
    },

    async fetchRing(bbox, padDeg = 0) {
      let [w, s, e, n] = bbox;
      w -= padDeg; s -= padDeg; e += padDeg; n += padDeg;
      const bb = `(${s},${w},${n},${e})`;
      const query = '[out:json][timeout:90];(' + `way["highway"]${bb};` + `node["highway"="bus_stop"]${bb};` + `node["railway"~"station|halt|tram_stop"]${bb};` + ');out geom;';
      return cached('osmring_' + query, 24 * 3600e3, async () => {
        try {
          const raw = await overpassQuery(query);
          const roads = [], bus = [], rail = [];
          for (const el of raw.elements || []) {
            const t = el.tags || {};
            if (el.type === 'way' && t.highway !== undefined) roads.push(el.geometry || []);
            else if (el.type === 'node') {
              if (t.highway === 'bus_stop') bus.push(el);
              else if (t.railway !== undefined) rail.push(el);
            }
          }
          return {
            status: 'ok', roads,
            bus_stops: bus.map(nd => ({ lat: nd.lat, lng: nd.lon })),
            rail_stops: rail.map(nd => ({ lat: nd.lat, lng: nd.lon })),
          };
        } catch (e) { return { status: 'error', error: e.message + ' (ring query)' }; }
      });
    },

    summarize(raw) {
      const els = raw.elements || [];
      const nodes = els.filter(e => e.type === 'node'), ways = els.filter(e => e.type === 'way'), rels = els.filter(e => e.type === 'relation');
      const buildings = [], roads = [], waterways = [], waterPolys = [], landuse = [], busStops = [], railStops = [], protectedA = [];
      for (const w of ways) {
        const t = w.tags || {}, g = w.geometry || [];
        if (t.building !== undefined) buildings.push(g);
        if (t.highway !== undefined) roads.push({ tags: t, geom: g });
        if (t.waterway !== undefined || t.natural === 'water') {
          if (t.natural === 'water') waterPolys.push(g); else waterways.push(g);
        }
        if (t.landuse !== undefined) landuse.push({ tags: t, geom: g });
        if (t.boundary === 'protected_area' || t.leisure === 'nature_reserve') protectedA.push({ tags: t, geom: g });
      }
      for (const r of rels) {
        const t = r.tags || {};
        if (t.natural === 'water') waterPolys.push(r.geometry || []);
        if (t.landuse !== undefined) landuse.push({ tags: t, geom: r.geometry || [] });
        if (t.boundary === 'protected_area' || t.leisure === 'nature_reserve') protectedA.push({ tags: t, geom: r.geometry || [] });
      }
      for (const nd of nodes) {
        const t = nd.tags || {};
        if (t.highway === 'bus_stop') busStops.push(nd);
        if (t.railway !== undefined) railStops.push(nd);
      }
      let roadLenM = 0;
      const roadCoords = [];
      for (const r of roads) {
        for (let i = 1; i < r.geom.length; i++) roadLenM += distM(r.geom[i - 1], r.geom[i]);
        roadCoords.push(r.geom);
      }
      let buildingAreaHa = 0;
      for (const g of buildings) if (g.length >= 4) buildingAreaHa += polyAreaHa(g);
      const farmland = [], forest = [], residential = [];
      for (const lu of landuse) {
        const v = lu.tags.landuse || '';
        if (['farmland', 'orchard', 'vineyard', 'plant_nursery', 'meadow'].includes(v)) farmland.push(lu.geom);
        else if (['forest', 'wood', 'grass', 'greenfield'].includes(v)) forest.push(lu.geom);
        else if (['residential', 'commercial', 'industrial', 'retail'].includes(v)) residential.push(lu.geom);
      }
      return {
        counts: {
          buildings: buildings.length, roads: roads.length, bus_stops: busStops.length, rail_stops: railStops.length,
          water_polys: waterPolys.length, waterways: waterways.length, protected_areas: protectedA.length,
        },
        building_area_ha: r2(buildingAreaHa, 2),
        road_length_km: r2(roadLenM / 1000, 2),
        geometry: {
          buildings, roads: roadCoords, waterways, water_polys: waterPolys, farmland, forest, residential,
          bus_stops: busStops.map(nd => ({ lat: nd.lat, lng: nd.lon })),
          rail_stops: railStops.map(nd => ({ lat: nd.lat, lng: nd.lon })),
          protected: protectedA,
        },
      };
    },
  };

  // ------------------------------------------------------------------
  // Open-Meteo (ERA5 archive + forecast)
  // ------------------------------------------------------------------
  const OpenMeteo = {
    async rainfallDesign(centroid, years = 5) {
      const end = new Date(Date.now() - 86400e3);
      const start = new Date(end); start.setUTCFullYear(start.getUTCFullYear() - years);
      const s = U.isoDay(start), e = U.isoDay(end);
      const key = `era5_${centroid.lat.toFixed(2)}_${centroid.lng.toFixed(2)}_${s}_${e}`;
      return cached(key, 24 * 3600e3, async () => {
        try {
          const q = new URLSearchParams({ latitude: r2(centroid.lat, 4), longitude: r2(centroid.lng, 4), start_date: s, end_date: e, daily: 'precipitation_sum', timezone: 'UTC' });
          const j = await fetchJson('https://archive-api.open-meteo.com/v1/era5?' + q, {}, 180000);
          if (!j.daily) return { status: 'error', error: 'Open-Meteo returned no daily data' };
          const annualMax = {};
          let year = null, maxIn = 0;
          j.daily.time.forEach((t, i) => {
            const p = j.daily.precipitation_sum[i];
            if (p === null || p === undefined) return;
            const y = +t.slice(0, 4);
            if (year !== null && y !== year) { annualMax[year] = r2(maxIn, 1); maxIn = 0; }
            year = y; maxIn = Math.max(maxIn, +p);
          });
          if (year !== null) annualMax[year] = r2(maxIn, 1);
          const vals = Object.values(annualMax);
          const mean = vals.length ? U.sum(vals) / vals.length : null;
          return {
            status: 'ok', annual_max_daily_rain_mm: mean !== null ? r2(mean, 1) : null,
            annual_max_by_year: annualMax, n_years: vals.length, period: { start: s, end: e },
            source: 'Open-Meteo ERA5 reanalysis',
            design_note: '24-hour design storm depth = mean annual-maximum daily rainfall; intensity = depth ÷ 24 h (Rational method).',
          };
        } catch (err) { return { status: 'error', error: err.message }; }
      });
    },

    async uhiDifferential(lat, lng, distKm = 2.5, points = 8) {
      const pts = [[lat, lng]];
      for (let i = 0; i < points; i++) {
        const ang = i / points * 2 * Math.PI;
        pts.push([lat + distKm * Math.cos(ang) / 111.32, lng + distKm * Math.sin(ang) / (111.32 * Math.cos(lat * DEG))]);
      }
      const key = `uhi_${lat.toFixed(2)}_${lng.toFixed(2)}`;
      return cached(key, 6 * 3600e3, async () => {
        try {
          const q = new URLSearchParams({
            latitude: pts.map(p => r2(p[0], 4)).join(','), longitude: pts.map(p => r2(p[1], 4)).join(','),
            hourly: 'temperature_2m', past_days: 7, forecast_days: 0, timezone: 'UTC',
          });
          let j = await fetchJson('https://api.open-meteo.com/v1/forecast?' + q, {}, 60000);
          if (!Array.isArray(j)) j = [j];
          const means = j.map(r => {
            const t = ((r.hourly || {}).temperature_2m || []).filter(v => v !== null);
            return t.length ? { mean: r2(U.sum(t) / t.length, 2), n: t.length } : null;
          });
          if (!means[0]) return { status: 'error', error: 'AOI temperature unavailable' };
          const refs = means.slice(1).filter(Boolean);
          if (!refs.length) return { status: 'error', error: 'No reference temperature points available' };
          const meanRef = U.sum(refs.map(r => r.mean)) / refs.length;
          return {
            status: 'ok', aoi_mean_temp_c: means[0].mean, reference_mean_temp_c: r2(meanRef, 2),
            delta_t_c: r2(means[0].mean - meanRef, 2), reference_points: refs.length, reference_dist_km: distKm,
            window_hours: means[0].n,
            method: `7-day mean air temperature: AOI vs ${refs.length} surrounding reference points at ${distKm} km (Open-Meteo)`,
          };
        } catch (err) { return { status: 'error', error: err.message }; }
      });
    },
  };

  // ------------------------------------------------------------------
  // NASA CMR granule search
  // ------------------------------------------------------------------
  const Cmr = {
    async granules(shortName, bbox, daysAgo, pageSize = 4) {
      const [w, s, e, n] = bbox;
      const end = new Date(), start = new Date(Date.now() - daysAgo * 86400e3);
      const iso = d => d.toISOString().replace(/\.\d+Z$/, 'Z');
      const q = new URLSearchParams({ short_name: shortName, temporal: `${iso(start)},${iso(end)}`, bounding_box: `${w},${s},${e},${n}`, page_size: pageSize });
      const key = `cmr_${shortName}_${bbox.map(v => v.toFixed(2)).join(',')}_${daysAgo}`;
      return cached(key, 6 * 3600e3, async () => {
        const j = await fetchJson('https://cmr.earthdata.nasa.gov/search/granules.json?' + q, {}, 40000);
        const entries = (j.feed || {}).entry || [];
        return {
          status: 'ok',
          granules: entries.map(g => ({ title: g.title || '', time_start: g.time_start || null, time_end: g.time_end || null, cloud_cover: g.cloud_cover ?? null })),
        };
      });
    },
  };

  // ------------------------------------------------------------------
  // Geocoding (Nominatim, restricted to SE Asia like the original)
  // ------------------------------------------------------------------
  const Geocode = {
    async search(q) {
      return cached('geo_' + q.toLowerCase(), 24 * 3600e3, async () => {
        const url = 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(q) + '&format=jsonv2&limit=6&accept-language=en&countrycodes=my,id,sg,th,ph,vn,bn';
        const list = await fetchJson(url, {}, 25000);
        return {
          status: 'ok',
          results: (list || []).map(r => ({
            name: r.display_name || '', lat: +r.lat, lng: +r.lon, type: r.type || '', class: r.class || '',
            bbox: r.boundingbox ? r.boundingbox.map(Number) : null,
          })),
        };
      });
    },
  };

  // ------------------------------------------------------------------
  // LLM (optional). Config lives in localStorage of the visitor only.
  // ------------------------------------------------------------------
  const LLM_KEY = 'planverse_llm_config';
  const LLM_DEFAULTS = { backend: 'offline', groq_key: '', gemini_key: '', openrouter_key: '', ollama_url: 'http://localhost:11434', model_override: '' };
  const Llm = {
    config() {
      try { return { ...LLM_DEFAULTS, ...(JSON.parse(root.localStorage.getItem(LLM_KEY) || '{}')) }; }
      catch (e) { return { ...LLM_DEFAULTS }; }
    },
    saveConfig(input) {
      const cfg = this.config();
      for (const k of Object.keys(LLM_DEFAULTS)) if (k in input) cfg[k] = String(input[k] ?? '').trim();
      try { root.localStorage.setItem(LLM_KEY, JSON.stringify(cfg)); } catch (e) { /* private mode */ }
      return cfg;
    },
    async detect() {
      const cfg = this.config();
      const out = { offline: true, ollama: false, groq: !!cfg.groq_key, gemini: !!cfg.gemini_key, openrouter: !!cfg.openrouter_key };
      if (cfg.backend === 'ollama' || cfg.backend === 'auto') {
        try {
          const j = await fetchJson(cfg.ollama_url + '/api/tags', {}, 3000);
          if (j && j.models) out.ollama = j.models.map(m => m.name);
        } catch (e) { out.ollama = false; }
      }
      return out;
    },
    async pick(backend) {
      const det = await this.detect();
      if (backend === 'auto') {
        for (const b of ['ollama', 'groq', 'gemini', 'openrouter']) if (det[b]) return b;
        return null;
      }
      if (backend === 'offline' || backend === 'none') return null;
      return det[backend] ? backend : null;
    },
    async chat(messages, opts = {}) {
      const cfg = this.config();
      const backend = await this.pick(opts.backend || cfg.backend);
      if (!backend) return { ok: false, text: '', engine: 'offline', model: 'rule-based engine', error: 'No LLM backend configured' };
      const key = 'llm_' + backend + JSON.stringify(messages);
      try {
        return await cached(key, 7 * 86400e3, async () => {
          if (backend === 'ollama') {
            const j = await fetchJson(cfg.ollama_url + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: cfg.model_override || 'llama3.1', messages, stream: false, options: { temperature: 0.2 } }) }, 180000);
            const text = (j.message || {}).content || '';
            return { ok: !!text, engine: 'ollama', model: j.model || 'ollama', text };
          }
          if (backend === 'gemini') {
            const model = cfg.model_override || 'gemini-2.0-flash';
            const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
            const contents = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
            const body = { contents, generationConfig: { temperature: 0.2, maxOutputTokens: 1200 } };
            if (sys) body.system_instruction = { parts: [{ text: sys }] };
            const j = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cfg.gemini_key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 120000);
            const text = (((((j.candidates || [])[0] || {}).content || {}).parts || [])[0] || {}).text || '';
            return { ok: !!text, engine: 'gemini', model, text };
          }
          const isOr = backend === 'openrouter';
          const url = isOr ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.groq.com/openai/v1/chat/completions';
          const model = cfg.model_override || (isOr ? 'meta-llama/llama-3.3-70b-instruct:free' : 'llama-3.3-70b-versatile');
          const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (isOr ? cfg.openrouter_key : cfg.groq_key) };
          if (isOr) { headers['HTTP-Referer'] = root.location ? root.location.origin : 'https://planverse.app'; headers['X-Title'] = 'PLANVERSE AI'; }
          const j = await fetchJson(url, { method: 'POST', headers, body: JSON.stringify({ model, messages, temperature: 0.2, max_tokens: 1200 }) }, 120000);
          const text = ((((j.choices || [])[0] || {}).message) || {}).content || '';
          return { ok: !!text, engine: backend, model, text };
        });
      } catch (e) {
        return { ok: false, engine: backend, model: '', text: '', error: e.message };
      }
    },
    extractJson(text) {
      text = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { const d = JSON.parse(m[0]); if (d && typeof d === 'object') return d; } catch (e) { /* fallthrough */ } }
      try { const d = JSON.parse(text); return d && typeof d === 'object' ? d : null; } catch (e) { return null; }
    },
  };

  root.PVP = { readTiff, exportRaster, LandCover, Population, Elevation, Overpass, OpenMeteo, Cmr, Geocode, Llm, terrariumElevation };
})(typeof window !== 'undefined' ? window : globalThis);
