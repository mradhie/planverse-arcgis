/* PLANVERSE AI — ArcGIS edition
 * Drop-in replacement for the old PHP API: the same API.call(action, body)
 * interface, but every action runs in the browser (window.PVE engines).
 * No server, no localhost — the page can be hosted as static files.
 */
const API = (() => {
  const U = window.PVU, E = window.PVE, P = window.PVP;
  const PROJECTS_KEY = 'planverse_projects';

  function loadProjects() {
    try { return JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveProjects(list) {
    try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(list.slice(-30))); } catch (e) { /* quota/private */ }
  }

  const actions = {
    ping: async () => ({ service: 'PLANVERSE AI — ArcGIS edition', version: '3.0.0', live_data: true, runtime: 'browser' }),

    'projects/create': async (b) => {
      const aoi = U.aoiNormalize(b.aoi);
      const list = loadProjects();
      const id = Date.now();
      list.push({ id, name: b.name || 'Untitled Project', area_ha: aoi.area_ha, centroid: aoi.centroid, created: new Date().toISOString(), aoi });
      saveProjects(list);
      return { project_id: id, aoi };
    },
    'projects/list': async () => ({ projects: loadProjects().map(({ aoi, ...p }) => p).reverse() }),

    geocode: async (b) => {
      const q = String(b.q || '').trim();
      if (!q || q.length > 200) throw new Error('Search query required');
      const r = await P.Geocode.search(q);
      return { results: r.results || [], query: q };
    },

    'llm-config': async (b) => {
      const cfg = b && Object.keys(b).length ? P.Llm.saveConfig(b) : P.Llm.config();
      const masked = {};
      for (const k of ['groq_key', 'gemini_key', 'openrouter_key']) {
        const v = String(cfg[k] || '');
        masked[k] = v === '' ? '' : v.slice(0, 4) + '…' + v.slice(-2);
      }
      for (const k of ['backend', 'ollama_url', 'model_override']) masked[k] = cfg[k] || '';
      masked.saved = !!(b && Object.keys(b).length);
      masked.detect = await P.Llm.detect();
      return masked;
    },
    'llm-test': async (b) => {
      const res = await P.Llm.chat([{ role: 'system', content: 'Reply with exactly one word: OK' }, { role: 'user', content: 'ping' }], { backend: b.backend });
      if (res.ok) return { engine: res.engine, model: res.model, reply: String(res.text).trim().slice(0, 60) };
      return { engine: res.engine || 'offline', model: res.model || '—', reply: '', error: res.error || 'no backend available' };
    },

    acquire: async (b) => {
      const aoi = U.aoiNormalize(b.aoi);
      const user = b.user || {};
      const r = await E.acquireLive(aoi, user, b.onLog);
      const state0 = E.patchUserInput(r.state0, user);
      return { aoi, discovery: r.discovery, state0, constraints: r.constraints, acquisition_log: r.log };
    },

    predict: async (b) => {
      const aoi = U.aoiNormalize(b.aoi);
      const state0 = E.patchUserInput(b.state0, b.user || {});
      const res = E.Predict.run(state0, b.dev || {}, aoi);
      res.state0 = state0;
      return res;
    },

    constraints: async (b) => {
      const aoi = U.aoiNormalize(b.aoi);
      const ov = await P.Overpass.fetch(aoi.bbox, 0.002);
      return E.Constraints.run(aoi, ov, b.user || {});
    },

    ahp: async (b) => {
      const ctx = { ...(b.context || {}) };
      if (ctx.area_ha === undefined && ctx.site) ctx.area_ha = ctx.site.area_ha;
      return E.Ahp.run(ctx);
    },

    mcda: async (b) => E.Mcda.run(b.weights_pct || {}, b.context || null, b.state0, b.dev_cells || [], b.opt_cells || [], b.constraints || {}, b.compare1 || {}, b.compare2 || {}),

    explain: async (b) => E.Explain.run(b.ahp, b.compare || {}, b.mcda, b.constraints || {}, b.state0_indicators || {}),

    optimize: async (b) => {
      const aoi = U.aoiNormalize(b.aoi);
      return E.Optimize.run(b.state0, b.compare, b.dev || {}, aoi, b.state1 || {});
    },

    nbs: async (b) => E.Nbs.simulate(b.state0 || {}, b.dev || {}),
    'nbs-species': async () => ({ species: E.Nbs.species() }),
  };

  return {
    async call(action, body) {
      const fn = actions[action];
      if (!fn) throw new Error('Unknown action: ' + action);
      try {
        const res = await fn(body || {});
        return { ok: true, ...res };
      } catch (e) {
        console.error('[API]', action, e);
        throw e instanceof Error ? e : new Error(String(e));
      }
    },
  };
})();
