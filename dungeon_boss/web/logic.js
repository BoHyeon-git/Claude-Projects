// 던전 사장님 - 게임 규칙 (game/*.py 를 그대로 옮긴 것. 화면 코드 없음)
// DATA = { facilities, heroes, balance } 는 build_web.py 가 data/*.json 으로 채운다.
"use strict";

const EPS = 1e-9;

function makeData(facilities, heroes, balance) {
  const facilityOrder = Object.keys(facilities).sort((a, b) =>
    facilities[a].unlock - facilities[b].unlock || facilities[a].cost - facilities[b].cost);
  const heroOrder = Object.keys(heroes).sort((a, b) => heroes[a].unlock - heroes[b].unlock);
  return { facilities, heroes, balance, facilityOrder, heroOrder };
}

// ---------------------------------------------------------------- simulation
function heroLevel(D, runNotoriety) {
  return 1 + Math.floor(runNotoriety / D.balance.hero_level_per_notoriety);
}

function heroStats(D, job, level) {
  const h = D.heroes[job], b = D.balance;
  return [h.hp * b.hero_hp_growth ** (level - 1), h.gold * b.hero_gold_growth ** (level - 1)];
}

function levelMult(D, level) { return 1 + D.balance.level_damage_step * (level - 1); }

function facilityPower(D, fid, level) {
  const s = D.facilities[fid];
  return (s.dps ?? s.hit ?? 0) * levelMult(D, level);
}

class RunPlan {
  constructor(job, level, maxHp, gold, notoriety, nRooms) {
    Object.assign(this, { job, level, maxHp, gold, notoriety, nRooms });
    this.segments = [];
    this.outcome = "escaped";
    this.endTime = 0;
    this.deathRoom = null;
    this.damagedRooms = 0;
    this.baseReward = 0;
  }
  hpAt(t) {
    let hp = this.maxHp;
    for (const s of this.segments) {
      if (s.damage <= 0 || t < s.start) continue;
      hp -= s.kind === "hit" ? s.damage : s.damage * Math.min(t - s.start, s.hold) / s.hold;
    }
    return Math.max(0, hp);
  }
  position(t) {
    t = Math.min(t, this.endTime);
    for (const s of this.segments) {
      if (t < s.exit || (this.outcome === "killed" && s.room === this.deathRoom)) {
        if (t < s.start) return s.room + 0.5 * (t - s.enter) / (s.start - s.enter);
        if (t < s.start + s.hold) return s.room + 0.5;
        return s.room + 0.5 + 0.5 * Math.min(1, (t - s.start - s.hold) / Math.max(EPS, s.exit - s.start - s.hold));
      }
    }
    return this.nRooms;
  }
  heldIn(t) {
    for (const s of this.segments) if (s.hold > 0 && s.start <= t && t < s.start + s.hold) return s.room;
    return null;
  }
}

// layout: 방마다 [fid, level] 또는 null
function planRun(D, job, level, layout) {
  const b = D.balance, spec = D.heroes[job];
  const [maxHp, gold] = heroStats(D, job, level);
  const plan = new RunPlan(job, level, maxHp, gold, spec.notoriety, layout.length);
  let hp = maxHp, shields = spec.shields || 0;
  const trapCut = 1 - (spec.trap_resist || 0), monsterCut = 1 - (spec.monster_resist || 0);
  const half = b.walk_time / 2;
  let t = 0, webMult = 1, damaged = 0;
  for (let i = 0; i < layout.length; i++) {
    const cell = layout[i], enter = t, start = t + half;
    let kind = "none", dmg = 0, hold = 0, nextWeb = 1, blocked = false;
    if (cell) {
      const [fid, lvl] = cell, f = D.facilities[fid];
      const cut = f.kind === "monster" ? monsterCut : trapCut;
      if ("web" in f) { kind = "web"; nextWeb = f.web; }
      else if ("hit" in f) { kind = "hit"; dmg = facilityPower(D, fid, lvl) * cut; }
      else { kind = "hold"; hold = f.hold * webMult; dmg = facilityPower(D, fid, lvl) * hold * cut; }
      if (dmg > 0 && shields > 0) { shields--; blocked = true; dmg = 0; }
    }
    const exit = start + hold + half;
    plan.segments.push({ room: i, enter, start, hold, exit, kind, damage: dmg, blocked });
    if (dmg > 0) {
      damaged++;
      if (hp - dmg <= EPS) {
        plan.outcome = "killed";
        plan.endTime = kind === "hit" ? start : start + hold * hp / dmg;
        plan.deathRoom = i;
        plan.damagedRooms = damaged;
        let mult = 1 + b.stay_bonus_step * (damaged - 1);
        if (i === layout.length - 1) mult *= b.last_room_mult;
        plan.baseReward = gold * mult;
        return plan;
      }
      hp -= dmg;
    }
    t = exit;
    webMult = nextWeb;
  }
  plan.endTime = t;
  plan.damagedRooms = damaged;
  return plan;
}

