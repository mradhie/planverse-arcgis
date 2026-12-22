// Runs the browser engines in Node against the live services.
// Usage: node tools/node-test.js [out.json]
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const vm = require('vm');

globalThis.window = globalThis;
const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };

const root = path.join(__dirname, '..', 'assets', 'js');
for (const f of ['core/util.js', 'core/providers.js', 'core/species.js', 'core/engines.js', 'api.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8') + (f === 'api.js' ? '\nglobalThis.API = API;' : ''), { filename: f });
}

// PNG decoder for the Terrarium elevation fallback (node only)
PVP.Elevation.decodePng = async (ab) => {
  const b = Buffer.from(ab);
  let off = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (off < b.length) {
    const len = b.readUInt32BE(off), type = b.toString('ascii', off + 4, off + 8);
    const d = b.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
  const out = Buffer.alloc(w * h * bpp); let prev = Buffer.alloc(stride), pos = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[pos++]; const line = Buffer.from(raw.subarray(pos, pos + stride)); pos += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = up; else if (f === 3) p = (a + up) >> 1;
      else if (f === 4) { const q = a + up - c, pa = Math.abs(q - a), pb = Math.abs(q - up), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      line[i] = (line[i] + p) & 255;
    }
    line.copy(out, y * stride); prev = line;
  }
  return { w, h, bpp, data: out };
};

(async () => {
  const ring = [[3.15, 101.70], [3.15, 101.71], [3.155, 101.71], [3.155, 101.70], [3.15, 101.70]].map(([lat, lng]) => ({ lat, lng }));
  const aoi = { rings: [ring], area_ha: 61.3, perimeter_m: 3330 };
  const user = { per_capita_emissions: 1.0, buffer_m: 500, constraints: { kagumn: 'no', prohibited_zoning: 'no', statutory_reserve: 'no', esa: 'no' } };
  const dev = { project_type: 'Residential', housing_units: 1530, occupancy_rate: 3.2, building_coverage_pct: 25, road_coverage_pct: 15, parking_coverage_pct: 10, green_area_pct: 15, energy_kwh_unit_yr: 3500, emission_factor: 0.45, traffic_level: 'MODERATE', stormwater_measures: [], access_improvements: true, preserve_vegetation: false };
  const t = Date.now();
  const acq = await API.call('acquire', { aoi, user, onLog: (e) => console.log(`  [${e.stage}] ${e.msg}`) });
  console.log('acquire', ((Date.now() - t) / 1000).toFixed(1) + 's', 'cells', acq.state0.cells.length, 'buffer', (acq.state0.buffer_cells || []).length);
  console.log('indicators', Object.fromEntries(Object.entries(acq.state0.indicators).map(([k, v]) => [k, v.value])));
  console.log('class_counts', acq.state0.class_counts, 'site', acq.state0.site.mean_slope_pct, acq.state0.site.mean_elev_m);
  console.log('context', acq.state0.context && acq.state0.context.summary);
  const s1 = await API.call('predict', { aoi: acq.aoi, state0: acq.state0, dev, user });
  const ctx = { project_type: 'Residential', state0_indicators: s1.state0.indicators, compare: s1.compare, site: s1.state0.site, food_loss_ha: s1.food_loss_ha, scale_factor: 1.0, surrounding: s1.state0.context };
  const ahp = await API.call('ahp', { context: ctx });
  const s2 = await API.call('optimize', { aoi: acq.aoi, state0: s1.state0, compare: s1.compare, dev, state1: s1 });
  const mcda = await API.call('mcda', { state0: s1.state0, dev_cells: s1.developed_cells, opt_cells: s2.optimized_cells, constraints: acq.constraints, weights_pct: ahp.weights_pct, compare1: s1.compare, compare2: s2.compare });
  const ex = await API.call('explain', { ahp, compare: s1.compare, mcda, constraints: acq.constraints, state0_indicators: s1.state0.indicators });
  const nbs = await API.call('nbs', { state0: s1.state0, dev: { ...dev, green_reserve_pct: 15 } });
  console.log('weights', ahp.weights_pct, 'CR', ahp.cr);
  console.log('planverse', mcda.planverse.current_site_suitability, mcda.planverse.predicted_post_development_sustainability, mcda.planverse.optimized_sustainability, mcda.planverse.overall_planverse_score);
  console.log('why', ex.why_score);
  console.log('nbs trees', nbs.carbon_storage.total_trees, 'tC', nbs.carbon_storage.total_carbon_t);
  const out = process.argv[2];
  if (out) {
    fs.writeFileSync(out, JSON.stringify({ aoi: acq.aoi, user, dev, state0: s1.state0, constraints: acq.constraints, state1: s1, ahp, state2: s2, mcda, explain: ex, nbs, ahpContext: ctx }));
    console.log('saved', out);
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
