// 8x8 후보를 많이 뽑아 지표만 한 줄씩 출력
const C = require('../core.js');
let seed = +(process.argv[2] || 1); const want = +(process.argv[3] || 30), N = +(process.argv[4] || 8);
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ri = k => Math.floor(rnd() * k);
let found = 0;
while (found < want) {
  const objs = [], used = new Set(), k = 3 + ri(4);
  for (let i = 0; i < k; i++) { const x = ri(N), y = ri(N), key = x + ',' + y; if (used.has(key)) continue; used.add(key); objs.push([['pillar', 'tree', 'tree', 'rock', 'box'][ri(5)], x, y]); }
  // 시작은 왼쪽 모서리 근처, 목표는 오른쪽 모서리 근처 (화면 좌→우 횡단) 또는 앞쪽
  const side = ri(2);
  const start = side ? [ri(2), N - 1 - ri(3)] : [ri(3), ri(3)];
  const goal = side ? [N - 1 - ri(2), ri(3)] : [N - 1 - ri(2), N - 1 - ri(2)];
  if (used.has(start + '') || used.has(goal + '')) continue;
  const lvl = { n: N, objs, start, goal }, L = C.prepare(lvl), sun = 10 + ri(161);
  if (L.maps[sun][L.start] !== 1 || C.isTrivial(L, sun)) continue;
  const r = C.solve(L, sun, L.start); if (!r.solvable) continue;
  const walks = r.phases.filter(p => p.type === 'walk').length;
  if (walks < 2) continue;
  const cells = C.reachableCells(L, sun).size;
  found++;
  console.log(walks, cells, JSON.stringify({ ...lvl, sun }), r.phases.map(p => p.type === 'sun' ? `${p.from.deg}->${p.to.deg}` : 'W').join(' '));
}
