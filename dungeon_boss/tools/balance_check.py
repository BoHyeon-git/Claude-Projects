"""밸런스 검증 도구 (pygame 필요 없음).

1) 상성 목표: 예보에 맞춰 바꾼 배치가 고정 배치보다 얼마나 더 버는지
2) 성장 속도: 간단한 자동 사장이 첫 환생(회차 악명 2,000)까지 걸리는 시간

    python tools/balance_check.py
"""
from __future__ import annotations

import copy
import itertools
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from game import economy  # noqa: E402
from game.models import DATA, GameData  # noqa: E402
from game.simulation import expected_value  # noqa: E402
from game.state import GameState  # noqa: E402

JOBS4 = ["apprentice", "rogue", "warrior", "mage"]


def mix(main: str, jobs: list[str], share: float = 0.7) -> dict:
    rest = (1 - share) / (len(jobs) - 1)
    return {j: share if j == main else rest for j in jobs}


def mix_value(layout, weights: dict, level: int, owner_gold: float, data: GameData) -> float:
    return sum(w * expected_value(j, level, layout, owner_gold, data) for j, w in weights.items())


def matchup(hp_mult: float, budget: float, rooms: int = 4) -> float:
    data = GameData(copy.deepcopy(DATA.facilities), copy.deepcopy(DATA.heroes), DATA.balance)
    for h in data.heroes.values():
        h["hp"] *= hp_mult
    options = [None]
    for fid, f in data.facilities.items():
        for lvl in range(1, 5):
            if lvl > 1 and not economy.can_level(fid, data):
                break
            cost = f["cost"] + sum(economy.levelup_cost(fid, l, data) for l in range(1, lvl))
            options.append(((fid, lvl), cost))
    layouts = []
    for combo in itertools.product(options, repeat=rooms):
        cost = sum(c[1] for c in combo if c)
        if cost <= budget:
            layouts.append(tuple(c[0] if c else None for c in combo))
    mains = {m: mix(m, JOBS4) for m in JOBS4}
    table = [[mix_value(l, w, 1, budget, data) for w in mains.values()] for l in layouts]
    adaptive = sum(max(row[i] for row in table) for i in range(len(mains))) / len(mains)
    best_i = max(range(len(layouts)), key=lambda k: sum(table[k]))
    fixed = sum(table[best_i]) / len(mains)
    best_per_main = [layouts[max(range(len(layouts)), key=lambda k: table[k][i])] for i in range(len(mains))]
    distinct = len(set(best_per_main))
    return adaptive / fixed - 1 if fixed > 0 else float("inf"), distinct


# ---------------------------------------------------------------- 자동 사장
def team_value(s: GameState) -> float:
    jobs = s.unlocked_jobs()
    weights = mix(s.today_main(), jobs) if len(jobs) >= 2 else {jobs[0]: 1.0}
    return mix_value(s.dungeon.layout(), weights, s.hero_level(), s.gold, s.data)


def try_action(s: GameState, act) -> tuple[float, GameState] | None:
    t = copy.copy(s)
    t.dungeon = copy.deepcopy(s.dungeon)
    kind, *args = act
    err = getattr(t, kind)(*args)
    if kind == "swap":
        err = None if err else "x"
    if err:
        return None
    return team_value(t), t


def bot_turn(s: GameState):
    for _ in range(30):
        base = team_value(s)
        best = None
        n = s.dungeon.size
        acts = [("swap", i, i + 1) for i in range(n - 1)]
        acts += [("levelup", i) for i in range(n)]
        acts += [("place", i, f) for i in range(n) for f in s.data.facilities if s.facility_unlocked(f)]
        for a in acts:
            r = try_action(s, a)
            if r and r[0] > base + 1e-6:
                spent = s.gold - r[1].gold
                score = (r[0] - base) / max(spent, 1.0) if spent > 0 else (r[0] - base) * 1e6
                if best is None or score > best[0]:
                    best = (score, a)
        if best is None:
            if n < s.data.balance["max_rooms"] and s.gold >= 1.5 * economy.expand_cost(n):
                s.expand()
                continue
            return
        kind, *args = best[1]
        getattr(s, kind)(*args)


def growth(seed: int, minutes: float = 90) -> float | None:
    s = GameState(seed=seed)
    t = 0.0
    while t < minutes * 60:
        bot_turn(s)
        s.update(10)
        t += 10
        if s.can_prestige():
            return t / 60
    return None


def main():
    print("== 상성 목표: 예보 맞춤 배치가 고정 배치보다 더 버는 비율 (방 4칸, 용사 4종) ==")
    for hp_mult in (2.0, 2.5):
        for budget in (3000, 5000, 7000):
            gain, distinct = matchup(hp_mult, budget)
            print(f"  체력 x{hp_mult}  예산 {budget:>5}: +{gain*100:5.1f}%  (주 손님별 최적 배치 {distinct}가지)")
    print("\n== 성장 속도: 자동 사장이 첫 환생까지 걸리는 시간 ==")
    for seed in range(3):
        m = growth(seed)
        print(f"  시드 {seed}: " + (f"{m:.1f}분" if m else "90분 안에 실패"))


if __name__ == "__main__":
    main()
