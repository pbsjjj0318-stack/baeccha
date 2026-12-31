// 부산광역시 버스정보시스템(BusanBIMS) 무료 중계 서버 + 배차 출발 5분 전 웹푸시 — Cloudflare Workers용
// 환경변수(Secret): BUS_API_KEY = 공공데이터포털 일반 인증키(Encoding 또는 Decoding)
// 허용 노선: 189-1, 115-1, 129-1, 189, 187
//
// ── 출발 5분 전 알림(2026-12-27) ──────────────────────────────────────────────
// - Cron Trigger(매 1분, wrangler.toml 의 [triggers])가 scheduled() 를 부른다.
// - 구독 정보·VAPID 키·보낸 기록은 Durable Object(PushStore)에만 저장한다.
//   VAPID 개인키는 처음 필요할 때 DO 안에서 새로 만들어 보관하며 저장소(코드)에는 적지 않는다.
// - 알림 대상은 구독할 때 적어 둔 이름(앱의 '내 이름', 기본 박병수)의 그 날 회차 중
//   출발 5분 전 시각이 지금 분과 같은 것만. 배차 데이터는 GitHub Pages 의 data/YYYY-MM-DD.json.
// - 앱(https://pbsjjj0318-stack.github.io)에서만 CORS 를 허용한다.
// - /alarm-test/ = 알림 UI 미리보기(라이브 Pages 에는 올리지 않는다). v190 앱 파일을 여기서만 내보낸다.

import { PREVIEW_INDEX, PREVIEW_CSS, PREVIEW_JS, PREVIEW_SW, PREVIEW_INTENT, PREVIEW_DIAG } from "./preview_assets.js";
// 미리보기(파일 요청 탭 시안, 2026-12-31) — /contacts-test/ 에서만 내보낸다. 라이브 Pages 는 건드리지 않는다.
import { CREQ_INDEX, CREQ_CSS, CREQ_JS, CREQ_SW } from "./contacts_preview_assets.js";
// 영양실 통합 관리(2026-12-27) — /yeongyang/ 화면과 API. 자세한 것은 yeongyang.js 맨 위 주석.
import { YEONGYANG_PREFIX, handleYeongyang, yeongyangStoreAction, keyOk } from "./yeongyang.js";
// 비상연락망 파일 요청(2026-12-31) — /contacts/* API 와 DO 저장(ct_ 동작). 자세한 것은 contacts.js 맨 위 주석.
import { handleContacts, contactsStoreAction } from "./contacts.js";

const PREVIEW_PREFIX = "/alarm-test/";
const CREQ_PREFIX = "/contacts-test/";   // 「📥 파일 요청」 탭 미리보기(라이브 반영 전 확인용)

const ALLOWED_ORIGINS = new Set([
  "https://pbsjjj0318-stack.github.io",
]);

const ALLOWED_ROUTES = new Set(["189-1", "115-1", "129-1", "189", "187"]);
const ROUTE_ID_CACHE = new Map();

/* ── 배차 데이터·계산 (앱 app.js 의 resolveDay·tripList·boundaryOf·norm 를 그대로 옮긴 것) ── */
const DATA_BASE = "https://pbsjjj0318-stack.github.io/baeccha/";
const BOUNDARY = { "189-1": 3, "115-1": 2, "129-1": 2, "189": 3, "187": 3 };
const KST_OFFSET_MS = 9 * 3600 * 1000;
const VAPID_SUB = "https://pbsjjj0318-stack.github.io/baeccha/";
const DEFAULT_PERSON = "박병수";
const LEAD_MIN = 1, LEAD_MAX = 60, LEAD_DEFAULT = 5;   // 출발 몇 분 전에 알릴지 — 1분 단위 1~60분
function normLead(v) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return LEAD_DEFAULT;
  if (n < LEAD_MIN) return LEAD_MIN;
  if (n > LEAD_MAX) return LEAD_MAX;
  return n;
}

