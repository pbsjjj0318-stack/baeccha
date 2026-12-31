# bus-proxy

부산광역시 버스정보시스템(BusanBIMS) 무료 중계 서버 + **배차 출발 전 알림(웹푸시)** — Cloudflare Workers용.

대진여객 배차 앱의 **실시간 버스 위치** 화면이 공공데이터포털 API를 직접 부르면 브라우저에서 막히거나 인증키가 노출되므로, 이 Worker가 대신 호출해서 JSON으로 돌려준다.
같은 Worker가 배차 앱의 **출발 전 알림**(내 회차 출발 N분 전 푸시)도 맡는다(2026-12-27 추가).

## 설정 (인증키는 코드에 없음)

Cloudflare 대시보드에서 이 Worker를 연 뒤:

1. **Settings → Variables and Secrets → Add**
2. 이름: `BUS_API_KEY`
3. 타입: **Secret**
4. 값: 공공데이터포털 일반 인증키 (Encoding 키 기준. Decoding 키도 자동 처리됨)

인증키는 `worker.js` 어디에도 적혀 있지 않고, 실행할 때 `env.BUS_API_KEY`로만 읽는다.

알림 기능은 **대시보드에서 따로 해 줄 것이 없다.** VAPID 키(푸시 서명 키)는 처음 필요할 때 Durable Object(PushStore) 안에서
새로 만들어 보관하므로 저장소에도, 대시보드에도 적지 않는다. 구독 정보·보낸 기록도 같은 DO 에만 있다.
매 1분 실행(Cron Trigger)과 DO 바인딩은 `wrangler.toml` 에 적혀 있어 `npx wrangler deploy` 로 함께 배포된다.

## 허용 노선

`189-1`, `115-1`, `129-1`, `189`, `187`

그 밖의 노선을 요청하면 400 오류를 돌려준다.

## 호출 방법 — 실시간 버스 위치

```
GET https://<워커주소>/?lineno=189
```

응답 예:

```json
{ "lineno": "189", "lineid": "…", "count": 3, "items": [ { "carno": "…", "bstopnm": "…", "gpsy": 35.1, "gpsx": 129.0, "…": "…" } ] }
```

- CORS는 `https://pbsjjj0318-stack.github.io` 에서만 허용한다.
- `GET` / `OPTIONS` 만 받는다.

## 출발 전 알림 API

앱의 `🚌 내 배차` 맨 위 스위치가 아래 경로를 부른다.

| 경로 | 하는 일 |
|---|---|
| `GET /push/public-key` | VAPID 공개키(Base64URL, 65바이트 uncompressed P-256). 구독할 때 `applicationServerKey` 로 쓴다 |
| `POST /push/subscribe` | `{subscription, person, device, lead}` 구독 저장(같은 endpoint 면 덮어쓰기, 최대 10대). `lead` = 출발 몇 분 전(1~60, 기본 5) |
| `POST /push/unsubscribe` | `{endpoint}` 구독 삭제 (앱에서 알림을 끌 때) |
| `POST /push/test` | `{endpoint}` 지금 바로 테스트 알림 한 건 발송 (같은 기기 3초에 한 번) |
| `GET /push/status?endpoint=…` | 그 endpoint 가 등록돼 있는지 (`{subscribed, count}`). 마지막 cron 실행 시각 `cronAt`·횟수 `cronCount` 도 돌려줘 매분 확인이 도는지 볼 수 있다 |
| `POST /push/admin/clear` | 관리자용 구독 정리 — 열쇠 필요(`key` 본문·`?key=`·`X-YY-Key` 헤더, 영양실 열쇠와 같은 SHA-256 해시). `{person}` 을 주면 그 이름 구독만, 없으면 전부 지운다. 열쇠가 없거나 틀리면 401. `/push/pref` 는 건드리지 않는다 |

