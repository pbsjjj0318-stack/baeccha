// 비상연락망 파일 받기 — /contacts/*
// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-31 오전 병수 님: 배차 앱 「📥 파일 요청」 탭에서 비밀번호(4자리)를 넣으면
//   비상연락망 contacts.json 을 내려받아 그 기기(localStorage)에만 저장하고 바로 볼 수 있게 했다.
// 2026-12-31 낮 병수 님 지시로 비밀번호 게이트를 없앴다:
//   "기본을 빼도 될 것 같아. 그냥 비상연락망 들어가면 자기 폰에 다운받게 해 주면 될 것 같아.
//    공개 저장소가 아니라 가지고." · "어차피 이거 주소 돌린 건 우리 사내에서만 알 거거든."
//   → 링크 주소를 아는 사람(사내 기사님)은 누구나 바로 받는다. 비번 해시·실패 횟수 제한은 뺐다.
//
// · 연락처 데이터(전화번호)는 공개 저장소(GitHub)에 두지 않는다. 여기 Durable Object(PushStore)에만 둔다.
// · 앱에서 부르는 곳: 📞 비상연락망 탭에 처음 들어가 저장된 파일이 없으면 자동으로 GET /contacts/file,
//   📥 파일 요청 탭의 [비상연락망 받기] 버튼도 같은 경로.
//
// API
//   GET  /contacts/file    — 비번 없이 200 {ok:true, data:{…contacts.json…}, meta:{updated, members, mainContacts, bytes, savedAt}}.
//                            저장된 파일이 없으면 503. (POST 도 받는다)
//   POST /contacts/get     — 옛 경로 별칭. 비번을 보지 않고 /contacts/file 과 똑같이 돌려준다. (예전 미리보기 캐시 호환)
//   GET  /contacts/status  — 저장 여부만 {ok:true, stored, meta} (전화번호 없음)
//   POST /contacts/store   {key, data} — 관리용(영양실 열쇠: work/yeongyang/worker-key.txt, /push/admin/clear 와 같은 열쇠).
//                            data = contacts.json 문자열 또는 객체. 열쇠가 틀리면 401.
//
// 저장: Durable Object PushStore (worker.js) — action 이름은 "ct_" 로 시작하고 아래 contactsStoreAction 이 처리한다.
//   ct_store    {data, meta}  → ct_data(contacts.json 원문 문자열), ct_meta(요약) 저장
//   ct_get_data {}            → {data, meta}
//   ct_meta     {}            → {meta}
//   (옛 ct_rl 실패 기록·ct_attempt 동작은 비번 게이트와 함께 없앴다. DO에 남은 ct_rl 값은 쓰지 않는다.)
// ─────────────────────────────────────────────────────────────────────────────

import { keyOk } from "./yeongyang.js";

const CT_DATA_KEY = "ct_data";     // contacts.json 원문 문자열
const CT_META_KEY = "ct_meta";     // {updated, members, mainContacts, bytes, savedAt}
const CT_MAX_BYTES = 200000;       // contacts.json 상한 (지금 18KB 남짓)

function ctJson(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers });
}
function ctHeaders(request, url) {
  const origin = request.headers.get("Origin") || "";
  const allow = origin === url.origin
    ? origin
    : (origin === "https://pbsjjj0318-stack.github.io" ? origin : "https://pbsjjj0318-stack.github.io");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  };
}

/* contacts.json(문자열 또는 객체)을 검사해서 { raw, meta } 로 만든다. 형식이 아니면 null */
function ctParseDoc(data) {
  let raw, doc;
  if (typeof data === "string") {
    raw = data;
    try { doc = JSON.parse(raw); } catch (e) { return null; }
  } else if (data && typeof data === "object") {
    doc = data;
    raw = JSON.stringify(data);
  } else return null;
  if (!doc || typeof doc !== "object") return null;
  const members = Array.isArray(doc.members) ? doc.members : null;
  const mains = Array.isArray(doc.mainContacts) ? doc.mainContacts : null;
  if (!members && !mains) return null;
  return {
    raw,
    meta: {
      updated: String(doc.updated || ""),
      members: members ? members.length : 0,
      mainContacts: mains ? mains.length : 0,
      bytes: raw.length,
    },
  };
}

