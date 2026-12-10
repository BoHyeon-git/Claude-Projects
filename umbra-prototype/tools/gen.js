// 레벨 후보 탐색기: 무작위 배치를 솔버로 거르고 지표가 좋은 것만 출력한다.
// 사용: node tools/gen.js [시드] [개수] [크기]
const C = require('../core.js');
let seed = +(process.argv[2] || 1);
const want = +(process.argv[3] || 5), N = +(process.argv[4] || 7);
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ri = k => Math.floor(rnd() * k);

function ascii(L, deg) {
  const m = L.maps[deg], n = L.n, sym = { pillar: 'P', tree: 'T', rock: 'R', box: 'B' };
  let s = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x, o = L.occluders.find(o => o.x === x && o.y === y);
      s += o ? sym[o.type] : i === L.start ? (m[i] === 1 ? 's' : 'S') : i === L.goal ? (m[i] === 1 ? 'g' : 'G') : m[i] === 1 ? '#' : '.';
    }
    s += '\n';
  }
  return s;
}
module.exports = { ascii };
if (require.main !== module) return;

let found = 0, tries = 0;
while (found < want && tries < 200000) {
  tries++;
  const objs = [], used = new Set();
  const k = 3 + ri(4);
  for (let i = 0; i < k; i++) {
    const x = ri(N), y = ri(N), key = x + ',' + y;
    if (used.has(key)) continue; used.add(key);
    const t = ['pillar', 'tree', 'tree', 'rock', 'box'][ri(5)];
    objs.push([t, x, y]);
  }
  const start = [ri(3), ri(3)], goal = [N - 1 - ri(2), N - 1 - ri(2)];
  if (used.has(start + '') || used.has(goal + '')) continue;
  const lvl = { n: N, objs, start, goal };
  const L = C.prepare(lvl);
  const sun = ri(181);
  if (L.maps[sun][L.start] !== 1) continue;
  if (C.isTrivial(L, sun)) continue;
  const r = C.solve(L, sun, L.start);
  if (!r.solvable) continue;
  const walks = r.phases.filter(p => p.type === 'walk').length;
  const sunPh = r.phases.filter(p => p.type === 'sun');
  const reversals = sunPh.slice(1).filter((p, i) => Math.sign(p.to.deg - p.from.deg) !== Math.sign(sunPh[i].to.deg - sunPh[i].from.deg)).length;
  if (walks < 3 || reversals < 1) continue;
  found++;
  console.log(JSON.stringify({ ...lvl, sun }), '\nwalks', walks, 'reversals', reversals, 'phases', r.phases.map(p => p.type === 'sun' ? `${p.from.deg}->${p.to.deg}` : 'W').join(' '));
  console.log(ascii(L, sun));
}
