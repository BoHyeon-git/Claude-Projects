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
      Play.sun = clamp(deg, lo, hi);
      ShadowGrid.update();
    },
  };

  // 판정과 화면이 같은 격자를 쓴다: 보이는 그림자 = 걸을 수 있는 그림자
  const ShadowGrid = {
    update(force) {
      const d = Math.round(Play.sun);
      if (d === Play.mapDeg && !force) return false;
      const prevReach = Play.reach;
      Play.mapDeg = d; Play.map = Play.L.maps[d];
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

  /* ───────── RewindSystem: 0.1초마다 상태 저장, 길게 눌러 거꾸로 감기 ───────── */
  const RewindSystem = {
    snap() {
      const u = Play.umb;
      return { sun: Play.sun, x: u.x, y: u.y, cell: u.cell, from: u.from, to: u.to, prog: u.prog, col: Play.collected.slice() };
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
      Play.sun = s.sun; ShadowGrid.update(true);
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
      Play.idx = i; Play.lvl = LEVELS[i]; Play.L = C.prepare(Play.lvl);
      layoutBoard(Play.L.n);
      Play.mapDeg = -1; Play.sun = Play.lvl.sun; Play.sunVis = Play.sun;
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
      while (k > 0) { const s = Play.rec[k]; if (Play.L.maps[Math.round(s.sun)][s.cell] === 1) break; k--; }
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
          Play.map = Play.L.maps[Math.round(Play.sunVis)];
        } else if (Play.clearT > T1 + 1.3) { Play.mode = 'done'; Screens.show('clear'); }
        break;
      }
    }
  }

  /* ───────── Renderer ───────── */
  function skyColor(deg) {
    // 아침(살구) → 정오(크림) → 노을(분홍빛)
    const a = [246, 222, 204], m = [244, 231, 214], e = [243, 212, 196];
    const t = deg / 180, c = t < .5 ? a.map((v, i) => lerp(v, m[i], t * 2)) : m.map((v, i) => lerp(v, e[i], (t - .5) * 2));
    return `rgb(${c.map(Math.round).join(',')})`;
  }

  function render() {
    const W = V.W, H = V.H;
    ctx.setTransform(V.dpr, 0, 0, V.dpr, 0, 0);
    if (Screens.cur === 'play' || Screens.cur === 'paused' || Screens.cur === 'settingsPlay') {
      ctx.fillStyle = skyColor(Play.sunVis); ctx.fillRect(0, 0, W, H);
      drawSunArc(Play.sunVis);
      Guide.drawSky();
      drawBoard(Play, true);
      if (Play.mode !== 'clearing' && Play.mode !== 'done') drawSlider();
      Guide.drawTop();
    } else if (Screens.cur === 'title') {
      ctx.fillStyle = skyColor(Title.sun); ctx.fillRect(0, 0, W, H);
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

  function poly(pts, fill) { ctx.beginPath(); ctx.moveTo(...pts[0]); for (let i = 1; i < pts.length; i++) ctx.lineTo(...pts[i]); ctx.closePath(); if (fill) { ctx.fillStyle = fill; ctx.fill(); } }

  function drawBoard(S, live) {
    const L = S.L, n = L.n, map = S.map, t = Play.t;
    // 판 두께
    poly([P(0, n), P(n, n), [P(n, n)[0], P(n, n)[1] + V.depth], [P(0, n)[0], P(0, n)[1] + V.depth]], '#DDB58C');
    poly([P(n, 0), P(n, n), [P(n, n)[0], P(n, n)[1] + V.depth], [P(n, 0)[0], P(n, 0)[1] + V.depth]], '#C79C72');
    const showReach = live && S.reach && S.dragging;
    const pulse = .5 + .5 * Math.sin(t * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x, sh = map[i] === 1, odd = (x + y) & 1;
      const pts = [P(x, y), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1)];
      poly(pts, sh ? (odd ? '#6562A7' : '#6E6BB0') : (odd ? '#F2D8B5' : '#F8E5CA'));
      if (!sh && SaveSystem.s.colorblind) hatch(pts);
      if (showReach && sh && S.reach.has(i)) { poly(pts, `rgba(255,255,255,${0.07 + 0.09 * pulse})`); }
    }
    // 목표 칸: 점선 테두리 + 빛무리
    const gx = L.goal % n, gy = (L.goal / n) | 0;
    ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 2;
    poly([P(gx + .1, gy + .1), P(gx + .9, gy + .1), P(gx + .9, gy + .9), P(gx + .1, gy + .9)]); ctx.stroke(); ctx.restore();
    // 힌트: 반딧불 하나가 다음 칸에서 깜빡인다
    if (live) Guide.drawFloor();

    // 깊이 정렬해 그릴 것들
    const items = [];
    for (const o of L.occluders) items.push({ d: o.x + o.y + 1, f: () => drawObj(o) });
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
      ctx.fillStyle = '#7DA068'; ctx.beginPath(); ctx.arc(cx, cy - top + r, r, 0, TAU); ctx.fill();
      ctx.fillStyle = '#95BD80'; ctx.beginPath(); ctx.arc(cx + r * .4, cy - top + r * .62, r * .58, 0, TAU); ctx.fill();
    }
  }
  function drawBush(x, y) {
    const [cx, cy] = P(x + .5, y + .5), r = V.tw * .14;
    ctx.fillStyle = '#7FAA6C'; ctx.beginPath(); ctx.arc(cx - r * .7, cy - r * .5, r, 0, TAU); ctx.fill();
    ctx.fillStyle = '#9AC787'; ctx.beginPath(); ctx.arc(cx + r * .5, cy - r * .7, r * 1.05, 0, TAU); ctx.fill();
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
      const stand = UmbraAgent.stand(), d = Math.round(Play.sun), key = d + ':' + stand + ':' + (Play.naive ? 1 : 0);
      if (key === this.key) return;
      this.key = key; this.step = null; this.born = Play.t;
      if (Play.naive) { if (d !== Play.naiveDeg) this.step = { type: 'sun', deg: Play.naiveDeg }; return; }
      if (Play.map[stand] !== 1) return;
      const r = C.solve(Play.L, d, stand);
      if (!r.solvable || !r.phases.length) return;
      const ph = r.phases[0];
      if (ph.type === 'sun') this.step = { type: 'sun', deg: ph.to.deg };
      else { const path = C.findPath(Play.L, Play.map, stand, ph.to.cell); if (path) this.step = { type: 'walk', cell: ph.to.cell, path }; }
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
      ctx.restore();
    },
    drawFloor() {
      const st = this.step; if (!this.visible() || !st || st.type !== 'walk') return;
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
    drawTop() {
      const st = this.step; if (!this.visible() || !st) return;
      const t = Play.t, A = this.fade();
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

  /* ───────── InputRouter: 빈 곳 드래그 = 태양, 탭 = 이동 ───────── */
  const InputRouter = {
    down: null,
    init() {
      cv.addEventListener('pointerdown', e => this.onDown(e));
      cv.addEventListener('pointermove', e => this.onMove(e));
      cv.addEventListener('pointerup', e => this.onUp(e));
      cv.addEventListener('pointercancel', e => this.onUp(e, true));
    },
    onDown(e) {
      AudioFX.init();
      if (Screens.cur === 'title') { Screens.show('map'); return; }
      if (Screens.cur !== 'play' || this.down) return;
      cv.setPointerCapture(e.pointerId);
      this.down = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, drag: false };
    },
    onMove(e) {
      const d = this.down; if (!d || d.id !== e.pointerId) return;
      if (!d.drag && Math.hypot(e.clientX - d.x, e.clientY - d.y) > TUNE.tapSlop) { d.drag = true; Play.dragging = true; }
      if (d.drag && Play.mode === 'play') {
        const dx = e.clientX - d.lx;
        // 상대 드래그: 손가락 위치와 무관하게 이동량만 쓴다
        SunController.set(Play.sun + dx * 180 / (V.W * 0.85));
        Play.sliderOff += dx; Play.hintTimer = Math.min(Play.hintTimer, TUNE.hintAfter);
        if (Math.abs(e.clientX - d.x) > 40) Play.dragDone = true;
      }
      d.lx = e.clientX;
    },
    onUp(e, cancel) {
      const d = this.down; if (!d || d.id !== e.pointerId) return;
      this.down = null; Play.dragging = false;
      if (!d.drag && !cancel && Play.mode === 'play') this.tap(e);
    },
    tap(e) {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const u = (x - V.ox) / (V.tw / 2), v = (y - V.oy) / (V.th / 2);
      const gx = Math.floor((u + v) / 2), gy = Math.floor((v - u) / 2), n = Play.L.n;
      if (gx < 0 || gy < 0 || gx >= n || gy >= n) return;
      const c = gy * n + gx;
      if (UmbraAgent.walkTo(c)) { Play.tapDone = true; }
      else if (c !== UmbraAgent.stand()) { AudioFX.no(); haptic(15); Fx.burst(gx + .5, gy + .5, '#E9B98C', 5); }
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
      this.play = { L, lvl: lv, map: L.maps[4], umb: { x: lv.start[0], y: lv.start[1], cell: L.start, alpha: 1, expose: 0, face: 1 }, mode: 'title', particles: [], collected: [] };
      this.t = 0;
    },
    update(dt) {
      this.t += dt;
      this.sun = 4 + 66 * ease(Math.min(1, this.t / 7));
      this.play.map = this.play.L.maps[Math.round(this.sun)];
    },
  };

  /* ───────── 지도 / 클리어 / 정원 (SVG, 780×1688 기준 좌표) ───────── */
  const ICON_GEAR = '<g fill="none" stroke="#2A2350" stroke-width="3.4" stroke-linecap="round"><circle r="6"/><path d="M0-17v5M0 12v5M-17 0h5M12 0h5M-12-12l3.5 3.5M8.5 8.5L12 12M-12 12l3.5-3.5M8.5-8.5L12-12"/></g>';
  const NODES = [[220, 1120], [300, 1180], [400, 1200], [500, 1170], [560, 1100], [540, 1020], [450, 980], [350, 990], [260, 940], [240, 860], [310, 800], [410, 790], [500, 820], [570, 770], [540, 690]];
  const SEASONS = [{ c1: '#CFDFB0', c2: '#DDE7C6', dot: '#8DBF6A' }, { c1: '#F6D896', c2: '#FAE6B8', dot: '#F2CC79' }, { c1: '#EDBE95', c2: '#F4D4B6', dot: '#E3A27E' }, { c1: '#C9D3DE', c2: '#DCE3EA', dot: '#B5C3D2' }];
  let mapPage = 0;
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
        if (k === 0) {
          s += `<circle cx="176" cy="760" r="32" fill="#9DC47F"/><circle cx="636" cy="940" r="26" fill="#9DC47F"/><circle cx="192" cy="1200" r="22" fill="#9DC47F"/>`;
          s += `<polyline points="${NODES.map(p => p.join(' ')).join(' ')}" fill="none" stroke="#F6E7D8" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>`;
          NODES.forEach(([x, y], i) => {
            const built = i < LEVELS.length, done = built && SaveSystem.cleared(i), open = built && SaveSystem.unlocked(i);
            const lab = built ? `스테이지 ${LEVELS[i].id}` : '준비 중';
            s += `<g class="node" data-i="${i}" role="button" tabindex="${open ? 0 : -1}" aria-label="${lab}${done ? ', 완료' : open ? '' : ', 잠김'}">`;
            if (done) s += `<circle class="base" cx="${x}" cy="${y}" r="26" fill="${SEASONS[0].c2}" opacity=".01"/>` + flowerSVG(x, y, FLOWERS[i % FLOWERS.length]);
            else if (i === cur) s += `<circle cx="${x}" cy="${y}" r="40" fill="#F8D88E" opacity=".55"/><circle class="base" cx="${x}" cy="${y}" r="24" fill="#FDF4E6" stroke="#F0A02C" stroke-width="5"/><path d="M${x - 6} ${y - 10}l15 10-15 10z" fill="#F0A02C"/>`;
            else if (open) s += `<circle class="base" cx="${x}" cy="${y}" r="18" fill="#FDF4E6" stroke="#F0A02C" stroke-width="3.5"/>`;
            else s += `<circle class="base" cx="${x}" cy="${y}" r="18" fill="#EEF1DF" stroke="#AFC29A" stroke-width="3" ${built ? '' : 'stroke-dasharray="5 5" opacity=".7"'}/>`;
            s += '</g>';
          });
        } else {
          // 아직 잠긴 계절: 자물쇠
          s += `<g transform="translate(${ox + 400} 940)" opacity=".55"><rect x="-34" y="-8" width="68" height="56" rx="12" fill="#2A2350"/><path d="M-20-8v-14a20 20 0 0 1 40 0v14" fill="none" stroke="#2A2350" stroke-width="9"/></g>`;
        }
      });
      s += `</g>`;
      if (mapPage < 3) s += `<ellipse cx="${800}" cy="940" rx="60" ry="240" fill="${SEASONS[mapPage + 1].c1}" opacity=".9"/>`;
      SEASONS.forEach((se, k) => { s += `<circle class="node sdot" data-p="${k}" role="button" aria-label="계절 ${k + 1}" tabindex="0" cx="${342 + k * 32}" cy="1456" r="${k === mapPage ? 10 : 8}" fill="${se.dot}" opacity="${k === mapPage ? 1 : .7}"/>`; });
      s += `<g class="node" id="toGarden" role="button" aria-label="내 정원" tabindex="0" transform="translate(668 1544)"><circle r="64" fill="#2A2350"/><path d="M-12 4h24l-4 22h-16z" fill="#FDF4E6"/><path d="M0 4v-18" stroke="#8CCB72" stroke-width="3"/><ellipse cx="-6" cy="-8" rx="6" ry="3" fill="#8CCB72" transform="rotate(-30 -6 -8)"/><circle cx="0" cy="-16" r="7" fill="#EE9FAE"/></g>`;
      s += `</svg>`;
      $('#map').innerHTML = s;
      $('#map').querySelectorAll('[data-i]').forEach(g => g.addEventListener('click', () => {
        const i = +g.dataset.i;
        if (i < LEVELS.length && SaveSystem.unlocked(i)) Flow.start(i); else { toast('🔒'); AudioFX.no(); }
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
      s += `<ellipse cx="390" cy="1060" rx="340" ry="150" fill="#C9A57E"/><ellipse cx="390" cy="1036" rx="330" ry="140" fill="#DDE7C6"/>`;
      const pos = [[150, 970], [270, 950], [390, 940], [510, 950], [630, 970], [210, 1100], [330, 1120], [450, 1120], [570, 1100], [390, 1220]];
      LEVELS.forEach((lv, i) => {
        const [x, y] = pos[i % pos.length], done = SaveSystem.cleared(i);
        s += `<path d="M${x - 26} ${y - 30}h52l-8 44h-36z" fill="#D58C5E"/><rect x="${x - 30}" y="${y - 38}" width="60" height="12" rx="4" fill="#E3A274"/>`;
        if (done) s += `<path d="M${x} ${y - 38}V${y - 110}" stroke="#6E9A5B" stroke-width="6"/><ellipse cx="${x + 14}" cy="${y - 70}" rx="14" ry="7" fill="#9FD07D"/>` + flowerSVG(x, y - 118, FLOWERS[i % FLOWERS.length], 30);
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
      if (name === 'map') { MapScreen.render(); $('#map').classList.add('on'); }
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

  window.Umbra = { Play, Flow, SaveSystem, SunController, UmbraAgent, Screens }; window.UmbraGuide = Guide; // 디버그용
})();
