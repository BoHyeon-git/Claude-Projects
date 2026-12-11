/* Umbra 코어 규칙 — 렌더링과 무관한 순수 로직.
   유니티 이식 시 대응: ShadowGrid(그림자 판정), GimmickBase 파생들(구름·덩굴·상자·울타리·풍차·달·등불),
   UmbraAgent의 A*, 레벨 제작 도구의 자동 솔버.
   브라우저(window.UmbraCore)와 Node(require) 양쪽에서 쓴다.

   계절 기믹
   - 봄   구름(cloud): 해(=하루의 시간)가 움직이면 함께 흘러가는 공중 가림막
          덩굴(vine): 하루가 지날수록 자라는 기둥 (해를 되돌리면 시간이 거꾸로 가니 다시 줄어든다)
   - 여름 밀기(mover): 상자·화분을 끌면 한 칸 이동
   - 가을 돌리기(rotor): 울타리·풍차를 탭하면 90° 회전
   - 겨울 두 번째 광원: 달(moon, 하늘에 고정된 두 번째 방향광), 등불(lantern, 반경 안을 비추는 점광원)
          두 빛 모두에게서 가려진 칸만 그림자다. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;

  // 고정 가림막: r = 바닥 발자국 반폭(칸), h = 높이(칸)
  const OCC = {
    pillar: { r: 0.5, h: 2.2 },
    tree:   { r: 0.5, h: 2.6 },
    rock:   { r: 0.42, h: 0.6 },
    box:    { r: 0.5, h: 1.0 },
    pine:   { r: 0.45, h: 2.4 },
  };
  const MOVER = { crate: { r: 0.45, h: 1.0 }, pot: { r: 0.36, h: 1.7 } };
  const CLOUD = { rx: 0.95, ry: 0.7, z0: 1.7, z1: 2.1 };
  const LANTERN_H = 1.15;

  function sunElevation(deg) { return (18 + 50 * Math.sin(deg * DEG)) * DEG; }
  function sunDir(deg) { const a = (135 + deg) * DEG; return [Math.cos(a), Math.sin(a)]; }

  /* ───── 레벨 준비 ───── */
  function prepare(level) {
    const n = level.n, NN = n * n;
    const occ = new Uint8Array(NN), statics = [];
    for (const [type, x, y, h] of level.objs || []) {
      const o = OCC[type];
      statics.push(box(x + .5, y + .5, o.r, o.r, 0, h || o.h));
      occ[y * n + x] = 1;
    }
    const vines = (level.vines || []).map(([x, y, h0, h1]) => { occ[y * n + x] = 1; return { x, y, h0, h1 }; });
    const lanterns = (level.lanterns || []).map(([x, y, r]) => {
      occ[y * n + x] = 1;
      const post = box(x + .5, y + .5, 0.15, 0.15, 0, 1.0); post.lantern = true; statics.push(post);
      return { x, y, r, lx: x + .5, ly: y + .5 };
    });
    const clouds = (level.clouds || []).map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1 }));
    const movers = (level.movers || []).map(([type, x, y]) => ({ type, x, y }));
    const rotors = (level.rotors || []).map(([type, x, y, rot]) => ({ type, x, y, rot: rot || 0 }));
    // 설정(cfg) = 움직이는 물체들의 상태. 상자: 칸 번호(NN 가지), 회전체: 0/1
    const radix = [...movers.map(() => NN), ...rotors.map(() => 2)];
    let cfgCount = 1; for (const r of radix) cfgCount *= r;
    const L = {
      src: level, n, NN, occ, statics, vines, lanterns, clouds, movers, rotors, radix, cfgCount,
      start: level.start[1] * n + level.start[0],
      goal: level.goal[1] * n + level.goal[0],
      range: level.range || [0, 180],
      moon: level.moon ? { deg: level.moon[0], tan: Math.tan(level.moon[1] * DEG), dir: sunDir(level.moon[0]) } : null,
      cache: new Map(), dec: new Map(), trans: new Map(),
    };
    L.cfg0 = encode(L, [...movers.map(m => m.y * n + m.x), ...rotors.map(r => r.rot)]);
    L.mapAt = (cfg, deg) => mapAt(L, cfg, deg);
    return L;
  }
  function box(cx, cy, rx, ry, z0, z1) { return { cx, cy, rx: rx + 1e-3, ry: ry + 1e-3, z0, z1 }; }

  function encode(L, arr) { let k = 0; for (let i = 0; i < arr.length; i++) k = k * L.radix[i] + arr[i]; return k; }
  function decode(L, k) {
    let a = L.dec.get(k); if (a) return a;
    a = new Array(L.radix.length);
    let v = k; for (let i = L.radix.length - 1; i >= 0; i--) { a[i] = v % L.radix[i]; v = (v / L.radix[i]) | 0; }
    L.dec.set(k, a); return a;
  }

  // 회전체가 차지하는 칸: 울타리는 가운데 + 양옆 2칸(가로 또는 세로), 풍차는 기둥 1칸
  function rotorCells(L, r, rot) {
    const n = L.n, c = r.y * n + r.x;
    if (r.type !== 'fence') return [c];
    return rot === 0 ? [c - 1, c, c + 1] : [c - n, c, c + n];
  }
  function rotorBoxes(r, rot) {
    const cx = r.x + .5, cy = r.y + .5, along = (a, b) => rot === 0 ? [a, b] : [b, a];
    if (r.type === 'fence') { const [rx, ry] = along(1.45, 0.1); return [box(cx, cy, rx, ry, 0, 1.1)]; }
    // 풍차: 기둥 + 수직 평면에 놓인 십자 날개 (날개는 공중에 떠 있어 그림자가 떨어져 생긴다)
    const [ax, ay] = along(1.4, 0.07), [bx, by] = along(0.11, 0.07);
    return [box(cx, cy, 0.28, 0.28, 0, 2.0), box(cx, cy, ax, ay, 1.95, 2.2), box(cx, cy, bx, by, 0.7, 3.4)];
  }

  // 시간(해 각도)에 따라 바뀌는 것: 구름 위치, 덩굴 높이
  function cloudPos(c, deg) { const t = deg / 180; return [c.x0 + (c.x1 - c.x0) * t, c.y0 + (c.y1 - c.y0) * t]; }
  function vineHeight(v, deg) { return v.h0 + (v.h1 - v.h0) * (deg / 180); }

  function sceneAt(L, cfg, deg) {
    const arr = decode(L, cfg), n = L.n, boxes = L.statics.slice(), occ = L.occ.slice();
    for (const v of L.vines) boxes.push(box(v.x + .5, v.y + .5, 0.32, 0.32, 0, vineHeight(v, deg)));
    for (const c of L.clouds) { const [x, y] = cloudPos(c, deg); boxes.push(box(x, y, CLOUD.rx, CLOUD.ry, CLOUD.z0, CLOUD.z1)); }
    L.movers.forEach((m, i) => {
      const c = arr[i], o = MOVER[m.type];
      boxes.push(box(c % n + .5, ((c / n) | 0) + .5, o.r, o.r, 0, o.h)); occ[c] = 1;
    });
    L.rotors.forEach((r, j) => {
      const rot = arr[L.movers.length + j];
      boxes.push(...rotorBoxes(r, rot));
      for (const c of rotorCells(L, r, rot)) occ[c] = 1;
    });
    return { boxes, occ };
  }

  // 그림자 지도: 0 빛, 1 그림자(걸을 수 있음), 2 물체가 선 칸, 3 달빛(해는 가렸지만 달이 비춤), 4 등불빛
  function mapAt(L, cfg, deg) {
    let byDeg = L.cache.get(cfg);
    if (!byDeg) { byDeg = new Array(181); L.cache.set(cfg, byDeg); }
    return byDeg[deg] || (byDeg[deg] = computeMap(L, cfg, deg));
  }
  function computeMap(L, cfg, deg) {
    const n = L.n, map = new Uint8Array(n * n), { boxes, occ } = sceneAt(L, cfg, deg);
    const [sx, sy] = sunDir(deg), tanE = Math.tan(sunElevation(deg));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (occ[i]) { map[i] = 2; continue; }
      const px = x + .5, py = y + .5;
      if (!blockedDir(px, py, sx, sy, tanE, boxes)) continue;              // 햇빛
      if (L.moon && !blockedDir(px, py, L.moon.dir[0], L.moon.dir[1], L.moon.tan, boxes)) { map[i] = 3; continue; }
      if (L.lanterns.some(l => litByLantern(px, py, l, boxes))) { map[i] = 4; continue; }
      map[i] = 1;
    }
    return map;
  }
  function slab(p, d, lo, hi, t) {
    if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
    let a = (lo - p) / d, b = (hi - p) / d;
    if (a > b) { const s = a; a = b; b = s; }
    t[0] = Math.max(t[0], a); t[1] = Math.min(t[1], b);
    return t[0] <= t[1];
  }
  const T = [0, 0];
  // 칸 중심(바닥)에서 방향광 쪽으로 쏜 광선이 상자 [z0,z1]에 막히는가
  function blockedDir(px, py, dx, dy, tanE, boxes) {
    for (const b of boxes) {
      T[0] = -Infinity; T[1] = Infinity;
      if (!slab(px, dx, b.cx - b.rx, b.cx + b.rx, T) || !slab(py, dy, b.cy - b.ry, b.cy + b.ry, T)) continue;
      const t0 = Math.max(T[0], 0);
      if (t0 <= T[1] && t0 * tanE <= b.z1 && T[1] * tanE >= b.z0) return true;
    }
    return false;
  }
  function litByLantern(px, py, l, boxes) {
    const dx = l.lx - px, dy = l.ly - py, D = Math.hypot(dx, dy);
    if (D > l.r) return false;
    const ux = dx / D, uy = dy / D, k = LANTERN_H / D;
    for (const b of boxes) {
      if (b.lantern && Math.abs(b.cx - l.lx) < .01 && Math.abs(b.cy - l.ly) < .01) continue;
      T[0] = -Infinity; T[1] = Infinity;
      if (!slab(px, ux, b.cx - b.rx, b.cx + b.rx, T) || !slab(py, uy, b.cy - b.ry, b.cy + b.ry, T)) continue;
      const t0 = Math.max(T[0], 0), t1 = Math.min(T[1], D);
      if (t0 <= t1 && t0 * k <= b.z1 && t1 * k >= b.z0) return false;
    }
    return true;
  }

  /* ───── 물체 조작 ───── */
  // cfg에서 가능한 조작 목록 (움브 위치와 무관한 부분만 캐시). blocks = 새로 차지하는 칸
  function transitions(L, cfg) {
    let list = L.trans.get(cfg); if (list) return list;
    list = [];
    const arr = decode(L, cfg), n = L.n, occ = mapAt(L, cfg, 90);
    const lock = L.src.lock || []; // 검증용: 특정 기믹을 잠가 '꼭 필요한지' 본다
    if (!lock.includes('push')) L.movers.forEach((m, i) => {
      const c = arr[i], x = c % n, y = (c / n) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
        const t = ny * n + nx; if (occ[t] === 2 || t === L.goal) continue;
        const a2 = arr.slice(); a2[i] = t;
        list.push({ kind: 'push', obj: i, dir: [dx, dy], to: encode(L, a2), blocks: [t] });
      }
    });
    if (!lock.includes('rotate')) L.rotors.forEach((r, j) => {
      const k = L.movers.length + j, rot = arr[k], nr = 1 - rot;
      const now = new Set(rotorCells(L, r, rot)), cells = rotorCells(L, r, nr);
      const ok = cells.every(c => c >= 0 && c < L.NN && Math.abs(c % n - r.x) + Math.abs(((c / n) | 0) - r.y) <= 1
        && (now.has(c) || (occ[c] !== 2 && c !== L.goal)));
      if (!ok) return;
      const a2 = arr.slice(); a2[k] = nr;
      list.push({ kind: 'rotate', obj: j, to: encode(L, a2), blocks: cells.filter(c => !now.has(c)) });
    });
    L.trans.set(cfg, list);
    return list;
  }

  function neighbors(n, c) {
    const x = c % n, y = (c / n) | 0, out = [];
    if (x > 0) out.push(c - 1);
    if (x < n - 1) out.push(c + 1);
    if (y > 0) out.push(c - n);
    if (y < n - 1) out.push(c + n);
    return out;
  }

  // A*: 그림자 칸끼리만 이동. 목표(씨앗) 칸은 빛이어도 들어갈 수 있다.
  function findPath(L, map, from, to) {
    const n = L.n;
    const ok = c => map[c] === 1 || (c === L.goal && map[c] !== 2);
    if (from === to) return [from];
    if (!ok(to)) return null;
    const h = c => Math.abs((c % n) - (to % n)) + Math.abs(((c / n) | 0) - ((to / n) | 0));
    const g = new Map([[from, 0]]), prev = new Map(), open = [[h(from), from]], closed = new Set();
    while (open.length) {
      open.sort((a, b) => a[0] - b[0]);
      const [, c] = open.shift();
      if (c === to) {
        const path = [c];
        let p = c; while (prev.has(p)) { p = prev.get(p); path.unshift(p); }
        return path;
      }
      if (closed.has(c)) continue;
      closed.add(c);
      if (c === L.goal) continue;
      for (const nb of neighbors(n, c)) {
        if (!ok(nb) || closed.has(nb)) continue;
        const ng = g.get(c) + 1;
        if (ng < (g.has(nb) ? g.get(nb) : Infinity)) { g.set(nb, ng); prev.set(nb, c); open.push([ng + h(nb), nb]); }
      }
    }
    return null;
  }

  function reachable(L, map, from) {
    const seen = new Set([from]), q = [from];
    while (q.length) {
      const c = q.shift();
      for (const nb of neighbors(L.n, c)) if (!seen.has(nb) && (map[nb] === 1 || nb === L.goal)) {
        seen.add(nb); if (nb !== L.goal) q.push(nb);
      }
    }
    return seen;
  }

  /* ───── 자동 솔버 ─────
     상태 = (설정, 태양 각도 1°, 움브 칸, 마지막 행동 종류). 행동 종류(해·걷기·물체)가 바뀔 때만 비용 1인 0-1 BFS로
     '구간 수가 가장 적은' 해법을 찾는다. 해를 옮기거나 물체를 움직여도 움브 발밑은 그림자로 남아 있어야 한다.
     opts.frozen: 물체를 못 움직이게 (기믹이 꼭 필요한지 검사할 때) */
  const MODES = 3;
  function explore(L, deg, cell, cfg, opts = {}) {
    const NN = L.NN, D = 181, [lo, hi] = L.range, frozen = !!opts.frozen;
    const total = (frozen ? 1 : L.cfgCount) * D * NN * MODES;
    if (total > 40e6) throw new Error('상태 공간이 너무 큼: ' + total);
    const cfgIx = frozen ? () => 0 : c => c;
    const key = (c, d, x, m) => ((cfgIx(c) * D + d) * NN + x) * MODES + m;
    // 같은 레벨에서 반복 호출(안내 갱신)할 때 큰 배열을 다시 만들지 않는다
    if (!L.buf || L.buf.total !== total) L.buf = { total, dist: new Int32Array(total), prev: new Int32Array(total) };
    const dist = L.buf.dist.fill(1 << 30), prev = L.buf.prev.fill(-1);
    const cfgOf = frozen ? () => cfg : k => (k / (D * NN * MODES)) | 0;
    deg = Math.round(deg);
    const map0 = mapAt(L, cfg, deg);
    if (map0[cell] !== 1 && cell !== L.goal) return { solvable: false, visited: 0 };
    let dq = [], next = [], head = 0, cur = 0, end = -1, visited = 0;
    for (let m = 0; m < MODES; m++) { const k = key(cfg, deg, cell, m); dist[k] = 0; dq.push(k); }
    const relax = (k, nk, w) => { const nd = dist[k] + w; if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; (w ? next : dq).push(nk); } };
    const cells = opts.collect ? new Map() : null, seen = opts.collect ? new Uint8Array(total / MODES) : null;
    while (true) {
      if (head >= dq.length) { if (!next.length) break; dq = next; next = []; head = 0; cur++; }
      const k = dq[head++];
      if (dist[k] !== cur) continue;
      visited++;
      const m = k % MODES, r = (k / MODES) | 0, c = r % NN, d = ((r / NN) | 0) % D, cf = cfgOf(k);
      if (cells && !seen[r]) { seen[r] = 1; cells.set(c, (cells.get(c) || 0) + 1); }
      if (c === L.goal) { if (!opts.collect) { end = k; break; } continue; }
      const map = mapAt(L, cf, d);
      for (const nd of [d - 1, d + 1]) {
        if (nd < lo || nd > hi || mapAt(L, cf, nd)[c] !== 1) continue;
        relax(k, key(cf, nd, c, 0), m === 0 ? 0 : 1);
      }
      for (const nb of neighbors(L.n, c)) {
        if (map[nb] !== 1 && !(nb === L.goal && map[nb] !== 2)) continue;
        relax(k, key(cf, d, nb, 1), m === 1 ? 0 : 1);
      }
      if (!frozen) for (const t of transitions(L, cf)) {
        if (t.blocks.includes(c) || mapAt(L, t.to, d)[c] !== 1) continue;
        relax(k, key(t.to, d, c, 2), m === 2 ? 0 : 1);
      }
    }
    if (opts.collect) return { cells };
    if (end < 0) return { solvable: false, visited };
    const states = [];
    for (let k = end; k !== -1; k = prev[k]) { const r = (k / MODES) | 0; states.unshift({ cfg: cfgOf(k), deg: ((r / NN) | 0) % D, cell: r % NN }); }
    while (states.length > 1 && states[0].deg === states[1].deg && states[0].cell === states[1].cell && states[0].cfg === states[1].cfg) states.shift();
    const phases = [];
    for (let i = 1; i < states.length; i++) {
      const a = states[i - 1], b = states[i];
      const type = b.cfg !== a.cfg ? 'obj' : b.cell !== a.cell ? 'walk' : 'sun';
      const last = phases[phases.length - 1];
      const act = type === 'obj' ? transitions(L, a.cfg).find(t => t.to === b.cfg) : null;
      if (last && last.type === type) { last.to = b; if (act) last.acts.push(act); }
      else phases.push({ type, from: a, to: b, acts: act ? [act] : [] });
    }
    return { solvable: true, states, phases, visited };
  }
  function solve(L, deg, cell, cfg = L.cfg0, opts) { return explore(L, deg, cell, cfg, opts); }

  function isTrivial(L, deg) { return !!findPath(L, mapAt(L, L.cfg0, Math.round(deg)), L.start, L.goal); }

  // 도달 가능한 칸 → 그 칸에 설 수 있는 (각도, 설정) 수. 적을수록 아슬아슬한 칸
  function reachableCells(L, deg) { return explore(L, deg, L.start, L.cfg0, { collect: true }).cells; }

  const api = { OCC, MOVER, CLOUD, LANTERN_H, sunElevation, sunDir, prepare, mapAt, decode, encode, transitions, rotorCells,
    cloudPos, vineHeight, findPath, reachable, solve, isTrivial, reachableCells, neighbors };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.UmbraCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