- 구독 endpoint 는 FCM(`fcm.googleapis.com`)·Mozilla·Apple·WNS 같은 실제 푸시 서비스 주소만 받는다.
- 푸시 페이로드는 RFC 8291(`aes128gcm`)로 암호화하고 RFC 8292(VAPID, ES256)로 서명한다.
- 알림 문구 예: 제목 `🚌 09:56 출발 5분 전`, 본문 `189-1 · 1864호 · 3회차`.
- 대상은 구독에 적힌 이름(`person`, 앱의 '내 이름')의 그 날 회차 중 오전·오후 경계(`BOUNDARY`)까지 앱의 `내 배차`와
  같은 규칙으로 고른 회차뿐이다. 배차 데이터는 `https://pbsjjj0318-stack.github.io/baeccha/data/YYYY-MM-DD.json`.
- `scheduled()`(매 1분, `* * * * *`)가 구독마다 `lead` 분 뒤 시각을 KST 로 계산해 출발 시각과 같은지만 본다.
  같은 회차는 한 번만 보내고(보낸 기록은 DO 에 사흘 보관), 데이터가 없는 날은 조용히 넘어간다.
  푸시 서비스가 404/410 을 주면 그 구독은 지운다.

## 알림 UI 미리보기 (`/alarm-test/`)

라이브 배차 앱(GitHub Pages)에 올리기 전에 알림 화면을 폰에서 시험하는 주소:

```
https://bus-proxy.pbsjjj0318.workers.dev/alarm-test/
```

- v190 앱 파일(`index.html`·`app.css`·`app.js`·`sw.js`)을 `preview_assets.js` 로 묶어 이 경로에서만 내보낸다.
  라이브 Pages(`pbsjjj0318-stack.github.io/baeccha/`)는 건드리지 않는다.
- 데이터·아이콘(`/alarm-test/data/...` 등)은 Pages 에서 그대로 가져온다.
- 이 주소는 Worker 와 같은 origin 이라 `bus-proxy` 의 `/push/*` 를 그대로 부른다.
  폰 크롬으로 열어 `출발 전 알림` 을 켜고 `테스트 알림 보내기` 를 누르면 된다.
- 원본은 워크스페이스 `work/baeccha-alarm-preview/` 에 두고, 고친 뒤 `tests/baeccha_build_preview_assets.py` 로
  `preview_assets.js` 를 다시 만든다.
- 웹 푸시 진단 페이지 `https://bus-proxy.pbsjjj0318.workers.dev/alarm-test/diag.html` (`work/baeccha-alarm-preview/diag.html`):
  알림 권한·서비스워커·PushManager 상태 카드와 ① 권한/SW 준비, ② 즉시 로컬 알림, ③ 서버 푸시 시험 버튼, 진단 로그 복사.
  `sw.js` 의 `push` 핸들러는 수신·성공·실패를 열려 있는 `/alarm-test/` 창에 `postMessage`(
  `dj-push-received`·`dj-show-ok`·`dj-show-err`)로 알린다.

## 영양실 통합 관리 (`/yeongyang/`) — 2026-12-27 추가

아는마음한방병원 영양실 업무용 첫 화면. **식단 사진 올리기**로 시작했고, 앞으로 다른 영양실 관리 기능을
이 아래에 계속 붙인다.

- 주소: `https://bus-proxy.pbsjjj0318.workers.dev/yeongyang/` — 로그인 없이 링크만 열면 된다.
- 화면: 사진을 고르면 최대 1600px·JPG 품질 0.8로 줄여 미리보기 → 「이 사진 올리기」 → Worker 대기열(Durable Object `PushStore`)에 저장.
  「이 사진 올리기」를 누르면 카드 안에 큰 **진행 상태바**가 바로 나타난다 — `사진 준비 중…`(약 10%) → `올리는 중… {pct}%`
  (`XMLHttpRequest` 의 `xhr.upload` `progress` 실제 전송률을 15%→95% 에 매핑, 길이를 모르면 자연스러운 중간값) →
  `저장 마무리 중…`(98%) → 성공하면 초록 막대 `완료! 100%`, 실패·오류·타임아웃은 빨간 막대와 오류 문구로 바꾸고 다시 누를 수 있게 복구한다.
  전송 중에는 버튼을 잠가 중복 클릭을 막는다.
  미리보기 아래 「↻ 돌리기」는 누를 때마다 시계 방향 90°씩 돌리고(4번이면 제자리), 돌린 가로·세로 그대로 캔버스에 다시 그려 올린다.
  휴대폰 사진의 EXIF 방향은 브라우저(`createImageBitmap(..., {imageOrientation:"from-image"})`, 안 되면 `<img>` 자동 보정)가 맞춘 상태로 그린다.
  아래 「최근 올라간 사진」 칸은 그동안 처리된 사진 날짜·시각을 보여 준다.
