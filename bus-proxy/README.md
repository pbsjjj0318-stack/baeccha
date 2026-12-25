# bus-proxy

부산광역시 버스정보시스템(BusanBIMS) 무료 중계 서버 — Cloudflare Workers용.

대진여객 배차 앱의 **실시간 버스 위치** 화면이 공공데이터포털 API를 직접 부르면 브라우저에서 막히거나 인증키가 노출되므로, 이 Worker가 대신 호출해서 JSON으로 돌려준다.

## 설정 (인증키는 코드에 없음)

Cloudflare 대시보드에서 이 Worker를 연 뒤:

1. **Settings → Variables and Secrets → Add**
2. 이름: `BUS_API_KEY`
3. 타입: **Secret**
4. 값: 공공데이터포털 일반 인증키 (Encoding 키 기준. Decoding 키도 자동 처리됨)

인증키는 `worker.js` 어디에도 적혀 있지 않고, 실행할 때 `env.BUS_API_KEY`로만 읽는다.

## 허용 노선

`189-1`, `115-1`, `129-1`, `189`, `187`

그 밖의 노선을 요청하면 400 오류를 돌려준다.

## 호출 방법

```
GET https://<워커주소>/?lineno=189
```

응답 예:

```json
{ "lineno": "189", "lineid": "…", "count": 3, "items": [ { "carno": "…", "bstopnm": "…", "gpsy": 35.1, "gpsx": 129.0, "…": "…" } ] }
```

- CORS는 `https://pbsjjj0318-stack.github.io` 에서만 허용한다.
- `GET` / `OPTIONS` 만 받는다.

## 배포

Cloudflare Workers → **From Git repository** 로 이 저장소를 연결하면 `wrangler.toml` 설정으로 그대로 배포된다.

- Build command: (비움)
- Deploy command: `npx wrangler deploy`
