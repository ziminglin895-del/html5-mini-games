// =====================================================================
// build/adjcheck.js — 邻接表诊断 + 距离阈值方案验证
// 用法: node build/adjcheck.js
// 对比「当前 arc 邻接」与「距离阈值邻接」，列出伪邻接/漏接，供决策
// =====================================================================
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../src/data.js', 'utf8');
eval(src + '\n;globalThis.__WD = WORLD_DATA;');
const countries = __WD.countries;

const THRESH = 0.6;   // 邻接判定阈值（度）。~67km，覆盖海峡，排除跨洋/跨洲

const byKey = Object.fromEntries(countries.map(c => [c.key, c.name]));

// ---- 预计算：各国外包络 + 全部边界点 ----
const box = {};          // key -> [minLon,minLat,maxLon,maxLat]
const pts = {};          // key -> Float64Array [lon0,lat0,lon1,lat1,...]
for (const c of countries) {
  let mLo = 1e9, mLa = 1e9, MHi = -1e9, MHa = -1e9;
  const arr = [];
  for (const poly of c.polys) for (const ring of poly) for (const [lo, la] of ring) {
    if (lo < mLo) mLo = lo; if (lo > MHi) MHi = lo;
    if (la < mLa) mLa = la; if (la > MHa) MHa = la;
    arr.push(lo, la);
  }
  box[c.key] = [mLo, mLa, MHi, MHa];
  pts[c.key] = Float64Array.from(arr);
}

// 盒间距（跨日界线安全处理：用最小经度差）
function boxDist(ka, kb) {
  const A = box[ka], B = box[kb];
  let dLo, dLa;
  // 经度：考虑跨越 ±180 的可能
  const spans = [[A[0], A[2], B[0], B[2]], [A[0], A[2], B[0] + 360, B[2] + 360], [A[0] - 360, A[2] - 360, B[0], B[2]]];
  dLo = Infinity;
  for (const [a0, a1, b0, b1] of spans) {
    const d = a1 < b0 ? b0 - a1 : (b1 < a0 ? a0 - b1 : 0);
    if (d < dLo) dLo = d;
  }
  dLa = A[1] > B[3] ? A[1] - B[3] : (B[1] > A[3] ? B[1] - A[3] : 0);
  return Math.max(dLo, dLa);
}

// 点集最近距离（平方），提前退出
function minDist2(ka, kb, cap) {
  const PA = pts[ka], PB = pts[kb], cap2 = cap * cap;
  let best = Infinity;
  for (let i = 0; i < PA.length; i += 2) {
    const x = PA[i], y = PA[i + 1];
    for (let j = 0; j < PB.length; j += 2) {
      let dx = PB[j] - x, dy = PB[j + 1] - y;
      if (dx > 180) dx -= 360; else if (dx < -180) dx += 360;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) { best = d2; if (best <= cap2) return 0; }
    }
  }
  return best;
}

// ---- 计算距离邻接 ----
const distAdj = new Map();
const list = countries.map(c => c.key);
const n = list.length;
for (let i = 0; i < n; i++) {
  const a = list[i];
  for (let j = i + 1; j < n; j++) {
    const b = list[j];
    if (boxDist(a, b) > THRESH) continue;
    if (minDist2(a, b, THRESH) === 0) {
      if (!distAdj.has(a)) distAdj.set(a, new Set());
      if (!distAdj.has(b)) distAdj.set(b, new Set());
      distAdj.get(a).add(b); distAdj.get(b).add(a);
    }
  }
}

// ---- 对比 ----
const cur = new Map();
for (const c of countries) cur.set(c.key, new Set(c.adj));
const MAJORS = [['276','德国'],['jap','日本'],['sov','苏联'],['156','中国'],['ita','意大利'],['840','美国'],['826','英国'],['fra','法国'],['616','波兰']];

console.log('阈值 = ' + THRESH + '°\n');
for (const [k, name] of MAJORS) {
  const cset = cur.get(k) || new Set();
  const dset = distAdj.get(k) || new Set();
  const fake = [...cset].filter(x => !dset.has(x) && byKey[x]);       // 当前有、距离无 = 伪邻接
  const missing = [...dset].filter(x => !cset.has(x));                  // 距离有、当前无 = 漏接
  const keep = [...cset].filter(x => dset.has(x));
  console.log(`◆ ${name}(${k})`);
  if (fake.length) console.log(`  伪邻接(${fake.length}): ${fake.map(x => byKey[x] || x).join(', ')}`);
  if (missing.length) console.log(`  漏接(${missing.length}): ${missing.map(x => byKey[x] || x).join(', ')}`);
  console.log(`  保留(${keep.length}): ${keep.map(x => byKey[x] || x).join(', ')}`);
  console.log('');
}
console.log('伪邻接总数(含非主要国): ' + [...cur.keys()].reduce((s, k) => s + [...cur.get(k)].filter(x => distAdj.has(k) && !distAdj.get(k).has(x) && byKey[x]).length, 0));
