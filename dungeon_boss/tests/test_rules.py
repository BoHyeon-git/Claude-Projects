import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest

from game import economy
from game.save import from_dict, to_dict
from game.simulation import hero_level, hero_stats, plan_run, steal_amount
from game.state import GameState

S = ("slime", 1)


def test_stay_bonus_front_slimes():
    # 기획서 예시: 앞의 두 방에 슬라임, 방 2에서 쓰러짐 → 25골드
    p = plan_run("apprentice", 1, [S, S, None])
    assert p.outcome == "killed" and p.death_room == 1
    assert p.base_reward == pytest.approx(25)


def test_stay_bonus_back_slimes():
    # 뒤의 두 방에 슬라임, 마지막 방에서 쓰러짐 → 37.5골드
    p = plan_run("apprentice", 1, [None, S, S])
    assert p.death_room == 2
    assert p.base_reward == pytest.approx(37.5)


def test_screen_example_rogue():
    # 화면 예시: 슬라임, 슬라임, 해골 병사 → 도적 마지막 방에서 처치, 101골드
    p = plan_run("rogue", 1, [S, S, ("skeleton", 1)])
    assert p.death_room == 2
    assert round(p.base_reward) == 101


def test_web_doubles_orc():
    p = plan_run("boss", 1, [("spikes", 1), ("spikes", 1), ("web", 1), ("orc", 1)])
    orc = p.segments[3]
    assert orc.hold == pytest.approx(6)
    assert orc.damage == pytest.approx(180)
    # 거미줄 방은 피해가 없어 체류 보너스에 세지 않는다
    assert p.segments[2].damage == 0


def test_web_only_next_room():
    p = plan_run("boss", 1, [("web", 1), None, ("orc", 1)])
    assert p.segments[2].hold == pytest.approx(3)


def test_rogue_trap_resist_and_warrior_monster_resist():
    p = plan_run("rogue", 1, [("spikes", 1), None, None])
    assert p.segments[0].damage == pytest.approx(15 * 0.25)
    w = plan_run("warrior", 1, [("orc", 1), None, None])
    assert w.segments[0].damage == pytest.approx(90 * 0.25)
    g = plan_run("warrior", 1, [("gas", 1), None, None])
    assert g.segments[0].damage == pytest.approx(40)


def test_mage_shield_blocks_first_two_rooms():
    p = plan_run("mage", 1, [S, S, ("orc", 1)])
    assert p.segments[0].blocked and p.segments[1].blocked
    assert p.segments[2].damage == pytest.approx(90)
    assert p.outcome == "killed" and p.damaged_rooms == 1
    assert p.base_reward == pytest.approx(150 * 1.5)


def test_escape_and_timing():
    p = plan_run("apprentice", 1, [None, S, None])
    assert p.outcome == "escaped"
    assert p.end_time == pytest.approx(3 + 4)
    assert p.hp_at(100) == pytest.approx(8)


def test_death_time_inside_hold():
    p = plan_run("apprentice", 1, [S, S, None])
    # 방1: 0.5초에 붙잡힘, 4초 12 피해. 방2: 5.5초부터 8 피해 → 8/3초 뒤
    assert p.end_time == pytest.approx(5.5 + 8 / 3)
    assert p.hp_at(p.end_time) == pytest.approx(0, abs=1e-9)


def test_steal():
    assert steal_amount(1000, 20) == pytest.approx(20)
    assert steal_amount(100, 20) == pytest.approx(5)
    assert steal_amount(0, 20) == 0


def test_formulas():
    assert economy.levelup_cost("slime", 1) == pytest.approx(75)
    assert economy.levelup_cost("slime", 2) == pytest.approx(112.5)
    assert economy.expand_cost(3) == 300 and economy.expand_cost(5) == 2700
    assert economy.certificates(2000) == 2 and economy.certificates(4500) == 3
    assert economy.offline_reward(10, 100000) == pytest.approx(10 * 28800 * 0.5)
    assert hero_level(0) == 1 and hero_level(299) == 1 and hero_level(600) == 3
    hp, gold = hero_stats("apprentice", 3)
    assert hp == pytest.approx(20 * 1.44) and gold == pytest.approx(20 * 1.21)
    p = plan_run("warrior", 1, [("orc", 3), None, None])
    assert p.segments[0].damage == pytest.approx(90 * 1.5 * 0.25)


