# Tennis Highlights

테니스 공식 유튜브 채널의 하이라이트를 **대회별 · 선수별**로 모아 보는 정적 사이트입니다.
GitHub Actions가 매일 **한국시간 04:00, 16:00**에 새 영상을 모으고 분류해 `docs/data/`에 커밋하면, GitHub Pages가 `docs/` 폴더를 그대로 사이트로 보여 줍니다.
정각 실행은 Cloudflare Worker가 맡고(`cloudflare/README.md`), GitHub 자체 예약은 예비용입니다.

- 수집 범위: 2022-01-01 이후 올라온 영상. 그중 2분 미만 영상과 2012년 이전 경기(제목의 연도 기준) 영상은 뺍니다.

- 사이트: https://blueblue1244.github.io/tennis-highlights/
- 수집 채널: Tennis TV, WTA, Australian Open, Roland-Garros, Wimbledon, US Open, tvN SPORTS, ENA SPORTS (`config/channels.json`)

## 화면

| 기능 | 설명 |
| --- | --- |
| 새 영상 | **최신** 탭 맨 위에 지난번 방문 뒤 들어온 영상(첫 방문은 최근 24시간)을 모아 보여 주고 "여기까지 새 영상이에요" 줄로 구분. 카드에 `새 영상` 표시. 그 아래는 날짜별(오늘 · 어제 · 12월 9일(화) …) |
| 카드 리본 | 대회 · 연도 · 라운드(결승 · 준결승 · 8강 …) · 선수 · 올린 때(오늘 08:40 · 어제 23:10 · 날짜, KST), 코트 색(하드 파랑 / 클레이 주황 / 잔디 초록), 채널명, 풀매치 표시. 랭킹 1~5위 선수는 이름 앞에 `3위` 표시 |
| 썸네일 | 휴대폰에서는 유튜브 앱으로, 컴퓨터에서는 새 탭에서 유튜브. **영상 바로 보기**를 켜면 썸네일을 누를 때 이 페이지에서 재생(카드의 `닫기`로 멈춤) |
| 카드 아래 | 유튜브 제목, 이 영상 공유(받은 사람은 `#latest?v=영상ID`로 그 영상부터 봄), YouTube 앱으로 보기 (Android: intent, iOS: youtube://, 앱이 없으면 웹으로) |
| 업데이트 표시 | 상단 칩에 마지막 업데이트 때와 새 영상 수(14시간 넘게 업데이트가 없으면 `업데이트 늦어짐`). 누르면 업데이트 내역 창. 영상을 누르면 페이지의 그 카드로 이동 |
| 찾기 | 휴대폰에서는 탭 옆 **찾기** 버튼으로 엶(적용 중인 조건 수 표시). [대회명] (예: `윔블던 2025`, `Rome`, `1000`) · [선수명] (예: `Sinner`, `알카라스`, `Sinner vs Alcaraz`) · 투어 · 종류 · 채널 · 풀매치만. 철자가 틀린 선수 이름은 비슷한 이름을 제안 |
| 대회별 | 그랜드슬램 → ATP 마스터스 1000 → WTA 1000 → ATP 500 → WTA 500 → 파이널스 → 팀 대회 → 250 순. 대회를 열면 최근 연도부터(연도 선택 가능), 라운드(결승 → 준결승 …)별 제목과 함께 48개씩 |
| 선수별 | 이름 칩을 누르면 그 선수의 영상만(연도별), 두 명을 고르면 맞대결 영상만. 한 명을 고르면 맞대결 상대 목록이 바로 열림 |
| 인기순 | 조회수 순, 기본은 최근 1주. 같은 경기 묶음은 가장 많이 본 영상이 대표이자 순서 기준. 최근 1주 · 1개월 · 1년 · 전체(올라온 날 기준) |
| 조회수 | 썸네일 오른쪽 아래, 영상 길이 옆 (매 실행 갱신, 유효숫자 3자리) |
| 의견 보내기 | 페이지 맨 아래 버튼. 운영자의 Google 설문지로 전송 |
| 빠른 첫 화면 | `docs/data/latest.json`(최신 300개, 약 110 KB)을 먼저 그리고, 전체 `videos.json`은 뒤에서 받음 |

## 처음 설정 (한 번만)

1. **API 키 등록**: 저장소 → Settings → Secrets and variables → Actions → New repository secret
   이름 `YOUTUBE_API_KEY`, 값에 YouTube Data API v3 키.
2. **Pages 켜기**: Settings → Pages → Source `Deploy from a branch` → Branch `main`, 폴더 `/docs` → Save.
3. **첫 수집 실행**: Actions → `Update highlights` → Run workflow.
   첫 실행은 채널마다 2022-01-01까지 거슬러 올라가 모으므로 10~20분쯤 걸립니다. 이후에는 하루 두 번 자동으로 새 영상만 가져옵니다.
   (`scripts/sync.py`의 `SINCE`를 더 이른 날짜로 바꾸면 다음 실행에서 모든 채널을 그 날짜까지 한 번 다시 훑습니다.)
4. **정시 실행 (선택)**: `cloudflare/README.md` 순서대로 Cloudflare Worker를 만들면 04:00 · 16:00 정각에 실행됩니다.

API 키가 없거나 할당량이 바닥나면 RSS(채널별 최근 15개)로 대신 수집하고, 업데이트 내역에 경고를 남깁니다.

## 분류 규칙 고치기

모든 규칙은 `config/` 안의 JSON 파일입니다. 고친 뒤 커밋하면 다음 실행부터 **저장된 전체 영상에 다시 적용**됩니다(API를 다시 부르지 않음).

| 파일 | 내용 |
| --- | --- |
| `config/filters.json` | 제외 단어(Training, Press Conference, Interview, Practice, Hot Shot, Behind the Scenes, Draw, 시상식 …), tvN · ENA용 테니스 판별 단어, 풀매치 · 하이라이트 · Top Plays 판별 단어 |
| `config/tournaments.json` | 대회 이름 · 별칭(영문/한글) · 등급(ATP/WTA 각각) · 코트 · 대진 크기 |
| `config/players.json` | 선수 한글 이름 · 다른 표기. 잘못 학습된 이름은 `"ignore": ["이름"]`에 추가 |
| `config/channels.json` | 수집 채널 |

`data/report.json`에는 매 실행마다 채널별 통과/제외 수, 자동으로 배운 선수 이름, 대회를 못 찾은 영상, 제외된 'vs' 제목 샘플이 남아 규칙을 다듬을 때 참고할 수 있습니다.

## 로컬에서 실행

```bash
python -m unittest discover -s tests       # 분류 테스트
python scripts/sync.py --rss               # API 키 없이 최근 영상만
python scripts/sync.py --no-fetch          # 저장된 영상 다시 분류
python -m http.server 8000 -d docs         # http://localhost:8000
```

API 키로 로컬 실행하려면 저장소 루트에 `.env` 파일(git에 올라가지 않음)을 만들고 `YOUTUBE_API_KEY=키` 한 줄을 넣습니다.

## 구조

```
config/                 분류 규칙 (JSON)
scripts/sync.py         수집 → 분류 → docs/data/*.json 작성
scripts/sources.py      YouTube Data API(UULF 재생목록 = 쇼츠 제외), RSS, ESPN 랭킹
scripts/classify.py     제목 → 대회 · 라운드 · 선수 · 단복식 · 풀매치/Top Plays
data/raw/               채널별 원본 제목 캐시 (규칙 변경 시 재분류용)
data/views.json         영상별 조회수 (API가 실패하면 이 값을 그대로 씀)
docs/                   사이트 (index.html, styles.css, app.js, data/)
.github/workflows/      하루 두 번 자동 실행 (예비 예약 포함)
cloudflare/             04:00 · 16:00 정각에 위 작업을 실행하는 Worker
```