function stealAmount(D, ownerGold, heroGold) {
  return Math.max(0, Math.min(ownerGold * D.balance.steal_ratio, heroGold));
}

function describePlan(p) {
  if (p.outcome === "killed") return (p.deathRoom === p.nRooms - 1 ? "마지막 방" : `방 ${p.deathRoom + 1}`) + "에서 처치";
  return "보물방 도달";
}

// ---------------------------------------------------------------- economy
const Eco = {
  levelupCost: (D, fid, level) => D.facilities[fid].cost * D.balance.levelup_base ** level,
  canLevel: (D, fid) => !D.facilities[fid].no_levelup,
  expandCost: (D, rooms) => D.balance.expand_base * D.balance.expand_mult ** (rooms - 3),
  certificates: (D, n) => Math.floor(Math.sqrt(Math.max(0, n) / D.balance.certificate_divisor)),
  canPrestige: (D, n) => n >= D.balance.prestige_min_notoriety,
  offlineReward: (D, avg, secs) =>
    Math.max(0, avg) * Math.max(0, Math.min(secs, D.balance.offline_max_seconds)) * D.balance.offline_ratio,
  perkPrice: (D, pid, owned) => { const p = D.balance.perks[pid]; return p.price + (p.price_step || 0) * owned; },
  incomeMult: (D, regulars) => 1 + D.balance.perks.regulars.bonus * regulars,
  codexMult: (D, kills) => 1 + (kills >= D.balance.codex_kills ? D.balance.codex_bonus : 0),
};

// ---------------------------------------------------------------- state
const INCOME_WINDOW = 120, FORECAST_LEN = 3;

class GameState {
  constructor(D, rng = Math.random) {
    this.D = D;
    this.rng = rng;
    const b = D.balance;
    this.certificates = 0;
    this.perks = { layouts: 0, regulars: 0, wide: 0, oracle: 0 };
    this.codex = Object.fromEntries(Object.keys(D.heroes).map((j) => [j, 0]));
    this.totalNotoriety = 0;
    this.prestiges = 0;
    this.savedLayouts = [null, null, null];
    this.avgIncome = 0;
    this.gold = b.start_gold;
    this.runNotoriety = 0;
    this.rooms = Array(b.start_rooms).fill(null); // { fid, level, spent } 또는 null
    this.clock = 0;
    this.day = 1;
    this.dayTime = 0;
    this.spawnTimer = 0;
    this.forecast = [];
    this.heroes = [];
    this.nextUid = 1;
    this.incomeLog = [];
    this.events = [];
    this.log = [];
    this.knownJobs = 0;
    this.refreshForecast();
  }
  choice(arr) { return arr[Math.floor(this.rng() * arr.length) % arr.length]; }

