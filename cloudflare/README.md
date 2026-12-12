# 정시 업데이트 (Cloudflare Worker)

GitHub의 예약 실행은 몇 시간씩 늦게 돌 때가 많습니다. 그래서 Cloudflare Worker가 매일 **한국시간 04:00 · 16:00 정각**에
GitHub의 `Update highlights` 작업을 직접 실행합니다. `.github/workflows/update.yml`의 예약(04:10 · 16:10)은 예비용이라,
Worker가 이미 돌린 회차면 아무것도 하지 않고 끝납니다. Worker가 멈춰도 업데이트는 예비 예약으로 계속됩니다(늦게 돌 뿐).

## 1. GitHub 토큰 만들기

1. GitHub 오른쪽 위 프로필 → **Settings** → 왼쪽 맨 아래 **Developer settings**
2. **Personal access tokens → Fine-grained tokens → Generate new token**
3. 입력
   - Token name: `tennis-highlights-trigger`
   - Expiration: 가장 긴 기간 (만료되면 이 과정을 다시 해서 4번의 Secret 값만 바꾸면 됩니다)
   - Repository access: **Only select repositories** → `tennis-highlights`
   - Permissions: **Actions** → **Read and write** (다른 권한은 그대로)
4. **Generate token** → 나온 토큰(`github_pat_...`)을 복사 (이 화면을 닫으면 다시 볼 수 없음)

## 2. Worker 만들기

1. Cloudflare 대시보드 → **Workers & Pages** → **Create** → Worker 만들기(**Hello World** 템플릿)
2. 이름: `tennis-update` → **Deploy**
3. **Edit code** → 기존 코드를 모두 지우고 `cloudflare/trigger-update.js` 내용을 붙여 넣기 → **Deploy**

## 3. 실행 시각 (Cron Triggers)

Worker → **Settings** → **Trigger Events**(또는 Triggers) → **Add → Cron Triggers** 에서 두 개 추가
(Cloudflare는 UTC 기준이라 한국시간보다 9시간 빠르게 적습니다)

| 한국시간 | 입력할 값 |
| --- | --- |
| 04:00 | `0 19 * * *` |
| 16:00 | `0 7 * * *` |

## 4. 토큰 넣기 (Secret)

Worker → **Settings** → **Variables and Secrets** → **Add**
- Type: **Secret**
- Variable name: `GITHUB_TOKEN`
- Value: 1번에서 복사한 토큰 → **Deploy**(또는 Save)

## 확인

다음 04:00 또는 16:00 뒤에 GitHub 저장소 → **Actions** → `Update highlights` 목록에 `workflow_dispatch`로 시작된
실행이 정각 무렵에 생기면 성공입니다. Worker → **Logs**(또는 Observability)에서 `update started`가 보이면 Worker 쪽도 정상입니다.
