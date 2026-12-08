// 던전 사장님 - 화면과 입력 (ui/screen.py 와 main.py 를 옮긴 것)
"use strict";
{
const W = 1280, H = 720;
const C = {
  BG: "#16141c", PANEL: "#24212e", PANEL2: "#2e2a3a", BORDER: "#4a445a", TEXT: "#e8e4f0", DIM: "#9690a6",
  FAINT: "#625d70", GOLD: "#facd50", RED: "#ec605c", GREEN: "#78d67c", BLUE: "#5896f0", STONE: "#34303c",
  STONE_DARK: "#28252f", PINK: "#e682e6",
};
const FONT = '"Nanum Gothic", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
const F = {
  f12: `12px ${FONT}`, f14: `14px ${FONT}`, f16: `16px ${FONT}`, f16b: `bold 16px ${FONT}`,
  f18b: `bold 18px ${FONT}`, f22b: `bold 22px ${FONT}`, f28b: `bold 28px ${FONT}`,
};
const SAVE_KEY = "dungeon_boss_save", SAVE_INTERVAL = 10, LONG_GAP = 30;

const D = makeData(GAME_DATA.facilities, GAME_DATA.heroes, GAME_DATA.balance);
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const rgb = (a, alpha = 1) => `rgba(${a[0]},${a[1]},${a[2]},${alpha})`;
const lighten = (hex, k) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.min(255, v + k));
  return rgb(c);
};

function facilityDesc(s) {
  if ("web" in s) return "다음 방의 몬스터·독가스 지속 시간 2배";
  if ("hit" in s) return `한 번에 ${s.hit} 피해`;
  return `${s.hold}초 ${s.kind === "monster" ? "붙잡고" : "동안"} 초당 ${s.dps} 피해`;
}
function heroDesc(s) {
  if (s.trap_resist) return "함정 피해 75% 감소. 몬스터로 잡는다";
  if (s.monster_resist) return "몬스터 피해 75% 감소. 함정으로 잡는다";
  if (s.shields) return "처음 두 번의 피해를 막음. 싼 시설을 앞에 둔다";
  return "특징 없음";
}

// ---------------------------------------------------------------- 저장
function storage() { try { return window.localStorage; } catch { return null; } }
function loadGame() {
  try {
    const text = storage()?.getItem(SAVE_KEY);
    if (!text) return [null, 0];
    const d = JSON.parse(text);
    const s = GameState.fromDict(D, d);
    return [s, Math.max(0, Date.now() / 1000 - (+d.saved_at || Date.now() / 1000))];
  } catch { return [null, 0]; }
}
function saveGame(s) {
  try { storage()?.setItem(SAVE_KEY, JSON.stringify(s.toDict())); } catch {}
}

// ---------------------------------------------------------------- 화면
class Screen {
  constructor(state) {
    this.s = state;
    this.selected = 0;
    this.buttons = [];
    this.roomRects = [];
    this.modal = null;
    this.modalData = {};
    this.toast = "";
    this.toastT = 0;
    this.floaters = [];
    this.anim = 0;
    this.confirmPrestige = false;
    this.confirmReset = false;
    this.mouse = [-1, -1];
  }
  notify(msg) { if (msg) { this.toast = msg; this.toastT = 2.5; } }
  openModal(name, data = {}) { this.modal = name; this.modalData = data; this.confirmPrestige = this.confirmReset = false; }
  reset() { // 인증서·특전·도감까지 모두 지우고 새로 개업한다
    this.s = new GameState(D);
    this.s.addLog("새로 개업했습니다! 슬라임 2마리로 시작해 보세요");
    saveGame(this.s);
    this.selected = 0;
    this.floaters = [];
    this.modal = null;
    this.notify("처음부터 다시 시작합니다");
  }

