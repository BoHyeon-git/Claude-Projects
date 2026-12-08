"""그리기와 클릭 처리. 규칙은 game/ 에 있고 여기서는 보여 주기만 한다."""
from __future__ import annotations

import math
import os

import pygame

from game import economy
from game.models import BASE_DIR
from game.simulation import describe

W, H = 1280, 720

BG = (22, 20, 28)
PANEL = (36, 33, 46)
PANEL2 = (46, 42, 58)
BORDER = (74, 68, 90)
TEXT = (232, 228, 240)
DIM = (150, 144, 166)
FAINT = (98, 93, 112)
GOLD = (250, 205, 80)
RED = (236, 96, 92)
GREEN = (120, 214, 124)
BLUE = (88, 150, 240)
STONE = (52, 48, 60)
STONE_DARK = (40, 37, 47)


def load_font(size: int, bold: bool = False) -> pygame.font.Font:
    name = "NanumGothicBold.ttf" if bold else "NanumGothic.ttf"
    path = os.path.join(BASE_DIR, "assets", "fonts", name)
    try:
        return pygame.font.Font(path, size)
    except (OSError, FileNotFoundError):
        return pygame.font.SysFont("malgungothic,applegothic,nanumgothic,notosanscjkkr", size, bold=bold)


def fmt(n: float) -> str:
    return f"{int(n):,}"


def facility_desc(spec: dict) -> str:
    if "web" in spec:
        return "다음 방의 몬스터·독가스 지속 시간 2배"
    if "hit" in spec:
        return f"한 번에 {spec['hit']} 피해"
    verb = "붙잡고" if spec["kind"] == "monster" else "동안"
    return f"{spec['hold']}초 {verb} 초당 {spec['dps']} 피해"


def hero_desc(job: str, spec: dict) -> str:
    if spec.get("trap_resist"):
        return "함정 피해 75% 감소. 몬스터로 잡는다"
    if spec.get("monster_resist"):
        return "몬스터 피해 75% 감소. 함정으로 잡는다"
    if spec.get("shields"):
        return "처음 두 번의 피해를 막음. 싼 시설을 앞에 둔다"
    return "특징 없음"


class Button:
    def __init__(self, rect, label, action, sub="", enabled=True, selected=False, style="normal", font=None, tip=""):
        self.rect = pygame.Rect(rect)
        self.label = label
        self.sub = sub
        self.action = action
        self.enabled = enabled
        self.selected = selected
        self.style = style
        self.font = font
        self.tip = tip


class Floater:
    def __init__(self, text, x, y, color):
        self.text, self.x, self.y, self.color = text, x, y, color
        self.age = 0.0


