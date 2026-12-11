// 계절 기믹 레벨 후보 탐색기: 기믹이 '꼭 필요한' 배치만 남긴다.
// 사용: node tools/gen2.js <기믹> [시드] [개수] [크기] [최소구간]
//   기믹: cloud | vine | push | rotate | moon | lantern | push+cloud | rotate+push | moon+rotate | lantern+push
const C = require('../core.js');
const [kind = 'push', seedArg = '1', wantArg = '5', nArg = '7', minPh = '3'] = process.argv.slice(2);
let seed = +seedArg; const want = +wantArg, N = +nArg, MINP = +minPh;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ri = k => Math.floor(rnd() * k);
const kinds = kind.split('+');

function valid(L, r) { // 해법 경로가 이 레벨 규칙에서도 성립하는가
  return r.states.every((s, i) => s.cell === L.goal || L.mapAt(s.cfg, s.deg)[s.cell] === 1);
}
function candidate() {
  const used = new Set(), objs = [], lv = { n: N, objs };
  const free = () => { for (let k = 0; k < 50; k++) { const x = ri(N), y = ri(N), key = x + ',' + y; if (!used.has(key)) { used.add(key); return [x, y]; } } return null; };
  const side = ri(2);
  lv.start = side ? [ri(2), N - 1 - ri(2)] : [ri(2), ri(2)];
  lv.goal = side ? [N - 1 - ri(2), ri(2)] : [N - 1 - ri(2), N - 1 - ri(2)];
  used.add(lv.start + ''); used.add(lv.goal + '');
  const statics = kinds.includes('moon') ? 5 + ri(4) : kinds.includes('lantern') ? 3 + ri(3) : 1 + ri(3);
  for (let i = 0; i < statics; i++) { const p = free(); if (p) objs.push([['pillar', 'tree', 'tree', 'rock', 'box'][ri(5)], ...p]); }
  if (kinds.includes('cloud')) lv.clouds = Array.from({ length: 1 + ri(2) }, () => [ri(N + 2) - 1, ri(N + 2) - 1, ri(N + 2) - 1, ri(N + 2) - 1]);
  if (kinds.includes('vine')) lv.vines = Array.from({ length: 1 + ri(2) }, () => { const p = free(); return p ? [...p, .3, 2.6] : null; }).filter(Boolean);
  if (kinds.includes('push')) { const p = free(); lv.movers = [[ri(2) ? 'crate' : 'pot', ...p]]; }
  if (kinds.includes('rotate')) {
    lv.rotors = [];
    const k = kinds.length > 1 ? 1 : 1 + ri(2);
    for (let i = 0; i < k; i++) {
      const t = ri(2) ? 'fence' : 'windmill', x = 1 + ri(N - 2), y = 1 + ri(N - 2), rot = ri(2);
      const cells = t === 'fence' ? (rot ? [[x, y - 1], [x, y], [x, y + 1]] : [[x - 1, y], [x, y], [x + 1, y]]) : [[x, y]];
      if (cells.some(c => used.has(c + ''))) continue;
      cells.forEach(c => used.add(c + ''));
      lv.rotors.push([t, x, y, rot]);
    }
    if (!lv.rotors.length) return null;
  }
  if (kinds.includes('moon')) lv.moon = [20 + ri(141), 20 + ri(16)];
  if (kinds.includes('lantern')) { const p = free(); lv.lanterns = [[...p, 2 + ri(2)]]; }
  lv.sun = 5 + ri(171);
  return lv;
}
function check(lv) {
  const L = C.prepare(lv);
  if (L.mapAt(L.cfg0, lv.sun)[L.start] !== 1 || C.isTrivial(L, lv.sun)) return null;
  const movable = L.movers.length + L.rotors.length > 0;
  if (movable && C.solve(L, lv.sun, L.start, L.cfg0, { frozen: true }).solvable) return null; // 물체를 안 움직여도 풀림
  const r = C.solve(L, lv.sun, L.start);
  if (!r.solvable || r.phases.length < MINP) return null;
  if (kinds.includes('cloud') && C.solve(C.prepare({ ...lv, clouds: [] }), lv.sun, L.start).solvable) return null;
  if (kinds.includes('vine')) { const L2 = C.prepare({ ...lv, vines: lv.vines.map(([x, y]) => [x, y, C.vineHeight({ h0: .3, h1: 2.6 }, lv.sun), C.vineHeight({ h0: .3, h1: 2.6 }, lv.sun)]) }); if (C.solve(L2, lv.sun, L.start).solvable) return null; }
  for (const k of ['moon', 'lantern']) if (kinds.includes(k)) {
    const L2 = C.prepare({ ...lv, [k === 'moon' ? 'moon' : 'lanterns']: k === 'moon' ? null : [] });
    const r2 = C.solve(L2, lv.sun, L2.start);
    if (r2.solvable && valid(L, r2)) return null; // 두 번째 빛이 없어도 같은 해법
  }
  if (movable && !r.phases.some(p => p.type === 'obj')) return null;
  for (const [k, has] of [['push', L.movers.length], ['rotate', L.rotors.length]])
    if (has && C.solve(C.prepare({ ...lv, lock: [k] }), lv.sun, L.start).solvable) return null; // 이 기믹 없이도 풀림
  return r;
}
let found = 0, tries = 0;
while (found < want && tries < 20000) {
  tries++;
  const lv = candidate(); if (!lv) continue;
  let r; try { r = check(lv); } catch (e) { continue; }
  if (!r) continue;
  found++;
  console.log(r.phases.length, JSON.stringify(lv), r.phases.map(p => p.type === 'sun' ? `${p.from.deg}->${p.to.deg}` : p.type === 'obj' ? 'OBJ' : 'W').join(' '));
}
console.error('tries', tries);
