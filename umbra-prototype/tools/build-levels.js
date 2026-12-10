// 레벨 원본(아래 DEFS)을 검증하고 반딧불 위치를 고른 뒤 levels.js로 굽는다.
// 사용: node tools/build-levels.js
const fs = require('fs'), path = require('path'), C = require('../core.js');
const DEFS = [
  // 1-1 태양만 움직이면 나무 그림자가 다리가 된다 (움브 자동 이동)
  { n: 6, objs: [['tree', 1, 4]], start: [2, 4], goal: [5, 1], sun: 60, autoWalk: true, tutorial: 'drag' },
  // 1-2 갈래길: 탭으로 목적지를 고른다
  { n: 7, objs: [['tree', 1, 5], ['tree', 4, 1], ['rock', 3, 3]], start: [2, 5], goal: [6, 0], sun: 45, tutorial: 'tap' },
  // 1-3 해를 바로 옮기면 발밑을 잃는다 → 흩어짐과 되감기를 배운다
  { n: 7, objs: [['tree', 1, 5], ['pillar', 4, 2]], start: [3, 5], goal: [6, 1], sun: 40, tutorial: 'rewind' },
  { n: 8, objs: [['tree', 2, 6], ['pillar', 3, 3], ['tree', 0, 4]], start: [0, 5], goal: [7, 0], sun: 97 },
  { n: 8, objs: [['rock', 6, 7], ['tree', 2, 4], ['pillar', 3, 7]], start: [0, 7], goal: [6, 0], sun: 162 },
  { n: 8, objs: [['tree', 2, 5], ['box', 5, 2], ['rock', 1, 6], ['pillar', 0, 5]], start: [0, 6], goal: [6, 0], sun: 105 },
  { n: 8, objs: [['tree', 1, 5], ['tree', 4, 5], ['tree', 4, 3], ['tree', 4, 1], ['tree', 3, 5]], start: [0, 7], goal: [7, 0], sun: 151 },
  { n: 8, objs: [['pillar', 5, 3], ['tree', 7, 5], ['tree', 2, 6], ['rock', 4, 5]], start: [1, 7], goal: [6, 1], sun: 166 },
  { n: 8, objs: [['box', 2, 0], ['pillar', 6, 5], ['box', 5, 2], ['pillar', 3, 6], ['tree', 4, 0]], start: [2, 1], goal: [6, 7], sun: 161 },
  { n: 8, objs: [['pillar', 0, 2], ['tree', 5, 0], ['tree', 1, 7], ['pillar', 0, 7], ['pillar', 3, 7]], start: [1, 1], goal: [6, 7], sun: 10 },
];

const out = [];
DEFS.forEach((d, i) => {
  const L = C.prepare(d), id = `1-${i + 1}`;
  if (L.maps[d.sun][L.start] !== 1) throw new Error(id + ': 시작 칸이 그림자가 아님');
  if (C.isTrivial(L, d.sun)) throw new Error(id + ': 해를 안 움직여도 풀림');
  const r = C.solve(L, d.sun, L.start);
  if (!r.solvable) throw new Error(id + ': 풀 수 없음');
  const onPath = new Set(r.states.map(s => s.cell));
  const counts = C.reachableCells(L, d.sun);
  const n = d.n, dist = (a, b) => Math.abs(a % n - b % n) + Math.abs(((a / n) | 0) - ((b / n) | 0));
  // 반딧불: 해법 경로 밖, 설 수 있는 각도가 적은(아슬아슬한) 칸, 서로 떨어지게
  const cand = [...counts.entries()].filter(([c]) => c !== L.start && c !== L.goal && !onPath.has(c)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const ff = [];
  for (const [c] of cand) if (ff.length < 3 && ff.every(f => dist(f, c) >= 3)) ff.push(c);
  for (const [c] of [...counts.entries()].filter(([c]) => c !== L.start && c !== L.goal).sort((a, b) => a[1] - b[1]))
    if (ff.length < 3 && !ff.includes(c)) ff.push(c);
  // 장식 풀숲: 빈 칸 중 결정적으로 몇 개
  const deco = [];
  for (let c = 0, k = i * 7 + 3; c < n * n && deco.length < 3; c++) {
    k = (k * 37 + 11) % 101;
    if (k < 9 && !L.occ[c] && c !== L.start && c !== L.goal && !ff.includes(c)) deco.push([c % n, (c / n) | 0]);
  }
  const walks = r.phases.filter(p => p.type === 'walk').length;
  console.log(id, `${n}x${n}`, '구간', r.phases.length, '걷기', walks, '도달칸', counts.size, '반딧불', ff.map(c => [c % n, (c / n) | 0].join(',')).join(' '));
  out.push({ id, ...d, fireflies: ff.map(c => [c % n, (c / n) | 0]), deco, par: r.phases.length });
});
const js = '/* 자동 생성: node tools/build-levels.js — 직접 고치지 말고 DEFS를 고칠 것.\n   유니티 LevelData(ScriptableObject)와 같은 필드 구성. */\nwindow.UMBRA_LEVELS = ' + JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{') + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'levels.js'), js);
console.log('levels.js 작성:', out.length, '스테이지');
