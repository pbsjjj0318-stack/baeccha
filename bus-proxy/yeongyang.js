// 영양실 통합 관리 — /yeongyang/
// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-27 병수 님: 아는마음한방병원 영양실에서 매일 식단 사진을 구글 드라이브 「식단 사진」 폴더에
// 올려야 하는데, 폰 드라이브 앱에서 공유 폴더에 올리기 버튼이 안 보여서 만든 첫 화면.
// 나중에 영양실 관리 기능(다른 것도)을 여기 계속 붙일 예정이라 화면·API·저장을 페이지별로 나눠 둔다.
//
// 화면(정적 파일)
//   소스: bus-proxy/yeongyang_src/  →  tools/build_yeongyang_assets.py  →  yeongyang_assets.js
//   주소 → 파일: 아래 PAGES 표.  새 화면을 붙이려면 소스 파일을 넣고 PAGES 에 한 줄 추가한다.
//      /yeongyang/                  → index.html (식단 사진 올리기)
//      /yeongyang/all              → all.html (식단 사진 전체 보기 — 드라이브 「식단 사진」 폴더 전체)
//      /yeongyang/app.css, app.js, all.js → 화면들이 쓰는 스타일·스크립트
//
// API (같은 출처 상대경로 /yeongyang/api/...)
//   아래 API_ROUTES 표에 "메서드 경로": 함수 를 추가한다. 경로는 /yeongyang/api/ 뒤부터.
//      POST photo/upload   {date:"261228", data:<jpeg base64>}   → 대기열에 넣기 (열쇠 없음 — 링크만 아는 사람)
//      GET  photo/all                                            → 드라이브 「식단 사진」 폴더 전체 목록 + 대기 중 사진(pending:true) (열쇠 없음)
//      GET  photo/pending-thumb?id=…                             → 대기 중 사진 한 장의 JPEG 바이트 (열쇠 없음, 읽기 전용)
//      GET  photo/list?key=…                                     → 대기 사진 목록 (열쇠 필요)
//      GET  photo/item?id=…&key=…                                → 대기 사진 한 장(base64 포함, 열쇠 필요)
//      POST photo/done     {id, key, fileId?, replaced?}         → 대기에서 빼고 최근 목록에 남기기 (열쇠 필요)
//      GET  photo/recent                                         → 최근 올라간 사진 목록 (화면 표시용, 열쇠 없음)
//      POST photo/forget   {date, key}                           → 최근 목록에서 그 날짜 기록 빼기 (열쇠 필요)
//      POST photo/delete   {id, name, date}                      → 사진 삭제 대기열에 넣기 (열쇠 없음 — 링크만 아는 사람)
//      GET  photo/deletes?key=…                                  → 삭제 대기 중인 사진 목록 (열쇠 필요)
//      POST photo/deletes/done     {id, key}                     → 처리한 삭제 항목을 대기열에서 빼기 (열쇠 필요)
//   열쇠의 SHA-256 해시만 이 파일에 둔다(저장소가 공개라 값 자체는 워크스페이스 파일에만).
//   실제 드라이브 업로드는 scheduled action 🍱-영양실-식단-사진-업로드 가 10분마다 대기열을 비운다.
//
// 저장: Durable Object PushStore (worker.js) — action 이름은 모두 "yy_" 로 시작하고,
//   이 파일의 yeongyangStoreAction() 이 처리한다. worker.js 의 PushStore.fetch 에서 마지막에 넘겨받는다.
// ─────────────────────────────────────────────────────────────────────────────

import { YEONGYANG_ASSETS } from "./yeongyang_assets.js";

export const YEONGYANG_PREFIX = "/yeongyang";

/* 화면(정적 파일) 표 — 주소(/yeongyang/ 뒤) → yeongyang_src 파일 이름 */
export const PAGES = {
  "": "index.html",
  "index.html": "index.html",
  "all": "all.html",
  "all.html": "all.html",
  "app.css": "app.css",
  "app.js": "app.js",
  "all.js": "all.js",
};

/* 구글 드라이브 「식단 사진」 폴더 — 링크를 아는 사람이면 누구나 보는 공개 폴더.
 * 전체 사진 보기 화면은 여기 embeddedfolderview HTML(로그인 필요 없음)을 worker 가 대신 받아 파싱한다. */
const DRIVE_FOLDER_ID = "1Rx48ezIbSzZ0tv1Mvn2Q-7mPsxNXM_fo";
const DRIVE_LIST_URL = "https://drive.google.com/embeddedfolderview?id=" + DRIVE_FOLDER_ID + "&list";

