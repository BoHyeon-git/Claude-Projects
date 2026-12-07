"""전투 계산기. pygame 없이 배치 하나에 대한 용사 한 팀의 결과를 계산한다.

예상 결과 표시, 실제 전투 재생, 밸런스 검증이 모두 이 코드를 쓴다.

용사 한 팀의 이동 규칙
- 방마다 걷는 데 1초: 방 가운데까지 0.5초, 효과, 다시 0.5초 걸어 나간다.
- 가시 바닥은 가운데에서 한 번 피해를 준다.
- 몬스터와 독가스는 정해진 시간 동안 붙잡고 초당 피해를 준다.
- 거미줄은 피해 없이 바로 다음 방의 붙잡는 시간을 늘린다.
- 마법사·용사 파티의 방어막은 피해를 주는 방 하나의 피해를 통째로 막는다.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .models import DATA, GameData

EPS = 1e-9


def hero_level(run_notoriety: float, data: GameData = DATA) -> int:
    return 1 + int(run_notoriety // data.balance["hero_level_per_notoriety"])


def hero_stats(job: str, level: int, data: GameData = DATA) -> tuple[float, float]:
    """(체력, 소지 골드)"""
    h = data.heroes[job]
    b = data.balance
    hp = h["hp"] * b["hero_hp_growth"] ** (level - 1)
    gold = h["gold"] * b["hero_gold_growth"] ** (level - 1)
    return hp, gold


def level_multiplier(level: int, data: GameData = DATA) -> float:
    return 1 + data.balance["level_damage_step"] * (level - 1)


def facility_power(fid: str, level: int, data: GameData = DATA) -> float:
    """레벨이 반영된 피해 (초당 피해 또는 한 번 피해)."""
    spec = data.facilities[fid]
    base = spec.get("dps", spec.get("hit", 0))
    return base * level_multiplier(level, data)


@dataclass
class Segment:
    room: int
    enter: float          # 방에 들어선 시각
    start: float          # 효과 시작 (방 가운데 도착)
    hold: float           # 붙잡힌 시간
    exit: float           # 방을 나간 시각
    kind: str             # none / hit / hold / web
    damage: float         # 이 방에서 받는 총 피해 (막혔으면 0)
    blocked: bool = False


@dataclass
class RunPlan:
    job: str
    level: int
    max_hp: float
    gold: float
    notoriety: int
    n_rooms: int
    segments: list = field(default_factory=list)
    outcome: str = "escaped"   # killed / escaped
    end_time: float = 0.0       # 쓰러진 시각 또는 보물방 도착 시각
    death_room: int | None = None
    damaged_rooms: int = 0
    base_reward: float = 0.0    # 처치 보상 (특전·도감 배율 전)

    # ---- 재생용 ----
    def hp_at(self, t: float) -> float:
        hp = self.max_hp
        for s in self.segments:
            if s.damage <= 0 or t < s.start:
                continue
            if s.kind == "hit":
                hp -= s.damage
            else:
                hp -= s.damage * min(t - s.start, s.hold) / s.hold
        return max(0.0, hp)

    def position(self, t: float) -> float:
        """방 번호 + 방 안에서의 진행도(0~1). n_rooms 이상이면 보물방."""
        t = min(t, self.end_time)
        for s in self.segments:
            if t < s.exit or (self.outcome == "killed" and s.room == self.death_room):
                if t < s.start:
                    return s.room + 0.5 * (t - s.enter) / (s.start - s.enter)
                if t < s.start + s.hold:
                    return s.room + 0.5
                return s.room + 0.5 + 0.5 * min(1.0, (t - s.start - s.hold) / max(EPS, s.exit - s.start - s.hold))
        return float(self.n_rooms)

    def held_in(self, t: float) -> int | None:
        for s in self.segments:
            if s.hold > 0 and s.start <= t < s.start + s.hold:
                return s.room
        return None


def plan_run(job: str, level: int, layout, data: GameData = DATA) -> RunPlan:
    """배치(layout: 방마다 (시설 id, 레벨) 또는 None)를 지나는 용사 한 팀의 결과."""
    b = data.balance
    spec = data.heroes[job]
    hp, gold = hero_stats(job, level, data)
    plan = RunPlan(job, level, hp, gold, spec["notoriety"], len(layout))
    shields = spec.get("shields", 0)
    trap_cut = 1 - spec.get("trap_resist", 0)
    monster_cut = 1 - spec.get("monster_resist", 0)
    half = b["walk_time"] / 2
    t = 0.0
    web_mult = 1.0
    damaged = 0

    for i, cell in enumerate(layout):
        enter = t
        start = t + half
        kind, dmg, hold, next_web, blocked = "none", 0.0, 0.0, 1.0, False
        if cell is not None:
            fid, lvl = cell
            f = data.facilities[fid]
            cut = monster_cut if f["kind"] == "monster" else trap_cut
            if "web" in f:
                kind, next_web = "web", float(f["web"])
            elif "hit" in f:
                kind, dmg = "hit", facility_power(fid, lvl, data) * cut
            else:
                kind = "hold"
                hold = f["hold"] * web_mult
                dmg = facility_power(fid, lvl, data) * hold * cut
            if dmg > 0 and shields > 0:
                shields -= 1
                blocked, dmg = True, 0.0
        exit_t = start + hold + half
        seg = Segment(i, enter, start, hold, exit_t, kind, dmg, blocked)
        plan.segments.append(seg)

        if dmg > 0:
            damaged += 1
            if hp - dmg <= EPS:
                death = start if kind == "hit" else start + hold * hp / dmg
                plan.outcome = "killed"
                plan.end_time = death
                plan.death_room = i
                plan.damaged_rooms = damaged
                mult = 1 + b["stay_bonus_step"] * (damaged - 1)
                if i == len(layout) - 1:
                    mult *= b["last_room_mult"]
                plan.base_reward = gold * mult
                return plan
            hp -= dmg
        t = exit_t
        web_mult = next_web

    plan.outcome = "escaped"
    plan.end_time = t
    plan.damaged_rooms = damaged
    return plan


def steal_amount(owner_gold: float, hero_gold: float, data: GameData = DATA) -> float:
    return max(0.0, min(owner_gold * data.balance["steal_ratio"], hero_gold))


def describe(plan: RunPlan) -> str:
    """예상 결과 한 줄."""
    if plan.outcome == "killed":
        where = "마지막 방" if plan.death_room == plan.n_rooms - 1 else f"방 {plan.death_room + 1}"
        return f"{where}에서 처치"
    return "보물방 도달"


def expected_value(job: str, level: int, layout, owner_gold: float, data: GameData = DATA) -> float:
    """한 팀이 남기는 골드 기댓값 (처치 보상 또는 -도난액)."""
    p = plan_run(job, level, layout, data)
    if p.outcome == "killed":
        return p.base_reward
    return -steal_amount(owner_gold, p.gold, data)
