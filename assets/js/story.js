/* PLANVERSE AI — Story (scrollytelling, EN / BM)
 * A fixed ArcGIS MapView behind scrolling chapter cards. Each chapter sets
 * the camera and layers (Living Atlas land cover by year, WorldPop, the
 * analysis grid in current / proposed / optimized / suitability form).
 * Data: assets/data/sample.json (a real PLANVERSE run), or ?src=last for the
 * visitor's own latest analysis saved by the tool.
 */
(() => {
  const LC = { 'Building': '#c0392b', 'Road / Impervious': '#7f8c8d', 'Other Impervious': '#95a5a6', 'Tree Canopy': '#145a32', 'Vegetation': '#27ae60', 'Grass / Open': '#a9dfbf', 'Agriculture': '#e6c14f', 'Bare Land': '#c8a165', 'Water': '#3498db' };
  const LULC_URL = 'https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer';
  const POP_URL = 'https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Total_Population_100m/ImageServer';
  const AGS = 'https://services.arcgisonline.com/arcgis/rest/services/';
  const ESRI_LULC_LEGEND = [['#419bdf', 'Water', 'Air'], ['#397d49', 'Trees', 'Pokok'], ['#7a87c6', 'Flooded veg.', 'Tumbuhan banjir'], ['#e49635', 'Crops', 'Tanaman'], ['#c4281b', 'Built area', 'Kawasan terbina'], ['#a59b8f', 'Bare ground', 'Tanah lapang'], ['#e3e2c3', 'Rangeland', 'Padang rumput']];
  const SUIT = [[0, 0.34, '#dc2626'], [0.34, 0.48, '#f97316'], [0.48, 0.62, '#eab308'], [0.62, 0.75, '#84cc16'], [0.75, 1.01, '#16a34a']];

  let lang = (navigator.language || '').toLowerCase().startsWith('ms') ? 'ms' : 'en';
  try { lang = localStorage.getItem('pv_lang') || lang; } catch (e) {}
  const L = (en, ms) => (lang === 'ms' ? ms : en);
  const nf = (v, d = 0) => (v === null || v === undefined || !isFinite(+v) ? '—' : (+v).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-MY', { maximumFractionDigits: d, minimumFractionDigits: d }));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let snap = null, S = null;                    // snapshot + derived facts
  let M = null, map = null, view = null;
  let lyr = {};                                 // layers by name
  let growth = null;                            // live built-up growth
  let current = -1, chapters = [];
  let explorer = { dev: null, res: null };

  // ------------------------------------------------------------ data
  async function loadData() {
    const p = new URLSearchParams(location.search);
    if (p.get('src') === 'last') {
      const s = PVSnapshot.load();
      if (s && s.mcda) return s;
    }
    const r = await fetch('assets/data/sample.json', { cache: 'no-cache' });
    return r.json();
  }
  function derive(s) {
    const s0 = s.state0, c1 = (s.state1 || {}).compare || {}, c2 = (s.state2 || {}).compare || {};
    const P = (s.mcda || {}).planverse || {};
    const ind = s0.indicators || {};
    const aoiV = (row, k) => (row && row[k + '_aoi'] !== null && row[k + '_aoi'] !== undefined ? row[k + '_aoi'] : row && row[k]);
    const counts = s0.class_counts || {};
    const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
    return {
      s0, c1, c2, P, ind, counts, total, aoiV,
      area: s.aoi.area_ha, centroid: s.aoi.centroid,
      tree: (counts['Tree Canopy'] || 0) / total * 100,
      nCells: s0.cells.length, nBuf: (s0.buffer_cells || []).length,
      dev: s.dev || (s.state1 || {}).params || {},
      weights: Object.entries((s.ahp || {}).weights_pct || {}).sort((a, b) => b[1] - a[1]),
      labels: (s.ahp || {}).labels || {},
    };
  }

  // ------------------------------------------------------------ chapters
  function chapterDefs() {
    const { s0, c1, c2, P, ind, area, tree, nCells, nBuf, dev, weights, labels, aoiV } = S;
    const ctx = s0.context || {};
    const pop = s0.population || {};
    const site = s0.site || {};
    const datasets = (snap.discovery || []).length || 7;
    const gain = (P.optimized_sustainability ?? 0) - (P.predicted_post_development_sustainability ?? 0);
    const dRow = (label, row, unit, d, goodWhenDown) => {
      if (!row) return '';
      const a = aoiV(row, 'before'), b = aoiV(row, 'after');
      if (a === null || a === undefined || b === null || b === undefined) return '';
      const delta = b - a;
      const bad = goodWhenDown ? delta > 0 : delta < 0;
      const cls = Math.abs(delta) < 1e-9 ? 'neu' : (bad ? 'bad' : 'good');
      const pct = a ? ` ${delta >= 0 ? '+' : ''}${nf(delta / Math.abs(a) * 100, 0)}%` : '';
      return `<div class="st-row"><span class="n">${label}</span><span class="a">${nf(a, d)}</span><span class="arrow">→</span><span class="b">${nf(b, d)} <small style="color:#8fb3bd">${unit}</small> <span class="st-chip ${cls}">${pct || (delta >= 0 ? '+' : '') + nf(delta, d)}</span></span></div>`;
    };
    const stack = (counts) => {
      const tot = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
      const parts = Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      return `<div class="st-stack" role="img" aria-label="${esc(parts.map(([k, n]) => `${k} ${nf(n / tot * 100, 1)}%`).join(', '))}">${parts.map(([k, n]) => `<div data-tip="${esc(k)} · ${nf(n / tot * 100, 1)}%" style="width:${n / tot * 100}%;background:${LC[k] || '#888'}"></div>`).join('')}</div>
        <div class="st-legend">${parts.map(([k, n]) => `<span><i style="background:${LC[k] || '#888'}"></i>${esc(k)} <b>${nf(n / tot * 100, 0)}%</b></span>`).join('')}</div>`;
    };
    const maxW = weights.length ? weights[0][1] : 1;
    const recs = ((snap.state2 || {}).recommendations || []).slice(0, 3);
    const topReason = (((snap.ahp || {}).reasons) || [])[0];

    return [
      {
        id: 'hero', nav: ['Start', 'Mula'], hero: true,
        cam: { center: [101.69, 2.93], zoom: 11.2 }, base: 'dark', lulc: 2024,
        html: () => `<div class="st-hero">
          <div class="pv-kicker">${L('GeoAI spatial planning · ArcGIS Living Atlas', 'Perancangan spatial GeoAI · ArcGIS Living Atlas')}</div>
          <h1 class="pv-display">${L('Plan the site', 'Rancang tapak')}<br><span class="pv-grad-text">${L('before it is built.', 'sebelum ia dibina.')}</span></h1>
          <p class="lead">${L('PLANVERSE AI reads the land with live Esri data, predicts what a proposed development will change, and lets AI find a greener way to build it. This is the story of one site in Putrajaya.', 'PLANVERSE AI membaca tanah dengan data Esri secara langsung, meramal apa yang akan berubah akibat pembangunan, dan membiarkan AI mencari cara membina yang lebih hijau. Inilah kisah satu tapak di Putrajaya.')}</p>
          <div class="st-hero-stats">
            <div><b>9</b><span>${L('indicators', 'penunjuk')}</span></div>
            <div><b>8</b><span>${L('steps', 'langkah')}</span></div>
            <div><b>${datasets}</b><span>${L('live datasets', 'set data langsung')}</span></div>
            <div class="hot"><b>${nf(P.development_impact, 0)}</b><span>${L('score impact', 'kesan skor')}</span></div>
          </div>
          <div class="st-cta"><a class="pv-btn pv-btn-primary" href="#ch-pressure">${L('Start the story ↓', 'Mulakan cerita ↓')}</a><a class="pv-btn pv-btn-glass" href="index.html">${L('Open the tool', 'Buka alat')}</a></div>
        </div>`,
      },
      {
        id: 'pressure', nav: ['Pressure', 'Tekanan'],
        cam: { center: [101.70, 2.905], zoom: 12.2 }, base: 'dark', lulc: 'cycle',
        html: () => `<div class="st-card">
          <div class="pv-kicker">01 · ${L('The pressure', 'Tekanan')}</div>
          <h2>${L('Green land is being built over — fast.', 'Tanah hijau sedang dibangunkan — dengan pantas.')}</h2>
          <p>${growth ? L(`In a 10 × 10 km window around our site, built-up land grew from <b>${nf(growth[2017].built, 1)}%</b> in 2017 to <b>${nf(growth[2024].built, 1)}%</b> in 2024, while tree cover fell to <b>${nf(growth[2024].trees, 1)}%</b>.`, `Dalam tingkap 10 × 10 km sekitar tapak kami, kawasan terbina meningkat daripada <b>${nf(growth[2017].built, 1)}%</b> pada 2017 kepada <b>${nf(growth[2024].built, 1)}%</b> pada 2024, manakala litupan pokok turun ke <b>${nf(growth[2024].trees, 1)}%</b>.`) : L('Measuring built-up growth live from the Living Atlas…', 'Mengukur pertumbuhan kawasan terbina secara langsung daripada Living Atlas…')}
          ${L(' Every new estate changes heat, floods, traffic and carbon — yet these trade-offs are rarely measured before approval.', ' Setiap taman baharu mengubah haba, banjir, trafik dan karbon — namun pertukaran ini jarang diukur sebelum kelulusan.')}</p>
          <div class="st-years" id="st-years">${[2017, 2020, 2024].map(y => `<button data-year="${y}">${y}</button>`).join('')}</div>
          <div class="st-legend">${ESRI_LULC_LEGEND.map(([c, en, ms]) => `<span><i style="background:${c}"></i>${L(en, ms)}</span>`).join('')}</div>
          <div class="st-src">${L('Source', 'Sumber')}: Esri · Impact Observatory · Microsoft — Sentinel-2 10 m Land Cover (ArcGIS Living Atlas)</div>
        </div>`,
      },
      {
        id: 'site', nav: ['The site', 'Tapak'],
        cam: 'aoi', expand: 3.2, base: 'img', aoi: true,
        html: () => `<div class="st-card">
          <div class="pv-kicker">02 · ${L('One site', 'Satu tapak')}</div>
          <h2>${L(`An ${nf(area, 0)}-hectare hillside on the edge of the city.`, `Lereng bukit ${nf(area, 0)} hektar di pinggir bandar.`)}</h2>
          <p>${L(`Our case study is a proposed residential site in ${esc(snap.project)}. Draw any site in the tool and exactly the same analysis runs for it.`, `Kajian kes kami ialah cadangan tapak kediaman di ${esc(snap.project)}. Lukis mana-mana tapak dalam alat dan analisis yang sama akan dijalankan.`)}</p>
          <div class="st-facts">
            <div class="st-fact"><b>${nf(area, 1)}<small>ha</small></b><span>${L('Site area', 'Keluasan tapak')}</span></div>
            <div class="st-fact"><b>${nf(tree, 0)}<small>%</small></b><span>${L('Tree canopy', 'Litupan pokok')}</span></div>
            <div class="st-fact"><b>${nf(site.mean_slope_pct, 1)}<small>%</small></b><span>${L('Mean slope', 'Purata cerun')}</span></div>
            <div class="st-fact"><b>${nf(site.mean_elev_m, 0)}<small>m</small></b><span>${L('Mean elevation', 'Purata ketinggian')}</span></div>
          </div>
          <div class="st-src">ArcGIS World Imagery · World Elevation (Terrain3D)</div>
        </div>`,
      },
      {
        id: 'state0', nav: ['State 0', 'Keadaan 0'],
        cam: 'aoi', expand: 1.7, base: 'img', aoi: true, grid: 'cur', buffer: true,
        html: () => `<div class="st-card">
          <div class="pv-kicker">03 · ${L('State 0 — reading the ground', 'Keadaan 0 — membaca tanah')}</div>
          <h2>${L('Every 25 metres, the land tells us what it is.', 'Setiap 25 meter, tanah memberitahu apa dirinya.')}</h2>
          <p>${L(`PLANVERSE samples <b>${nf(nCells)}</b> cells across the site and <b>${nf(nBuf)}</b> more in a ${nf(s0.buffer_m)} m buffer. Esri's deep-learning land cover is refined with OpenStreetMap buildings, roads and water; each cell then gets elevation and slope from ArcGIS World Elevation. Click any cell on the map.`, `PLANVERSE mengambil sampel <b>${nf(nCells)}</b> sel di tapak dan <b>${nf(nBuf)}</b> lagi dalam zon penampan ${nf(s0.buffer_m)} m. Litupan tanah pembelajaran mendalam Esri diperhalusi dengan bangunan, jalan dan air OpenStreetMap; setiap sel kemudian diberi ketinggian dan cerun daripada ArcGIS World Elevation. Klik mana-mana sel pada peta.`)}</p>
          ${stack(S.counts)}
          <div class="st-facts three" style="margin-top:14px">
            <div class="st-fact"><b>${nf(ind.green && ind.green.value, 0)}<small>%</small></b><span>${L('Green', 'Hijau')}</span></div>
            <div class="st-fact"><b>${nf(ind.impervious && ind.impervious.value, 0)}<small>%</small></b><span>${L('Impervious', 'Kedap air')}</span></div>
            <div class="st-fact"><b>${nf(ind.runoff && ind.runoff.value, 2)}<small>m³/s</small></b><span>${L('Peak runoff', 'Air larian puncak')}</span></div>
          </div>
        </div>`,
      },
      {
        id: 'people', nav: ['People', 'Penduduk'],
        cam: 'aoi', expand: 3.4, base: 'dark', aoi: true, pop: true, buffer: true,
        html: () => `<div class="st-card">
          <div class="pv-kicker">04 · ${L('People and context', 'Penduduk dan konteks')}</div>
          <h2>${L('Who lives around the site?', 'Siapa yang tinggal di sekitar tapak?')}</h2>
          <p>${L(`WorldPop counts people on a 100 m grid. About <b>${nf(pop.population)}</b> people live in the site and its buffer (<b>${nf(pop.density_km2)}</b> per km²). The ring around it is <b>${esc((ctx.density_band || '—').toLowerCase())}</b> density with <b>${nf((ctx.land_cover || {}).built_pct, 1)}%</b> built cover — context that shapes how the AI weighs population and transit.`, `WorldPop mengira penduduk pada grid 100 m. Kira-kira <b>${nf(pop.population)}</b> orang tinggal di tapak dan zon penampannya (<b>${nf(pop.density_km2)}</b> setiap km²). Lingkaran di sekelilingnya berkepadatan <b>${esc((ctx.density_band || '—').toLowerCase())}</b> dengan <b>${nf((ctx.land_cover || {}).built_pct, 1)}%</b> litupan terbina — konteks yang mempengaruhi cara AI menimbang penduduk dan transit.`)}</p>
          <div class="st-facts">
            <div class="st-fact"><b>${nf(pop.density_km2)}</b><span>${L('people / km²', 'orang / km²')}</span></div>
            <div class="st-fact"><b>${nf((ctx.transport || {}).road_density_km_km2, 1)}</b><span>${L('km road / km²', 'km jalan / km²')}</span></div>
          </div>
          <div class="st-legend" style="align-items:center"><span>${L('Fewer', 'Kurang')}</span><span style="flex:0 0 140px;height:9px;border-radius:3px;background:linear-gradient(90deg,#082935,#1f86a3,#a7f3d0,#fbbf24)"></span><span>${L('More people per 100 m cell', 'Lebih ramai penduduk setiap sel 100 m')}</span></div>
          <div class="st-src">WorldPop 100 m, 2020 (ArcGIS Living Atlas) · OpenStreetMap</div>
        </div>`,
      },
      {
        id: 'proposal', nav: ['Proposal', 'Cadangan'],
        cam: 'aoi', expand: 1.7, base: 'img', aoi: true, grid: 'dev', rotation: 8,
        html: () => `<div class="st-card">
          <div class="pv-kicker">05 · ${L('State 1 — the proposal', 'Keadaan 1 — cadangan')}</div>
          <h2>${L(`${nf(dev.housing_units)} homes. What changes?`, `${nf(dev.housing_units)} unit rumah. Apa yang berubah?`)}</h2>
          <p>${L(`The proposal covers <b>${nf(dev.building_coverage_pct)}%</b> of the site with buildings, <b>${nf(dev.road_coverage_pct)}%</b> with roads and <b>${nf(dev.parking_coverage_pct)}%</b> with parking, keeping <b>${nf(dev.green_area_pct)}%</b> green. PLANVERSE predicts each cell's new land cover and re-measures every indicator on the site.`, `Cadangan meliputi <b>${nf(dev.building_coverage_pct)}%</b> tapak dengan bangunan, <b>${nf(dev.road_coverage_pct)}%</b> jalan dan <b>${nf(dev.parking_coverage_pct)}%</b> tempat letak kereta, dengan <b>${nf(dev.green_area_pct)}%</b> kawasan hijau. PLANVERSE meramal litupan tanah baharu setiap sel dan mengukur semula setiap penunjuk di tapak.`)}</p>
          <div class="st-rows">
            ${dRow(L('Green coverage', 'Litupan hijau'), c1.green, '%', 1, false)}
            ${dRow(L('Impervious surface', 'Permukaan kedap'), c1.impervious, '%', 1, true)}
            ${dRow(L('Peak runoff', 'Air larian puncak'), c1.runoff, 'm³/s', 2, true)}
            ${dRow(L('Population density', 'Kepadatan penduduk'), c1.population, '/km²', 0, true)}
            ${dRow(L('Operational carbon', 'Karbon operasi'), c1.carbon, 't/yr', 0, true)}
            ${dRow(L('Traffic score (1–5)', 'Skor trafik (1–5)'), c1.traffic, '', 1, false)}
          </div>
        </div>`,
      },
      {
        id: 'weigh', nav: ['Weights', 'Pemberat'],
        cam: 'aoi', expand: 1.7, base: 'dark', aoi: true, grid: 's_cur',
        html: () => `<div class="st-card">
          <div class="pv-kicker">06 · ${L('Weighing what matters', 'Menimbang yang penting')}</div>
          <h2>${L('AI-assisted AHP decides what matters most here.', 'AHP berbantu AI menentukan apa yang paling penting di sini.')}</h2>
          <p>${L(`An LLM (or the deterministic engine) rates each indicator for this site; the Analytic Hierarchy Process turns those ratings into weights. Consistency ratio <b>CR = ${nf((snap.ahp || {}).cr, 2)}</b> (valid when ≤ 0.10).`, `LLM (atau enjin deterministik) menilai setiap penunjuk untuk tapak ini; Proses Hierarki Analitik menukar penilaian itu kepada pemberat. Nisbah konsistensi <b>CR = ${nf((snap.ahp || {}).cr, 2)}</b> (sah apabila ≤ 0.10).`)}</p>
          <div class="st-bars">${weights.map(([k, w], i) => `<div class="st-bar ${i < 3 ? 'top' : ''}" data-tip="${esc(labels[k] || k)} · ${nf(w, 1)}%"><span class="lb">${esc(labels[k] || k)}</span><span class="tr"><i data-w="${w / maxW * 100}"></i></span><span class="v">${nf(w, 1)}%</span></div>`).join('')}</div>
          ${topReason ? `<div class="serif">“${esc(topReason.reasoning)}”</div>` : ''}
        </div>`,
      },
      {
        id: 'score', nav: ['Score', 'Skor'],
        cam: 'aoi', expand: 1.7, base: 'dark', aoi: true, grid: 's_dev',
        html: () => `<div class="st-card">
          <div class="pv-kicker">07 · ${L('The PLANVERSE score', 'Skor PLANVERSE')}</div>
          <h2>${L(`From ${nf(P.current_site_suitability)} to ${nf(P.predicted_post_development_sustainability)}: the cost of building as proposed.`, `Dari ${nf(P.current_site_suitability)} ke ${nf(P.predicted_post_development_sustainability)}: kos membina seperti dicadangkan.`)}</h2>
          <p>${L(`Spatial MCDA scores every cell from 0 to 1 with the AHP weights — the map shows the suitability surface after development. Statutory constraints are checked separately: AI can never override them (<b>${esc(P.planning_compliance || '—')}</b>).`, `MCDA spatial memberi skor setiap sel dari 0 hingga 1 dengan pemberat AHP — peta menunjukkan permukaan kesesuaian selepas pembangunan. Kekangan statutori disemak berasingan: AI tidak boleh mengatasinya (<b>${esc(P.planning_compliance || '—')}</b>).`)}</p>
          <div class="st-legend">${SUIT.map(([a, b, c]) => `<span><i style="background:${c}"></i>${nf(a, 2)}–${nf(Math.min(1, b), 2)}</span>`).join('')}</div>
          ${(snap.explain || {}).why_score ? `<div class="serif">${esc(snap.explain.why_score)}</div>` : ''}
        </div>`,
      },
      {
        id: 'optimize', nav: ['AI optimized', 'Optimum AI'],
        cam: 'aoi', expand: 1.7, base: 'img', aoi: true, grid: 'opt', rotation: -6,
        html: () => `<div class="st-card">
          <div class="pv-kicker">08 · ${L('State 2 — AI optimized', 'Keadaan 2 — optimum AI')}</div>
          <h2>${L(`A better plan wins back ${nf(gain)} points.`, `Pelan yang lebih baik memperoleh semula ${nf(gain)} mata.`)}</h2>
          <div class="st-journey">
            <div class="sc cur"><b>${nf(P.current_site_suitability)}</b><span>${L('Current', 'Semasa')}</span></div><span class="ar">→</span>
            <div class="sc dev"><b>${nf(P.predicted_post_development_sustainability)}</b><span>${L('Proposed', 'Cadangan')}</span></div><span class="ar">→</span>
            <div class="sc opt"><b>${nf(P.optimized_sustainability)}</b><span>${L('AI optimized', 'Optimum AI')}</span></div>
          </div>
          <ul class="st-recs">${recs.map(r => `<li><b>${esc(r.indicator)}</b>${esc((r.measures || [])[0] || '')} — ${esc(r.effect || '')}</li>`).join('')}</ul>
          <div class="st-rows" style="margin-top:10px">
            ${(() => { const g0 = aoiV(c1.green, 'before'), g2 = aoiV(c2.green, 'after'), r1 = c1.runoff && c1.runoff.after, r2 = c2.runoff && c2.runoff.after; return `<div class="st-row"><span class="n">${L('Green coverage (optimized)', 'Litupan hijau (optimum)')}</span><span class="a">${nf(aoiV(c1.green, 'after'), 1)}</span><span class="arrow">→</span><span class="b">${nf(g2, 1)} %</span></div><div class="st-row"><span class="n">${L('Peak runoff (optimized)', 'Air larian puncak (optimum)')}</span><span class="a">${nf(r1, 2)}</span><span class="arrow">→</span><span class="b">${nf(r2, 2)} m³/s</span></div>`; })()}
          </div>
        </div>`,
      },
      {
        id: 'explore', nav: ['Try it', 'Cuba'],
        cam: 'aoi', expand: 1.8, base: 'img', aoi: true, grid: 'dev', tall: true,
        html: () => `<div class="st-card wide">
          <div class="pv-kicker">09 · ${L('Try it yourself', 'Cuba sendiri')}</div>
          <h2>${L('Change the plan. Watch the score.', 'Ubah pelan. Lihat skornya.')}</h2>
          <p>${L('These sliders run the real PLANVERSE engines in your browser — prediction, optimization and spatial MCDA — on this site. The map shows the proposed layout.', 'Gelangsar ini menjalankan enjin PLANVERSE sebenar dalam pelayar anda — ramalan, pengoptimuman dan MCDA spatial — untuk tapak ini. Peta menunjukkan susun atur cadangan.')}</p>
          <div class="st-ctrl">
            <label>${L('Housing units', 'Unit rumah')} <output id="o-units"></output><input type="range" id="x-units" min="200" max="4000" step="50"></label>
            <label>${L('Building footprint (%)', 'Tapak bangunan (%)')} <output id="o-bld"></output><input type="range" id="x-bld" min="10" max="50" step="1"></label>
            <label>${L('Green area kept (%)', 'Kawasan hijau dikekalkan (%)')} <output id="o-green"></output><input type="range" id="x-green" min="5" max="40" step="1"></label>
            <div class="st-toggles">
              <label><input type="checkbox" id="x-storm"> ${L('Detention pond + bioswales', 'Kolam tahanan + bioswale')}</label>
              <label><input type="checkbox" id="x-veg"> ${L('Preserve vegetation', 'Kekalkan tumbuhan')}</label>
              <label><input type="checkbox" id="x-access"> ${L('Transit & access upgrades', 'Naik taraf transit & akses')}</label>
            </div>
          </div>
          <div class="st-journey" id="x-journey"></div>
          <div class="st-rows" id="x-rows"></div>
          <div class="st-live" id="x-live">● ${L('LIVE ENGINE', 'ENJIN LANGSUNG')}</div>
        </div>`,
      },
      {
        id: 'method', nav: ['Method', 'Kaedah'],
        cam: { center: [101.70, 2.905], zoom: 11.6 }, base: 'dark', lulc: 2024,
        html: () => `<div class="st-card wide">
          <div class="pv-kicker">10 · ${L('Method & data', 'Kaedah & data')}</div>
          <h2>${L('Eight steps, built on Esri technology.', 'Lapan langkah, dibina atas teknologi Esri.')}</h2>
          <ol class="st-steps">${[
            ['Draw', 'Lukis', 'ArcGIS Sketch — any AOI + buffer', 'ArcGIS Sketch — mana-mana AOI + penampan'],
            ['Discover', 'Temui', 'Live metadata ranked by suitability', 'Metadata langsung disusun ikut kesesuaian'],
            ['Understand', 'Faham', 'State 0 from Living Atlas + OSM', 'Keadaan 0 daripada Living Atlas + OSM'],
            ['Define', 'Takrif', 'Development parameters', 'Parameter pembangunan'],
            ['Predict', 'Ramal', 'State 1 — cell-level change', 'Keadaan 1 — perubahan peringkat sel'],
            ['Weigh', 'Timbang', 'LLM-assisted AHP, CR ≤ 0.10', 'AHP berbantu LLM, CR ≤ 0.10'],
            ['Score', 'Skor', 'Spatial MCDA + statutory check', 'MCDA spatial + semakan statutori'],
            ['Optimize', 'Optimum', 'State 2 + NBS + publish to ArcGIS Online', 'Keadaan 2 + NBS + terbit ke ArcGIS Online'],
          ].map(([en, ms, den, dms], i) => `<li><em>0${i + 1}</em><b>${L(en, ms)}</b>${L(den, dms)}</li>`).join('')}</ol>
          <div class="st-data">${(snap.discovery || []).map(d => `<div data-tip="${esc(d.provider)} · ${esc(d.resolution)}"><span>${esc(d.name)}</span><i style="width:${Math.max(4, (d.score || 0) * .6)}px"></i><b>${nf(d.score, 0)}</b></div>`).join('')}</div>
          <div class="st-src">${L('Bars: dataset suitability score (coverage, resolution, recency, cloud, access)', 'Bar: skor kesesuaian set data (liputan, resolusi, kebaharuan, awan, akses)')}</div>
        </div>`,
      },
      {
        id: 'outro', nav: ['Your site', 'Tapak anda'],
        cam: { center: [101.70, 2.95], zoom: 10.4 }, base: 'dark', hero: true,
        html: () => `<div class="st-outro">
          <div class="pv-kicker">${L('Your turn', 'Giliran anda')}</div>
          <h2 class="pv-display">${L('Your site', 'Tapak anda')} <span class="pv-grad-text">${L('next.', 'seterusnya.')}</span></h2>
          <p>${L('Draw any area in Malaysia — or anywhere — and PLANVERSE runs the same eight steps with live ArcGIS Living Atlas data, in your browser, in under a minute.', 'Lukis mana-mana kawasan di Malaysia — atau di mana-mana — dan PLANVERSE menjalankan lapan langkah yang sama dengan data ArcGIS Living Atlas secara langsung, dalam pelayar anda, kurang dari seminit.')}</p>
          <div class="st-cta">
            <a class="pv-btn pv-btn-primary" href="index.html">${L('Analyse my own site', 'Analisis tapak saya')}</a>
            <a class="pv-btn pv-btn-glass" href="index.html?site=sample">${L('Run this site in the tool', 'Jalankan tapak ini dalam alat')}</a>
            <a class="pv-btn pv-btn-glass" href="dashboard.html">${L('Open the dashboard', 'Buka papan pemuka')}</a>
          </div>
          <div class="st-credits">Esri · Impact Observatory · Microsoft (Sentinel-2 10 m Land Cover) · WorldPop · Esri World Elevation · © OpenStreetMap · ECMWF ERA5 · NASA LP DAAC<br>PLANVERSE AI · Esri Young Scholars Award Malaysia</div>
        </div>`,
      },
    ];
  }

  function render() {
    chapters = chapterDefs();
    document.getElementById('st-main').innerHTML = chapters.map(c => `<section class="st-sec ${c.tall ? 'tall' : ''}" id="ch-${c.id}" data-id="${c.id}" style="${c.hero ? 'justify-content:flex-start' : ''}${c.id === 'outro' ? ';justify-content:center' : ''}">${c.html()}</section>`).join('');
    document.getElementById('st-prog').innerHTML = chapters.map(c => `<a href="#ch-${c.id}" data-id="${c.id}"><span>${L(c.nav[0], c.nav[1])}</span><i></i></a>`).join('');
    document.querySelectorAll('.pv-lang button').forEach(b => b.classList.toggle('on', b.dataset.lang === lang));
    document.documentElement.lang = lang === 'ms' ? 'ms' : 'en';
    wireChapters();
    wireYears();
    wireExplorer();
    if (current >= 0) {
      const sec = document.getElementById('ch-' + chapters[current].id);
      if (sec) { sec.classList.add('on'); animateBars(sec); }
    }
  }

  /** Refresh one chapter's card in place (keeps scroll, sliders and camera). */
  function rerenderChapter(id) {
    chapters = chapterDefs();
    const c = chapters.find(x => x.id === id), sec = document.getElementById('ch-' + id);
    if (!c || !sec) return;
    sec.innerHTML = c.html();
    if (current >= 0 && chapters[current].id === id) sec.classList.add('on');
    if (id === 'pressure') { wireYears(); const on = lyr.lulc && lyr.lulc.mosaicRule && +lyr.lulc.mosaicRule.sortValue; document.querySelectorAll('#st-years button').forEach(b => b.classList.toggle('on', +b.dataset.year === on)); }
  }

  // ------------------------------------------------------------ scroll
  let io = null;
  function wireChapters() {
    if (io) io.disconnect();
    io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        const idx = chapters.findIndex(c => 'ch-' + c.id === e.target.id);
        if (idx >= 0 && idx !== current) activate(idx);
      });
    }, { rootMargin: '-45% 0px -45% 0px' });
    document.querySelectorAll('.st-sec').forEach(s => io.observe(s));
  }
  function activate(idx) {
    current = idx;
    const c = chapters[idx];
    document.querySelectorAll('.st-sec').forEach(s => s.classList.toggle('on', s.id === 'ch-' + c.id));
    document.querySelectorAll('#st-prog a').forEach(a => a.classList.toggle('on', a.dataset.id === c.id));
    document.body.classList.toggle('st-hero-on', !!c.hero);
    animateBars(document.getElementById('ch-' + c.id));
    applyMap(c);
  }
  function animateBars(sec) {
    if (!sec) return;
    requestAnimationFrame(() => sec.querySelectorAll('.st-bar .tr i').forEach(i => { i.style.width = i.dataset.w + '%'; }));
  }
  window.addEventListener('scroll', () => document.body.classList.toggle('st-scrolled', window.scrollY > 40), { passive: true });

  // ------------------------------------------------------------ map
  function amd(names) { return new Promise((res, rej) => window.require(names.map(n => 'esri/' + n), (...m) => res(m), rej)); }
  async function initMap() {
    const [Map, MapView, Basemap, TileLayer, ImageryLayer, FeatureLayer, GraphicsLayer, Graphic, Extent, geometryEngine, Polygon] =
      await amd(['Map', 'views/MapView', 'Basemap', 'layers/TileLayer', 'layers/ImageryLayer', 'layers/FeatureLayer', 'layers/GraphicsLayer', 'Graphic', 'geometry/Extent', 'geometry/geometryEngine', 'geometry/Polygon']);
    M = { Map, MapView, Basemap, TileLayer, ImageryLayer, FeatureLayer, GraphicsLayer, Graphic, Extent, geometryEngine };
    lyr.baseDark = new Basemap({ baseLayers: [new TileLayer({ url: AGS + 'Canvas/World_Dark_Gray_Base/MapServer' })] });
    lyr.baseImg = new Basemap({ baseLayers: [new TileLayer({ url: AGS + 'World_Imagery/MapServer' })] });
    lyr.lulc = new ImageryLayer({
      url: LULC_URL, opacity: 0.8, visible: false,
      rasterFunction: { functionName: 'Cartographic Renderer for Visualization and Analysis' },
      mosaicRule: { method: 'attribute', sortField: 'Year', sortValue: '2024', ascending: true },
    });
    lyr.pop = new ImageryLayer({
      url: POP_URL, opacity: 0.85, visible: false, format: 'lerc',
      mosaicRule: { multidimensionalDefinition: [{ variableName: 'Total Population', dimensionName: 'StdTime', values: [Date.UTC(2020, 0, 1)], isSlice: true }] },
      renderer: {
        type: 'raster-stretch', stretchType: 'min-max', customStatistics: [{ min: 0, max: 45, avg: 8, stddev: 10 }], useGamma: true, gamma: [0.7],
        colorRamp: { type: 'multipart', colorRamps: [
          { fromColor: [8, 41, 53, 0.05], toColor: [31, 134, 163, 1], algorithm: 'lab-lch' },
          { fromColor: [31, 134, 163, 1], toColor: [167, 243, 208, 1], algorithm: 'lab-lch' },
          { fromColor: [167, 243, 208, 1], toColor: [251, 191, 36, 1], algorithm: 'lab-lch' },
        ] },
      },
    });
    lyr.buffer = new GraphicsLayer({ visible: false });
    lyr.aoi = new GraphicsLayer({ visible: false });
    map = new Map({ basemap: lyr.baseDark, layers: [lyr.lulc, lyr.pop, lyr.buffer, lyr.aoi] });
    [['land cover', lyr.lulc], ['population', lyr.pop]].forEach(([n, l]) => l.load().catch(e => console.warn('[story] ' + n + ' layer failed:', e && e.message)));
    view = new MapView({
      container: 'story-map', map, center: [101.69, 2.93], zoom: 11.2,
      constraints: { snapToZoom: false, rotationEnabled: true },
      navigation: { actionMap: { mouseWheel: 'none' }, browserTouchPanEnabled: false },
      popup: { dockEnabled: false },
      ui: { components: ['attribution'] },
    });
    // AOI outline + buffer outline
    const ring = snap.aoi.rings.map(r => r.map(p => [p.lng, p.lat]));
    const aoiPoly = { type: 'polygon', rings: ring, spatialReference: { wkid: 4326 } };
    lyr.aoi.add(new Graphic({ geometry: aoiPoly, symbol: { type: 'simple-fill', color: [0, 0, 0, 0], outline: { color: [167, 243, 208, 1], width: 2.5 } } }));
    try {
      const b = geometryEngine.geodesicBuffer(new Polygon(aoiPoly), snap.state0.buffer_m || 500, 'meters');
      lyr.buffer.add(new Graphic({ geometry: b, symbol: { type: 'simple-fill', color: [0, 0, 0, 0], outline: { color: [167, 139, 250, 1], width: 1.6, style: 'dash' } } }));
    } catch (e) { console.warn('buffer outline', e); }
    lyr.cells = makeCells();
    lyr.ring = makeRing();
    map.addMany([lyr.ring, lyr.cells], 2);
    await view.when();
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
  function cellRing(lat, lng, sp) {
    const { dLat, dLng } = sp;
    return [[lng - dLng / 2, lat + dLat / 2], [lng + dLng / 2, lat + dLat / 2], [lng + dLng / 2, lat - dLat / 2], [lng - dLng / 2, lat - dLat / 2], [lng - dLng / 2, lat + dLat / 2]];
  }
  function makeCells(devOverride) {
    const cells = PVSnapshot.cells(snap);
    const step = gridSpacing(cells, snap.state0.step_m || 25);
    const source = cells.map((c, i) => new M.Graphic({
      geometry: { type: 'polygon', rings: [cellRing(c.lat, c.lng, step)], spatialReference: { wkid: 4326 } },
      attributes: {
        oid: i + 1, cur: c.cur, dev: devOverride ? devOverride.dev.get(c.id) || c.cur : c.dev, opt: devOverride ? devOverride.opt.get(c.id) || devOverride.dev.get(c.id) || c.cur : c.opt,
        s_cur: c.s.current ?? null, s_dev: devOverride ? devOverride.sdev[i] : (c.s.developed ?? null), s_opt: c.s.optimized ?? null,
        elev: c.elev, slope: c.slope, transit: c.transit,
      },
    }));
    return new M.FeatureLayer({
      source, objectIdField: 'oid', geometryType: 'polygon', spatialReference: { wkid: 4326 }, visible: false, opacity: 0.88,
      fields: [{ name: 'oid', type: 'oid' }, { name: 'cur', type: 'string' }, { name: 'dev', type: 'string' }, { name: 'opt', type: 'string' },
        { name: 's_cur', type: 'double' }, { name: 's_dev', type: 'double' }, { name: 's_opt', type: 'double' },
        { name: 'elev', type: 'double' }, { name: 'slope', type: 'double' }, { name: 'transit', type: 'double' }],
      renderer: classRenderer('cur'), outFields: ['*'],
      popupTemplate: {
        title: L('Analysis cell', 'Sel analisis'),
        content: [{ type: 'fields', fieldInfos: [
          { fieldName: 'cur', label: L('Current', 'Semasa') }, { fieldName: 'dev', label: L('Proposed', 'Cadangan') }, { fieldName: 'opt', label: L('AI optimized', 'Optimum AI') },
          { fieldName: 's_cur', label: L('Suitability now', 'Kesesuaian kini'), format: { places: 2 } }, { fieldName: 's_dev', label: L('Suitability proposed', 'Kesesuaian cadangan'), format: { places: 2 } },
          { fieldName: 'elev', label: L('Elevation (m)', 'Ketinggian (m)'), format: { places: 0 } }, { fieldName: 'slope', label: L('Slope (%)', 'Cerun (%)'), format: { places: 1 } },
        ] }],
      },
    });
  }
  function makeRing() {
    const cells = PVSnapshot.bufferCells(snap);
    const step = gridSpacing(cells, snap.state0.buffer_step_m || 100);
    return new M.FeatureLayer({
      source: cells.map((c, i) => new M.Graphic({ geometry: { type: 'polygon', rings: [cellRing(c.lat, c.lng, step)], spatialReference: { wkid: 4326 } }, attributes: { oid: i + 1, cur: c.cur } })),
      objectIdField: 'oid', geometryType: 'polygon', spatialReference: { wkid: 4326 }, visible: false, opacity: 0.55,
      fields: [{ name: 'oid', type: 'oid' }, { name: 'cur', type: 'string' }], renderer: classRenderer('cur'), popupEnabled: false,
    });
  }
  function classRenderer(field) {
    return {
      type: 'unique-value', field,
      uniqueValueInfos: Object.entries(LC).map(([k, c]) => ({ value: k, label: k, symbol: { type: 'simple-fill', color: c, outline: { width: 0, color: [0, 0, 0, 0] } } })),
    };
  }
  function suitRenderer(field) {
    return {
      type: 'class-breaks', field,
      classBreakInfos: SUIT.map(([a, b, c]) => ({ minValue: a, maxValue: b, symbol: { type: 'simple-fill', color: c, outline: { width: 0, color: [0, 0, 0, 0] } } })),
    };
  }

  let yearTimer = null;
  function setYear(y) {
    lyr.lulc.mosaicRule = { method: 'attribute', sortField: 'Year', sortValue: String(y), ascending: true };
    document.querySelectorAll('#st-years button').forEach(b => b.classList.toggle('on', +b.dataset.year === y));
  }
  function applyMap(c) {
    if (!view) return;
    map.basemap = c.base === 'img' ? lyr.baseImg : lyr.baseDark;
    clearInterval(yearTimer);
    lyr.lulc.visible = !!c.lulc;
    if (c.lulc === 'cycle') {
      const ys = [2017, 2020, 2024];
      let i = 0;
      setYear(ys[0]);
      yearTimer = setInterval(() => { i = (i + 1) % ys.length; setYear(ys[i]); }, 2600);
    } else if (c.lulc) setYear(c.lulc);
    lyr.pop.visible = !!c.pop;
    lyr.aoi.visible = !!c.aoi;
    lyr.buffer.visible = !!c.buffer;
    lyr.cells.visible = !!c.grid;
    lyr.ring.visible = !!c.grid && c.grid === 'cur' && !!c.buffer;
    if (c.grid) lyr.cells.renderer = c.grid.startsWith('s_') ? suitRenderer(c.grid) : classRenderer(c.grid);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const opts = { duration: reduce ? 0 : 2200, easing: 'in-out-cubic' };
    let target;
    if (c.cam === 'aoi') {
      const [w, s, e, n] = snap.aoi.bbox;
      const ext = new M.Extent({ xmin: w, ymin: s, xmax: e, ymax: n, spatialReference: { wkid: 4326 } }).expand(c.expand || 1.6);
      // keep the AOI clear of the text card on wide screens
      if (innerWidth > 860) { const dx = (ext.xmax - ext.xmin) * (c.tall ? 0.75 : 0.42); ext.xmin -= dx; }
      target = { target: ext, rotation: c.rotation || 0 };
    } else target = { center: c.cam.center, zoom: c.cam.zoom, rotation: 0 };
    view.goTo(target, opts).catch(() => {});
  }

  function wireYears() {
    document.querySelectorAll('#st-years button').forEach(b => b.addEventListener('click', () => {
      clearInterval(yearTimer);
      setYear(+b.dataset.year);
    }));
  }

  // ------------------------------------------------------------ live growth (Living Atlas)
  async function measureGrowth() {
    const { lat, lng } = S.centroid;
    const d = 0.045, box = [lng - d, lat - d, lng + d, lat + d];
    const out = {};
    for (const y of [2017, 2024]) {
      const r = await PVP.LandCover.window(box, y);
      let n = 0, b = 0, t = 0;
      const N = 220;
      for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
        const v = r.at(lat - d + (i + 0.5) * 2 * d / N, lng - d + (j + 0.5) * 2 * d / N);
        if (!v) continue;
        n++; if (v === 7) b++; if (v === 2) t++;
      }
      out[y] = { built: b / Math.max(1, n) * 100, trees: t / Math.max(1, n) * 100 };
    }
    return out;
  }

  // ------------------------------------------------------------ explorer (real engines)
  let st0 = null;
  function rebuildState0() {
    const C = snap.classes;
    const s0 = snap.state0;
    return {
      ...JSON.parse(JSON.stringify(s0)),
      cells: s0.cells.map(([id, lat, lng, k, elev, slope, transit]) => ({ id, lat, lng, class: C[k], elev, slope_pct: slope, transit_m: transit, wc: null })),
      buffer_cells: (s0.buffer_cells || []).map(([id, lat, lng, k, elev, slope, transit]) => ({ id, lat, lng, class: C[k], elev, slope_pct: slope, transit_m: transit })),
      class_colors: snap.colors,
    };
  }
  function wireExplorer() {
    const el = (id) => document.getElementById(id);
    if (!el('x-units')) return;
    const base = explorer.dev || { ...S.dev };
    el('x-units').value = base.housing_units || 1500;
    el('x-bld').value = base.building_coverage_pct || 25;
    el('x-green').value = base.green_area_pct || 15;
    el('x-storm').checked = (base.stormwater_measures || []).length > 0;
    el('x-veg').checked = !!base.preserve_vegetation;
    el('x-access').checked = !!base.access_improvements;
    let t = 0;
    const run = () => { clearTimeout(t); t = setTimeout(simulate, 180); };
    ['x-units', 'x-bld', 'x-green', 'x-storm', 'x-veg', 'x-access'].forEach(id => el(id).addEventListener('input', run));
    simulate(true);
  }
  function simulate(firstPaint) {
    const el = (id) => document.getElementById(id);
    if (!el('x-units')) return;
    if (!st0) st0 = rebuildState0();
    const dev = {
      ...S.dev,
      housing_units: +el('x-units').value, building_coverage_pct: +el('x-bld').value, green_area_pct: +el('x-green').value,
      stormwater_measures: el('x-storm').checked ? ['detention_pond', 'bioswale'] : [],
      preserve_vegetation: el('x-veg').checked, access_improvements: el('x-access').checked,
    };
    explorer.dev = dev;
    el('o-units').textContent = nf(dev.housing_units);
    el('o-bld').textContent = dev.building_coverage_pct + '%';
    el('o-green').textContent = dev.green_area_pct + '%';
    try {
      const aoi = snap.aoi;
      const s1 = PVE.Predict.run(st0, dev, aoi);
      const s2 = PVE.Optimize.run(st0, s1.compare, dev, aoi, s1);
      const cons = snap.constraints ? { verdict: snap.constraints.verdict, layers: [] } : { verdict: 'PASS', layers: [] };
      const m = PVE.Mcda.run(snap.ahp.weights_pct, st0.context, st0, s1.developed_cells, s2.optimized_cells, cons, s1.compare, s2.compare);
      const p = m.planverse;
      el('x-journey').innerHTML = `<div class="sc cur"><b>${nf(p.current_site_suitability)}</b><span>${L('Current', 'Semasa')}</span></div><span class="ar">→</span>
        <div class="sc dev"><b>${nf(p.predicted_post_development_sustainability)}</b><span>${L('Proposed', 'Cadangan')}</span></div><span class="ar">→</span>
        <div class="sc opt"><b>${nf(p.optimized_sustainability)}</b><span>${L('AI optimized', 'Optimum AI')}</span></div>`;
      const row = (label, r, unit, d) => {
        const a = r.before_aoi ?? r.before, b = r.after_aoi ?? r.after;
        return `<div class="st-row"><span class="n">${label}</span><span class="a">${nf(a, d)}</span><span class="arrow">→</span><span class="b">${nf(b, d)} <small style="color:#8fb3bd">${unit}</small></span></div>`;
      };
      el('x-rows').innerHTML = row(L('Green coverage', 'Litupan hijau'), s1.compare.green, '%', 1) + row(L('Peak runoff', 'Air larian puncak'), s1.compare.runoff, 'm³/s', 2) + row(L('Operational carbon', 'Karbon operasi'), s1.compare.carbon, 't/yr', 0) + row(L('Traffic score', 'Skor trafik'), s1.compare.traffic, '/5', 1);
      if (!firstPaint && lyr.cells) {
        const devMap = new Map(s1.developed_cells.map(d => [d.id, d.class]));
        const optMap = new Map(s2.optimized_cells.map(d => [d.id, d.class]));
        const sdev = m.grid.developed.map(g => g.s);
        const fresh = makeCells({ dev: devMap, opt: optMap, sdev });
        fresh.visible = true;
        fresh.renderer = classRenderer('dev');
        const old = lyr.cells;
        map.add(fresh, map.layers.indexOf(old) + 1);
        lyr.cells = fresh;
        view.whenLayerView(fresh).then(() => setTimeout(() => { map.remove(old); old.destroy(); }, 120)).catch(() => {});
      }
    } catch (e) {
      console.error('[explorer]', e);
      el('x-live').textContent = 'Engine error: ' + e.message;
    }
  }

  // ------------------------------------------------------------ tooltip (hover layer)
  function wireTooltip() {
    const tip = document.getElementById('pv-tip');
    document.addEventListener('pointermove', (e) => {
      const t = e.target.closest('[data-tip]');
      if (!t) { tip.classList.remove('on'); return; }
      tip.textContent = t.dataset.tip;
      tip.style.left = Math.min(innerWidth - 270, e.clientX + 14) + 'px';
      tip.style.top = (e.clientY + 16) + 'px';
      tip.classList.add('on');
    });
  }

  // ------------------------------------------------------------ boot
  async function boot() {
    snap = await loadData();
    S = derive(snap);
    document.querySelectorAll('.pv-lang button').forEach(b => b.addEventListener('click', () => {
      lang = b.dataset.lang;
      try { localStorage.setItem('pv_lang', lang); } catch (e) {}
      const keep = current;
      render();
      if (keep >= 0) { current = -1; activate(keep); }
      if (lyr.cells) lyr.cells.popupTemplate.title = L('Analysis cell', 'Sel analisis');
    }));
    render();
    wireTooltip();
    try { await initMap(); } catch (e) { console.error('[story map]', e); }
    document.getElementById('st-loading').classList.add('done');
    const deep = location.hash && document.querySelector(location.hash);
    if (deep) { deep.scrollIntoView({ behavior: 'instant', block: 'start' }); activate(chapters.findIndex(c => 'ch-' + c.id === deep.id)); }
    else activate(Math.max(0, current));
    measureGrowth().then(g => {
      growth = g;
      rerenderChapter('pressure');
    }).catch(e => console.warn('[growth]', e));
  }
  window.PVStory = { lyr, get view() { return view; } };
  boot().catch(e => {
    console.error(e);
    document.getElementById('st-loading').textContent = 'Could not load the story: ' + e.message;
  });
})();
