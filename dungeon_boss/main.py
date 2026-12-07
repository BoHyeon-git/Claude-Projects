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

SAVE_INTERVAL = 10.0
LONG_GAP = 30.0  # 한 프레임이 이보다 길면 (절전 등) 오프라인으로 처리


async def main():
    pygame.init()
    pygame.display.set_caption("던전 사장님")
    surface = pygame.display.set_mode((W, H))
    clock = pygame.time.Clock()

    state, away = save.load()
    ui = GameScreen(surface, state or GameState())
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
        dt = clock.tick(60) / 1000.0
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
        ui.s.update(dt)
        ui.draw(dt)
        pygame.display.flip()

        save_timer += dt
        if save_timer >= SAVE_INTERVAL:
            save_timer = 0.0
            try:
                save.save(ui.s)
            except OSError:
                pass
        await asyncio.sleep(0)

    try:
        save.save(ui.s)
    except OSError:
        pass
    pygame.quit()


if __name__ == "__main__":
    asyncio.run(main())
