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
  // 봄 기믹: 흐르는 구름(해를 따라 흘러감), 자라는 덩굴(하루가 지날수록 자람)
  { n: 7, objs: [['tree', 1, 0]], clouds: [[3, 3, 6, 5], [2, 5, 1, 4]], start: [1, 5], goal: [6, 1], sun: 95, tutorial: 'cloud' },
  { n: 7, objs: [['pillar', 0, 0], ['rock', 4, 3], ['pillar', 3, 0]], vines: [[3, 3, .3, 2.6], [6, 2, .3, 2.6]], start: [1, 1], goal: [6, 5], sun: 83, tutorial: 'vine' },
  { n: 7, objs: [['tree', 2, 2], ['box', 3, 1], ['rock', 5, 1]], clouds: [[1, 6, 4, 3], [-1, 6, 3, 2]], start: [0, 5], goal: [6, 0], sun: 58 },
  // 여름: 물체 밀기 (상자·화분을 끌면 한 칸)
  { season: 1, n: 7, objs: [['tree', 0, 5], ['tree', 6, 3]], movers: [['pot', 4, 1]], start: [0, 6], goal: [6, 0], sun: 157, tutorial: 'push' },
  { season: 1, n: 7, objs: [['tree', 2, 4], ['tree', 4, 2]], movers: [['crate', 5, 2]], start: [1, 5], goal: [5, 0], sun: 170 },
  { season: 1, n: 7, objs: [['tree', 1, 2], ['rock', 2, 0]], movers: [['crate', 0, 6]], start: [1, 6], goal: [6, 1], sun: 48 },
  { season: 1, n: 7, objs: [['pillar', 3, 4]], clouds: [[0, 1, 2, 1]], movers: [['pot', 4, 2]], start: [1, 1], goal: [6, 5], sun: 56 },
  { season: 1, n: 7, objs: [['box', 4, 4], ['box', 4, 6]], clouds: [[0, 2, 2, -1]], movers: [['pot', 0, 5]], start: [1, 1], goal: [6, 5], sun: 77 },
  // 가을: 물체 돌리기 (울타리·풍차를 탭하면 90°)
  { season: 2, n: 7, objs: [['box', 0, 0], ['tree', 1, 4], ['tree', 2, 2]], rotors: [['fence', 4, 3, 0]], start: [1, 5], goal: [5, 0], sun: 97, tutorial: 'rotate' },
  { season: 2, n: 7, objs: [['tree', 2, 0], ['tree', 2, 3]], rotors: [['fence', 3, 1, 0], ['fence', 1, 4, 0]], start: [0, 5], goal: [6, 0], sun: 151 },
  { season: 2, n: 7, objs: [['tree', 0, 4]], rotors: [['fence', 1, 3, 1], ['windmill', 4, 3, 1]], start: [0, 5], goal: [5, 0], sun: 167 },
  { season: 2, n: 7, objs: [['tree', 0, 3]], movers: [['pot', 0, 0]], rotors: [['fence', 1, 5, 1]], start: [0, 5], goal: [6, 1], sun: 144 },
  { season: 2, n: 7, objs: [['tree', 0, 2], ['tree', 3, 0]], movers: [['pot', 0, 5]], rotors: [['fence', 1, 4, 1]], start: [1, 6], goal: [5, 0], sun: 140 },
  // 겨울: 두 번째 광원 (달은 하늘에 고정, 등불은 반경 안을 비춤) — 두 빛 모두 가려진 칸만 그림자
  { season: 3, n: 7, objs: [['tree', 1, 6], ['tree', 1, 3], ['rock', 2, 1], ['box', 0, 1], ['tree', 4, 0]], moon: [89, 22], start: [1, 1], goal: [5, 5], sun: 46, tutorial: 'moon' },
  { season: 3, n: 7, objs: [['tree', 2, 3], ['tree', 6, 3], ['tree', 5, 2], ['tree', 2, 1], ['tree', 0, 5]], moon: [26, 26], start: [1, 5], goal: [5, 1], sun: 168 },
  { season: 3, n: 7, objs: [['pillar', 4, 5], ['tree', 0, 4], ['tree', 6, 0]], lanterns: [[2, 3, 2]], start: [0, 5], goal: [6, 1], sun: 123, tutorial: 'lantern' },
  { season: 3, n: 7, objs: [['pillar', 0, 3], ['tree', 5, 4], ['tree', 0, 6], ['tree', 1, 1], ['tree', 4, 2]], rotors: [['fence', 1, 4, 0]], moon: [34, 25], start: [1, 6], goal: [6, 0], sun: 47 },
  { season: 3, n: 7, objs: [['tree', 0, 3], ['pillar', 3, 0], ['tree', 0, 5], ['tree', 1, 4], ['tree', 1, 3]], movers: [['pot', 1, 6]], lanterns: [[5, 3, 3]], start: [0, 6], goal: [6, 0], sun: 153 },
];

const out = [];
const perSeason = [0, 0, 0, 0];
DEFS.forEach((d, i) => {
  const season = d.season || 0, id = `${season + 1}-${++perSeason[season]}`;
  d = { ...d, season };
  const L = C.prepare(d);
  if (L.mapAt(L.cfg0, d.sun)[L.start] !== 1) throw new Error(id + ': 시작 칸이 그림자가 아님');
  if (C.isTrivial(L, d.sun)) throw new Error(id + ': 해를 안 움직여도 풀림');
  const r = C.solve(L, d.sun, L.start);
  if (!r.solvable) throw new Error(id + ': 풀 수 없음');
  const onPath = new Set(r.states.map(s => s.cell));
  if (L.movers.length + L.rotors.length && C.solve(L, d.sun, L.start, L.cfg0, { frozen: true }).solvable) throw new Error(id + ': 물체를 안 움직여도 풀림');
  for (const [k, has] of [['push', L.movers.length], ['rotate', L.rotors.length]])
    if (has && C.solve(C.prepare({ ...d, lock: [k] }), d.sun, L.start).solvable) throw new Error(id + `: ${k} 없이도 풀림`);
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
    if (k < 9 && L.mapAt(L.cfg0, 90)[c] !== 2 && !(d.clouds || []).length && c !== L.start && c !== L.goal && !ff.includes(c)) deco.push([c % n, (c / n) | 0]);
  }
  const walks = r.phases.filter(p => p.type === 'walk').length;
  console.log(id, `${n}x${n}`, '구간', r.phases.length, '걷기', walks, '도달칸', counts.size, '반딧불', ff.map(c => [c % n, (c / n) | 0].join(',')).join(' '));
  out.push({ id, ...d, fireflies: ff.map(c => [c % n, (c / n) | 0]), deco, par: r.phases.length });
});
const js = '/* 자동 생성: node tools/build-levels.js — 직접 고치지 말고 DEFS를 고칠 것.\n   유니티 LevelData(ScriptableObject)와 같은 필드 구성. */\nwindow.UMBRA_LEVELS = ' + JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{') + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'levels.js'), js);
console.log('levels.js 작성:', out.length, '스테이지');
