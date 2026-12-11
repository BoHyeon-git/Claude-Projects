/* Umbra 프로토타입 — 화면, 입력, 연출.
   모듈 이름은 기획서의 유니티 스크립트 구조를 그대로 따른다:
   SaveSystem · AudioFX · InputRouter · SunController · ShadowGrid · UmbraAgent · RewindSystem · Renderer · Screens */
(() => {
  'use strict';
  const C = window.UmbraCore, LEVELS = window.UMBRA_LEVELS;
  const $ = s => document.querySelector(s);
  const app = $('#app'), cv = $('#scene'), ctx = cv.getContext('2d');
  const TAU = Math.PI * 2;
  const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

  // 튜닝 값 (기획서 수치)
  const TUNE = {
    tapSlop: 12,          // 드래그/탭 구분 px
    grace: 0.6,           // 빛 노출 유예(초)
    walkSpeed: 4.2,       // 칸/초
    rewindHz: 10,         // 0.1초마다 기록
    rewindMax: 600,       // 60초 링 버퍼
    hintAfter: 30,        // 막힘 힌트(초)
  };

  /* ───────── SaveSystem: 진행도와 설정을 JSON으로 ───────── */
  const SaveSystem = {
    key: 'umbra.proto.v1',
    data: null,
    load() {
      try { this.data = JSON.parse(localStorage.getItem(this.key)); } catch (e) { this.data = null; }
      this.data = Object.assign({ best: {}, played: {}, seen: {}, unlockAll: false,
        settings: { sound: true, haptics: true, colorblind: false, lefty: false, reduceMotion: false, hint: true } }, this.data || {});
      return this.data;
    },
    save() { try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch (e) { /* 사생활 보호 모드 등 */ } },
    get s() { return this.data.settings; },
    total() { return Object.values(this.data.best).reduce((a, b) => a + b, 0); },
    cleared(i) { return LEVELS[i] && this.data.best[LEVELS[i].id] !== undefined; },
    // 다음 스테이지 하나만 열리지만, 막히면 최대 2개까지 건너뛸 수 있다
    unlocked(i) {
      if (i >= LEVELS.length) return false;
      if (i === 0 || this.data.unlockAll) return true;
      const prev = LEVELS[i - 1].id;
      if (this.cleared(i - 1)) return true;
      if (!this.data.played[prev]) return false;
      let skipped = 0;
      for (let k = 0; k < i; k++) if (!this.cleared(k)) skipped++;
      return skipped <= 2;
    },
    current() {
      for (let i = 0; i < LEVELS.length; i++) if (!this.cleared(i) && this.unlocked(i)) return i;
      return LEVELS.length - 1;
    },
  };
  SaveSystem.load();

  /* ───────── AudioFX: 펜타토닉 발걸음, 되감기 피치 하강 ───────── */
  const AudioFX = {
    ac: null, master: null,
    init() {
      if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
      const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
      this.ac = new A(); this.master = this.ac.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ac.destination);
    },
    tone(freq, dur = 0.35, type = 'sine', vol = 0.18, when = 0, slide = 0) {
      if (!this.ac || !SaveSystem.s.sound) return;
      const t = this.ac.currentTime + when, o = this.ac.createOscillator(), g = this.ac.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.05);
    },
    PENTA: [392, 440, 523.25, 587.33, 659.25, 784, 880, 1046.5],
    step(cell) { this.tone(this.PENTA[(cell * 5) % this.PENTA.length], 0.45, 'triangle', 0.12); },
    tick() { this.tone(1800, 0.04, 'sine', 0.04); },
    connect() { [0, 2, 4].forEach((k, i) => this.tone(this.PENTA[k + 2], 0.6, 'sine', 0.09, i * 0.07)); },
    expose() { this.tone(220, 0.25, 'sine', 0.08, 0, 0.7); },
    scatter() { this.tone(330, 0.6, 'triangle', 0.1, 0, 0.3); },
    rewind(p) { this.tone(500 + 400 * p, 0.08, 'sine', 0.035, 0, 0.8); },
    collect() { this.tone(1318.5, 0.5, 'sine', 0.1); this.tone(1975.5, 0.6, 'sine', 0.06, 0.08); },
    bloom() { [0, 2, 4, 5, 7].forEach((k, i) => this.tone(this.PENTA[k % 8] * (k > 6 ? 2 : 1), 1.2, 'sine', 0.08, i * 0.11)); },
    no() { this.tone(180, 0.12, 'sine', 0.06); },
    thunk() { this.tone(140, 0.18, 'triangle', 0.14, 0, 0.6); this.tone(90, 0.12, 'sine', 0.1); },
    creak() { this.tone(300, 0.22, 'triangle', 0.07, 0, 1.6); this.tone(620, 0.15, 'sine', 0.04, 0.08); },
  };
  const haptic = p => { if (SaveSystem.s.haptics && navigator.vibrate) try { navigator.vibrate(p); } catch (e) {} };

  /* ───────── 화면 배치 (세로 화면 비율 기준) ───────── */
  const V = { W: 0, H: 0, dpr: 1 };
  function resize() {
    const r = app.getBoundingClientRect();
    V.W = r.width; V.H = r.height; V.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    cv.width = Math.round(V.W * V.dpr); cv.height = Math.round(V.H * V.dpr);
    if (Play.L) layoutBoard(Play.L.n);
  }
  function layoutBoard(n) {
    const W = V.W, H = V.H;
    V.arcX = W / 2; V.arcY = H * 0.36; V.arcR = Math.min(W * 0.385, H * 0.2);
    V.sliderY = H * 0.755;
    const top = V.arcY + H * 0.045, bottom = V.sliderY - H * 0.07;
    // 판 전체 높이 = n*th + 두께 + 물체가 위로 솟는 여유
    let tw = W * 0.9 / n;
    const need = t => n * t * 0.5 + t * 0.55;
    if (need(tw) > bottom - top) tw = (bottom - top) / (n * 0.5 + 0.55);
    V.tw = tw; V.th = tw / 2; V.hu = tw * 0.46; V.depth = Math.min(tw * 0.62, W * 0.075);
    V.ox = W / 2; V.oy = top;
  }
  const P = (gx, gy, z = 0) => [V.ox + (gx - gy) * V.tw / 2, V.oy + (gx + gy) * V.th / 2 - z * V.hu];

  /* ───────── Play 상태: SunController + ShadowGrid + UmbraAgent ───────── */
  const Play = {
    L: null, lvl: null, idx: 0,
    sun: 90, sunVis: 90, map: null, mapDeg: -1,
    umb: null, collected: [false, false, false],
    mode: 'idle', // play | rewind | scatter | autorewind | reform | clearing | paused
    t: 0, rec: [], recAcc: 0, exposeStartRec: -1,
    dragging: false, reach: null, reachHasGoal: false,
    hintTimer: 0, hintCell: -1, visited: new Set(),
    particles: [], tut: null, tutT: 0, scatterT: 0, clearT: 0, rewindHeld: false, rewindSpeed: 0, rewindAcc: 0,
    sliderOff: 0, flash: 0,
  };

  const SunController = {
    set(deg) {
      const [lo, hi] = Play.L.range;
      // 튜토리얼: 가이드가 가리키는 구간(지금 해 ↔ 점선 원) 밖으로는 끌리지 않는다. 점선 원에 닿으면 딱 멈춤
      const st = Guide.step, lim = Play.tutGuide && !Play.naive && st && st.type === 'sun' && st.lim;
      if (lim && Guide.visible()) {
        deg = clamp(deg, lim[0], lim[1]);
        if (st.deg >= lim[0] && st.deg <= lim[1] && Math.abs(deg - st.deg) < 1.5) deg = st.deg; // 가까이 오면 자석처럼 붙는다
        if (deg === st.deg && Play.sun !== st.deg) { AudioFX.connect(); haptic([10, 30, 10]); Play.sunLockT = Play.t; }
      }
      Play.sun = clamp(deg, lo, hi);
      ShadowGrid.update();
    },
  };

  // 판정과 화면이 같은 격자를 쓴다: 보이는 그림자 = 걸을 수 있는 그림자
  const ShadowGrid = {
    update(force) {
      const d = Math.round(Play.sun), key = Play.cfg * 1000 + d;
      if (key === Play.mapKey && !force) return false;
      const prevReach = Play.reach;
      Play.mapKey = key; Play.mapDeg = d; Play.map = Play.L.mapAt(Play.cfg, d);
      Play.reach = Play.umb ? C.reachable(Play.L, Play.map, Play.umb.cell) : null;
      const hasGoal = Play.reach ? Play.reach.has(Play.L.goal) : false;
      if (Play.dragging && prevReach && Play.reach) {
        if (hasGoal && !Play.reachHasGoal) { AudioFX.connect(); haptic([8, 40, 8]); }
        else if (prevReach.size !== Play.reach.size) { AudioFX.tick(); haptic(6); }
      }
      Play.reachHasGoal = hasGoal;
      return true;
    },
    isShadow(c) { return Play.map[c] === 1; },
  };

  const UmbraAgent = {
    spawn(cell) {
      const n = Play.L.n;
      Play.umb = { cell, x: cell % n, y: (cell / n) | 0, path: null, seg: 0, from: cell, to: cell, prog: 0, expose: 0, face: 1, alpha: 1, happy: false };
    },
    // 현재 서 있는 칸: 이동 중에는 절반을 넘기면 다음 칸
    stand() { const u = Play.umb; return u.path && u.prog >= 0.5 ? u.to : u.from; },
    walkTo(target) {
      const u = Play.umb;
      const start = this.stand();
      const path = C.findPath(Play.L, Play.map, start, target);
      if (!path || path.length < 2) return false;
      u.path = path; u.seg = 0; u.from = path[0]; u.to = path[1]; u.prog = 0; u.cell = start;
      u.x = start % Play.L.n; u.y = (start / Play.L.n) | 0;
      return true;
    },
    update(dt) {
      const u = Play.umb, L = Play.L, n = L.n;
      if (u.path) {
        u.prog += dt * TUNE.walkSpeed;
        const fx = u.from % n, fy = (u.from / n) | 0, tx = u.to % n, ty = (u.to / n) | 0;
        if ((tx - fx) - (ty - fy) !== 0) u.face = Math.sign((tx - fx) - (ty - fy));
        if (u.prog >= 1) {
          u.cell = u.to; u.x = tx; u.y = ty; u.prog = 0;
          this.arrive(u.cell);
          if (Play.mode !== 'play') return;
          u.seg++;
          const nxt = u.path[u.seg + 1];
          if (nxt === undefined) { u.path = null; u.from = u.to = u.cell; }
          else if (Play.map[nxt] === 1 || nxt === L.goal) { u.from = u.cell; u.to = nxt; }
          else { u.path = null; u.from = u.to = u.cell; AudioFX.no(); } // 길이 끊기면 그 자리에 멈춘다
        } else {
          const e = u.prog; u.x = lerp(fx, tx, e); u.y = lerp(fy, ty, e);
        }
      }
      // 빛 노출 유예
      const c = this.stand();
      u.cell = c;
      if (Play.map[c] !== 1 && c !== L.goal) {
        if (u.expose === 0) { Play.exposeStartRec = Play.rec.length - 1; AudioFX.expose(); haptic([12, 50, 12]); }
        u.expose += dt;
        if (Math.random() < dt * 30) Fx.smoke(u, 1);
        if (u.expose >= TUNE.grace) Flow.scatter();
      } else u.expose = Math.max(0, u.expose - dt * 3);
    },
    arrive(cell) {
      const L = Play.L, n = L.n;
      AudioFX.step(cell);
      Play.reach = C.reachable(L, Play.map, cell); Play.reachHasGoal = Play.reach.has(L.goal);
      if (!Play.visited.has(cell)) { Play.visited.add(cell); Play.hintTimer = 0; Play.guideOn = false; }
      Play.lvl.fireflies.forEach(([x, y], i) => {
        if (!Play.collected[i] && y * n + x === cell) { Play.collected[i] = true; AudioFX.collect(); haptic(10); Fx.burst(x + .5, y + .5, '#FFD75E', 14); Hud.dots(i); }
      });
      if (cell === L.goal) Flow.clear();
    },
  };

  /* ───────── Gimmicks: 여름 밀기 · 가을 돌리기 (GimmickBase 파생에 해당) ─────────
     실제 상태는 Play.cfg 하나(솔버와 같은 인코딩). 화면용 위치·각도는 따라가며 보간한다. */
  const Gimmicks = {
    reset() {
      const L = Play.L, arr = C.decode(L, Play.cfg), n = L.n;
      Play.vis = { movers: L.movers.map((m, i) => ({ x: arr[i] % n, y: (arr[i] / n) | 0 })), rotors: L.rotors.map((r, j) => arr[L.movers.length + j] * 90), bump: L.movers.map(() => 0) };
    },
    update(dt, S = Play) {
      const L = S.L; if (!S.vis) return;
      const arr = C.decode(L, S.cfg), n = L.n, k = 1 - Math.pow(0.0002, dt);
      S.vis.movers.forEach((v, i) => { v.x = lerp(v.x, arr[i] % n, k); v.y = lerp(v.y, (arr[i] / n) | 0, k); S.vis.bump[i] *= Math.pow(.002, dt); });
      S.vis.rotors.forEach((a, j) => { S.vis.rotors[j] = lerp(a, arr[L.movers.length + j] * 90, k); });
    },
    // 움브가 서 있거나 들어가는 칸은 막을 수 없다
    umbCells() { const u = Play.umb; return [UmbraAgent.stand(), u.to, u.from]; },
    apply(t) {
      Play.cfg = t.to; ShadowGrid.update(true);
      Play.hintTimer = 0;
    },
    push(i, dir) {
      const t = C.transitions(Play.L, Play.cfg).find(t => t.kind === 'push' && t.obj === i && t.dir[0] === dir[0] && t.dir[1] === dir[1]);
      if (!t || t.blocks.some(c => this.umbCells().includes(c))) { Play.vis.bump[i] = 1; Play.vis.bumpDir = dir; AudioFX.no(); haptic(15); return false; }
      this.apply(t); AudioFX.thunk(); haptic(12); return true;
    },
    rotate(j) {
      const t = C.transitions(Play.L, Play.cfg).find(t => t.kind === 'rotate' && t.obj === j);
      if (!t || t.blocks.some(c => this.umbCells().includes(c))) { AudioFX.no(); haptic(15); return false; }
      this.apply(t); AudioFX.creak(); haptic(10); return true;
    },
    // 화면 좌표 → 움직일 수 있는 물체 (앞쪽 것부터)
    hit(x, y) {
      const L = Play.L, n = L.n, arr = C.decode(L, Play.cfg), hits = [];
      const cellAt = (() => { const u = (x - V.ox) / (V.tw / 2), v = (y - V.oy) / (V.th / 2); const gx = Math.floor((u + v) / 2), gy = Math.floor((v - u) / 2); return gx >= 0 && gy >= 0 && gx < n && gy < n ? gy * n + gx : -1; })();
      const inBox = (gx, gy, h, w) => { const [bx, by] = P(gx, gy); return Math.abs(x - bx) < V.tw * w && y < by + V.th * .55 && y > by - h * V.hu - V.tw * .2; };
      L.movers.forEach((m, i) => { const c = arr[i], gx = c % n + .5, gy = ((c / n) | 0) + .5;
        if (c === cellAt || inBox(gx, gy, C.MOVER[m.type].h, .42)) hits.push({ kind: 'mover', i, d: gx + gy }); });
      // 울타리·풍차는 속이 비어 있어 뒤의 땅이 보인다: 서 있는 칸 + 실제로 그려진 기둥·가로대·날개 근처만 물체로 친다
      const tol = Math.max(10, V.tw * .12);
      const nearSeg = ([ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1, t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1); return Math.hypot(x - ax - dx * t, y - ay - dy * t) < tol; };
      L.rotors.forEach((r, j) => { const cells = C.rotorCells(L, r, arr[L.movers.length + j]);
        if (cells.includes(cellAt)) hits.push({ kind: 'rotor', i: j, d: r.x + r.y + 1, via: 'cell' });
        else if (rotorSegments(r, Play.vis.rotors[j]).some(([a, b]) => nearSeg(a, b))) hits.push({ kind: 'rotor', i: j, d: r.x + r.y + 1, via: 'shape' }); });
      hits.sort((a, b) => b.d - a.d);
      return hits[0] || null;
    },
  };

  /* ───────── RewindSystem: 0.1초마다 상태 저장, 길게 눌러 거꾸로 감기 ───────── */
  const RewindSystem = {
    snap() {
      const u = Play.umb;
      return { sun: Play.sun, cfg: Play.cfg, x: u.x, y: u.y, cell: u.cell, from: u.from, to: u.to, prog: u.prog, col: Play.collected.slice() };
    },
    record(dt) {
      Play.recAcc += dt;
      if (Play.recAcc < 1 / TUNE.rewindHz) return;
      Play.recAcc = 0;
      Play.rec.push(this.snap());
      if (Play.rec.length > TUNE.rewindMax) { Play.rec.shift(); Play.exposeStartRec--; }
    },
    restore(s) {
      const u = Play.umb;
      Play.sun = s.sun; Play.cfg = s.cfg; ShadowGrid.update(true);
      u.x = s.x; u.y = s.y; u.cell = s.cell; u.from = s.cell; u.to = s.cell; u.prog = 0; u.path = null; u.expose = 0;
      const was = Play.collected.slice();
      Play.collected = s.col.slice();
      was.forEach((c, i) => { if (c && !Play.collected[i]) Hud.render(); });
      Hud.render();
    },
    // 한 프레임 거꾸로 (speed = 초당 스냅샷 수)
    stepBack(dt, speed) {
      Play.rewindAcc += dt * speed;
      let moved = false;
      while (Play.rewindAcc >= 1 && Play.rec.length > 1) {
        Play.rewindAcc -= 1; Play.rec.pop(); moved = true;
      }
      if (moved) {
        this.restore(Play.rec[Play.rec.length - 1]);
        AudioFX.rewind(Play.sun / 180);
      }
      return Play.rec.length > 1;
    },
  };

  /* ───────── 파티클 ───────── */
  const Fx = {
    smoke(u, k) {
      for (let i = 0; i < k; i++) Play.particles.push({ gx: u.x + .5 + (Math.random() - .5) * .5, gy: u.y + .5 + (Math.random() - .5) * .5, z: Math.random() * .6,
        vx: (Math.random() - .5) * .6, vy: (Math.random() - .5) * .6, vz: .5 + Math.random() * .6, life: 0, max: .7 + Math.random() * .4, r: .05 + Math.random() * .05, col: '#2A2350' });
    },
    burst(gx, gy, col, k) {
      for (let i = 0; i < k; i++) { const a = Math.random() * TAU, s = .8 + Math.random() * 1.6;
        Play.particles.push({ gx, gy, z: .3, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: 1 + Math.random() * 1.5, life: 0, max: .6 + Math.random() * .5, r: .035 + Math.random() * .03, col }); }
    },
    update(dt) {
      for (const p of Play.particles) { p.life += dt; p.gx += p.vx * dt; p.gy += p.vy * dt; p.z += p.vz * dt; p.vx *= .96; p.vy *= .96; }
      Play.particles = Play.particles.filter(p => p.life < p.max);
    },
  };

  /* ───────── Flow: 시작 / 흩어짐 / 클리어 ───────── */
  const Flow = {
    start(i) {
      Play.idx = i; Play.lvl = LEVELS[i]; Play.L = C.prepare(Play.lvl); Play.cfg = Play.L.cfg0;
      Play.season = Play.lvl.season || 0;
      layoutBoard(Play.L.n);
      Gimmicks.reset();
      Play.mapKey = -1; Play.mapDeg = -1; Play.sun = Play.lvl.sun; Play.sunVis = Play.sun;
      UmbraAgent.spawn(Play.L.start);
      SunController.set(Play.sun); ShadowGrid.update(true);
      Play.collected = [false, false, false];
      Play.rec = []; Play.recAcc = 0; Play.rec.push(RewindSystem.snap());
      Play.particles = []; Play.visited = new Set([Play.L.start]); Play.hintTimer = 0; Play.guideOn = false; Guide.key = '';
      Play.mode = 'play'; Play.clearT = 0; Play.flash = 0; Play.dragDone = false; Play.tapDone = false;
      Play.tut = Play.lvl.tutorial && !SaveSystem.data.seen[Play.lvl.tutorial] ? Play.lvl.tutorial : null; Play.tutT = 0;
      // 튜토리얼 판(1-1~1-3)은 깨기 전까지 이동 표시로 다음 행동을 계속 보여준다
      Play.tutGuide = !!Play.lvl.tutorial && !SaveSystem.cleared(i);
      // 1-3 첫 시도: 일부러 '바로 해를 옮기라'고 안내해서 흩어짐 → 되감기를 겪게 한다
      Play.naive = Play.lvl.tutorial === 'rewind' && !SaveSystem.data.seen.rewind;
      if (Play.naive) { const r = C.solve(Play.L, Play.sun, Play.L.start), ph = r.phases.find(p => p.type === 'sun'); Play.naiveDeg = ph ? ph.to.deg : Play.sun; }
      Play.showRewindHand = false; $('#rwHand').classList.remove('on');
      // 1-3 전에는 되감기 버튼이 없다. 처음 흩어질 때 빛나며 나타난다
      const rw = $('#btnRewind');
      rw.classList.toggle('hidden', i <= 2 && !SaveSystem.data.seen.rewind);
      rw.classList.remove('glow');
      SaveSystem.data.played[Play.lvl.id] = true; SaveSystem.save();
      Hud.render();
      Screens.show('play');
    },
    scatter() {
      Play.mode = 'scatter'; Play.scatterT = 0; Play.umb.path = null;
      AudioFX.scatter(); haptic([20, 60, 20]);
      Fx.smoke(Play.umb, 26);
    },
    // 흩어진 뒤: 노출 직전 상태로 되감는다
    autoRewindTarget() {
      let k = Math.max(0, Play.exposeStartRec - 4);
      while (k > 0) { const s = Play.rec[k]; if (Play.L.mapAt(s.cfg, Math.round(s.sun))[s.cell] === 1) break; k--; }
      return k;
    },
    clear() {
      Play.mode = 'clearing'; Play.clearT = 0; Play.umb.path = null; Play.umb.happy = true;
      Play.clearFrom = Play.sun;
      const got = Play.collected.filter(Boolean).length, id = Play.lvl.id;
      SaveSystem.data.best[id] = Math.max(SaveSystem.data.best[id] ?? 0, got);
      if (Play.tut) SaveSystem.data.seen[Play.tut] = true;
      SaveSystem.save();
      Play.lastGot = got;
    },
    restart() { this.start(Play.idx); },
  };

  /* ───────── 메인 루프 ───────── */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    Play.t += dt;
    if (Screens.cur === 'play') update(dt);
    if (Screens.cur === 'title') Title.update(dt);
    render();
    requestAnimationFrame(frame);
  }

  function update(dt) {
    const u = Play.umb;
    Play.sliderOff *= Play.dragging ? 1 : Math.pow(0.0005, dt);
    Fx.update(dt);
    Gimmicks.update(dt);
    Play.tutT += dt;
    switch (Play.mode) {
      case 'play': {
        if (Play.rewindHeld) { Play.mode = 'rewind'; Play.rewindSpeed = 8; Play.rewindAcc = 0; u.path = null; break; }
        UmbraAgent.update(dt);
        if (Play.mode !== 'play') break;
        // 1-1: 길이 이어지면 움브가 스스로 걸어간다
        if (Play.lvl.autoWalk && !u.path && !Play.dragging && Play.reach && Play.reach.has(Play.L.goal)) UmbraAgent.walkTo(Play.L.goal);
        RewindSystem.record(dt);
        // 막힘 힌트
        if (SaveSystem.s.hint && !Play.guideOn && !Play.tutGuide) {
          Play.hintTimer += dt;
          if (Play.hintTimer > TUNE.hintAfter) Play.guideOn = true;
        }
        Guide.update();
        Play.sunVis = Play.sun;
        break;
      }
      case 'rewind': {
        if (!Play.rewindHeld) { Play.mode = 'play'; Play.hintTimer = 0; break; }
        Play.rewindSpeed = Math.min(40, Play.rewindSpeed + dt * 14);
        RewindSystem.stepBack(dt, Play.rewindSpeed);
        Play.sunVis = Play.sun;
        break;
      }
      case 'scatter': {
        Play.scatterT += dt;
        u.alpha = Math.max(0, 1 - Play.scatterT / 0.5);
        if (Play.scatterT > 0.75) { Play.mode = 'autorewind'; Play.rewindTarget = Flow.autoRewindTarget(); Play.rewindAcc = 0; }
        break;
      }
      case 'autorewind': {
        RewindSystem.stepBack(dt, 30);
        Play.sunVis = Play.sun;
        if (Play.rec.length - 1 <= Play.rewindTarget || Play.rec.length <= 1) {
          Play.rec.length = Math.max(1, Play.rewindTarget + 1);
          RewindSystem.restore(Play.rec[Play.rec.length - 1]);
          Play.mode = 'reform'; Play.scatterT = 0;
          if (!SaveSystem.data.seen.rewind) { SaveSystem.data.seen.rewind = true; SaveSystem.save(); const b = $('#btnRewind'); b.classList.remove('hidden'); b.classList.add('glow'); }
          // 1-3: 흩어진 뒤 되감기 버튼을 누르는 손을 보여주고, 그다음부터 올바른 순서를 안내
          if (Play.naive) { Play.naive = false; Play.showRewindHand = true; Guide.key = ''; $('#rwHand').classList.add('on');
            clearTimeout(Play.rwHandT); Play.rwHandT = setTimeout(() => { Play.showRewindHand = false; $('#rwHand').classList.remove('on'); }, 6000); }
        }
        break;
      }
      case 'reform': {
        Play.scatterT += dt; u.alpha = Math.min(1, Play.scatterT / 0.35);
        if (Play.scatterT > 0.35) { Play.mode = 'play'; u.expose = 0; }
        break;
      }
      case 'clearing': {
        Play.clearT += dt;
        const reduce = SaveSystem.s.reduceMotion;
        const T1 = reduce ? 0 : 2.6; // 하루 타임랩스: 그림자가 시계처럼 한 바퀴
        if (Play.clearT < T1) {
          const k = ease(Play.clearT / T1);
          // 지금 해 → 해 질 녘 → (밤을 건너) 해 뜰 녘 → 정오
          const total = (180 - Play.clearFrom) + 90, d = k * total;
          Play.sunVis = d < 180 - Play.clearFrom ? Play.clearFrom + d : d - (180 - Play.clearFrom);
          Play.map = Play.L.mapAt(Play.cfg, Math.round(Play.sunVis));
        } else if (Play.clearT > T1 + 1.3) { Play.mode = 'done'; Screens.show('clear'); }
        break;
      }
    }
  }

  /* ───────── Renderer ───────── */
  // 계절 팔레트: 빛 칸 두 톤, 그림자 칸 두 톤, 판 옆면, 나무, 하늘 기준색
  const PAL = [
    { light: ['#F8E5CA', '#F2D8B5'], shade: ['#6E6BB0', '#6562A7'], side: ['#DDB58C', '#C79C72'], leaf: ['#7DA068', '#95BD80'], sky: [[246, 222, 204], [244, 231, 214], [243, 212, 196]] },
    { light: ['#FBEAB9', '#F5DCA0'], shade: ['#6A69B4', '#6062AB'], side: ['#E0B87F', '#CB9D62'], leaf: ['#5E9A55', '#79B46A'], sky: [[250, 228, 196], [250, 238, 205], [247, 214, 186]] },
    { light: ['#F8DCC0', '#F0CAA5'], shade: ['#716297', '#67598E'], side: ['#D9A57C', '#C18C62'], leaf: ['#E0894A', '#F0A85E'], bush: ['#D9824A', '#EDA266'], sky: [[245, 216, 196], [244, 224, 204], [240, 202, 184]] },
    { light: ['#F5F6F9', '#E7EBF2'], shade: ['#5D6AA8', '#5662A0'], side: ['#D6DCE7', '#BFC7D6'], leaf: ['#7F9E8E', '#9CB8A8'], bush: ['#E3E8F0', '#FFFFFF'], sky: [[226, 231, 240], [236, 239, 245], [228, 222, 234]] },
  ];
  const MOONLIT = ['#C7D4F2', '#BCCAEC'], LANTERNLIT = ['#FBE6B0', '#F5D894'];
  let pal = PAL[0];

  function skyColor(deg, season = 0) {
    // 아침 → 정오 → 노을 (계절마다 기준색이 다르다)
    const [a, m, e] = PAL[season].sky;
    const t = deg / 180, c = t < .5 ? a.map((v, i) => lerp(v, m[i], t * 2)) : m.map((v, i) => lerp(v, e[i], (t - .5) * 2));
    return `rgb(${c.map(Math.round).join(',')})`;
  }

  function render() {
    const W = V.W, H = V.H;
    ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
    if (Screens.cur === 'play' || Screens.cur === 'paused' || Screens.cur === 'settingsPlay') {
      ctx.fillStyle = skyColor(Play.sunVis, Play.season); ctx.fillRect(0, 0, W, H);
      drawSunArc(Play.sunVis);
      if (Play.L.moon) drawMoon(Play.L.moon.deg, Play.season);
      Guide.drawSky();
      drawBoard(Play, true);
      if (Play.mode !== 'clearing' && Play.mode !== 'done') drawSlider();
      Guide.drawTop();
    } else if (Screens.cur === 'title') {
      ctx.fillStyle = skyColor(Title.sun, 0); ctx.fillRect(0, 0, W, H);
      drawSunArc(Title.sun, true);
      drawBoard(Title.play, false);
    } else {
      ctx.clearRect(0, 0, W, H);
    }
  }

  function drawSunArc(deg, noDots) {
    const { arcX: cx, arcY: cy, arcR: R } = V;
    ctx.save();
    ctx.strokeStyle = '#D8B591'; ctx.lineWidth = 2.2; ctx.setLineDash([2, 7]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI, TAU); ctx.stroke(); ctx.setLineDash([]);
    if (!noDots) {
      ctx.fillStyle = '#D8B591';
      for (let a = 0; a <= 180; a += 30) { const r = a * Math.PI / 180; ctx.beginPath(); ctx.arc(cx - R * Math.cos(r), cy - R * Math.sin(r), 4, 0, TAU); ctx.fill(); }
    }
    const r = deg * Math.PI / 180, sx = cx - R * Math.cos(r), sy = cy - R * Math.sin(r);
    const s = V.W / 390;
    const warm = 1 - Math.sin(r); // 낮을수록 붉게
    const core = `rgb(255,${Math.round(lerp(181, 150, warm))},${Math.round(lerp(72, 80, warm))})`;
    ctx.fillStyle = 'rgba(255,190,120,.22)'; ctx.beginPath(); ctx.arc(sx, sy, 34 * s, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,200,140,.45)'; ctx.beginPath(); ctx.arc(sx, sy, 24 * s, 0, TAU); ctx.fill();
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(sx, sy, 16 * s, 0, TAU); ctx.fill();
    ctx.restore();
  }

  // 겨울의 달: 하늘에 고정된 두 번째 빛
  function drawMoon(deg, season) {
    const { arcX: cx, arcY: cy, arcR: R } = V, s = V.W / 390, r = deg * Math.PI / 180;
    const mx = cx - R * .78 * Math.cos(r), my = cy - R * .78 * Math.sin(r);
    ctx.fillStyle = 'rgba(205,215,245,.35)'; ctx.beginPath(); ctx.arc(mx, my, 26 * s, 0, TAU); ctx.fill();
    ctx.fillStyle = '#F4F6FF'; ctx.beginPath(); ctx.arc(mx, my, 14 * s, 0, TAU); ctx.fill();
    ctx.fillStyle = skyColor(Play.sunVis, season); ctx.beginPath(); ctx.arc(mx + 6 * s, my - 4 * s, 11 * s, 0, TAU); ctx.fill();
  }

  function poly(pts, fill) { ctx.beginPath(); ctx.moveTo(...pts[0]); for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } }

  function drawBoard(S, live) {
    const L = S.L, n = L.n, map = S.map, t = Play.t, sunVis = S.sunVis ?? 90;
    pal = PAL[S.season || 0];
    // 판 두께
    poly([P(0, n), P(n, n), [P(n, n)[0], P(n, n)[1] + V.depth], [P(0, n)[0], P(0, n)[1] + V.depth]], pal.side[0]);
    poly([P(n, 0), P(n, n), [P(n, n)[0], P(n, n)[1] + V.depth], [P(n, 0)[0], P(n, 0)[1] + V.depth]], pal.side[1]);
    const showReach = live && S.reach && S.dragging;
    const pulse = .5 + .5 * Math.sin(t * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, sh = map[i] === 1, odd = (x + y) & 1;
      const pts = [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)];
      const v = map[i], tone = v === 3 ? MOONLIT : v === 4 ? LANTERNLIT : sh ? pal.shade : pal.light;
      poly(pts, tone[odd]);
      if (!sh && SaveSystem.s.colorblind) hatch(pts);
      if (showReach && sh && S.reach.has(i)) { poly(pts, `rgba(255,255,255,${0.07 + 0.09 * pulse})`); }
    }
    // 목표 칸: 점선 테두리 + 빛무리
    const gx = L.goal % n, gy = (L.goal / n) | 0;
    ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = pal === PAL[3] ? 'rgba(120,110,160,.8)' : 'rgba(255,255,255,.95)'; ctx.lineWidth = 2;
    poly([P(gx + .1, gy + .1), P(gx + .9, gy + .1), P(gx + .9, gy + .9), P(gx + .1, gy + .9)]); ctx.stroke(); ctx.restore();
    // 등불이 비추는 둥근 범위
    for (const l of L.lanterns) {
      const [lx, ly] = P(l.lx, l.ly), g = ctx.createRadialGradient(lx, ly, 0, lx, ly, l.r * V.tw * .72);
      g.addColorStop(0, 'rgba(255,200,90,.35)'); g.addColorStop(1, 'rgba(255,200,90,0)');
      ctx.save(); ctx.translate(lx, ly); ctx.scale(1, .5); ctx.translate(-lx, -ly);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(lx, ly, l.r * V.tw * .72, 0, TAU); ctx.fill(); ctx.restore();
    }
    if (live) Guide.drawFloor();

    // 깊이 정렬해 그릴 것들
    const items = [];
    for (const [type, x, y, h] of S.lvl.objs || []) items.push({ d: x + y + 1, f: () => drawObj({ type, x, y, h: h || C.OCC[type].h }) });
    for (const v of L.vines) items.push({ d: v.x + v.y + 1, f: () => drawVine(v, C.vineHeight(v, sunVis)) });
    for (const l of L.lanterns) items.push({ d: l.x + l.y + 1, f: () => drawLantern(l) });
    const vis = S.vis || (S.vis = { movers: L.movers.map(m => ({ x: m.x, y: m.y })), rotors: L.rotors.map(r => r.rot * 90), bump: L.movers.map(() => 0) });
    L.movers.forEach((m, i) => { const v = vis.movers[i]; items.push({ d: v.x + v.y + 1, f: () => drawMover(m.type, v.x, v.y, vis.bump[i], vis.bumpDir) }); });
    L.rotors.forEach((r, j) => items.push({ d: r.x + r.y + 1.05, f: () => drawRotor(r, vis.rotors[j]) }));
    for (const c of L.clouds) { const [x, y] = C.cloudPos(c, Math.round(sunVis)); items.push({ d: 1e3 + x + y, f: () => drawCloud(x, y) }); }
    for (const [x, y] of S.lvl.deco || []) items.push({ d: x + y + .9, f: () => drawBush(x, y) });
    items.push({ d: gx + gy + .95, f: () => drawSeed(gx, gy, S) });
    if (live) S.lvl.fireflies.forEach(([x, y], i) => { if (!S.collected[i]) items.push({ d: x + y + 1.2, f: () => drawFirefly(x, y, i) }); });
    if (S.umb) items.push({ d: S.umb.x + S.umb.y + 1.1, f: () => drawUmb(S.umb, S) });
    items.sort((a, b) => a.d - b.d).forEach(it => it.f());
    if (live) for (const p of S.particles) {
      const [px, py] = P(p.gx, p.gy, p.z), a = 1 - p.life / p.max;
      ctx.globalAlpha = a * .8; ctx.fillStyle = p.col; ctx.beginPath(); ctx.arc(px, py, p.r * V.tw * (p.col === '#2A2350' ? 1 + (1 - a) : 1), 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    }
  }

  function hatch(pts) {
    ctx.save(); poly(pts); ctx.clip();
    ctx.strokeStyle = 'rgba(160,110,60,.35)'; ctx.lineWidth = 1.2;
    const [x0, y0] = pts[0], s = V.tw;
    for (let k = -s; k < s * 1.2; k += 7) { ctx.beginPath(); ctx.moveTo(x0 - s / 2 + k, y0); ctx.lineTo(x0 - s / 2 + k + s * .5, y0 + s * .5); ctx.stroke(); }
    ctx.restore();
  }

  function glow(x, y, r, col) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,215,94,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }

  function prism(x0, y0, x1, y1, h, top, left, right) {
    poly([P(x0, y1, 0), P(x1, y1, 0), P(x1, y1, h), P(x0, y1, h)], left);
    poly([P(x1, y0, 0), P(x1, y1, 0), P(x1, y1, h), P(x1, y0, h)], right);
    poly([P(x0, y0, h), P(x1, y0, h), P(x1, y1, h), P(x0, y1, h)], top);
  }

  function drawObj(o) {
    const { x, y, h, type } = o, [cx, cy] = P(x + .5, y + .5);
    if (type === 'pillar') prism(x + .22, y + .22, x + .78, y + .78, h, '#E2D6C6', '#CDBEAA', '#B6A58F');
    else if (type === 'box') {
      prism(x + .1, y + .1, x + .9, y + .9, h, '#E3B27E', '#CC9560', '#B47D4C');
      ctx.strokeStyle = 'rgba(120,75,40,.35)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(...P(x + .1, y + .9, h * .5)); ctx.lineTo(...P(x + .9, y + .9, h * .5)); ctx.lineTo(...P(x + .9, y + .1, h * .5)); ctx.stroke();
    } else if (type === 'rock') {
      ctx.fillStyle = '#A99B8A'; ctx.beginPath(); ctx.ellipse(cx, cy - V.tw * .04, V.tw * .3, V.tw * .17, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#BFB2A1'; ctx.beginPath(); ctx.ellipse(cx - V.tw * .05, cy - V.tw * .08, V.tw * .2, V.tw * .1, 0, 0, TAU); ctx.fill();
    } else if (type === 'tree') {
      const top = h * V.hu, r = V.tw * .34;
      ctx.fillStyle = 'rgba(60,50,90,.12)'; ctx.beginPath(); ctx.ellipse(cx, cy, V.tw * .16, V.tw * .07, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = '#8C6A4F'; const tw = Math.max(4, V.tw * .08); ctx.beginPath(); ctx.roundRect(cx - tw / 2, cy - top + r, tw, top - r, tw / 2); ctx.fill();
      ctx.fillStyle = pal.leaf[0]; ctx.beginPath(); ctx.arc(cx, cy - top + r, r, 0, TAU); ctx.fill();
      ctx.fillStyle = pal.leaf[1]; ctx.beginPath(); ctx.arc(cx + r * .4, cy - top + r * .62, r * .58, 0, TAU); ctx.fill();
      if (pal === PAL[3]) { ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(cx, cy - top + r * .9, r * .82, Math.PI * 1.1, Math.PI * 1.9); ctx.fill(); } // 눈 모자
    }
  }
  /* 계절 기믹 그리기 */
  function drawMover(type, gx, gy, bump, bdir) {
    const wob = bump ? Math.sin(Play.t * 50) * bump * .06 : 0, bx = gx + wob * (bdir ? bdir[0] || 1 : 1), by = gy + wob * (bdir ? bdir[1] : 0);
    const [cx, cy] = P(bx + .5, by + .5);
    if (type === 'crate') {
      prism(bx + .07, by + .07, bx + .93, by + .93, 1.0, '#E9BC84', '#D29A5E', '#B98048');
      ctx.strokeStyle = 'rgba(110,70,35,.45)'; ctx.lineWidth = Math.max(1.2, V.tw * .02);
      for (const z of [.33, .66]) { ctx.beginPath(); ctx.moveTo(...P(bx + .07, by + .93, z)); ctx.lineTo(...P(bx + .93, by + .93, z)); ctx.lineTo(...P(bx + .93, by + .07, z)); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(...P(bx + .07, by + .93, 0)); ctx.lineTo(...P(bx + .93, by + .93, 1)); ctx.stroke();
    } else { // 화분 + 해바라기
      prism(bx + .2, by + .2, bx + .8, by + .8, .45, '#E9A57A', '#D9875A', '#BF6F46');
      const top = P(bx + .5, by + .5, 1.55), base = P(bx + .5, by + .5, .45);
      ctx.strokeStyle = '#5E8E4E'; ctx.lineWidth = Math.max(3, V.tw * .06); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(...base); ctx.lineTo(...top); ctx.stroke();
      ctx.fillStyle = '#79B46A';
      ctx.beginPath(); ctx.ellipse(base[0] - V.tw * .12, base[1] - V.hu * .45, V.tw * .13, V.tw * .06, -.5, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(base[0] + V.tw * .12, base[1] - V.hu * .7, V.tw * .13, V.tw * .06, .5, 0, TAU); ctx.fill();
      ctx.fillStyle = '#F5C545';
      for (let k = 0; k < 10; k++) { const a = k / 10 * TAU; ctx.beginPath(); ctx.arc(top[0] + Math.cos(a) * V.tw * .13, top[1] + Math.sin(a) * V.tw * .13, V.tw * .07, 0, TAU); ctx.fill(); }
      ctx.fillStyle = '#8A5A34'; ctx.beginPath(); ctx.arc(top[0], top[1], V.tw * .11, 0, TAU); ctx.fill();
    }
  }
  // 회전체의 화면상 뼈대(선분 목록) — 터치 판정용. drawRotor와 같은 치수
  function rotorSegments(r, angDeg) {
    const a = angDeg * Math.PI / 180, ax = Math.cos(a), ay = Math.sin(a), cx = r.x + .5, cy = r.y + .5, seg = [];
    if (r.type === 'fence') {
      const L = 1.42;
      for (const z of [.45, .9]) seg.push([P(cx - ax * L, cy - ay * L, z), P(cx + ax * L, cy + ay * L, z)]);
      for (const k of [-1, -.5, 0, .5, 1]) { const px = cx + ax * L * k * .97, py = cy + ay * L * k * .97; seg.push([P(px, py, 0), P(px, py, 1.1)]); }
    } else {
      seg.push([P(cx, cy, 0), P(cx, cy, 2.45)], [P(cx - .2, cy + .2, 1), P(cx + .2, cy - .2, 1)]);
      const hx = cx + ay * .3, hy = cy - ax * .3, zc = 2.07;
      seg.push([P(hx - ax * 1.4, hy - ay * 1.4, zc), P(hx + ax * 1.4, hy + ay * 1.4, zc)], [P(hx, hy, zc - 1.37), P(hx, hy, zc + 1.33)]);
    }
    return seg;
  }
  function drawRotor(r, angDeg) {
    const a = angDeg * Math.PI / 180, ax = Math.cos(a), ay = Math.sin(a), cx = r.x + .5, cy = r.y + .5;
    ctx.lineCap = 'round';
    if (r.type === 'fence') {
      const L = 1.42, pts = k => [cx + ax * L * k, cy + ay * L * k];
      ctx.strokeStyle = '#A8754D'; ctx.lineWidth = Math.max(3, V.tw * .07);
      for (const z of [.45, .9]) { ctx.beginPath(); ctx.moveTo(...P(...pts(-1), z)); ctx.lineTo(...P(...pts(1), z)); ctx.stroke(); }
      ctx.strokeStyle = '#C99366'; ctx.lineWidth = Math.max(4, V.tw * .09);
      for (const k of [-1, -.5, 0, .5, 1]) { const [px, py] = pts(k * .97); ctx.beginPath(); ctx.moveTo(...P(px, py, 0)); ctx.lineTo(...P(px, py, 1.1)); ctx.stroke(); }
    } else {
      prism(cx - .28, cy - .28, cx + .28, cy + .28, 2.0, '#F1E7DA', '#DCCDBA', '#C5B49E');
      // 지붕
      poly([P(cx - .32, cy + .32, 2.0), P(cx + .32, cy + .32, 2.0), P(cx, cy, 2.45)], '#C8705A');
      poly([P(cx + .32, cy - .32, 2.0), P(cx + .32, cy + .32, 2.0), P(cx, cy, 2.45)], '#B05D49');
      const hub = [cx + ay * .3, cy - ax * .3], zc = 2.07;
      const blade = (dx, dy, dz) => { ctx.beginPath(); ctx.moveTo(...P(hub[0], hub[1], zc)); ctx.lineTo(...P(hub[0] + dx, hub[1] + dy, zc + dz)); ctx.stroke(); };
      ctx.strokeStyle = '#7A5A44'; ctx.lineWidth = Math.max(5, V.tw * .12);
      blade(ax * 1.4, ay * 1.4, 0); blade(-ax * 1.4, -ay * 1.4, 0); blade(0, 0, 1.33); blade(0, 0, -1.37);
      ctx.strokeStyle = '#FBF5EC'; ctx.lineWidth = Math.max(3, V.tw * .08);
      blade(ax * 1.35, ay * 1.35, 0); blade(-ax * 1.35, -ay * 1.35, 0); blade(0, 0, 1.28); blade(0, 0, -1.3);
      ctx.fillStyle = '#7A5A44'; ctx.beginPath(); ctx.arc(...P(hub[0], hub[1], zc), Math.max(3, V.tw * .06), 0, TAU); ctx.fill();
    }
  }
  function drawCloud(x, y) {
    const [cx, cy] = P(x, y, 1.9), w = V.tw * .5;
    ctx.save(); ctx.globalAlpha = .93; ctx.fillStyle = '#FFFFFF';
    for (const [dx, dy, r] of [[-.75, .12, .42], [-.25, -.18, .55], [.35, -.08, .5], [.8, .14, .38], [0, .2, .45]]) { ctx.beginPath(); ctx.arc(cx + dx * w, cy + dy * w, r * w, 0, TAU); ctx.fill(); }
    ctx.fillStyle = 'rgba(200,205,225,.55)'; ctx.beginPath(); ctx.ellipse(cx, cy + w * .42, w * 1.1, w * .16, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
  function drawVine(v, h) {
    const cx = v.x + .5, cy = v.y + .5, [bx, by] = P(cx, cy), [tx, ty] = P(cx, cy, Math.max(h, 2.7));
    ctx.strokeStyle = '#B48A64'; ctx.lineWidth = Math.max(2, V.tw * .035);
    for (const o of [-.18, .18]) { ctx.beginPath(); ctx.moveTo(bx + o * V.tw, by); ctx.lineTo(tx + o * V.tw, ty); ctx.stroke(); }
    for (let z = .4; z < 2.7; z += .55) { const [lx, ly] = P(cx, cy, z); ctx.beginPath(); ctx.moveTo(lx - V.tw * .18, ly); ctx.lineTo(lx + V.tw * .18, ly); ctx.stroke(); }
    const steps = Math.max(1, Math.round(h / .22));
    for (let k = 0; k < steps; k++) {
      const z = (k + .5) / steps * h, [lx, ly] = P(cx, cy, z), side = (k % 2 ? 1 : -1) * V.tw * .12;
      ctx.fillStyle = k % 3 ? '#7FB06A' : '#97C682';
      ctx.beginPath(); ctx.ellipse(lx + side, ly, V.tw * .17, V.tw * .11, side > 0 ? .4 : -.4, 0, TAU); ctx.fill();
    }
    const [fx, fy] = P(cx, cy, h); ctx.fillStyle = '#B6A0E8'; ctx.beginPath(); ctx.arc(fx, fy - 2, V.tw * .07, 0, TAU); ctx.fill();
  }
  function drawLantern(l) {
    const [bx, by] = P(l.lx, l.ly), [tx, ty] = P(l.lx, l.ly, 1.0), [gx, gy] = P(l.lx, l.ly, C.LANTERN_H);
    ctx.strokeStyle = '#4A3F5C'; ctx.lineWidth = Math.max(3, V.tw * .06); ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    glow(gx, gy, V.tw * (.45 + .03 * Math.sin(Play.t * 6)), 'rgba(255,196,90,.75)');
    ctx.fillStyle = '#FFE7A3'; ctx.strokeStyle = '#4A3F5C'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(gx - V.tw * .09, gy - V.tw * .12, V.tw * .18, V.tw * .2, 3); ctx.fill(); ctx.stroke();
  }
  function drawBush(x, y) {
    const [cx, cy] = P(x + .5, y + .5), r = V.tw * .14;
    ctx.fillStyle = (pal.bush || ['#7FAA6C'])[0]; ctx.beginPath(); ctx.arc(cx - r * .7, cy - r * .5, r, 0, TAU); ctx.fill();
    ctx.fillStyle = (pal.bush || [0, '#9AC787'])[1]; ctx.beginPath(); ctx.arc(cx + r * .5, cy - r * .7, r * 1.05, 0, TAU); ctx.fill();
  }
  function drawSeed(x, y, S) {
    const [cx, cy] = P(x + .5, y + .5), s = V.tw, t = Play.t;
    glow(cx, cy, s * (.55 + .04 * Math.sin(t * 2)), 'rgba(255,220,140,.75)');
    // 클리어 연출: 싹이 튼다
    let g = 0;
    if (S.mode === 'clearing' || S.mode === 'done') { const T1 = SaveSystem.s.reduceMotion ? 0 : 2.6; g = clamp((S.clearT - T1) / 1.0, 0, 1); }
    ctx.fillStyle = '#8A6142'; ctx.beginPath(); ctx.ellipse(cx, cy - s * .04, s * .13, s * .085, 0, 0, TAU); ctx.fill();
    const stem = s * (.12 + .5 * ease(g));
    ctx.strokeStyle = '#6FA35E'; ctx.lineWidth = Math.max(2, s * .04); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx, cy - s * .08); ctx.lineTo(cx, cy - s * .08 - stem); ctx.stroke();
    ctx.fillStyle = '#8CCB72';
    const ly = cy - s * .08 - stem * .7, lr = s * (.07 + .1 * g);
    ctx.beginPath(); ctx.ellipse(cx - lr, ly, lr, lr * .5, -.5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + lr, ly - lr * .3, lr, lr * .5, .5, 0, TAU); ctx.fill();
    if (g > .6) { // 꽃
      const fy = cy - s * .08 - stem, fr = s * .1 * (g - .6) / .4;
      ctx.fillStyle = LEVEL_FLOWER(Play.idx);
      for (let k = 0; k < 5; k++) { const a = k / 5 * TAU; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * fr, fy + Math.sin(a) * fr, fr * .8, 0, TAU); ctx.fill(); }
      ctx.fillStyle = '#F5C545'; ctx.beginPath(); ctx.arc(cx, fy, fr * .6, 0, TAU); ctx.fill();
    }
  }
  function drawFirefly(x, y, i) {
    const t = Play.t + i * 1.7, [px, py] = P(x + .5 + Math.sin(t * 1.3) * .08, y + .5 + Math.cos(t) * .08, .45 + .1 * Math.sin(t * 2));
    const [sx, sy] = P(x + .5, y + .5);
    ctx.fillStyle = 'rgba(200,140,40,.18)'; ctx.beginPath(); ctx.ellipse(sx, sy, V.tw * .07, V.tw * .035, 0, 0, TAU); ctx.fill();
    glow(px, py, V.tw * .3, `rgba(255,196,60,${.55 + .25 * Math.sin(t * 5)})`);
    ctx.fillStyle = '#FFF7D6'; ctx.strokeStyle = '#E9A93A'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(px, py, Math.max(3, V.tw * .05), 0, TAU); ctx.fill(); ctx.stroke();
  }
  function drawUmb(u, S) {
    if (u.alpha <= 0) return;
    const [cx, cy] = P(u.x + .5, u.y + .5), t = Play.t;
    const w = V.tw * .38, h = V.tw * .44;
    const breathe = 1 + .045 * Math.sin(t * 2.6);
    const ex = u.expose / TUNE.grace, jit = ex > 0 ? (Math.random() - .5) * 3 * ex : 0;
    const hop = u.path ? Math.abs(Math.sin(u.prog * Math.PI)) * V.tw * .06 : 0;
    ctx.save(); ctx.globalAlpha = u.alpha;
    ctx.fillStyle = 'rgba(42,35,80,.18)'; ctx.beginPath(); ctx.ellipse(cx, cy, w * .55, w * .22, 0, 0, TAU); ctx.fill();
    ctx.translate(cx + jit, cy - hop); ctx.scale(1 / Math.sqrt(breathe), breathe);
    ctx.fillStyle = '#2A2350';
    ctx.beginPath();
    ctx.moveTo(-w / 2, 0); ctx.lineTo(-w / 2, -h + w / 2); ctx.arc(0, -h + w / 2, w / 2, Math.PI, TAU); ctx.lineTo(w / 2, 0);
    // 아랫단: 물결 세 개 (노출 중이면 흔들림)
    for (let k = 2; k >= 0; k--) { const x0 = -w / 2 + w * k / 3, wob = ex > 0 ? Math.sin(t * 40 + k) * 2 * ex : 0; ctx.quadraticCurveTo(x0 + w / 6, -w * .16 + wob, x0, 0); }
    ctx.closePath(); ctx.fill();
    // 눈
    const f = (u.face || 0) * w * .08, ey = -h + w * .52;
    ctx.fillStyle = '#fff';
    if (u.happy) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.6, w * .07); ctx.lineCap = 'round';
      for (const sx of [-1, 1]) { ctx.beginPath(); ctx.arc(f + sx * w * .19, ey + w * .05, w * .08, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke(); }
    } else {
      const blink = (t % 4.2) < .12 ? .2 : 1;
      for (const sx of [-1, 1]) { ctx.beginPath(); ctx.ellipse(f + sx * w * .19, ey, w * .085, w * .13 * blink, 0, 0, TAU); ctx.fill(); }
    }
    ctx.restore();
  }
  const FLOWERS = ['#EE9FAE', '#F4B860', '#B9A3E3', '#F28B82', '#8EC5E8', '#F5A3C7', '#F7C873', '#C7A4E6', '#EE9FAE', '#9FD3A8'];
  const LEVEL_FLOWER = i => FLOWERS[i % FLOWERS.length];

  function drawSlider() {
    const y = V.sliderY, s = V.W / 390, half = 64 * s, cx = V.W / 2;
    ctx.strokeStyle = '#D9BC9C'; ctx.fillStyle = '#D9BC9C'; ctx.lineWidth = 4 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(cx - half, y); ctx.lineTo(cx + half, y); ctx.stroke();
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx + d * (half + 9 * s), y); ctx.lineTo(cx + d * (half - 1 * s), y - 6 * s); ctx.lineTo(cx + d * (half - 1 * s), y + 6 * s); ctx.closePath(); ctx.fill(); }
    const kx = cx + clamp(Play.sliderOff, -half, half);
    ctx.fillStyle = '#FDF4E6'; ctx.strokeStyle = '#D2A986'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.arc(kx, y, 13 * s, 0, TAU); ctx.fill(); ctx.stroke();
  }

  // 글 없는 온보딩: 손 모양 아이콘
  function drawHand(x, y, press, alpha = 1) {
    const s = V.W / 390;
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.globalAlpha = .92 * alpha;
    if (press) { ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 10 + 12 * press, 0, TAU); ctx.stroke(); }
    ctx.fillStyle = '#FDF4E6'; ctx.strokeStyle = '#2A2350'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-3, 2); ctx.lineTo(-3, -16); ctx.quadraticCurveTo(0, -21, 3, -16); ctx.lineTo(3, -3);
    ctx.lineTo(4, -6); ctx.quadraticCurveTo(8, -9, 10, -5); ctx.lineTo(10, -2); ctx.quadraticCurveTo(14, -5, 16, -1);
    ctx.lineTo(16, 14); ctx.quadraticCurveTo(14, 24, 4, 24); ctx.lineTo(0, 24); ctx.quadraticCurveTo(-8, 22, -12, 10); ctx.lineTo(-14, 4); ctx.quadraticCurveTo(-11, 0, -7, 4); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
  }
  /* ───────── Guide: 글 없는 안내 — 다음 행동을 화면에 직접 표시 ─────────
     솔버가 지금 상태에서 가장 우아한 해법의 첫 구간을 찾는다.
     해 조정이면 궤도 위 '유령 태양' + 흐르는 화살표 + 손 스와이프,
     걷기면 바닥에 흐르는 길 화살표 + 도착 칸을 탭하는 손. */
  const Guide = {
    key: '', step: null,
    visible() {
      const u = Play.umb;
      return Play.mode === 'play' && u && !u.path && !Play.showRewindHand && (Play.tutGuide || Play.guideOn)
        && !(Play.lvl.autoWalk && Play.reachHasGoal && !Play.dragging);
    },
    update() {
      if (!this.visible()) return;
      const stand = UmbraAgent.stand(), d = Math.round(Play.sun), key = d + ':' + stand + ':' + Play.cfg + ':' + (Play.naive ? 1 : 0);
      if (key === this.key) return;
      // 해를 끄는 동안에는 목표를 유지하고, 손을 뗀 뒤 다시 계산한다 (큰 레벨에서 솔버가 0.1~0.3초)
      if (Play.dragging && this.step && this.step.type === 'sun') return;
      this.key = key; this.step = null; this.born = Play.t;
      if (Play.naive) { if (d !== Play.naiveDeg) this.step = { type: 'sun', deg: Play.naiveDeg }; return; }
      if (Play.map[stand] !== 1) return;
      const r = C.solve(Play.L, d, stand, Play.cfg);
      if (!r.solvable || !r.phases.length) return;
      const ph = r.phases[0];
      if (ph.type === 'sun') this.step = { type: 'sun', deg: ph.to.deg, lim: this.safeLim(d, ph.to.deg, stand) };
      else if (ph.type === 'obj') this.step = { type: ph.acts[0].kind, obj: ph.acts[0].obj, dir: ph.acts[0].dir };
      else { const path = C.findPath(Play.L, Play.map, stand, ph.to.cell); if (path) this.step = { type: 'walk', cell: ph.to.cell, path }; }
    },
    // 지금 각도에서 목표까지, 엄브 칸이 계속 그늘인 데까지만 허용 구간으로 잡는다
    safeLim(from, to, stand) {
      const sg = Math.sign(to - from) || 1; let k = from;
      while (k !== to && Play.L.mapAt(Play.cfg, k + sg)[stand] === 1) k += sg;
      return [Math.min(from, k), Math.max(from, k)];
    },
    fade() { return clamp((Play.t - (this.born || 0)) / .35, 0, 1); },
    drawSky() {
      const st = this.step; if (!this.visible() || !st || st.type !== 'sun') return;
      const { arcX: cx, arcY: cy, arcR: R } = V, s = V.W / 390, t = Play.t, A = this.fade();
      const a0 = Play.sun * Math.PI / 180, a1 = st.deg * Math.PI / 180;
      ctx.save(); ctx.globalAlpha = A;
      // 지금 해 → 목표 해: 흐르는 점선
      ctx.strokeStyle = 'rgba(240,150,40,.9)'; ctx.lineWidth = 4 * s; ctx.lineCap = 'round';
      ctx.setLineDash([1, 11 * s]); ctx.lineDashOffset = -t * 40 * s;
      ctx.beginPath(); ctx.arc(cx, cy, R, Math.PI + a0, Math.PI + a1, a1 < a0); ctx.stroke(); ctx.setLineDash([]);
      // 유령 태양
      const gx = cx - R * Math.cos(a1), gy = cy - R * Math.sin(a1), k = (t * .8) % 1;
      ctx.strokeStyle = `rgba(240,150,40,${.6 * (1 - k)})`; ctx.lineWidth = 2.5 * s;
      ctx.beginPath(); ctx.arc(gx, gy, (16 + 22 * k) * s, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(255,179,71,.28)'; ctx.beginPath(); ctx.arc(gx, gy, 16 * s, 0, TAU); ctx.fill();
      ctx.setLineDash([4 * s, 4 * s]); ctx.strokeStyle = 'rgba(240,150,40,.95)'; ctx.lineWidth = 2.2 * s;
      ctx.beginPath(); ctx.arc(gx, gy, 16 * s, 0, TAU); ctx.stroke();
      // 점선 원에 딱 맞았을 때: 번쩍 퍼지는 고리
      const lk = (Play.t - (Play.sunLockT ?? -9)) / .5;
      if (lk >= 0 && lk < 1) { ctx.setLineDash([]); ctx.strokeStyle = `rgba(255,230,160,${1 - lk})`; ctx.lineWidth = 4 * s * (1 - lk);
        ctx.beginPath(); ctx.arc(gx, gy, (16 + 30 * lk) * s, 0, TAU); ctx.stroke(); }
      ctx.restore();
    },
    objCenter(st) {
      const L = Play.L, n = L.n;
      if (st.type === 'push') { const v = Play.vis.movers[st.obj]; return [v.x + .5, v.y + .5]; }
      const r = L.rotors[st.obj]; return [r.x + .5, r.y + .5];
    },
    drawFloor() {
      const st = this.step; if (!this.visible() || !st) return;
      if (st.type === 'push' || st.type === 'rotate') return this.drawObjFloor(st);
      if (st.type !== 'walk') return;
      const n = Play.L.n, t = Play.t, path = st.path, A = this.fade();
      ctx.save(); ctx.globalAlpha = A; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      // 칸 사이마다 셰브론, 앞쪽으로 빛이 흘러간다
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i], b = path[i + 1];
        const [x0, y0] = P(a % n + .5, ((a / n) | 0) + .5), [x1, y1] = P(b % n + .5, ((b / n) | 0) + .5);
        const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, ang = Math.atan2(y1 - y0, x1 - x0), sz = V.tw * .12;
        const w = ((t * 3 - i) % (path.length + 1) + path.length + 1) % (path.length + 1), hi = w < 1 ? 1 - w : 0;
        ctx.strokeStyle = `rgba(255,255,255,${.5 + .5 * hi})`; ctx.lineWidth = Math.max(2.5, V.tw * (.045 + .02 * hi));
        ctx.save(); ctx.translate(mx, my); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-sz * .6, -sz); ctx.lineTo(sz * .5, 0); ctx.lineTo(-sz * .6, sz); ctx.stroke(); ctx.restore();
      }
      // 도착 칸: 숨쉬는 테두리
      const c = st.cell, x = c % n, y = (c / n) | 0, p = .5 + .5 * Math.sin(t * 5);
      ctx.strokeStyle = `rgba(255,255,255,${.6 + .4 * p})`; ctx.lineWidth = 2.5;
      const m = .12 - .05 * p;
      poly([P(x + m, y + m), P(x + 1 - m, y + m), P(x + 1 - m, y + 1 - m), P(x + m, y + 1 - m)]); ctx.stroke();
      ctx.restore();
    },
    drawObjFloor(st) {
      const t = Play.t, A = this.fade(), [ox, oy] = this.objCenter(st), p = .5 + .5 * Math.sin(t * 5);
      ctx.save(); ctx.globalAlpha = A; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (st.type === 'push') {
        // 상자가 갈 칸으로 흐르는 셰브론 두 개 + 도착 칸 테두리
        const [dx, dy] = st.dir, [x0, y0] = P(ox, oy), [x1, y1] = P(ox + dx, oy + dy), ang = Math.atan2(y1 - y0, x1 - x0), sz = V.tw * .14;
        for (let k = 0; k < 2; k++) {
          const f = .35 + k * .3, hi = ((t * 2 - k * .5) % 1 + 1) % 1 < .5 ? 1 : .5;
          ctx.strokeStyle = `rgba(255,255,255,${hi})`; ctx.lineWidth = Math.max(3, V.tw * .06);
          ctx.save(); ctx.translate(lerp(x0, x1, f), lerp(y0, y1, f)); ctx.rotate(ang);
          ctx.beginPath(); ctx.moveTo(-sz * .6, -sz); ctx.lineTo(sz * .5, 0); ctx.lineTo(-sz * .6, sz); ctx.stroke(); ctx.restore();
        }
        const tx = Math.floor(ox) + dx, ty = Math.floor(oy) + dy, m = .12 - .05 * p;
        ctx.setLineDash([6, 5]); ctx.strokeStyle = `rgba(255,255,255,${.6 + .4 * p})`; ctx.lineWidth = 2.5;
        poly([P(tx + m, ty + m), P(tx + 1 - m, ty + m), P(tx + 1 - m, ty + 1 - m), P(tx + m, ty + 1 - m)]); ctx.stroke();
      } else {
        // 바닥에 도는 화살표 고리
        const [cx, cy] = P(ox, oy), R = V.tw * .62, a0 = t * 2;
        ctx.save(); ctx.translate(cx, cy); ctx.scale(1, .5);
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = Math.max(3, V.tw * .06);
        ctx.beginPath(); ctx.arc(0, 0, R, a0, a0 + Math.PI * 1.5); ctx.stroke();
        const ex = Math.cos(a0 + Math.PI * 1.5) * R, ey = Math.sin(a0 + Math.PI * 1.5) * R, ta = a0 + Math.PI * 1.5 + Math.PI / 2;
        ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.beginPath();
        ctx.moveTo(ex + Math.cos(ta) * R * .28, ey + Math.sin(ta) * R * .28);
        ctx.lineTo(ex + Math.cos(ta + 2.4) * R * .2, ey + Math.sin(ta + 2.4) * R * .2);
        ctx.lineTo(ex + Math.cos(ta - 2.4) * R * .2, ey + Math.sin(ta - 2.4) * R * .2); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    },
    drawTop() {
      const st = this.step; if (!this.visible() || !st) return;
      const t = Play.t, A = this.fade();
      if (st.type === 'push') {
        // 손가락이 상자를 잡고 미는 방향으로 끈다
        const [ox, oy] = this.objCenter(st), k = (t * .8) % 1, e = ease(Math.min(1, k * 1.4)), s = V.W / 390;
        const [x, y] = P(ox + st.dir[0] * .8 * e, oy + st.dir[1] * .8 * e, .5);
        const a = k < .1 ? k / .1 : k > .85 ? (1 - k) / .15 : 1;
        return drawHand(x, y + 18 * s, k < .15 ? (k / .15) : 0, a * A);
      }
      if (st.type === 'rotate') { const [ox, oy] = this.objCenter(st), [px, py] = P(ox, oy, .5); return drawHand(px + 2, py + 20 * V.W / 390, (t * 1.1) % 1, A); }
      if (st.type === 'sun') {
        if (Play.dragging) return;
        // 판 아래에서 손가락이 해를 옮길 방향으로 쓸어 준다 (상대 드래그)
        const dir = Math.sign(st.deg - Play.sun) || 1, k = (t * .7) % 1, s = V.W / 390;
        const x = V.W / 2 + dir * lerp(-55, 55, ease(Math.min(1, k * 1.3))) * s;
        const a = k < .1 ? k / .1 : k > .8 ? (1 - k) / .2 : 1;
        drawHand(x, V.sliderY + 24 * s, 0, a * A);
      } else {
        const n = Play.L.n, c = st.cell, [px, py] = P(c % n + .5, ((c / n) | 0) + .5);
        drawHand(px + 2, py + 20 * V.W / 390, (t * 1.1) % 1, A); // 손가락 끝이 칸 중심에
      }
    },
  };

  /* ───────── InputRouter: 빈 곳 드래그 = 태양, 물체 드래그 = 밀기, 물체 탭 = 회전, 바닥 탭 = 이동 ───────── */
  const InputRouter = {
    down: null,
    init() {
      cv.addEventListener('pointerdown', e => this.onDown(e));
      cv.addEventListener('pointermove', e => this.onMove(e));
      cv.addEventListener('pointerup', e => this.onUp(e));
      cv.addEventListener('pointercancel', e => this.onUp(e, true));
    },
    local(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; },
    onDown(e) {
      AudioFX.init();
      if (Screens.cur === 'title') { Screens.show('map'); return; }
      if (Screens.cur !== 'play' || this.down) return;
      cv.setPointerCapture(e.pointerId);
      const [x, y] = this.local(e);
      this.down = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ax: e.clientX, ay: e.clientY, drag: false, obj: Play.mode === 'play' ? Gimmicks.hit(x, y) : null };
    },
    onMove(e) {
      const d = this.down; if (!d || d.id !== e.pointerId) return;
      if (!d.drag && Math.hypot(e.clientX - d.x, e.clientY - d.y) > TUNE.tapSlop) { d.drag = true; Play.dragging = !(d.obj && d.obj.kind === 'mover'); }
      if (d.drag && Play.mode === 'play') {
        if (d.obj && d.obj.kind === 'mover') {
          // 물체 밀기: 손가락이 반 칸쯤 움직일 때마다 그 방향(격자 축)으로 한 칸
          const dx = e.clientX - d.ax, dy = e.clientY - d.ay;
          if (Math.hypot(dx, dy) > V.tw * 0.42) {
            const u = dx / (V.tw / 2), v = dy / (V.th / 2), gx = (u + v) / 2, gy = (v - u) / 2;
            const dir = Math.abs(gx) > Math.abs(gy) ? [Math.sign(gx), 0] : [0, Math.sign(gy)];
            Gimmicks.push(d.obj.i, dir);
            d.ax = e.clientX; d.ay = e.clientY;
          }
        } else {
          const dx = e.clientX - d.lx;
          // 상대 드래그: 손가락 위치와 무관하게 이동량만 쓴다
          SunController.set(Play.sun + dx * 180 / (V.W * 0.85));
          Play.sliderOff += dx;
        }
      }
      d.lx = e.clientX;
    },
    onUp(e, cancel) {
      const d = this.down; if (!d || d.id !== e.pointerId) return;
      this.down = null; Play.dragging = false;
      if (d.drag || cancel || Play.mode !== 'play') return;
      // 울타리 그림이 뒤쪽 땅을 가릴 때: 그 땅으로 걸어갈 수 있으면 걷기가 우선 (울타리 자기 칸을 누르면 언제나 회전)
      if (d.obj && d.obj.kind === 'rotor') { if (!(d.obj.via === 'shape' && this.tap(e, true))) Gimmicks.rotate(d.obj.i); }
      else if (d.obj && d.obj.kind === 'mover') { Play.vis.bump[d.obj.i] = .6; Play.vis.bumpDir = [0, 0]; } // 상자는 끌어서 민다
      else this.tap(e);
    },
    tap(e, quiet) {
      const [x, y] = this.local(e);
      const u = (x - V.ox) / (V.tw / 2), v = (y - V.oy) / (V.th / 2);
      const gx = Math.floor((u + v) / 2), gy = Math.floor((v - u) / 2), n = Play.L.n;
      if (gx < 0 || gy < 0 || gx >= n || gy >= n) return false;
      const c = gy * n + gx;
      if (UmbraAgent.walkTo(c)) { Play.tapDone = true; return true; }
      if (quiet) return false;
      if (c !== UmbraAgent.stand()) { AudioFX.no(); haptic(15); Fx.burst(gx + .5, gy + .5, '#E9B98C', 5); }
    },
  };

  /* ───────── HUD ───────── */
  const Hud = {
    render() { document.querySelectorAll('#hud .dot').forEach((d, i) => d.classList.toggle('on', !!Play.collected[i])); },
    dots(i) { this.render(); const d = document.querySelectorAll('#hud .dot')[i]; d.classList.add('pop'); setTimeout(() => d.classList.remove('pop'), 300); },
  };

  /* ───────── 타이틀: 정원 전경, 해가 천천히 떠오른다 ───────── */
  const Title = {
    sun: 4, t: 0, play: null,
    enter() {
      const lv = LEVELS[0], L = C.prepare(lv);
      layoutBoard(L.n);
      this.play = { L, lvl: lv, cfg: L.cfg0, season: 0, map: L.mapAt(L.cfg0, 4), umb: { x: lv.start[0], y: lv.start[1], cell: L.start, alpha: 1, expose: 0, face: 1 }, mode: 'title', particles: [], collected: [] };
      this.t = 0;
    },
    update(dt) {
      this.t += dt;
      this.sun = 4 + 66 * ease(Math.min(1, this.t / 7));
      this.play.map = this.play.L.mapAt(0, Math.round(this.sun)); this.play.sunVis = this.sun;
    },
  };

  /* ───────── 지도 / 클리어 / 정원 (SVG, 780×1688 기준 좌표) ───────── */
  const ICON_GEAR = '<g fill="none" stroke="#2A2350" stroke-width="3.4" stroke-linecap="round"><circle r="6"/><path d="M0-17v5M0 12v5M-17 0h5M12 0h5M-12-12l3.5 3.5M8.5 8.5L12 12M-12 12l3.5-3.5M8.5-8.5L12-12"/></g>';
  const NODES = [[220, 1120], [300, 1180], [400, 1200], [500, 1170], [560, 1100], [540, 1020], [450, 980], [350, 990], [260, 940], [240, 860], [310, 800], [410, 790], [500, 820], [570, 770], [540, 690]];
  const SEASONS = [{ c1: '#CFDFB0', c2: '#DDE7C6', dot: '#8DBF6A' }, { c1: '#F6D896', c2: '#FAE6B8', dot: '#F2CC79' }, { c1: '#EDBE95', c2: '#F4D4B6', dot: '#E3A27E' }, { c1: '#C9D3DE', c2: '#DCE3EA', dot: '#B5C3D2' }];
  let mapPage = 0;
  const SEASON_DECO = ['#9DC47F', '#F2C25E', '#E3955A', '#FFFFFF'];
  // 계절 기믹 표식 (글 대신 그림): 봄 구름, 여름 상자, 가을 풍차, 겨울 달
  const SEASON_ICON = [
    '<circle cx="-22" cy="6" r="20" fill="#fff"/><circle cx="4" cy="-6" r="26" fill="#fff"/><circle cx="30" cy="8" r="18" fill="#fff"/><rect x="-40" y="6" width="86" height="18" rx="9" fill="#fff"/>',
    '<path d="M-26-14l26-13 26 13v30l-26 13-26-13z" fill="#D29A5E"/><path d="M-26-14l26 13 26-13-26-13z" fill="#E9BC84"/><path d="M0-1v30" stroke="#B98048" stroke-width="3"/>',
    '<rect x="-10" y="-6" width="20" height="40" fill="#F1E7DA"/><path d="M-12-6h24l-12-14z" fill="#C8705A"/><g stroke="#7A5A44" stroke-width="6" stroke-linecap="round"><path d="M0-12v-30M0-12v30M0-12h-30M0-12h30"/></g>',
    '<circle r="26" fill="#F4F6FF"/><circle cx="12" cy="-8" r="21" fill="#F5ECDE"/>',
  ];
  function flowerSVG(x, y, col, r = 20) {
    let p = '';
    for (let k = 0; k < 5; k++) { const a = k / 5 * TAU - Math.PI / 2; p += `<circle cx="${x + Math.cos(a) * r * .55}" cy="${y + Math.sin(a) * r * .55}" r="${r * .48}" fill="${col}"/>`; }
    return p + `<circle cx="${x}" cy="${y}" r="${r * .3}" fill="#F5C545"/>`;
  }
  function islandPath(ox) { return `M${ox + 400} 600 C${ox + 620} 600 ${ox + 720} 700 ${ox + 720} 940 C${ox + 720} 1180 ${ox + 600} 1280 ${ox + 400} 1280 C${ox + 200} 1280 ${ox + 80} 1180 ${ox + 80} 940 C${ox + 80} 700 ${ox + 180} 600 ${ox + 400} 600Z`; }
  function innerPath(ox) { return `M${ox + 400} 670 C${ox + 580} 670 ${ox + 660} 760 ${ox + 660} 950 C${ox + 660} 1140 ${ox + 560} 1210 ${ox + 400} 1210 C${ox + 240} 1210 ${ox + 140} 1140 ${ox + 140} 950 C${ox + 140} 760 ${ox + 220} 670 ${ox + 400} 670Z`; }

  const MapScreen = {
    render() {
      const cur = SaveSystem.current(), total = LEVELS.length * 3;
      let s = `<svg class="full" viewBox="0 0 780 1688" preserveAspectRatio="xMidYMid slice"><rect width="780" height="1688" fill="#F5ECDE"/>`;
      s += `<g transform="translate(60 128)"><circle r="16" fill="#F8E3A8"/><circle r="9" fill="#F5C545"/></g><text x="104" y="140" font-size="36" font-weight="700" fill="#2A2350" font-family="system-ui,sans-serif">${SaveSystem.total()} / ${total}</text>`;
      s += `<g class="node" id="mapGear" role="button" aria-label="설정" tabindex="0" transform="translate(704 128)"><circle r="44" fill="#FDF4E6"/>${ICON_GEAR}</g>`;
      s += `<circle cx="390" cy="340" r="80" fill="#FBE3C6"/><circle cx="390" cy="340" r="44" fill="#FFB347"/>`;
      s += `<g id="mapStrip" transform="translate(${-mapPage * 780} 0)">`;
      SEASONS.forEach((se, k) => {
        const ox = k * 780;
        s += `<ellipse cx="${ox + 400}" cy="1280" rx="340" ry="72" fill="#C9A57E"/><path d="${islandPath(ox)}" fill="${se.c1}"/><path d="${innerPath(ox)}" fill="${se.c2}"/>`;
        const idx = LEVELS.map((l, i) => i).filter(i => (LEVELS[i].season || 0) === k);
        const deco = SEASON_DECO[k];
        s += `<circle cx="${ox + 176}" cy="760" r="32" fill="${deco}"/><circle cx="${ox + 636}" cy="940" r="26" fill="${deco}"/><circle cx="${ox + 192}" cy="1200" r="22" fill="${deco}"/>`;
        s += `<g transform="translate(${ox + 400} 520)" opacity=".9">${SEASON_ICON[k]}</g>`; // 이 계절의 새 기믹
        if (!idx.length || !SaveSystem.unlocked(idx[0])) {
          // 아직 잠긴 계절: 자물쇠
          s += `<g transform="translate(${ox + 400} 940)" opacity=".55"><rect x="-34" y="-8" width="68" height="56" rx="12" fill="#2A2350"/><path d="M-20-8v-14a20 20 0 0 1 40 0v14" fill="none" stroke="#2A2350" stroke-width="9"/></g>`;
          return;
        }
        s += `<polyline points="${NODES.map(([x, y]) => (x + ox) + ' ' + y).join(' ')}" fill="none" stroke="#F6E7D8" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`;
        NODES.forEach(([x0, y], slot) => {
          const x = x0 + ox, i = idx[slot], built = i !== undefined, done = built && SaveSystem.cleared(i), open = built && SaveSystem.unlocked(i);
          const lab = built ? `스테이지 ${LEVELS[i].id}` : '준비 중';
          s += `<g class="node" data-i="${built ? i : -1}" role="button" tabindex="${open ? 0 : -1}" aria-label="${lab}${done ? ', 완료' : open ? '' : ', 잠김'}">`;
          if (done) s += `<circle class="base" cx="${x}" cy="${y}" r="26" fill="${se.c2}" opacity=".01"/>` + flowerSVG(x, y, FLOWERS[i % FLOWERS.length]);
          else if (i === cur) s += `<circle cx="${x}" cy="${y}" r="40" fill="#F8D88E" opacity=".55"/><circle class="base" cx="${x}" cy="${y}" r="24" fill="#FDF4E6" stroke="#F0A02C" stroke-width="5"/><path d="M${x - 6} ${y - 10}l15 10-15 10z" fill="#F0A02C"/>`;
          else if (open) s += `<circle class="base" cx="${x}" cy="${y}" r="18" fill="#FDF4E6" stroke="#F0A02C" stroke-width="3.5"/>`;
          else s += `<circle class="base" cx="${x}" cy="${y}" r="18" fill="#F4F3EA" stroke="${se.dot}" stroke-width="3" ${built ? '' : 'stroke-dasharray="5 5" opacity=".6"'}/>`;
          s += '</g>';
        });
      });
      s += `</g>`;
      if (mapPage < 3) s += `<ellipse cx="${800}" cy="940" rx="60" ry="240" fill="${SEASONS[mapPage + 1].c1}" opacity=".9"/>`;
      SEASONS.forEach((se, k) => { s += `<circle class="node sdot" data-p="${k}" role="button" aria-label="계절 ${k + 1}" tabindex="0" cx="${342 + k * 32}" cy="1456" r="${k === mapPage ? 10 : 8}" fill="${se.dot}" opacity="${k === mapPage ? 1 : .7}"/>`; });
      s += `<g class="node" id="toGarden" role="button" aria-label="내 정원" tabindex="0" transform="translate(668 1544)"><circle r="64" fill="#2A2350"/><path d="M-12 4h24l-4 22h-16z" fill="#FDF4E6"/><path d="M0 4v-18" stroke="#8CCB72" stroke-width="3"/><ellipse cx="-6" cy="-8" rx="6" ry="3" fill="#8CCB72" transform="rotate(-30 -6 -8)"/><circle cx="0" cy="-16" r="7" fill="#EE9FAE"/></g>`;
      s += `</svg>`;
      $('#map').innerHTML = s;
      $('#map').querySelectorAll('[data-i]').forEach(g => g.addEventListener('click', () => {
        const i = +g.dataset.i;
        if (i >= 0 && i < LEVELS.length && SaveSystem.unlocked(i)) Flow.start(i); else { toast('🔒'); AudioFX.no(); }
      }));
      $('#map').querySelectorAll('[data-p]').forEach(g => g.addEventListener('click', () => { mapPage = +g.dataset.p; this.render(); }));
      $('#mapGear').addEventListener('click', () => Screens.settings('map'));
      $('#toGarden').addEventListener('click', () => Screens.show('garden'));
      keyActivate($('#map'));
    },
  };
  // 좌우 스와이프로 계절 넘기기
  (() => {
    let sx = null;
    $('#map').addEventListener('pointerdown', e => { sx = e.clientX; });
    $('#map').addEventListener('pointerup', e => {
      if (sx === null) return; const dx = e.clientX - sx; sx = null;
      if (Math.abs(dx) > 50) { mapPage = clamp(mapPage + (dx < 0 ? 1 : -1), 0, 3); MapScreen.render(); }
    });
  })();

  const ClearScreen = {
    render() {
      const got = Play.lastGot, col = LEVEL_FLOWER(Play.idx), hasNext = Play.idx + 1 < LEVELS.length;
      let s = `<svg class="full" viewBox="0 0 780 1688" preserveAspectRatio="xMidYMid slice"><rect width="780" height="1688" fill="#F4D7B4"/>`;
      [[160, 500], [260, 360], [520, 340], [600, 440], [640, 660], [140, 760]].forEach(([x, y], i) => s += `<circle cx="${x}" cy="${y}" r="${4 + (i % 3)}" fill="#FFF3D6"><animate attributeName="opacity" values="1;.3;1" dur="${2 + i * .4}s" repeatCount="indefinite"/></circle>`);
      s += `<circle cx="390" cy="720" r="220" fill="#F8D8AA" opacity=".8"/><circle cx="390" cy="720" r="140" fill="#FBDFB0"/>`;
      s += `<ellipse cx="390" cy="960" rx="180" ry="40" fill="#C8A27B"/><ellipse cx="390" cy="948" rx="160" ry="30" fill="#D9BD9A"/>`;
      s += `<g class="grow"><path d="M390 940 C392 880 386 830 392 770" stroke="#6E9A5B" stroke-width="10" fill="none" stroke-linecap="round"/>`;
      s += `<path d="M392 830 C420 800 460 806 482 828 C450 842 420 842 392 830Z" fill="#9FD07D"/><path d="M386 862 C360 840 320 842 302 868 C330 878 360 876 386 862Z" fill="#8CC06C"/>`;
      for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; s += `<ellipse cx="${390 + Math.cos(a) * 46}" cy="${720 + Math.sin(a) * 46}" rx="44" ry="30" fill="${col}" transform="rotate(${k * 60} ${390 + Math.cos(a) * 46} ${720 + Math.sin(a) * 46})"/>`; }
      s += `<circle cx="390" cy="720" r="24" fill="#F5C545"/></g>`;
      // 움브 (웃는 눈)
      s += `<g transform="translate(220 942)"><ellipse cy="2" rx="30" ry="8" fill="#2A2350" opacity=".15"/><path d="M-26 0V-34a26 26 0 0 1 52 0V0q-4-8-8.6 0t-8.7 0-8.7 0-8.7 0-8.7 0z" fill="#2A2350"/><path d="M-15-36q5-6 10 0M5-36q5-6 10 0" stroke="#fff" stroke-width="3.4" fill="none" stroke-linecap="round"/></g>`;
      for (let i = 0; i < 3; i++) {
        const x = 302 + i * 88;
        s += i < got ? `<circle cx="${x}" cy="1120" r="32" fill="#F8D8A0" opacity=".7"/><circle cx="${x}" cy="1120" r="16" fill="#F5C545"><animate attributeName="r" values="0;19;16" dur=".5s" begin="${.3 + i * .25}s" fill="freeze"/></circle>` : `<circle cx="${x}" cy="1120" r="16" fill="none" stroke="#B9875F" stroke-width="4"/>`;
      }
      s += `<g class="node" id="cRetry" role="button" aria-label="다시 하기" tabindex="0" transform="translate(190 1480)"><circle r="56" fill="#FDF4E6"/><g transform="translate(-20 -20)" fill="none" stroke="#2A2350" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 13a11 11 0 1 1-2 12"/><path d="M11 7v7h7"/></g></g>`;
      s += `<g class="node" id="cNext" role="button" aria-label="${hasNext ? '다음 스테이지' : '지도'}" tabindex="0" transform="translate(390 1480)"><circle r="96" fill="#2A2350" opacity=".15"/><circle r="80" fill="#2A2350"/><path d="M-16 0h32M4-14l14 14-14 14" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
      s += `<g class="node" id="cMap" role="button" aria-label="지도" tabindex="0" transform="translate(590 1480)"><circle r="56" fill="#FDF4E6"/><g transform="translate(-14 -14)" fill="none" stroke="#2A2350" stroke-width="2.8" stroke-linejoin="round"><path d="M3 6l7-3 8 3 7-3v19l-7 3-8-3-7 3z"/><path d="M10 3v19M18 6v19"/></g></g>`;
      s += `</svg>`;
      $('#clear').innerHTML = s;
      AudioFX.bloom();
      $('#cRetry').addEventListener('click', () => Flow.restart());
      $('#cMap').addEventListener('click', () => Screens.show('map'));
      $('#cNext').addEventListener('click', () => {
        const nx = Play.idx + 1;
        if (nx < LEVELS.length && SaveSystem.unlocked(nx)) Flow.start(nx); else Screens.show('map');
      });
      keyActivate($('#clear'));
    },
  };

  const GardenScreen = {
    render() {
      let s = `<svg class="full" viewBox="0 0 780 1688" preserveAspectRatio="xMidYMid slice"><rect width="780" height="1688" fill="#F5ECDE"/>`;
      s += `<g class="node" id="gBack" role="button" aria-label="지도로" tabindex="0" transform="translate(76 128)"><circle r="44" fill="#FDF4E6"/><path d="M8-14L-8 0 8 14" stroke="#2A2350" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>`;
      s += `<g transform="translate(640 128)"><circle r="16" fill="#F8E3A8"/><circle r="9" fill="#F5C545"/></g><text x="668" y="140" font-size="34" font-weight="700" fill="#2A2350" font-family="system-ui,sans-serif">${SaveSystem.total()}</text>`;
      s += `<circle cx="390" cy="380" r="80" fill="#FBE3C6"/><circle cx="390" cy="380" r="44" fill="#FFB347"/>`;
      s += `<ellipse cx="390" cy="1080" rx="370" ry="230" fill="#C9A57E"/><ellipse cx="390" cy="1056" rx="360" ry="220" fill="#DDE7C6"/>`;
      const pos = LEVELS.map((_, i) => { const row = Math.floor(i / 7), col = i % 7; return [120 + col * 90 + (row % 2) * 45, 920 + row * 92]; });
      LEVELS.forEach((lv, i) => {
        const [x, y] = pos[i], done = SaveSystem.cleared(i);
        s += `<path d="M${x - 26} ${y - 30}h52l-8 44h-36z" fill="#D58C5E"/><rect x="${x - 30}" y="${y - 38}" width="60" height="12" rx="4" fill="#E3A274"/>`;
        if (done) s += `<path d="M${x} ${y - 38}V${y - 92}" stroke="#6E9A5B" stroke-width="6"/><ellipse cx="${x + 13}" cy="${y - 62}" rx="13" ry="6" fill="#9FD07D"/>` + flowerSVG(x, y - 98, FLOWERS[i % FLOWERS.length], 24);
        else s += `<ellipse cx="${x}" cy="${y - 38}" rx="10" ry="6" fill="#8A6142"/>`;
      });
      // 모은 반딧불이 정원 위를 떠다닌다
      for (let k = 0; k < SaveSystem.total(); k++) {
        const x = 120 + (k * 137) % 540, y = 560 + (k * 89) % 380;
        s += `<circle cx="${x}" cy="${y}" r="7" fill="#FFE07A"><animate attributeName="cy" values="${y};${y - 24};${y}" dur="${3 + k % 4}s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;.35;1" dur="${1.6 + (k % 3) * .5}s" repeatCount="indefinite"/></circle>`;
      }
      s += `</svg>`;
      $('#garden').innerHTML = s;
      $('#gBack').addEventListener('click', () => Screens.show('map'));
      keyActivate($('#garden'));
    },
  };

  function keyActivate(root) {
    root.querySelectorAll('[role=button]').forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.dispatchEvent(new MouseEvent('click', { bubbles: true })); } }));
  }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.style.fontSize = '42px'; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 700); }

  /* ───────── 설정 ───────── */
  const OPTS = [
    ['colorblind', '색약 모드', '빛 영역에 사선 무늬', '<path d="M3 12h18M7 6l10 12M17 6L7 18" stroke="#6C69AE" stroke-width="2"/>'],
    ['lefty', '왼손 모드', '버튼 좌우 반전', '<path d="M8 20v-9M12 20V6M16 20v-7" stroke="#2A2350" stroke-width="2.4" stroke-linecap="round"/>'],
    ['haptics', '진동', '그림자 경계와 빛 노출', '<rect x="8" y="4" width="8" height="16" rx="2" fill="none" stroke="#2A2350" stroke-width="2"/><path d="M4 9v6M20 9v6" stroke="#2A2350" stroke-width="2" stroke-linecap="round"/>'],
    ['sound', '소리', '발걸음 멜로디', '<path d="M5 10h3l5-4v12l-5-4H5z" fill="#2A2350"/><path d="M16 9a4 4 0 0 1 0 6" stroke="#2A2350" stroke-width="2" fill="none"/>'],
    ['reduceMotion', '모션 줄이기', '클리어 타임랩스 생략', '<circle cx="12" cy="12" r="7" fill="none" stroke="#2A2350" stroke-width="2"/><path d="M12 8v4l3 2" stroke="#2A2350" stroke-width="2" fill="none"/>'],
    ['hint', '막힘 안내', '30초 멈추면 다음 행동을 화면에 표시', '<circle cx="12" cy="12" r="5" fill="#F5C545"/><circle cx="12" cy="12" r="9" fill="none" stroke="#F5C545" stroke-width="1.5" opacity=".5"/>'],
  ];
  function renderOpts() {
    $('#opts').innerHTML = OPTS.map(([k, t, d, ic]) => `<div class="opt"><span class="ic"><svg width="22" height="22" viewBox="0 0 24 24">${ic}</svg></span><span class="t">${t}<small>${d}</small></span><button class="tog" role="switch" data-k="${k}" aria-checked="${!!SaveSystem.s[k]}" aria-label="${t}"></button></div>`).join('');
    $('#opts').querySelectorAll('.tog').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.k; SaveSystem.s[k] = !SaveSystem.s[k]; SaveSystem.save(); b.setAttribute('aria-checked', SaveSystem.s[k]);
      app.classList.toggle('lefty', SaveSystem.s.lefty);
    }));
  }
  $('#devUnlock').addEventListener('click', () => { SaveSystem.data.unlockAll = true; SaveSystem.save(); toast('🔓'); });
  $('#devReset').addEventListener('click', () => { const s = SaveSystem.data.settings; localStorage.removeItem(SaveSystem.key); SaveSystem.load(); SaveSystem.data.settings = s; SaveSystem.save(); toast('↺'); });
  $('#devSolver').addEventListener('click', () => {
    const lines = LEVELS.map((lv, i) => { const L = C.prepare(lv), r = C.solve(L, lv.sun, L.start); return `${lv.id}  ${lv.n}×${lv.n}  최소 구간 ${r.phases.length} (${r.phases.map(p => p.type === 'sun' ? `☀${p.from.deg}→${p.to.deg}` : '걷기').join(' · ')})`; });
    let box = $('#solverInfo');
    if (!box) { box = document.createElement('pre'); box.id = 'solverInfo'; $('#settings .panel').appendChild(box); }
    box.textContent = '자동 솔버 (1° 단위)\n' + lines.join('\n');
  });

  /* ───────── Screens ───────── */
  const Screens = {
    cur: null, settingsFrom: null,
    show(name) {
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('on'));
      this.cur = name;
      if (name === 'title') { Title.enter(); $('#title').classList.add('on'); }
      if (name === 'map') { mapPage = LEVELS[SaveSystem.current()].season || 0; MapScreen.render(); $('#map').classList.add('on'); }
      if (name === 'play') { $('#hud').classList.add('on'); layoutBoard(Play.L.n); }
      if (name === 'paused') { $('#hud').classList.add('on'); $('#pause').classList.add('on'); }
      if (name === 'clear') { ClearScreen.render(); $('#clear').classList.add('on'); }
      if (name === 'garden') { GardenScreen.render(); $('#garden').classList.add('on'); }
      Play.rewindHeld = false; $('#btnRewind').classList.remove('held');
    },
    settings(from) {
      this.settingsFrom = from; renderOpts();
      if (from === 'pause') { this.cur = 'settingsPlay'; $('#pause').classList.remove('on'); }
      $('#settings').classList.add('on');
    },
    closeSettings() {
      $('#settings').classList.remove('on');
      if (this.settingsFrom === 'pause') this.show('paused'); else this.show('map');
    },
  };

  // 버튼
  $('#btnPause').addEventListener('click', () => { if (Play.mode === 'play' || Play.mode === 'rewind') Screens.show('paused'); });
  $('#btnResume').addEventListener('click', () => Screens.show('play'));
  $('#btnGuide').addEventListener('click', () => { Play.guideOn = true; Guide.key = ''; Screens.show('play'); });
  $('#btnRestart').addEventListener('click', () => Flow.restart());
  $('#btnToMap').addEventListener('click', () => Screens.show('map'));
  $('#btnSettings2').addEventListener('click', () => Screens.settings('pause'));
  $('#btnCloseSettings').addEventListener('click', () => Screens.closeSettings());
  $('#pause').addEventListener('click', e => { if (e.target.id === 'pause') Screens.show('play'); });
  const rw = $('#btnRewind');
  const rwOn = e => { e.preventDefault(); AudioFX.init(); if (Play.showRewindHand) { Play.showRewindHand = false; $('#rwHand').classList.remove('on'); } if (Play.mode !== 'play' && Play.mode !== 'rewind') return; Play.rewindHeld = true; rw.classList.add('held'); rw.classList.remove('glow'); try { rw.setPointerCapture(e.pointerId); } catch (_) {} };
  const rwOff = () => { Play.rewindHeld = false; rw.classList.remove('held'); };
  rw.addEventListener('pointerdown', rwOn); rw.addEventListener('pointerup', rwOff); rw.addEventListener('pointercancel', rwOff); rw.addEventListener('lostpointercapture', rwOff);
  rw.addEventListener('contextmenu', e => e.preventDefault());
  $('#title').addEventListener('pointerdown', () => { AudioFX.init(); Screens.show('map'); });

  // 데스크톱 키보드: ←/→ 태양, Z(누르고 있기) 되감기, Esc 일시정지
  const keys = {};
  window.addEventListener('keydown', e => {
    if (Screens.cur === 'title') { Screens.show('map'); return; }
    if (Screens.cur !== 'play') return;
    keys[e.key] = true;
    if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') { Play.rewindHeld = true; rw.classList.add('held'); }
    if (e.key === 'Escape' && Play.mode === 'play') Screens.show('paused');
  });
  window.addEventListener('keyup', e => {
    keys[e.key] = false;
    if (e.key === 'z' || e.key === 'Z' || e.key === 'Backspace') { Play.rewindHeld = false; rw.classList.remove('held'); }
  });
  setInterval(() => {
    if (Screens.cur !== 'play' || Play.mode !== 'play') return;
    const d = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
    Play.dragging = !!d || !!InputRouter.down?.drag;
    if (d) { SunController.set(Play.sun + d * 1.2); Play.sliderOff += d * 3; Play.dragDone = true; }
  }, 16);

  app.classList.toggle('lefty', SaveSystem.s.lefty);
  new ResizeObserver(resize).observe(app);
  resize();
  InputRouter.init();
  // 주소 뒤 #1-4 처럼 붙이면 그 스테이지로 바로 (테스트용)
  const hashIdx = LEVELS.findIndex(l => '#' + l.id === location.hash);
  if (hashIdx >= 0) { SaveSystem.data.unlockAll = true; Flow.start(hashIdx); } else Screens.show('title');
  requestAnimationFrame(frame);

  window.Umbra = { Play, Flow, SaveSystem, SunController, UmbraAgent, Screens }; window.UmbraGuide = Guide; window.Umbra.Gimmicks = Gimmicks; window.__P = P; window.__V = V; // 디버그용
})();
