const App = (() => {
  const STEPS = ['draw', 'discover', 'understand', 'define', 'predict', 'weigh', 'score', 'optimize', 'nbs'];
  const state = {
    aoi: null,
    projectId: null,
    discovery: null,
    state0: null,
    state1: null,
    constraints: null,
    ahp: null,
    state2: null,
    mcda: null,
    explain: null,
    nbs: null,
    dev: null,
    user: { population_density: null, per_capita_emissions: 1.0, constraints: { kagumn: 'no', prohibited_zoning: 'no', statutory_reserve: 'no', esa: 'no' } },
    step: 'draw',
    done: new Set(),
    busy: false,
    acquisitionLog: [],
  };

  function defaultDev() {
    const ha = state.aoi ? state.aoi.area_ha : 50;
    return {
      project_type: 'Residential',
      housing_units: Math.max(50, Math.round(ha * 25)),
      occupancy_rate: 3.2,
      building_coverage_pct: 25,
      road_coverage_pct: 15,
      parking_coverage_pct: 10,
      green_area_pct: 15,
      energy_kwh_unit_yr: 3500,
      emission_factor: 0.45,
      traffic_level: 'MODERATE',
      stormwater_measures: [],
      access_improvements: true,
      preserve_vegetation: false,
    };
  }

  async function overlay(fn, title, sub) {
    UI.overlay(true, title, sub);
    await new Promise(r => setTimeout(r, 60));
    try { await fn(); } finally { UI.overlay(false); }
  }

  function gotoStep(step) {
    if (!STEPS.includes(step)) return;
    state.step = step;
    UI.stepActive(step);
    const prog = document.getElementById('step-progress');
    if (prog) prog.style.width = (Math.min(8, STEPS.indexOf(step) + 1) / 8 * 100) + '%';
    UI.sidebarDraw(state.aoi, step);
    renderPanel();
  }

  function renderPanel() {
    switch (state.step) {
      case 'draw': UI.drawPanel(state.aoi); break;
      case 'discover': state.discovery ? UI.discoverPanel(state.discovery) : UI.drawPanel(state.aoi); break;
      case 'understand': state.state0 ? UI.understandPanel(state.state0, state.user) : UI.drawPanel(state.aoi); break;
      case 'define': state.state0 ? (UI.definePanel(state.dev || defaultDev(), state.state0), llmInitUI()) : UI.drawPanel(state.aoi); break;
      case 'predict': state.state1 ? UI.predictPanel(state.state1.compare, state.state1) : UI.definePanel(state.dev || defaultDev(), state.state0); break;
      case 'weigh': state.ahp ? UI.weighPanel(state.ahp) : UI.definePanel(state.dev || defaultDev(), state.state0); break;
      case 'score':
      case 'optimize':
        if (state.mcda && state.explain && state.state2) UI.scorePanel(state.mcda, state.constraints, state.explain, state.state2, state.state0, state.state1);
        else if (state.ahp) UI.weighPanel(state.ahp);
        else UI.definePanel(state.dev || defaultDev(), state.state0);
        break;
      case 'nbs':
        if (state.nbs) UI.nbsPanel(state.nbs);
        else if (state.state2) UI.scorePanel(state.mcda, state.constraints, state.explain, state.state2, state.state0, state.state1);
        break;
    }
  }

  function onAoiChange(aoi) {
    state.aoi = aoi;
    state.discovery = state.state0 = state.state1 = state.constraints = null;
    state.ahp = state.state2 = state.mcda = state.explain = null;
    state.done = new Set(['draw']);
    state.step = 'draw';
    UI.aoiStats(aoi);
    UI.scoreBadge(null);
    UI.stepActive('draw');
    UI.sidebarDraw(aoi, 'draw');
    UI.drawPanel(aoi);
    document.getElementById('btn-run').disabled = !aoi;
    readUserInputs();
    PVMap.setLandCover([]);
    PVMap.setDeveloped([]);
    PVMap.setOptimized([]);
    PVMap.setSuitability(null);
    PVMap.setConstraints([]);
  }

  async function acquire(showPipeline = true) {
    if (!state.aoi) return;
    readUserInputs();
    if (showPipeline) {
      UI.overlayAcquire(true, []);
      const startTime = Date.now();
      const elapsedTimer = setInterval(() => {
        UI.updateOverlayTimer(Math.floor((Date.now() - startTime) / 1000));
      }, 1000);
      const stageTimer = setInterval(() => {
        const done = state.acquisitionLog.map(l => l.stage);
        UI.pipelineRender([...new Set(done)].slice(0, 5));
      }, 250);
      try {
        const res = await API.call('acquire', {
          aoi: state.aoi, user: state.user, project_id: state.projectId,
          // live progress from the in-browser pipeline
          onLog: (e, log) => {
            state.acquisitionLog = log.filter(l => l.status !== 'running');
            if (e.status !== 'running') UI.overlaySub && UI.overlaySub(e.msg);
          },
        });
        applyAcquired(res);
      } finally {
        clearInterval(stageTimer);
        clearInterval(elapsedTimer);
        UI.overlay(false);
      }
    } else {
      const res = await API.call('acquire', { aoi: state.aoi, user: state.user, project_id: state.projectId });
      applyAcquired(res);
    }
  }

  function applyAcquired(res) {
    state.acquisitionLog = res.acquisition_log || [];
    state.discovery = res.discovery;
    state.state0 = res.state0;
    state.constraints = res.constraints;

    if (!state.state0 || !Array.isArray(state.state0.cells) || state.state0.cells.length === 0) {
      const errMsg = (state.state0 && state.state0.error) ? state.state0.error : 'Acquisition returned no cell data';
      console.error('[applyAcquired] No cells:', errMsg, 'state0:', state.state0);
      throw new Error('Data acquisition failed: ' + errMsg);
    }

    console.log('[applyAcquired] cells:', state.state0.cells.length, 'step_m:', state.state0.step_m);
    state.done = new Set(['draw', 'discover', 'understand']);
    state.dev = defaultDev();
    PVMap.setLandCover(
      state.state0.cells,
      state.state0.step_m,
      state.state0.buffer_cells || [],
      state.state0.buffer_step_m || 100
    );
    // No separate context ring - buffer is used for all context
    PVMap.setAnalysisBuffer(state.state0.buffer_m || state.user.buffer_m || 0);
    PVMap.setConstraints(state.constraints ? state.constraints.layers : []);
    PVMap.setState('current');
    PVMap.setMode('landcover');
    UI.sidebarIndicators(state.state0);
    UI.scoreBadge(null);
  }

  async function runAnalysis() {
    if (!state.aoi || state.busy) return;
    state.busy = true;
    const btn = document.getElementById('btn-run');
    btn.disabled = true;
    try {
      await overlay(async () => {
        const created = await API.call('projects/create', { aoi: state.aoi, name: document.getElementById('project-name').value || 'Untitled Project' });
        state.projectId = created.project_id;
        state.aoi = created.aoi;
      }, 'SAVING PROJECT', 'Registering AOI geometry…');

      await acquire(true);
      if (!state.state0) throw new Error('Acquisition failed');
      markStepsDone(['draw', 'discover', 'understand']);
      gotoStep('discover');
      setTimeout(() => gotoStep('understand'), 1400);
    } catch (e) {
      alert('Analysis error: ' + e.message);
    } finally {
      state.busy = false;
      btn.disabled = !state.aoi;
      PVMap.fitAoi();
    }
  }

  async function savePopulation() {
    const el = document.getElementById('ui-population');
    if (el && parseFloat(el.value) > 0) {
      state.user.population_density = parseFloat(el.value);
    }
    const pc = document.getElementById('ui-pc');
    if (pc && parseFloat(pc.value) > 0) {
      state.user.per_capita_emissions = parseFloat(pc.value);
    }
    if (state.busy) return;
    state.busy = true;
    try {
      await overlay(async () => {
        await acquire(false);
        markStepsDone(['draw', 'discover', 'understand']);
        gotoStep('understand');
      }, 'UPDATING STATE 0', 'Recomputing with your observed population input (cached data — fast)…');
    } catch (e) {
      alert('Update error: ' + e.message);
    } finally {
      state.busy = false;
    }
  }

  async function predict() {
    if (!state.state0 || state.busy) return;
    state.busy = true;
    try {
      readUserInputs();
      if (!state.user.population_density && (state.state0.requires_user_input || []).includes('population')) {
        alert('Please provide the existing population density (user observation) before predicting.');
        gotoStep('understand');
        return;
      }
      await overlay(async () => {
        state.state1 = await API.call('predict', {
          aoi: state.aoi, state0: state.state0, dev: state.dev, user: state.user,
          seed: 1, project_id: state.projectId,
        });
        if (state.state1.state0) state.state0 = state.state1.state0;
        if (state.state1.compare && state.state1.compare.traffic) {
          const tr = state.state1.compare.traffic;
          if (state.state0.indicators && state.state0.indicators.traffic) {
            state.state0.indicators.traffic.value = tr.before_aoi;
            state.state0.indicators.traffic.score = 'Expert: ' + (state.dev.traffic_level || 'MODERATE');
            state.state0.indicators.traffic.source = 'Expert assessment (' + (state.dev.traffic_level || 'MODERATE') + ') — Define step';
            state.state0.indicators.traffic.live = true;
          }
          PVMap.setTraffic(tr.before_aoi, tr.after_aoi);
        }
      }, 'PREDICTING IMPACT', 'Recalculating population, vegetation, imperviousness, UHI, runoff, carbon, congestion and accessibility from real STATE 0…');
      state.done.add('define');
      state.done.add('predict');
      PVMap.setDeveloped(state.state1.developed_cells);
      gotoStep('predict');
      markStepsDone(['define', 'predict']);
    } catch (e) {
      alert('Prediction error: ' + e.message);
    } finally {
      state.busy = false;
    }
  }

  async function weigh() {
    if (!state.state1 || state.busy) return;
    state.busy = true;
    try {
      await overlay(async () => {
        state.ahp = await API.call('ahp', {
          context: {
            project_type: state.dev.project_type,
            state0_indicators: state.state0.indicators,
            compare: state.state1.compare,
            site: state.state0.site,
            food_loss_ha: state.state1.food_loss_ha,
            scale_factor: 1.0,
            surrounding: state.state0.context || null,
          },
          project_id: state.projectId,
        });
      }, 'AI WEIGHING', 'Context-aware pairwise comparison (Saaty 1–9) → AHP validation (CR ≤ 0.10)…');
      state.done.add('weigh');
      gotoStep('weigh');
      markStepsDone(['weigh']);
    } catch (e) {
      alert('AHP error: ' + e.message);
    } finally {
      state.busy = false;
    }
  }

  async function scoreAndOptimize() {
    if (!state.ahp || state.busy) return;
    state.busy = true;
    try {
      await overlay(async () => {
        state.state2 = await API.call('optimize', {
          aoi: state.aoi, state0: state.state0, compare: state.state1.compare, dev: state.dev, seed: 1, state1: state.state1,
          project_id: state.projectId,
        });
      }, 'OPTIMIZING — STATE 2', 'Mapping weaknesses to mitigations and re-running impact prediction…');

      await overlay(async () => {
        state.mcda = await API.call('mcda', {
          state0: state.state0,
          dev_cells: state.state1.developed_cells,
          opt_cells: state.state2.optimized_cells,
          constraints: state.constraints,
          weights_pct: state.ahp.weights_pct,
          seed: 1,
          compare1: state.state1.compare,
          compare2: state.state2.compare,
          project_id: state.projectId,
        });
        state.explain = await API.call('explain', {
          ahp: state.ahp,
          compare: state.state1.compare,
          mcda: state.mcda,
          constraints: state.constraints,
          state0_indicators: state.state0.indicators,
        });
      }, 'SCORING — Spatial MCDA', 'Combining standardized indicators with AI weights · suitability surface · WHY THIS SCORE…');

      state.done.add('score');
      state.done.add('optimize');
      PVMap.setOptimized(state.state2.optimized_cells);
      PVMap.setSuitability(state.mcda.grid);
      UI.scoreBadge(state.mcda);
      gotoStep('score');
      markStepsDone(['score', 'optimize']);
      gotoStep('optimize');
      saveSnapshot();
    } catch (e) {
      alert('Scoring error: ' + e.message);
    } finally {
      state.busy = false;
    }
  }

  async function simulateNbs() {
    if (!state.state0 || !state.state2 || state.busy) return;
    state.busy = true;
    try {
      await overlay(async () => {
        const gp = document.getElementById('ui-green-pct');
        const greenReservePct = gp && parseFloat(gp.value) > 0 ? parseFloat(gp.value) : 15;
        state.nbs = await API.call('nbs', {
          state0: state.state0,
          dev: { ...state.dev, green_reserve_pct: greenReservePct },
          constraints: state.constraints,
          project_id: state.projectId,
        });
      }, 'NBS SIMULATION', 'Calculating tree species, carbon storage potential for reserved green area…');
      state.done.add('nbs');
      gotoStep('nbs');
      saveSnapshot();
      markStepsDone(['nbs']);
    } catch (e) {
      alert('NBS simulation error: ' + e.message);
    } finally {
      state.busy = false;
    }
  }

  /** Keep the latest run for the Dashboard / Story pages (this browser only). */
  function saveSnapshot() {
    try {
      const snap = PVSnapshot.build(state, document.getElementById('project-name').value);
      if (snap) PVSnapshot.save(snap);
    } catch (e) { console.warn('[snapshot]', e); }
  }

  // Putrajaya Presint 16 — the sample site used by the Story and Dashboard
  const SAMPLE_SITE = [[2.9015, 101.6965], [2.9012, 101.7036], [2.9061, 101.7049], [2.9089, 101.7011], [2.9083, 101.6961]];

  /** One-click demo: sample AOI → full pipeline with a typical proposal. */
  async function runSample() {
    resetAll();
    document.getElementById('project-name').value = 'Putrajaya Presint 16 — Residential Proposal';
    PVMap.addTestPolygon(SAMPLE_SITE);
    await new Promise(r => PVMap.whenReady(() => setTimeout(r, 400)));
    if (!state.aoi) return;
    await runAnalysis();
  }

  function initWelcome() {
    const wl = document.getElementById('welcome');
    if (!wl) return;
    const params = new URLSearchParams(location.search);
    const close = () => { wl.classList.add('hidden'); try { localStorage.setItem('pv_welcomed', '1'); } catch (e) {} };
    document.getElementById('wl-close').onclick = close;
    document.getElementById('wl-draw').onclick = () => { close(); PVMap.enableDraw(); };
    document.getElementById('wl-sample').onclick = () => { close(); runSample(); };
    wl.addEventListener('click', (e) => { if (e.target === wl) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !wl.classList.contains('hidden')) close(); });
    if (params.get('site') === 'sample') { runSample(); return; }
    let seen = false;
    try { seen = !!localStorage.getItem('pv_welcomed'); } catch (e) {}
    if (!seen || params.get('welcome') === '1') wl.classList.remove('hidden');
  }

  function readUserInputs() {
    const pop = document.getElementById('ui-population');
    if (pop && parseFloat(pop.value) > 0) state.user.population_density = parseFloat(pop.value);
    const pc = document.getElementById('ui-pc');
    if (pc && parseFloat(pc.value) > 0) state.user.per_capita_emissions = parseFloat(pc.value);
    const far = document.getElementById('ui-far');
    if (far && parseFloat(far.value) > 0) state.user.footprint_far = parseFloat(far.value);
    const buf = document.getElementById('ui-buffer');
    if (buf) {
      state.user.buffer_m = +buf.value || 0;
      PVMap.setAnalysisBuffer(state.user.buffer_m);
    }
    const yr = document.getElementById('ui-lc-year');
    if (yr) state.user.lc_year = +yr.value || 2024;
    // Context uses buffer radius (no separate context ring)
    state.user.context_radius_m = state.user.buffer_m || 1500;
    document.querySelectorAll('[data-cons]').forEach(el => {
      state.user.constraints[el.dataset.cons] = el.value;
    });
  }

  function readDevForm() {
    const dev = JSON.parse(JSON.stringify(state.dev || defaultDev()));
    document.querySelectorAll('[data-dev]').forEach(el => {
      dev[el.dataset.dev] = parseFloat(el.value);
    });
    document.querySelectorAll('[data-dev-select]').forEach(el => {
      dev[el.dataset.devSelect] = el.value;
    });
    dev.stormwater_measures = [];
    document.querySelectorAll('[data-dev-check="stormwater_measures"]:checked').forEach(el => dev.stormwater_measures.push(el.value));
    dev.access_improvements = !!document.querySelector('[data-dev-check="access_improvements"]:checked');
    dev.preserve_vegetation = !!document.querySelector('[data-dev-check="preserve_vegetation"]:checked');
    return dev;
  }

  function markStepsDone(steps) {
    steps.forEach(s => {
      document.querySelectorAll(`.s-step[data-step="${s}"]`).forEach(el => el.classList.add('done'));
    });
  }

  function stepStatus(id, current) {
    if (id === current) return '● active';
    if (state.done.has(id)) return '✓ done';
    return '· pending';
  }

  function resetAll() {
    state.aoi = null; state.projectId = null;
    state.discovery = state.state0 = state.state1 = state.constraints = null;
    state.ahp = state.state2 = state.state2 = state.mcda = state.explain = null;
    state.done = new Set();
    state.step = 'draw';
    state.acquisitionLog = [];
    PVMap.clearAoi();
    UI.aoiStats(null);
    UI.scoreBadge(null);
    UI.sidebarDraw(null, 'draw');
    UI.drawPanel(null);
    UI.stepActive('draw');
    document.getElementById('btn-run').disabled = true;
    document.querySelectorAll('.s-step').forEach(el => el.classList.remove('done'));
  }

  function geocodeUI(q) {
    const input = document.getElementById('geo-input');
    const resBox = document.getElementById('geo-results');
    if (!q) { resBox.classList.add('hidden'); return; }
    API.call('geocode', { q }).then((data) => {
      const results = data.results || [];
      if (!results.length) {
        resBox.innerHTML = '<div class="gr-empty">No results — try a more specific place name.</div>';
        resBox.classList.remove('hidden');
        return;
      }
      resBox.innerHTML = results.map((r, i) => `
        <div class="gr-item" data-i="${i}">
          <span class="t">${escTag(r.type || r.class || 'place')}</span>${escTag(r.name)}
        </div>`).join('');
      resBox.classList.remove('hidden');
      resBox._results = results;
    }).catch((e) => {
      resBox.innerHTML = `<div class="gr-empty">Search error: ${escTag(e.message)}</div>`;
      resBox.classList.remove('hidden');
    });
  }

  function pickGeoResult(idx) {
    const resBox = document.getElementById('geo-results');
    const r = resBox._results && resBox._results[idx];
    resBox.classList.add('hidden');
    document.getElementById('geo-input').blur();
    if (!r) return;
    PVMap.flyTo(r.lat, r.lng, r.bbox, 15);
  }

  function escTag(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const KEY_FIELDS = { groq: 'groq_key', gemini: 'gemini_key', openrouter: 'openrouter_key' };

  function llmInitUI() {
    API.call('llm-config', {}).then((cfg) => {
      const backend = document.getElementById('ui-llm-backend');
      if (!backend) return;
      backend.value = cfg.backend || 'auto';
      document.getElementById('ui-ollama-url').value = cfg.ollama_url || 'http://localhost:11434';
      document.getElementById('ui-llm-model').value = cfg.model_override || '';
      const keyField = document.getElementById('ui-llm-key');
      const masked = cfg[KEY_FIELDS[cfg.backend]] || '';
      keyField.value = masked;
      keyField.placeholder = cfg.backend === 'ollama' || cfg.backend === 'offline' ? 'not needed for this backend' : 'API key';
      if (cfg.detect && cfg.detect.ollama) {
        document.getElementById('ui-llm-status').textContent = `Ollama detected: ${cfg.detect.ollama.join(', ')}`;
      }
    }).catch(() => {});
    ['ui-llm-backend', 'ui-llm-key', 'ui-ollama-url', 'ui-llm-model'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.onchange = () => llmSave();
    });
  }

  function llmSave() {
    const backend = document.getElementById('ui-llm-backend').value;
    const keyField = document.getElementById('ui-llm-key');
    let key = keyField.value.trim();
    if (key.endsWith('…')) key = '';            // masked sentinel = unchanged
    const body = { backend };
    body[KEY_FIELDS[backend]] = key;
    body.ollama_url = document.getElementById('ui-ollama-url').value.trim() || 'http://localhost:11434';
    body.model_override = document.getElementById('ui-llm-model').value.trim();
    API.call('llm-config', body).then((cfg) => {
      const st = document.getElementById('ui-llm-status');
      if (st) st.textContent = `Saved — ${cfg.backend}${cfg.detect && cfg.detect.ollama ? ' (Ollama OK)' : ''}`;
    }).catch((e) => {
      const st = document.getElementById('ui-llm-status');
      if (st) st.textContent = 'Save failed: ' + e.message;
    });
  }

  async function llmTest() {
    const st = document.getElementById('ui-llm-status');
    if (st) st.textContent = 'Testing…';
    try {
      const r = await API.call('llm-test', { backend: document.getElementById('ui-llm-backend').value });
      if (r.error) { if (st) st.textContent = `FAILED: ${r.engine} — ${r.error}`; return; }
      if (st) st.textContent = `OK — ${r.engine} (${r.model}) replied: "${r.reply}"`;
    } catch (e) {
      if (st) st.textContent = 'Test error: ' + e.message;
    }
  }

  function init() {
    PVMap.init();
    PVMap.onAoiChange(onAoiChange);

    document.getElementById('btn-run').addEventListener('click', runAnalysis);
    document.getElementById('btn-reset').addEventListener('click', resetAll);

    const geoInput = document.getElementById('geo-input');
    const geoBtn = document.getElementById('geo-btn');
    const geoResults = document.getElementById('geo-results');
    let geoDebounce = null;
    geoInput.addEventListener('input', () => {
      clearTimeout(geoDebounce);
      geoDebounce = setTimeout(() => geocodeUI(geoInput.value.trim()), 400);
    });
    geoInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = geoResults.querySelector('.gr-item');
        if (first) first.click();
      }
      if (e.key === 'Escape') geoResults.classList.add('hidden');
    });
    geoBtn.addEventListener('click', () => geocodeUI(geoInput.value.trim()));
    geoResults.addEventListener('click', (e) => {
      const item = e.target.closest('.gr-item');
      if (item) pickGeoResult(+item.dataset.i);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.geocoder')) geoResults.classList.add('hidden');
    });

    document.getElementById('stepper').addEventListener('click', (e) => {
      const li = e.target.closest('.s-step');
      if (li) gotoStep(li.dataset.step);
    });

    document.getElementById('sidebar').addEventListener('click', (e) => {
      const card = e.target.closest('.sb-card');
      if (!card) return;
      const id = card.dataset.sb;
      if (id && state.done.has(id)) gotoStep(id);
    });

    document.getElementById('panel-body').addEventListener('click', (e) => {
      const t = e.target;
      if (t.id === 'btn-run-panel') runAnalysis();
      if (t.id === 'btn-edit-aoi') PVMap.enableEdit();
      if (t.id === 'btn-delete-aoi') { PVMap.clearAoi(); onAoiChange(null); }
      if (t.id === 'btn-save-population') savePopulation();
      if (t.id === 'btn-to-define') gotoStep('define');
      if (t.id === 'btn-predict') { state.dev = readDevForm(); predict(); }
      if (t.id === 'btn-weigh') weigh();
      if (t.id === 'btn-score') scoreAndOptimize();
      if (t.id === 'btn-nbs') simulateNbs();
      if (t.id === 'btn-llm-test') llmTest();
      if (t.id === 'btn-export-excel') Export.toExcel();
      if (t.id === 'btn-export-pdf') Export.toPdf();
      if (t.id === 'btn-export-geojson') AGOL.downloadGeoJSON(state);
      if (t.id === 'btn-publish-agol') AGOL.publish(state);
    });

    UI.drawPanel(null);
    UI.sidebarDraw(null, 'draw');
    UI.stepActive('draw');
    UI.overlay(false);
    initWelcome();
  }

  return {
    init, stepStatus, runAnalysis, runSample, predict, weigh, scoreAndOptimize, readUserInputs,
    getUser: () => state.user,
    get state() { return state; },
  };
})();

window.PV_TEST = {
  demo() {
    return new Promise((resolve) => {
      try {
        PVMap.addTestPolygon([[3.15, 101.70], [3.15, 101.71], [3.155, 101.71], [3.155, 101.70]]);
        new Promise(r => PVMap.whenReady(() => setTimeout(r, 300))).then(() => App.runAnalysis()).then(() => {
          const u = App.getUser();
          u.population_density = 4800;
          u.per_capita_emissions = 1.0;
          return App.predict();
        }).then(() => App.weigh()).then(() => App.scoreAndOptimize())
          .then(() => {
            const s = App.state;
            resolve({
              ok: true,
              step: s.step,
              indicators: Object.fromEntries(Object.entries(s.state0.indicators).map(([k, v]) => [k, { v: v.value, src: v.source }])),
              compare: s.state1.compare,
              weights: s.ahp.weights_pct,
              planverse: s.mcda.planverse,
              verdict: s.constraints.verdict,
              summary: s.state2.summary,
            });
          })
          .catch(e => resolve({ ok: false, error: e.message }));
      } catch (e) {
        resolve({ ok: false, error: String(e) });
      }
    });
  },
};

document.addEventListener('DOMContentLoaded', App.init);
