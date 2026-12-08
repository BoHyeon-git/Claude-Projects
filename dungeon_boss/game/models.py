"""게임 데이터와 기본 모델 (pygame 없이 동작)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")


def _load(name: str) -> dict:
    with open(os.path.join(DATA_DIR, name), encoding="utf-8") as f:
        return json.load(f)


class GameData:
    """JSON 수치를 한곳에 모은다. 코드를 고치지 않고 data/ 만 바꿔 조정한다."""

    def __init__(self, facilities: dict, heroes: dict, balance: dict):
        self.facilities = facilities
        self.heroes = heroes
        self.balance = balance
        # 등장 순서대로 정렬된 키
        self.facility_order = sorted(facilities, key=lambda k: (facilities[k]["unlock"], facilities[k]["cost"]))
        self.hero_order = sorted(heroes, key=lambda k: heroes[k]["unlock"])

    @classmethod
    def load(cls) -> "GameData":
        return cls(_load("monsters.json"), _load("heroes.json"), _load("balance.json"))


DATA = GameData.load()


@dataclass
class Room:
    """방 하나에 놓인 시설. 비어 있는 방은 None 으로 나타낸다."""

    fid: str
    level: int = 1
    spent: float = 0.0  # 설치비 + 레벨업 비용. 철거하면 전부 돌려준다.

    def to_dict(self) -> dict:
        return {"fid": self.fid, "level": self.level, "spent": self.spent}

    @classmethod
    def from_dict(cls, d: dict) -> "Room":
        return cls(d["fid"], int(d.get("level", 1)), float(d.get("spent", 0.0)))


@dataclass
class Dungeon:
    """입구에서 보물방까지 일렬로 이어진 방들."""

    rooms: list = field(default_factory=lambda: [None, None, None])

    @property
    def size(self) -> int:
        return len(self.rooms)

    def layout(self) -> tuple:
        """전투 계산용 스냅숏: 방마다 (시설 id, 레벨) 또는 None."""
        return tuple((r.fid, r.level) if r else None for r in self.rooms)

    def to_list(self) -> list:
        return [r.to_dict() if r else None for r in self.rooms]

    @classmethod
    def from_list(cls, rooms: list) -> "Dungeon":
        return cls([Room.from_dict(r) if r else None for r in rooms])


@dataclass
class Hero:
    """던전에 들어온 용사 한 팀. 입장할 때 계산한 계획(plan)을 시간에 따라 재생한다."""

    uid: int
    plan: object  # simulation.RunPlan
    t: float = 0.0
    done: bool = False

    @property
    def job(self) -> str:
        return self.plan.job
