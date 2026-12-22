/* PLANVERSE AI — ArcGIS edition
 * Shared helpers ported from api/config.php so the JavaScript engines
 * reproduce the original PHP results (PHP-style rounding, haversine,
 * point-in-polygon, etc.). Plain script: exposes window.PVU.
 */
(function (root) {
  const DEG = Math.PI / 180;

  /** PHP round(): half away from zero. */
  function r2(v, dec = 2) {
    v = Number(v);
    if (!isFinite(v)) return v;
    const f = Math.pow(10, dec);
    const x = Math.abs(v) * f;
    const r = Math.round(x + 1e-9 * Math.max(1, x)) / f;
    const out = v < 0 ? -r : r;
    return out === 0 ? 0 : out;
  }

  function clip(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function haversine(lat1, lng1, lat2, lng2) {
    const r = 6371000.0;
    const dLat = (lat2 - lat1) * DEG;
    const dLng = (lng2 - lng1) * DEG;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dLng / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(a));
  }

  /** Point-in-ring; ring = [{lat,lng}] or [{lat,lon}] or [[lng,lat]]. */
  function pip(x, y, ring) {
    let inside = false;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = ring[i], pj = ring[j];
      const xi = pi.lng ?? pi.lon ?? pi[0], yi = pi.lat ?? pi[1];
      const xj = pj.lng ?? pj.lon ?? pj[0], yj = pj.lat ?? pj[1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  /** PHP HrslProvider::pip semantics — true if inside ANY ring. */
  function pipRings(x, y, rings) {
    for (const ring of rings) if (pip(x, y, ring)) return true;
    return false;
  }

  function ringBBox(ring) {
    if (!ring || !ring.length) return [Infinity, Infinity, -Infinity, -Infinity];
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const p of ring) {
      const x = p.lng ?? p.lon, y = p.lat;
      if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
    }
    return [w, s, e, n];
  }

  function numberFormat(v) {
    return Math.round(Number(v) || 0).toLocaleString('en-US');
  }

  function fmtDate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    const m = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return `${String(dt.getUTCDate()).padStart(2, '0')} ${m[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
  }

  function isoDay(d) { return d.toISOString().slice(0, 10); }

  /** sprintf-lite for %+.1f / %.0f etc. used in narrative text. */
  function fmtNum(v, dec, sign) {
    const n = r2(Number(v) || 0, dec);
    const s = n.toFixed(dec);
    return sign && n >= 0 ? '+' + s : s;
  }

  function sum(arr) { return arr.reduce((a, b) => a + b, 0); }

  function ucfirst(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }

  /** Normalise the AOI the way api/index.php aoi_normalize() does. */
  function aoiNormalize(aoi) {
    if (!aoi || !Array.isArray(aoi.rings)) throw new Error('AOI polygon (rings) required');
    const lats = [], lngs = [];
    for (const ring of aoi.rings) for (const pt of ring) {
      lats.push(Number(pt.lat ?? pt[1] ?? 0));
      lngs.push(Number(pt.lng ?? pt[0] ?? 0));
    }
    const bbox = [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
    const centroid = { lat: sum(lats) / Math.max(1, lats.length), lng: sum(lngs) / Math.max(1, lngs.length) };
    let areaHa = Number(aoi.area_ha) || 0;
    let perimeterM = Number(aoi.perimeter_m) || 0;
    const [w, s, e, n] = bbox;
    // fallbacks when the client did not send them: polygon area / perimeter
    // on a local equirectangular projection (accurate to <0.5% at site scale)
    const kx = 111320 * Math.cos(((s + n) / 2) * DEG), ky = 110574;
    if (areaHa <= 0 || perimeterM <= 0) {
      let a = 0, p = 0;
      for (const ring of aoi.rings) {
        const pts = ring.map(pt => [Number(pt.lng ?? pt[0]) * kx, Number(pt.lat ?? pt[1]) * ky]);
        let ra = 0;
        for (let i = 0; i < pts.length; i++) {
          const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
          ra += x1 * y2 - x2 * y1; p += Math.hypot(x2 - x1, y2 - y1);
        }
        a += Math.abs(ra);
      }
      if (areaHa <= 0) areaHa = a / 2 / 10000;
      if (perimeterM <= 0) perimeterM = p;
    }
    return { rings: aoi.rings, bbox, centroid, area_ha: r2(areaHa, 2), perimeter_m: r2(perimeterM, 1) };
  }

  /** Simple in-memory cache with TTL (replaces PHP disk cache). */
  const cache = new Map();
  async function cached(key, ttlMs, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.t < ttlMs) return hit.v;
    const v = await fn();
    if (v && v.status !== 'error' && v.ok !== false) cache.set(key, { t: Date.now(), v });
    return v;
  }

  async function fetchJson(url, opts = {}, timeoutMs = 90000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...opts, signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      return await res.json();
    } finally { clearTimeout(timer); }
  }

  async function fetchBuffer(url, opts = {}, timeoutMs = 90000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...opts, signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      return await res.arrayBuffer();
    } finally { clearTimeout(timer); }
  }

  root.PVU = { r2, clip, haversine, pip, pipRings, ringBBox, numberFormat, fmtDate, isoDay, fmtNum, sum, ucfirst, aoiNormalize, cached, fetchJson, fetchBuffer, DEG };
})(typeof window !== 'undefined' ? window : globalThis);