- **전체 사진 보기** (`/yeongyang/all`) — 드라이브 「식단 사진」 폴더의 사진 전체를 앱 안에서 날짜 최신순 2열 그리드로 보고,
  사진을 누르면 화면 가득 크게 본다(오버레이, 이전/다음). 첫 화면의 「🖼️ 전체 사진 보기」 버튼이 여기로 온다(드라이브로 나가지 않는다).
  목록은 worker 가 공개 폴더의 `embeddedfolderview` HTML(로그인 없음)을 읽어 파싱하고, 그림은 `lh3.googleusercontent.com/d/<id>=w400`(크게 보기 `=w1600`)을 쓴다.
- **사진 삭제** — 크게 보기 아래 「🗑 이 사진 삭제」 → 앱 안 확인 모달(「12월 27일 (일) 사진을 지울까요? / 지우면 드라이브 휴지통으로 옮겨져요.」, 큰 「취소」·빨간 「삭제」) →
  `POST /yeongyang/api/photo/delete` 로 삭제 대기열에 넣는다. 성공하면 목록에서 바로 빼고 다음 사진으로 넘어가며 안내 띠를 띄운다.
  실제 드라이브 이동은 scheduled action 이 드라이브에서 파일을 읽기 전용으로 확인(「식단 사진」 폴더 안·`YYMMDD.jpg`)한 뒤 휴지통(`gog drive delete --force`, `--permanent` 금지)으로만 옮긴다.
  대기열에 있는 id 는 `photo/all` 목록에서 빠지고, 같은 날짜에 새 사진을 올려 fileId 가 달라지면 새 사진은 그대로 보인다.
- 실제 구글 드라이브 「식단 사진」 폴더 업로드는 scheduled action `🍱-영양실-식단-사진-업로드` 가 10분마다 대기열을 보고 맡는다.
  파일 이름은 `YYMMDD.jpg`. 같은 이름이 이미 있으면 새 파일을 올린 뒤 옛 파일을 휴지통으로 옮긴다.
- 코드 구조
  - `yeongyang.js` — 주소 라우팅(`PAGES`), API 표(`API_ROUTES`), DO 저장 동작(`yeongyangStoreAction`, action 이름 `yy_`).
  - `yeongyang_src/` — 화면 소스(`index.html`·`all.html`·`app.css`·`app.js`·`all.js`). 고친 뒤 `python3 tools/build_yeongyang_assets.py` 로
    `yeongyang_assets.js` 를 다시 만들어 커밋한다.
  - 새 화면은 소스 파일을 추가하고 `yeongyang.js` 의 `PAGES` 에 한 줄, 새 API는 `API_ROUTES` 에 한 줄,
    저장이 필요하면 `yeongyangStoreAction` 에 `yy_` 동작을 추가한다.
- API (열쇠가 필요한 것은 `key=` 쿼리 또는 `X-YY-Key` 헤더, 열쇠 원본은 워크스페이스 `work/yeongyang/worker-key.txt`, 코드에는 SHA-256 해시만)

| 경로 | 하는 일 |
|---|---|
| `POST /yeongyang/api/photo/upload` | `{date:"261228", data:<jpeg base64>}` 대기열에 넣기 (열쇠 없음) |
| `GET /yeongyang/api/photo/list?key=…` | 대기 사진 목록 |
| `GET /yeongyang/api/photo/item?id=…&key=…` | 대기 사진 한 장 (base64 포함) |
| `POST /yeongyang/api/photo/done` | `{id, key, fileId?, replaced?, discarded?}` 대기에서 빼기 |
| `GET /yeongyang/api/photo/recent` | 최근 처리된 사진 목록 (열쇠 없음) |
| `GET /yeongyang/api/photo/all` | 드라이브 「식단 사진」 폴더의 사진 전체 목록 `{id, name, date}` 최신순 (열쇠 없음) |
| `POST /yeongyang/api/photo/forget` | `{date, key}` 최근 목록에서 그 날짜 기록 빼기 (열쇠 필요) |
| `POST /yeongyang/api/photo/delete` | `{id, name, date}` 사진 삭제 대기열에 넣기 (열쇠 없음 — 형식 검증 후) |
| `GET /yeongyang/api/photo/deletes?key=…` | 삭제 대기 중인 사진 목록 (열쇠 필요) |
| `POST /yeongyang/api/photo/deletes/done` | `{id, key}` 처리한 삭제 항목을 대기열에서 빼기 (열쇠 필요) |