/* 저장된 contacts.json 을 그대로 돌려준다 (비번 없음) */
async function ctSendFile(env, headers, callStore) {
  const r = await callStore(env, "ct_get_data", {});
  const raw = r.data && typeof r.data.data === "string" ? r.data.data : "";
  if (r.status !== 200 || !raw) {
    return ctJson({ ok: false, error: "아직 등록된 비상연락망 파일이 없어요. 잠시 뒤 다시 시도해 주세요." }, 503, headers);
  }
  let doc = null;
  try { doc = JSON.parse(raw); } catch (e) { doc = null; }
  if (!doc) return ctJson({ ok: false, error: "저장된 파일을 읽지 못했어요." }, 500, headers);
  return ctJson({ ok: true, data: doc, meta: r.data.meta || {} }, 200, headers);
}

/* ── /contacts/* 처리기 (worker.js fetch 에서 부른다) ── */
export async function handleContacts(request, env, url, callStore) {
  const headers = ctHeaders(request, url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const path = url.pathname.replace(/\/+$/, "");

  try {
    if (path === "/contacts/status") {
      if (request.method !== "GET") return ctJson({ ok: false, error: "GET only" }, 405, headers);
      const r = await callStore(env, "ct_meta", {});
      const meta = r.data.meta || null;
      return ctJson({ ok: true, stored: !!meta, meta: meta || null }, 200, headers);
    }

    /* 비번 없이 내려받기 — GET(또는 POST) /contacts/file, 옛 경로 POST /contacts/get */
    if (path === "/contacts/file" || path === "/contacts/get") {
      if (request.method !== "GET" && request.method !== "POST") {
        return ctJson({ ok: false, error: "GET only" }, 405, headers);
      }
      return ctSendFile(env, headers, callStore);
    }

    if (path !== "/contacts/store") return ctJson({ ok: false, error: "알 수 없는 경로입니다." }, 404, headers);
    if (request.method !== "POST") return ctJson({ ok: false, error: "POST only" }, 405, headers);
    let body = null;
    try { body = await request.json(); } catch (e) { body = null; }
    if (!body || typeof body !== "object") {
      return ctJson({ ok: false, error: "JSON 본문이 필요합니다." }, 400, headers);
    }

    if (path === "/contacts/store") {
      /* 관리용 — 영양실 열쇠(keyOk, /push/admin/clear 와 같은 열쇠) */
      if (!(await keyOk(url, request, body.key))) {
        return ctJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401, headers);
      }
      const parsed = ctParseDoc(body.data);
      if (!parsed) return ctJson({ ok: false, error: "contacts.json 형식이 아닙니다." }, 400, headers);
      if (parsed.raw.length > CT_MAX_BYTES) return ctJson({ ok: false, error: "파일이 너무 큽니다." }, 413, headers);
      const meta = Object.assign({}, parsed.meta, { savedAt: Date.now() });
      const r = await callStore(env, "ct_store", { data: parsed.raw, meta });
      if (r.status !== 200) return ctJson({ ok: false, error: "저장하지 못했어요." }, 500, headers);
      return ctJson({ ok: true, meta }, 200, headers);
    }

    return ctJson({ ok: false, error: "알 수 없는 경로입니다." }, 404, headers);
  } catch (e) {
    return ctJson({ ok: false, error: String((e && e.message) || e) }, 500, headers);
  }
}

/* ── Durable Object(PushStore) 저장 동작 — action 이름은 "ct_" 로 시작 ── */
export async function contactsStoreAction(action, body, st, jsonRes) {
  if (typeof action !== "string" || action.slice(0, 3) !== "ct_") return null;

  if (action === "ct_store") {
    const data = typeof body.data === "string" ? body.data : "";
    if (!data || data.length > CT_MAX_BYTES) return jsonRes({ ok: false, error: "data 없음" }, 400);
    const meta = body.meta && typeof body.meta === "object" ? body.meta : {};
    await st.put(CT_DATA_KEY, data);
    await st.put(CT_META_KEY, meta);
    return jsonRes({ ok: true, bytes: data.length, meta });
  }
  if (action === "ct_get_data") {
    const data = (await st.get(CT_DATA_KEY)) || "";
    const meta = (await st.get(CT_META_KEY)) || null;
    if (!data) return jsonRes({ ok: false, error: "저장된 파일 없음" }, 404);
    return jsonRes({ ok: true, data, meta });
  }
  if (action === "ct_meta") {
    const meta = (await st.get(CT_META_KEY)) || null;
    return jsonRes({ ok: true, meta });
  }
  return jsonRes({ error: "unknown action" }, 404);
}