  // ---- 조회
  layout() { return this.rooms.map((r) => (r ? [r.fid, r.level] : null)); }
  heroLevel() { return heroLevel(this.D, this.runNotoriety); }
  unlockedJobs() {
    return this.D.heroOrder.filter((j) => !this.D.heroes[j].boss && this.runNotoriety >= this.D.heroes[j].unlock);
  }
  bossJob() { return Object.keys(this.D.heroes).find((j) => this.D.heroes[j].boss) || null; }
  bossUnlocked() { const j = this.bossJob(); return !!j && this.runNotoriety >= this.D.heroes[j].unlock; }
  facilityUnlocked(fid) { return this.runNotoriety >= this.D.facilities[fid].unlock; }
  forecastActive() { return this.unlockedJobs().length >= 2; }
  forecastDays() { return this.perks.oracle ? 2 : 1; }
  todayMain() { return this.forecast[0]; }
  incomeMultiplier() { return Eco.incomeMult(this.D, this.perks.regulars); }
  rewardMultiplier(job) { return this.incomeMultiplier() * Eco.codexMult(this.D, this.codex[job] || 0); }
  incomePerSec() {
    const span = Math.min(INCOME_WINDOW, Math.max(this.clock, 1));
    return this.incomeLog.reduce((a, [, x]) => a + x, 0) / span;
  }
  predictions() {
    const lvl = this.heroLevel(), layout = this.layout();
    const jobs = this.unlockedJobs();
    if (this.bossUnlocked()) jobs.push(this.bossJob());
    return jobs.map((j) => planRun(this.D, j, lvl, layout));
  }
  expectedReward(p) { return p.baseReward * this.rewardMultiplier(p.job); }

  // ---- 예보
  pickMain(prev) {
    let jobs = this.unlockedJobs();
    if (jobs.length >= 2 && jobs.includes(prev)) jobs = jobs.filter((j) => j !== prev);
    return this.choice(jobs);
  }
  refreshForecast(keepToday = true) {
    const jobs = this.unlockedJobs();
    this.knownJobs = jobs.length;
    if (jobs.length < 2) { this.forecast = Array(FORECAST_LEN).fill(jobs[0]); return; }
    const today = keepToday && this.forecast.length && jobs.includes(this.forecast[0]) ? this.forecast[0] : this.pickMain(null);
    this.forecast = [today];
    while (this.forecast.length < FORECAST_LEN) this.forecast.push(this.pickMain(this.forecast[this.forecast.length - 1]));
  }
  nextDay() {
    this.day++;
    this.forecast.shift();
    if (!this.forecastActive()) this.refreshForecast();
    while (this.forecast.length < FORECAST_LEN) this.forecast.push(this.pickMain(this.forecast[this.forecast.length - 1] ?? null));
    this.addLog(`${this.day}일째 영업 시작 · 오늘 손님: ${this.D.heroes[this.todayMain()].name}`);
  }

  // ---- 시간 진행
  update(dt) {
    while (dt > 0) { const s = Math.min(dt, 0.1); dt -= s; this.step(s); }
  }
  step(dt) {
    const b = this.D.balance;
    this.clock += dt;
    while (this.incomeLog.length && this.incomeLog[0][0] < this.clock - INCOME_WINDOW) this.incomeLog.shift();
    this.dayTime += dt;
    if (this.dayTime >= b.day_length) {
      this.dayTime -= b.day_length;
      if (this.bossUnlocked()) {
        this.spawn(this.bossJob(), this.dayTime);
        this.addLog("영업 마감! 용사 파티가 쳐들어온다");
      }
      this.nextDay();
    }
    this.spawnTimer += dt;
    while (this.spawnTimer >= b.spawn_interval) {
      this.spawnTimer -= b.spawn_interval;
      this.spawn(this.chooseJob(), this.spawnTimer);
    }
    for (const h of this.heroes) {
      h.t += dt;
      if (!h.done && h.t >= h.plan.endTime) this.resolve(h);
    }
    this.heroes = this.heroes.filter((h) => !h.done || h.t < h.plan.endTime + 1.2);
  }
  chooseJob() {
    const jobs = this.unlockedJobs(), main = this.todayMain();
    if (jobs.length < 2 || !jobs.includes(main)) return jobs.includes(main) ? main : jobs[0];
    if (this.rng() < this.D.balance.main_guest_share) return main;
    return this.choice(jobs.filter((j) => j !== main));
  }
  spawn(job, t = 0) {
    const h = { uid: this.nextUid++, plan: planRun(this.D, job, this.heroLevel(), this.layout()), t, done: false };
    this.heroes.push(h);
    return h;
  }
  resolve(h) {
    h.done = true;
    const p = h.plan, name = this.D.heroes[p.job].name;
    if (p.outcome === "killed") {
      const reward = this.expectedReward(p);
      this.earn(reward);
      this.runNotoriety += p.notoriety;
      this.totalNotoriety += p.notoriety;
      this.codex[p.job] = (this.codex[p.job] || 0) + 1;
      if (this.codex[p.job] === this.D.balance.codex_kills) this.addLog(`도감: ${name} ${this.codex[p.job]}번 처치! 보상 영구 +10%`);
      this.events.push({ type: "kill", room: p.deathRoom, amount: reward, uid: h.uid });
      this.checkUnlocks();
    } else {
      const stolen = stealAmount(this.D, this.gold, p.gold);
      this.gold -= stolen;
      this.events.push({ type: "steal", room: p.nRooms, amount: stolen, uid: h.uid });
      this.addLog(`${name}이(가) 보물방에서 ${fmt(stolen)}골드를 훔쳐 갔다`);
    }
  }
  checkUnlocks() {
    const jobs = this.unlockedJobs();
    if (jobs.length !== this.knownJobs) {
      this.addLog(`새 손님 등장: ${this.D.heroes[jobs[jobs.length - 1]].name}`);
      const had = this.knownJobs >= 2;
      this.knownJobs = jobs.length;
      if (!had && jobs.length >= 2) this.addLog("손님 예보가 시작됐다");
      this.refreshForecast();
    }
  }
  earn(x) { this.gold += x; this.incomeLog.push([this.clock, x]); }
  addLog(text) { this.log.push(text); if (this.log.length > 60) this.log.shift(); }
  popEvents() { const e = this.events; this.events = []; return e; }