/* 웹푸시 구독 엔드포인트로 허용하는 푸시 서비스(SSRF 방지) */
const PUSH_ENDPOINT_HOSTS = [
  "fcm.googleapis.com",               // Chrome/Android (현재)
  "android.googleapis.com",           // 옛 Chrome
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "notify.windows.com",               // Edge/WNS (*.notify.windows.com)
];
function isAllowedPushEndpoint(ep) {
  try {
    const u = new URL(String(ep || ""));
    if (u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return PUSH_ENDPOINT_HOSTS.some((d) => h === d || h.endsWith("." + d));
  } catch (e) {
    return false;
  }
}

function norm(s) {
  return String(s == null ? "" : s).replace(/[\s?？]/g, "");
}

function boundaryOf(route, v) {
  const b = BOUNDARY[route];
  if (!b) return 0;
  if ((route === "189" || route === "187") && v && v.trips && v.trips.length) {
    return Math.max(1, v.trips.length - 3);
  }
  return b;
}

function tripList(v, shift, route) {
  const b = boundaryOf(route, v);
  const trips = v.trips || [];
  if (!b) return trips.slice();
  return trips.filter((t) => (shift === "am" ? t.no <= b : t.no > b));
}

/* 그 날 그 사람의 회차 목록(오전·오후 경계 적용). 앱 내 배차 카드와 같은 규칙. */
function resolveTrips(d, person) {
  const p = norm(person);
  const out = [];
  if (!d || !Array.isArray(d.routes) || !p) return out;
  for (const r of d.routes) {
    for (const v of r.vehicles || []) {
      if (v.am_driver && norm(v.am_driver) === p) {
        for (const t of tripList(v, "am", r.route)) {
          out.push({ route: r.route, vehicle: v.vehicle, vno: v.no, shift: "am", no: t.no, depart: t.depart || "" });
        }
      }
      if (v.pm_driver && norm(v.pm_driver) === p) {
        for (const t of tripList(v, "pm", r.route)) {
          out.push({ route: r.route, vehicle: v.vehicle, vno: v.no, shift: "pm", no: t.no, depart: t.depart || "" });
        }
      }
    }
  }
  return out;
}

/* KST 기준 날짜(YYYY-MM-DD)와 시각(HH:MM) */
function kstParts(ms) {
  const iso = new Date(ms + KST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), hhmm: iso.slice(11, 16) };
}

async function fetchDayData(date) {
  try {
    const res = await fetch(DATA_BASE + "data/" + date + ".json", {
      cf: { cacheEverything: true, cacheTtl: 300 },
    });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

/* ── 바이트 도우미 ── */
function b64url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(str) {
  const s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = s.length % 4 ? s + "===".slice(0, 4 - (s.length % 4)) : s;
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function utf8(s) {
  return new TextEncoder().encode(s);
}
function concatBytes() {
  let len = 0;
  for (let i = 0; i < arguments.length; i++) len += arguments[i].length;
  const out = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < arguments.length; i++) {
    out.set(arguments[i], p);
    p += arguments[i].length;
  }
  return out;
}
function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/* ── HKDF-SHA256 (RFC 5869) ── */
async function hmacKey(raw) {
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function hkdf(salt, ikm, info, len) {
  const prk = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(salt), ikm));
  const key = await hmacKey(prk);
  const out = new Uint8Array(len);
  let prev = new Uint8Array(0);
  let pos = 0;
  let counter = 1;
  while (pos < len) {
    const t = new Uint8Array(await crypto.subtle.sign("HMAC", key, concatBytes(prev, info, new Uint8Array([counter++]))));
    out.set(t.subarray(0, Math.min(t.length, len - pos)), pos);
    pos += t.length;
    prev = t;
  }
  return out;
}

/* ── Web Push 페이로드 암호화 (RFC 8291 / aes128gcm) ── */
async function encryptPayload(sub, plaintext, opts) {
  opts = opts || {};
  const uaPublic = typeof sub.keys.p256dh === "string" ? fromB64url(sub.keys.p256dh) : sub.keys.p256dh;
  const authSecret = typeof sub.keys.auth === "string" ? fromB64url(sub.keys.auth) : sub.keys.auth;

  let asPrivate = opts.asPrivateKey;
  let asPublic = opts.asPublic;
  if (!asPrivate || !asPublic) {
    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    asPrivate = kp.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));

  // key_info = "WebPush: info" || 0x00 || ua_public || as_public
  const keyInfo = concatBytes(utf8("WebPush: info"), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\x00"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\x00"), 12);

  const msg = concatBytes(typeof plaintext === "string" ? utf8(plaintext) : plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, msg));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concatBytes(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

/* ── VAPID (RFC 8292) ES256 JWT ── */
function derToP1363(sig) {
  // 일부 런타임은 ECDSA 서명을 DER 로 돌려준다. JWT(ES256)는 r||s(64바이트)를 쓴다.
  if (sig.length === 64 || sig[0] !== 0x30) return sig;
  let off = 2;
  if (sig[1] & 0x80) off += sig[1] & 0x7f;
  const out = new Uint8Array(64);
  let p = 0;
  for (let i = 0; i < 2; i++) {
    const len = sig[off + 1];
    let start = off + 2;
    let l = len;
    while (l > 32) { start++; l--; }   // 앞의 0x00 패딩 제거
    out.set(sig.subarray(start, start + l), i === 0 ? 32 - l : 64 - l);
    off = off + 2 + len;
    p++;
  }
  return p === 2 ? out : sig;
}
async function vapidAuthorization(endpoint, vapid, nowSec) {
  const aud = new URL(endpoint).origin;
  const header = b64url(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = (nowSec || Math.floor(Date.now() / 1000)) + 12 * 3600;
  const payload = b64url(utf8(JSON.stringify({ aud, exp, sub: VAPID_SUB })));
  const data = utf8(header + "." + payload);
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: vapid.x, y: vapid.y, d: vapid.d, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  let sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, data));
  sig = derToP1363(sig);
  return "vapid t=" + header + "." + payload + "." + b64url(sig) + ", k=" + vapid.pub;
}