class GameScreen:
    def __init__(self, surface: pygame.Surface, state):
        self.surf = surface
        self.s = state
        self.f12 = load_font(12)
        self.f14 = load_font(14)
        self.f16 = load_font(16)
        self.f16b = load_font(16, True)
        self.f18b = load_font(18, True)
        self.f22b = load_font(22, True)
        self.f28b = load_font(28, True)
        self.selected = 0
        self.buttons: list[Button] = []
        self.room_rects: list[pygame.Rect] = []
        self.modal: str | None = None
        self.modal_data: dict = {}
        self.toast = ""
        self.toast_t = 0.0
        self.floaters: list[Floater] = []
        self.anim = 0.0
        self.confirm_prestige = False
        self.confirm_reset = False
        self.mouse = (0, 0)

    # ------------------------------------------------------------ 공용
    def set_state(self, state):
        self.s = state
        self.selected = 0

    def notify(self, msg: str | None):
        if msg:
            self.toast = msg
            self.toast_t = 2.5

    def open_modal(self, name: str, **data):
        self.modal = name
        self.modal_data = data
        self.confirm_prestige = False
        self.confirm_reset = False

    def text(self, txt, font, color, pos, anchor="topleft"):
        img = font.render(str(txt), True, color)
        r = img.get_rect(**{anchor: pos})
        self.surf.blit(img, r)
        return r

    def panel(self, rect, color=PANEL, border=BORDER, radius=10, width=1):
        pygame.draw.rect(self.surf, color, rect, border_radius=radius)
        if border:
            pygame.draw.rect(self.surf, border, rect, width, border_radius=radius)

    def button(self, *args, **kw) -> Button:
        b = Button(*args, **kw)
        self.buttons.append(b)
        hover = b.rect.collidepoint(self.mouse) and b.enabled
        if not b.enabled:
            bg, fg, bd = STONE_DARK, FAINT, (60, 56, 72)
        elif b.style == "primary":
            bg, fg, bd = (60, 92, 160), TEXT, BLUE
        elif b.style == "danger":
            bg, fg, bd = (110, 50, 56), TEXT, RED
        else:
            bg, fg, bd = PANEL2, TEXT, BORDER
        if b.selected:
            bg, bd = (52, 76, 120), BLUE
        if hover:
            bg = tuple(min(255, c + 18) for c in bg)
        self.panel(b.rect, bg, bd, 8, 2 if b.selected else 1)
        font = b.font or self.f16b
        if b.sub:
            self.text(b.label, font, fg, (b.rect.centerx, b.rect.centery - 10), "center")
            self.text(b.sub, self.f14, GOLD if b.enabled and b.style != "danger" else fg if b.enabled else FAINT,
                      (b.rect.centerx, b.rect.centery + 12), "center")
        else:
            self.text(b.label, font, fg, b.rect.center, "center")
        return b

    # ------------------------------------------------------------ 입력
    def handle(self, event):
        if event.type == pygame.MOUSEMOTION:
            self.mouse = event.pos
        elif event.type == pygame.KEYDOWN:
            if event.key == pygame.K_ESCAPE and self.modal and self.modal != "offline":
                self.modal = None
            elif not self.modal:
                self._key(event.key)
        elif event.type == pygame.MOUSEBUTTONDOWN:
            self.mouse = event.pos
            if event.button == 1:
                self._click(event.pos)
            elif event.button == 3 and not self.modal:
                for i, r in enumerate(self.room_rects):
                    if r.collidepoint(event.pos):
                        self.selected = i
                        self._remove()

    def _key(self, key):
        n = self.s.dungeon.size
        if key in (pygame.K_LEFT, pygame.K_a):
            self.selected = max(0, self.selected - 1)
        elif key in (pygame.K_RIGHT, pygame.K_d):
            self.selected = min(n - 1, self.selected + 1)
        elif pygame.K_1 <= key <= pygame.K_6:
            order = self.s.data.facility_order
            i = key - pygame.K_1
            if i < len(order):
                self.notify(self.s.place(self.selected, order[i]))
        elif key in (pygame.K_DELETE, pygame.K_BACKSPACE):
            self._remove()
        elif key == pygame.K_u:
            self.notify(self.s.levelup(self.selected))

    def _click(self, pos):
        for b in reversed(self.buttons):
            if b.rect.collidepoint(pos):
                if b.enabled and b.action:
                    b.action()
                return
        if self.modal:
            return
        for i, r in enumerate(self.room_rects):
            if r.collidepoint(pos):
                self.selected = i
                return

    def _remove(self):
        got = self.s.remove(self.selected)
        if got:
            self.notify(f"철거하고 {fmt(got)}골드를 돌려받았습니다")

    def _move(self, d):
        j = self.selected + d
        if self.s.swap(self.selected, j):
            self.selected = j

    # ------------------------------------------------------------ 그리기
    def draw(self, dt: float):
        self.anim += dt
        self.toast_t = max(0.0, self.toast_t - dt)
        self.selected = min(self.selected, self.s.dungeon.size - 1)
        self.buttons = []
        self.surf.fill(BG)
        self.draw_top()
        self.draw_dungeon(dt)
        self.draw_predictions()
        self.draw_log()
        self.draw_shop()
        self.draw_bottom()
        if self.toast_t > 0:
            img = self.f16b.render(self.toast, True, TEXT)
            r = img.get_rect(center=(W // 2, 470))
            bg = r.inflate(28, 14)
            self.panel(bg, (70, 40, 46) if "부족" in self.toast or "필요" in self.toast else (40, 66, 52), None, 8)
            self.surf.blit(img, r)
        if self.modal:
            self.buttons = []  # 모달이 열려 있으면 뒤의 버튼은 누를 수 없다
            shade = pygame.Surface((W, H), pygame.SRCALPHA)
            shade.fill((0, 0, 0, 160))
            self.surf.blit(shade, (0, 0))
            getattr(self, f"draw_modal_{self.modal}")()

    # ---- 상단 정보 막대
    def draw_top(self):
        s = self.s
        r = pygame.Rect(16, 10, W - 32, 54)
        self.panel(r)
        y = r.centery
        self.text(f"골드 {fmt(s.gold)}", self.f22b, GOLD, (34, y), "midleft")
        self.text(f"(+{s.income_per_sec():.1f}/초)", self.f16, DIM, (34 + self.f22b.size(f"골드 {fmt(s.gold)}")[0] + 8, y), "midleft")
        self.text(f"악명 {fmt(s.run_notoriety)}", self.f18b, (230, 130, 230), (330, y - 9), "midleft")
        self.text(f"용사 Lv {s.hero_level()}", self.f14, DIM, (330, y + 11), "midleft")
        # 영업일 진행
        day_len = s.data.balance["day_length"]
        left = day_len - s.day_time
        self.text(f"영업 {s.day}일째", self.f16b, TEXT, (470, y - 9), "midleft")
        bar = pygame.Rect(470, y + 6, 120, 8)
        pygame.draw.rect(self.surf, STONE_DARK, bar, border_radius=4)
        pygame.draw.rect(self.surf, BLUE, (bar.x, bar.y, int(bar.w * s.day_time / day_len), bar.h), border_radius=4)
        self.text(f"{int(left // 60)}:{int(left % 60):02d}", self.f12, DIM, (bar.right + 6, bar.centery), "midleft")
        # 예보
        h = s.data.heroes
        self.text("오늘 손님:", self.f16, DIM, (660, y), "midleft")
        self.text(h[s.today_main()]["name"], self.f18b, TEXT, (742, y), "midleft")
        if s.forecast_active():
            x = 880
            self.text(f"내일: {h[s.forecast[1]]['name']}", self.f16, DIM, (x, y), "midleft")
            if s.forecast_days() >= 2:
                self.text(f"모레: {h[s.forecast[2]]['name']}", self.f16, DIM, (x + 170, y), "midleft")
        else:
            self.text("예보는 손님이 2종 이상일 때부터", self.f14, FAINT, (880, y), "midleft")
        if s.certificates or s.prestiges:
            self.text(f"인증서 {s.certificates}", self.f14, GOLD, (r.right - 14, y), "midright")

    # ---- 던전
    def dungeon_boxes(self):
        n = self.s.dungeon.size
        gap = 8
        area = pygame.Rect(16, 76, W - 32, 214)
        bw = min(150, (area.w - gap * (n + 1)) / (n + 2))
        total = bw * (n + 2) + gap * (n + 1)
        x0 = area.x + (area.w - total) / 2
        boxes = [pygame.Rect(round(x0 + i * (bw + gap)), area.y, round(bw), area.h) for i in range(n + 2)]
        return boxes  # [입구, 방1..방n, 보물방]

    def draw_dungeon(self, dt):
        s = self.s
        boxes = self.dungeon_boxes()
        n = s.dungeon.size
        self.room_rects = boxes[1:-1]
        floor_y = boxes[0].bottom - 34
        # 입구
        e = boxes[0]
        self.panel(e, STONE_DARK, BORDER, 10)
        self.text("입구", self.f16b, TEXT, (e.centerx, e.y + 16), "midtop")
        self.text("용사 등장", self.f12, DIM, (e.centerx, e.y + 38), "midtop")
        door = pygame.Rect(0, 0, min(54, e.w - 20), 70)
        door.midbottom = (e.centerx, floor_y)
        pygame.draw.rect(self.surf, (20, 16, 22), door, border_top_left_radius=27, border_top_right_radius=27)
        pygame.draw.rect(self.surf, (96, 70, 50), door, 3, border_top_left_radius=27, border_top_right_radius=27)
        # 보물방
        t = boxes[-1]
        self.panel(t, (54, 46, 34), (120, 100, 50), 10)
        self.text("보물방", self.f16b, GOLD, (t.centerx, t.y + 16), "midtop")
        self.text("지켜야 하는 곳", self.f12, DIM, (t.centerx, t.y + 38), "midtop")
        chest = pygame.Rect(0, 0, min(56, t.w - 24), 34)
        chest.midbottom = (t.centerx, floor_y)
        pygame.draw.rect(self.surf, (140, 90, 40), chest, border_radius=5)
        pygame.draw.rect(self.surf, GOLD, chest, 2, border_radius=5)
        pygame.draw.line(self.surf, GOLD, (chest.x, chest.y + 12), (chest.right - 1, chest.y + 12), 2)
        pygame.draw.rect(self.surf, GOLD, (chest.centerx - 4, chest.y + 8, 8, 10))
        self.text(f"{fmt(s.gold)}G", self.f12, GOLD, (t.centerx, t.bottom - 10), "midbottom")
        # 방
        for i, r in enumerate(self.room_rects):
            sel = i == self.selected
            hover = r.collidepoint(self.mouse) and not self.modal
            self.panel(r, (48, 46, 62) if hover else STONE, BLUE if sel else BORDER, 10, 3 if sel else 1)
            pygame.draw.line(self.surf, (68, 62, 78), (r.x + 4, floor_y + 1), (r.right - 5, floor_y + 1), 2)
            label = f"방 {i + 1}"
            self.text(label, self.f16b, BLUE if sel else TEXT, (r.centerx, r.y + 12), "midtop")
            if i == n - 1:
                self.text("마지막 ×1.5", self.f12, GOLD, (r.centerx, r.y + 32), "midtop")
            room = s.dungeon.rooms[i]
            if room:
                self.draw_facility(room.fid, r, floor_y)
                spec = s.data.facilities[room.fid]
                name = spec["name"] + (f" Lv{room.level}" if economy.can_level(room.fid) else "")
                self.text(name, self.f14, TEXT, (r.centerx, r.bottom - 10), "midbottom")
            else:
                self.text("비어 있음", self.f14, FAINT, (r.centerx, r.bottom - 10), "midbottom")
        # 용사
        for h in sorted(s.heroes, key=lambda h: h.uid):
            self.draw_hero(h, boxes, floor_y)
        # 떠오르는 글자
        for ev in s.pop_events():
            if ev["type"] == "kill":
                box = boxes[1 + ev["room"]]
                self.floaters.append(Floater(f"+{fmt(ev['amount'])}G", box.centerx, floor_y - 70, GOLD))
            elif ev["type"] == "steal":
                self.floaters.append(Floater(f"-{fmt(ev['amount'])}G 도난", t.centerx, floor_y - 70, RED))
        for f in self.floaters:
            f.age += dt
            alpha = max(0, 255 - int(f.age * 200))
            img = self.f16b.render(f.text, True, f.color)
            img.set_alpha(alpha)
            self.surf.blit(img, img.get_rect(center=(f.x, f.y - f.age * 30)))
        self.floaters = [f for f in self.floaters if f.age < 1.3]

    def draw_facility(self, fid, r, floor_y):
        sp = self.s.data.facilities[fid]
        col = tuple(sp["color"])
        cx = r.centerx
        a = self.anim
        size = min(1.0, r.w / 120)
        if fid == "slime":
            wob = math.sin(a * 4) * 3
            body = pygame.Rect(0, 0, int(56 * size), int(36 * size + wob))
            body.midbottom = (cx, floor_y)
            pygame.draw.ellipse(self.surf, col, body)
            pygame.draw.ellipse(self.surf, (70, 150, 80), body, 2)
            for dx in (-9, 9):
                pygame.draw.circle(self.surf, (20, 30, 20), (cx + int(dx * size), body.y + int(body.h * 0.4)), 3)
        elif fid == "spikes":
            w = int(80 * size)
            base = pygame.Rect(0, 0, w, 6)
            base.midbottom = (cx, floor_y)
            pygame.draw.rect(self.surf, (90, 90, 100), base)
            k = 5
            for j in range(k):
                x0 = base.x + j * w / k
                pygame.draw.polygon(self.surf, col, [(x0, base.y), (x0 + w / k / 2, base.y - 22 * size), (x0 + w / k, base.y)])
        elif fid == "web":
            c = (cx, floor_y - int(62 * size))
            rad = int(38 * size)
            for k in range(8):
                ang = k * math.pi / 4
                pygame.draw.line(self.surf, col, c, (c[0] + rad * math.cos(ang), c[1] + rad * math.sin(ang)), 1)
            for rr in (rad // 3, 2 * rad // 3, rad):
                pygame.draw.circle(self.surf, col, c, rr, 1)
        elif fid == "skeleton":
            hx, hy = cx, floor_y - int(62 * size)
            pygame.draw.line(self.surf, col, (hx, hy + 10), (hx, hy + 36 * size), 3)
            for k in range(3):
                yy = hy + 16 + k * 6 * size
                pygame.draw.line(self.surf, col, (hx - 9, yy), (hx + 9, yy), 2)
            pygame.draw.line(self.surf, col, (hx, hy + 36 * size), (hx - 10, floor_y), 3)
            pygame.draw.line(self.surf, col, (hx, hy + 36 * size), (hx + 10, floor_y), 3)
            pygame.draw.line(self.surf, col, (hx - 12, hy + 16), (hx - 18, hy + 30), 3)
            pygame.draw.line(self.surf, (170, 170, 180), (hx + 14, hy + 4), (hx + 24, hy + 34), 3)
            pygame.draw.circle(self.surf, col, (hx, hy), 11)
            pygame.draw.circle(self.surf, (30, 26, 30), (hx - 4, hy - 1), 3)
            pygame.draw.circle(self.surf, (30, 26, 30), (hx + 4, hy - 1), 3)
        elif fid == "gas":
            cloud = pygame.Surface((r.w, 90), pygame.SRCALPHA)
            for k in range(6):
                px = r.w / 2 + math.sin(a * 1.3 + k * 1.7) * r.w * 0.28
                py = 50 + math.cos(a * 1.1 + k) * 14
                pygame.draw.circle(cloud, (*col, 90), (int(px), int(py)), int(22 * size + 4))
            self.surf.blit(cloud, (r.x, floor_y - 92))
        elif fid == "orc":
            body = pygame.Rect(0, 0, int(46 * size), int(52 * size))
            body.midbottom = (cx, floor_y)
            pygame.draw.rect(self.surf, col, body, border_radius=12)
            head = (cx, body.y - int(8 * size))
            pygame.draw.circle(self.surf, (110, 165, 85), head, int(16 * size))
            pygame.draw.circle(self.surf, (220, 60, 50), (head[0] - 6, head[1] - 3), 3)
            pygame.draw.circle(self.surf, (220, 60, 50), (head[0] + 6, head[1] - 3), 3)
            pygame.draw.polygon(self.surf, (240, 235, 210), [(head[0] - 8, head[1] + 6), (head[0] - 5, head[1] + 14), (head[0] - 3, head[1] + 6)])
            pygame.draw.polygon(self.surf, (240, 235, 210), [(head[0] + 8, head[1] + 6), (head[0] + 5, head[1] + 14), (head[0] + 3, head[1] + 6)])
            pygame.draw.line(self.surf, (120, 90, 60), (body.right + 2, body.y + 4), (body.right + 10, body.bottom), 5)

    def draw_hero(self, h, boxes, floor_y):
        p = h.plan
        n = p.n_rooms
        pos = p.position(h.t)
        if pos >= n:
            box = boxes[-1]
            x = box.x + 18 + min(1.0, h.t - p.end_time) * (box.w * 0.3)
        else:
            i = int(pos)
            frac = pos - i
            box = boxes[1 + i]
            x = box.x + 8 + frac * (box.w - 16)
        if h.t < 0:
            return
        spec = self.s.data.heroes[p.job]
        col = tuple(spec["color"])
        boss = spec.get("boss")
        sc = 1.35 if boss else 1.0
        jitter = (h.uid % 3) * 5
        y = floor_y - jitter
        dead = h.done and p.outcome == "killed"
        held = p.held_in(h.t) is not None and not h.done
        if held:
            x += math.sin(self.anim * 30) * 1.5
        alpha = 255
        if h.done:
            alpha = max(0, 255 - int((h.t - p.end_time) * 220))
        spr = pygame.Surface((40, 60), pygame.SRCALPHA)
        if dead:
            pygame.draw.rect(spr, (*col, alpha), (4, 48, 30 * sc, 9), border_radius=4)
            pygame.draw.circle(spr, (240, 210, 180, alpha), (36, 52), 5)
        else:
            bob = 0 if held else abs(math.sin(h.t * 8)) * 2
            bh, bw = int(20 * sc), int(14 * sc)
            body = pygame.Rect(20 - bw // 2, 60 - bh - 4 - bob, bw, bh)
            pygame.draw.rect(spr, (*col, alpha), body, border_radius=4)
            pygame.draw.circle(spr, (240, 210, 180, alpha), (20, body.y - int(6 * sc)), int(6 * sc))
            pygame.draw.line(spr, (60, 50, 50, alpha), (16, 60 - 4 - bob), (16, 60), 3)
            pygame.draw.line(spr, (60, 50, 50, alpha), (24, 60 - 4 - bob), (24, 60), 3)
            if boss:
                cy = body.y - int(14 * sc)
                pygame.draw.polygon(spr, (*GOLD, alpha), [(13, cy), (15, cy - 7), (20, cy - 2), (25, cy - 7), (27, cy)])
        self.surf.blit(spr, (x - 20, y - 60))
        if not h.done:
            # 머리 위 체력 게이지
            hp = p.hp_at(h.t)
            ratio = hp / p.max_hp
            bw = 32 if not boss else 44
            top = y - int(60 * sc) - 6
            pygame.draw.rect(self.surf, (30, 26, 30), (x - bw / 2 - 1, top - 1, bw + 2, 7))
            pygame.draw.rect(self.surf, GREEN if ratio > 0.5 else (240, 180, 60) if ratio > 0.25 else RED,
                             (x - bw / 2, top, bw * ratio, 5))
            if boss or spec.get("shields"):
                used = sum(1 for sg in p.segments if sg.blocked and sg.start <= h.t)
                for k in range(spec.get("shields", 0) - used):
                    pygame.draw.circle(self.surf, (120, 200, 255), (int(x - bw / 2 + 4 + k * 8), top - 6), 3)

    # ---- 예상 결과
    def draw_predictions(self):
        s = self.s
        r = pygame.Rect(16, 300, 800, 158)
        self.panel(r)
        self.text("예상 결과", self.f18b, TEXT, (r.x + 16, r.y + 10))
        self.text(f"지금 배치 · 용사 Lv {s.hero_level()} 기준 · 바꾼 배치는 다음 팀부터 적용", self.f14, DIM, (r.x + 110, r.y + 14))
        plans = s.predictions()
        main = s.today_main()
        y = r.y + 42
        lh = 22 if len(plans) <= 5 else 19
        for p in plans:
            spec = s.data.heroes[p.job]
            star = p.job == main and s.forecast_active()
            pygame.draw.circle(self.surf, tuple(spec["color"]), (r.x + 22, y + 9), 6)
            self.text(spec["name"] + (" ★" if star else ""), self.f16b, GOLD if star else TEXT, (r.x + 34, y))
            self.text(f"체력 {fmt(math.ceil(p.max_hp - 1e-9))}", self.f14, DIM, (r.x + 170, y + 2))
            if p.outcome == "killed":
                self.text(describe(p), self.f16, GREEN, (r.x + 250, y))
                self.text(f"+{s.expected_reward(p):,.0f}골드 · 악명 +{p.notoriety}", self.f16, GOLD, (r.x + 420, y))
                self.text(f"피해 준 방 {p.damaged_rooms}개", self.f14, DIM, (r.x + 640, y + 2))
            else:
                left = p.hp_at(1e9)
                self.text(describe(p), self.f16, RED, (r.x + 250, y))
                self.text(f"도난 최대 {fmt(p.gold)}골드", self.f16, RED, (r.x + 420, y))
                self.text(f"남은 체력 {math.ceil(left)}", self.f14, DIM, (r.x + 640, y + 2))
            y += lh

    # ---- 영업 일지
    def draw_log(self):
        r = pygame.Rect(828, 300, W - 16 - 828, 158)
        self.panel(r)
        self.text("영업 일지", self.f18b, TEXT, (r.x + 14, r.y + 10))
        lines = list(self.s.log)[-5:]
        y = r.y + 42
        for line in lines:
            img = self.f14.render(line, True, DIM)
            if img.get_width() > r.w - 28:
                while self.f14.size(line + "…")[0] > r.w - 28 and line:
                    line = line[:-1]
                img = self.f14.render(line + "…", True, DIM)
            self.surf.blit(img, (r.x + 14, y))
            y += 22

    # ---- 상점
    def draw_shop(self):
        s = self.s
        r = pygame.Rect(16, 492, W - 32, 112)
        self.panel(r)
        i = self.selected
        room = s.dungeon.rooms[i]
        self.text(f"상점: 방 {i + 1}에 설치", self.f18b, TEXT, (r.x + 16, r.y + 10))
        tip = ""
        x = r.x + 16
        y = r.y + 38
        bw = 120
        for k, fid in enumerate(s.data.facility_order):
            sp = s.data.facilities[fid]
            unlocked = s.facility_unlocked(fid)
            current = room is not None and room.fid == fid
            refund = room.spent if room else 0
            afford = s.gold + refund >= sp["cost"]
            sub = f"{fmt(sp['cost'])}골드" if unlocked else f"악명 {sp['unlock']} 해금"
            b = self.button((x, y, bw, 60), f"{sp['name']}", (lambda f=fid: self.notify(s.place(self.selected, f))),
                            sub=sub, enabled=unlocked and (afford or current), selected=current)
            if b.rect.collidepoint(self.mouse):
                tip = f"{sp['name']} [{k + 1}]: {facility_desc(sp)}" + ("" if unlocked else f" · 회차 악명 {sp['unlock']}에 해금")
            x += bw + 8
        # 선택한 방 조작
        x += 14
        if room and economy.can_level(room.fid):
            cost = economy.levelup_cost(room.fid, room.level)
            nxt = s.data.facilities[room.fid]
            b = self.button((x, y, 112, 60), f"레벨업 Lv{room.level + 1}", lambda: self.notify(s.levelup(self.selected)),
                            sub=f"{fmt(cost)}골드", enabled=s.gold >= cost)
            if b.rect.collidepoint(self.mouse):
                key = "hit" if "hit" in nxt else "dps"
                now = nxt[key] * (1 + 0.25 * (room.level - 1))
                after = nxt[key] * (1 + 0.25 * room.level)
                tip = f"[U] {'초당 ' if key == 'dps' else ''}피해 {now:g}에서 {after:g}로"
        else:
            self.button((x, y, 112, 60), "레벨업", None, sub="거미줄 불가" if room else "빈 방", enabled=False)
        x += 120
        b = self.button((x, y, 92, 60), "철거", self._remove, sub=f"+{fmt(room.spent)}" if room else "", enabled=room is not None, style="danger")
        if b.rect.collidepoint(self.mouse) and room:
            tip = "[Del/우클릭] 쓴 골드를 전액 돌려받는다"
        x += 100
        self.button((x, y, 44, 60), "◀", lambda: self._move(-1), enabled=i > 0)
        self.button((x + 48, y, 44, 60), "▶", lambda: self._move(1), enabled=i < s.dungeon.size - 1)
        if pygame.Rect(x, y, 92, 60).collidepoint(self.mouse):
            tip = "선택한 방의 시설을 앞뒤 방과 맞바꾼다 (무료)"
        x += 100
        n = s.dungeon.size
        if n < s.data.balance["max_rooms"]:
            cost = economy.expand_cost(n)
            b = self.button((x, y, r.right - 16 - x, 60), "방 확장", lambda: self.notify(s.expand()), sub=f"{fmt(cost)}골드", enabled=s.gold >= cost)
            if b.rect.collidepoint(self.mouse):
                tip = f"방 {n + 1}칸으로 · 체류 보너스 상한이 커진다"
        else:
            self.button((x, y, r.right - 16 - x, 60), "방 확장", None, sub="최대 10칸", enabled=False)
        if not tip:
            tip = "방을 클릭해 고르고 시설을 놓으세요 · 배치 변경은 무료, 철거하면 전액 환불"
        self.text(tip, self.f14, DIM, (r.x + 200, r.y + 14))

    # ---- 하단
    def draw_bottom(self):
        s = self.s
        r = pygame.Rect(16, 614, W - 32, 92)
        self.panel(r)
        y = r.y + 16
        x = r.x + 16
        label = "폐업 후 재개장" if s.can_prestige() else "환생 · 특전"
        sub = f"인증서 +{s.prestige_gain()}" if s.can_prestige() else f"악명 {fmt(s.run_notoriety)}/{fmt(s.data.balance['prestige_min_notoriety'])}"
        self.button((x, y, 170, 60), label, lambda: self.open_modal("prestige"), sub=sub, style="primary" if s.can_prestige() else "normal")
        x += 178
        self.button((x, y, 110, 60), "도감", lambda: self.open_modal("codex"), sub=f"{sum(s.codex.values()):,}명 처치")
        x += 118
        self.button((x, y, 110, 60), "도움말", lambda: self.open_modal("help"), sub="규칙 · 다시 하기")
        x += 130
        self.text("배치 저장", self.f16b, TEXT, (x, y + 4))
        if s.perks["layouts"]:
            self.text("현재 배치를 저장하고 한 번에 교체", self.f12, DIM, (x, y + 28))
            x += 230
            for k in range(3):
                saved = s.saved_layouts[k]
                desc = "비어 있음"
                if saved:
                    names = [s.data.facilities[c[0]]["name"][:2] if c else "·" for c in saved]
                    desc = " ".join(names)
                self.text(f"슬롯 {k + 1}", self.f14, TEXT, (x, y - 4))
                self.text(desc[:16], self.f12, DIM, (x + 46, y - 3))
                self.button((x, y + 18, 84, 34), "저장", (lambda k=k: self.notify(s.save_layout(k) or f"슬롯 {k + 1}에 저장했습니다")), font=self.f14)
                self.button((x + 90, y + 18, 84, 34), "불러오기", (lambda k=k: self.notify(s.load_layout(k) or f"슬롯 {k + 1} 배치로 바꿨습니다")),
                            enabled=bool(saved), font=self.f14)
                x += 196
        else:
            self.text("특전 '배치 저장'을 사면 배치 3개를 저장해 한 번에 바꿀 수 있습니다", self.f14, FAINT, (x, y + 30))

    # ------------------------------------------------------------ 모달
    def modal_frame(self, title, w=820, h=520):
        r = pygame.Rect(0, 0, w, h)
        r.center = (W // 2, H // 2)
        self.panel(r, (34, 31, 44), BORDER, 14, 2)
        self.text(title, self.f22b, TEXT, (r.x + 24, r.y + 18))
        self.button((r.right - 52, r.y + 14, 36, 36), "×", self.close_modal, font=self.f22b)
        return r

    def close_modal(self):
        self.modal = None

    def draw_modal_prestige(self):
        s = self.s
        b = s.data.balance
        r = self.modal_frame("폐업 후 재개장 · 특전")
        lx = r.x + 24
        y = r.y + 70
        self.text("폐업 후 재개장 (환생)", self.f18b, GOLD, (lx, y))
        y += 32
        need = b["prestige_min_notoriety"]
        lines = [
            (f"회차 악명 {fmt(s.run_notoriety)} / {fmt(need)}", TEXT),
            (f"지금 폐업하면 마계 인증서 {s.prestige_gain()}장", GOLD if s.can_prestige() else DIM),
            ("인증서 = √(회차 악명 ÷ 500)의 정수 부분", FAINT),
            ("", TEXT),
            ("초기화: 골드, 던전, 회차 악명", RED),
            ("남는 것: 인증서, 특전, 도감, 누적 악명", GREEN),
            ("", TEXT),
            (f"누적 악명 {fmt(s.total_notoriety)} · 재개장 {s.prestiges}회", DIM),
        ]
        for t, c in lines:
            if t:
                self.text(t, self.f16, c, (lx, y))
            y += 26
        if self.confirm_prestige:
            self.button((lx, r.bottom - 84, 340, 60), "정말 폐업합니다", self.do_prestige, sub="한 번 더 누르면 바로 재개장", style="danger")
        else:
            self.button((lx, r.bottom - 84, 340, 60), "폐업하고 재개장", self.ask_prestige,
                        sub=f"인증서 +{s.prestige_gain()}" if s.can_prestige() else f"회차 악명 {fmt(need)}부터",
                        enabled=s.can_prestige(), style="primary")
        # 특전
        px = r.x + 420
        y = r.y + 70
        self.text("특전", self.f18b, GOLD, (px, y))
        self.text(f"보유 인증서 {s.certificates}장", self.f16b, TEXT, (r.right - 24, y + 2), "topright")
        y += 36
        for pid, p in b["perks"].items():
            owned = s.perks[pid]
            price = s.perk_price(pid)
            rep = p.get("repeatable")
            box = pygame.Rect(px, y, r.right - 24 - px, 80)
            self.panel(box, PANEL2, BORDER, 10)
            title = p["name"] + (f" ×{owned}" if rep and owned else "")
            self.text(title, self.f16b, TEXT, (box.x + 14, box.y + 12))
            self.text(p["desc"], self.f14, DIM, (box.x + 14, box.y + 38))
            if rep and owned:
                self.text(f"지금 골드 수입 +{int(25 * owned)}%", self.f12, GREEN, (box.x + 14, box.y + 58))
            if owned and not rep:
                self.button((box.right - 110, box.y + 18, 96, 44), "보유 중", None, enabled=False, font=self.f14)
            else:
                self.button((box.right - 110, box.y + 18, 96, 44), f"{price}장", (lambda pid=pid: self.notify(s.buy_perk(pid))),
                            enabled=s.certificates >= price, font=self.f16b)
            y += 88

    def ask_prestige(self):
        self.confirm_prestige = True

    def do_prestige(self):
        self.notify(self.s.prestige())
        self.selected = 0
        self.modal = None

    def draw_modal_codex(self):
        s = self.s
        b = s.data.balance
        r = self.modal_frame("도감", 720, 440)
        self.text(f"직업마다 {b['codex_kills']}번 처치하면 그 직업의 보상이 영구히 {int(b['codex_bonus'] * 100)}% 늘어난다",
                  self.f14, DIM, (r.x + 24, r.y + 56))
        y = r.y + 92
        for job in s.data.hero_order:
            h = s.data.heroes[job]
            kills = s.codex.get(job, 0)
            seen = kills > 0 or s.run_notoriety >= h["unlock"]
            pygame.draw.circle(self.surf, tuple(h["color"]) if seen else FAINT, (r.x + 34, y + 18), 9)
            self.text(h["name"] if seen else "???", self.f16b, TEXT if seen else FAINT, (r.x + 52, y + 4))
            info = f"체력 {h['hp']} · 소지 {h['gold']}골드 · 악명 {h['notoriety']} · 등장 악명 {h['unlock']}"
            self.text(info if seen else f"회차 악명 {h['unlock']}에 등장", self.f12, DIM, (r.x + 52, y + 26))
            if seen:
                self.text(hero_desc(job, h), self.f12, FAINT, (r.x + 52, y + 42))
            bar = pygame.Rect(r.x + 400, y + 12, 200, 12)
            pygame.draw.rect(self.surf, STONE_DARK, bar, border_radius=6)
            pygame.draw.rect(self.surf, GOLD if kills >= b["codex_kills"] else BLUE,
                             (bar.x, bar.y, bar.w * min(1, kills / b["codex_kills"]), bar.h), border_radius=6)
            self.text(f"{kills:,} / {b['codex_kills']}", self.f14, TEXT, (bar.right + 12, bar.centery), "midleft")
            if kills >= b["codex_kills"]:
                self.text("보상 +10%", self.f12, GOLD, (bar.x, bar.bottom + 4))
            y += 64

    def draw_modal_help(self):
        r = self.modal_frame("던전 사장님 · 도움말", 900, 560)
        lines = [
            ("목표", "용사를 손님처럼 받아 깊이 끌어들였다가 쓰러뜨려 돈을 번다. 전투는 자동이다."),
            ("손님", "5초마다 한 팀이 입장한다. 방마다 걷는 데 1초, 몬스터와 독가스는 정해진 시간 붙잡는다."),
            ("체류 보너스", "피해를 준 방 1개마다 보상 +25%, 마지막 방에서 쓰러지면 ×1.5. 앞은 약하게, 마무리는 뒤에."),
            ("도난", "보물방에 닿은 용사는 사장 골드의 5%와 자기 소지 골드 중 적은 쪽을 훔쳐 간다."),
            ("예보", "3분이 하루. 입장 팀의 70%가 오늘 손님이다. 내일 손님을 보고 미리 배치를 바꾸자."),
            ("상성", "도적은 함정 피해 -75%, 전사는 몬스터 피해 -75%, 마법사는 처음 두 방의 피해를 막는다."),
            ("거미줄", "피해는 없지만 다음 방의 몬스터·독가스 시간을 2배로. 거미줄 뒤 오크는 피해가 90에서 180이 된다."),
            ("배치", "배치 변경은 무료, 철거하면 쓴 골드를 전액 돌려준다. 바꾼 배치는 다음 팀부터 적용."),
            ("성장", "악명 300마다 용사 레벨이 오른다. 레벨업으로 화력을, 방 확장으로 보너스 상한을 키운다."),
            ("환생", "회차 악명 2,000부터 폐업 후 재개장. 마계 인증서로 영구 특전을 산다."),
            ("방치", "꺼 둔 동안 평균 수입의 절반을 최대 8시간치 받는다. 악명은 오르지 않는다."),
            ("조작", "클릭: 방 선택·설치 · 1~6: 시설 설치 · U: 레벨업 · Del/우클릭: 철거 · 방향키: 방 이동"),
        ]
        y = r.y + 68
        for head, body in lines:
            self.text(head, self.f16b, GOLD, (r.x + 28, y))
            self.text(body, self.f14, TEXT, (r.x + 150, y + 2))
            y += 34
        self.button((r.centerx - 90, r.bottom - 62, 180, 44), "영업 시작", self.close_modal, style="primary")
        if self.confirm_reset:
            self.button((r.x + 24, r.bottom - 62, 220, 44), "정말 지웁니다", self.do_reset, sub="", style="danger")
            self.text("한 번 더 누르면 인증서·특전·도감까지 모두 사라집니다", self.f14, RED, (r.x + 26, r.bottom - 74), "midleft")
        else:
            self.button((r.x + 24, r.bottom - 62, 180, 44), "처음부터 다시 하기", self.ask_reset, style="danger", font=self.f14)

    def ask_reset(self):
        self.confirm_reset = True

    def do_reset(self):
        """인증서·특전·도감까지 모두 지우고 새로 개업한다."""
        from game.state import GameState

        fresh = GameState()
        fresh.add_log("새로 개업했습니다! 슬라임 2마리로 시작해 보세요")
        self.set_state(fresh)
        self.floaters = []
        self.modal = None
        self.notify("처음부터 다시 시작합니다")

    def draw_modal_offline(self):
        d = self.modal_data
        r = self.modal_frame("어서 오세요, 사장님", 560, 260)
        secs = d.get("seconds", 0)
        hrs, mins = int(secs // 3600), int(secs % 3600 // 60)
        away = (f"{hrs}시간 " if hrs else "") + f"{mins}분"
        self.text(f"자리를 비운 {away} 동안 던전이 영업했습니다.", self.f16, TEXT, (r.x + 28, r.y + 76))
        self.text(f"+{fmt(d.get('gold', 0))}골드", self.f28b, GOLD, (r.centerx, r.y + 130), "center")
        self.text("평균 수입의 절반 · 최대 8시간 · 악명은 오르지 않음", self.f14, DIM, (r.centerx, r.y + 166), "center")
        self.button((r.centerx - 80, r.bottom - 62, 160, 44), "확인", self.close_modal, style="primary")
