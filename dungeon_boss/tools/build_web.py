"""웹(브라우저) 버전을 build/web/ 에 만든다.

브라우저 안에서 파이썬을 돌리는 Pyodide (pygame-ce 포함) 를 쓴다.
한글 글꼴은 게임에 쓰이는 글자만 남겨 크기를 줄인다 (fonttools 필요).

    pip install fonttools
    python tools/build_web.py
    python -m http.server -d build/web 8000   # http://localhost:8000
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import shutil

from fontTools import subset

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PYODIDE = "https://cdn.jsdelivr.net/pyodide/v0.29.5/full/"
BUNDLE = {"pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"}
SOURCES = ["main.py", "game", "ui", "data"]


def collect(out: str) -> list[str]:
    files = []
    for src in SOURCES:
        path = os.path.join(ROOT, src)
        items = [path] if os.path.isfile(path) else [
            os.path.join(d, f) for d, _, fs in os.walk(path) if "__pycache__" not in d for f in fs
            if f.endswith((".py", ".json"))]
        for p in sorted(items):
            rel = os.path.relpath(p, ROOT).replace(os.sep, "/")
            os.makedirs(os.path.dirname(os.path.join(out, rel)), exist_ok=True)
            # .py 를 내려 주지 않는 호스팅이 있어 .py.txt 로 넣는다 (페이지가 원래 이름으로 되돌린다)
            served = rel + ".txt" if rel.endswith(".py") else rel
            shutil.copy(p, os.path.join(out, served))
            files.append(rel)
    return files


def used_text(files: list[str], out: str) -> str:
    chars = set(chr(c) for c in range(32, 127))
    chars |= set("…·×◀▶★√→")
    for rel in files:
        with open(os.path.join(out, rel + (".txt" if rel.endswith(".py") else "")), encoding="utf-8") as f:
            chars |= set(f.read())
    return "".join(sorted(c for c in chars if c.isprintable()))


def subset_font(src: str, dst: str, text: str):
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.hinting = False
    font = subset.load_font(src, opts)
    sub = subset.Subsetter(opts)
    sub.populate(text=text)
    sub.subset(font)
    subset.save_font(font, dst, opts)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pyodide", default=PYODIDE, help="pyodide 배포 주소 (끝에 /)")
    ap.add_argument("--bundle-pyodide", metavar="DIR",
                    help="CDN 대신 이 폴더의 pyodide 파일을 build/web/pyodide/ 에 함께 넣는다 (pyodide 릴리스 압축을 푼 폴더)")
    ap.add_argument("--out", default=os.path.join(ROOT, "build", "web"))
    args = ap.parse_args()
    out = args.out
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    files = collect(out)
    text = used_text(files, out)
    fonts_dir = os.path.join(out, "assets", "fonts")
    os.makedirs(fonts_dir)
    for name in ("NanumGothic.ttf", "NanumGothicBold.ttf"):
        subset_font(os.path.join(ROOT, "assets", "fonts", name), os.path.join(fonts_dir, name), text)
        files.append(f"assets/fonts/{name}")
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(files, f, ensure_ascii=False)
    pyodide_url = args.pyodide
    if args.bundle_pyodide:
        dst = os.path.join(out, "pyodide")
        os.makedirs(dst)
        for name in os.listdir(args.bundle_pyodide):
            src = os.path.join(args.bundle_pyodide, name)
            if name.endswith((".zip", ".whl")) and (name in BUNDLE or name.startswith("pygame_ce-")):
                # 일부 호스팅은 .zip/.whl 을 내려 주지 않으므로 base64 텍스트로 넣고 페이지에서 되돌린다
                with open(src, "rb") as f, open(os.path.join(dst, name + ".b64.txt"), "w") as g:
                    g.write(base64.b64encode(f.read()).decode())
            elif name in BUNDLE:
                shutil.copy(src, dst)
        pyodide_url = "pyodide/"
    with open(os.path.join(ROOT, "web", "index.html"), encoding="utf-8") as f:
        html = f.read().replace("__PYODIDE__", pyodide_url)
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)
    size = sum(os.path.getsize(os.path.join(d, x)) for d, _, fs in os.walk(out) for x in fs)
    print(f"{out}: 파일 {len(files) + 2}개, {size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
