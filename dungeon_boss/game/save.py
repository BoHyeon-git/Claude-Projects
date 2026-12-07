"""JSON 저장과 불러오기. 저장 형식 버전과 저장 시각을 함께 기록한다."""
from __future__ import annotations

import json
import os
import time

from .models import BASE_DIR, Dungeon
from .state import GameState

SAVE_VERSION = 1
DEFAULT_PATH = os.path.join(BASE_DIR, "save.json")


def to_dict(s: GameState, now: float | None = None) -> dict:
    s.update_avg_income()
    return {
        "version": SAVE_VERSION,
        "saved_at": time.time() if now is None else now,
        "gold": s.gold,
        "run_notoriety": s.run_notoriety,
        "total_notoriety": s.total_notoriety,
        "certificates": s.certificates,
        "perks": dict(s.perks),
        "codex": dict(s.codex),
        "prestiges": s.prestiges,
        "saved_layouts": s.saved_layouts,
        "avg_income": s.avg_income,
        "dungeon": s.dungeon.to_list(),
        "day": s.day,
        "day_time": s.day_time,
        "forecast": list(s.forecast),
    }


def from_dict(d: dict) -> GameState:
    if d.get("version") != SAVE_VERSION:
        raise ValueError(f"지원하지 않는 저장 형식 버전: {d.get('version')}")
    s = GameState()
    s.gold = float(d["gold"])
    s.run_notoriety = float(d["run_notoriety"])
    s.total_notoriety = float(d.get("total_notoriety", s.run_notoriety))
    s.certificates = int(d.get("certificates", 0))
    s.perks.update({k: int(v) for k, v in d.get("perks", {}).items() if k in s.perks})
    s.codex.update({k: int(v) for k, v in d.get("codex", {}).items() if k in s.codex})
    s.prestiges = int(d.get("prestiges", 0))
    layouts = d.get("saved_layouts") or [None, None, None]
    s.saved_layouts = (list(layouts) + [None, None, None])[:3]
    s.avg_income = float(d.get("avg_income", 0.0))
    s.dungeon = Dungeon.from_list(d["dungeon"])
    s.day = int(d.get("day", 1))
    s.day_time = float(d.get("day_time", 0.0))
    jobs = s.unlocked_jobs()
    fc = [j for j in d.get("forecast", []) if j in jobs]
    s.forecast = fc
    s._known_jobs = len(jobs)
    if len(fc) < 3 or len(jobs) < 2:
        s.refresh_forecast()
    return s


def save(s: GameState, path: str | None = None) -> None:
    path = path or DEFAULT_PATH
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(to_dict(s), f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def load(path: str | None = None) -> tuple[GameState | None, float]:
    """(상태, 꺼져 있던 초). 저장 파일이 없거나 깨졌으면 (None, 0)."""
    path = path or DEFAULT_PATH
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        s = from_dict(d)
    except (OSError, ValueError, KeyError, TypeError):
        return None, 0.0
    away = max(0.0, time.time() - float(d.get("saved_at", time.time())))
    return s, away
