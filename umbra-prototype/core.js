/* Umbra 코어 규칙 — 렌더링과 무관한 순수 로직.
   유니티 이식 시 대응: ShadowGrid(그림자 판정), UmbraAgent의 A*, 레벨 제작 도구의 자동 솔버.
   브라우저(window.UmbraCore)와 Node(require) 양쪽에서 쓴다. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;

  // 가림막 종류: r = 바닥 발자국 반폭(칸 단위), h = 높이(칸 단위)
  const OCC = {
    pillar: { r: 0.5, h: 2.2 },
    tree:   { r: 0.5, h: 2.6 },
    rock:   { r: 0.42, h: 0.6 },
    box:    { r: 0.5, h: 1.0 },
  };

  // 태양 궤도: deg 0(왼쪽 지평) → 90(정오, 정원 뒤쪽 위) → 180(오른쪽 지평)
  // 고도는 낮을수록 그림자가 길다.
  function sunElevation(deg) { return (18 + 50 * Math.sin(deg * DEG)) * DEG; }
  // 격자 좌표에서 태양을 향하는 수평 방향
  function sunDir(deg) { const a = (135 + deg) * DEG; return [Math.cos(a), Math.sin(a)]; }

  function prepare(level) {
    const n = level.n;
    const occ = new Uint8Array(n * n);
    const occluders = [];
    for (const [type, x, y, h] of level.objs) {
      const o = OCC[type];
      occluders.push({ type, x, y, cx: x + 0.5, cy: y + 0.5, r: o.r + 1e-3, h: h || o.h });
      occ[y * n + x] = 1;
    }
    const L = {
      src: level, n, occ, occluders,
      start: level.start[1] * n + level.start[0],
      goal: level.goal[1] * n + level.goal[0],
      range: level.range || [0, 180],
      maps: [],
    };
    for (let d = 0; d <= 180; d++) L.maps[d] = computeShadow(L, d);
    return L;
  }

  // 칸 중심에서 태양 쪽으로 광선을 쏘아 가림막에 막히면 그림자(1). 가림막이 선 칸은 2.
  function computeShadow(L, deg) {
    const n = L.n, map = new Uint8Array(n * n);
    const [sx, sy] = sunDir(deg), tanE = Math.tan(sunElevation(deg));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (L.occ[i]) { map[i] = 2; continue; }
      const px = x + 0.5, py = y + 0.5;
      for (const o of L.occluders) {
        let t0 = -Infinity, t1 = Infinity;
        if (!slab(px, sx, o.cx - o.r, o.cx + o.r)) continue;
        if (!slab(py, sy, o.cy - o.r, o.cy + o.r)) continue;
        if (t1 >= Math.max(t0, 0) && t0 > 0 && t0 * tanE < o.h) { map[i] = 1; break; }
        function slab(p, d, lo, hi) {
          if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
          let a = (lo - p) / d, b = (hi - p) / d;
          if (a > b) [a, b] = [b, a];
          t0 = Math.max(t0, a); t1 = Math.min(t1, b);
          return t0 <= t1;
        }
      }
    }
    return map;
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
    const ok = c => map[c] === 1 || c === L.goal;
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
      if (c === L.goal) continue; // 씨앗을 지나쳐 가지는 않는다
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

  // 자동 솔버: 상태 = (태양 각도 1° 단위, 움브 칸). 발밑이 계속 그림자일 때만 해를 옮길 수 있다.
  function solve(L, deg, cell) {
    const n = L.n, NN = n * n, [lo, hi] = L.range;
    deg = Math.round(deg);
    if (L.maps[deg][cell] !== 1 && cell !== L.goal) return { solvable: false };
    // 0-1 BFS: 상태 = (각도, 칸, 마지막 행동 종류). 행동 종류가 바뀔 때만 비용 1.
    // → "해 조정 / 걷기" 구간 수가 가장 적은 해법(가장 우아한 해법)을 찾는다.
    const S = 181 * NN * 2, dist = new Int32Array(S).fill(1 << 30), prev = new Int32Array(S).fill(-1);
    const key = (d, c, m) => (d * NN + c) * 2 + m;
    const dq = [];
    let head = 0;
    for (const m of [0, 1]) { const k = key(deg, cell, m); dist[k] = 0; dq.push(k); }
    // 덱 대신 두 줄 큐(비용 0은 앞, 1은 뒤)
    let next = [], end = -1, visited = 0, cur = 0;
    const relax = (k, nk, w) => {
      const nd = dist[k] + w;
      if (nd < dist[nk]) { dist[nk] = nd; prev[nk] = k; (w ? next : dq).push(nk); }
    };
    while (true) {
      if (head >= dq.length) {
        if (!next.length) break;
        dq.length = 0; head = 0; dq.push(...next); next = []; cur++;
      }
      const k = dq[head++];
      if (dist[k] !== cur) continue;
      visited++;
      const m = k & 1, dc = k >> 1, d = (dc / NN) | 0, c = dc % NN;
      if (c === L.goal) { end = k; break; }
      for (const nd of [d - 1, d + 1]) {
        if (nd < lo || nd > hi || L.maps[nd][c] !== 1) continue;
        relax(k, key(nd, c, 0), m === 0 ? 0 : 1);
      }
      for (const nb of neighbors(n, c)) {
        if (L.maps[d][nb] !== 1 && nb !== L.goal) continue;
        relax(k, key(d, nb, 1), m === 1 ? 0 : 1);
      }
    }
    if (end < 0) return { solvable: false, visited };
    const states = [];
    for (let k = end; k !== -1; k = prev[k]) { const dc = k >> 1; states.unshift({ deg: (dc / NN) | 0, cell: dc % NN }); }
    // 시작 상태는 모드 두 개로 들어가 있으므로 중복 제거
    while (states.length > 1 && states[0].deg === states[1].deg && states[0].cell === states[1].cell) states.shift();
    // 행동 묶음: 해 조정 구간과 걷기 구간
    const phases = [];
    for (let i = 1; i < states.length; i++) {
      const type = states[i].cell !== states[i - 1].cell ? 'walk' : 'sun';
      const last = phases[phases.length - 1];
      if (last && last.type === type) last.to = states[i]; else phases.push({ type, from: states[i - 1], to: states[i] });
    }
    const firstWalk = states.findIndex((s, i) => i > 0 && s.cell !== states[i - 1].cell);
    return { solvable: true, states, phases, visited, firstWalk: firstWalk > 0 ? states[firstWalk] : null };
  }

  // 시작 각도 그대로 목표까지 걸어갈 수 있으면 너무 쉬운 레벨
  function isTrivial(L, deg) { return !!findPath(L, L.maps[Math.round(deg)], L.start, L.goal); }

  // 도달 가능한 칸 → 그 칸에 설 수 있는 각도 수. 수가 적을수록 '빛 가장자리'의 아슬아슬한 칸
  function reachableCells(L, deg) {
    const n = L.n, NN = n * n, [lo, hi] = L.range, seen = new Uint8Array(181 * NN), cells = new Map();
    const q = [Math.round(deg) * NN + L.start]; seen[q[0]] = 1;
    while (q.length) {
      const k = q.pop(), d = (k / NN) | 0, c = k % NN;
      cells.set(c, (cells.get(c) || 0) + 1); // 칸별로 도달 가능한 각도 수
      if (c === L.goal) continue;
      const push = nk => { if (!seen[nk]) { seen[nk] = 1; q.push(nk); } };
      for (const nd of [d - 1, d + 1]) if (nd >= lo && nd <= hi && L.maps[nd][c] === 1) push(nd * NN + c);
      for (const nb of neighbors(n, c)) if (L.maps[d][nb] === 1 || nb === L.goal) push(d * NN + nb);
    }
    return cells;
  }

  const api = { OCC, sunElevation, sunDir, prepare, computeShadow, findPath, reachable, solve, isTrivial, reachableCells, neighbors };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.UmbraCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