  // ---- 배치 조작 (실패하면 이유 문자열, 성공하면 null)
  place(i, fid) {
    const f = this.D.facilities[fid];
    if (!this.facilityUnlocked(fid)) return `악명 ${f.unlock}이 필요합니다`;
    const old = this.rooms[i];
    if (old && old.fid === fid) return null;
    const refund = old ? old.spent : 0;
    if (this.gold + refund < f.cost) return "골드가 부족합니다";
    this.gold += refund - f.cost;
    this.rooms[i] = { fid, level: 1, spent: f.cost };
    return null;
  }
  remove(i) {
    const old = this.rooms[i];
    if (!old) return 0;
    this.gold += old.spent;
    this.rooms[i] = null;
    return old.spent;
  }
  levelup(i) {
    const r = this.rooms[i];
    if (!r) return "빈 방입니다";
    if (!Eco.canLevel(this.D, r.fid)) return "거미줄은 레벨업이 없습니다";
    const cost = Eco.levelupCost(this.D, r.fid, r.level);
    if (this.gold < cost) return "골드가 부족합니다";
    this.gold -= cost;
    r.spent += cost;
    r.level++;
    return null;
  }
  expand() {
    if (this.rooms.length >= this.D.balance.max_rooms) return "방은 최대 10칸입니다";
    const cost = Eco.expandCost(this.D, this.rooms.length);
    if (this.gold < cost) return "골드가 부족합니다";
    this.gold -= cost;
    this.rooms.push(null);
    return null;
  }
  swap(a, b) {
    const n = this.rooms.length;
    if (!(a >= 0 && a < n && b >= 0 && b < n)) return false;
    [this.rooms[a], this.rooms[b]] = [this.rooms[b], this.rooms[a]];
    return true;
  }

  // ---- 배치 저장
  saveLayout(slot) {
    if (!this.perks.layouts) return "배치 저장 특전이 필요합니다";
    this.savedLayouts[slot] = this.layout();
    return null;
  }
  layoutCost(layout) {
    let total = 0;
    for (const c of layout) {
      if (!c) continue;
      const [fid, lvl] = c;
      total += this.D.facilities[fid].cost;
      for (let l = 1; l < lvl; l++) total += Eco.levelupCost(this.D, fid, l);
    }
    return total;
  }
  loadLayout(slot) {
    let layout = this.savedLayouts[slot];
    if (!layout) return "저장된 배치가 없습니다";
    layout = layout.slice(0, this.rooms.length);
    if (layout.some((c) => c && !this.facilityUnlocked(c[0]))) return "아직 해금되지 않은 시설이 있습니다";
    const refund = this.rooms.reduce((a, r) => a + (r ? r.spent : 0), 0);
    const cost = this.layoutCost(layout);
    if (this.gold + refund < cost) return `골드가 부족합니다 (${fmt(cost)}골드 필요)`;
    this.gold += refund - cost;
    this.rooms = this.rooms.map((_, i) => {
      const c = layout[i];
      return c ? { fid: c[0], level: c[1], spent: this.layoutCost([c]) } : null;
    });
    return null;
  }