## 비상연락망 파일 받기 (`/contacts/*`) — 2026-12-31 추가 · 같은 날 비번 게이트 제거

배차 앱 `📞 비상연락망` 탭·`📥 파일 요청` 탭이 부르는 API. **비밀번호 없이** 저장된 비상연락망 `contacts.json` 을
내려받아 그 기기(`localStorage: dj_ct_saved_v1`)에만 저장하고 `📞 비상연락망` 탭에서 바로 본다.

- 연락처 데이터(전화번호)는 **공개 저장소에 두지 않는다** — Durable Object `PushStore`(`ct_data`)에만 저장한다.
- 2026-12-31 낮 병수 님 지시("그냥 비상연락망 들어가면 자기 폰에 다운받게" · "어차피 이 주소 돌린 건 사내에서만 알 거거든")로
  비번 해시·IP 별 실패 횟수 제한(`ct_rl`/`ct_attempt`)은 뺐다. 주소를 아는 사람은 바로 받는다.
- 코드: `contacts.js` (`handleContacts` — API, `contactsStoreAction` — DO 저장 `ct_*` 동작).

| 경로 | 하는 일 |
|---|---|
| `GET /contacts/file` | 비번 없이 200 `{ok:true, data:{…contacts.json…}, meta}`, 저장된 파일이 없으면 503 (POST 도 받음) |
| `POST /contacts/get` | 옛 경로 별칭 — `/contacts/file` 과 똑같이 비번 없이 돌려준다 |
| `GET /contacts/status` | 저장 여부만 `{ok, stored, meta:{updated, members, mainContacts, bytes, savedAt}}` (전화번호 없음) |
| `POST /contacts/store` | `{key, data}` 관리용(영양실 열쇠 `keyOk`). `data` = contacts.json 문자열 또는 객체. 열쇠가 틀리면 401 |

### 「📥 파일 요청」 탭 · 비상연락망 자동 받기 미리보기 (`/contacts-test/`)

라이브 Pages 에 올리기 전에 폰에서 시안을 보는 주소 (2026-12-31 v199 반영 뒤에도 이 경로는 남아 있다):

```
https://bus-proxy.pbsjjj0318.workers.dev/contacts-test/
```

- `📞 비상연락망` 탭에 처음 들어가 저장본이 없으면 `GET /contacts/file` 로 자동으로 받아 `dj_ct_saved_v1` 에 저장하고 목록을 연다. 받지 못하면 안내 + [다시 시도].
- `📥 파일 요청` 탭은 [📥 비상연락망 받기] 버튼 하나(비번 입력 없음). 이미 저장돼 있으면 바로 비상연락망 목록으로 간다.
- 원본은 워크스페이스 `work/baeccha-contacts-req-preview/` 에 두고, 고친 뒤 `python3 tests/baeccha_build_contacts_preview_assets.py` 로 다시 만든다.
- 데이터·아이콘(`/contacts-test/data/...` 등)은 Pages 에서 그대로 가져온다.

## 배포

Cloudflare Workers → **From Git repository** 로 이 저장소를 연결하면 `wrangler.toml` 설정으로 그대로 배포된다.

- Build command: (비움)
- Deploy command: `npx wrangler deploy`

`wrangler.toml` 의 `[triggers] crons = ["* * * * *"]` 와 `[[durable_objects.bindings]]`(PushStore)·
`[[migrations]] new_sqlite_classes` 가 함께 적용된다.
