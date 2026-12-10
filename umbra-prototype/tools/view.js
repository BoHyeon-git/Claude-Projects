// 레벨을 여러 태양 각도에서 ASCII로 보기: node tools/view.js '<레벨 JSON>' [각도...]
const C = require('../core.js'), { ascii } = require('./gen.js');
const lvl = JSON.parse(process.argv[2]);
const L = C.prepare(lvl);
const degs = process.argv.slice(3).map(Number);
const rows = degs.map(d => ascii(L, d).trim().split('\n'));
console.log(degs.map(d => String(d).padEnd(L.n + 3)).join(''));
for (let y = 0; y < L.n; y++) console.log(rows.map(r => r[y] + '   ').join(''));
const r = C.solve(L, lvl.sun, L.start);
console.log('trivial', C.isTrivial(L, lvl.sun), 'solvable', r.solvable, r.phases && r.phases.map(p => p.type === 'sun' ? `${p.from.deg}->${p.to.deg}` : 'W').join(' '));