/* ── 푸시 한 건 보내기 ── */
async function sendPush(sub, payloadObj, vapid) {
  try {
    const body = await encryptPayload(sub, JSON.stringify(payloadObj));
    const auth = await vapidAuthorization(sub.endpoint, vapid);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: auth,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "3600",
        Urgency: "high",
      },
      body,
    });
    const text = res.ok ? "" : (await res.text().catch(() => "")).slice(0, 200);
    return { ok: !!(res && res.ok), status: res ? res.status : 0, text };
  } catch (e) {
    return { ok: false, status: 0, text: String((e && e.message) || e) };
  }
}

/* ── Durable Object 저장소 ── */
function jsonRes(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export class PushStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async _vapid() {
    let v = await this.state.storage.get("vapid");
    if (!v) {
      const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
      const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
      v = { pub: b64url(pub), x: jwk.x, y: jwk.y, d: jwk.d, createdAt: Date.now() };
      await this.state.storage.put("vapid", v);
    }
    return v;
  }

  async fetch(request) {
    const u = new URL(request.url);
    const action = u.pathname.replace(/^\/+/, "");
    let body = {};
    if (request.method === "POST") {
      try { body = (await request.json()) || {}; } catch (e) { body = {}; }
    }
    const st = this.state.storage;

    if (action === "vapid") {
      const v = await this._vapid();
      return jsonRes({ key: v.pub });
    }
    if (action === "getAll") {
      const vapid = await this._vapid();
      const subs = (await st.get("subs")) || [];
      const sent = (await st.get("sent")) || {};
      const cron = (await st.get("cron")) || null;
      return jsonRes({ vapid, subs, sent, cron });
    }
    if (action === "markCron") {
      /* cron 이 정말 돌고 있는지 /push/status 로 확인할 수 있게 매번 찍어 둔다 */
      const old = (await st.get("cron")) || { count: 0 };
      await st.put("cron", { at: body.at || Date.now(), count: (old.count || 0) + 1 });
      return jsonRes({ ok: true });
    }
    if (action === "saveSent") {
      await st.put("sent", body.sent || {});
      return jsonRes({ ok: true });
    }
    if (action === "upsertSub") {
      const s = body.sub || {};
      if (!s.endpoint) return jsonRes({ error: "endpoint 없음" }, 400);
      const subs = (await st.get("subs")) || [];
      const old = subs.find((x) => x.endpoint === s.endpoint);
      const rec = {
        endpoint: s.endpoint,
        keys: s.keys,
        person: s.person || DEFAULT_PERSON,
        lead: normLead(s.lead),
        device: s.device || "",
        enabled: true,
        createdAt: (old && old.createdAt) || Date.now(),
        updatedAt: Date.now(),
        lastTestAt: (old && old.lastTestAt) || 0,
      };
      const rest = subs.filter((x) => x.endpoint !== s.endpoint);
      rest.push(rec);
      const kept = rest.slice(-10);   // 기기 최대 10대
      await st.put("subs", kept);
      return jsonRes({ ok: true, count: kept.length });
    }
    if (action === "setPref") {
      /* 출발 전 알람 스위치 상태 (이름별) — 앱 카드 스위치가 저장하고, 콩이가 저녁에 읽어 폰 시계 알람을 넣는다 */
      const prefs = (await st.get("prefs")) || {};
      const person = String(body.person || DEFAULT_PERSON).slice(0, 40) || DEFAULT_PERSON;
      prefs[person] = { enabled: !!body.enabled, lead: normLead(body.lead), device: String(body.device || "").slice(0, 60), at: Date.now() };
      await st.put("prefs", prefs);
      return jsonRes({ ok: true, person, enabled: prefs[person].enabled, lead: prefs[person].lead });
    }
    if (action === "getPrefs") {
      const prefs = (await st.get("prefs")) || {};
      return jsonRes({ prefs });
    }
    if (action === "removeSub") {
      const subs = (await st.get("subs")) || [];
      const rest = subs.filter((x) => x.endpoint !== body.endpoint);
      await st.put("subs", rest);
      return jsonRes({ ok: true, removed: subs.length - rest.length, count: rest.length });
    }
    if (action === "removeSubs") {
      const set = new Set(body.endpoints || []);
      const subs = (await st.get("subs")) || [];
      const rest = subs.filter((x) => !set.has(x.endpoint));
      await st.put("subs", rest);
      return jsonRes({ ok: true, count: rest.length });
    }
    if (action === "clearSubs") {
      /* 관리자 정리(/push/admin/clear) — person 이 있으면 그 이름 구독만, 없으면 전부 지운다. prefs 는 건드리지 않는다. */
      const person = String(body.person || "").trim();
      const subs = (await st.get("subs")) || [];
      const rest = person ? subs.filter((x) => (x.person || DEFAULT_PERSON) !== person) : [];
      await st.put("subs", rest);
      return jsonRes({ ok: true, removed: subs.length - rest.length, count: rest.length });
    }
    if (action === "testAllow") {
      const subs = (await st.get("subs")) || [];
      const i = subs.findIndex((x) => x.endpoint === body.endpoint);
      if (i < 0) return jsonRes({ error: "등록된 알림이 없어요. 알림을 다시 켜 주세요." }, 404);
      const now = Date.now();
      if (subs[i].lastTestAt && now - subs[i].lastTestAt < 3000) {
        return jsonRes({ error: "방금 보냈어요. 3초 뒤에 다시 눌러 주세요." }, 429);
      }
      subs[i].lastTestAt = now;
      await st.put("subs", subs);
      return jsonRes({ ok: true, sub: subs[i] });
    }
    /* 영양실 통합 관리(yeongyang.js) 저장 동작 — action 이름이 "yy_" 로 시작하면 여기서 처리 */
    const yy = await yeongyangStoreAction(action, body, st, jsonRes);
    if (yy) return yy;
    /* 비상연락망 파일 요청(contacts.js) 저장 동작 — action 이름이 "ct_" 로 시작하면 여기서 처리 */
    const ct = await contactsStoreAction(action, body, st, jsonRes);
    if (ct) return ct;
    return jsonRes({ error: "unknown action" }, 404);
  }
}

