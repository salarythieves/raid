# 월급도둑 레이드 일정

와우 포에버(한국) 레이드 일정을 달력에서 보고 캐릭터로 참석을 신청하는 사이트입니다.

```
site/      GitHub Pages로 올라가는 화면
  rules.js   레이드 종류, 기본 인원, 직업과 특성 (화면과 서버가 함께 씀)
  buffs.js   버프와 디버프 목록, 아이콘, 적용 범위, 줄 수 있는 직업
  config.js  길드 이름, 길드원 추천 목록 주소
worker/    일정과 신청을 저장하고 전투정보실을 조회하는 서버 (Cloudflare Worker)
.github/workflows/deploy.yml   main에 올리면 서버와 화면을 함께 배포
```

## 처음 배포하기

1. 저장소 Settings > Pages에서 Source를 **GitHub Actions**로 바꿉니다.
2. [Cloudflare](https://dash.cloudflare.com)에 가입하고 Workers 메뉴를 한 번 열어 workers.dev 주소를 만듭니다.
3. Cloudflare의 API Tokens에서 **Edit Cloudflare Workers** 템플릿으로 토큰을 만듭니다.
4. 저장소 Settings > Secrets and variables > Actions에 아래 비밀값을 넣습니다.

| 비밀값 | 내용 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 3번에서 만든 토큰 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 계정 ID |
| `BLIZZARD_CLIENT_ID` | 길드 현황판에 쓰는 것과 같은 값 |
| `BLIZZARD_CLIENT_SECRET` | 길드 현황판에 쓰는 것과 같은 값 |
| `ADMIN_PASSWORD` | 일정을 만들 운영진이 함께 쓸 암호. 길게 정하세요. |

5. Actions > 배포 > Run workflow를 누릅니다. 서버 주소는 화면에 자동으로 들어갑니다.

Cloudflare 토큰이 없으면 체험 모드로 배포됩니다. 이때 일정은 각자의 브라우저에만 저장됩니다.

## 동작 방식

- 일정을 만들고 고치는 일은 운영진 암호가 있어야 합니다. 신청은 누구나 할 수 있습니다.
- 신청은 신청한 브라우저에서만 바꾸거나 취소할 수 있습니다. 다른 기기에서 바꾸려면 운영진에게 부탁해야 합니다.
- 역할별로 먼저 신청한 순서대로 자리가 차고, 넘치면 대기가 됩니다. 취소가 생기면 대기 1번이 자동으로 올라옵니다.
- 특성을 여러 개 고른 신청은 흐리게 표시되고 전체 인원에만 들어갑니다. 운영진이 하나를 확정하면 그 역할의 맨 뒤 순서로 들어가고, 자리가 없으면 대기가 됩니다.
- 전체 인원은 자리를 얻은 사람과 미확정 신청을 더한 수입니다. 역할 대기자는 세지 않습니다.
- 끝난 지 60일이 지난 일정은 화면에 나오지 않습니다.
- 일정에 구하는 특성과 인원을 표시할 수 있습니다. 그 특성이 자리를 얻으면 남은 인원이 줄고, 다 차면 "모집 완료"로 바뀝니다.
- 일정을 복사하거나 매주 반복으로 한꺼번에 만들 수 있습니다(최대 12번). 만든 뒤에는 서로 따로 고칩니다.
- 신청할 때 지각, 조퇴, 불참을 고를 수 있습니다. 불참은 자리를 차지하지 않고, 다시 참석으로 바꾸면 맨 뒤 순서가 됩니다.
- 버프·디버프 현황은 자리를 얻은 사람과 미확정 신청의 직업, 특성으로 계산합니다. 파티 편성이 없으므로 파티 버프는 있는지만 표시합니다.
- 캐릭터 본인 확인은 하지 않습니다.

## 고쳐서 시험하기

`worker/.dev.vars`에 비밀값과 `ALLOWED_ORIGINS=http://127.0.0.1:8099`를 적고 `cd worker && npm install && npm run dev`로 서버를 켭니다.
`ADMIN_PASSWORD=test`일 때 `npm test`로 서버 규칙을 확인합니다.

이 사이트는 팬이 만든 페이지이며 Blizzard Entertainment와 관련이 없습니다.