/* 열쇠(관리·자동화용) — SHA-256 해시만 둔다. 원래 값: work/yeongyang/worker-key.txt */
const KEY_SHA256 = "59c5bab5e55ccfc3b7e01ce28c6031d8efaba3db98ef39cbfef8f416b34f07c3";

const PHOTO_MAX_BYTES = 1500000;   // 줄인 사진 한 장 최대(약 1.5MB). DO 저장 값 한도(2MB) 안쪽.
const PHOTO_MAX_QUEUE = 12;
const PHOTO_DEL_MAX_QUEUE = 200;    // 삭제 대기열 최대 개수
const PHOTO_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;   // 구글 드라이브 파일 id 모양
const PENDING_ID_RE = /^[0-9a-f]{16}$/;          // yy_photo_upload 가 만드는 대기열 id 모양(무작위 8바이트 hex)

/* ── 도우미 ── */
function pageHeaders(extra) {
  return Object.assign({
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  }, extra || {});
}
function apiJson(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function htmlEscape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function notFoundPage(message) {
  const body =
    '<!doctype html><html lang="ko"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>영양실</title><body style="font-family:system-ui,sans-serif;font-size:22px;text-align:center;padding:48px 20px;line-height:1.6">' +
    "<p>" + htmlEscape(message) + "</p>" +
    '<p><a href="' + YEONGYANG_PREFIX + '/" style="font-size:24px;color:#1f7a4d;font-weight:800">영양실 첫 화면으로 가기</a></p>' +
    "</body></html>";
  return new Response(body, { status: 404, headers: pageHeaders({ "Content-Type": "text/html; charset=utf-8" }) });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  const b = new Uint8Array(digest);
  let out = "";
  for (let i = 0; i < b.length; i++) out += b[i].toString(16).padStart(2, "0");
  return out;
}
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
/* 열쇠 검증 — 영양실 API 와 worker.js 의 /push/admin/* 에서 함께 쓴다 */
export async function keyOk(url, request, extraKey) {
  const k = String((extraKey != null ? extraKey : "") || url.searchParams.get("key") || request.headers.get("X-YY-Key") || "").trim();
  if (!k) return false;
  return sameString(await sha256Hex(k), KEY_SHA256);
}
function validYymmdd(code) {
  if (!/^\d{6}$/.test(code)) return false;
  const y = 2000 + parseInt(code.slice(0, 2), 10);
  const m = parseInt(code.slice(2, 4), 10);
  const d = parseInt(code.slice(4, 6), 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/* ── API 처리기 ── */
async function photoUpload(request, env, url, callStore) {
  if (Number(request.headers.get("Content-Length") || 0) > 3_000_000) {
    return apiJson({ ok: false, error: "사진이 너무 커요. 다시 찍거나 다른 사진으로 해 주세요." }, 413);
  }
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return apiJson({ ok: false, error: "요청 내용이 비어 있어요." }, 400);

  const date = String(body.date || "").trim();
  if (!validYymmdd(date)) return apiJson({ ok: false, error: "날짜가 올바르지 않아요. 날짜를 다시 골라 주세요." }, 400);

  let data = String(body.data || "");
  const comma = data.indexOf(",");
  if (data.slice(0, 5) === "data:" && comma > 0) data = data.slice(comma + 1);
  data = data.replace(/\s+/g, "");
  if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    return apiJson({ ok: false, error: "사진 내용을 읽지 못했어요. 사진을 다시 골라 주세요." }, 400);
  }
  let bytes;
  try {
    const bin = atob(data);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) {
    return apiJson({ ok: false, error: "사진 내용을 읽지 못했어요. 사진을 다시 골라 주세요." }, 400);
  }
  if (bytes.length < 1000) return apiJson({ ok: false, error: "사진이 너무 작아요. 사진을 다시 골라 주세요." }, 400);
  if (bytes.length > PHOTO_MAX_BYTES) {
    return apiJson({ ok: false, error: "사진이 너무 커요. 다시 찍거나 다른 사진으로 해 주세요." }, 413);
  }
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
    return apiJson({ ok: false, error: "사진(JPG) 파일이 아니에요. 사진을 다시 골라 주세요." }, 415);
  }

  const r = await callStore(env, "yy_photo_upload", { date, data, size: bytes.length });
  if (r.status !== 200) return apiJson({ ok: false, error: r.data.error || "잠시 문제가 생겼어요." }, r.status);
  return apiJson({ ok: true, id: r.data.id, date: r.data.date, queued: r.data.queued }, 200);
}

async function photoList(request, env, url, callStore) {
  if (!(await keyOk(url, request))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const r = await callStore(env, "yy_photo_list", {});
  return apiJson({ ok: true, items: r.data.items || [], now: r.data.now || Date.now() }, 200);
}

async function photoItem(request, env, url, callStore) {
  if (!(await keyOk(url, request))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const id = String(url.searchParams.get("id") || "");
  if (!id) return apiJson({ ok: false, error: "사진 번호가 없어요." }, 400);
  const r = await callStore(env, "yy_photo_item", { id });
  if (r.status !== 200) return apiJson({ ok: false, error: r.data.error || "대기 중인 사진이 없어요." }, r.status);
  return apiJson({ ok: true, item: r.data.item }, 200);
}

async function photoDone(request, env, url, callStore) {
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return apiJson({ ok: false, error: "요청 내용이 비어 있어요." }, 400);
  /* 열쇠는 쿼리·헤더 또는 본문(key) 중 하나로 — POST 본문에 넣는 쪽을 우선한다 */
  if (!(await keyOk(url, request, body.key))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const id = String(body.id || "");
  if (!id) return apiJson({ ok: false, error: "사진 번호가 없어요." }, 400);
  const r = await callStore(env, "yy_photo_done", {
    id,
    fileId: String(body.fileId || ""),
    replaced: Number(body.replaced || 0) || 0,
    discarded: !!body.discarded,
  });
  return apiJson({ ok: true, removed: !!r.data.removed, remaining: r.data.remaining || 0 }, 200);
}

/* 드라이브 폴더 HTML(embeddedfolderview)에서 사진 파일 {id, name, date} 목록을 뽑는다.
 * 날짜(YYMMDD) 큰 순서 → 같은 날짜면 이름 큰 순서. 사진(확장자)만 넣고 하위 폴더·다른 파일은 뺀다. */
function parseDriveFolder(html) {
  const items = [];
  const seen = {};
  const re = /<div class="flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?flip-entry-title">([^<]*)<\/div>/g;
  let m;
  while ((m = re.exec(html))) {
    const id = m[1];
    if (seen[id]) continue;
    const name = m[2].replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
    if (!/\.(jpe?g|png|webp)$/i.test(name)) continue;
    const dm = name.match(/^(\d{6})\./);
    seen[id] = 1;
    items.push({ id, name, date: dm ? dm[1] : "" });
  }
  items.sort((a, b) => a.date === b.date ? b.name.localeCompare(a.name) : (a.date < b.date ? 1 : -1));
  return items;
}

/* 전체 사진 목록 — 드라이브 공개 폴더를 그때그때 읽어 최신 목록을 돌려준다 (열쇠 없음).
 * 삭제 대기열에 들어 있는 id(곧 휴지통으로 갈 사진)는 목록에서 빼서 화면에 바로 사라지게 한다.
 * 같은 날짜에 새 사진을 올려 fileId 가 달라지면 새 id 는 대기열에 없으니 그대로 보인다.
 * 2026-12-27: 업로드 대기열(아직 드라이브에 없는 사진)도 pending:true 로 함께 돌려 주고,
 * 같은 날짜의 드라이브 사진이 있으면 옛 사진 대신 새 대기 중 사진을 보여 준다(중복 날짜 카드 방지).
 * 대기열에서는 id·date·createdAt 만 쓰고 사진 데이터·저장 값은 싣지 않는다. */
async function photoAll(request, env, url, callStore) {
  let html = "";
  try {
    const res = await fetch(DRIVE_LIST_URL, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Linux; Android 13; SM-G991N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36",
        "Accept": "text/html",
      },
      redirect: "follow",
    });
    if (!res.ok) return apiJson({ ok: false, error: "사진 목록을 불러오지 못했어요. 잠시 뒤에 다시 해 주세요." }, 502);
    html = await res.text();
  } catch (e) {
    return apiJson({ ok: false, error: "사진 목록을 불러오지 못했어요. 잠시 뒤에 다시 해 주세요." }, 502);
  }
  if (html.indexOf("flip-entries") < 0) {
    return apiJson({ ok: false, error: "사진 목록을 읽지 못했어요. 잠시 뒤에 다시 해 주세요." }, 502);
  }
  let items = parseDriveFolder(html);
  const dq = await callStore(env, "yy_photo_del_list", {});
  const delIds = new Set((dq.data.items || []).map((x) => x && x.id).filter(Boolean));
  if (delIds.size) {
    items = items.filter((x) => !delIds.has(x.id));
  }

  /* 업로드 대기열 — 사진 데이터 없이 메타데이터만 화면용 항목으로 바꾼다 */
  const qr = await callStore(env, "yy_photo_list", {});
  const queue = (qr && qr.status === 200 && Array.isArray(qr.data.items)) ? qr.data.items : [];
  const pending = [];
  for (const q of queue) {
    if (!q || typeof q !== "object") continue;
    const qid = String(q.id || "");
    const qdate = String(q.date || "");
    if (!PENDING_ID_RE.test(qid) || !validYymmdd(qdate)) continue;
    pending.push({
      id: qid,
      name: qdate + ".jpg",
      date: qdate,
      pending: true,
      thumbUrl: "/yeongyang/api/photo/pending-thumb?id=" + qid,
      createdAt: Number(q.createdAt) || 0,
    });
  }
  if (pending.length) {
    const pendingDates = new Set(pending.map((x) => x.date));
    items = items.filter((x) => !pendingDates.has(x.date));   // 같은 날짜 옛 드라이브 사진은 새 대기 중 사진으로 대체
    items = items.concat(pending);
    items.sort((a, b) => a.date === b.date ? b.name.localeCompare(a.name) : (a.date < b.date ? 1 : -1));
  }
  return apiJson({ ok: true, count: items.length, items }, 200);
}

/* 대기 중 사진 한 장의 JPEG 바이트 — 전체 사진 보기 화면의 「반영 중」 썸네일·크게 보기가 쓴다 (열쇠 없음, 읽기 전용).
 * 대기열 id 모양을 엄격히 검사하고(16자리 소문자 hex), 대기열에 실제로 있는 사진의 바이트만 돌려준다. 없으면 404. */
async function photoPendingThumb(request, env, url, callStore) {
  const id = String(url.searchParams.get("id") || "");
  if (!PENDING_ID_RE.test(id)) return apiJson({ ok: false, error: "사진 번호가 올바르지 않아요." }, 400);
  const r = await callStore(env, "yy_photo_item", { id });
  const item = (r && r.status === 200 && r.data && r.data.item) ? r.data.item : null;
  if (!item) return apiJson({ ok: false, error: "대기 중인 사진이 없어요." }, 404);
  const data = String(item.data || "");
  let bytes;
  try {
    const bin = atob(data);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch (e) {
    return apiJson({ ok: false, error: "대기 중인 사진이 없어요." }, 404);
  }
  if (bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return apiJson({ ok: false, error: "대기 중인 사진이 없어요." }, 404);
  }
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function photoRecent(request, env, url, callStore) {
  const r = await callStore(env, "yy_photo_recent", {});
  return apiJson({ ok: true, recent: r.data.recent || [] }, 200);
}

/* 「최근 올라간 사진」 기록 지우기 — 시험 업로드나 잘못 올린 것의 기록을 뺄 때 (열쇠 필요) */
async function photoForget(request, env, url, callStore) {
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!(await keyOk(url, request, body && body.key))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const date = String((body && body.date) || "").trim();
  if (!validYymmdd(date)) return apiJson({ ok: false, error: "날짜가 올바르지 않아요." }, 400);
  const r = await callStore(env, "yy_photo_forget", { date });
  return apiJson({ ok: true, removed: r.data.removed || 0 }, 200);
}

/* 사진 삭제 요청 — 전체 사진 보기 화면의 「🗑 이 사진 삭제」 버튼이 부른다 (열쇠 없음).
 * 여기서는 대기열에 넣기만 하고, 실제 드라이브 휴지통 이동은 정기 작업(일꾼 스크립트)이 안전 확인 후 한다. */
async function photoDelete(request, env, url, callStore) {
  if (Number(request.headers.get("Content-Length") || 0) > 20000) {
    return apiJson({ ok: false, error: "요청이 너무 커요." }, 413);
  }
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return apiJson({ ok: false, error: "요청 내용이 비어 있어요." }, 400);
  const id = String(body.id || "").trim();
  const name = String(body.name || "").trim();
  const date = String(body.date || "").trim();
  if (!PHOTO_ID_RE.test(id)) return apiJson({ ok: false, error: "사진 번호가 올바르지 않아요." }, 400);
  if (!/^\d{6}$/.test(date) || !validYymmdd(date)) return apiJson({ ok: false, error: "날짜가 올바르지 않아요." }, 400);
  if (!/^\d{6}\.jpg$/.test(name) || name !== date + ".jpg") return apiJson({ ok: false, error: "사진 이름이 올바르지 않아요." }, 400);
  const r = await callStore(env, "yy_photo_del_enqueue", { id, name, date });
  if (r.status !== 200) return apiJson({ ok: false, error: r.data.error || "잠시 문제가 생겼어요." }, r.status);
  return apiJson({ ok: true, id, queued: true, already: !!r.data.already, pending: r.data.pending || 0 }, 200);
}

async function photoDeletes(request, env, url, callStore) {
  if (!(await keyOk(url, request))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const r = await callStore(env, "yy_photo_del_list", {});
  return apiJson({ ok: true, items: r.data.items || [], now: r.data.now || Date.now() }, 200);
}

async function photoDeleteDone(request, env, url, callStore) {
  let body = null;
  try { body = await request.json(); } catch (e) { body = null; }
  if (!body || typeof body !== "object") return apiJson({ ok: false, error: "요청 내용이 비어 있어요." }, 400);
  if (!(await keyOk(url, request, body.key))) return apiJson({ ok: false, error: "열쇠가 맞지 않아요." }, 401);
  const id = String(body.id || "").trim();
  if (!PHOTO_ID_RE.test(id)) return apiJson({ ok: false, error: "사진 번호가 없어요." }, 400);
  const r = await callStore(env, "yy_photo_del_done", { id });
  return apiJson({ ok: true, removed: !!r.data.removed, remaining: r.data.remaining || 0 }, 200);
}

/* API 표 — "메서드 경로": 처리기. 새 기능은 여기에 한 줄씩 추가한다. */
export const API_ROUTES = {
  "POST photo/upload": photoUpload,
  "GET photo/list": photoList,
  "GET photo/item": photoItem,
  "POST photo/done": photoDone,
  "GET photo/recent": photoRecent,
  "GET photo/all": photoAll,
  "GET photo/pending-thumb": photoPendingThumb,
  "POST photo/forget": photoForget,
  "POST photo/delete": photoDelete,
  "GET photo/deletes": photoDeletes,
  "POST photo/deletes/done": photoDeleteDone,
};

/* ── /yeongyang/* 진입점 ── */
export async function handleYeongyang(request, env, url, callStore) {
  const rest = url.pathname.slice(YEONGYANG_PREFIX.length);
  if (rest === "") {
    return Response.redirect(url.origin + YEONGYANG_PREFIX + "/" + url.search, 302);
  }
  let rel = rest.replace(/^\/+/, "");
  if (rel.length > 1 && rel.charAt(rel.length - 1) === "/") rel = rel.slice(0, -1);

  if (rel === "api" || rel.startsWith("api/")) {
    const route = rel.slice(4);   // "api/" 뒤
    const handler = API_ROUTES[request.method + " " + route];
    if (!handler) return apiJson({ ok: false, error: "알 수 없는 경로예요." }, 404);
    try {
      return await handler(request, env, url, callStore);
    } catch (e) {
      return apiJson({ ok: false, error: "잠시 문제가 생겼어요. (" + String((e && e.message) || e) + ")" }, 500);
    }
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("GET only", { status: 405, headers: pageHeaders({ "Content-Type": "text/plain; charset=utf-8" }) });
  }
  const fileName = PAGES[rel];
  if (fileName) {
    const asset = YEONGYANG_ASSETS[fileName];
    if (asset) {
      return new Response(asset.body, {
        status: 200,
        headers: pageHeaders({ "Content-Type": asset.type, "Cache-Control": asset.cache || "no-cache" }),
      });
    }
  }
  return notFoundPage("찾는 화면이 없어요.");
}

/* ── Durable Object(PushStore) 저장 동작 — action 이름은 "yy_" 로 시작 ── */
const IDX_KEY = "yy_photo_index";
const ITEM_PREFIX = "yy_photo:";
const HIST_KEY = "yy_photo_history";
const DEL_KEY = "yy_photo_deletes";

export async function yeongyangStoreAction(action, body, st, jsonRes) {
  if (typeof action !== "string" || action.slice(0, 3) !== "yy_") return null;
  body = body || {};

  if (action === "yy_photo_upload") {
    const idx = (await st.get(IDX_KEY)) || [];
    const rest = idx.filter((x) => x.date !== body.date);   // 같은 날짜가 대기 중이면 새 사진으로 바꾼다
    if (rest.length >= PHOTO_MAX_QUEUE) {
      return jsonRes({ error: "사진이 너무 많이 쌓여 있어요. 잠시 뒤에 다시 올려 주세요." }, 429);
    }
    for (const old of idx) {
      if (old.date === body.date) await st.delete(ITEM_PREFIX + old.id);
    }
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(8))).map((x) => x.toString(16).padStart(2, "0")).join("");
    const item = { id: hex, date: String(body.date), createdAt: Date.now(), size: Number(body.size) || 0 };
    await st.put(ITEM_PREFIX + item.id, Object.assign({ mime: "image/jpeg", data: String(body.data || "") }, item));
    rest.push(item);
    await st.put(IDX_KEY, rest);
    return jsonRes({ ok: true, id: item.id, date: item.date, queued: rest.length });
  }

  if (action === "yy_photo_list") {
    const idx = ((await st.get(IDX_KEY)) || []).slice().sort((a, b) => a.createdAt - b.createdAt);
    return jsonRes({ ok: true, items: idx, now: Date.now() });
  }

  if (action === "yy_photo_item") {
    const id = String(body.id || "");
    const item = id ? await st.get(ITEM_PREFIX + id) : null;
    if (!item) return jsonRes({ error: "대기 중인 사진이 없어요." }, 404);
    return jsonRes({ ok: true, item });
  }

  if (action === "yy_photo_done") {
    const id = String(body.id || "");
    const idx = (await st.get(IDX_KEY)) || [];
    const item = id ? await st.get(ITEM_PREFIX + id) : null;
    if (item) await st.delete(ITEM_PREFIX + id);
    const rest = idx.filter((x) => x.id !== id);
    await st.put(IDX_KEY, rest);
    if (item && !body.discarded) {
      const hist = (await st.get(HIST_KEY)) || [];
      hist.unshift({
        date: item.date,
        name: item.date + ".jpg",
        size: item.size,
        doneAt: Date.now(),
        fileId: String(body.fileId || ""),
        replaced: Number(body.replaced || 0) || 0,
      });
      await st.put(HIST_KEY, hist.slice(0, 30));
    }
    return jsonRes({ ok: true, removed: !!item, remaining: rest.length });
  }

  if (action === "yy_photo_recent") {
    const hist = (await st.get(HIST_KEY)) || [];
    return jsonRes({ ok: true, recent: hist.slice(0, 12), now: Date.now() });
  }

  if (action === "yy_photo_forget") {
    const hist = (await st.get(HIST_KEY)) || [];
    const rest = hist.filter((x) => x.date !== String(body.date || ""));
    await st.put(HIST_KEY, rest);
    return jsonRes({ ok: true, removed: hist.length - rest.length });
  }

  /* ── 사진 삭제 대기열 — 전체 사진 보기에서 지운 사진. 정기 작업이 확인 후 휴지통으로 옮긴다 ── */
  if (action === "yy_photo_del_enqueue") {
    const id = String(body.id || "");
    const list = ((await st.get(DEL_KEY)) || []).slice();
    if (list.some((x) => x.id === id)) {
      return jsonRes({ ok: true, id, already: true, pending: list.length });
    }
    if (list.length >= PHOTO_DEL_MAX_QUEUE) {
      return jsonRes({ error: "삭제할 사진이 너무 많이 쌓여 있어요. 잠시 뒤에 다시 해 주세요." }, 429);
    }
    list.push({ id, name: String(body.name || ""), date: String(body.date || ""), requestedAt: Date.now() });
    await st.put(DEL_KEY, list);
    return jsonRes({ ok: true, id, already: false, pending: list.length });
  }

  if (action === "yy_photo_del_list") {
    const list = ((await st.get(DEL_KEY)) || []).slice().sort((a, b) => (a.requestedAt || 0) - (b.requestedAt || 0));
    return jsonRes({ ok: true, items: list, now: Date.now() });
  }

  if (action === "yy_photo_del_done") {
    const id = String(body.id || "");
    const list = (await st.get(DEL_KEY)) || [];
    const rest = list.filter((x) => x.id !== id);
    if (rest.length !== list.length) await st.put(DEL_KEY, rest);
    return jsonRes({ ok: true, removed: rest.length !== list.length, remaining: rest.length });
  }

  return jsonRes({ error: "unknown action" }, 404);
}
