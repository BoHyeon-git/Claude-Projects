"""게임 한 판의 상태와 규칙 (pygame 없이 동작한다)."""
from __future__ import annotations

import random
from collections import deque

from . import economy
from .models import DATA, Dungeon, GameData, Hero, Room
from .simulation import hero_level, plan_run, steal_amount

INCOME_WINDOW = 120.0  # 초당 수입을 계산하는 구간 (초)
FORECAST_LEN = 3       # 오늘 + 내일 + 모레


class GameState:
    def __init__(self, data: GameData = DATA, seed: int | None = None):
        self.data = data
        self.rng = random.Random(seed)
        b = data.balance
        # 영구 (환생해도 남는 것)
        self.certificates = 0
        self.perks = {"layouts": 0, "regulars": 0, "wide": 0, "oracle": 0}
        self.codex = {job: 0 for job in data.heroes}
        self.total_notoriety = 0.0
        self.prestiges = 0
        self.saved_layouts = [None, None, None]
        self.avg_income = 0.0  # 오프라인 보상용 (저장된다)
        # 회차 (환생하면 초기화)
        self.gold = float(b["start_gold"])
        self.run_notoriety = 0.0
        self.dungeon = Dungeon([None] * b["start_rooms"])
        # 영업
        self.clock = 0.0          # 이번 세션에서 흐른 시간
        self.day = 1
        self.day_time = 0.0
        self.spawn_timer = 0.0
        self.forecast: list[str] = []
        self.heroes: list[Hero] = []
        self.next_uid = 1
        self.income_log: deque = deque()
        self.events: list[dict] = []  # 화면이 가져가 표시하는 사건 (처치, 도난 등)
        self.log: deque = deque(maxlen=60)
        self._known_jobs = 0
        self.refresh_forecast()

    # ------------------------------------------------------------ 조회
    def hero_level(self) -> int:
        return hero_level(self.run_notoriety, self.data)

    def unlocked_jobs(self) -> list[str]:
        return [j for j in self.data.hero_order
                if not self.data.heroes[j].get("boss") and self.run_notoriety >= self.data.heroes[j]["unlock"]]

    def boss_unlocked(self) -> bool:
        return any(h.get("boss") and self.run_notoriety >= h["unlock"] for h in self.data.heroes.values())

    def boss_job(self) -> str | None:
        for j, h in self.data.heroes.items():
            if h.get("boss"):
                return j
        return None

    def facility_unlocked(self, fid: str) -> bool:
        return self.run_notoriety >= self.data.facilities[fid]["unlock"]

    def forecast_active(self) -> bool:
        """직업이 2종 이상 해금되면 예보를 시작한다."""
        return len(self.unlocked_jobs()) >= 2

    def forecast_days(self) -> int:
        return 2 if self.perks["oracle"] else 1

    def today_main(self) -> str:
        return self.forecast[0]

    def income_multiplier(self) -> float:
        return economy.income_multiplier(self.perks["regulars"], self.data)

    def reward_multiplier(self, job: str) -> float:
        return self.income_multiplier() * economy.codex_multiplier(self.codex.get(job, 0), self.data)

    def income_per_sec(self) -> float:
        span = min(INCOME_WINDOW, max(self.clock, 1.0))
        return sum(a for _, a in self.income_log) / span

    def predictions(self) -> list:
        """해금된 직업마다 지금 배치의 예상 결과 (RunPlan)."""
        lvl = self.hero_level()
        layout = self.dungeon.layout()
        jobs = self.unlocked_jobs()
        if self.boss_unlocked():
            jobs = jobs + [self.boss_job()]
        return [plan_run(j, lvl, layout, self.data) for j in jobs]

    def expected_reward(self, plan) -> float:
        return plan.base_reward * self.reward_multiplier(plan.job)

    # ------------------------------------------------------------ 예보
    def _pick_main(self, prev: str | None) -> str:
        jobs = self.unlocked_jobs()
        if len(jobs) >= 2 and prev in jobs:
            jobs = [j for j in jobs if j != prev]
        return self.rng.choice(jobs)

    def refresh_forecast(self, keep_today: bool = True):
        """해금 직업이 늘면 오늘 이후의 예보를 새로 뽑는다."""
        jobs = self.unlocked_jobs()
        self._known_jobs = len(jobs)
        if len(jobs) < 2:
            self.forecast = [jobs[0]] * FORECAST_LEN
            return
        today = self.forecast[0] if (keep_today and self.forecast and self.forecast[0] in jobs) else self._pick_main(None)
        self.forecast = [today]
        while len(self.forecast) < FORECAST_LEN:
            self.forecast.append(self._pick_main(self.forecast[-1]))

    def _next_day(self):
        self.day += 1
        self.forecast.pop(0)
        if not self.forecast_active():
            self.refresh_forecast()
        while len(self.forecast) < FORECAST_LEN:
            self.forecast.append(self._pick_main(self.forecast[-1] if self.forecast else None))
        self.add_log(f"{self.day}일째 영업 시작 · 오늘 손님: {self.data.heroes[self.today_main()]['name']}")

    # ------------------------------------------------------------ 시간 진행
    def update(self, dt: float):
        while dt > 0:
            step = min(dt, 0.1)
            dt -= step
            self._step(step)

    def _step(self, dt: float):
        b = self.data.balance
        self.clock += dt
        while self.income_log and self.income_log[0][0] < self.clock - INCOME_WINDOW:
            self.income_log.popleft()

        self.day_time += dt
        if self.day_time >= b["day_length"]:
            self.day_time -= b["day_length"]
            if self.boss_unlocked():
                self.spawn(self.boss_job(), self.day_time)
                self.add_log("영업 마감! 용사 파티가 쳐들어온다")
            self._next_day()

        self.spawn_timer += dt
        while self.spawn_timer >= b["spawn_interval"]:
            self.spawn_timer -= b["spawn_interval"]
            self.spawn(self.choose_job(), self.spawn_timer)

        for h in self.heroes:
            h.t += dt
            if not h.done and h.t >= h.plan.end_time:
                self._resolve(h)
        self.heroes = [h for h in self.heroes if not h.done or h.t < h.plan.end_time + 1.2]

    def choose_job(self) -> str:
        jobs = self.unlocked_jobs()
        main = self.today_main()
        if len(jobs) < 2 or main not in jobs:
            return main if main in jobs else jobs[0]
        if self.rng.random() < self.data.balance["main_guest_share"]:
            return main
        return self.rng.choice([j for j in jobs if j != main])

    def spawn(self, job: str, t: float = 0.0) -> Hero:
        """입장하는 순간의 배치로 전투를 계산한다. 이후 바꾼 배치는 다음 팀부터 적용된다."""
        plan = plan_run(job, self.hero_level(), self.dungeon.layout(), self.data)
        hero = Hero(self.next_uid, plan, t)
        self.next_uid += 1
        self.heroes.append(hero)
        return hero

    def _resolve(self, hero: Hero):
        hero.done = True
        p = hero.plan
        name = self.data.heroes[p.job]["name"]
        if p.outcome == "killed":
            reward = self.expected_reward(p)
            self.earn(reward)
            self.run_notoriety += p.notoriety
            self.total_notoriety += p.notoriety
            self.codex[p.job] = self.codex.get(p.job, 0) + 1
            if self.codex[p.job] == self.data.balance["codex_kills"]:
                self.add_log(f"도감: {name} {self.codex[p.job]}번 처치! 보상 영구 +10%")
            self.events.append({"type": "kill", "room": p.death_room, "amount": reward, "uid": hero.uid})
            self._check_unlocks()
        else:
            stolen = steal_amount(self.gold, p.gold, self.data)
            self.gold -= stolen
            self.events.append({"type": "steal", "room": p.n_rooms, "amount": stolen, "uid": hero.uid})
            self.add_log(f"{name}이(가) 보물방에서 {stolen:,.0f}골드를 훔쳐 갔다")

    def _check_unlocks(self):
        jobs = self.unlocked_jobs()
        if len(jobs) != self._known_jobs:
            new = jobs[-1]
            self.add_log(f"새 손님 등장: {self.data.heroes[new]['name']}")
            had_forecast = self._known_jobs >= 2
            self._known_jobs = len(jobs)
            if not had_forecast and len(jobs) >= 2:
                self.add_log("손님 예보가 시작됐다")
            self.refresh_forecast()

    def earn(self, amount: float):
        self.gold += amount
        self.income_log.append((self.clock, amount))

    def add_log(self, text: str):
        self.log.append(text)

    def pop_events(self) -> list:
        ev, self.events = self.events, []
        return ev

    # ------------------------------------------------------------ 배치 조작
    def place(self, idx: int, fid: str) -> str | None:
        """선택한 방에 시설을 놓는다. 이미 있으면 철거(전액 환불) 후 교체한다. 실패하면 이유를 돌려준다."""
        f = self.data.facilities[fid]
        if not self.facility_unlocked(fid):
            return f"악명 {f['unlock']}이 필요합니다"
        old = self.dungeon.rooms[idx]
        if old and old.fid == fid:
            return None
        refund = old.spent if old else 0.0
        if self.gold + refund < f["cost"]:
            return "골드가 부족합니다"
        self.gold += refund - f["cost"]
        self.dungeon.rooms[idx] = Room(fid, 1, float(f["cost"]))
        return None

    def remove(self, idx: int) -> float:
        old = self.dungeon.rooms[idx]
        if not old:
            return 0.0
        self.gold += old.spent
        self.dungeon.rooms[idx] = None
        return old.spent

    def levelup(self, idx: int) -> str | None:
        r = self.dungeon.rooms[idx]
        if not r:
            return "빈 방입니다"
        if not economy.can_level(r.fid, self.data):
            return "거미줄은 레벨업이 없습니다"
        cost = economy.levelup_cost(r.fid, r.level, self.data)
        if self.gold < cost:
            return "골드가 부족합니다"
        self.gold -= cost
        r.spent += cost
        r.level += 1
        return None

    def expand(self) -> str | None:
        b = self.data.balance
        if self.dungeon.size >= b["max_rooms"]:
            return "방은 최대 10칸입니다"
        cost = economy.expand_cost(self.dungeon.size, self.data)
        if self.gold < cost:
            return "골드가 부족합니다"
        self.gold -= cost
        self.dungeon.rooms.append(None)
        return None

    def swap(self, a: int, b: int) -> bool:
        rooms = self.dungeon.rooms
        if not (0 <= a < len(rooms) and 0 <= b < len(rooms)):
            return False
        rooms[a], rooms[b] = rooms[b], rooms[a]
        return True

    # ------------------------------------------------------------ 배치 저장 (특전)
    def save_layout(self, slot: int) -> str | None:
        if not self.perks["layouts"]:
            return "배치 저장 특전이 필요합니다"
        self.saved_layouts[slot] = [[r.fid, r.level] if r else None for r in self.dungeon.rooms]
        return None

    def layout_cost(self, layout) -> float:
        total = 0.0
        for cell in layout:
            if cell:
                fid, lvl = cell
                total += self.data.facilities[fid]["cost"]
                total += sum(economy.levelup_cost(fid, l, self.data) for l in range(1, lvl))
        return total

    def load_layout(self, slot: int) -> str | None:
        layout = self.saved_layouts[slot]
        if not layout:
            return "저장된 배치가 없습니다"
        layout = list(layout)[: self.dungeon.size]
        for cell in layout:
            if cell and not self.facility_unlocked(cell[0]):
                return "아직 해금되지 않은 시설이 있습니다"
        refund = sum(r.spent for r in self.dungeon.rooms if r)
        cost = self.layout_cost(layout)
        if self.gold + refund < cost:
            return f"골드가 부족합니다 ({cost:,.0f}골드 필요)"
        self.gold += refund - cost
        new = []
        for i in range(self.dungeon.size):
            cell = layout[i] if i < len(layout) else None
            if cell:
                fid, lvl = cell
                spent = self.layout_cost([cell])
                new.append(Room(fid, lvl, spent))
            else:
                new.append(None)
        self.dungeon.rooms = new
        return None

    # ------------------------------------------------------------ 환생과 특전
    def can_prestige(self) -> bool:
        return economy.can_prestige(self.run_notoriety, self.data)

    def prestige_gain(self) -> int:
        return economy.certificates(self.run_notoriety, self.data)

    def prestige(self) -> str | None:
        if not self.can_prestige():
            return f"회차 악명 {self.data.balance['prestige_min_notoriety']:,}부터 가능합니다"
        gain = self.prestige_gain()
        self.certificates += gain
        self.prestiges += 1
        b = self.data.balance
        self.gold = float(b["start_gold"])
        self.run_notoriety = 0.0
        self.dungeon = Dungeon([None] * (4 if self.perks["wide"] else b["start_rooms"]))
        self.heroes = []
        self.day_time = 0.0
        self.spawn_timer = 0.0
        self.forecast = []
        self.refresh_forecast(keep_today=False)
        self.add_log(f"폐업 후 재개장! 마계 인증서 {gain}장을 받았다")
        return None

    def perk_price(self, pid: str) -> int:
        return economy.perk_price(pid, self.perks[pid], self.data)

    def buy_perk(self, pid: str) -> str | None:
        p = self.data.balance["perks"][pid]
        if self.perks[pid] and not p.get("repeatable"):
            return "이미 가진 특전입니다"
        price = self.perk_price(pid)
        if self.certificates < price:
            return "마계 인증서가 부족합니다"
        self.certificates -= price
        self.perks[pid] += 1
        if pid == "wide" and self.dungeon.size < 4:
            self.dungeon.rooms.append(None)
        return None

    # ------------------------------------------------------------ 오프라인
    def apply_offline(self, seconds: float) -> float:
        reward = economy.offline_reward(self.avg_income, seconds, self.data)
        if reward > 0:
            self.gold += reward
        return reward

    def update_avg_income(self):
        """오프라인 보상에 쓸 평균 수입을 갱신한다. 1분 넘게 플레이했을 때만 새 값으로 바꾼다."""
        if self.clock >= 60:
            self.avg_income = self.income_per_sec()