  // ---- 환생과 특전
  canPrestige() { return Eco.canPrestige(this.D, this.runNotoriety); }
  prestigeGain() { return Eco.certificates(this.D, this.runNotoriety); }
  prestige() {
    if (!this.canPrestige()) return `회차 악명 ${fmt(this.D.balance.prestige_min_notoriety)}부터 가능합니다`;
    const gain = this.prestigeGain(), b = this.D.balance;
    this.certificates += gain;
    this.prestiges++;
    this.gold = b.start_gold;
    this.runNotoriety = 0;
    this.rooms = Array(this.perks.wide ? 4 : b.start_rooms).fill(null);
    this.heroes = [];
    this.dayTime = 0;
    this.spawnTimer = 0;
    this.forecast = [];
    this.refreshForecast(false);
    this.addLog(`폐업 후 재개장! 마계 인증서 ${gain}장을 받았다`);
    return null;
  }
  perkPrice(pid) { return Eco.perkPrice(this.D, pid, this.perks[pid]); }
  buyPerk(pid) {
    const p = this.D.balance.perks[pid];
    if (this.perks[pid] && !p.repeatable) return "이미 가진 특전입니다";
    const price = this.perkPrice(pid);
    if (this.certificates < price) return "마계 인증서가 부족합니다";
    this.certificates -= price;
    this.perks[pid]++;
    if (pid === "wide" && this.rooms.length < 4) this.rooms.push(null);
    return null;
  }

  // ---- 오프라인
  applyOffline(secs) {
    const r = Eco.offlineReward(this.D, this.avgIncome, secs);
    if (r > 0) this.gold += r;
    return r;
  }
  updateAvgIncome() { if (this.clock >= 60) this.avgIncome = this.incomePerSec(); }

  // ---- 저장 (game/save.py 와 같은 형식)
  toDict(now = Date.now() / 1000) {
    this.updateAvgIncome();
    return {
      version: 1, saved_at: now, gold: this.gold, run_notoriety: this.runNotoriety,
      total_notoriety: this.totalNotoriety, certificates: this.certificates, perks: { ...this.perks },
      codex: { ...this.codex }, prestiges: this.prestiges, saved_layouts: this.savedLayouts,
      avg_income: this.avgIncome, dungeon: this.rooms.map((r) => (r ? { ...r } : null)),
      day: this.day, day_time: this.dayTime, forecast: [...this.forecast],
    };
  }
  static fromDict(D, d, rng) {
    if (d.version !== 1) throw new Error("지원하지 않는 저장 형식");
    const s = new GameState(D, rng);
    s.gold = +d.gold;
    s.runNotoriety = +d.run_notoriety;
    s.totalNotoriety = +(d.total_notoriety ?? s.runNotoriety);
    s.certificates = d.certificates | 0;
    for (const k in d.perks || {}) if (k in s.perks) s.perks[k] = d.perks[k] | 0;
    for (const k in d.codex || {}) if (k in s.codex) s.codex[k] = d.codex[k] | 0;
    s.prestiges = d.prestiges | 0;
    s.savedLayouts = [...(d.saved_layouts || []), null, null, null].slice(0, 3);
    s.avgIncome = +(d.avg_income || 0);
    s.rooms = d.dungeon.map((r) => (r && D.facilities[r.fid] ? { fid: r.fid, level: r.level | 0 || 1, spent: +r.spent || 0 } : null));
    s.day = d.day | 0 || 1;
    s.dayTime = +(d.day_time || 0);
    const jobs = s.unlockedJobs();
    s.forecast = (d.forecast || []).filter((j) => jobs.includes(j));
    s.knownJobs = jobs.length;
    if (s.forecast.length < 3 || jobs.length < 2) s.refreshForecast();
    return s;
  }
}

function fmt(n) { return Math.trunc(n).toLocaleString("en-US"); }

if (typeof module !== "undefined") module.exports = { makeData, planRun, stealAmount, describePlan, Eco, GameState, heroLevel, fmt };
