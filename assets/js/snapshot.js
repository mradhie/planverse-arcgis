/* PLANVERSE AI — compact analysis snapshot
 * One format shared by the app (saved to localStorage after every run), the
 * Story page and the Dashboard. Cells are stored as arrays to keep it small.
 */
(function (root) {
  const KEY = 'planverse_last_run';
  const CLASSES = ['Building', 'Road / Impervious', 'Other Impervious', 'Tree Canopy', 'Vegetation', 'Grass / Open', 'Agriculture', 'Bare Land', 'Water'];
  const ci = (c) => Math.max(0, CLASSES.indexOf(c));
  const r = (v, d) => (v === null || v === undefined || !isFinite(+v) ? null : Math.round(+v * 10 ** d) / 10 ** d);

  function build(st, projectName) {
    const s0 = st.state0, s1 = st.state1 || {}, s2 = st.state2 || {}, m = st.mcda || {}, a = st.ahp || {}, ex = st.explain || {};
    if (!s0 || !s0.cells) return null;
    const grid = m.grid || {};
    const sv = (k) => (grid[k] || []).map(g => r(g.s, 3));
    const ctx = s0.context || {};
    return {
      v: 1, project: projectName || 'PLANVERSE project', created: new Date().toISOString(),
      classes: CLASSES, colors: s0.class_colors,
      aoi: st.aoi, user: { buffer_m: (st.user || {}).buffer_m ?? s0.buffer_m, lc_year: (st.user || {}).lc_year || 2024 },
      discovery: ((st.discovery || {}).datasets || []).map(d => ({ name: d.name, provider: d.provider, type: d.type, resolution: d.resolution, score: (d.suitability || {}).score ?? null, status: d.status })),
      state0: {
        indicators: s0.indicators, site: s0.site, class_counts: s0.class_counts, step_m: s0.step_m,
        buffer_m: s0.buffer_m, buffer_step_m: s0.buffer_step_m, buffer_population: s0.buffer_population, analysis_area_ha: s0.analysis_area_ha, analysis_note: s0.analysis_note,
        data_sources: s0.data_sources, osm_stats: s0.osm_stats,
        population: { source: (s0.population_detail || {}).source, population: (s0.population_detail || {}).population, density_km2: (s0.population_detail || {}).density_km2 },
        context: { summary: ctx.summary, verdict: ctx.verdict, density_band: ctx.density_band, radius_m: ctx.radius_m, population: ctx.population, land_cover: ctx.land_cover, transport: ctx.transport },
        cells: s0.cells.map(c => [c.id, r(c.lat, 6), r(c.lng, 6), ci(c.class), r(c.elev, 1), r(c.slope_pct, 1), r(c.transit_m, 0)]),
        buffer_cells: (s0.buffer_cells || []).map(c => [c.id, r(c.lat, 6), r(c.lng, 6), ci(c.class), r(c.elev, 1), r(c.slope_pct, 1), r(c.transit_m, 0)]),
      },
      constraints: st.constraints ? { verdict: st.constraints.verdict, layers: (st.constraints.layers || []).map(l => ({ name: l.name, type: l.type, overlap_pct: l.overlap_pct, verdict: l.verdict || null })) } : null,
      dev: st.dev || s1.params_applied || null,
      state1: s1.compare ? { compare: s1.compare, food_loss_ha: s1.food_loss_ha, params: s1.params_applied, counts_after: s1.counts_after, developed: (s1.developed_cells || []).map(d => [d.id, ci(d.class)]) } : null,
      state2: s2.compare ? { compare: s2.compare, summary: s2.summary, recommendations: s2.recommendations, optimized: (s2.optimized_cells || []).map(d => [d.id, ci(d.class)]) } : null,
      ahp: a.weights_pct ? { weights_pct: a.weights_pct, labels: a.labels, cr: a.cr, consistent: a.consistent, lambda_max: a.lambda_max, reasons: a.reasons, llm: a.llm ? { engine: a.llm.engine, model: a.llm.model } : null } : null,
      mcda: m.planverse ? { planverse: m.planverse, categories: m.categories, contribution: m.indicator_contribution, suit: { current: sv('current'), developed: sv('developed'), optimized: sv('optimized') } } : null,
      explain: ex.why_score ? { why_score: ex.why_score, context: ex.context, top_issues: ex.top_issues } : null,
      nbs: st.nbs && st.nbs.carbon_storage ? { zones: st.nbs.planting_zones, carbon: { total_trees: st.nbs.carbon_storage.total_trees, total_carbon_t: st.nbs.carbon_storage.total_carbon_t, per_species: (st.nbs.carbon_storage.per_species || []).slice(0, 8) } } : null,
    };
  }

  /** Expand compact cells back into objects with per-state classes and scores. */
  function cells(snap) {
    const C = snap.classes;
    const dev = new Map((snap.state1 && snap.state1.developed || []).map(([id, k]) => [id, C[k]]));
    const opt = new Map((snap.state2 && snap.state2.optimized || []).map(([id, k]) => [id, C[k]]));
    const su = (snap.mcda && snap.mcda.suit) || {};
    return snap.state0.cells.map(([id, lat, lng, k, elev, slope, transit], i) => {
      const cur = C[k], d = dev.get(id) || cur, o = opt.get(id) || d;
      return { id, lat, lng, cur, dev: d, opt: o, changed: dev.has(id), elev, slope, transit, s: { current: (su.current || [])[i], developed: (su.developed || [])[i], optimized: (su.optimized || [])[i] } };
    });
  }
  function bufferCells(snap) {
    const C = snap.classes;
    return (snap.state0.buffer_cells || []).map(([id, lat, lng, k, elev, slope, transit]) => ({ id, lat, lng, cur: C[k], elev, slope, transit }));
  }

  /* ---------- run history (IndexedDB, this browser) ----------
   * Every finished run is kept, so the Dashboard can show any site analysed
   * before. Same site + same proposal = one entry (a re-run replaces it). */
  function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  function runId(snap) {
    if (snap.id) return snap.id;
    const b = (snap.aoi && snap.aoi.bbox || []).map(v => (+v).toFixed(4)).join(',');
    return 'r' + hash((snap.project || '') + '|' + b + '|' + JSON.stringify(snap.dev || {}));
  }
  function meta(snap) {
    const P = (snap.mcda || {}).planverse || {}, c = (snap.aoi || {}).centroid || {};
    return { id: snap.id, project: snap.project, created: snap.created, area_ha: (snap.aoi || {}).area_ha, lat: c.lat, lng: c.lng,
      type: (snap.dev || {}).project_type || null, units: (snap.dev || {}).housing_units || null,
      s0: P.current_site_suitability ?? null, s1: P.predicted_post_development_sustainability ?? null, s2: P.optimized_sustainability ?? null,
      impact: P.development_impact ?? null, compliance: P.planning_compliance || null };
  }
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!root.indexedDB) return rej(new Error('IndexedDB not available'));
      const q = root.indexedDB.open('planverse', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('runs', { keyPath: 'id' });
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
    return dbp;
  }
  const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('runs', mode), st = t.objectStore('runs'); const out = fn(st); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); };
  const runs = {
    async put(snap) { if (!snap || !snap.mcda) return null; snap.id = runId(snap); await tx('readwrite', st => st.put({ id: snap.id, meta: meta(snap), snap })); return snap.id; },
    async get(id) { const rec = await tx('readonly', st => st.get(id)); return rec ? rec.snap : null; },
    async remove(id) { await tx('readwrite', st => st.delete(id)); },
    async list() {
      try { const last = load(); if (last && last.mcda) { last.id = runId(last); const have = await tx('readonly', st => st.getKey(last.id)); if (!have) await runs.put(last); } } catch (e) {}
      const all = await tx('readonly', st => st.getAll());
      return (all || []).map(r => r.meta).sort((a, b) => String(b.created).localeCompare(String(a.created)));
    },
  };

  function save(snap) {
    if (!snap) return false;
    snap.id = runId(snap);
    runs.put(snap).catch(e => console.warn('[snapshot] history not saved', e));
    try { localStorage.setItem(KEY, JSON.stringify(snap)); return true; } catch (e) {
      try { // too big: keep everything except the buffer cells
        const s = { ...snap, state0: { ...snap.state0, buffer_cells: [] } };
        localStorage.setItem(KEY, JSON.stringify(s)); return true;
      } catch (e2) { console.warn('[snapshot] not saved', e2); return false; }
    }
  }
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }

  root.PVSnapshot = { KEY, CLASSES, build, cells, bufferCells, save, load, runs, runId, meta };
})(typeof window !== 'undefined' ? window : globalThis);
