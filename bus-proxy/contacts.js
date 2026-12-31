// 비상연락망 파일 요청 — /contacts/*
// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-31 병수 님: 동료 기사가 배차 앱의 「📥 파일 요청」 탭에서 비밀번호(4자리)를 넣으면
//   비상연락망 contacts.json 을 내려받아 그 기기(localStorage)에만 저장하고 바로 볼 수 있게 한다.
//   (지난번까지는 카카오톡으로 받은 contacts.json 파일을 폰에서 직접 골라야 했다.)
//
// · 연락처 데이터(전화번호)는 공개 저장소(GitHub)에 두지 않는다. 여기 Durable Object(PushStore)에만 둔다.
// · 비밀번호 원문도 이 파일에 적지 않고 SHA-256 해시만 둔다. (원문은 워크스페이스에만)
// · 무차별 대입(4자리 = 1만 가지)을 막느라 IP 별 실패 횟수를 제한한다 —
//   10분 안에 5번 틀리면 그 IP 는 10분 동안 429 로 막는다. 맞히면 실패 기록을 지운다.
//
// API
//   POST /contacts/store   {key, data}  — 관리용(영양실 열쇠: work/yeongyang/worker-key.txt, /push/admin/clear 와 같은 열쇠).
//                                          data = contacts.json 문자열 또는 객체. 열쇠가 틀리면 401.
//   POST /contacts/get     {pw}         — pw 의 SHA-256 이 해시와 같으면 200 {ok:true, data:{…contacts.json…}}.
//                                          틀리면 403 {ok:false, error:"비밀번호가 맞지 않습니다."}.
//                                          너무 많이 틀리면 429. 저장된 파일이 없으면 503.
//   GET  /contacts/status               — 저장 여부만 {ok, stored, members, mainContacts, updated, savedAt} (전화번호 없음)
//
// 저장: Durable Object PushStore (worker.js) — action 이름은 "ct_" 로 시작하고 아래 contactsStoreAction 이 처리한다.
//   ct_store    {data, meta}  → ct_data(contacts.json 원문 문자열), ct_meta(요약) 저장
//   ct_get_data {}            → {data, meta}
//   ct_meta     {}            → {meta}
//   ct_attempt  {ip, ok, now} → 실패 횟수 제한(ct_rl). 429 면 잠긴 것.
// ─────────────────────────────────────────────────────────────────────────────

import { keyOk } from "./yeongyang.js";

/* 비밀번호의 SHA-256 해시만 둔다 (원문은 저장소 밖에만) */
const CT_PW_SHA256 = "ed946f65d2c785d90e827c5ffd879ce3b49c68d4c88013074176a7e73bc58bcf";

const CT_DATA_KEY = "ct_data";     // contacts.json 원문 문자열
const CT_META_KEY = "ct_meta";     // {updated, members, mainContacts, bytes, savedAt}
const CT_RL_KEY = "ct_rl";         // IP 별 실패 기록
const CT_MAX_BYTES = 200000;       // contacts.json 상한 (지금 18KB 남짓)
const CT_FAIL_MAX = 5;             // 10분 안에 이만큼 틀리면
const CT_FAIL_WINDOW_MS = 10 * 60 * 1000;
const CT_LOCK_MS = 10 * 60 * 1000;

async function ctSha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const b = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, "0");
  return out;
}
function ctSameString(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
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

    if (path === "/contacts/get") {
      const pw = String(body.pw == null ? "" : body.pw).trim();
      const pwOk = pw.length > 0 && pw.length <= 32 && ctSameString(await ctSha256Hex(pw), CT_PW_SHA256);
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const gate = await callStore(env, "ct_attempt", { ip, ok: pwOk, now: Date.now() });
      if (gate.status === 429) {
        const sec = Number(gate.data.retryAfterSec) || 0;
        const min = Math.max(1, Math.ceil(sec / 60));
        return ctJson({ ok: false, error: "비밀번호를 여러 번 틀렸어요. " + min + "분 뒤에 다시 시도해 주세요.", retryAfterSec: sec }, 429, headers);
      }
      if (!pwOk) return ctJson({ ok: false, error: "비밀번호가 맞지 않습니다." }, 403, headers);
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
  if (action === "ct_attempt") {
    const now = Number(body.now) || Date.now();
    const ip = String(body.ip || "unknown").slice(0, 64);
    const rl = (await st.get(CT_RL_KEY)) || {};
    for (const k of Object.keys(rl)) {
      const r = rl[k] || {};
      const until = Number(r.until) || 0;
      if (now - (Number(r.at) || 0) > CT_FAIL_WINDOW_MS && until <= now) delete rl[k];
    }
    const rec = rl[ip] || { fail: 0, at: 0, until: 0 };
    if (rec.until && now < rec.until) {
      return jsonRes({ ok: false, locked: true, retryAfterSec: Math.ceil((rec.until - now) / 1000) }, 429);
    }
    if (rec.until && now >= rec.until) { rec.fail = 0; rec.until = 0; }
    if (body.ok) {
      if (rl[ip]) { delete rl[ip]; await st.put(CT_RL_KEY, rl); }
      return jsonRes({ ok: true, locked: false, remaining: CT_FAIL_MAX });
    }
    if (now - (Number(rec.at) || 0) > CT_FAIL_WINDOW_MS) rec.fail = 0;
    rec.fail = (Number(rec.fail) || 0) + 1;
    rec.at = now;
    if (rec.fail >= CT_FAIL_MAX) {
      rec.until = now + CT_LOCK_MS;
      rec.fail = 0;
      rl[ip] = rec;
      await st.put(CT_RL_KEY, rl);
      return jsonRes({ ok: false, locked: true, retryAfterSec: Math.ceil(CT_LOCK_MS / 1000) }, 429);
    }
    rl[ip] = rec;
    await st.put(CT_RL_KEY, rl);
    return jsonRes({ ok: false, locked: false, remaining: CT_FAIL_MAX - rec.fail, until: 0 });
  }
  return jsonRes({ error: "unknown action" }, 404);
}