  // ---- 그리기 도구
  text(str, font, color, x, y, anchor = "topleft") {
    ctx.font = font;
    ctx.fillStyle = color;
    const [v, h] = { topleft: ["top", "left"], center: ["middle", "center"], midleft: ["middle", "left"],
      midright: ["middle", "right"], midtop: ["top", "center"], midbottom: ["bottom", "center"],
      topright: ["top", "right"] }[anchor];
    ctx.textBaseline = v;
    ctx.textAlign = h;
    ctx.fillText(String(str), x, y);
    return ctx.measureText(String(str)).width;
  }
  width(str, font) { ctx.font = font; return ctx.measureText(String(str)).width; }
  rrect(x, y, w, h, r, fill, stroke, lw = 1) {
    ctx.beginPath();
    ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); }
  }
  panel(r, fill = C.PANEL, border = C.BORDER, radius = 10, lw = 1) { this.rrect(r.x, r.y, r.w, r.h, radius, fill, border, lw); }
  hit(r, p) { return p[0] >= r.x && p[0] < r.x + r.w && p[1] >= r.y && p[1] < r.y + r.h; }
  button(r, label, action, o = {}) {
    const b = { r, label, action, sub: o.sub || "", enabled: o.enabled ?? true, selected: !!o.selected,
      style: o.style || "normal", font: o.font || F.f16b };
    this.buttons.push(b);
    const hover = this.hit(r, this.mouse) && b.enabled;
    let bg, fg, bd;
    if (!b.enabled) [bg, fg, bd] = [C.STONE_DARK, C.FAINT, "#3c3848"];
    else if (b.style === "primary") [bg, fg, bd] = ["#3c5ca0", C.TEXT, C.BLUE];
    else if (b.style === "danger") [bg, fg, bd] = ["#6e3238", C.TEXT, C.RED];
    else [bg, fg, bd] = [C.PANEL2, C.TEXT, C.BORDER];
    if (b.selected) [bg, bd] = ["#344c78", C.BLUE];
    if (hover) bg = lighten(bg, 18);
    this.rrect(r.x, r.y, r.w, r.h, 8, bg, bd, b.selected ? 2 : 1);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    if (b.sub) {
      this.text(label, b.font, fg, cx, cy - 10, "center");
      this.text(b.sub, F.f14, !b.enabled ? C.FAINT : b.style === "danger" ? fg : C.GOLD, cx, cy + 12, "center");
    } else this.text(label, b.font, fg, cx, cy, "center");
    return b;
  }

  // ---- 입력
  click(p) {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (this.hit(b.r, p)) {
        if (b.enabled && b.action) { b.action(); this.draw(0); } // 누를 수 있는 곳을 바로 새로 그린다
        return;
      }
    }
    if (this.modal) return;
    this.roomRects.forEach((r, i) => { if (this.hit(r, p)) this.selected = i; });
  }
  rightClick(p) {
    if (this.modal) return;
    this.roomRects.forEach((r, i) => { if (this.hit(r, p)) { this.selected = i; this.removeSel(); } });
  }
  key(e) {
    if (e.key === "Escape" && this.modal && this.modal !== "offline") { this.modal = null; return; }
    if (this.modal) return;
    const n = this.s.rooms.length;
    if (e.key === "ArrowLeft" || e.key === "a") this.selected = Math.max(0, this.selected - 1);
    else if (e.key === "ArrowRight" || e.key === "d") this.selected = Math.min(n - 1, this.selected + 1);
    else if (e.key >= "1" && e.key <= "6") {
      const fid = D.facilityOrder[+e.key - 1];
      if (fid) this.notify(this.s.place(this.selected, fid));
    } else if (e.key === "Delete" || e.key === "Backspace") this.removeSel();
    else if (e.key === "u" || e.key === "U") this.notify(this.s.levelup(this.selected));
    else return;
    e.preventDefault();
  }
  removeSel() {
    const got = this.s.remove(this.selected);
    if (got) this.notify(`철거하고 ${fmt(got)}골드를 돌려받았습니다`);
  }
  move(d) { const j = this.selected + d; if (this.s.swap(this.selected, j)) this.selected = j; }

  // ---- 한 프레임
  draw(dt) {
    this.anim += dt;
    this.toastT = Math.max(0, this.toastT - dt);
    this.selected = Math.min(this.selected, this.s.rooms.length - 1);
    this.buttons = [];
    ctx.fillStyle = C.BG;
    ctx.fillRect(0, 0, W, H);
    this.drawTop();
    this.drawDungeon(dt);
    this.drawPredictions();
    this.drawLog();
    this.drawShop();
    this.drawBottom();
    if (this.toastT > 0) {
      const w = this.width(this.toast, F.f16b) + 28;
      const bad = this.toast.includes("부족") || this.toast.includes("필요");
      this.rrect(W / 2 - w / 2, 458, w, 26, 8, bad ? "#46282e" : "#284234");
      this.text(this.toast, F.f16b, C.TEXT, W / 2, 471, "center");
    }
    if (this.modal) {
      this.buttons = [];
      ctx.fillStyle = "rgba(0,0,0,0.63)";
      ctx.fillRect(0, 0, W, H);
      this["modal_" + this.modal]();
    }
  }

  drawTop() {
    const s = this.s, r = { x: 16, y: 10, w: W - 32, h: 54 }, y = r.y + r.h / 2;
    this.panel(r);
    const g = `골드 ${fmt(s.gold)}`;
    this.text(g, F.f22b, C.GOLD, 34, y, "midleft");
    this.text(`(+${s.incomePerSec().toFixed(1)}/초)`, F.f16, C.DIM, 34 + this.width(g, F.f22b) + 8, y, "midleft");
    this.text(`악명 ${fmt(s.runNotoriety)}`, F.f18b, C.PINK, 330, y - 9, "midleft");
    this.text(`용사 Lv ${s.heroLevel()}`, F.f14, C.DIM, 330, y + 11, "midleft");
    const len = D.balance.day_length, left = len - s.dayTime;
    this.text(`영업 ${s.day}일째`, F.f16b, C.TEXT, 470, y - 9, "midleft");
    this.rrect(470, y + 6, 120, 8, 4, C.STONE_DARK);
    if (s.dayTime > 0.5) this.rrect(470, y + 6, Math.max(8, 120 * s.dayTime / len), 8, 4, C.BLUE);
    this.text(`${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`, F.f12, C.DIM, 596, y + 10, "midleft");
    const h = D.heroes;
    this.text("오늘 손님:", F.f16, C.DIM, 660, y, "midleft");
    this.text(h[s.todayMain()].name, F.f18b, C.TEXT, 742, y, "midleft");
    if (s.forecastActive()) {
      this.text(`내일: ${h[s.forecast[1]].name}`, F.f16, C.DIM, 880, y, "midleft");
      if (s.forecastDays() >= 2) this.text(`모레: ${h[s.forecast[2]].name}`, F.f16, C.DIM, 1050, y, "midleft");
    } else this.text("예보는 손님이 2종 이상일 때부터", F.f14, C.FAINT, 880, y, "midleft");
    if (s.certificates || s.prestiges) this.text(`인증서 ${s.certificates}`, F.f14, C.GOLD, r.x + r.w - 14, y, "midright");
  }

  dungeonBoxes() {
    const n = this.s.rooms.length, gap = 8, area = { x: 16, y: 76, w: W - 32, h: 214 };
    const bw = Math.min(150, (area.w - gap * (n + 1)) / (n + 2));
    const x0 = area.x + (area.w - (bw * (n + 2) + gap * (n + 1))) / 2;
    return Array.from({ length: n + 2 }, (_, i) => ({ x: Math.round(x0 + i * (bw + gap)), y: area.y, w: Math.round(bw), h: area.h }));
  }

  drawDungeon(dt) {
    const s = this.s, boxes = this.dungeonBoxes(), n = s.rooms.length;
    this.roomRects = boxes.slice(1, -1);
    const floorY = boxes[0].y + boxes[0].h - 34;
    // 입구
    const e = boxes[0], ecx = e.x + e.w / 2;
    this.panel(e, C.STONE_DARK);
    this.text("입구", F.f16b, C.TEXT, ecx, e.y + 16, "midtop");
    this.text("용사 등장", F.f12, C.DIM, ecx, e.y + 38, "midtop");
    const dw = Math.min(54, e.w - 20);
    ctx.beginPath();
    ctx.roundRect(ecx - dw / 2, floorY - 70, dw, 70, [dw / 2, dw / 2, 0, 0]);
    ctx.fillStyle = "#141016"; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = "#604632"; ctx.stroke();
    // 보물방
    const t = boxes[boxes.length - 1], tcx = t.x + t.w / 2;
    this.panel(t, "#362e22", "#786432");
    this.text("보물방", F.f16b, C.GOLD, tcx, t.y + 16, "midtop");
    this.text("지켜야 하는 곳", F.f12, C.DIM, tcx, t.y + 38, "midtop");
    const cw = Math.min(56, t.w - 24), cx0 = tcx - cw / 2, cy0 = floorY - 34;
    this.rrect(cx0, cy0, cw, 34, 5, "#8c5a28", C.GOLD, 2);
    ctx.fillStyle = C.GOLD;
    ctx.fillRect(cx0, cy0 + 11, cw, 2);
    ctx.fillRect(tcx - 4, cy0 + 8, 8, 10);
    this.text(`${fmt(s.gold)}G`, F.f12, C.GOLD, tcx, t.y + t.h - 10, "midbottom");
    // 방
    this.roomRects.forEach((r, i) => {
      const sel = i === this.selected, hover = this.hit(r, this.mouse) && !this.modal, cx = r.x + r.w / 2;
      this.panel(r, hover ? "#302e3e" : C.STONE, sel ? C.BLUE : C.BORDER, 10, sel ? 3 : 1);
      ctx.fillStyle = "#443e4e";
      ctx.fillRect(r.x + 4, floorY, r.w - 9, 2);
      this.text(`방 ${i + 1}`, F.f16b, sel ? C.BLUE : C.TEXT, cx, r.y + 12, "midtop");
      if (i === n - 1) this.text("마지막 ×1.5", F.f12, C.GOLD, cx, r.y + 32, "midtop");
      const room = s.rooms[i];
      if (room) {
        this.drawFacility(room.fid, r, floorY);
        const name = D.facilities[room.fid].name + (Eco.canLevel(D, room.fid) ? ` Lv${room.level}` : "");
        this.text(name, F.f14, C.TEXT, cx, r.y + r.h - 10, "midbottom");
      } else this.text("비어 있음", F.f14, C.FAINT, cx, r.y + r.h - 10, "midbottom");
    });
    for (const h of [...s.heroes].sort((a, b) => a.uid - b.uid)) this.drawHero(h, boxes, floorY);
    for (const ev of s.popEvents()) {
      if (ev.type === "kill") {
        const b = boxes[1 + ev.room];
        this.floaters.push({ text: `+${fmt(ev.amount)}G`, x: b.x + b.w / 2, y: floorY - 70, color: C.GOLD, age: 0 });
      } else this.floaters.push({ text: `-${fmt(ev.amount)}G 도난`, x: tcx, y: floorY - 70, color: C.RED, age: 0 });
    }
    for (const f of this.floaters) {
      f.age += dt;
      ctx.globalAlpha = Math.max(0, 1 - f.age * 0.78);
      this.text(f.text, F.f16b, f.color, f.x, f.y - f.age * 30, "center");
      ctx.globalAlpha = 1;
    }
    this.floaters = this.floaters.filter((f) => f.age < 1.3);
  }

  drawFacility(fid, r, floorY) {
    const sp = D.facilities[fid], col = rgb(sp.color), cx = r.x + r.w / 2, a = this.anim, k = Math.min(1, r.w / 120);
    ctx.lineCap = "round";
    if (fid === "slime") {
      const w = 56 * k, h = 36 * k + Math.sin(a * 4) * 3;
      ctx.beginPath();
      ctx.ellipse(cx, floorY - h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = "#469650"; ctx.stroke();
      ctx.fillStyle = "#141e14";
      for (const dx of [-9, 9]) { ctx.beginPath(); ctx.arc(cx + dx * k, floorY - h + h * 0.4, 3, 0, 7); ctx.fill(); }
    } else if (fid === "spikes") {
      const w = 80 * k, x0 = cx - w / 2;
      ctx.fillStyle = "#5a5a64"; ctx.fillRect(x0, floorY - 6, w, 6);
      ctx.fillStyle = col;
      for (let j = 0; j < 5; j++) {
        const x = x0 + j * w / 5;
        ctx.beginPath(); ctx.moveTo(x, floorY - 6); ctx.lineTo(x + w / 10, floorY - 6 - 22 * k); ctx.lineTo(x + w / 5, floorY - 6); ctx.fill();
      }
    } else if (fid === "web") {
      const cy = floorY - 62 * k, rad = 38 * k;
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      for (let j = 0; j < 8; j++) {
        const ang = j * Math.PI / 4;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)); ctx.stroke();
      }
      for (const rr of [rad / 3, 2 * rad / 3, rad]) { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, 7); ctx.stroke(); }
    } else if (fid === "skeleton") {
      const hy = floorY - 62 * k, line = (x1, y1, x2, y2, w, c = col) => {
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      };
      line(cx, hy + 10, cx, hy + 36 * k, 3);
      for (let j = 0; j < 3; j++) line(cx - 9, hy + 16 + j * 6 * k, cx + 9, hy + 16 + j * 6 * k, 2);
      line(cx, hy + 36 * k, cx - 10, floorY, 3);
      line(cx, hy + 36 * k, cx + 10, floorY, 3);
      line(cx - 12, hy + 16, cx - 18, hy + 30, 3);
      line(cx + 14, hy + 4, cx + 24, hy + 34, 3, "#aaaab4");
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(cx, hy, 11, 0, 7); ctx.fill();
      ctx.fillStyle = "#1e1a1e";
      for (const dx of [-4, 4]) { ctx.beginPath(); ctx.arc(cx + dx, hy - 1, 3, 0, 7); ctx.fill(); }
    } else if (fid === "gas") {
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.fillStyle = rgb(sp.color, 0.35);
      for (let j = 0; j < 6; j++) {
        const px = cx + Math.sin(a * 1.3 + j * 1.7) * r.w * 0.28, py = floorY - 42 + Math.cos(a * 1.1 + j) * 14;
        ctx.beginPath(); ctx.arc(px, py, 22 * k + 4, 0, 7); ctx.fill();
      }
      ctx.restore();
    } else if (fid === "orc") {
      const bw = 46 * k, bh = 52 * k, by = floorY - bh;
      this.rrect(cx - bw / 2, by, bw, bh, 12, col);
      const hx = cx, hy = by - 8 * k;
      ctx.fillStyle = "#6ea555"; ctx.beginPath(); ctx.arc(hx, hy, 16 * k, 0, 7); ctx.fill();
      ctx.fillStyle = "#dc3c32";
      for (const dx of [-6, 6]) { ctx.beginPath(); ctx.arc(hx + dx, hy - 3, 3, 0, 7); ctx.fill(); }
      ctx.fillStyle = "#f0ebd2";
      for (const sx of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(hx + 8 * sx, hy + 6); ctx.lineTo(hx + 5 * sx, hy + 14); ctx.lineTo(hx + 3 * sx, hy + 6); ctx.fill();
      }
      ctx.strokeStyle = "#785a3c"; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(cx + bw / 2 + 2, by + 4); ctx.lineTo(cx + bw / 2 + 10, floorY); ctx.stroke();
    }
    ctx.lineCap = "butt";
  }

  drawHero(h, boxes, floorY) {
    const p = h.plan, n = p.nRooms, pos = p.position(h.t);
    let x;
    if (pos >= n) { const b = boxes[boxes.length - 1]; x = b.x + 18 + Math.min(1, h.t - p.endTime) * b.w * 0.3; }
    else { const i = Math.floor(pos), b = boxes[1 + i]; x = b.x + 8 + (pos - i) * (b.w - 16); }
    if (h.t < 0) return;
    const spec = D.heroes[p.job], boss = !!spec.boss, sc = boss ? 1.35 : 1;
    const y = floorY - (h.uid % 3) * 5;
    const dead = h.done && p.outcome === "killed", held = p.heldIn(h.t) !== null && !h.done;
    if (held) x += Math.sin(this.anim * 30) * 1.5;
    ctx.globalAlpha = h.done ? Math.max(0, 1 - (h.t - p.endTime) * 0.86) : 1;
    const col = rgb(spec.color), skin = "#f0d2b4";
    if (dead) {
      this.rrect(x - 16, y - 12, 30 * sc, 9, 4, col);
      ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(x + 16, y - 8, 5, 0, 7); ctx.fill();
    } else {
      const bob = held ? 0 : Math.abs(Math.sin(h.t * 8)) * 2, bh = 20 * sc, bw = 14 * sc, by = y - bh - 4 - bob;
      ctx.strokeStyle = "#3c3232"; ctx.lineWidth = 3;
      for (const dx of [-4, 4]) { ctx.beginPath(); ctx.moveTo(x + dx, y - 4 - bob); ctx.lineTo(x + dx, y); ctx.stroke(); }
      this.rrect(x - bw / 2, by, bw, bh, 4, col);
      ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(x, by - 6 * sc, 6 * sc, 0, 7); ctx.fill();
      if (boss) {
        const cy = by - 14 * sc;
        ctx.fillStyle = C.GOLD; ctx.beginPath();
        ctx.moveTo(x - 7, cy); ctx.lineTo(x - 5, cy - 7); ctx.lineTo(x, cy - 2); ctx.lineTo(x + 5, cy - 7); ctx.lineTo(x + 7, cy); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (!h.done) {
      const ratio = p.hpAt(h.t) / p.maxHp, bw = boss ? 44 : 32, top = y - 60 * sc - 6;
      ctx.fillStyle = "#1e1a1e"; ctx.fillRect(x - bw / 2 - 1, top - 1, bw + 2, 7);
      ctx.fillStyle = ratio > 0.5 ? C.GREEN : ratio > 0.25 ? "#f0b43c" : C.RED;
      ctx.fillRect(x - bw / 2, top, bw * ratio, 5);
      if (spec.shields) {
        const used = p.segments.filter((sg) => sg.blocked && sg.start <= h.t).length;
        ctx.fillStyle = "#78c8ff";
        for (let j = 0; j < spec.shields - used; j++) { ctx.beginPath(); ctx.arc(x - bw / 2 + 4 + j * 8, top - 6, 3, 0, 7); ctx.fill(); }
      }
    }
  }

  drawPredictions() {
    const s = this.s, r = { x: 16, y: 300, w: 800, h: 158 };
    this.panel(r);
    this.text("예상 결과", F.f18b, C.TEXT, r.x + 16, r.y + 10);
    this.text(`지금 배치 · 용사 Lv ${s.heroLevel()} 기준 · 바꾼 배치는 다음 팀부터 적용`, F.f14, C.DIM, r.x + 110, r.y + 14);
    const plans = s.predictions(), main = s.todayMain(), lh = plans.length <= 5 ? 22 : 19;
    let y = r.y + 42;
    for (const p of plans) {
      const spec = D.heroes[p.job], star = p.job === main && s.forecastActive();
      ctx.fillStyle = rgb(spec.color); ctx.beginPath(); ctx.arc(r.x + 22, y + 9, 6, 0, 7); ctx.fill();
      this.text(spec.name + (star ? " ★" : ""), F.f16b, star ? C.GOLD : C.TEXT, r.x + 34, y);
      this.text(`체력 ${fmt(Math.ceil(p.maxHp - 1e-9))}`, F.f14, C.DIM, r.x + 170, y + 2);
      if (p.outcome === "killed") {
        this.text(describePlan(p), F.f16, C.GREEN, r.x + 250, y);
        this.text(`+${fmt(Math.round(s.expectedReward(p)))}골드 · 악명 +${p.notoriety}`, F.f16, C.GOLD, r.x + 420, y);
        this.text(`피해 준 방 ${p.damagedRooms}개`, F.f14, C.DIM, r.x + 640, y + 2);
      } else {
        this.text(describePlan(p), F.f16, C.RED, r.x + 250, y);
        this.text(`도난 최대 ${fmt(p.gold)}골드`, F.f16, C.RED, r.x + 420, y);
        this.text(`남은 체력 ${Math.ceil(p.hpAt(1e9))}`, F.f14, C.DIM, r.x + 640, y + 2);
      }
      y += lh;
    }
  }

  drawLog() {
    const r = { x: 828, y: 300, w: W - 16 - 828, h: 158 };
    this.panel(r);
    this.text("영업 일지", F.f18b, C.TEXT, r.x + 14, r.y + 10);
    let y = r.y + 42;
    for (let line of this.s.log.slice(-5)) {
      if (this.width(line, F.f14) > r.w - 28) {
        while (line && this.width(line + "…", F.f14) > r.w - 28) line = line.slice(0, -1);
        line += "…";
      }
      this.text(line, F.f14, C.DIM, r.x + 14, y);
      y += 22;
    }
  }

  drawShop() {
    const s = this.s, r = { x: 16, y: 492, w: W - 32, h: 112 }, i = this.selected, room = s.rooms[i];
    this.panel(r);
    this.text(`상점: 방 ${i + 1}에 설치`, F.f18b, C.TEXT, r.x + 16, r.y + 10);
    let tip = "", x = r.x + 16;
    const y = r.y + 38, bw = 120, over = (rr) => this.hit(rr, this.mouse);
    D.facilityOrder.forEach((fid, k) => {
      const sp = D.facilities[fid], unlocked = s.facilityUnlocked(fid), current = !!room && room.fid === fid;
      const afford = s.gold + (room ? room.spent : 0) >= sp.cost;
      const b = this.button({ x, y, w: bw, h: 60 }, sp.name, () => this.notify(s.place(this.selected, fid)),
        { sub: unlocked ? `${fmt(sp.cost)}골드` : `악명 ${sp.unlock} 해금`, enabled: unlocked && (afford || current), selected: current });
      if (over(b.r)) tip = `${sp.name} [${k + 1}]: ${facilityDesc(sp)}` + (unlocked ? "" : ` · 회차 악명 ${sp.unlock}에 해금`);
      x += bw + 8;
    });
    x += 14;
    if (room && Eco.canLevel(D, room.fid)) {
      const cost = Eco.levelupCost(D, room.fid, room.level), sp = D.facilities[room.fid];
      const b = this.button({ x, y, w: 112, h: 60 }, `레벨업 Lv${room.level + 1}`, () => this.notify(s.levelup(this.selected)),
        { sub: `${fmt(cost)}골드`, enabled: s.gold >= cost });
      if (over(b.r)) {
        const key = "hit" in sp ? "hit" : "dps", now = sp[key] * (1 + 0.25 * (room.level - 1)), after = sp[key] * (1 + 0.25 * room.level);
        tip = `[U] ${key === "dps" ? "초당 " : ""}피해 ${+now.toFixed(2)}에서 ${+after.toFixed(2)}로`;
      }
    } else this.button({ x, y, w: 112, h: 60 }, "레벨업", null, { sub: room ? "거미줄 불가" : "빈 방", enabled: false });
    x += 120;
    const rb = this.button({ x, y, w: 92, h: 60 }, "철거", () => this.removeSel(), { sub: room ? `+${fmt(room.spent)}` : "", enabled: !!room, style: "danger" });
    if (over(rb.r) && room) tip = "[Del/우클릭] 쓴 골드를 전액 돌려받는다";
    x += 100;
    this.button({ x, y, w: 44, h: 60 }, "◀", () => this.move(-1), { enabled: i > 0 });
    this.button({ x: x + 48, y, w: 44, h: 60 }, "▶", () => this.move(1), { enabled: i < s.rooms.length - 1 });
    if (over({ x, y, w: 92, h: 60 })) tip = "선택한 방의 시설을 앞뒤 방과 맞바꾼다 (무료)";
    x += 100;
    const n = s.rooms.length, ew = r.x + r.w - 16 - x;
    if (n < D.balance.max_rooms) {
      const cost = Eco.expandCost(D, n);
      const b = this.button({ x, y, w: ew, h: 60 }, "방 확장", () => this.notify(s.expand()), { sub: `${fmt(cost)}골드`, enabled: s.gold >= cost });
      if (over(b.r)) tip = `방 ${n + 1}칸으로 · 체류 보너스 상한이 커진다`;
    } else this.button({ x, y, w: ew, h: 60 }, "방 확장", null, { sub: "최대 10칸", enabled: false });
    this.text(tip || "방을 클릭해 고르고 시설을 놓으세요 · 배치 변경은 무료, 철거하면 전액 환불", F.f14, C.DIM, r.x + 200, r.y + 14);
  }

  drawBottom() {
    const s = this.s, r = { x: 16, y: 614, w: W - 32, h: 92 }, y = r.y + 16;
    this.panel(r);
    let x = r.x + 16;
    const can = s.canPrestige();
    this.button({ x, y, w: 170, h: 60 }, can ? "폐업 후 재개장" : "환생 · 특전", () => this.openModal("prestige"),
      { sub: can ? `인증서 +${s.prestigeGain()}` : `악명 ${fmt(s.runNotoriety)}/${fmt(D.balance.prestige_min_notoriety)}`, style: can ? "primary" : "normal" });
    x += 178;
    const kills = Object.values(s.codex).reduce((a, b) => a + b, 0);
    this.button({ x, y, w: 110, h: 60 }, "도감", () => this.openModal("codex"), { sub: `${fmt(kills)}명 처치` });
    x += 118;
    this.button({ x, y, w: 110, h: 60 }, "도움말", () => this.openModal("help"), { sub: "규칙 · 다시 하기" });
    x += 130;
    this.text("배치 저장", F.f16b, C.TEXT, x, y + 4);
    if (!s.perks.layouts) {
      this.text("특전 '배치 저장'을 사면 배치 3개를 저장해 한 번에 바꿀 수 있습니다", F.f14, C.FAINT, x, y + 30);
      return;
    }
    this.text("현재 배치를 저장하고 한 번에 교체", F.f12, C.DIM, x, y + 28);
    x += 230;
    for (let k = 0; k < 3; k++) {
      const saved = s.savedLayouts[k];
      const desc = saved ? saved.map((c) => (c ? D.facilities[c[0]].name.slice(0, 2) : "·")).join(" ") : "비어 있음";
      this.text(`슬롯 ${k + 1}`, F.f14, C.TEXT, x, y - 4);
      this.text(desc.slice(0, 16), F.f12, C.DIM, x + 46, y - 3);
      this.button({ x, y: y + 18, w: 84, h: 34 }, "저장", () => this.notify(s.saveLayout(k) || `슬롯 ${k + 1}에 저장했습니다`), { font: F.f14 });
      this.button({ x: x + 90, y: y + 18, w: 84, h: 34 }, "불러오기", () => this.notify(s.loadLayout(k) || `슬롯 ${k + 1} 배치로 바꿨습니다`),
        { enabled: !!saved, font: F.f14 });
      x += 196;
    }
  }

  // ---- 모달
  frame(title, w = 820, h = 520) {
    const r = { x: (W - w) / 2, y: (H - h) / 2, w, h };
    this.panel(r, "#221f2c", C.BORDER, 14, 2);
    this.text(title, F.f22b, C.TEXT, r.x + 24, r.y + 18);
    this.button({ x: r.x + r.w - 52, y: r.y + 14, w: 36, h: 36 }, "×", () => (this.modal = null), { font: F.f22b });
    return r;
  }
  modal_prestige() {
    const s = this.s, b = D.balance, r = this.frame("폐업 후 재개장 · 특전"), lx = r.x + 24, need = b.prestige_min_notoriety;
    let y = r.y + 70;
    this.text("폐업 후 재개장 (환생)", F.f18b, C.GOLD, lx, y);
    y += 32;
    const lines = [
      [`회차 악명 ${fmt(s.runNotoriety)} / ${fmt(need)}`, C.TEXT],
      [`지금 폐업하면 마계 인증서 ${s.prestigeGain()}장`, s.canPrestige() ? C.GOLD : C.DIM],
      ["인증서 = √(회차 악명 ÷ 500)의 정수 부분", C.FAINT], ["", ""],
      ["초기화: 골드, 던전, 회차 악명", C.RED], ["남는 것: 인증서, 특전, 도감, 누적 악명", C.GREEN], ["", ""],
      [`누적 악명 ${fmt(s.totalNotoriety)} · 재개장 ${s.prestiges}회`, C.DIM],
    ];
    for (const [t, c] of lines) { if (t) this.text(t, F.f16, c, lx, y); y += 26; }
    const br = { x: lx, y: r.y + r.h - 84, w: 340, h: 60 };
    if (this.confirmPrestige)
      this.button(br, "정말 폐업합니다", () => { this.notify(s.prestige()); this.selected = 0; this.modal = null; },
        { sub: "한 번 더 누르면 바로 재개장", style: "danger" });
    else this.button(br, "폐업하고 재개장", () => (this.confirmPrestige = true),
      { sub: s.canPrestige() ? `인증서 +${s.prestigeGain()}` : `회차 악명 ${fmt(need)}부터`, enabled: s.canPrestige(), style: "primary" });
    const px = r.x + 420;
    y = r.y + 70;
    this.text("특전", F.f18b, C.GOLD, px, y);
    this.text(`보유 인증서 ${s.certificates}장`, F.f16b, C.TEXT, r.x + r.w - 24, y + 2, "topright");
    y += 36;
    for (const [pid, p] of Object.entries(b.perks)) {
      const owned = s.perks[pid], price = s.perkPrice(pid), rep = !!p.repeatable;
      const box = { x: px, y, w: r.x + r.w - 24 - px, h: 80 };
      this.panel(box, C.PANEL2);
      this.text(p.name + (rep && owned ? ` ×${owned}` : ""), F.f16b, C.TEXT, box.x + 14, box.y + 12);
      this.text(p.desc, F.f14, C.DIM, box.x + 14, box.y + 38);
      if (rep && owned) this.text(`지금 골드 수입 +${25 * owned}%`, F.f12, C.GREEN, box.x + 14, box.y + 58);
      const bb = { x: box.x + box.w - 110, y: box.y + 18, w: 96, h: 44 };
      if (owned && !rep) this.button(bb, "보유 중", null, { enabled: false, font: F.f14 });
      else this.button(bb, `${price}장`, () => this.notify(s.buyPerk(pid)), { enabled: s.certificates >= price });
      y += 88;
    }
  }
  modal_codex() {
    const s = this.s, b = D.balance, r = this.frame("도감", 720, 440);
    this.text(`직업마다 ${b.codex_kills}번 처치하면 그 직업의 보상이 영구히 ${Math.round(b.codex_bonus * 100)}% 늘어난다`, F.f14, C.DIM, r.x + 24, r.y + 56);
    let y = r.y + 92;
    for (const job of D.heroOrder) {
      const h = D.heroes[job], kills = s.codex[job] || 0, seen = kills > 0 || s.runNotoriety >= h.unlock;
      ctx.fillStyle = seen ? rgb(h.color) : C.FAINT; ctx.beginPath(); ctx.arc(r.x + 34, y + 18, 9, 0, 7); ctx.fill();
      this.text(seen ? h.name : "???", F.f16b, seen ? C.TEXT : C.FAINT, r.x + 52, y + 4);
      this.text(seen ? `체력 ${h.hp} · 소지 ${h.gold}골드 · 악명 ${h.notoriety} · 등장 악명 ${h.unlock}` : `회차 악명 ${h.unlock}에 등장`, F.f12, C.DIM, r.x + 52, y + 26);
      if (seen) this.text(heroDesc(h), F.f12, C.FAINT, r.x + 52, y + 42);
      const bx = r.x + 400, by = y + 12, full = kills >= b.codex_kills;
      this.rrect(bx, by, 200, 12, 6, C.STONE_DARK);
      if (kills > 0) this.rrect(bx, by, Math.max(12, 200 * Math.min(1, kills / b.codex_kills)), 12, 6, full ? C.GOLD : C.BLUE);
      this.text(`${fmt(kills)} / ${b.codex_kills}`, F.f14, C.TEXT, bx + 212, by + 6, "midleft");
      if (full) this.text("보상 +10%", F.f12, C.GOLD, bx, by + 16);
      y += 64;
    }
  }
  modal_help() {
    const r = this.frame("던전 사장님 · 도움말", 900, 560);
    const lines = [
      ["목표", "용사를 손님처럼 받아 깊이 끌어들였다가 쓰러뜨려 돈을 번다. 전투는 자동이다."],
      ["손님", "5초마다 한 팀이 입장한다. 방마다 걷는 데 1초, 몬스터와 독가스는 정해진 시간 붙잡는다."],
      ["체류 보너스", "피해를 준 방 1개마다 보상 +25%, 마지막 방에서 쓰러지면 ×1.5. 앞은 약하게, 마무리는 뒤에."],
      ["도난", "보물방에 닿은 용사는 사장 골드의 5%와 자기 소지 골드 중 적은 쪽을 훔쳐 간다."],
      ["예보", "3분이 하루. 입장 팀의 70%가 오늘 손님이다. 내일 손님을 보고 미리 배치를 바꾸자."],
      ["상성", "도적은 함정 피해 -75%, 전사는 몬스터 피해 -75%, 마법사는 처음 두 방의 피해를 막는다."],
      ["거미줄", "피해는 없지만 다음 방의 몬스터·독가스 시간을 2배로. 거미줄 뒤 오크는 피해가 90에서 180이 된다."],
      ["배치", "배치 변경은 무료, 철거하면 쓴 골드를 전액 돌려준다. 바꾼 배치는 다음 팀부터 적용."],
      ["성장", "악명 300마다 용사 레벨이 오른다. 레벨업으로 화력을, 방 확장으로 보너스 상한을 키운다."],
      ["환생", "회차 악명 2,000부터 폐업 후 재개장. 마계 인증서로 영구 특전을 산다."],
      ["방치", "꺼 둔 동안 평균 수입의 절반을 최대 8시간치 받는다. 악명은 오르지 않는다. 창이 열려 있으면 영업을 멈춘다."],
      ["조작", "클릭: 방 선택·설치 · 1~6: 시설 설치 · U: 레벨업 · Del/우클릭: 철거 · 방향키: 방 이동"],
    ];
    let y = r.y + 68;
    for (const [h, b] of lines) { this.text(h, F.f16b, C.GOLD, r.x + 28, y); this.text(b, F.f14, C.TEXT, r.x + 150, y + 2); y += 34; }
    this.button({ x: r.x + r.w / 2 - 90, y: r.y + r.h - 62, w: 180, h: 44 }, "영업 시작", () => (this.modal = null), { style: "primary" });
    if (this.confirmReset) {
      this.button({ x: r.x + 24, y: r.y + r.h - 62, w: 220, h: 44 }, "정말 지웁니다", () => this.reset(), { style: "danger" });
      this.text("한 번 더 누르면 인증서·특전·도감까지 모두 사라집니다", F.f14, C.RED, r.x + 26, r.y + r.h - 74, "midleft");
    } else this.button({ x: r.x + 24, y: r.y + r.h - 62, w: 180, h: 44 }, "처음부터 다시 하기", () => (this.confirmReset = true), { style: "danger", font: F.f14 });
  }
  modal_offline() {
    const d = this.modalData, r = this.frame("어서 오세요, 사장님", 560, 260), secs = d.seconds || 0;
    const hrs = Math.floor(secs / 3600), mins = Math.floor((secs % 3600) / 60);
    this.text(`자리를 비운 ${hrs ? hrs + "시간 " : ""}${mins}분 동안 던전이 영업했습니다.`, F.f16, C.TEXT, r.x + 28, r.y + 76);
    this.text(`+${fmt(d.gold || 0)}골드`, F.f28b, C.GOLD, r.x + r.w / 2, r.y + 130, "center");
    this.text("평균 수입의 절반 · 최대 8시간 · 악명은 오르지 않음", F.f14, C.DIM, r.x + r.w / 2, r.y + 166, "center");
    this.button({ x: r.x + r.w / 2 - 80, y: r.y + r.h - 62, w: 160, h: 44 }, "확인", () => (this.modal = null), { style: "primary" });
  }
}

// ---------------------------------------------------------------- 시작과 루프
function start() {
  const [loaded, away] = loadGame();
  const state = loaded || new GameState(D);
  const ui = new Screen(state);
  if (!loaded) { state.addLog("개업을 축하합니다! 슬라임 2마리로 시작해 보세요"); ui.openModal("help"); }
  else {
    const gold = state.applyOffline(away);
    state.addLog("다시 영업을 시작합니다");
    if (gold >= 1) ui.openModal("offline", { seconds: Math.min(away, D.balance.offline_max_seconds), gold });
  }
  ui.draw(0); // 첫 프레임 전에 눌러도 버튼이 반응하도록 바로 한 번 그린다
  window.__game = ui;

  const toCanvas = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height];
  };
  canvas.addEventListener("pointermove", (e) => (ui.mouse = toCanvas(e)));
  canvas.addEventListener("pointerleave", () => (ui.mouse = [-1, -1]));
  canvas.addEventListener("pointerdown", (e) => {
    ui.mouse = toCanvas(e);
    canvas.focus();
    if (e.button === 0) ui.click(ui.mouse);
    else if (e.button === 2) ui.rightClick(ui.mouse);
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener("keydown", (e) => ui.key(e));
  const save = () => saveGame(ui.s);
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });
  window.addEventListener("pagehide", save);

  let last = performance.now(), saveTimer = 0;
  const frame = (now) => {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > LONG_GAP) {
      const gold = ui.s.applyOffline(dt);
      if (gold >= 1) ui.openModal("offline", { seconds: dt, gold });
      dt = 0;
    }
    if (!ui.modal) ui.s.update(dt);
    ui.draw(dt);
    saveTimer += dt;
    if (saveTimer >= SAVE_INTERVAL) { saveTimer = 0; save(); }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

const ready = document.fonts && document.fonts.load
  ? Promise.race([Promise.all([document.fonts.load(F.f16), document.fonts.load(F.f16b)]), new Promise((r) => setTimeout(r, 3000))])
  : Promise.resolve();
ready.catch(() => {}).then(start);
}