async function callStore(env, action, payload) {
  if (!env.PUSH_STORE) throw new Error("PUSH_STORE 바인딩이 없습니다.");
  const id = env.PUSH_STORE.idFromName("main");
  const stub = env.PUSH_STORE.get(id);
  const res = await stub.fetch("https://push-store/" + action, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  let data = {};
  try { data = await res.json(); } catch (e) { data = {}; }
  return { status: res.status, data };
}

/* ── 1분마다: 출발 N분 전(구독별 1~60분)인 내 회차 찾아 보내기 ── */
function tripKey(date, tr) {
  return date + "|" + tr.route + "|" + tr.vehicle + "|" + tr.no + "|" + tr.depart;
}

async function runPushCheck(env, whenMs) {
  const out = { sent: 0, subs: 0, note: "" };
  await callStore(env, "markCron", { at: whenMs });

  const all = await callStore(env, "getAll");
  const vapid = all.data.vapid;
  const subs = all.data.subs || [];
  out.subs = subs.length;
  if (!subs.length) { out.note = "no-subs"; return out; }

  /* 구독마다 알림 시각(lead)이 달라 목표 시각이 다르다 — 날짜별로 묶어 배차 데이터는 한 번씩만 받는다
     cron 은 분 경계에서 몇 초 어긋나서(예: :45) 실행될 수 있어 가장 가까운 분으로 반올림한 뒤 lead 분을 더한다. */
  const baseMs = Math.round(whenMs / 60000) * 60000;
  const plan = [];
  const dates = [];
  for (const sub of subs) {
    const lead = normLead(sub.lead);
    const t = kstParts(baseMs + lead * 60000);
    plan.push({ sub, lead, date: t.date, hhmm: t.hhmm });
    if (dates.indexOf(t.date) < 0) dates.push(t.date);
  }
  out.checks = plan.map((p) => p.date + " " + p.hhmm + "/" + p.lead + "분");

  const sentMap = Object.assign({}, all.data.sent || {});
  const gone = [];
  let anyData = false;

  for (const date of dates) {
    const day = await fetchDayData(date);
    if (!day) continue;
    anyData = true;
    for (const p of plan) {
      if (p.date !== date) continue;
      const trips = resolveTrips(day, p.sub.person || DEFAULT_PERSON);
      for (const tr of trips) {
        if (!tr.depart || tr.depart !== p.hhmm) continue;
        const key = tripKey(date, tr) + "|" + p.lead;
        if (sentMap[key]) continue;
        const payload = {
          title: "🚌 " + tr.depart + " 출발 " + p.lead + "분 전",
          body: tr.route + " · " + tr.vehicle + "호 · " + tr.no + "회차",
          tag: "dj-trip-" + date + "-" + tr.route + "-" + tr.no + "-" + p.lead,
          url: "./",
        };
        const r = await sendPush(p.sub, payload, vapid);
        if (r.status === 404 || r.status === 410) {
          if (gone.indexOf(p.sub.endpoint) < 0) gone.push(p.sub.endpoint);
          continue;
        }
        if (r.ok) { sentMap[key] = Date.now(); out.sent++; }
        else console.log("push failed", r.status, r.text);
      }
    }
  }
  if (!anyData) out.note = "no-data";

  /* 보낸 기록은 사흘 뒤 것부터 지운다 */
  const keepFrom = kstParts(whenMs - 3 * 86400000).date;
  for (const k of Object.keys(sentMap)) {
    if (k.slice(0, 10) < keepFrom) delete sentMap[k];
  }
  await callStore(env, "saveSent", { sent: sentMap });
  if (gone.length) await callStore(env, "removeSubs", { endpoints: gone });
  if (gone.length) out.gone = gone.length;
  return out;
}

/* ── /alarm-test/ 미리보기 — 라이브 Pages 를 건드리지 않고 폰에서 알림을 시험하는 주소 ──
   앱 파일(index.html·app.css·app.js·sw.js)만 여기서 내보내고, 데이터·아이콘은 Pages 에서 그대로 가져온다. */
async function handlePreview(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("GET only", { status: 405 });
  const rel = decodeURIComponent(url.pathname.slice(PREVIEW_PREFIX.length) || "index.html");
  const txt = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (rel === "" || rel === "index.html") return new Response(PREVIEW_INDEX, { headers: txt });
  if (rel === "intent.html") return new Response(PREVIEW_INTENT, { headers: txt });
  if (rel === "diag.html") return new Response(PREVIEW_DIAG, { headers: txt });
  if (rel === "app.js") return new Response(PREVIEW_JS, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
  if (rel === "app.css") return new Response(PREVIEW_CSS, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" } });
  if (rel === "sw.js") return new Response(PREVIEW_SW, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
  const pass = /^(data|icons|assets)\//.test(rel) || rel === "manifest.json" || rel === "install.html";
  if (!pass || rel.indexOf("..") >= 0) return new Response("not found", { status: 404 });
  try {
    const r = await fetch(DATA_BASE + rel, { cf: { cacheEverything: true, cacheTtl: 300 } });
    if (!r.ok) return new Response("not found", { status: r.status });
    const h = new Headers(r.headers);
    h.set("Cache-Control", "no-cache");
    return new Response(r.body, { status: 200, headers: h });
  } catch (e) {
    return new Response("upstream error", { status: 502 });
  }
}

/* ── /contacts-test/ 미리보기 — 「📥 파일 요청」 탭·비밀번호 화면 시안 (2026-12-31).
   라이브 Pages(pbsjjj0318-stack.github.io/baeccha/)는 건드리지 않고, v198 앱 사본 + 새 탭을 여기서만 내보낸다.
   소스: work/baeccha-contacts-req-preview/ → tests/baeccha_build_contacts_preview_assets.py → contacts_preview_assets.js */
async function handleContactsPreview(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("GET only", { status: 405 });
  const rel = decodeURIComponent(url.pathname.slice(CREQ_PREFIX.length) || "index.html");
  const txt = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (rel === "" || rel === "index.html") return new Response(CREQ_INDEX, { headers: txt });
  if (rel === "app.js") return new Response(CREQ_JS, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
  if (rel === "app.css") return new Response(CREQ_CSS, { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" } });
  if (rel === "sw.js") return new Response(CREQ_SW, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" } });
  const pass = /^(data|icons|assets)\//.test(rel) || rel === "manifest.json" || rel === "install.html";
  if (!pass || rel.indexOf("..") >= 0) return new Response("not found", { status: 404 });
  try {
    const r = await fetch(DATA_BASE + rel, { cf: { cacheEverything: true, cacheTtl: 300 } });
    if (!r.ok) return new Response("not found", { status: r.status });
    const h = new Headers(r.headers);
    h.set("Cache-Control", "no-cache");
    return new Response(r.body, { status: 200, headers: h });
  } catch (e) {
    return new Response("upstream error", { status: 502 });
  }
}

/* ── CORS / 응답 도우미 ── */
function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin)
    ? origin
    : "https://pbsjjj0318-stack.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  };
}
function jsonOut(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers });
}

function xmlTag(block, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const m = block.match(re);
  return m ? m[1].trim() : "";
}

function xmlItems(xml) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function keyParam(rawKey) {
  const k = (rawKey || "").trim();
  // Encoding 키(% 포함)는 그대로, Decoding 키는 인코딩해서 사용
  return k.includes("%") ? k : encodeURIComponent(k);
}

/* ── /push/* 처리 ── */
async function handlePush(request, env, url) {
  const headers = corsHeaders(request);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  const path = url.pathname.replace(/\/+$/, "");

  try {
    if (path === "/push/public-key") {
      if (request.method !== "GET") return jsonOut({ error: "GET only" }, 405, headers);
      const r = await callStore(env, "vapid");
      return jsonOut({ key: r.data.key }, 200, headers);
    }
    if (path === "/push/pref") {
      if (request.method === "GET") {
        const r = await callStore(env, "getPrefs");
        return jsonOut({ prefs: r.data.prefs || {} }, 200, headers);
      }
      let pb = null;
      try { pb = await request.json(); } catch (e) { pb = null; }
      if (!pb || typeof pb !== "object") return jsonOut({ error: "JSON 본문이 필요합니다." }, 400, headers);
      const person = String(pb.person || DEFAULT_PERSON).trim().slice(0, 40) || DEFAULT_PERSON;
      const r = await callStore(env, "setPref", { person, enabled: !!pb.enabled, lead: pb.lead, device: pb.device });
      return jsonOut({ ok: true, person, enabled: !!pb.enabled, lead: r.data.lead }, 200, headers);
    }
    if (request.method !== "POST") return jsonOut({ error: "POST only" }, 405, headers);

    let body = null;
    try { body = await request.json(); } catch (e) { body = null; }
    if (!body || typeof body !== "object") return jsonOut({ error: "JSON 본문이 필요합니다." }, 400, headers);

    if (path === "/push/subscribe") {
      const s = body.subscription || {};
      const ep = s.endpoint;
      if (!isAllowedPushEndpoint(ep)) return jsonOut({ error: "허용되지 않은 구독 주소입니다." }, 400, headers);
      if (!s.keys || !s.keys.p256dh || !s.keys.auth) return jsonOut({ error: "구독 키가 없습니다." }, 400, headers);
      let p256, auth;
      try { p256 = fromB64url(s.keys.p256dh); auth = fromB64url(s.keys.auth); } catch (e) { p256 = auth = null; }
      if (!p256 || p256.length !== 65 || p256[0] !== 4 || !auth || auth.length < 16) {
        return jsonOut({ error: "구독 키 형식이 맞지 않습니다." }, 400, headers);
      }
      const person = String(body.person || DEFAULT_PERSON).trim().slice(0, 40) || DEFAULT_PERSON;
      const device = String(body.device || "").slice(0, 60);
      const lead = normLead(body.lead);
      const r = await callStore(env, "upsertSub", {
        sub: { endpoint: ep, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth }, person, device, lead },
      });
      return jsonOut({ ok: true, count: r.data.count || 1, person, lead }, 200, headers);
    }

    if (path === "/push/admin/clear") {
      /* 관리자용 구독 정리 — 열쇠(work/yeongyang/worker-key.txt, 코드에는 SHA-256 해시만)로 보호.
         {key 또는 ?key= 또는 X-YY-Key 헤더, person?} — person 을 주면 그 이름 구독만, 없으면 전부 지운다. */
      if (!(await keyOk(url, request, body.key))) return jsonOut({ error: "열쇠가 맞지 않아요." }, 401, headers);
      const person = String(body.person || "").trim().slice(0, 40);
      const r = await callStore(env, "clearSubs", { person });
      return jsonOut({ ok: true, removed: r.data.removed || 0, count: r.data.count || 0, person }, 200, headers);
    }

    if (path === "/push/unsubscribe") {
      const ep = String(body.endpoint || "");
      if (!ep) return jsonOut({ error: "endpoint 없음" }, 400, headers);
      const r = await callStore(env, "removeSub", { endpoint: ep });
      return jsonOut({ ok: true, removed: r.data.removed || 0 }, 200, headers);
    }

    if (path === "/push/test") {
      const ep = String(body.endpoint || "");
      if (!ep) return jsonOut({ error: "endpoint 없음" }, 400, headers);
      const allow = await callStore(env, "testAllow", { endpoint: ep });
      if (allow.status !== 200) return jsonOut({ error: allow.data.error || "구독을 찾을 수 없어요." }, allow.status, headers);
      const all = await callStore(env, "getAll");
      const sub = allow.data.sub;
      const r = await sendPush(sub, {
        title: "🔔 알림 테스트",
        body: "출발 5분 전 알림이 잘 도착해요. 이제부터 내 회차 출발 5분 전마다 알려 드려요.",
        tag: "dj-test-" + Date.now(),
        url: "./",
      }, all.data.vapid);
      if (!r.ok) {
        if (r.status === 404 || r.status === 410) {
          await callStore(env, "removeSub", { endpoint: ep });
          return jsonOut({ error: "구독이 만료됐어요. 알림을 껐다가 다시 켜 주세요." }, 410, headers);
        }
        return jsonOut({ error: "푸시 전송 실패 (" + r.status + ")" }, 502, headers);
      }
      return jsonOut({ ok: true, status: r.status }, 200, headers);
    }

    if (path === "/push/status") {
      // (GET 이지만 편의상 여기서 처리하지 않음) — 아래 GET 절에서 처리
      return jsonOut({ error: "not found" }, 404, headers);
    }

    return jsonOut({ error: "알 수 없는 경로입니다." }, 404, headers);
  } catch (e) {
    return jsonOut({ error: String((e && e.message) || e) }, 500, headers);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    /* 영양실 통합 관리 — /yeongyang/ 아래 화면·API 전부 */
    if (url.pathname === YEONGYANG_PREFIX || url.pathname.startsWith(YEONGYANG_PREFIX + "/")) {
      return handleYeongyang(request, env, url, callStore);
    }

    if (url.pathname === "/alarm-test" || url.pathname.startsWith(PREVIEW_PREFIX)) {
      if (url.pathname === "/alarm-test") return Response.redirect(url.origin + PREVIEW_PREFIX, 302);
      return handlePreview(request, url);
    }

    /* 비상연락망 파일 요청 미리보기 — /contacts-test/ */
    if (url.pathname === "/contacts-test" || url.pathname.startsWith(CREQ_PREFIX)) {
      if (url.pathname === "/contacts-test") return Response.redirect(url.origin + CREQ_PREFIX, 302);
      return handleContactsPreview(request, url);
    }

    /* 비상연락망 파일 요청 API — /contacts/store · /contacts/get · /contacts/status */
    if (url.pathname === "/contacts" || url.pathname.startsWith("/contacts/")) {
      return handleContacts(request, env, url, callStore);
    }

    if (url.pathname === "/push" || url.pathname.startsWith("/push/")) {
      if (request.method === "GET" && url.pathname.replace(/\/+$/, "") === "/push/status") {
        const headers = corsHeaders(request);
        try {
          const ep = url.searchParams.get("endpoint") || "";
          const all = await callStore(env, "getAll");
          const subs = all.data.subs || [];
          const cron = all.data.cron || null;
          const out = {
            ok: true,
            subscribed: !!ep && subs.some((s) => s.endpoint === ep),
            count: subs.length,
            cronAt: cron ? cron.at : 0,
            cronCount: cron ? cron.count : 0,
            now: Date.now(),
          };
          if (url.searchParams.get("diag") === "1") {
            /* 진단용 — 구독 주소·키는 빼고 사람·시각만 (2026-12-27 알림 미도착 조사) */
            out.subs = subs.map((x) => ({
              person: x.person || "",
              lead: x.lead || 0,
              device: x.device ? String(x.device).slice(0, 6) : "",
              host: (() => { try { return new URL(x.endpoint).hostname; } catch (e) { return ""; } })(),
              createdAt: x.createdAt || 0,
              updatedAt: x.updatedAt || 0,
              lastTestAt: x.lastTestAt || 0,
            }));
            out.sentKeys = Object.keys(all.data.sent || {}).length;
          }
          return jsonOut(out, 200, headers);
        } catch (e) {
          return jsonOut({ error: String((e && e.message) || e) }, 500, headers);
        }
      }
      return handlePush(request, env, url);
    }

    const headers = corsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "GET only" }), {
        status: 405,
        headers,
      });
    }

    const lineno = (url.searchParams.get("lineno") || "").trim();

    if (!ALLOWED_ROUTES.has(lineno)) {
      return new Response(
        JSON.stringify({ error: "허용되지 않은 노선입니다.", lineno }),
        { status: 400, headers }
      );
    }
    if (!env.BUS_API_KEY) {
      return new Response(
        JSON.stringify({ error: "BUS_API_KEY 환경변수가 없습니다." }),
        { status: 500, headers }
      );
    }

    const sk = keyParam(env.BUS_API_KEY);
    const base = "https://apis.data.go.kr/6260000/BusanBIMS";

    try {
      // 1) 노선번호 -> lineid 조회 (캐시)
      let lineid = ROUTE_ID_CACHE.get(lineno);
      if (!lineid) {
        const infoRes = await fetch(
          `${base}/busInfo?serviceKey=${sk}&lineno=${encodeURIComponent(lineno)}`
        );
        if (!infoRes.ok) {
          return new Response(
            JSON.stringify({ error: `busInfo HTTP ${infoRes.status}` }),
            { status: 502, headers }
          );
        }
        const infoXml = await infoRes.text();
        const items = xmlItems(infoXml);
        const match =
          items.find((it) => xmlTag(it, "buslinenum") === lineno) ||
          items.find((it) => xmlTag(it, "lineno") === lineno) ||
          items[0];
        lineid = match ? xmlTag(match, "lineid") || xmlTag(match, "lineId") : "";
        if (!lineid) {
          const code = xmlTag(infoXml, "resultCode");
          const msg = xmlTag(infoXml, "resultMsg");
          return new Response(
            JSON.stringify({
              error: `노선ID를 찾지 못했습니다 (${code || "?"}: ${msg || "응답 없음"})`,
            }),
            { status: 502, headers }
          );
        }
        ROUTE_ID_CACHE.set(lineno, lineid);
      }

      // 2) 노선 정류소 + 실시간 버스 위치 조회
      const posRes = await fetch(
        `${base}/busInfoByRouteId?serviceKey=${sk}&lineid=${encodeURIComponent(lineid)}`
      );
      if (!posRes.ok) {
        return new Response(
          JSON.stringify({ error: `busInfoByRouteId HTTP ${posRes.status}` }),
          { status: 502, headers }
        );
      }
      const posXml = await posRes.text();
      const rows = xmlItems(posXml);

      const items = [];
      for (const it of rows) {
        const carno = xmlTag(it, "carno");
        if (!carno) continue; // 버스가 없는 정류소는 제외
        const lat = parseFloat(xmlTag(it, "lat") || xmlTag(it, "gpsy"));
        const lon = parseFloat(xmlTag(it, "lin") || xmlTag(it, "gpsx"));
        const lowRaw = xmlTag(it, "lowplate");
        const dirRaw = xmlTag(it, "direction");
        items.push({
          lineno,
          lineid,
          carno,
          bstopidx: xmlTag(it, "bstopidx"),
          bstopnm: xmlTag(it, "bstopnm"),
          arsno: xmlTag(it, "arsno"),
          direction: dirRaw === "1" ? "상행" : dirRaw === "2" ? "하행" : dirRaw,
          lowplate: lowRaw === "1" ? "저상" : lowRaw === "0" ? "일반" : "",
          gpsy: Number.isFinite(lat) ? lat : null,
          gpsx: Number.isFinite(lon) ? lon : null,
          gpsym: xmlTag(it, "gpsym"),
        });
      }

      return new Response(
        JSON.stringify({ lineno, lineid, count: items.length, items }),
        { status: 200, headers }
      );
    } catch (e) {
      return new Response(
        JSON.stringify({ error: String(e && e.message ? e.message : e) }),
        { status: 502, headers }
      );
    }
  },

  /* Cron Trigger — 매 1분(std wrangler.toml [triggers]) */
  async scheduled(event, env, ctx) {
    const when = event && typeof event.scheduledTime === "number" ? event.scheduledTime : Date.now();
    const job = (async () => {
      try {
        const r = await runPushCheck(env, when);
        console.log("push check", JSON.stringify(r));
      } catch (e) {
        console.log("push check error", String((e && e.stack) || e));
      }
    })();
    if (ctx && ctx.waitUntil) ctx.waitUntil(job);
    return job;
  },
};
