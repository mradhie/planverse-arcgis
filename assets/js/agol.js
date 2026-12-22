/* PLANVERSE AI — ArcGIS edition
 * Export the analysis as GeoJSON and publish it to ArcGIS Online:
 *   PV_<name>_Grid     every analysed cell (current / developed / optimized
 *                      class, suitability, elevation, slope, transit)
 *   PV_<name>_Summary  the AOI polygon with PLANVERSE scores, indicators
 *                      (before / after / optimized) and AHP weights
 *   PLANVERSE — <name> a Web Map with both layers (for Dashboards / StoryMaps)
 * Sign-in is OAuth 2.0 (PKCE) with the visitor's own ArcGIS account; the
 * App ID (client id) is public and is set in assets/js/config.js.
 */
const AGOL = (() => {
  const cfg = () => window.PV_CONFIG || {};
  const LC_COLORS = (window.PVColors && window.PVColors.landcover) || {};
  const KEYS = ['population', 'green', 'impervious', 'uhi', 'runoff', 'transit', 'food', 'carbon', 'traffic'];
  const cut = (s, n = 250) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const num = (v) => (v === null || v === undefined || v === '' || !isFinite(+v) ? null : +v);
  const slug = (s) => String(s || 'Project').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'Project';

  function status(msg, kind) {
    const el = document.getElementById('agol-status');
    if (!el) { console.log('[AGOL]', msg); return; }
    el.classList.remove('hidden');
    el.style.color = kind === 'error' ? '#f87171' : (kind === 'ok' ? 'var(--accent2)' : '');
    el.innerHTML = msg;
  }

  // ------------------------------------------------------------ GeoJSON
  function cellPoly(c, stepM) {
    const dLat = stepM / 111320.0, dLng = stepM / (111320.0 * Math.cos(c.lat * Math.PI / 180));
    const r6 = (v) => Math.round(v * 1e7) / 1e7;
    const w = r6(c.lng - dLng / 2), e = r6(c.lng + dLng / 2), s = r6(c.lat - dLat / 2), n = r6(c.lat + dLat / 2);
    return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
  }

  function gridGeoJSON(st) {
    const s0 = st.state0;
    if (!s0 || !s0.cells) throw new Error('Run the analysis first.');
    const dev = Object.fromEntries(((st.state1 || {}).developed_cells || []).map(d => [d.id, d.class]));
    const opt = Object.fromEntries(((st.state2 || {}).optimized_cells || []).map(d => [d.id, d.class]));
    const grid = (st.mcda || {}).grid || {};
    const suit = (k) => Object.fromEntries((grid[k] || []).map(g => [g.id, g.s]));
    const sc = suit('current'), sd = suit('developed'), so = suit('optimized');
    const features = s0.cells.map(c => {
      const cd = dev[c.id] || c.class;
      const co = opt[c.id] || cd;
      return {
        type: 'Feature', geometry: cellPoly(c, s0.step_m),
        properties: {
          cell_id: String(c.id), zone: 'AOI', class_cur: c.class, class_dev: cd, class_opt: co,
          changed: dev[c.id] ? 1 : 0, elev_m: num(c.elev), slope_pct: num(c.slope_pct), transit_m: num(c.transit_m),
          suit_cur: num(sc[c.id]), suit_dev: num(sd[c.id]), suit_opt: num(so[c.id]), step_m: s0.step_m,
        },
      };
    });
    for (const c of s0.buffer_cells || []) {
      features.push({
        type: 'Feature', geometry: cellPoly(c, s0.buffer_step_m || 100),
        properties: {
          cell_id: String(c.id), zone: 'Buffer', class_cur: c.class, class_dev: c.class, class_opt: c.class,
          changed: 0, elev_m: num(c.elev), slope_pct: num(c.slope_pct), transit_m: num(c.transit_m),
          suit_cur: null, suit_dev: null, suit_opt: null, step_m: s0.buffer_step_m || 100,
        },
      });
    }
    return { type: 'FeatureCollection', name: 'planverse_grid', features };
  }

  function summaryGeoJSON(st) {
    const a = st.aoi, s0 = st.state0;
    if (!a || !s0) throw new Error('Run the analysis first.');
    const p = (st.mcda || {}).planverse || {};
    const c1 = (st.state1 || {}).compare || {}, c2 = (st.state2 || {}).compare || {};
    const w = (st.ahp || {}).weights_pct || {};
    const props = {
      project: cut(document.getElementById('project-name')?.value || 'PLANVERSE project', 120),
      run_date: new Date().toISOString().slice(0, 10),
      area_ha: num(a.area_ha), buffer_m: num(s0.buffer_m), analysis_ha: num(s0.analysis_area_ha),
      score_overall: num(p.overall_planverse_score), score_current: num(p.current_site_suitability),
      score_developed: num(p.predicted_post_development_sustainability), score_optimized: num(p.optimized_sustainability),
      dev_impact: num(p.development_impact), compliance: p.planning_compliance || (st.constraints || {}).verdict || null,
      ahp_cr: num((st.ahp || {}).cr), ahp_engine: cut(((st.ahp || {}).llm || {}).engine || 'offline', 60),
      context_band: ((s0.context || {}).density_band) || null,
    };
    for (const k of KEYS) {
      props[k + '_before'] = num(((s0.indicators || {})[k] || {}).value ?? (c1[k] || {}).before);
      props[k + '_after'] = num((c1[k] || {}).after);
      props[k + '_opt'] = num((c2[k] || {}).after);
      props['w_' + k] = num(w[k]);
    }
    const ex = st.explain || {};
    props.why_score = cut(ex.why_score);
    (ex.top_issues || []).slice(0, 3).forEach((t, i) => { props['issue_' + (i + 1)] = cut(t); });
    props.lc_source = cut(((s0.data_sources || {}).land_cover || {}).name, 120);
    props.pop_source = cut(((s0.data_sources || {}).population || {}).name, 120);
    props.elev_source = cut(((s0.data_sources || {}).elevation || {}).name, 120);
    const coords = a.rings.map(r => [r.map(p2 => [p2.lng, p2.lat])]);
    return {
      type: 'FeatureCollection', name: 'planverse_summary',
      features: [{ type: 'Feature', geometry: coords.length === 1 ? { type: 'Polygon', coordinates: coords[0] } : { type: 'MultiPolygon', coordinates: coords }, properties: props }],
    };
  }

  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/geo+json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function downloadGeoJSON(st) {
    try {
      const base = 'PV_' + slug(document.getElementById('project-name')?.value);
      download(base + '_Grid.geojson', gridGeoJSON(st));
      setTimeout(() => download(base + '_Summary.geojson', summaryGeoJSON(st)), 600);
      status('GeoJSON downloaded (Grid + Summary). In ArcGIS Online: <b>Content → New item → drag the file → “Add and create a hosted feature layer”</b>.', 'ok');
    } catch (e) { status(e.message, 'error'); }
  }

  // ------------------------------------------------------------ publish
  function amd(names) {
    return new Promise((res, rej) => window.require(names, (...m) => res(m), rej));
  }
  function getAppId() {
    let id = cfg().agolAppId || localStorage.getItem('planverse_agol_appid') || '';
    if (!id) {
      id = (prompt('Publishing needs an ArcGIS Online App ID (OAuth client ID).\n\nCreate one in ArcGIS Online: Content → New item → Developer credentials → OAuth 2.0 credentials, with this page as redirect URL:\n' + location.origin + location.pathname.replace(/[^/]*$/, '') + 'oauth-callback.html\n\nPaste the Client ID:') || '').trim();
      if (id) localStorage.setItem('planverse_agol_appid', id);
    }
    return id;
  }

  async function publish(st) {
    let grid, summary;
    try { grid = gridGeoJSON(st); summary = summaryGeoJSON(st); } catch (e) { status(e.message, 'error'); return; }
    const appId = getAppId();
    if (!appId) { status('Publishing cancelled — no App ID. You can still use <b>⬇ GeoJSON</b> and upload the files manually.', 'error'); return; }
    const portalUrl = (cfg().portalUrl || 'https://www.arcgis.com').replace(/\/$/, '');
    try {
      status('Signing in to ArcGIS Online…');
      const [OAuthInfo, IdentityManager, Portal, esriRequest] = await amd(['esri/identity/OAuthInfo', 'esri/identity/IdentityManager', 'esri/portal/Portal', 'esri/request']);
      if (!IdentityManager.findOAuthInfo(portalUrl)) {
        IdentityManager.registerOAuthInfos([new OAuthInfo({ appId, portalUrl, popup: true, popupCallbackUrl: new URL('oauth-callback.html', location.href).href })]);
      }
      await IdentityManager.getCredential(portalUrl + '/sharing');
      const portal = new Portal({ url: portalUrl, authMode: 'immediate' });
      await portal.load();
      const user = portal.user;
      if (!user) throw new Error('Sign-in failed');
      const rest = portal.restUrl;
      const userUrl = `${rest}/content/users/${encodeURIComponent(user.username)}`;
      const post = async (url, fields) => {
        const body = new FormData();
        body.append('f', 'json');
        for (const [k, v] of Object.entries(fields)) body.append(k, v);
        const r = await esriRequest(url, { method: 'post', body, responseType: 'json' });
        const d = r.data;
        if (d && d.error) throw new Error(d.error.message + (d.error.details && d.error.details.length ? ' — ' + d.error.details.join('; ') : ''));
        return d;
      };
      const name = slug(document.getElementById('project-name')?.value);
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      const tags = 'PLANVERSE,spatial planning,MCDA,AHP,GeoAI,Living Atlas';
      const [w, s, e, n] = st.aoi.bbox;
      const extent = `${w},${s},${e},${n}`;
      const p = (st.mcda || {}).planverse || {};
      const desc = `PLANVERSE AI spatial planning analysis. Overall PLANVERSE score ${p.overall_planverse_score ?? '—'}/100 (current ${p.current_site_suitability ?? '—'}, proposed ${p.predicted_post_development_sustainability ?? '—'}, AI optimized ${p.optimized_sustainability ?? '—'}). Data: Esri Sentinel-2 10 m Land Cover, WorldPop, ArcGIS World Elevation (Living Atlas), OpenStreetMap, ERA5.`;

      const publishOne = async (fc, suffix, snippet) => {
        const svcName = `PV_${name}_${suffix}_${stamp}`;
        status(`Uploading ${suffix} (${fc.features.length} features)…`);
        const add = await post(`${userUrl}/addItem`, {
          type: 'GeoJson', title: `PV_${name}_${suffix}`, tags, snippet, description: desc, extent,
          file: new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), filename: svcName + '.geojson',
        });
        status(`Publishing ${suffix} as a hosted feature layer…`);
        const pub = await post(`${userUrl}/publish`, {
          itemId: add.id, filetype: 'geojson',
          publishParameters: JSON.stringify({ name: svcName, targetSR: { wkid: 102100 }, maxRecordCount: 4000, layerInfo: { capabilities: 'Query' } }),
        });
        const svc = (pub.services || [])[0];
        if (!svc || svc.error) throw new Error((svc && svc.error && svc.error.message) || 'Publish failed');
        for (let i = 0; i < 60; i++) {
          const stt = await post(`${userUrl}/items/${svc.serviceItemId}/status`, { jobId: svc.jobId || '', jobType: 'publish' }).catch(() => ({ status: 'processing' }));
          if (stt.status === 'completed') break;
          if (stt.status === 'failed') throw new Error(stt.statusMessage || 'Publish job failed');
          await new Promise(r => setTimeout(r, 2000));
        }
        return { sourceId: add.id, itemId: svc.serviceItemId, url: svc.serviceurl };
      };

      const g = await publishOne(grid, 'Grid', 'PLANVERSE analysis grid — current / developed / AI optimized land cover and suitability');
      const sm = await publishOne(summary, 'Summary', 'PLANVERSE AOI summary — scores, indicators and AHP weights');

      status('Creating the Web Map…');
      const hex = (h, a) => { const x = h.replace('#', ''); return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), a]; };
      const uv = (field) => ({
        type: 'uniqueValue', field1: field,
        uniqueValueInfos: Object.entries(LC_COLORS).map(([k, c]) => ({ value: k, label: k, symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: hex(c, 215), outline: { type: 'esriSLS', style: 'esriSLSNull', color: [0, 0, 0, 0], width: 0 } } })),
      });
      const gridLayer = (id, title, field, visible) => ({
        id, title, url: g.url + '/0', itemId: g.itemId, layerType: 'ArcGISFeatureLayer', visibility: visible, opacity: 0.85,
        layerDefinition: { drawingInfo: { renderer: uv(field) } },
        popupInfo: { title: `{${field}}`, fieldInfos: ['zone', 'class_cur', 'class_dev', 'class_opt', 'suit_cur', 'suit_dev', 'suit_opt', 'elev_m', 'slope_pct', 'transit_m'].map(f => ({ fieldName: f, label: f, visible: true })) },
      });
      const webmap = {
        operationalLayers: [
          gridLayer('pv_cur', 'Land cover — CURRENT (State 0)', 'class_cur', true),
          gridLayer('pv_dev', 'Land cover — PROPOSED (State 1)', 'class_dev', false),
          gridLayer('pv_opt', 'Land cover — AI OPTIMIZED (State 2)', 'class_opt', false),
          {
            id: 'pv_sum', title: 'AOI summary & PLANVERSE score', url: sm.url + '/0', itemId: sm.itemId, layerType: 'ArcGISFeatureLayer', visibility: true, opacity: 1,
            layerDefinition: { drawingInfo: { renderer: { type: 'simple', symbol: { type: 'esriSFS', style: 'esriSFSNull', color: [0, 0, 0, 0], outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [34, 197, 94, 255], width: 2.5 } } } } },
            popupInfo: { title: '{project} — PLANVERSE {score_overall}/100', description: '{why_score}' },
          },
        ],
        baseMap: { title: 'Imagery', baseMapLayers: [{ id: 'img', title: 'World Imagery', layerType: 'ArcGISTiledMapServiceLayer', url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer', visibility: true, opacity: 1 }] },
        spatialReference: { wkid: 102100, latestWkid: 3857 }, version: '2.31', authoringApp: 'PLANVERSE AI', authoringAppVersion: '3.0',
      };
      const wm = await post(`${userUrl}/addItem`, {
        type: 'Web Map', title: `PLANVERSE — ${document.getElementById('project-name')?.value || name}`, tags, extent,
        snippet: 'PLANVERSE AI before / after / optimized web map', description: desc, text: JSON.stringify(webmap),
        typeKeywords: 'ArcGIS Online,Explorer Web Map,Map,Online Map,Web Map',
      });

      const ids = [g.itemId, sm.itemId, wm.id];
      let shared = false;
      if (confirm('Published! Share these 3 items publicly (Everyone) so judges and StoryMap visitors can open them?')) {
        await post(`${userUrl}/shareItems`, { items: ids.join(','), everyone: 'true', org: 'true' });
        shared = true;
      }
      const home = portal.urlKey && portal.customBaseUrl ? `https://${portal.urlKey}.${portal.customBaseUrl}` : portalUrl;
      const link = (id, label) => `<a href="${home}/home/item.html?id=${id}" target="_blank" rel="noopener">${label}</a>`;
      status(`✓ Published to ArcGIS Online${shared ? ' and shared publicly' : ' (private — share from ArcGIS Online when ready)'}: ${link(g.itemId, 'Grid layer')} · ${link(sm.itemId, 'Summary layer')} · ${link(wm.id, 'Web Map')}. Use the Web Map in ArcGIS Dashboards / StoryMaps.`, 'ok');
    } catch (e) {
      console.error('[AGOL]', e);
      status('Publish failed: ' + (e.message || e) + '. You can still use <b>⬇ GeoJSON</b> and upload manually.', 'error');
    }
  }

  return { publish, downloadGeoJSON, gridGeoJSON, summaryGeoJSON };
})();
window.AGOL = AGOL;
