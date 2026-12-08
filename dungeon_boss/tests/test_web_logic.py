"""웹 버전(web/logic.js)의 전투 계산이 파이썬(game/simulation.py)과 같은지 대조한다. node 가 없으면 건너뛴다."""
import json
import os
import random
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest

from game import economy
from game.models import DATA, DATA_DIR
from game.simulation import plan_run

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")

JS = """
const L = require(process.argv[2]);
const fs = require('fs'), path = require('path');
const dir = process.argv[3];
const rd = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
const D = L.makeData(rd('monsters.json'), rd('heroes.json'), rd('balance.json'));
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = cases.map(([job, lvl, layout]) => {
  const p = L.planRun(D, job, lvl, layout);
  return [p.outcome, p.deathRoom, p.damagedRooms, p.baseReward, p.endTime, p.hpAt(3.3), p.position(2.7)];
});
const eco = [L.Eco.levelupCost(D, 'orc', 3), L.Eco.expandCost(D, 7), L.Eco.certificates(D, 4500), L.Eco.offlineReward(D, 3, 99999)];
console.log(JSON.stringify({out, eco}));
"""


@pytest.mark.skipif(NODE is None, reason="node 없음")
def test_js_matches_python(tmp_path):
    rng = random.Random(7)
    fids = [None] + list(DATA.facilities)
    jobs = list(DATA.heroes)
    cases = []
    for _ in range(400):
        n = rng.randint(3, 10)
        layout = []
        for _ in range(n):
            f = rng.choice(fids)
            layout.append([f, rng.randint(1, 4) if f != "web" else 1] if f else None)
        cases.append([rng.choice(jobs), rng.randint(1, 8), layout])
    script = tmp_path / "check.js"
    script.write_text(JS)
    res = subprocess.run([NODE, str(script), os.path.join(ROOT, "web", "logic.js"), DATA_DIR],
                         input=json.dumps(cases), capture_output=True, text=True, check=True)
    got = json.loads(res.stdout)
    for (job, lvl, layout), js in zip(cases, got["out"]):
        p = plan_run(job, lvl, [tuple(c) if c else None for c in layout])
        py = [p.outcome, p.death_room, p.damaged_rooms, p.base_reward, p.end_time, p.hp_at(3.3), p.position(2.7)]
        assert js[:3] == py[:3]
        assert js[3:] == pytest.approx(py[3:], rel=1e-9, abs=1e-9)
    assert got["eco"] == pytest.approx([economy.levelup_cost("orc", 3), economy.expand_cost(7),
                                        economy.certificates(4500), economy.offline_reward(3, 99999)])
