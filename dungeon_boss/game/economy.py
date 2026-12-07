"""비용, 환생, 오프라인 보상 수식."""
from __future__ import annotations

import math

from .models import DATA, GameData


def levelup_cost(fid: str, level: int, data: GameData = DATA) -> float:
    """설치비 × 1.5^현재 레벨"""
    return data.facilities[fid]["cost"] * data.balance["levelup_base"] ** level


def can_level(fid: str, data: GameData = DATA) -> bool:
    return not data.facilities[fid].get("no_levelup", False)


def expand_cost(rooms: int, data: GameData = DATA) -> float:
    """300 × 3^(현재 방 수 − 3)"""
    b = data.balance
    return b["expand_base"] * b["expand_mult"] ** (rooms - 3)


def certificates(run_notoriety: float, data: GameData = DATA) -> int:
    """√(회차 악명 ÷ 500)의 정수 부분"""
    return int(math.sqrt(max(0.0, run_notoriety) / data.balance["certificate_divisor"]))


def can_prestige(run_notoriety: float, data: GameData = DATA) -> bool:
    return run_notoriety >= data.balance["prestige_min_notoriety"]


def offline_reward(avg_income_per_sec: float, seconds: float, data: GameData = DATA) -> float:
    b = data.balance
    secs = max(0.0, min(seconds, b["offline_max_seconds"]))
    return max(0.0, avg_income_per_sec) * secs * b["offline_ratio"]


def perk_price(pid: str, owned: int, data: GameData = DATA) -> int:
    p = data.balance["perks"][pid]
    return p["price"] + p.get("price_step", 0) * owned


def income_multiplier(regulars: int, data: GameData = DATA) -> float:
    return 1 + data.balance["perks"]["regulars"]["bonus"] * regulars


def codex_multiplier(kills: int, data: GameData = DATA) -> float:
    b = data.balance
    return 1 + (b["codex_bonus"] if kills >= b["codex_kills"] else 0.0)
