/* PLANVERSE AI — ArcGIS edition
 * 3D view: ArcGIS SceneView on World Elevation terrain with the analysis
 * grid extruded by land-cover height (or suitability). Same API as before:
 * toggle · show · hide · isActive · flyTo · syncFrom2D
 */
const Globe3D = (() => {
  let scene = null, map3d = null, cellsLayer = null, aoiLayer3d = null;
  let active = false, styleState = 'landcover', mapState = 'current';
  let SV = null, Ground = null;

  const LC_COLORS = (window.PVColors && window.PVColors.landcover) || {};
  const LC_HEIGHTS = {
    'Building': 18, 'Road / Impervious': 2.5, 'Other Impervious': 5, 'Tree Canopy': 14, 'Vegetation': 7,
    'Grass / Open': 1.5, 'Agriculture': 2, 'Bare Land': 1, 'Water': 0.3,
  };
  const SR = { wkid: 3857 };

  function hexA(hex, a) {
    const h = String(hex || '#999999').replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a];
  }

  function host() {
    let el = document.getElementById('globe3d');
    if (!el) {
      el = document.createElement('div');
      el.id = 'globe3d';
      el.style.cssText = 'position:absolute;inset:0;z-index:850;background:#071022';
      document.getElementById('map-wrap').appendChild(el);
    }
    return el;
  }

  function ensureModules() {
    if (SV) return Promise.resolve();
    return new Promise((res, rej) => window.require(['esri/views/SceneView', 'esri/Ground'], (a, b) => { SV = a; Ground = b; res(); }, rej));
  }

  function buildLayer() {
    const M = PVMap.modules;
    const S = PVMap.getState();
    if (!M || !S.cells.length) return null;
    const items = [];
    const { dLat, dLng } = PVMap.stepDeg(S.cells, S.cellStepM || S.stepM);
    const toMerc = PVMap.toMerc;
    const ringOf = (c, la, lo) => [
      toMerc(c.lng - lo / 2, c.lat + la / 2), toMerc(c.lng + lo / 2, c.lat + la / 2),
      toMerc(c.lng + lo / 2, c.lat - la / 2), toMerc(c.lng - lo / 2, c.lat - la / 2), toMerc(c.lng - lo / 2, c.lat + la / 2),
    ];
    // buffer ring (translucent, lower)
    if (S.ringCells && S.ringCells.length) {
      const r = PVMap.stepDeg(S.ringCells, S.ringStepM || 100);
      for (const c of S.ringCells) {
        items.push({ ring: ringOf(c, r.dLat, r.dLng), color: LC_COLORS[c.class] || '#888888', alpha: 0.45, height: Math.max(0.6, (LC_HEIGHTS[c.class] ?? 2) * 0.45), cls: c.class, zone: 'Buffer' });
      }
    }
    const styled = PVMap.styledCells(mapState);
    for (const it of styled) {
      let height = LC_HEIGHTS[it.cls] ?? 2;
      if (styleState === 'suitability' && it.s != null) height = Math.max(1, it.s * 30);
      if (mapState === 'difference') height = 6;
      items.push({ ring: ringOf(it.cell, dLat, dLng), color: it.color, alpha: 0.92, height, cls: it.cls, zone: 'AOI', s: it.s });
    }
    const keys = new Map();
    const source = items.map((it, i) => {
      const key = it.color + '|' + it.alpha;
      keys.set(key, it);
      return new M.Graphic({
        geometry: { type: 'polygon', rings: [it.ring], spatialReference: SR },
        attributes: { oid: i + 1, ckey: key, height: it.height, class: it.cls, zone: it.zone, suitability: it.s ?? null },
      });
    });
    return new M.FeatureLayer({
      title: 'PLANVERSE 3D cells', source, objectIdField: 'oid', geometryType: 'polygon', spatialReference: SR,
      fields: [{ name: 'oid', type: 'oid' }, { name: 'ckey', type: 'string' }, { name: 'height', type: 'double' },
        { name: 'class', type: 'string' }, { name: 'zone', type: 'string' }, { name: 'suitability', type: 'double' }],
      elevationInfo: { mode: 'on-the-ground' },
      renderer: {
        type: 'unique-value', field: 'ckey',
        uniqueValueInfos: [...keys.entries()].map(([k, it]) => ({
          value: k, symbol: { type: 'polygon-3d', symbolLayers: [{ type: 'extrude', material: { color: hexA(it.color, it.alpha) }, edges: { type: 'solid', color: [0, 0, 0, 0.15], size: 0.3 } }] },
        })),
        visualVariables: [{ type: 'size', field: 'height', valueUnit: 'meters' }],
      },
      popupTemplate: { title: '{class}', content: '{zone} cell · extruded height {height} m' },
    });
  }

  function refresh3d() {
    if (!active || !map3d) return;
    if (cellsLayer) { map3d.remove(cellsLayer); cellsLayer.destroy(); cellsLayer = null; }
    cellsLayer = buildLayer();
    if (cellsLayer) map3d.add(cellsLayer, 0);
    const M = PVMap.modules;
    aoiLayer3d.removeAll();
    const a = PVMap.collectAoi();
    if (a && M) {
      for (const r of a.rings) {
        aoiLayer3d.add(new M.Graphic({
          geometry: { type: 'polyline', paths: [r.map(p => PVMap.toMerc(p.lng, p.lat))], spatialReference: SR },
          symbol: { type: 'line-3d', symbolLayers: [{ type: 'line', size: 3, material: { color: [34, 197, 94, 1] } }] },
        }));
      }
    }
  }

  function show() {
    if (!PVMap.getState().cells.length) {
      alert('Run the analysis first — the 3D view extrudes the analysed grid.');
      return;
    }
    const M = PVMap.modules;
    if (!M) return;
    active = true;
    styleState = PVMap.getState().mode;
    mapState = PVMap.getState().mapState;
    const el = host();
    el.classList.remove('hidden');
    document.getElementById('btn-3d').classList.add('active');
    ensureModules().then(() => {
      if (!scene) {
        const AGS = 'https://services.arcgisonline.com/arcgis/rest/services/';
        aoiLayer3d = new M.GraphicsLayer({ title: 'AOI', elevationInfo: { mode: 'on-the-ground' } });
        map3d = new M.Map({
          basemap: new M.Basemap({ baseLayers: [new M.TileLayer({ url: AGS + 'World_Imagery/MapServer' })] }),
          ground: new Ground({ layers: [new M.ElevationLayer({ url: 'https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer' })] }),
          layers: [aoiLayer3d],
        });
        scene = new SV({ container: el, map: map3d, qualityProfile: 'high', environment: { lighting: { directShadowsEnabled: true } } });
        const close = document.createElement('button');
        close.className = 'ms-btn';
        close.textContent = '✕ CLOSE 3D';
        close.onclick = hide;
        scene.ui.add(close, 'top-right');
      }
      refresh3d();
      const a = PVMap.collectAoi();
      scene.when(() => {
        if (a) {
          const [w, s, e, n] = a.bbox;
          scene.goTo({ target: new M.Extent({ xmin: w, ymin: s, xmax: e, ymax: n, spatialReference: { wkid: 4326 } }).expand(1.8), tilt: 58, heading: 332 }, { duration: 1500 }).catch(() => {});
        }
      });
    }).catch(err => {
      el.textContent = '3D unavailable: ' + err.message;
    });
  }

  function hide() {
    active = false;
    const el = document.getElementById('globe3d');
    if (el) el.classList.add('hidden');
    document.getElementById('btn-3d').classList.remove('active');
  }
  function toggle() { active ? hide() : show(); }
  function isActive() { return active; }
  function flyTo(lat, lng, bbox, zoom) {
    if (!scene || !active) return;
    const M = PVMap.modules;
    if (bbox) scene.goTo(new M.Extent({ xmin: bbox[2], ymin: bbox[0], xmax: bbox[3], ymax: bbox[1], spatialReference: { wkid: 4326 } })).catch(() => {});
    else scene.goTo({ center: [lng, lat], zoom: zoom || 15 }).catch(() => {});
  }
  function syncFrom2D(mode, mstate) {
    styleState = mode;
    mapState = mstate;
    if (active) refresh3d();
  }
  return { toggle, show, hide, isActive, syncFrom2D, flyTo };
})();
window.Globe3D = Globe3D;
