/* PLANVERSE AI — Dashboard
 * Reads a PLANVERSE snapshot (assets/data/sample.json, or the visitor's last
 * run from localStorage with ?src=last) and lays it out as KPI cards, an
 * ArcGIS map with state / suitability views and click-to-filter classes, an
 * indicator table across the three states, AHP weights and recommendations.
 * Colours: state series validated for the light surface (relief rule: every
 * value is labelled directly and the indicator table is the table view).
 */
(() => {
  const LC = { 'Building': '#c0392b', 'Road / Impervious': '#7f8c8d', 'Other Impervious': '#95a5a6', 'Tree Canopy': '#145a32', 'Vegetation': '#27ae60', 'Grass / Open': '#a9dfbf', 'Agriculture': '#e6c14f', 'Bare Land': '#c8a165', 'Water': '#3498db' };
  const SUIT = [[0, 0.34, '#dc2626', 'Unsuitable', 'Tidak sesuai'], [0.34, 0.48, '#f97316', 'Marginal', 'Marginal'], [0.48, 0.62, '#eab308', 'Moderate', 'Sederhana'], [0.62, 0.75, '#84cc16', 'Suitable', 'Sesuai'], [0.75, 1.01, '#16a34a', 'Highly suitable', 'Sangat sesuai']];
  const ST = { cur: '#257de0', dev: '#f47230', opt: '#00b894' };
  const IND = [
    ['green', 'Green coverage', 'Litupan hijau', 1], ['impervious', 'Impervious surface', 'Permukaan kedap', 1],
    ['runoff', 'Peak runoff', 'Air larian puncak', 2], ['uhi', 'Urban heat (UHI)', 'Pulau haba bandar', 2],
    ['population', 'Population density', 'Kepadatan penduduk', 0], ['transit', 'Transit accessibility', 'Akses transit', 0],
    ['traffic', 'Traffic (1–5, higher = freer)', 'Trafik (1–5, tinggi = lancar)', 1], ['carbon', 'Operational carbon', 'Karbon operasi', 0],
    ['food', 'Food / agriculture', 'Makanan / pertanian', 1],
  ];
  const AGS = 'https://services.arcgisonline.com/arcgis/rest/services/';

  let lang = 'en';
  try { lang = localStorage.getItem('pv_lang') || ((navigator.language || '').toLowerCase().startsWith('ms') ? 'ms' : 'en'); } catch (e) {}
  const L = (en, ms) => (lang === 'ms' ? ms : en);
  const nf = (v, d = 0) => (v === null || v === undefined || !isFinite(+v) ? '—' : (+v).toLocaleString(lang === 'ms' ? 'ms-MY' : 'en-MY', { maximumFractionDigits: d, minimumFractionDigits: d }));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (id) => document.getElementById(id);

  let snap = null, curKey = null, catalog = [];
  let M = null, map = null, view = null, cellsLayer = null, aoiLayer = null, lv = null;
  let mode = 'dev', filterClass = null;

  // ------------------------------------------------------------ data
  /* Catalog = shared case studies (assets/data/gallery.json, seen by everyone)
   * + every run made in this browser (IndexedDB history). Key: case:<file> | run:<id> */
  async function buildCatalog() {
    let cases = [{ file: 'sample.json' }];
    try { const g = await (await fetch('assets/data/gallery.json', { cache: 'no-cache' })).json(); if (Array.isArray(g.runs) && g.runs.length) cases = g.runs; } catch (e) {}
    const out = [];
    await Promise.all(cases.map(async (c, i) => {
      try { const sn = await (await fetch('assets/data/' + c.file, { cache: 'no-cache' })).json(); if (sn && sn.mcda) out[i] = { key: 'case:' + c.file, kind: 'case', file: c.file, title: c.title || sn.project, meta: PVSnapshot.meta(sn), snap: sn }; } catch (e) { console.warn('[gallery]', c.file, e); }
    }));
    let mine = [];
    try { mine = await PVSnapshot.runs.list(); } catch (e) { console.warn('[history]', e); }
    catalog = out.filter(Boolean).concat(mine.map(m => ({ key: 'run:' + m.id, kind: 'run', id: m.id, title: m.project, meta: m })));
  }
  async function load(key) {
    const e = catalog.find(c => c.key === key) || catalog[0];
    if (!e) throw new Error('no data');
    curKey = e.key;
    if (e.kind === 'case') return e.snap;
    const sn = await PVSnapshot.runs.get(e.id);
    if (sn && sn.mcda) return sn;
    curKey = catalog[0].key; return catalog[0].snap;
  }
  const curEntry = () => catalog.find(c => c.key === curKey) || {};
  const fmtDate = (d) => { try { return new Date(d).toLocaleDateString(lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } };
  function toast(msg) { const t = document.createElement('div'); t.className = 'd-toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
  const counts = (cells, key) => cells.reduce((m, c) => { m[c[key]] = (m[c[key]] || 0) + 1; return m; }, {});
  const suitClass = (v) => SUIT.findIndex(([a, b]) => v >= a && v < b);

  // ------------------------------------------------------------ render
  function render() {
    const P = snap.mcda.planverse, c1 = snap.state1.compare, c2 = (snap.state2 || {}).compare || {};
    const s0 = snap.state0, cells = PVSnapshot.cells(snap);
    document.documentElement.lang = lang;
    document.querySelectorAll('.pv-lang button').forEach(b => b.classList.toggle('on', b.dataset.lang === lang));
    renderPicker(); renderSites();
    $('d-open').textContent = L('Open in tool', 'Buka dalam alat');
    $('d-open').href = curEntry().file === 'sample.json' ? 'index.html?site=sample' : 'index.html';
    $('d-print').textContent = L('Print / PDF', 'Cetak / PDF');
    $('d-kicker').textContent = L('Site sustainability dashboard', 'Papan pemuka kelestarian tapak');
    $('d-project').textContent = snap.project;
    const created = new Date(snap.created);
    $('d-meta').innerHTML = `<b>${nf(snap.aoi.area_ha, 1)} ha</b> · ${nf(s0.cells.length)} ${L('cells', 'sel')} @ ${s0.step_m} m · ${L('buffer', 'penampan')} ${nf(s0.buffer_m)} m · ${snap.aoi.centroid.lat.toFixed(4)}°, ${snap.aoi.centroid.lng.toFixed(4)}° · ${L('run', 'dijalankan')} ${created.toLocaleDateString(lang === 'ms' ? 'ms-MY' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;

    // KPIs
    const comp = (P.planning_compliance || 'PASS').toUpperCase();
    const compCls = comp.startsWith('PASS') ? 'pass' : comp.startsWith('FAIL') ? 'fail' : 'cond';
    const overall = P.overall_planverse_score ?? P.predicted_post_development_sustainability;
    const kpi = (k, v, d, color, unit = '') => `<div class="d-card kpi"><div class="blob" style="background:${color}"></div><div class="k">${k}</div><div class="v">${v}<small>${unit}</small></div><div class="d">${d}</div></div>`;
    const delta = (a, b) => { const x = b - a; return `<span class="chip ${x < 0 ? 'bad' : x > 0 ? 'good' : 'neu'}">${x > 0 ? '+' : ''}${nf(x)}</span>`; };
    $('d-kpis').innerHTML = `
      <div class="d-card kpi hero">${gauge(overall)}<div><div class="k">${L('PLANVERSE score', 'Skor PLANVERSE')}</div><div class="v">${nf(overall)}<small>/100</small></div><div class="d">${L('Proposed plan · AHP-weighted MCDA', 'Pelan cadangan · MCDA berpemberat AHP')}</div><div class="status ${compCls}">${compCls === 'pass' ? '✓' : '!'} ${L('Statutory', 'Statutori')}: ${esc(comp)}</div></div></div>
      ${kpi(L('Current site', 'Tapak semasa'), nf(P.current_site_suitability), L('Suitability before development', 'Kesesuaian sebelum pembangunan'), ST.cur)}
      ${kpi(L('Proposed', 'Cadangan'), nf(P.predicted_post_development_sustainability), `${delta(P.current_site_suitability, P.predicted_post_development_sustainability)} ${L('vs current', 'berbanding semasa')}`, ST.dev)}
      ${kpi(L('AI optimized', 'Optimum AI'), nf(P.optimized_sustainability), `${delta(P.predicted_post_development_sustainability, P.optimized_sustainability)} ${L('vs proposed', 'berbanding cadangan')}`, ST.opt)}
      ${kpi(L('AHP consistency', 'Konsistensi AHP'), nf(snap.ahp.cr, 2), snap.ahp.consistent ? L('✓ Consistent (CR ≤ 0.10)', '✓ Konsisten (CR ≤ 0.10)') : L('Not consistent', 'Tidak konsisten'), '#3ea2bc')}
      ${kpi(L('Cells changed', 'Sel berubah'), nf(cells.filter(c => c.cur !== c.dev).length), `${L('of', 'daripada')} ${nf(cells.length)} · ${nf(cells.filter(c => c.cur !== c.dev).length / cells.length * 100, 0)}%`, '#a78bfa')}`;

    // map header + segmented control
    $('t-map').textContent = L('Analysis grid', 'Grid analisis');
    const modes = [['cur', L('Current', 'Semasa')], ['dev', L('Proposed', 'Cadangan')], ['opt', L('AI optimized', 'Optimum AI')], ['s_cur', L('Suitability now', 'Kesesuaian kini')], ['s_dev', L('Suitability proposed', 'Kesesuaian cadangan')], ['s_opt', L('Suitability optimized', 'Kesesuaian optimum')]];
    $('map-seg').innerHTML = modes.map(([k, t]) => `<button role="tab" data-mode="${k}" class="${k === mode ? 'on' : ''}" aria-selected="${k === mode}">${t}</button>`).join('');
    $('map-seg').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { mode = b.dataset.mode; filterClass = null; render(); applyMode(); }));
    $('t-map-sub').textContent = (modes.find(m => m[0] === mode) || [, ''])[1] + ' · ' + (mode.startsWith('s_') ? L('MCDA score per cell (0–1)', 'Skor MCDA setiap sel (0–1)') : L('land cover per 25 m cell — click a class to isolate it', 'litupan tanah setiap sel 25 m — klik kelas untuk mengasingkannya'));
    renderLegend(cells);

    // score journey
    const sc = [[L('Current', 'Semasa'), P.current_site_suitability, ST.cur], [L('Proposed', 'Cadangan'), P.predicted_post_development_sustainability, ST.dev], [L('AI optimized', 'Optimum AI'), P.optimized_sustainability, ST.opt]];
    const drivers = ((P.impact_detail || {}).proposed || {}).drivers || [];
    $('c-journey').innerHTML = `<h3>${L('Score journey', 'Perjalanan skor')}</h3><div class="sub">${nf(P.current_site_suitability)} → ${nf(P.predicted_post_development_sustainability)} → ${nf(P.optimized_sustainability)}</div>
      <div class="journey" role="img" aria-label="${esc(sc.map(s => s[0] + ' ' + s[1]).join(', '))}">${sc.map(([t, v, c]) => `<div class="col" data-tip="${esc(t)} · ${nf(v)}/100"><div class="val">${nf(v)}</div><div class="bar" data-h="${v}" style="background:${c}"></div></div>`).join('')}</div>
      <div class="baseline"></div>
      <div class="journey" style="height:auto;padding:0">${sc.map(([t, , c]) => `<div class="lb"><i style="background:${c}"></i>${esc(t)}</div>`).join('')}</div>
      <h3 style="margin-top:20px">${L('What drives the change', 'Pemacu perubahan')}</h3>
      <ul class="drivers">${drivers.slice(0, 4).map(d => `<li data-tip="${L('Weight', 'Pemberat')} ${nf(d.weight_pct, 1)}%"><span>${esc(d.indicator)}</span><b>${d.delta > 0 ? '+' : ''}${nf(d.delta, Math.abs(d.delta) < 10 ? 1 : 0)} ${esc(d.unit)}</b></li>`).join('')}</ul>`;

    // indicator table (also the table view of the charts)
    const vals = IND.map(([k, en, ms, d]) => {
      const a = c1[k] || {}, b = c2[k] || {};
      return { k, name: L(en, ms), d, unit: a.unit || '', cur: a.before, dev: a.after, opt: b.after ?? a.after, impact: a.impact, w: (snap.ahp.weights_pct || {})[k] };
    });
    $('c-ind').innerHTML = `<h3>${L('Indicators across the three states', 'Penunjuk merentas tiga keadaan')}</h3><div class="sub">${L('Analysis area (site + buffer)', 'Kawasan analisis (tapak + penampan)')}</div>
      <div style="overflow-x:auto"><table class="ind-table"><thead><tr><th>${L('Indicator', 'Penunjuk')}</th><th>${L('Weight', 'Pemberat')}</th><th><span style="color:${ST.cur}">●</span> ${L('Current', 'Semasa')}</th><th><span style="color:${ST.dev}">●</span> ${L('Proposed', 'Cadangan')}</th><th><span style="color:${ST.opt}">●</span> ${L('Optimized', 'Optimum')}</th><th></th><th>Δ</th></tr></thead><tbody>
      ${vals.map(v => {
        const dx = (v.dev ?? 0) - (v.cur ?? 0);
        const cls = v.impact === 'adverse' ? 'bad' : v.impact === 'improvement' || v.impact === 'beneficial' ? 'good' : 'neu';
        return `<tr><td class="n"><b>${esc(v.name)}</b><small>${esc(v.unit)}</small></td><td class="w">${nf(v.w, 1)}%</td><td>${nf(v.cur, v.d)}</td><td>${nf(v.dev, v.d)}</td><td>${nf(v.opt, v.d)}</td><td>${dumbbell(v)}</td><td><span class="chip ${Math.abs(dx) < 1e-9 ? 'neu' : cls}">${dx > 0 ? '+' : ''}${nf(dx, v.d)}</span></td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="note">${L('Δ = proposed − current. Red = adverse for sustainability, green = improvement.', 'Δ = cadangan − semasa. Merah = buruk untuk kelestarian, hijau = penambahbaikan.')}</div>`;

    // composition
    const cc = { cur: counts(cells, 'cur'), dev: counts(cells, 'dev'), opt: counts(cells, 'opt') };
    const order = Object.keys(LC).filter(k => (cc.cur[k] || 0) + (cc.dev[k] || 0) + (cc.opt[k] || 0) > 0);
    const stack = (m, key) => { const tot = cells.length; return `<div class="stack">${order.filter(k => m[k]).map(k => { const p = m[k] / tot * 100; return `<div data-cls="${esc(k)}" data-mode="${key}" class="${filterClass && filterClass !== k ? 'dim' : ''}" style="width:${p}%;background:${LC[k]}" data-tip="${esc(k)} · ${nf(m[k])} ${L('cells', 'sel')} · ${nf(p, 1)}%">${p > 9 ? nf(p, 0) + '%' : ''}</div>`; }).join('')}</div>`; };
    const area = (n) => n * (s0.step_m * s0.step_m) / 1e4;
    const biggest = order.map(k => [k, (cc.dev[k] || 0) - (cc.cur[k] || 0)]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0] || ['', 0];
    $('c-comp').innerHTML = `<h3>${L('Land-cover composition', 'Komposisi litupan tanah')}</h3><div class="sub">${biggest[0] ? `${esc(biggest[0])} ${biggest[1] > 0 ? '+' : ''}${nf(area(biggest[1]), 1)} ha ${L('after development', 'selepas pembangunan')}` : ''}</div>
      <div class="comp">
        <div class="row"><span>${L('Current', 'Semasa')}</span>${stack(cc.cur, 'cur')}</div>
        <div class="row"><span>${L('Proposed', 'Cadangan')}</span>${stack(cc.dev, 'dev')}</div>
        <div class="row"><span>${L('Optimized', 'Optimum')}</span>${stack(cc.opt, 'opt')}</div>
      </div>
      <div class="d-legend">${order.map(k => `<button data-cls="${esc(k)}" class="${filterClass && filterClass !== k ? 'dim' : ''}"><i style="background:${LC[k]}"></i>${esc(k)}</button>`).join('')}</div>
      <div class="note">${L('Click a class to highlight its cells on the map.', 'Klik kelas untuk menyerlahkan selnya pada peta.')}</div>`;
    $('c-comp').querySelectorAll('[data-cls]').forEach(el => el.addEventListener('click', () => {
      if (el.dataset.mode) mode = el.dataset.mode;   // a segment: show that state
      else if (mode.startsWith('s_')) mode = 'dev';  // a legend chip while on a suitability view
      filterClass = filterClass === el.dataset.cls ? null : el.dataset.cls;
      render(); applyMode();
    }));

    // AHP
    const w = Object.entries(snap.ahp.weights_pct).sort((a, b) => b[1] - a[1]);
    const mx = w[0][1];
    $('c-ahp').innerHTML = `<h3>${L('AHP weights', 'Pemberat AHP')}</h3><div class="sub">${esc(snap.ahp.labels[w[0][0]] || w[0][0])} ${L('matters most here', 'paling penting di sini')}</div>
      <div class="wbars">${w.map(([k, v], i) => `<div class="wbar ${i < 3 ? 'top' : ''}" data-tip="${esc(((snap.ahp.reasons || []).find(r => r.label === snap.ahp.labels[k]) || {}).reasoning || (snap.ahp.labels[k] || k))}"><span>${esc(snap.ahp.labels[k] || k)}</span><span class="tr"><i data-w="${v / mx * 100}"></i></span><span class="v">${nf(v, 1)}%</span></div>`).join('')}</div>
      <div class="cr"><div><b>${nf(snap.ahp.cr, 3)}</b>CR</div><div><b>${nf(snap.ahp.lambda_max, 2)}</b>λ<sub>max</sub></div><div><b>${esc((snap.ahp.llm && snap.ahp.llm.engine !== 'offline') ? snap.ahp.llm.model || snap.ahp.llm.engine : L('Rule engine', 'Enjin peraturan'))}</b>${L('Judgement engine', 'Enjin penilaian')}</div></div>`;

    // suitability class mix per state
    const su = snap.mcda.suit || {};
    const mix = (arr) => { const m = [0, 0, 0, 0, 0]; let n = 0; (arr || []).forEach(v => { if (v === null || v === undefined) return; const i = suitClass(v); if (i >= 0) { m[i]++; n++; } }); return { m, n }; };
    const rows = [['current', L('Current', 'Semasa'), 's_cur'], ['developed', L('Proposed', 'Cadangan'), 's_dev'], ['optimized', L('Optimized', 'Optimum'), 's_opt']];
    $('c-suit').innerHTML = `<h3>${L('Suitability mix', 'Campuran kesesuaian')}</h3><div class="sub">${L('Share of cells per MCDA class', 'Peratus sel bagi setiap kelas MCDA')}</div>
      <div class="comp">${rows.map(([k, t, md]) => { const { m, n } = mix(su[k]); return `<div class="row"><span>${t}</span><div class="stack">${m.map((x, i) => x ? `<div data-mode="${md}" style="width:${x / n * 100}%;background:${SUIT[i][2]}" data-tip="${L(SUIT[i][3], SUIT[i][4])} · ${nf(x / n * 100, 1)}%">${x / n > 0.12 ? nf(x / n * 100, 0) + '%' : ''}</div>` : '').join('')}</div></div>`; }).join('')}</div>
      <div class="d-legend">${SUIT.map(s => `<span style="display:inline-flex;gap:6px;align-items:center"><i style="background:${s[2]}"></i>${L(s[3], s[4])}</span>`).join('')}</div>
      <div class="note">${L('Click a bar to show that state on the map.', 'Klik bar untuk memaparkan keadaan itu pada peta.')}</div>`;
    $('c-suit').querySelectorAll('[data-mode]').forEach(el => el.addEventListener('click', () => { mode = el.dataset.mode; filterClass = null; render(); applyMode(); }));

    // contribution
    const ct = Object.entries(snap.mcda.contribution || {}).sort((a, b) => b[1] - a[1]);
    const cmx = ct.length ? ct[0][1] : 1;
    $('c-contrib').innerHTML = `<h3>${L('Score contribution', 'Sumbangan skor')}</h3><div class="sub">${L('Weighted points each indicator adds', 'Mata berpemberat setiap penunjuk')}</div>
      <div class="wbars">${ct.map(([k, v]) => `<div class="wbar" data-tip="${esc(snap.ahp.labels[k] || k)} · ${nf(v * 100, 1)} ${L('points', 'mata')}"><span>${esc(snap.ahp.labels[k] || k)}</span><span class="tr"><i data-w="${v / cmx * 100}" style="background:#3ea2bc"></i></span><span class="v">${nf(v * 100, 1)}</span></div>`).join('')}</div>
      <div class="note">${L('Contribution to the current-site score (0–100).', 'Sumbangan kepada skor tapak semasa (0–100).')}</div>`;

    // recommendations
    const recs = (snap.state2 || {}).recommendations || [];
    $('c-recs').innerHTML = `<h3>${L('AI recommendations', 'Cadangan AI')}</h3><div class="sub">${L(`${recs.length} measures behind the optimized scenario`, `${recs.length} langkah di sebalik senario optimum`)}</div>
      <div class="d-recs">${recs.map(r => `<div class="d-rec ${esc(r.severity)}"><b>${esc(r.indicator)}</b> <span class="chip ${r.severity === 'high' ? 'bad' : 'neu'}">${esc((r.severity || '').toUpperCase())}</span><ul>${(r.measures || []).map(m => `<li>${esc(m)}</li>`).join('')}</ul><div class="eff">→ ${esc(r.effect || '')}</div></div>`).join('') || `<div class="empty">—</div>`}</div>`;

    // why
    const ex = snap.explain || {};
    $('c-why').innerHTML = `<h3>${L('Why this score', 'Mengapa skor ini')}</h3><div class="sub">${L('Explainable AI summary', 'Ringkasan AI boleh dijelaskan')}</div>
      <div class="why">${esc(ex.why_score || '')}</div>
      <p class="note" style="font-size:13px">${esc(ex.context || '')}</p>
      <ul class="drivers">${(ex.top_issues || []).slice(0, 3).map(t => `<li><span>${esc(t)}</span><b></b></li>`).join('')}</ul>`;

    // NBS
    const nb = snap.nbs;
    $('c-nbs').innerHTML = nb ? `<h3>${L('Nature-based solutions', 'Penyelesaian berasaskan alam')}</h3><div class="sub">${L('Native tree planting on open & bare cells', 'Penanaman pokok asli pada sel terbuka & tanah lapang')}</div>
      <div class="cr"><div><b>${nf(nb.carbon.total_trees)}</b>${L('trees', 'pokok')}</div><div><b>${nf(nb.carbon.total_carbon_t, 1)} t</b>${L('carbon stored', 'karbon disimpan')}</div><div><b>${nf(nb.zones.effective_plantable_ha, 2)} ha</b>${L('plantable', 'boleh ditanam')}</div><div><b>${nf(nb.zones.reserved_green_ha, 1)} ha</b>${L('green reserve', 'rizab hijau')}</div></div>
      <table class="d-sources" style="margin-top:12px"><tbody>${(nb.carbon.per_species || []).slice(0, 5).map(sp => `<tr><td><i style="font-family:var(--pv-font-serif)">${esc(sp.scientific_name)}</i><br><small style="color:var(--text-3)">${esc(sp.common_name)} · ${esc(sp.size_class)}</small></td><td class="v">${nf(sp.count)} ${L('trees', 'pokok')}</td><td style="text-align:right;color:var(--text-3);white-space:nowrap">${nf(sp.carbon_t_total, 2)} t C</td></tr>`).join('')}</tbody></table>`
      : `<h3>${L('Nature-based solutions', 'Penyelesaian berasaskan alam')}</h3><div class="empty">${L('Run step 8 (NBS) in the tool to add planting and carbon results.', 'Jalankan langkah 8 (NBS) dalam alat untuk menambah hasil penanaman dan karbon.')}</div>`;

    // data sources
    const ds = snap.discovery || [];
    const used = Object.values(s0.data_sources || {});
    $('c-data').innerHTML = `<h3>${L('Data sources', 'Sumber data')}</h3><div class="sub">${L('Live datasets ranked by suitability for this site, and the sources used', 'Set data langsung disusun ikut kesesuaian untuk tapak ini, dan sumber yang digunakan')}</div>
      <div class="d-grid" style="gap:24px"><div class="span-6"><table class="d-sources"><tbody>${ds.map(d => `<tr><td>${esc(d.name)}<br><small style="color:var(--text-3)">${esc(d.provider)} · ${esc(d.resolution)}</small></td><td class="s"><i style="width:${Math.max(3, d.score || 0)}%"></i></td><td class="v">${nf(d.score, 0)}</td></tr>`).join('')}</tbody></table></div>
      <div class="span-6"><table class="d-sources"><tbody>${used.filter(u => u && u.name).map(u => `<tr><td>${esc(u.name)}</td><td style="text-align:right;color:var(--text-3);white-space:nowrap">${esc(u.resolution || '')}</td><td class="v">${u.live ? '<span class="chip good">LIVE</span>' : ''}</td></tr>`).join('')}</tbody></table></div></div>`;

    $('d-foot').innerHTML = `PLANVERSE AI · ${L('Built on the ArcGIS Maps SDK for JavaScript and ArcGIS Living Atlas', 'Dibina atas ArcGIS Maps SDK for JavaScript dan ArcGIS Living Atlas')}<br>Esri · Impact Observatory · Microsoft · WorldPop · © OpenStreetMap · ECMWF ERA5 · NASA LP DAAC`;

    requestAnimationFrame(() => {
      document.querySelectorAll('.wbar .tr i').forEach(i => { i.style.width = i.dataset.w + '%'; });
      document.querySelectorAll('.journey .bar').forEach(b => { b.style.height = (b.dataset.h * 0.78) + '%'; });
    });
  }

  function gauge(v) {
    const r = 46, c = 2 * Math.PI * r, f = Math.max(0, Math.min(100, v || 0)) / 100;
    const col = v >= 75 ? '#16a34a' : v >= 62 ? '#84cc16' : v >= 48 ? '#eab308' : v >= 34 ? '#f97316' : '#dc2626';
    return `<svg class="gauge" viewBox="0 0 112 112" role="img" aria-label="${nf(v)} / 100"><circle cx="56" cy="56" r="${r}" fill="none" stroke="rgba(168,219,230,.15)" stroke-width="10"/><circle cx="56" cy="56" r="${r}" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c * f} ${c}" transform="rotate(-90 56 56)"/><text x="56" y="62" text-anchor="middle" fill="#fff" font-family="Space Grotesk" font-weight="700" font-size="20">${nf(v)}</text></svg>`;
  }
  function dumbbell(v) {
    const xs = [v.cur, v.dev, v.opt].filter(x => x !== null && x !== undefined && isFinite(x));
    if (!xs.length) return '';
    let lo = Math.min(...xs), hi = Math.max(...xs);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const X = (x) => 8 + (x - lo) / (hi - lo) * 164;
    const pt = (x, c, t) => (x === null || x === undefined ? '' : `<circle cx="${X(x)}" cy="11" r="5.5" fill="${c}" stroke="#fff" stroke-width="2"><title>${t}: ${nf(x, v.d)}</title></circle>`);
    return `<svg class="dumb" viewBox="0 0 180 22" aria-hidden="true"><line x1="${X(Math.min(...xs))}" x2="${X(Math.max(...xs))}" y1="11" y2="11" stroke="#d9d5ca" stroke-width="2"/>${pt(v.cur, ST.cur, L('Current', 'Semasa'))}${pt(v.opt, ST.opt, L('Optimized', 'Optimum'))}${pt(v.dev, ST.dev, L('Proposed', 'Cadangan'))}</svg>`;
  }
  function renderLegend(cells) {
    const el = $('map-legend');
    if (mode.startsWith('s_')) {
      el.innerHTML = SUIT.map(s => `<span style="display:inline-flex;gap:6px;align-items:center;padding:3px 6px"><i style="background:${s[2]}"></i>${L(s[3], s[4])} (${s[0].toFixed(2)}–${Math.min(1, s[1]).toFixed(2)})</span>`).join('');
      return;
    }
    const m = counts(cells, mode);
    el.innerHTML = Object.keys(LC).filter(k => m[k]).map(k => `<button data-cls="${esc(k)}" class="${filterClass && filterClass !== k ? 'dim' : ''}" aria-pressed="${filterClass === k}"><i style="background:${LC[k]}"></i>${esc(k)} · ${nf(m[k])}</button>`).join('');
    el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { filterClass = filterClass === b.dataset.cls ? null : b.dataset.cls; render(); applyMode(); }));
  }

  // ------------------------------------------------------------ site picker + all sites
  function optLabel(c) { const m = c.meta || {}; return `${c.title || m.project || 'Run'} · ${m.s1 ?? '—'}/100${c.kind === 'run' ? ' · ' + fmtDate(m.created) : ''}`; }
  function renderPicker() {
    $('d-pick-lbl').textContent = L('Site', 'Tapak');
    $('d-import').textContent = L('Import', 'Import'); $('d-export').textContent = L('Export', 'Eksport'); $('d-del').textContent = L('Remove', 'Buang');
    $('d-import').title = L('Import a run (.json)', 'Import analisis (.json)'); $('d-export').title = L('Download this run as .json', 'Muat turun analisis ini (.json)');
    const grp = (kind, label) => { const items = catalog.filter(c => c.kind === kind); return items.length ? `<optgroup label="${esc(label)}">${items.map(c => `<option value="${esc(c.key)}"${c.key === curKey ? ' selected' : ''}>${esc(optLabel(c))}</option>`).join('')}</optgroup>` : ''; };
    $('d-run').innerHTML = grp('case', L('Case studies', 'Kajian kes')) + grp('run', L('My runs (this browser)', 'Analisis saya (pelayar ini)'));
    $('d-del').hidden = curEntry().kind !== 'run';
  }
  function renderSites() {
    const el = $('c-sites'); if (!el) return;
    const n = catalog.length, mine = catalog.filter(c => c.kind === 'run').length;
    el.innerHTML = `<h3>${L('All sites', 'Semua tapak')}</h3><div class="sub">${L(`${n} site${n === 1 ? '' : 's'} analysed — click one to open it here`, `${n} tapak dianalisis — klik untuk membukanya di sini`)}</div>
      <div class="sites-wrap"><div style="overflow-x:auto"><table class="sites-table"><thead><tr><th>${L('Site', 'Tapak')}</th><th>${L('Area', 'Luas')}</th><th style="text-align:right">${L('Current', 'Semasa')}</th><th style="text-align:right">${L('Proposed', 'Cadangan')}</th><th style="text-align:right">${L('AI optimized', 'Optimum AI')}</th><th>${L('Statutory', 'Statutori')}</th></tr></thead><tbody>
      ${catalog.map(c => { const m = c.meta || {}; return `<tr data-key="${esc(c.key)}" class="${c.key === curKey ? 'on' : ''}"><td><b>${esc(c.title || m.project)}</b><span class="src-tag ${c.kind === 'run' ? 'mine' : ''}">${c.kind === 'run' ? L('MY RUN', 'SAYA') : L('CASE STUDY', 'KAJIAN KES')}</span><small>${m.lat != null ? (+m.lat).toFixed(4) + '°, ' + (+m.lng).toFixed(4) + '°' : ''}${m.type ? ' · ' + esc(m.type) : ''}${m.units ? ' · ' + nf(m.units) + ' ' + L('units', 'unit') : ''} · ${fmtDate(m.created)}</small></td><td class="num" style="text-align:left">${nf(m.area_ha, 1)} ha</td><td class="num">${m.s0 ?? '—'}</td><td class="num"><b>${m.s1 ?? '—'}</b></td><td class="num">${m.s2 ?? '—'}</td><td>${esc(m.compliance || '—')}</td></tr>`; }).join('')}
      </tbody></table></div><div class="sites-map" id="sites-map"></div></div>
      <div class="note">${L(`Case studies are shared with every visitor. “My run” entries (${mine}) are kept in this browser only — use Export to share one, or Import to open a run someone sent you.`, `Kajian kes dikongsi dengan semua pengunjung. Entri “Saya” (${mine}) disimpan dalam pelayar ini sahaja — guna Eksport untuk berkongsi, atau Import untuk membuka analisis yang dihantar kepada anda.`)}</div>`;
    el.querySelectorAll('tr[data-key]').forEach(tr => tr.addEventListener('click', () => choose(tr.dataset.key)));
    drawSitesMap();
  }
  let sitesView = null, sitesLayer = null;
  async function drawSitesMap() {
    if (!M) return;
    const box = $('sites-map'); if (!box) return;
    if (sitesView) { sitesView.container = null; sitesView.destroy(); sitesView = null; }
    sitesLayer = new M.GraphicsLayer();
    const pts = catalog.filter(c => c.meta && c.meta.lat != null);
    pts.forEach(c => sitesLayer.add(new M.Graphic({ geometry: { type: 'point', longitude: +c.meta.lng, latitude: +c.meta.lat }, attributes: { key: c.key },
      symbol: { type: 'simple-marker', size: c.key === curKey ? 16 : 11, color: c.kind === 'run' ? [244, 114, 48, 1] : [31, 134, 163, 1], outline: { color: [255, 255, 255, 1], width: 2 } } })));
    sitesView = new M.MapView({ container: box, map: new M.Map({ basemap: new M.Basemap({ baseLayers: [new M.TileLayer({ url: AGS + 'Canvas/World_Light_Gray_Base/MapServer' })] }), layers: [sitesLayer] }), ui: { components: ['zoom'] }, constraints: { snapToZoom: false } });
    await sitesView.when();
    if (pts.length === 1) sitesView.goTo({ center: [+pts[0].meta.lng, +pts[0].meta.lat], zoom: 11 }, { animate: false }).catch(() => {});
    else if (pts.length) { const xs = pts.map(c => +c.meta.lng), ys = pts.map(c => +c.meta.lat), pad = Math.max(0.15, (Math.max(...xs) - Math.min(...xs)) * 0.25, (Math.max(...ys) - Math.min(...ys)) * 0.25); sitesView.goTo(new M.Extent({ xmin: Math.min(...xs) - pad, ymin: Math.min(...ys) - pad, xmax: Math.max(...xs) + pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }), { animate: false }).catch(() => {}); }
    sitesView.on('click', async (e) => { const h = await sitesView.hitTest(e); const g = h.results.find(x => x.graphic && x.graphic.layer === sitesLayer); if (g) choose(g.graphic.attributes.key); });
  }
  async function choose(key) {
    if (key === curKey) return;
    snap = await load(key);
    const u = new URL(location.href); u.searchParams.delete('src'); u.searchParams.delete('run'); u.searchParams.delete('case');
    const e = curEntry(); if (e.kind === 'run') u.searchParams.set('run', e.id); else if (e.file !== 'sample.json') u.searchParams.set('case', e.file);
    history.replaceState(null, '', u);
    filterClass = null;
    render(); if (view) buildLayers();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ------------------------------------------------------------ map
  function amd(names) { return new Promise((res, rej) => window.require(names.map(n => 'esri/' + n), (...m) => res(m), rej)); }
  async function initMap() {
    const [Map, MapView, Basemap, TileLayer, FeatureLayer, GraphicsLayer, Graphic, Extent, BasemapToggle] = await amd(['Map', 'views/MapView', 'Basemap', 'layers/TileLayer', 'layers/FeatureLayer', 'layers/GraphicsLayer', 'Graphic', 'geometry/Extent', 'widgets/BasemapToggle']);
    M = { Map, MapView, Basemap, TileLayer, FeatureLayer, GraphicsLayer, Graphic, Extent };
    const gray = new Basemap({ title: 'Light gray', baseLayers: [new TileLayer({ url: AGS + 'Canvas/World_Light_Gray_Base/MapServer' })], thumbnailUrl: 'https://www.arcgis.com/sharing/rest/content/items/8b3d38c0819547faa83f7b7aca80bd76/info/thumbnail/thumbnail.jpeg' });
    const img = new Basemap({ title: 'Imagery', baseLayers: [new TileLayer({ url: AGS + 'World_Imagery/MapServer' })], thumbnailUrl: 'https://www.arcgis.com/sharing/rest/content/items/10df2279f9684e4a9f6a7f08febac2a9/info/thumbnail/thumbnail1584118328864.jpeg' });
    aoiLayer = new GraphicsLayer();
    map = new Map({ basemap: gray, layers: [aoiLayer] });
    view = new MapView({ container: 'd-map', map, constraints: { snapToZoom: false }, popup: { dockEnabled: true, dockOptions: { position: 'bottom-right', breakpoint: false } } });
    view.ui.add(new BasemapToggle({ view, nextBasemap: img }), 'bottom-left');
    await view.when();
    buildLayers();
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
  function buildLayers() {
    if (cellsLayer) { map.remove(cellsLayer); cellsLayer.destroy(); }
    aoiLayer.removeAll();
    const cells = PVSnapshot.cells(snap), step = gridSpacing(cells, snap.state0.step_m || 25);
    cellsLayer = new M.FeatureLayer({
      source: cells.map((c, i) => new M.Graphic({
        geometry: { type: 'polygon', rings: [cellRing(c.lat, c.lng, step)], spatialReference: { wkid: 4326 } },
        attributes: { oid: i + 1, cur: c.cur, dev: c.dev, opt: c.opt, s_cur: c.s.current ?? null, s_dev: c.s.developed ?? null, s_opt: c.s.optimized ?? null, elev: c.elev, slope: c.slope, transit: c.transit },
      })),
      objectIdField: 'oid', geometryType: 'polygon', spatialReference: { wkid: 4326 }, opacity: 0.9, outFields: ['*'],
      fields: [{ name: 'oid', type: 'oid' }, { name: 'cur', type: 'string' }, { name: 'dev', type: 'string' }, { name: 'opt', type: 'string' }, { name: 's_cur', type: 'double' }, { name: 's_dev', type: 'double' }, { name: 's_opt', type: 'double' }, { name: 'elev', type: 'double' }, { name: 'slope', type: 'double' }, { name: 'transit', type: 'double' }],
      popupTemplate: {
        title: L('Cell {oid}', 'Sel {oid}'),
        content: [{ type: 'fields', fieldInfos: [
          { fieldName: 'cur', label: L('Current', 'Semasa') }, { fieldName: 'dev', label: L('Proposed', 'Cadangan') }, { fieldName: 'opt', label: L('AI optimized', 'Optimum AI') },
          { fieldName: 's_cur', label: L('Suitability now', 'Kesesuaian kini'), format: { places: 2 } }, { fieldName: 's_dev', label: L('Suitability proposed', 'Kesesuaian cadangan'), format: { places: 2 } }, { fieldName: 's_opt', label: L('Suitability optimized', 'Kesesuaian optimum'), format: { places: 2 } },
          { fieldName: 'elev', label: L('Elevation (m)', 'Ketinggian (m)'), format: { places: 0 } }, { fieldName: 'slope', label: L('Slope (%)', 'Cerun (%)'), format: { places: 1 } }, { fieldName: 'transit', label: L('To transit (m)', 'Ke transit (m)'), format: { places: 0, digitSeparator: true } },
        ] }],
      },
    });
    map.add(cellsLayer, 0);
    aoiLayer.add(new M.Graphic({ geometry: { type: 'polygon', rings: snap.aoi.rings.map(r => r.map(p => [p.lng, p.lat])), spatialReference: { wkid: 4326 } }, symbol: { type: 'simple-fill', color: [0, 0, 0, 0], outline: { color: [11, 37, 48, 1], width: 2.2 } } }));
    view.whenLayerView(cellsLayer).then(l => { lv = l; applyMode(); });
    const [w, s, e, n] = snap.aoi.bbox;
    view.goTo(new M.Extent({ xmin: w, ymin: s, xmax: e, ymax: n, spatialReference: { wkid: 4326 } }).expand(1.25), { duration: 0 }).catch(() => {});
  }
  function applyMode() {
    if (!cellsLayer) return;
    const noLine = { width: 0, color: [0, 0, 0, 0] };
    cellsLayer.renderer = mode.startsWith('s_')
      ? { type: 'class-breaks', field: mode, defaultSymbol: { type: 'simple-fill', color: [200, 200, 200, 0.5], outline: noLine }, classBreakInfos: SUIT.map(([a, b, c, en, ms]) => ({ minValue: a, maxValue: b, label: L(en, ms), symbol: { type: 'simple-fill', color: c, outline: noLine } })) }
      : { type: 'unique-value', field: mode, uniqueValueInfos: Object.entries(LC).map(([k, c]) => ({ value: k, label: k, symbol: { type: 'simple-fill', color: c, outline: noLine } })) };
    if (lv) {
      lv.featureEffect = filterClass && !mode.startsWith('s_')
        ? { filter: { where: `${mode} = '${filterClass.replace(/'/g, "''")}'` }, excludedEffect: 'grayscale(100%) opacity(18%)', includedEffect: 'drop-shadow(0px, 0px, 2px #0b2530)' }
        : null;
    }
  }

  // ------------------------------------------------------------ interactions
  function wire() {
    document.querySelectorAll('.pv-lang button').forEach(b => b.addEventListener('click', () => {
      lang = b.dataset.lang;
      try { localStorage.setItem('pv_lang', lang); } catch (e) {}
      render(); if (cellsLayer) buildLayers();
    }));
    $('d-run').addEventListener('change', (e) => choose(e.target.value));
    $('d-import').addEventListener('click', () => $('d-file').click());
    $('d-file').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        const sn = JSON.parse(await f.text());
        if (!sn || !sn.mcda || !sn.state0 || !Array.isArray(sn.state0.cells)) throw new Error(L('not a PLANVERSE run file', 'bukan fail analisis PLANVERSE'));
        const id = await PVSnapshot.runs.put(sn);
        await buildCatalog(); curKey = null; await choose('run:' + id);
        toast(L('Imported: ', 'Diimport: ') + sn.project);
      } catch (err) { alert(L('Could not import: ', 'Gagal import: ') + err.message); }
    });
    $('d-export').addEventListener('click', () => {
      const name = String(snap.project || 'planverse-run').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'planverse-run';
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(snap)], { type: 'application/json' })); a.download = name + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    $('d-del').addEventListener('click', async () => {
      const e = curEntry(); if (e.kind !== 'run') return;
      if (!confirm(L('Remove this run from this browser?', 'Buang analisis ini daripada pelayar ini?') + '\n' + e.title)) return;
      await PVSnapshot.runs.remove(e.id);
      try { const last = PVSnapshot.load(); if (last && PVSnapshot.runId(last) === e.id) localStorage.removeItem(PVSnapshot.KEY); } catch (er) {}
      await buildCatalog(); curKey = null; await choose(catalog[0].key);
    });
    $('d-print').addEventListener('click', () => window.print());
    const tip = $('pv-tip');
    document.addEventListener('pointermove', (e) => {
      const t = e.target.closest('[data-tip]');
      if (!t) { tip.classList.remove('on'); return; }
      tip.textContent = t.dataset.tip;
      tip.style.left = Math.min(innerWidth - 290, e.clientX + 14) + 'px';
      tip.style.top = (e.clientY + 16) + 'px';
      tip.classList.add('on');
    });
  }

  async function boot() {
    await buildCatalog();
    const q = new URLSearchParams(location.search);
    let key = catalog[0] && catalog[0].key;
    if (q.get('run') && catalog.some(c => c.key === 'run:' + q.get('run'))) key = 'run:' + q.get('run');
    else if (q.get('case') && catalog.some(c => c.key === 'case:' + q.get('case'))) key = 'case:' + q.get('case');
    else if (q.get('src') === 'last') { const mine = catalog.filter(c => c.kind === 'run'); if (mine.length) key = mine[0].key; }
    snap = await load(key);
    wire();
    render();
    try { await initMap(); drawSitesMap(); } catch (e) { console.error('[dashboard map]', e); $('d-map').innerHTML = `<div class="empty">Map could not load: ${esc(e.message)}</div>`; }
  }
  window.PVDash = { get view() { return view; }, get layer() { return cellsLayer; }, get layerView() { return lv; } };
  boot().catch(e => { console.error(e); $('d-project').textContent = 'Could not load data: ' + e.message; });
})();
