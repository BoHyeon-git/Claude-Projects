# 던전 사장님

용사를 손님처럼 받아, 깊이 끌어들였다가 쓰러뜨려 돈을 버는 **방치형 던전 경영 게임**입니다.
`던전 사장님 게임 기획서`를 그대로 따라 Python + pygame-ce 로 만들었습니다.

![게임 화면](docs/screenshot.png)

## 웹에서 하기

브라우저에서 바로 할 수 있습니다: https://claude.ai/artifact/LDWjtzFiZv2mRNBGcavGTP
(진행 상황은 그 브라우저에 저장됩니다.)

## PC에서 실행

1. [python.org](https://www.python.org/downloads/) 에서 Python 3.10 이상을 설치합니다.
   Windows 설치 화면에서는 **"Add python.exe to PATH"** 를 꼭 체크하세요.
2. 이 저장소를 내려받습니다 (GitHub의 **Code → Download ZIP** 후 압축 풀기, 또는 `git clone`).
3. 실행합니다.
   - **Windows**: `dungeon_boss` 폴더의 `run_windows.bat` 을 더블클릭
   - **직접 실행 (Windows / macOS / Linux)**:
     ```bash
     cd dungeon_boss
     pip install -r requirements.txt
     python main.py        # macOS/Linux 는 python3
     ```

진행 상황은 `dungeon_boss/save.json` 에 10초마다, 그리고 창을 닫을 때 저장됩니다.

개발용 명령:

```bash
python -m pytest tests            # 규칙 테스트
python tools/balance_check.py     # 상성·성장 속도 검증
python tools/build_web.py         # 웹 버전을 build/web/index.html 한 파일로 만들기
```

## 조작

| 조작 | 하는 일 |
| --- | --- |
| 방 클릭 / ← → | 방 선택 |
| 상점 버튼 / 1~6 | 선택한 방에 시설 설치 (이미 있으면 환불 후 교체) |
| 레벨업 / U | 피해 +25% |
| 철거 / Del / 우클릭 | 쓴 골드 전액 환불 |
| ◀ ▶ | 선택한 시설을 옆 방과 맞바꾸기 (무료) |
| 방 확장 | 최대 10칸 |
| 도움말 → 처음부터 다시 하기 | 두 번 누르면 인증서·특전·도감까지 모두 지우고 새로 시작 |

예상 결과 패널에서 직업마다 어디서 쓰러지는지, 몇 골드를 남기는지 바로 볼 수 있습니다.
바꾼 배치는 다음에 입장하는 팀부터 적용됩니다.

## 구현한 기획 (로드맵 1~4단계 + 5단계 일부)

- 전투 규칙: 5초마다 한 팀 입장, 방마다 1초 걷기, 붙잡기·초당 피해, 도난, 체류 보너스
- 시설 6종 (슬라임, 가시 바닥, 거미줄, 해골 병사, 독가스, 오크), 용사 5종 (용사 파티는 영업일 마감에 1회 입장)
- 손님 예보 (3분 = 1영업일, 주 손님 70%), 레벨업, 방 확장, 용사 레벨
- 오프라인 보상, 폐업 후 재개장(환생), 특전 4종, 도감, 배치 저장 슬롯
- 10초마다와 종료할 때 `save.json` 에 저장 (형식 버전과 시각 포함)
- 그래픽은 도형으로 그렸고 사운드는 아직 없습니다

## 구조

```
dungeon_boss/
  main.py            # 게임 루프 (pygbag 대비 async)
  game/
    models.py        # Room, Dungeon, Hero, JSON 데이터 로딩
    simulation.py    # 전투 계산 (pygame 없이 동작)
    economy.py       # 비용, 환생, 오프라인 보상
    state.py         # 한 판의 상태와 규칙 (영업일, 입장, 배치 조작)
    save.py          # JSON 저장과 불러오기
  ui/screen.py       # 그리기와 클릭 처리
  data/              # monsters.json, heroes.json, balance.json (수치 조정은 여기서)
  tools/balance_check.py
  tests/
```

`simulation.plan_run()` 이 입장 순간의 배치로 한 팀의 전 과정을 미리 계산하고,
화면은 그 계획을 시간에 따라 재생합니다. 그래서 예상 결과와 실제 전투가 항상 같습니다.

## 기획서에서 정해지지 않아 정한 것

- **방어막 (마법사·용사 파티)**: "피해 한 번" = 피해를 주는 방 하나. 막힌 방은 피해가 0이라 체류 보너스에 세지 않습니다. 몬스터에게 붙잡히는 시간은 그대로입니다.
- **방 안의 시간**: 가운데까지 0.5초 → 효과 (가시는 즉시, 몬스터·독가스는 붙잡는 시간) → 0.5초 걸어 나감.
- **거미줄**: 바로 다음 방에만 효과가 있습니다.
- **도감**: 100번째 처치에서 한 번 +10%.
- **특전 '단골 손님'**: 살 때마다 +25%씩 더해집니다. 특전 '넓은 개업'은 산 즉시 방 1칸도 늘려 줍니다.
- 기획서 구조에 없던 `game/state.py` 를 더해 영업 진행 규칙을 화면 코드와 분리했습니다.

## 밸런스 검증 결과 (`tools/balance_check.py`)

- 방 4칸, 용사 4종, 체력 2배, 예산 3,000~7,000: 예보 맞춤 배치가 **50~53% 더 벌고**, 최적 배치가 **3가지**로 갈립니다 (기획서의 43~53%와 일치).
- 체력 2.5배에서는 예산 3,000~5,000 에서 차이가 0~1% 로 줄어듭니다 (기획서와 일치).
- 단순한 자동 사장(욕심쟁이 알고리즘)은 첫 환생까지 **35~43분**이 걸렸습니다. 레벨업을 적극적으로 하는 사람은 이보다 빠를 것으로 보이며, 목표인 30분 안팎에 맞추려면 `data/balance.json` 으로 조정하면 됩니다.

## 웹 버전의 구조

claude.ai 페이지는 외부에서 파이썬 엔진(Pyodide)을 내려받을 수 없어서, 웹 버전은 같은 규칙을 JavaScript 로 옮겨 만들었습니다.

- `web/logic.js`: `game/` 의 규칙을 그대로 옮긴 것 (전투 계산, 영업, 환생, 저장 형식)
- `web/ui.js`: `ui/screen.py` 와 같은 화면을 canvas 에 그린다
- `tools/build_web.py`: `data/*.json` 과 두 파일을 넣어 `build/web/index.html` 한 파일을 만든다
- 수치는 PC 버전과 같은 `data/*.json` 을 쓰므로 밸런스는 한곳에서 고치면 된다
- 규칙을 바꾸면 양쪽을 함께 고쳐야 한다. `tests/test_web_logic.py` 가 무작위 배치 400개로 두 버전의 전투 결과를 대조한다 (node 필요)
- 저장은 브라우저의 `localStorage`, 글꼴은 Google Fonts 의 나눔고딕

글꼴: 나눔고딕 (SIL Open Font License 1.1, `assets/fonts/LICENSE.txt`)
