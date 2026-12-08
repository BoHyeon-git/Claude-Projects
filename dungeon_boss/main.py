"""던전 사장님 - 게임 루프.

pygbag 으로 웹 변환할 수 있게 메인 루프를 async 로 작성했다.
    python main.py
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pygame  # noqa: E402

from game import save  # noqa: E402
from game.state import GameState  # noqa: E402
from ui.screen import H, W, GameScreen  # noqa: E402

WEB = sys.platform == "emscripten"  # 브라우저 (pyodide)
SAVE_INTERVAL = 10.0
CURRENT = {}  # 웹 페이지가 닫힐 때 save_now() 로 저장하려고 둔다


def save_now():
    ui = CURRENT.get("ui")
    if ui is not None:
        try:
            save.save(ui.s)
        except OSError:
            pass

LONG_GAP = 30.0  # 한 프레임이 이보다 길면 (절전 등) 오프라인으로 처리


async def main():
    pygame.init()
    pygame.display.set_caption("던전 사장님")
    surface = pygame.display.set_mode((W, H))
    clock = pygame.time.Clock()

    state, away = save.load()
    ui = GameScreen(surface, state or GameState())
    CURRENT["ui"] = ui
    if state is None:
        ui.s.add_log("개업을 축하합니다! 슬라임 2마리로 시작해 보세요")
        ui.open_modal("help")
    else:
        gold = state.apply_offline(away)
        state.add_log("다시 영업을 시작합니다")
        if gold >= 1:
            ui.open_modal("offline", seconds=min(away, state.data.balance["offline_max_seconds"]), gold=gold)

    save_timer = 0.0
    running = True
    while running:
        # 브라우저에서는 clock.tick 으로 기다리면 화면이 멈추므로 asyncio.sleep 으로 양보한다
        dt = clock.tick(0 if WEB else 60) / 1000.0
        if dt > LONG_GAP:
            gold = ui.s.apply_offline(dt)
            if gold >= 1:
                ui.open_modal("offline", seconds=dt, gold=gold)
            dt = 0.0
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                running = False
            else:
                ui.handle(event)
        if not ui.modal:  # 도움말·환생 같은 창이 열려 있으면 영업을 멈춘다
            ui.s.update(dt)
        ui.draw(dt)
        pygame.display.flip()

        save_timer += dt
        if save_timer >= SAVE_INTERVAL:
            save_timer = 0.0
            save_now()
        await asyncio.sleep(1 / 60 if WEB else 0)

    save_now()
    pygame.quit()


if __name__ == "__main__":
    asyncio.run(main())
