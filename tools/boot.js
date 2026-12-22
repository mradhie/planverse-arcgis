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
for (const f of ['core/util.js', 'core/providers.js', 'core/species.js', 'core/engines.js', 'snapshot.js', 'api.js']) {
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


module.exports = {};