def test_place_refund_and_swap():
    s = GameState(seed=1)
    assert s.place(0, "slime") is None
    assert s.gold == 50
    assert s.place(1, "spikes") == "골드가 부족합니다"
    assert s.place(0, "spikes") is None  # 슬라임 철거 후 교체
    assert s.gold == pytest.approx(20)
    assert s.remove(0) == pytest.approx(80) and s.gold == pytest.approx(100)
    assert s.place(2, "slime") is None and s.swap(2, 1)
    assert s.dungeon.rooms[1].fid == "slime" and s.dungeon.rooms[2] is None
    assert s.place(0, "web").startswith("악명")


def test_levelup_refund_full():
    s = GameState(seed=1)
    s.gold = 1000
    s.place(0, "slime")
    s.levelup(0)
    assert s.dungeon.rooms[0].level == 2
    assert s.gold == pytest.approx(1000 - 50 - 75)
    s.remove(0)
    assert s.gold == pytest.approx(1000)


def test_layout_applies_to_next_team():
    s = GameState(seed=1)
    s.place(1, "slime")
    s.place(2, "slime")
    first = s.spawn("apprentice")
    s.remove(1)
    s.remove(2)
    second = s.spawn("apprentice")
    assert first.plan.outcome == "killed" and second.plan.outcome == "escaped"


def test_live_kill_gives_reward_and_notoriety():
    s = GameState(seed=1)
    s.place(1, "slime")
    s.place(2, "slime")
    s.spawn("apprentice")
    s.spawn_timer = -100  # 다른 손님이 들어오지 않게
    s.update(20)
    assert s.gold == pytest.approx(37.5)
    assert s.run_notoriety == 1 and s.codex["apprentice"] == 1


def test_forecast_and_main_guest_share():
    s = GameState(seed=3)
    assert not s.forecast_active()
    s.run_notoriety = 500
    s._check_unlocks()
    assert s.forecast_active() and len(s.forecast) == 3
    main = s.today_main()
    picks = [s.choose_job() for _ in range(4000)]
    assert picks.count(main) / len(picks) == pytest.approx(0.7, abs=0.03)


def test_prestige_keeps_permanent():
    s = GameState(seed=1)
    s.run_notoriety = 2000
    s.codex["rogue"] = 5
    s.gold = 99999
    assert s.prestige() is None
    assert s.certificates == 2 and s.gold == 100 and s.run_notoriety == 0
    assert s.codex["rogue"] == 5 and s.dungeon.size == 3
    assert s.buy_perk("wide") is None and s.dungeon.size == 4
    assert s.buy_perk("regulars") == "마계 인증서가 부족합니다"


def test_regulars_price_grows():
    s = GameState(seed=1)
    s.certificates = 10
    s.buy_perk("regulars")
    s.buy_perk("regulars")
    assert s.perks["regulars"] == 2 and s.certificates == 10 - 1 - 2
    assert s.income_multiplier() == pytest.approx(1.5)


def test_save_roundtrip():
    s = GameState(seed=1)
    s.gold = 777
    s.place(0, "slime")
    s.run_notoriety = 420
    d = to_dict(s, now=123)
    assert d["version"] == 1 and d["saved_at"] == 123
    t = from_dict(d)
    assert t.gold == pytest.approx(727) and t.dungeon.rooms[0].fid == "slime"
    assert t.run_notoriety == 420


def test_layout_slots():
    s = GameState(seed=1)
    s.gold = 5000
    assert s.save_layout(0) is not None
    s.perks["layouts"] = 1
    s.place(0, "slime"); s.levelup(0); s.place(2, "spikes")
    s.save_layout(0)
    for i in range(3):
        s.remove(i)
    g = s.gold
    assert s.load_layout(0) is None
    assert s.dungeon.rooms[0].level == 2 and s.gold == pytest.approx(g - 50 - 75 - 80)
