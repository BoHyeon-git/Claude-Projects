"""웹(브라우저) 버전을 build/web/index.html 한 파일로 만든다.

웹 버전은 게임 규칙(web/logic.js)과 화면(web/ui.js)을 JavaScript 로 옮긴 것이고,
수치는 PC 버전과 같은 data/*.json 을 그대로 넣는다.
규칙이 파이썬과 같은지는 tests/test_web_logic.py 가 대조한다.

    python tools/build_web.py
    python -m http.server -d build/web 8000   # http://localhost:8000
"""
from __future__ import annotations

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(*parts: str) -> str:
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


def build(out_dir: str) -> str:
    data = {
        "facilities": json.loads(read("data", "monsters.json")),
        "heroes": json.loads(read("data", "heroes.json")),
        "balance": json.loads(read("data", "balance.json")),
    }
    html = read("web", "index.html")
    html = html.replace("/*__GAME_DATA__*/", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
    html = html.replace("/*__LOGIC_JS__*/", read("web", "logic.js"))
    html = html.replace("/*__UI_JS__*/", read("web", "ui.js"))
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "index.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(html)
    return path


if __name__ == "__main__":
    import shutil

    out = os.path.join(ROOT, "build", "web")
    shutil.rmtree(out, ignore_errors=True)
    p = build(out)
    print(f"{p}: {os.path.getsize(p) / 1024:.0f} KB")
