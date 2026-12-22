// Builds assets/data/sample.json: a real PLANVERSE run for the Story and
// Dashboard pages (Putrajaya Presint 16 fringe — green land under pressure).
// Usage: node tools/make-sample.js
require('./boot.js');
const fs = require('fs'), path = require('path');
(async () => {
  const ring = [[2.9015, 101.6965], [2.9012, 101.7036], [2.9061, 101.7049], [2.9089, 101.7011], [2.9083, 101.6961], [2.9015, 101.6965]]
    .map(([lat, lng]) => ({ lat, lng }));
  const aoi = { rings: [ring] };
  const user = { per_capita_emissions: 1.0, buffer_m: 500, lc_year: 2024, constraints: { kagumn: 'no', prohibited_zoning: 'no', statutory_reserve: 'no', esa: 'no' } };
  const dev = { project_type: 'Residential', housing_units: 1800, occupancy_rate: 3.5, building_coverage_pct: 30, road_coverage_pct: 15, parking_coverage_pct: 10, green_area_pct: 10, energy_kwh_unit_yr: 3800, emission_factor: 0.58, traffic_level: 'MODERATE', stormwater_measures: [], access_improvements: false, preserve_vegetation: false };
  const acq = await API.call('acquire', { aoi, user, onLog: (e) => console.log(`  [${e.stage}] ${e.msg}`) });
  const s1 = await API.call('predict', { aoi: acq.aoi, state0: acq.state0, dev, user });
  const ctx = { project_type: 'Residential', state0_indicators: s1.state0.indicators, compare: s1.compare, site: s1.state0.site, food_loss_ha: s1.food_loss_ha, scale_factor: 1.0, surrounding: s1.state0.context };
  const ahp = await API.call('ahp', { context: ctx });
  const s2 = await API.call('optimize', { aoi: acq.aoi, state0: s1.state0, compare: s1.compare, dev, state1: s1 });
  const mcda = await API.call('mcda', { state0: s1.state0, context: s1.state0.context, dev_cells: s1.developed_cells, opt_cells: s2.optimized_cells, constraints: acq.constraints, weights_pct: ahp.weights_pct, compare1: s1.compare, compare2: s2.compare });
  const ex = await API.call('explain', { ahp, compare: s1.compare, mcda, constraints: acq.constraints, state0_indicators: s1.state0.indicators });
  const nbs = await API.call('nbs', { state0: s1.state0, dev: { ...dev, green_reserve_pct: 15 } });
  const snap = PVSnapshot.build({ aoi: acq.aoi, user, dev, discovery: acq.discovery, state0: s1.state0, state1: s1, state2: s2, constraints: acq.constraints, ahp, mcda, explain: ex, nbs }, 'Putrajaya Presint 16 — Residential Proposal');
  snap.log = acq.acquisition_log;
  const out = path.join(__dirname, '..', 'assets', 'data', 'sample.json');
  fs.writeFileSync(out, JSON.stringify(snap));
  console.log('cells', snap.state0.cells.length, 'buffer', snap.state0.buffer_cells.length, 'osm', JSON.stringify(snap.state0.osm_stats));
  console.log('classes', JSON.stringify(snap.state0.class_counts));
  console.log('score', JSON.stringify(snap.mcda.planverse));
  console.log('weights', JSON.stringify(snap.ahp.weights_pct));
  console.log('saved', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
})().catch(e => { console.error('FAILED', e); process.exit(1); });
