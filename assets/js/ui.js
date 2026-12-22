const UI = (() => {
  const $ = (sel) => document.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pillClass = (grade) => ({ Good: 'good', Moderate: 'mod', Stressed: 'stress', Critical: 'crit', 'Input required': 'mod', Unavailable: 'mod' }[grade] || 'avail');

  function setPanel(step, title, sub, body) {
    $('#panel-stepno').textContent = step;
    $('#panel-title').textContent = title;
    $('#panel-sub').textContent = sub || '';
    $('#panel-body').innerHTML = body;
    $('#panel-body').scrollTop = 0;
  }

  function setSidebar(html) { $('#sidebar-content').innerHTML = html; }

  function srcPill(source) {
    if (!source) return '';
    const s = String(source).toLowerCase();
    if (s.includes('worldpop')) return `<span class="pill rec">WorldPop 100m</span>`;
    if (s.includes('user') || s.includes('observation') || s.includes('awaiting')) {
      return `<span class="pill user">USER</span>`;
    }
    if (s.includes('footprint')) return `<span class="pill src">OSM FP</span>`;
    if (s.includes('overpass') || s.includes('osm')) return `<span class="pill src">OSM</span>`;
    if (s.includes('esri') || s.includes('living atlas')) return `<span class="pill src">Esri 10m</span>`;
    if (s.includes('era5') || s.includes('meteo')) return `<span class="pill src">ERA5</span>`;
    if (s.includes('srtm') || s.includes('aws') || s.includes('elevation')) return `<span class="pill src">DEM</span>`;
    return `<span class="pill src">DATA</span>`;
  }

  // ---------------- STEP 1: DRAW ----------------
  function drawPanel(aoi) {
    const stats = aoi ? `
      <div class="statline">
        <div class="st"><span class="k">Area</span><div class="v">${aoi.area_ha} ha</div></div>
        <div class="st"><span class="k">Perimeter</span><div class="v">${(aoi.perimeter_m / 1000).toFixed(2)} km</div></div>
        <div class="st"><span class="k">Polygons</span><div class="v">${aoi.rings.length}</div></div>
      </div>` : '';
    setPanel(1, 'Draw Development Area', 'Define your Area of Interest — all data comes from ArcGIS Living Atlas & open APIs', `
      <div class="panel-cards">
        <div class="card">
          <h3>How it works</h3>
          <div class="hint">
            Draw the <b>proposed development area</b> directly on the map with the polygon tool (top-left ◻).
            Edit vertices, delete, redraw — multiple polygons supported. Area, perimeter and CRS are automatic.
            PLANVERSE then <b>discovers live datasets</b> (satellite, land cover, DEM, climate, OSM) for your site.
          </div>
          ${aoi ? `<div class="statline" style="margin-top:12px">${stats}</div>` : `
          <div class="notice" style="margin-top:12px">No AOI yet — draw on the map, then press <b>RUN ANALYSIS</b>.</div>`}
        </div>
        <div class="card">
          <h3>Buffer zone</h3>
          <div class="hint">All indicators are measured over AOI + buffer, using the Esri Sentinel-2 10 m Land Cover (ArcGIS Living Atlas) for both areas.</div>
          <div class="f" style="margin-top:9px">
            <label for="ui-buffer">Buffer around AOI</label>
            <select id="ui-buffer">
              <option value="0">None (AOI only)</option>
              <option value="250">250 m</option>
              <option value="500" selected>500 m</option>
              <option value="1000">1 km</option>
              <option value="1500">1.5 km</option>
              <option value="2000">2 km</option>
              <option value="3000">3 km</option>
            </select>
          </div>
          <div class="f" style="margin-top:9px">
            <label for="ui-lc-year">Land cover year (Esri Sentinel-2 10 m)</label>
            <select id="ui-lc-year">
              <option value="2024" selected>2024</option><option value="2023">2023</option><option value="2022">2022</option>
              <option value="2021">2021</option><option value="2020">2020</option><option value="2019">2019</option>
              <option value="2018">2018</option><option value="2017">2017</option>
            </select>
          </div>
        </div>
        </div>
        ${aoi ? `
        <div class="card">
          <h3>AOI actions</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" id="btn-edit-aoi">✎ Edit vertices</button>
            <button class="btn" id="btn-delete-aoi">🗑 Delete AOI</button>
            <button class="btn btn-accent" id="btn-run-panel">▶ RUN ANALYSIS</button>
          </div>
        </div>` : ''}
      </div>`);
  }

  // ---------------- STEP 2: DISCOVER ----------------
  function discoverPanel(disc) {
    const ds = disc.datasets;
    const statusPill = (s) => ({ Recommended: 'rec', Available: 'avail', Alternative: 'alt', Unavailable: 'unav' }[s] || 'alt');
    const rows = ds.map(d => `
      <tr>
        <td><b>${esc(d.name)}</b><br><span class="hint">${esc(d.provider)}</span></td>
        <td>${esc(d.resolution)}</td>
        <td>${esc(d.acquisition)}</td>
        <td>${d.cloud_aoi === null ? '—' : d.cloud_aoi + '%'}</td>
        <td>${d.granules_found ?? 0} gr</td>
        <td><b>${d.suitability.score}</b></td>
        <td><span class="pill ${statusPill(d.status)}">${d.status}</span></td>
      </tr>`).join('');
    const provRows = Object.entries(disc.providers).map(([k, p]) => {
      const st = p.status === 'ok' ? '<span class="pill rec">LIVE</span>' : (p.status === 'user' ? '<span class="pill user">USER</span>' : (p.status === 'pending' ? '<span class="pill mod">PENDING</span>' : `<span class="pill unav">${esc(p.status)}</span>`));
      const extra = p.granules !== undefined ? `<span class="s">${p.granules} granules</span>` : (p.elements !== undefined ? `<span class="s">${p.elements} elements</span>` : (p.note ? `<span class="s">${esc(p.note)}</span>` : ''));
      return `<div class="src-row"><span class="n">${esc(p.name)}</span>${extra}${st}</div>`;
    }).join('');
    const rec = disc.recommended.map(r => `
      <div class="card" style="background:var(--panel2)">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <b>${esc(r.indicator)}</b>
          <span class="pill ${r.requires_user_input ? 'user' : 'rec'}">${esc(r.dataset)}</span>
        </div>
        <div class="hint" style="margin-top:6px">${esc(r.reason)}</div>
      </div>`).join('');
    setPanel(2, 'Automatic Dataset Discovery', 'Live metadata from ArcGIS Living Atlas, NASA CMR, OpenStreetMap, ERA5 — no dummy data', `
      <div class="panel-cards">
        <div class="card">
          <h3>Provider status (live)</h3>
          ${provRows}
        </div>
        <div class="card">
          <h3>Recommended datasets per indicator</h3>
          <div class="notice" style="margin-bottom:10px">AUTO SELECT BEST DATA is the default — each indicator gets its own best source.</div>
          ${rec}
        </div>
        <div class="card">
          <h3>Discovered datasets</h3>
          <table class="tbl">
            <tr><th>Dataset</th><th>Res.</th><th>Acquisition</th><th>Cloud</th><th>Gran.</th><th>Score</th><th>Status</th></tr>
            ${rows}
          </table>
          <div class="hint" style="margin-top:8px">Suitability = f(coverage, resolution, recency, cloud, accessibility). Granule dates and cloud cover are actual observations.</div>
        </div>
      </div>`);
  }

  // ---------------- STEP 3: UNDERSTAND (STATE 0) ----------------
  function understandPanel(state0, user) {
    const inds = state0.indicators;
    const rows = Object.entries(inds).map(([k, v]) => `
      <div class="ind-row">
        <span class="name">${esc(v.label)}<small>${esc(v.source)}</small></span>
        <span class="val">${v.value === null ? '—' : v.value} <small>${v.value === null ? 'awaiting input' : esc(v.unit)}</small></span>
        <span class="pill ${pillClass(v.score)}">${v.score}</span>
        ${srcPill(v.source)}
      </div>`).join('');
    const lcRows = Object.entries(state0.class_counts).map(([k, n]) => {
      const total = Math.max(1, Object.values(state0.class_counts).reduce((a, b) => a + b, 0));
      return `
      <div class="ind-row">
        <span class="name">${esc(k)}</span>
        <span class="val">${(n / total * 100).toFixed(1)}%</span>
        <div class="bar"><span style="width:${(n / total * 100).toFixed(0)}%;background:${(state0.class_colors || {})[k] || '#666'}"></span></div>
      </div>`;
    }).join('');
    const missing = (state0.requires_user_input || []).includes('population');
    const pd = state0.population_detail || null;
    const popCross = pd && pd.worldpop && pd.worldpop.status === 'ok' ? `
        <div class="card" style="background:var(--panel2)">
          <h3>Population cross-check (real)</h3>
          <div class="hint">
            WorldPop 100 m (ArcGIS Living Atlas): <b>${pd.worldpop.population} persons</b> (${pd.worldpop.density_km2}/km²) sampled at ${pd.worldpop.n_samples} grid points.
            OSM building-footprint estimate: <b>${pd.footprint_estimate ?? '—'} persons</b> (${pd.footprint_building_area_ha} ha footprints × FAR ${pd.footprint_far} ÷ ${pd.footprint_m2_per_person} m²/person).
            ${pd.footprint_estimate && pd.worldpop.population ? `Ratio WorldPop/footprint = <b>${(pd.worldpop.population / Math.max(1, pd.footprint_estimate)).toFixed(2)}×</b>` : ''}
          </div>
        </div>` : '';
    const srcs = Object.entries(state0.data_sources || {}).map(([k, s]) => `
      <div class="src-row"><span class="n">${esc(s.name)}</span><span class="s">${esc(s.resolution || '')}</span><span class="pill ${s.live ? 'rec' : 'user'}">${s.live ? 'LIVE' : 'INPUT'}</span></div>`).join('');
    const osm = state0.osm_stats || {};
    const bufferNote = state0.buffer_m > 0 ? `
      <div class="notice" style="margin-bottom:10px">
        <b>Analysis buffer ${state0.buffer_m} m active:</b> ${esc(state0.analysis_note || '')}
        ${state0.buffer_population ? ` Buffer population (WorldPop): <b>${state0.buffer_population} persons</b>.` : ''}
      </div>` : '';
    setPanel(3, 'STATE 0 — Current Condition', 'Real land cover, elevation, climate and OSM data — no simulation', `
      <div class="panel-cards">
        ${bufferNote}
        ${missing ? `
        <div class="user-input-card">
          <h3>USER OBSERVATION REQUIRED — Population</h3>
          <div class="hint" style="color:var(--muted);margin-bottom:10px">
            WorldPop population grid and OSM footprints are unavailable for this AOI. Please provide the <b>existing population density</b>
            from local census / your own observation.
          </div>
          <div class="form-grid">
            <div class="f"><label>Population density (persons/km²)</label><input type="number" id="ui-population" placeholder="e.g. 4800" min="0"></div>
            <div class="f"><label>Emissions factor (tCO₂e/person/yr)</label><input type="number" id="ui-pc" value="1.0" step="0.1"></div>
          </div>
          <button class="btn btn-accent" id="btn-save-population" style="margin-top:10px">APPLY →</button>
        </div>` : ''}
        ${popCross}
        <div class="card">
          <h3>BEFORE DEVELOPMENT — indicator dashboard</h3>
          ${rows}
        </div>
        ${contextCard(state0.context)}
        <div class="card">
          <h3>GeoAI Land Cover — ${esc((state0.data_sources && state0.data_sources.land_cover && state0.data_sources.land_cover.name) || 'Esri Sentinel-2 10 m Land Cover')} + OSM refinement</h3>
          <div class="chart-box" style="height:230px"><canvas id="ch-lc"></canvas></div>
          <div style="margin-top:8px">${lcRows}</div>
        </div>
        <div class="card">
          <h3>Site & OSM facts (live)</h3>
          <div class="statline" style="margin-bottom:8px">
            <div class="st"><span class="k">Mean elevation</span><div class="v">${state0.site.mean_elev_m ?? '—'} m</div></div>
            <div class="st"><span class="k">Mean slope</span><div class="v">${state0.site.mean_slope_pct ?? '—'}%</div></div>
            <div class="st"><span class="k">Buildings</span><div class="v">${osm.buildings ?? '—'}</div></div>
            <div class="st"><span class="k">Bus/rail stops</span><div class="v">${(osm.bus_stops ?? 0) + (osm.rail_stops ?? 0)}</div></div>
          </div>
          <div class="hint">
            Roads: ${osm.road_length_km ?? '—'} km mapped · Building footprint ${osm.building_area_ha ?? '—'} ha ·
            Protected areas overlapping: ${osm.protected_areas ?? 0} ·
            Rainfall: ${esc(state0.site.rainfall_source ?? '—')}
          </div>
        </div>
        <div class="card">
          <h3>Data provenance</h3>
          ${srcs}
        </div>
        <div class="card"><button class="btn btn-accent" id="btn-to-define" style="width:100%">DEFINE PROPOSED DEVELOPMENT →</button></div>
      </div>`);
    Charts.landcover('ch-lc', state0.class_counts);
  }

  function contextCard(ctx) {
    if (!ctx) return '';
    const band = ctx.density_band || 'N/A';
    const bandCls = band === 'VERY HIGH' ? 'crit' : (band === 'HIGH' ? 'fail' : (band === 'MEDIUM' ? 'mod' : 'avail'));
    const pop = ctx.population || {};
    const lc = ctx.land_cover || {};
    const tr = ctx.transport || {};
    const stat = (k, v, u) => `<div class="st"><span class="k">${k}</span><div class="v">${v ?? '—'} ${u}</div></div>`;
    return `
      <div class="card">
        <h3>Surrounding context — ${ctx.radius_m} m ring <span class="pill ${bandCls}" style="font-size:11px">${band} DENSITY</span></h3>
        <div class="statline" style="margin-bottom:8px">
          ${stat('Ring population', pop.density_km2 !== undefined ? pop.density_km2.toLocaleString() : null, 'people/km²')}
          ${stat('Built cover', lc.built_pct, '%')}
          ${stat('Green cover', lc.green_pct, '%')}
          ${stat('Road network', tr.road_density_km_km2, 'km/km²')}
          ${stat('Transit stops', tr.transit_stops, '')}
        </div>
        <div class="hint" style="color:var(--accent2)">${esc(ctx.summary || '')}</div>
        <div class="hint" style="margin-top:6px">The ring (AOI itself excluded) is analysed from real WorldPop population, Esri Sentinel-2 land cover and OSM vectors — a bare AOI inside a dense residential context is rated by its surroundings, not by the site alone.</div>
      </div>`;
  }

  // ---------------- STEP 4: DEFINE ----------------
  function definePanel(dev, state0) {
    const f = (name, label, val) => `
      <div class="f"><label>${label}</label>
        <input type="number" data-dev="${name}" value="${val}" step="any">
      </div>`;
    const fsel = (name, label, val, opts) => `
      <div class="f"><label>${label}</label>
        <select data-dev-select="${name}">${opts.map(o =>
          `<option value="${o}" ${val === o ? 'selected' : ''}>${o}</option>`).join('')}</select>
      </div>`;
    const popMissing = state0 && state0.requires_user_input && state0.requires_user_input.includes('population');
    const cons = App.getUser().constraints || {};
    const sel = (k, v) => `<option value="${v}" ${(cons[k] || 'no') === v ? 'selected' : ''}>${v}</option>`;
    setPanel(4, 'Define Proposed Development', 'STATE 1 — development parameters + local statutory knowledge', `
      <div class="panel-cards">
        ${popMissing ? `
        <div class="user-input-card">
          <h3>USER OBSERVATION — Population (required for prediction)</h3>
          <div class="form-grid">
            <div class="f"><label>Existing population density (persons/km²)</label><input type="number" id="ui-population" placeholder="e.g. 4800"></div>
            <div class="f"><label>Emissions factor (tCO₂e/person/yr)</label><input type="number" id="ui-pc" value="1.0" step="0.1"></div>
          </div>
        </div>` : `
        <div class="card">
          <h3>Population (WorldPop auto) — optional override</h3>
          <div class="form-grid">
            <div class="f"><label>Override density (persons/km²) — blank = WorldPop</label><input type="number" id="ui-population" placeholder="blank = automatic"></div>
            <div class="f"><label>Footprint FAR (floor area ratio)</label><input type="number" id="ui-far" value="${App.getUser().footprint_far || 1.2}" step="0.1"></div>
          </div>
          <div class="hint" style="margin-top:6px">Context analysis uses the <b>buffer area</b> defined above. All statistics (population, land cover, transport) are measured over the buffer zone.</div>
        </div>`}
        <div class="card">
          <h3>Development parameters</h3>
          <div class="form-grid">
            ${f('housing_units', 'Housing units', dev.housing_units)}
            ${f('occupancy_rate', 'Occupancy (persons/unit)', dev.occupancy_rate)}
            ${f('building_coverage_pct', 'Building footprint (%)', dev.building_coverage_pct)}
            ${f('road_coverage_pct', 'Road coverage (%)', dev.road_coverage_pct)}
            ${f('parking_coverage_pct', 'Parking / paved (%)', dev.parking_coverage_pct)}
            ${f('green_area_pct', 'Proposed green area (%)', dev.green_area_pct)}
            ${f('energy_kwh_unit_yr', 'Energy (kWh/unit/yr)', dev.energy_kwh_unit_yr)}
            ${f('emission_factor', 'Emission factor (kg CO₂e/kWh)', dev.emission_factor)}
            ${fsel('traffic_level', 'Traffic / congestion (expert assessment)', dev.traffic_level || 'MODERATE', ['VERY HIGH', 'HIGH', 'MODERATE', 'LOW', 'VERY LOW'])}
          </div>
          <div class="hint" style="margin-top:6px">Expert-assessed traffic condition scored 1–5 (5 = best): MODERATE 5 · LOW 4 · HIGH 3 · VERY LOW 2 · VERY HIGH 1. Development lowers the score from added population and road/parking footprint; access improvements recover part of it.</div>
        </div>
        <div class="card">
          <h3>AI ENGINE — indicator importance (LLM-assisted AHP)</h3>
          <div class="hint" style="margin-bottom:8px">Free LLM models rate indicator importance for this site before the AHP solves the weights. Without a backend the deterministic engine is used.</div>
          <div class="form-grid">
            <div class="f"><label>Backend</label><select id="ui-llm-backend">
              <option value="auto">Auto-detect</option><option value="ollama">Ollama (your own PC)</option>
              <option value="groq">Groq (free key)</option><option value="gemini">Gemini (free key)</option>
              <option value="openrouter">OpenRouter (free models)</option><option value="offline">Offline (deterministic)</option>
            </select></div>
            <div class="f"><label>API key (Groq / Gemini / OpenRouter)</label><input type="password" id="ui-llm-key" placeholder="stored only in this browser"></div>
            <div class="f"><label>Ollama URL</label><input type="text" id="ui-ollama-url" placeholder="http://localhost:11434"></div>
            <div class="f"><label>Model override (optional)</label><input type="text" id="ui-llm-model" placeholder="e.g. llama3.1"></div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
            <button class="btn" id="btn-llm-test" style="flex:0 0 auto;padding:6px 12px">TEST</button>
            <span id="ui-llm-status" style="font-size:11px;color:var(--muted)"></span>
          </div>
        </div>
        <div class="card">
          <h3>Local statutory knowledge (user observation)</h3>
          <div class="hint" style="margin-bottom:8px">These are constraints the AI can never override. Set the estimated overlap of the AOI with each.</div>
          <div class="form-grid">
            <div class="f"><label>KAGUMN boundary overlap</label><select data-cons="kagumn">${sel('kagumn', 'no')}<option value="5">Minor (&lt;5%)</option><option value="25">Significant (&gt;5%)</option></select></div>
            <div class="f"><label>Prohibited zoning overlap</label><select data-cons="prohibited_zoning">${sel('prohibited_zoning', 'no')}<option value="5">Minor (&lt;5%)</option><option value="25">Significant (&gt;5%)</option></select></div>
            <div class="f"><label>Statutory reserve overlap</label><select data-cons="statutory_reserve">${sel('statutory_reserve', 'no')}<option value="5">Minor (&lt;5%)</option><option value="25">Significant (&gt;5%)</option></select></div>
            <div class="f"><label>ESA overlap</label><select data-cons="esa">${sel('esa', 'no')}<option value="5">Minor (&lt;5%)</option><option value="25">Significant (&gt;5%)</option></select></div>
          </div>
        </div>
        <div class="card">
          <h3>Stormwater & site measures</h3>
          <label class="chk-row"><input type="checkbox" data-dev-check="stormwater_measures" value="detention_pond" ${dev.stormwater_measures.includes('detention_pond') ? 'checked' : ''}> Detention pond</label>
          <label class="chk-row"><input type="checkbox" data-dev-check="stormwater_measures" value="permeable_pavement" ${dev.stormwater_measures.includes('permeable_pavement') ? 'checked' : ''}> Permeable pavement</label>
          <label class="chk-row"><input type="checkbox" data-dev-check="stormwater_measures" value="bioswale" ${dev.stormwater_measures.includes('bioswale') ? 'checked' : ''}> Bioswales</label>
          <label class="chk-row"><input type="checkbox" data-dev-check="access_improvements" ${dev.access_improvements ? 'checked' : ''}> Access / transit improvements</label>
          <label class="chk-row"><input type="checkbox" data-dev-check="preserve_vegetation" ${dev.preserve_vegetation ? 'checked' : ''}> Preserve existing vegetation</label>
        </div>
        <div class="card" style="display:flex;gap:8px">
          <button class="btn btn-accent" id="btn-predict" style="flex:1">▶ PREDICT IMPACT</button>
        </div>
      </div>`);
  }

  // ---------------- STEP 5: PREDICT ----------------
  function predictPanel(compare, state1) {
    const rows = Object.values(compare).map(r => {
      const cls = r.impact === 'improvement' ? 'delta-neg' : (r.impact === 'adverse' ? 'delta-pos' : 'delta-neu');
      const deltaStr = r.delta_pct !== null && r.delta_pct !== undefined
        ? `${r.delta > 0 ? '+' : ''}${r.delta} (${r.delta_pct > 0 ? '+' : ''}${r.delta_pct}%)`
        : `${r.delta > 0 ? '+' : ''}${r.delta}`;
      return `<tr><td>${esc(r.label)}</td><td>${r.before}</td><td>${r.after}</td><td>${esc(r.unit)}</td><td class="${cls}"><b>${deltaStr}</b></td></tr>`;
    }).join('');
    setPanel(5, 'BEFORE vs AFTER Development', 'WHAT EXISTS NOW vs WHAT IS EXPECTED — computed from real current conditions', `
      <div class="panel-cards">
        <div class="card">
          <h3>Impact prediction — STATE 1</h3>
          <div class="chart-box tall"><canvas id="ch-ba"></canvas></div>
        </div>
        <div class="card">
          <table class="tbl">
            <tr><th>Indicator</th><th>Before</th><th>After</th><th>Unit</th><th>Δ</th></tr>
            ${rows}
          </table>
          <div class="hint" style="margin-top:8px">Footprint ${state1.params_applied.footprint_pct}% of AOI · ${state1.params_applied.housing_units} units · ${state1.params_applied.density_du_ha} du/ha · stormwater ×${state1.stormwater_mitigation_factor}</div>
          ${state1.buffer_m > 0 ? `<div class="hint" style="margin-top:8px;color:var(--accent2)">Before/after is measured <b>in context</b>: indicators cover the AOI + ${state1.buffer_m} m analysis buffer (analysis area ${state1.analysis_area_ha} ha; population ${state1.population_after_aoi} in AOI + ${state1.population_after_total} total). The development's own footprint impact is in the score drivers & export (AOI column).</div>` : ''}
        </div>
        <div class="card">
          <button class="btn btn-accent" id="btn-weigh" style="width:100%">▶ AI WEIGH INDICATORS</button>
        </div>
      </div>`);
    Charts.beforeAfter('ch-ba', compare);
  }

  // ---------------- STEP 6: WEIGH ----------------
  function weighPanel(ahp) {
    const w = ahp.weights_pct;
    const maxW = Math.max(...Object.values(w));
    const bars = Object.entries(w).map(([k, v]) => `
      <div class="ind-row">
        <span class="name">${esc(ahp.labels[k])}</span>
        <span class="val">${v}%</span>
        <div class="bar"><span style="width:${(v / maxW * 100).toFixed(0)}%;background:hsl(${145 + Object.keys(w).indexOf(k) * 22},65%,45%)"></span></div>
      </div>`).join('');
    const reasons = (ahp.reasons || []).slice(0, 8).map(r => `
      <div class="card" style="background:var(--panel2)">
        <div style="display:flex;justify-content:space-between"><b>${esc(r.label)}</b><span class="hint">importance ${r.importance}</span></div>
        <div class="hint" style="margin-top:4px">${esc(r.reasoning)}</div>
      </div>`).join('');
    const crOk = ahp.cr <= 0.10;
    const sur = ahp.context_snapshot && ahp.context_snapshot.surrounding;
    const surLine = sur && sur.verdict ? `
      <div class="hint" style="margin-top:8px;color:var(--accent2);border-top:1px dashed rgba(125,211,252,.25);padding-top:8px">
        Surrounding context (${sur.radius_m ?? '?'} m): ${sur.density_band || 'N/A'} density ring
        ${sur.density_km2 ? ` · ${sur.density_km2.toLocaleString()} people/km²` : ''}
        ${sur.built_pct !== undefined ? ` · ${sur.built_pct}% built` : ''}
        ${sur.transit_stops !== undefined ? ` · ${sur.transit_stops} transit stops` : ''} — ${esc(sur.verdict)}
      </div>` : '';
    setPanel(6, 'AI Dynamic Weighting', 'LLM-CA-AHP — pairwise comparison on Saaty 1–9, validated mathematically (CR ≤ 0.10)', `
      <div class="panel-cards">
        <div class="card">
          <div style="display:flex;gap:12px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
            <span class="pill ${crOk ? 'pass' : 'fail'}">${ahp.verdict}</span>
            <span class="hint">λmax = ${ahp.lambda_max} · CI = ${ahp.ci} · CR = ${ahp.cr} (RI ${ahp.ri})</span>
          </div>
          ${surLine}
          ${ahp.llm && ahp.llm.used ? `
          <div class="hint" style="margin-top:8px;color:#a7f3d0;border-top:1px dashed rgba(74,222,128,.3);padding-top:8px">
            Importance ratings generated by <b>${esc(ahp.llm.engine)}</b> (${esc(ahp.llm.model)}) — ${esc(ahp.llm.note)}
          </div>` : `
          <div class="hint" style="margin-top:8px;color:var(--muted);border-top:1px dashed rgba(125,211,252,.25);padding-top:8px">
            ${esc(ahp.llm && ahp.llm.note ? ahp.llm.note : 'Deterministic importance ratings (no LLM backend configured).')}
          </div>`}
          <div class="chart-box tall"><canvas id="ch-w"></canvas></div>
        </div>
        <div class="card">
          <h3>Dynamic weights</h3>
          ${bars}
          <div class="hint" style="margin-top:6px">Weights sum to 100%. The AI cannot emit arbitrary weights — every pairwise judgment is validated by the AHP engine.</div>
        </div>
        <div class="card">
          <h3>AI pairwise reasoning (traceable to data)</h3>
          ${reasons}
        </div>
        <div class="card">
          <h3>Pairwise comparison matrix (Saaty)</h3>
          <table class="tbl mono">
            <tr><th></th>${ahp.indicators.map(k => `<th>${esc(k.slice(0, 3))}</th>`).join('')}</tr>
            ${ahp.matrix.map((row, i) => `<tr><th>${esc(ahp.indicators[i].slice(0, 3))}</th>${row.map(v => `<td>${v}</td>`).join('')}</tr>`).join('')}
          </table>
        </div>
        <div class="card"><button class="btn btn-accent" id="btn-score" style="width:100%">▶ CHECK CONSTRAINTS & SCORE</button></div>
      </div>`);
    Charts.weights('ch-w', w, ahp.labels);
  }

  // ---------------- STEPS 7-8: SCORE + OPTIMIZE ----------------
  function scorePanel(mcda, cons, expl, state2, state0, state1) {
    const p = mcda.planverse;
    const cmp = p.planning_compliance;
    const pill = cmp === 'PASS' ? 'pass' : (cmp === 'FAIL' ? 'fail' : 'cond');
    const consRows = (cons.layers || []).map(l => `
      <div class="ind-row">
        <span class="name">${esc(l.name)}<small>${esc(l.source || '')}</small></span>
        <span class="val">${l.overlap_pct}%</span>
        <span class="pill ${l.type === 'HARD' ? 'fail' : 'cond'}">${l.type}</span>
      </div>`).join('') || '<div class="hint">No statutory layers overlap the AOI.</div>';
    const issues = expl.top_issues.map(t => `<li>${esc(t)}</li>`).join('');
    const ctxNote = expl.context ? `<div class="why-block" style="margin-top:8px;border-color:rgba(52,211,153,.35)">${esc(expl.context)}</div>` : '';
    const expls = Object.values(expl.indicator_explanations || {}).map(e => `
      <div class="card" style="background:var(--panel2)">
        <div style="display:flex;justify-content:space-between"><b>${esc(e.indicator)}</b><b style="color:var(--accent2)">${e.weight_pct}%</b></div>
        <div class="hint" style="margin-top:4px">${esc(e.explanation)}</div>
      </div>`).join('');
    const recs = (state2.recommendations || []).map(r => `
      <div class="card rec-card sev-${r.severity}">
        <div style="display:flex;justify-content:space-between"><b>${esc(r.indicator)}</b><span class="pill ${r.severity === 'high' ? 'crit' : (r.severity === 'low' ? 'avail' : 'mod')}">${r.severity}</span></div>
        <ul class="measures">${r.measures.map(m => `<li>${esc(m)}</li>`).join('')}</ul>
        <div class="effect">Expected effect: ${esc(r.effect)}</div>
      </div>`).join('');
    const sum = state2.summary;
    const sumRows = Object.entries(sum).map(([k, v]) => `
      <tr><td>${esc(k)}</td><td>${v.current}</td><td>${v.proposed}</td><td><b style="color:var(--accent2)">${v.optimized}</b></td></tr>`).join('');
    setPanel(7, 'PLANVERSE Score & Explainable AI', 'Spatial MCDA + statutory check + AI recommendations', `
      <div class="panel-cards">
        <div class="card" style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
          <button id="btn-export-excel" class="btn btn-ghost">⬇ EXPORT EXCEL (.xlsx)</button>
          <button id="btn-export-pdf" class="btn btn-accent">⬇ EXPORT PDF</button>
          <button id="btn-export-geojson" class="btn btn-ghost" title="Download the analysis grid + AOI summary as GeoJSON (add to ArcGIS Online / Pro)">⬇ GeoJSON</button>
          <a href="dashboard.html?src=last" class="btn btn-ghost" style="text-decoration:none" title="Open this analysis in the PLANVERSE dashboard">📊 DASHBOARD</a>
          <button id="btn-publish-agol" class="btn btn-accent" title="Publish the grid + summary as hosted feature layers in your ArcGIS Online account">☁ PUBLISH TO ARCGIS ONLINE</button>
        </div>
        <div id="agol-status" class="hint hidden" style="margin-top:-4px"></div>
        <div class="card" style="text-align:center;background:linear-gradient(135deg,rgba(6,46,26,.6),rgba(14,38,54,.55));border-color:rgba(52,211,153,.3)">
          <div class="hint" style="letter-spacing:2px">OVERALL PLANVERSE SCORE</div>
          <div class="big" style="font-size:46px">${p.overall_planverse_score}<span style="font-size:22px;color:var(--muted)">/100</span></div>
          <div class="statline" style="justify-content:center">
            <div class="st"><span class="k">Current suitability</span><div class="v">${p.current_site_suitability}</div></div>
            <div class="st"><span class="k">Predicted sustainability</span><div class="v">${p.predicted_post_development_sustainability}</div></div>
            <div class="st"><span class="k">Development impact</span><div class="v" style="color:var(--red)">${p.development_impact}</div></div>
          </div>
          <div style="margin-top:10px"><span class="pill ${pill}" style="font-size:12px">PLANNING COMPLIANCE: ${cmp}</span></div>
        </div>
        <div class="card">
          <h3>IMPACT PREDICTION — BEFORE vs AFTER (every indicator, in context)</h3>
          <div class="chart-box" style="height:320px"><canvas id="ch-ba"></canvas></div>
          <div class="hint" style="margin-top:6px">Blue = current · Red = proposed. Context values cover AOI + analysis buffer.</div>
        </div>
        <div class="card">
          <h3>STATES 0–2 — CURRENT vs PROPOSED vs AI OPTIMIZED (per indicator)</h3>
          <div class="mini-charts" id="ch-3s"></div>
          <table class="tbl" style="margin-top:8px">
            <tr><th>Indicator</th><th>Current</th><th>Proposed</th><th>AI Optimized</th></tr>
            ${sumRows}
          </table>
        </div>
        <div class="card">
          <h3>WHY THIS SCORE?</h3>
          <div class="why-block">${esc(expl.why_score)}</div>
          ${ctxNote}
          <ul class="hint" style="margin-top:8px;padding-left:16px">${issues}</ul>
        </div>
        <div class="card">
          <h3>Indicator explanations</h3>
          ${expls}
        </div>
        <div class="card">
          <h3>Planning constraints — independent of AI weighting</h3>
          ${consRows}
          <div class="hint" style="margin-top:6px">${esc(cons.rule)}</div>
        </div>
        <div class="card">
          <h3>AI recommendations — STATE 2</h3>
          ${recs}
        </div>
        <div class="card">
          <h3>NATURE-BASED SOLUTIONS — Tree Planting Simulation</h3>
          <div class="hint" style="margin-bottom:8px;line-height:1.6">AOI akan dibangunkan sebagai perumahan. Tetapkan bahagian AOI yang direserve sebagai kawasan hijau — cadangan pokok &amp; carbon storage dikira atas kawasan itu.</div>
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
            <input id="ui-green-pct" type="number" min="0" max="100" step="1" value="15" style="width:90px;padding:8px;background:#0d1420;color:#fff;border:1px solid #2a3a55;border-radius:6px">
            <span class="hint">% AOI sebagai kawasan hijau</span>
          </div>
          <button class="btn primary" id="btn-nbs" style="width:100%">🌱 NATURE-BASED SOLUTIONS — Tree Planting Simulation</button>
        </div>
      </div>`);
    if (state1 && state1.compare) Charts.beforeAfter('ch-ba', state1.compare);
    Charts.threeState('ch-3s', state0, state1, state2);
  }

  // ---------------- sidebar ----------------
  function sidebarDraw(aoi, step) {
    const steps = [
      ['draw', 'Draw AOI'], ['discover', 'Dataset discovery'], ['understand', 'Current condition'],
      ['define', 'Development scenario'], ['predict', 'Impact prediction'], ['weigh', 'AI dynamic weights'],
      ['score', 'Score & compliance'], ['optimize', 'AI optimization'], ['nbs', 'Nature-Based Solutions'],
    ];
    const stepList = steps.map(([id, label]) => {
      const st = App.stepStatus(id, step);
      return `<div class="sb-card" data-sb="${id}" style="${id === step ? 'border-color:rgba(52,211,153,.5);box-shadow:0 0 14px rgba(52,211,153,.08)' : ''}">
        <div class="row"><span class="k">${label}</span><span class="v ${st.includes('done') ? 'good' : (st.includes('active') ? 'mod' : '')}">${st}</span></div>
      </div>`;
    }).join('');
    setSidebar(`
      <div class="sb-section">
        <h3 class="sb-title">Workflow</h3>
        ${stepList}
      </div>
      <div class="sb-section">
        <h3 class="sb-title">AOI</h3>
        ${aoi ? `<div class="sb-card">
          <div class="row"><span class="k">Area</span><span class="v">${aoi.area_ha} ha</span></div>
          <div class="row"><span class="k">Perimeter</span><span class="v">${(aoi.perimeter_m / 1000).toFixed(2)} km</span></div>
          <div class="row"><span class="k">Center</span><span class="v mono">${aoi.centroid.lat.toFixed(4)}, ${aoi.centroid.lng.toFixed(4)}</span></div>
        </div>` : '<div class="sb-card"><div class="hint">Not drawn yet</div></div>'}
      </div>
      <div class="sb-section" id="sb-inds"></div>`);
  }

  function sidebarIndicators(state0) {
    const el = document.getElementById('sb-inds');
    if (!el || !state0) return;
    const inds = state0.indicators;
    el.innerHTML = `<h3 class="sb-title">Current condition (live)</h3>` + Object.entries(inds).map(([k, v]) => `
      <div class="sb-card">
        <div class="row"><span class="k">${esc(v.label)}</span><span class="v">${v.value === null ? '—' : v.value} ${v.value === null ? '' : esc(v.unit)}</span></div>
        <div class="row"><span class="k">Condition</span><span class="v ${pillClass(v.score) === 'good' ? 'good' : (pillClass(v.score) === 'mod' ? 'mod' : (pillClass(v.score) === 'stress' || pillClass(v.score) === 'crit' ? 'bad' : ''))}">${v.score}</span></div>
      </div>`).join('');
  }

  function scoreBadge(mcda) {
    const badge = $('#score-badge');
    if (!mcda) { badge.classList.add('hidden'); return; }
    badge.classList.remove('hidden');
    const p = mcda.planverse;
    $('#score-value').textContent = p.overall_planverse_score;
    const c = $('#score-compliance');
    c.textContent = p.planning_compliance;
    c.className = 'score-compliance ' + (p.planning_compliance === 'PASS' ? '' : (p.planning_compliance === 'FAIL' ? 'fail' : 'cond'));
  }

  function aoiStats(aoi) {
    const el = $('#aoi-stats');
    if (!aoi) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    $('#stat-area').textContent = aoi.area_ha + ' ha';
    $('#stat-perim').textContent = (aoi.perimeter_m / 1000).toFixed(2) + ' km';
    $('#stat-verts').textContent = aoi.rings.reduce((a, r) => a + r.length - 1, 0);
  }

  // ---------------- acquisition pipeline overlay ----------------
  const PIPELINE_STAGES = [
    ['vectors', 'Fetching OSM vectors (buildings, roads, transit)'],
    ['landcover', 'Esri Sentinel-2 10 m Land Cover (Living Atlas)'],
    ['discover', 'Discovering satellite datasets (NASA CMR)'],
    ['elevation', 'ArcGIS World Elevation (terrain + slope)'],
    ['climate', 'Fetching ERA5 rainfall + temperature'],
    ['constraints', 'Evaluating planning constraints'],
  ];

  function pipelineRender(doneStages) {
    const done = doneStages || [];
    const activeIdx = PIPELINE_STAGES.findIndex(([id]) => !done.includes(id));
    $('#pipeline').innerHTML = PIPELINE_STAGES.map(([id, label], i) => `
      <div class="pl-item ${done.includes(id) ? 'done' : (i === activeIdx ? 'active' : '')}">
        <span class="pl-icon">${done.includes(id) ? '✓' : (i === activeIdx ? '…' : '·')}</span>
        ${label}
      </div>`).join('');
  }

  function overlayAcquire(show, stage) {
    const el = $('#overlay');
    el.classList.toggle('hidden', !show);
    if (show) {
      $('#overlay-title').textContent = 'ACQUIRING LIVE DATA';
      $('#overlay-sub').textContent = 'No simulated data — every layer is fetched from public APIs at analysis time.';
      pipelineRender(stage || []);
      const timerEl = document.getElementById('overlay-timer');
      if (timerEl) timerEl.textContent = '';
    }
  }

  function updateOverlayTimer(seconds) {
    const timerEl = document.getElementById('overlay-timer');
    if (timerEl) {
      const m = Math.floor(seconds / 60);
      const s = seconds % 60;
      timerEl.textContent = m > 0 ? `${m}m ${s}s elapsed` : `${s}s elapsed`;
    }
  }

  function nbsPanel(nbs) {
    const p = nbs.planting_plan || {};
    const cs = nbs.carbon_storage || {};
    const method = nbs.method || {};
    const zones = nbs.planting_zones || {};

    let body = '';

    // Carbon Storage Potential headline
    body += `<div class="card" style="text-align:center;background:linear-gradient(135deg,rgba(6,46,26,.6),rgba(14,38,54,.55))">
      <div class="hint" style="letter-spacing:2px">CARBON STORAGE POTENTIAL</div>
      <div class="big" style="font-size:46px">${cs.total_carbon_t}<span style="font-size:22px;color:var(--muted)">tC</span></div>
      <div class="statline" style="justify-content:center">
        <div class="st"><span class="k">Total trees</span><div class="v">${cs.total_trees || 0}</div></div>
        <div class="st"><span class="k">Above-ground biomass</span><div class="v">${(cs.total_agb_kg/1000).toFixed(2)} t</div></div>
        <div class="st"><span class="k">Avg per tree</span><div class="v">${cs.avg_carbon_kg_per_tree} kgC</div></div>
      </div>
      <div class="hint" style="margin-top:8px">Stored in above-ground biomass at maturity (not annual rate)</div>
    </div>`;

    // Planting basis — where the tree count comes from
    body += `<div class="card"><h3>Basis Penanaman</h3>`;
    body += `<div class="hint" style="line-height:1.7">
      AOI bakal perumahan: <b>${zones.green_reserve_pct || 15}%</b> (${zones.reserved_green_ha || 0} ha) direserve sebagai kawasan hijau. Pokok dikira atas kawasan itu (terhad kepada kawasan terbuka boleh tanam).
    </div>`;
    body += `<table style="width:100%;font-size:12px">
      <tr><th>Perkara</th><th>Nilai</th></tr>
      <tr><td>Luas AOI</td><td>${zones.aoi_area_ha ?? '—'} ha</td></tr>
      <tr><td>Kawasan hijau direserve</td><td>${zones.green_reserve_pct ?? 15}% = ${zones.reserved_green_ha ?? 0} ha</td></tr>
      <tr><td>Boleh tanam (land cover)</td><td>${zones.plantable_cells || 0} sel = ${zones.plantable_area_ha || 0} ha</td></tr>
      <tr><td><b>Efektif ditanam</b></td><td><b>${zones.effective_plantable_ha || 0} ha</b> (min di atas)</td></tr>
    </table>
    <div class="hint" style="line-height:1.6;margin-top:6px">
      Grid ${zones.grid_step_m || '—'} m · ${method.planting_density_per_ha || 150} pokok/ha · Bangunan/ jalan/ air/ pokok sedia ada &amp; buffer DITIDAKKAN.
      ${(zones.reserved_green_ha > zones.effective_plantable_ha) ? '<br><b>Nota:</b> kawasan hijau direserve melebihi kawasan terbuka boleh tanam — dikira atas kawasan terbuka sahaja.' : ''}
    </div>
    </div>`;

    // Species recommendations
    body += `<div class="card"><h3>Recommended Species</h3>`;
    body += `<table style="width:100%;font-size:12px"><tr><th>Nama</th><th>Species</th><th>Saiz</th><th>Jarak JLN</th><th>Wood density (g/cm³)</th><th>Pokok</th><th>Carbon (tC)</th></tr>`;
    (cs.per_species || []).forEach(s => {
      body += `<tr>
        <td><strong>${esc(s.common_name)}</strong><br><em style="opacity:.6">${esc(s.scientific_name)}</em></td>
        <td>${esc(s.scientific_name)}</td>
        <td>${esc(s.size_class)}</td>
        <td>${esc(s.road_distance_m || '—')} m</td>
        <td>${s.wood_density_g_cm3}</td>
        <td>${s.count}</td>
        <td style="color:var(--green)">${s.carbon_t_total}</td>
      </tr>`;
    });
    body += `</table></div>`;

    // Method / sources
    body += `<div class="card"><h3>Kaedah Pengiraan</h3>`;
    body += `<div class="hint" style="line-height:1.7">
      <b>AGB</b> = 0.0673 × (ρ × D² × H)<sup>0.976</sup><br>
      <b>Carbon</b> = AGB × 0.47<br>
      ρ = wood density (g/cm³) · D = DBH rujukan (cm) · H = ketinggian rujukan (m)
    </div>`;
    if (Object.keys(method.size_assumptions || {}).length) {
      body += `<div class="hint" style="line-height:1.6">Saiz rujukan:`;
      Object.entries(method.size_assumptions).forEach(([k, v]) => {
        body += `<br>${esc(k)}: DBH ${v.maturity_dbh_cm} cm · H ${v.maturity_height_m} m`;
      });
      body += `</div>`;
    }
    const srcs = nbs.data_sources || {};
    let srcHtml = '';
    if (srcs.wood_density) srcHtml += `<br>Wood density: ${esc(srcs.wood_density)}`;
    if (srcs.biomass_allometry) srcHtml += `<br>Allometry: ${esc(srcs.biomass_allometry)}`;
    if (srcs.carbon_fraction) srcHtml += `<br>Carbon fraction: ${esc(srcs.carbon_fraction)}`;
    body += `<div class="hint" style="margin-top:6px;opacity:.75;line-height:1.6">${srcHtml}</div>`;
    body += `</div>`;

    // Action button
    body += `<div style="margin-top:16px"><button id="btn-export-nbs-pdf" class="btn primary" style="width:100%">Export NBS Report (PDF)</button></div>`;

    setPanel('9', 'Nature-Based Solutions', 'Recommended species & carbon storage potential', body);

    document.getElementById('btn-export-nbs-pdf')?.addEventListener('click', () => {
      Export.nbsToPdf(nbs);
    });
  }

  function overlaySub(t) { const el = document.getElementById('overlay-sub'); if (el) el.textContent = t; }

  function overlay(show, title, sub) {
    const el = $('#overlay');
    el.classList.toggle('hidden', !show);
    if (show) {
      $('#overlay-title').textContent = title || 'Processing…';
      $('#overlay-sub').textContent = sub || '';
      $('#pipeline').innerHTML = '';
    }
  }

  function stepActive(step) {
    document.querySelectorAll('.s-step').forEach(el => el.classList.toggle('active', el.dataset.step === step));
  }

  return {
    setPanel, drawPanel, discoverPanel, understandPanel, definePanel, predictPanel, weighPanel, scorePanel, nbsPanel,
    sidebarDraw, sidebarIndicators, scoreBadge, aoiStats, overlay, overlayAcquire, pipelineRender, stepActive, esc,
    updateOverlayTimer, overlaySub,
  };
})();
