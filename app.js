'use strict';
/* 대진여객 배차 — 휴대폰용 배차 조회 앱
   데이터: data/index.json, data/YYYY-MM-DD.json (카페 일일 배차표를 옮겨 적은 파일)
   설정: data/app-config.json  {"defaultPerson":"박병수"}  (없으면 기본값 사용) */
(function () {

  var ROUTES = ['115-1', '189-1', '129-1', '189', '187'];
  /* 표의 굵은 세로선 = 교대 경계. 값은 '오전 마지막 회차' 번호 */
  var BOUNDARY = { '189-1': 3, '115-1': 2, '129-1': 2, '189': 3, '187': 3 };
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  var STORE_KEY = 'dj_person_v1';   // 마지막으로 고른 이름 (앱을 끄면 사라짐)
  var ME_KEY = 'dj_me_v1';          // 이 기기 사용자 본인 이름 (앱을 열 때 기준)
  var FALLBACK_PERSON = '박병수';
  /* 관리자 탭 — 비밀번호는 평문으로 두지 않고 SHA-256 해시로만 비교한다 */
  var ADMIN_PW_HASH = 'f723386d3487b4a2dab0c775fb5dc403460417fba98906052c345fd1029433e5';
  var ADMIN_AUTH_KEY = 'dj_admin_auth_v1';      // sessionStorage: 이번에 연 동안만 관리자
  var adminPwMem = '';                          // 이번 화면에서 쓸 관리자 비밀번호 (저장 안 함)
  var OVERRIDE_KEY = 'dj_admin_overrides_v1';   // 배차표 수정 내역 (날짜→노선→차량)
  var MENU_EDIT_KEY = 'dj_admin_menu_v1';       // 식단표 수정 내역 (날짜→점심/저녁)
  var NOTICE_KEY = 'dj_admin_notices_v1';       // 공지사항 목록
  var NOTICE_SEEN_KEY = 'dj_notice_seen_v1';    // 접은 공지 표시
  var LIVE_PROXY_KEY = 'dj_live_proxy_url';      // 이 기기에만 저장하는 중계 서버 주소 (인증키 아님)
  var LIVE_PROXY_DEFAULT = 'https://bus-proxy.pbsjjj0318.workers.dev';   // 인증키 없는 공개 중계 서버(CORS는 이 앱 도메인만 허용). 저장값이 없으면 이 주소를 쓴다
  var LIVE_PROXY_OFF = 'off';                    // 🔌 설정에서 '연결 해제'를 누른 상태를 이 기기에 기억하는 표시
  var LIVE_ROUTES = ['189-1', '115-1', '129-1', '189', '187'];
  var ALARM_KEY = 'dj_alarm_v1';                 // 출발 전 알림 스위치 기억 ('on' | 'off')
  var ALARM_LEAD_KEY = 'dj_alarm_lead_v1';       // 출발 몇 분 전에 알릴지 (1~60, 기본 5)
  var ALARM_DEVICE_KEY = 'dj_device_v1';         // 이 기기 식별자 (알림 구독용)
  var PUSH_API = LIVE_PROXY_DEFAULT;             // 알림 구독·테스트도 bus-proxy 워커로 보낸다
  var ALARM_LEAD_DEFAULT = 5, ALARM_LEAD_MIN = 1, ALARM_LEAD_MAX = 60;

  var S = {
    person: null,
    tab: 'mine',
    index: [],          // [{date, weekday, routes}]
    data: {},           // date -> 배차 JSON (관리자 수정을 덮어쓴 것) | null
    raw: {},            // date -> 카페 원본 배차 JSON (수정 되돌리기용)
    loading: {},
    config: null,
    vehicleClass: {},   // 차량 번호 -> '수소'·'전기'·'일반' (data/vehicle-class.json, 손으로 굽는 별도 파일) | 값 없는 차는 미정
    lookup: { date: null, route: null, shift: 'am', find: '', findDone: false, focus: null },   // find: 검색어, findDone: Enter·검색 버튼·음성으로 검색을 실행했는지, focus: 결과를 눌러 넘어온 차량 줄
    all: { date: null, route: 'all', find: '', cal: null },   // 전체시간표 화면
    menu: { data: null, raw: null, loading: false, week: 0 },  // 식단표 화면
    admin: { tab: 'cal' },   // 관리 탭: 'cal'(월배차 달력) | 'changes'(변경 이력) | 'live'(실시간 버스 위치)
    changes: { data: null, loading: false },   // data/changes.json (배차 데이터 변경 이력)
    live: { route: '189-1', auto: false, loading: false, lastAt: '', err: '', info: '', cars: [],
      map: null, layer: null, mapLoading: false, mapFailed: false, mapRetry: false, timer: null, lastFetchMs: 0, _leafletP: null },
    open: null,
    alarm: { state: 'off', busy: false, pending: '', testing: false, saving: false, note: '', noteKind: '', lead: ALARM_LEAD_DEFAULT, sub: null },
    setupMe: false,     // 이름 시트가 '내 이름 고르기' 모드인지
    popupDate: null,    // 전체 조회 달력에서 날짜를 눌러 연 '내 배차' 팝업의 날짜
    popupKey: null,     // 팝업 본문을 다시 그릴 필요가 있는지 비교하는 값
    booted: false
  };

  /* ---------------- 유틸 ---------------- */
  function $(sel) { return document.querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function norm(s) { return String(s == null ? '' : s).replace(/[\s?？]/g, ''); }
  /* 전체 조회 아래 카드에서 순번·차량번호의 숫자만 빨갛게 보이도록 감싼다. */
  function redDigits(s) {
    return esc(s).replace(/\d+/g, '<span class="vehnum">$&</span>');
  }
  /* 차량 구분 배지(수소·전기·일반) — data/vehicle-class.json 에 값이 있는 차량에만 붙인다.
     그 파일은 사람이 손으로 굽는 별도 파일이며(build_data.py 결과물 아님), 값이 없는 차량은 미정이라 아무것도 그리지 않는다.
     배차표에는 같은 차가 4자리(예: 1864)로도, 인쇄 표기대로 2~3자리(예: 64)로도 적히므로
     1) 번호가 그대로 키로 있으면 그것을 쓰고,
     2) 없으면 분류 키가 이 번호로 끝나는 경우(64 → 1864)에만 쓴다.
        걸린 키들의 분류가 서로 다르면(예: 70 → 1870 전기 · 2770 수소) 추측하지 않고 배지를 생략한다. */
  var _vehKeyRoutes = null;
  /* 차량 번호 키가 어느 노선에 다니는 차인지 — 같은 끝자리 차가 둘일 때(70 → 1870·2770) 노선으로 가른다 */
  function vehKeyRoutes(kk) {
    if (!_vehKeyRoutes) {
      _vehKeyRoutes = {};
      Object.keys(S.data || {}).forEach(function (ds) {
        var d = S.data[ds];
        (d.routes || []).forEach(function (r) {
          (r.vehicles || []).forEach(function (v) {
            var n = String(v.vehicle == null ? '' : v.vehicle).replace(/\s+/g, '');
            if (!n) return;
            var m = _vehKeyRoutes[n] || (_vehKeyRoutes[n] = {});
            m[r.route] = 1;
          });
        });
      });
    }
    return _vehKeyRoutes[kk] || null;
  }
  function vehClassOf(vehicle, route) {
    var k = String(vehicle == null ? '' : vehicle).replace(/\s+/g, '');
    if (!k || !S.vehicleClass) return '';
    if (Object.prototype.hasOwnProperty.call(S.vehicleClass, k)) {
      var e = S.vehicleClass[k];
      if (e === '수소' || e === '전기' || e === '일반') return e;
    }
    if (!/^\d{2,}$/.test(k)) return '';
    var hit = '', hitKey = '', clash = false;
    var keys = Object.keys(S.vehicleClass);
    for (var i = 0; i < keys.length; i++) {
      var kk = keys[i];
      if (kk.length <= k.length || !/^\d+$/.test(kk)) continue;
      if (kk.slice(-k.length) !== k) continue;
      var c = S.vehicleClass[kk];
      if (c !== '수소' && c !== '전기' && c !== '일반') continue;
      if (!hit) { hit = c; hitKey = kk; }
      else if (hit !== c) clash = true;
    }
    if (!clash) return hit;
    // 끝자리가 같은 차가 둘 이상 — 이 노선에 다니는 차로 가른다(70 → 115-1의 1870)
    if (!route) return '';
    for (var j = 0; j < keys.length; j++) {
      var kk2 = keys[j];
      if (kk2.length <= k.length || !/^\d+$/.test(kk2)) continue;
      if (kk2.slice(-k.length) !== k) continue;
      var c2 = S.vehicleClass[kk2];
      if (c2 !== '수소' && c2 !== '전기' && c2 !== '일반') continue;
      var rs = vehKeyRoutes(kk2);
      if (rs && rs[String(route)]) return c2;
    }
    return '';
  }
  function vehBadge(vehicle, route) {
    var c = vehClassOf(vehicle, route);
    if (!c) return '';
    return '<span class="vcls vcls-' + (c === '수소' ? 'h' : (c === '전기' ? 'e' : 'g')) + '">' + c + '</span>';
  }
  /* '차량 1821번' + 배지 (차량 번호가 없으면 회사명만, 배지 없음) */
  function vehLabel(vehicle, company, route) {
    return vehicle ? ('차량 ' + redDigits(vehicle) + '번' + vehBadge(vehicle, route)) : esc(company || '차량 정보 없음');
  }

  function storeGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  function ssGet(k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } }
  function ssSet(k, v) {
    try { if (v == null) window.sessionStorage.removeItem(k); else window.sessionStorage.setItem(k, v); } catch (e) {}
  }
  function storeJson(k, def) {
    var s = storeGet(k);
    if (!s) return def;
    try { var v = JSON.parse(s); return (v && typeof v === 'object') ? v : def; } catch (e) { return def; }
  }
  function storeJsonSet(k, v) { storeSet(k, JSON.stringify(v)); }
  function nowMs() { return new Date().getTime(); }

  function kstToday() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
    } catch (e) {
      var d = new Date();
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
  }
  function pdate(s) {
    var a = String(s).split('-').map(Number);
    return new Date(Date.UTC(a[0], a[1] - 1, a[2]));
  }
  function isoOf(d) { return d.toISOString().slice(0, 10); }
  function addDays(s, n) {
    var d = pdate(s); d.setUTCDate(d.getUTCDate() + n); return isoOf(d);
  }
  function wdOf(s) { return WD[pdate(s).getUTCDay()]; }
  function dLabel(s) { var a = String(s).split('-').map(Number); return a[1] + '/' + a[2]; }
  function mLabel(s) { var a = String(s).split('-').map(Number); return a[1] + '월 ' + a[2] + '일'; }
  function fullLabel(s) { return mLabel(s) + ' (' + wdOf(s) + ')'; }
  function mondayOf(s) {
    var d = pdate(s); var w = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - w); return isoOf(d);
  }
  function weekDays(mon) {
    var out = []; for (var i = 0; i < 7; i++) out.push(addDays(mon, i)); return out;
  }
  /* 몇 달 뒤 같은 일자 — 그 달에 없는 일자(31일 등)는 말일로 맞춘다 */
  function addMonthsClamped(s, n) {
    var a = String(s).split('-').map(Number);
    var y = a[0], mo = a[1] - 1 + n, day = a[2];
    var last = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return isoOf(new Date(Date.UTC(y, mo, Math.min(day, last))));
  }
  /* 그 주가 그 달의 몇째 주인지 — '12월 둘째 주' */
  function weekOfMonth(s) {
    var d = pdate(s);
    var first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    return Math.ceil((d.getUTCDate() + first.getUTCDay()) / 7);
  }
  function weekTitle(s) {
    var ko = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째'];
    var n = weekOfMonth(s);
    return (pdate(s).getUTCMonth() + 1) + '월 ' + (ko[n - 1] || (n + '째')) + ' 주 내 배차';
  }

  /* ---------------- 관리자 저장소·해시 ---------------- */
  /* SHA-256 (동기). HTTP·로컬 파일에서도 crypto.subtle 없이 쓸 수 있게 직접 계산한다. */
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function sha256Hex(str) {
    var rotr = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    var bytes = [], i, code;
    str = String(str == null ? '' : str);
    for (i = 0; i < str.length; i++) {
      code = str.charCodeAt(i);
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code < 0xd800 || code >= 0xe000) {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      } else {
        i++;
        var cp = 0x10000 + ((code - 0xd800) << 10) + (str.charCodeAt(i) - 0xdc00);
        bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      }
    }
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(0, 0, 0, 0, (bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    for (var off = 0; off < bytes.length; off += 64) {
      var w = [], t;
      for (i = 0; i < 16; i++) {
        t = off + i * 4;
        w[i] = (((bytes[t] << 24) | (bytes[t + 1] << 16) | (bytes[t + 2] << 8) | bytes[t + 3]) >>> 0);
      }
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        var s0 = (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) >>> 0;
        var s1 = (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)) >>> 0;
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        var ch = ((e & f) ^ ((~e) & g)) >>> 0;
        var t1 = (h + S1 + ch + SHA_K[i] + w[i]) >>> 0;
        var S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var hex = '';
    for (i = 0; i < 8; i++) hex += ('00000000' + H[i].toString(16)).slice(-8);
    return hex;
  }

  /* 배차표 수정 내역: {날짜: {노선: {차량키: {am, pm, trips:{회차:시각}}}}} */
  function overridesAll() { return storeJson(OVERRIDE_KEY, {}); }
  function vehKey(v) { return v && v.vehicle ? String(v.vehicle) : ('no' + (v ? v.no : '')); }

  /* 원본 위에 수정 내역을 덮어쓴다 (원본 JSON은 그대로 둔다) */
  function applyOverrides(ds, raw) {
    if (!raw) return raw;
    var day = overridesAll()[ds];
    if (!day) return raw;
    var out; try { out = JSON.parse(JSON.stringify(raw)); } catch (e) { return raw; }
    (out.routes || []).forEach(function (r) {
      var routeOv = day[r.route];
      if (!routeOv) return;
      (r.vehicles || []).forEach(function (v) {
        var o = routeOv[vehKey(v)];
        if (!o) return;
        if (o.am != null) v.am_driver = o.am || null;
        if (o.pm != null) v.pm_driver = o.pm || null;
        if (o.trips) {
          (v.trips || []).forEach(function (t) {
            var tv = o.trips[String(t.no)];
            if (tv != null && tv !== '') { t.depart = tv; t.derived = false; }
          });
        }
      });
    });
    return out;
  }

  /* 수정 내역을 바꾼 뒤 그 날 화면용 데이터를 다시 만든다 */
  function reapplyDay(ds) {
    if (!ds) return;
    if (Object.prototype.hasOwnProperty.call(S.raw, ds)) {
      S.data[ds] = applyOverrides(ds, S.raw[ds]);
    }
    S._prSig = null;   // 이름→노선 계산을 다시 한다
    S.popupKey = null; // 팝업도 다시 그린다
  }

  /* 공지사항 */
  function noticesAll() {
    var v = storeJson(NOTICE_KEY, []);
    return Object.prototype.toString.call(v) === '[object Array]' ? v : [];
  }
  function activeNotice() {
    var list = noticesAll().filter(function (n) { return n && n.active && (n.title || n.body); });
    list.sort(function (a, b) { return (b.stamp || 0) - (a.stamp || 0); });
    return list[0] || null;
  }
  function noticeBannerHtml() {
    var n = activeNotice();
    if (!n) return '';
    if (String(n.stamp || '') === (storeGet(NOTICE_SEEN_KEY) || '')) return '';
    return '<div class="noticecard" data-notice="' + esc(n.stamp || '') + '">' +
      '<div class="nhead"><span class="nico" aria-hidden="true">📢</span><span>공지사항</span>' +
      '<button class="nclose" type="button" data-nclose="1" aria-label="공지 접기">×</button></div>' +
      (n.title ? '<div class="ntitle">' + esc(n.title) + '</div>' : '') +
      (n.body ? '<div class="nbody">' + esc(n.body).replace(/\n/g, '<br>') + '</div>' : '') +
      '</div>';
  }

  /* 식단표 수정 내역을 입힌 주차 목록 */
  function menuWeeks() {
    var weeks = S.menu.raw || [];
    var edits = storeJson(MENU_EDIT_KEY, {});
    if (!Object.keys(edits).length) return weeks;
    return weeks.map(function (w) {
      var days = (w.days || []).map(function (d) {
        var e = edits[d.date];
        if (!e) return d;
        var nd = { date: d.date, dow: d.dow, breakfast: d.breakfast, lunch: d.lunch, dinner: d.dinner };
        if (Object.prototype.toString.call(e.lunch) === '[object Array]') nd.lunch = e.lunch;
        if (Object.prototype.toString.call(e.dinner) === '[object Array]') nd.dinner = e.dinner;
        return nd;
      });
      return { start: w.start, end: w.end, days: days };
    });
  }

  /* ---------------- 데이터 ---------------- */
  function loadConfig() {
    return fetch('data/app-config.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (c) { S.config = c || {}; return S.config; });
  }

  /* 차량 구분(수소·전기·일반) — data/vehicle-class.json. 손으로 굽는 별도 파일이라
     없거나 일부만 채워져 있어도 빈 객체로 두고 앱은 그대로 동작한다. */
  function loadVehicleClass() {
    return fetch('data/vehicle-class.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .catch(function () { return null; })
      .then(function (j) {
        var out = {};
        if (j && typeof j === 'object' && !Array.isArray(j)) {
          Object.keys(j).forEach(function (k) {
            var v = j[k];
            if (v === '수소' || v === '전기' || v === '일반') out[String(k).trim()] = v;
          });
        }
        S.vehicleClass = out;
        return out;
      });
  }

  function loadIndex() {
    return fetch('data/index.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .then(function (j) {
        var list = (j && j.dates) || [];
        S.index = list.map(function (x) {
          return typeof x === 'string' ? { date: x } : { date: x.date, routes: x.routes || [] };
        }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
        return S.index;
      })
      .catch(function () { return probeDates(); });
  }

  /* index.json 이 없을 때: 최근 날짜 파일을 직접 확인 */
  function probeDates() {
    var today = kstToday();
    var list = [];
    var checks = [];
    for (var i = -21; i <= 14; i++) {
      (function (ds) {
        checks.push(fetch('data/' + ds + '.json', { method: 'HEAD', cache: 'no-store' })
          .then(function (r) { if (r.ok) list.push({ date: ds }); })
          .catch(function () {}));
      })(addDays(today, i));
    }
    return Promise.all(checks).then(function () {
      list.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      S.index = list;
      return S.index;
    });
  }

  function loadDate(ds) {
    if (Object.prototype.hasOwnProperty.call(S.data, ds)) return Promise.resolve(S.data[ds]);
    return fetch('data/' + ds + '.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .catch(function () { return null; })
      .then(function (j) {
        S.raw[ds] = j;                       // 카페 원본은 따로 둔다
        S.data[ds] = applyOverrides(ds, j);  // 관리자 수정을 덮운 화면용 데이터
        return S.data[ds];
      });
  }

  /* 표 판독이 불확실한 줄인지 (이름 대신 노선·연번·교대로 표시) */
  function isUncertainRow(ds, route, no, shift) {
    var d = S.data[ds];
    if (!d) return false;
    var list = d.uncertain || [];
    for (var i = 0; i < list.length; i++) {
      var x = list[i];
      if (x && x.route === route && x.no === no && (!x.shift || x.shift === shift)) return true;
    }
    return false;
  }

  /* 교대 경계: 노선 기본값. 189·187 은 회차가 적은 차량이 한 회차 앞당겨진다(6회=3, 5회=2). */
  function boundaryOf(route, v) {
    var b = BOUNDARY[route];
    if (!b) return 0;
    if ((route === '189' || route === '187') && v && v.trips && v.trips.length) {
      return Math.max(1, v.trips.length - 3);
    }
    return b;
  }

  function tripList(v, shift, route) {
    var b = boundaryOf(route, v);
    var trips = v.trips || [];
    if (!b) return trips.slice();
    return trips.filter(function (t) { return shift === 'am' ? t.no <= b : t.no > b; });
  }

  function hasName(str, p) {
    if (!str) return false;
    var toks = String(str).split(/[\s,·、]+/);
    for (var i = 0; i < toks.length; i++) if (toks[i] && norm(toks[i]) === p) return true;
    return false;
  }

  function furloughHits(d, person) {
    var f = (d && d.furlough) || {};
    var p = norm(person);
    var hits = [];
    Object.keys(f).forEach(function (route) {
      if (route === '예비') return;
      var str = String(f[route] || '');
      if (!str) return;
      var parts = str.split('/');
      if (parts.length === 1) {
        if (hasName(parts[0], p)) hits.push({ route: route, shift: 'all' });
      } else {
        if (hasName(parts[0], p)) hits.push({ route: route, shift: 'am' });
        if (hasName(parts.slice(1).join('/'), p)) hits.push({ route: route, shift: 'pm' });
      }
    });
    return hits;
  }

  function reserveHit(d, person) {
    var f = (d && d.furlough) || {};
    return hasName(f['예비'] || '', norm(person));
  }

  /* 그 날 그 사람의 배차 상태 */
  function resolveDay(ds, person) {
    if (S.loading[ds]) return { kind: 'loading' };
    var d = S.data[ds];
    if (d === undefined || d === null) return { kind: 'nodata' };
    var p = norm(person);
    var items = [];
    (d.routes || []).forEach(function (r) {
      var hasB = !!BOUNDARY[r.route];
      (r.vehicles || []).forEach(function (v) {
        if (v.am_driver && norm(v.am_driver) === p) {
          items.push({
            route: r.route, vehicle: v.vehicle, company: v.company, shift: 'am', vno: v.no,
            driver: v.am_driver, trips: tripList(v, 'am', r.route), hasBoundary: hasB
          });
        }
        if (v.pm_driver && norm(v.pm_driver) === p) {
          items.push({
            route: r.route, vehicle: v.vehicle, company: v.company, shift: 'pm', vno: v.no,
            driver: v.pm_driver, trips: tripList(v, 'pm', r.route), hasBoundary: hasB
          });
        }
      });
    });
    if (items.length) return { kind: 'ok', items: items };
    var off = furloughHits(d, person);
    if (off.length) return { kind: 'off', hits: off };
    if (reserveHit(d, person)) return { kind: 'reserve' };
    return { kind: 'none' };
  }

  /* 달력 날짜 칸에 칠할 교대: 'am' | 'pm' | 'off' | '' (중립)
     오전과 오후에 같이 있는 날은 오후 색을 쓴다. */
  function calShift(ds, person) {
    if (!person) return '';
    var r = resolveDay(ds, person);
    if (r.kind === 'off') return 'off';
    if (r.kind !== 'ok') return '';
    var am = false, pm = false;
    r.items.forEach(function (it) {
      if (it.shift === 'pm') pm = true;
      else if (it.shift === 'am') am = true;
    });
    if (pm) return 'pm';
    if (am) return 'am';
    return '';
  }

  /* 이름 하나로 날짜·노선·교대를 함께 찾는다 (이름만 따로 놀지 않게) */
  function personSpot(ds, name) {
    var p = norm(name);
    if (!p || !ds) return null;
    var d = S.data[ds];
    if (!d || !d.routes) return null;
    for (var i = 0; i < d.routes.length; i++) {
      var vs = d.routes[i].vehicles || [];
      for (var j = 0; j < vs.length; j++) {
        var am = norm(vs[j].am_driver) === p, pm = norm(vs[j].pm_driver) === p;
        if (am || pm) {
          return { route: d.routes[i].route, shift: am ? 'am' : 'pm' };
        }
      }
    }
    /* 그 날 배차가 없어 휴무 명단에만 있어도 소속 노선은 알 수 있다
       (휴무일에도 그 사람 노선을 불러오게) */
    var off = furloughHits(d, name);
    if (off.length) {
      var sh = off[0].shift;
      return { route: off[0].route, shift: (sh === 'am' || sh === 'pm') ? sh : null, off: true };
    }
    /* 배차에도 휴무 명단에도 이름이 없으면 그 사람 소속 노선으로 보여 준다
       (표에 아직 안 적힌 날에도 다른 노선이 뜨지 않게) */
    var own = ownRoute(name);
    if (own) return { route: own.route, shift: null, own: true };
    return null;
  }

  /* 이름 → 소속 노선. 들어온 모든 날 자료에서 가장 많이 나온 노선을 그 사람 노선으로 본다. */
  function personRouteMap() {
    var last = S.index.length ? S.index[S.index.length - 1].date : '';
    var sig = S.index.length + '|' + last + '|' + Object.keys(S.data).length;
    if (S._prMap && S._prSig === sig) return S._prMap;
    var acc = {};
    Object.keys(S.data).forEach(function (ds) {
      var d = S.data[ds];
      if (!d || !d.routes) return;
      d.routes.forEach(function (r) {
        (r.vehicles || []).forEach(function (v) {
          [v.am_driver, v.pm_driver].forEach(function (n) {
            var p = norm(n);
            if (!p) return;
            var e = acc[p] || (acc[p] = { count: {}, total: 0 });
            e.count[r.route] = (e.count[r.route] || 0) + 1;
            e.total++;
          });
        });
      });
    });
    var out = {};
    Object.keys(acc).forEach(function (p) {
      var c = acc[p].count, best = null, bc = -1;
      Object.keys(c).forEach(function (rt) { if (c[rt] > bc) { bc = c[rt]; best = rt; } });
      out[p] = { route: best, count: bc, total: acc[p].total };
    });
    S._prMap = out;
    S._prSig = sig;
    return out;
  }

  function ownRoute(name) {
    var p = norm(name);
    if (!p || !S.index.length) return null;
    return personRouteMap()[p] || null;
  }

  /* 그 날 그 노선 표에 이 사람 이름이 있는지 */
  function inRoute(ds, route, name) {
    var d = S.data[ds], p = norm(name);
    if (!d || !d.routes || !p) return false;
    for (var i = 0; i < d.routes.length; i++) {
      if (d.routes[i].route !== route) continue;
      var vs = d.routes[i].vehicles || [];
      for (var j = 0; j < vs.length; j++) {
        if (norm(vs[j].am_driver) === p || norm(vs[j].pm_driver) === p) return true;
      }
    }
    return false;
  }

  function pickDate(today) {
    if (!S.index.length) return null;
    var dates = S.index.map(function (x) { return x.date; });
    if (dates.indexOf(today) >= 0) return today;
    for (var i = 0; i < dates.length; i++) if (dates[i] > today) return dates[i];
    return dates[dates.length - 1];
  }

  /* ---------------- 그리기: 내 배차 ---------------- */
  function tripHtml(t, big) {
    var time = t.depart ? t.depart : (t.raw || '—');
    if (big) {
      return '<span class="cell"><em>' + t.no + '회</em><strong>' + esc(time) + '</strong></span>';
    }
    return '<span class="tr"><b>' + t.no + '회</b>' + esc(time) + '</span>';
  }

  function cardHtml(ds, opts) {
    var info = resolveDay(ds, S.person);
    var isToday = (ds === opts.todayDate);
    /* 그 날 교대가 모두 한 쪽일 때 카드 전체를 그 교대 색으로.
       내 배차 목록은 당일 오전 카드만, 전체 조회 날짜 팝업은 그 날 카드 모두(오전 연두·오후 파랑). */
    var shiftCls = '';
    if ((isToday || opts.shiftTint) && info.kind === 'ok' && info.items.length) {
      var sh0 = info.items[0].shift;
      var same = info.items.every(function (x) { return x.shift === sh0; });
      if (same && sh0 === 'am') shiftCls = ' am';
      /* 오후는 오늘 카드(.card.today)가 이미 파랑이라 오늘 아닌 팝업 카드에만 붙인다 */
      else if (opts.shiftTint && !isToday && same && sh0 === 'pm') shiftCls = ' pm';
    }
    var cls = 'card' + (isToday ? ' today' : '') + shiftCls;
    var dateBit = '<span class="cdate">' + fullLabel(ds) + '</span>';

    if (info.kind === 'loading') {
      return '<div class="' + cls + ' empty"><div class="ctop">' + dateBit +
        '<span class="pill">불러오는 중</span></div></div>';
    }
    if (info.kind === 'nodata') {
      var future = ds > kstToday();
      return '<div class="' + cls + ' empty"><div class="ctop">' + dateBit +
        '<span class="pill">' + (future ? '배차표 준비 중' : '배차표 없음') + '</span></div>' +
        '<div class="cnote">' + (future ? '이 날 표가 아직 카페에 올라오지 않았습니다.'
          : '이 날짜 배차표가 아직 없습니다.') + '</div></div>';
    }
    if (info.kind === 'off') {
      return '<div class="' + cls + ' empty offcard"><div class="ctop">' + dateBit +
        '<span class="pill pill-off">휴무</span></div>' +
        '<div class="cnote">이 날은 배차가 없습니다.</div></div>';
    }
    if (info.kind === 'reserve') {
      return '<div class="' + cls + ' empty"><div class="ctop">' + dateBit +
        '<span class="pill">예비</span></div>' +
        '<div class="cnote">예비 명단에 있습니다. 배차는 당일 정해질 수 있습니다.</div></div>';
    }
    if (info.kind === 'none') {
      return '<div class="' + cls + ' empty offcard"><div class="ctop">' + dateBit +
        '<span class="pill pill-off">휴무</span></div>' +
        '<div class="cnote">이 날은 배차가 없습니다.</div></div>';
    }

    var pills = info.items.map(function (it) {
      return (it.vno ? '<span class="pill pill-seq">순번 ' + redDigits(it.vno) + '</span>' : '') +
        '<span class="pill pill-shift ' + (it.shift === 'am' ? 'pill-am' : 'pill-pm') + '">' + (it.shift === 'am' ? '오전' : '오후') + '</span>';
    }).join('');
    /* popupBig: 전체 조회 달력에서 날짜를 눌러 여는 팝업용.
       회차 줄을 처음부터 큰 글씨(citem open)로 펼쳐 그리고, 작은 목록(.ctrips) 단계를 두지 않는다.
       citem tap 이 없으므로 눌러도 접히지 않는다. 내 배차 탭·아래 배차표는 이 옵션 없이 그대로 그린다. */
    var popBig = !!opts.popupBig;
    var body = info.items.map(function (it) {
      var meta = esc(it.route) + '번 · ' + (it.vno ? ('순번 ' + redDigits(it.vno) + ' · ') : '') + vehLabel(it.vehicle, it.company, it.route);
      var trips = it.trips.length
        ? it.trips.map(function (t) { return tripHtml(t, false); }).join('')
        : '<span class="hint">이 교대 회차 없음</span>';
      var bigTrips = it.trips.length
        ? '<div class="cbig">' + it.trips.map(function (t) { return tripHtml(t, true); }).join('') + '</div>'
        : '';
      var extra = '';
      if (!it.hasBoundary) {
        extra = '<div class="cnote">이 노선은 표에 교대 구분선이 없어 전체 회차를 표시합니다.</div>';
      }
      if (isUncertainRow(ds, it.route, it.vno, it.shift)) {
        extra += '<div class="cnote">이 줄은 이름 판독이 불확실합니다(다른 이름일 수 있음).</div>';
      }
      var clickable = it.trips.length && !popBig;
      return '<div class="citem' + (it.trips.length ? (popBig ? ' open' : ' tap') : '') + '"' +
        (clickable ? ' role="button" tabindex="0"' : '') +
        '><div class="cmeta">' + meta + '</div>' +
        (popBig && it.trips.length ? '' : '<div class="ctrips' + ((it.trips.length === 2 || it.trips.length === 3) ? ' spread' : '') + '">' + trips + '</div>') +
        bigTrips + extra + '</div>';
    }).join('');

    return '<div class="' + cls + '"><div class="ctop">' + dateBit +
      (isToday ? '<span class="pill pill-today">오늘</span>' : '') +
      '<span class="cspacer"></span>' + pills + '</div>' + body + '</div>';
  }

  function renderMine() {
    var wrap = $('#mine');
    var notice = noticeBannerHtml();
    /* 아직 이 기기의 내 이름을 고르지 않았다면 배차 대신 안내만 */
    if (!S.person) {
      wrap.innerHTML = notice + '<div class="emptybox">위의 <b>이름 고르기</b>를 눌러 내 이름을 골라 주세요.' +
        '<br>고르면 내 배차가 여기에 나옵니다.</div>';
      $('#mineFoot').innerHTML = '';
      return;
    }
    var today = kstToday();
    var todayDate = pickDate(today);
    if (!todayDate) {
      wrap.innerHTML = notice + '<div class="loading">배차 데이터를 불러오는 중…</div>';
      $('#mineFoot').innerHTML = '';
      return;
    }
    var html = notice;
    html += '<h2 class="grouphead"><span>' +
      (todayDate === today ? '오늘 내 배차' : '가장 가까운 날 내 배차') +
      '</span><span class="grange">' + esc(S.person) + ' 님</span></h2>';
    html += cardHtml(todayDate, { todayDate: todayDate });

    /* 오늘(첫 카드)부터 한 달 뒤까지 — 카페에 배차표가 올라온 날만 주 단위로 보여 준다 */
    var from = todayDate > today ? todayDate : today;
    var end = addMonthsClamped(today, 1);
    var have = {};
    S.index.forEach(function (x) { have[x.date] = true; });

    var mon = mondayOf(today);
    var titles = ['이번 주 내 배차', '다음 주 내 배차', '그다음 주 내 배차'];
    for (var w = 0; w < 6; w++) {
      var monW = addDays(mon, w * 7);
      if (monW > end) break;
      var days = weekDays(monW).filter(function (d) { return d > from && d <= end && have[d]; });
      if (!days.length) continue;   /* 표가 안 올라온 주는 제목도 그리지 않는다 */
      html += '<h2 class="grouphead"><span>' + (w < titles.length ? titles[w] : weekTitle(monW)) +
        '</span><span class="grange">' +
        dLabel(days[0]) + '~' + dLabel(days[days.length - 1]) + '</span></h2>';
      html += days.map(function (d) { return cardHtml(d, { todayDate: null }); }).join('');
    }
    wrap.innerHTML = html;

    var first = S.index.length ? S.index[0].date : '';
    var last = S.index.length ? S.index[S.index.length - 1].date : '';
    var foot = '카드를 누르면 회차 시간이 크게 보입니다. 다시 누르면 원래대로 돌아갑니다.';
    if (first && last) foot += '<br><b>배차 데이터</b> ' + dLabel(first) + '~' + dLabel(last) +
      ' (' + S.index.length + '일치) · 휴무는 그 날 배차표의 휴무 명단을 근거로 표시합니다.';
    $('#mineFoot').innerHTML = foot;
  }

  /* ---------------- 날짜 팝업: 내 배차만 ---------------- */
  /* 전체 조회 달력에서 날짜를 누를 때만 연다. 아래 배차표는 그대로 둔다. */
  function popupDataKey(ds) {
    return ds + '|' + (S.person || '') + '|' +
      (S.loading[ds] ? 'L' : (Object.prototype.hasOwnProperty.call(S.data, ds) ? 'D' : 'N'));
  }

  function renderDayPopup() {
    var wrap = $('#dayPopup');
    if (!wrap) return;
    var ds = S.popupDate;
    if (!ds) {
      wrap.hidden = true;
      document.body.classList.remove('popopen');
      S.popupKey = null;
      return;
    }
    $('#dayPopupSub').textContent = fullLabel(ds) + (S.person ? ' · ' + S.person + ' 님' : '');
    var key = popupDataKey(ds);
    if (key !== S.popupKey) {
      S.popupKey = key;
      $('#dayPopupBody').innerHTML = S.person
        ? cardHtml(ds, { todayDate: kstToday(), shiftTint: true, popupBig: true })
        : '<div class="emptybox">위의 <b>이름 고르기</b>로 내 이름을 고르면 내 배차가 팝업으로 보입니다.</div>';
    }
    wrap.hidden = false;
    document.body.classList.add('popopen');
  }

  function openDayPopup(ds) {
    if (!ds) return;
    /* 내 이름을 아직 고르지 않았으면 띄울 내 배차가 없다 */
    if (!S.person) { closeDayPopup(); return; }
    S.popupDate = ds;
    /* 그 날 배차표를 아직 안 받았으면 받아서 그린다 (자료가 있다고 표시된 날만) */
    var inIndex = S.index.some(function (x) { return x.date === ds; });
    if (inIndex && !Object.prototype.hasOwnProperty.call(S.data, ds) && !S.loading[ds]) {
      S.loading[ds] = true;
      loadDate(ds).then(function () {
        delete S.loading[ds];
        if (S.tab === 'lookup') renderLookup();
        if (S.popupDate === ds) renderDayPopup();
      });
    }
    renderDayPopup();
    var btn = $('#dayPopupClose');
    if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) {} }
  }

  function closeDayPopup() {
    if (!S.popupDate) return;
    S.popupDate = null;
    renderDayPopup();
  }

  /* ---------------- 그리기: 조회 ---------------- */
  function maxTripNo(r) {
    var m = 0;
    (r.vehicles || []).forEach(function (v) {
      (v.trips || []).forEach(function (t) { if (t.no > m) m = t.no; });
    });
    return m;
  }

  function ensureLookup() {
    if (!S.index.length) return;
    var dates = S.index.map(function (x) { return x.date; });
    if (!S.lookup.date) {
      var today = kstToday();
      S.lookup.date = dates.indexOf(today) >= 0 ? today : dates[0];
    }
    if (!S.lookup.route) S.lookup.route = '189-1';
    if (dates.indexOf(S.lookup.date) >= 0) {
      var d = S.data[S.lookup.date];
      if (d && d.routes) {
        var have = d.routes.map(function (r) { return r.route; });
        if (have.indexOf(S.lookup.route) < 0) {
          var keep = S.person ? (personSpot(S.lookup.date, S.person) || {}).route : null;
          S.lookup.route = keep || have[0] || null;
        }
      }
    }
  }

  /* 달 이동 — ◀ ▶ 버튼과 좌우 스와이프가 함께 쓴다 */
  function goLookupMonth(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return;
    S.lookup.cal = ym;
    if ((S.lookup.date || '').slice(0, 7) !== ym) {
      var pick = null;
      S.index.forEach(function (x) { if (!pick && x.date.slice(0, 7) === ym) pick = x.date; });
      S.lookup.date = pick || (kstToday().slice(0, 7) === ym ? kstToday() : ym + '-01');
      S.lookup.route = null;
    }
    S.open = null;
    ensureLookup();
    renderLookup();
  }

  /* 달을 몇 달 옆으로 옮긴 'YYYY-MM' */
  function shiftYm(ym, by) {
    var y = parseInt(ym.slice(0, 4), 10);
    var m = parseInt(ym.slice(5, 7), 10);
    return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
  }

  /* ---------------- 차량 번호 검색 (전체 조회) ---------------- */
  /* 검색어 — 숫자(차량 번호)와 기사 이름을 같은 입력칸에서 찾는다.
     공백·하이픈·꼬리말('번'·'호')을 뺀 나머지가 숫자뿐이면 차량 번호, 아니면 기사 이름 검색. */
  function searchRaw() { return String(S.lookup.find == null ? '' : S.lookup.find).trim(); }
  function vehQuery() {
    var raw = searchRaw();
    if (!raw) return '';
    var t = raw.replace(/[\s\-]/g, '').replace(/[번호]$/, '');
    return /^\d+$/.test(t) ? t : '';
  }
  function nameQuery() { return vehQuery() ? '' : searchRaw(); }
  function hasSearch() { return !!(vehQuery() || nameQuery()); }
  function vehDigits(x) { return String(x == null ? '' : x).replace(/\D/g, ''); }

  /* 차량 번호가 표에 인쇄되는 형태들. 4자리 차는 앞 두 자리(18)를 떼고 적히고(1870 → 70),
     27으로 시작하는 차는 앞 한 자리를 떼고 적힌다(2770 → 770). 그래서 70을 치면 1870만 걸리고
     다른 차 770은 걸리지 않는다. */
  function vehForms(num) {
    var out = [num];
    if (/^18\d{2}$/.test(num)) out.push(num.slice(-2));
    else if (/^27\d{2}$/.test(num)) out.push(num.slice(-3));
    return out;
  }
  /* 같은 차를 표에 다르게 적은 형태를 하나로 맞춘다 — 1870과 70, 2770과 770은 같은 차다.
     어느 쪽으로 쳐도 그 차가 다 찾아지게. */
  function vehCanon(num) {
    if (/^18\d{2}$/.test(num)) return num.slice(-2);
    if (/^27\d{2}$/.test(num)) return num.slice(-3);
    return num;
  }

  /* 그 날짜 배차표 전체 노선에서 차량 번호가 검색어와 같은(또는 그 차의 인쇄 표기와 같은) 차량만 모은다.
     예: 85 → 85·1885 (중간에 85가 든 1853은 제외), 70 → 70·1870 (770은 제외). 숫자가 꼭 같은 번호를 먼저, 그 다음 노선 순서·순번 순. */
  function vehResults(d, q) {
    var out = [];
    if (!d || !d.routes || !q) return out;
    var order = {};
    ROUTES.forEach(function (r, i) { order[r] = i; });
    d.routes.forEach(function (r, ri) {
      (r.vehicles || []).forEach(function (v) {
        var num = vehDigits(v.vehicle);
        if (!num || vehCanon(num) !== vehCanon(q)) return;
        out.push({
          route: r.route, v: v,
          exact: num === q ? 0 : 1,
          rorder: order[r.route] == null ? 90 + ri : order[r.route]
        });
      });
    });
    out.sort(function (a, b) {
      if (a.exact !== b.exact) return a.exact - b.exact;
      if (a.rorder !== b.rorder) return a.rorder - b.rorder;
      return (a.v.no || 0) - (b.v.no || 0);
    });
    return out;
  }

  /* 기사 이름으로 차량 찾기 — 그 날짜 배차표 전체 노선에서 오전·오후 기사 이름(공백·물음표 무시)이
     검색어와 꼭 같은 차량만. '김동우' → 김동우만(김동우1 제외), '병수' → 0대.
     노선 순서·순번 순. */
  function nameResults(d, q) {
    var out = [];
    if (!d || !d.routes || !q) return out;
    var nq = norm(q);
    if (!nq) return out;
    var order = {};
    ROUTES.forEach(function (r, i) { order[r] = i; });
    d.routes.forEach(function (r, ri) {
      (r.vehicles || []).forEach(function (v) {
        var am = norm(v.am_driver || ''), pm = norm(v.pm_driver || '');
        var hitAm = !!am && am === nq;
        var hitPm = !!pm && pm === nq;
        if (!hitAm && !hitPm) return;
        out.push({
          route: r.route, v: v,
          hitAm: hitAm, hitPm: hitPm,
          rorder: order[r.route] == null ? 90 + ri : order[r.route]
        });
      });
    });
    out.sort(function (a, b) {
      if (a.rorder !== b.rorder) return a.rorder - b.rorder;
      return (a.v.no || 0) - (b.v.no || 0);
    });
    return out;
  }

  /* 검색을 마치면 휴대폰 가상 자판을 내린다. blur() 만으로 안 내려가는 안드로이드 자판(Gboard·삼성 키보드)
     때문에 입력칸을 잠깐 readonly 로 바꿔 다시 blur 하고, 버튼에 남은 포커스도 풀어 둔다. */
  function hideVehKeyboard() {
    var vin = $('#vehSearch');
    try {
      var ae = document.activeElement;
      if (ae && ae !== document.body && ae.blur) ae.blur();
    } catch (e) {}
    if (vin) {
      try { vin.blur(); } catch (e0) {}
      try {
        if (document.activeElement === vin) {
          vin.setAttribute('readonly', 'readonly');
          vin.blur();
          setTimeout(function () { try { vin.removeAttribute('readonly'); } catch (e2) {} }, 150);
        }
      } catch (e1) {}
    }
    try {
      var a2 = document.activeElement;
      if (a2 && a2 !== document.body && a2.blur) a2.blur();
    } catch (e3) {}
  }

  /* 검색 중에는 고른 날짜 위에 ◀ ▶로 하루씩 옮겨 가며 같은 번호를 찾아볼 수 있게 */
  function vehDateHtml(ds) {
    var dp = ds.split('-').map(Number);
    var txt = dp[1] + '월 ' + dp[2] + '일 ' + wdOf(ds) + '요일' +
      (ds === kstToday() ? ' · 오늘' : '');
    var dates = S.index.map(function (x) { return x.date; });
    var i = dates.indexOf(ds);
    var prev = i > 0 ? dates[i - 1] : '';
    var next = (i >= 0 && i < dates.length - 1) ? dates[i + 1] : '';
    return '<button type="button" class="dnav" data-vday="' + prev + '"' + (prev ? '' : ' disabled') +
      ' aria-label="이전 날짜">◀</button>' +
      '<span class="dtxt">' + esc(txt) + '</span>' +
      '<button type="button" class="dnav" data-vday="' + next + '"' + (next ? '' : ' disabled') +
      ' aria-label="다음 날짜">▶</button>';
  }

  function vehGoDate(ds) {
    if (!ds) return;
    hideVehKeyboard();
    S.lookup.findDone = true;
    S.lookup.date = ds;
    S.lookup.cal = ds.slice(0, 7);
    S.lookup.focus = null;
    S.open = null;
    if (!Object.prototype.hasOwnProperty.call(S.data, ds) && !S.loading[ds]) {
      S.loading[ds] = true;
      renderLookup();
      loadDate(ds).then(function () {
        delete S.loading[ds];
        if (S.tab === 'lookup') renderLookup();
      });
      return;
    }
    renderLookup();
  }

  /* 검색 결과 카드의 한 교대 칸 — '오전 1~N회'/'오후 N+1~M회' 라벨, 기사 이름(없으면 없음),
     그 기사 교대 회차(tripList 기준)만 보여 준다. 기사가 없으면 회차도 비운다. */
  function vehShiftHtml(ds, route, v, shift, b, lastNo, hit) {
    var drv = shift === 'am' ? v.am_driver : v.pm_driver;
    var sname = shift === 'am' ? '오전' : '오후';
    var unc = !!drv && isUncertainRow(ds, route, v.no, shift);
    var st = drv ? tripList(v, shift, route) : [];
    var range;
    if (!BOUNDARY[route]) range = sname + ' 전체 회차';
    else if (shift === 'am') range = '오전 1~' + b + '회';
    else range = '오후 ' + (b + 1) + '~' + (lastNo > b ? lastNo : b + 1) + '회';
    var tripsHtml = '';
    if (drv) {
      tripsHtml = st.length
        ? '<div class="rtrips' + ((st.length === 2 || st.length === 3) ? ' spread' : '') + '">' +
          st.map(function (t) { return tripHtml(t, false); }).join('') + '</div>'
        : '<div class="rtrips"><span class="hint">회차 없음</span></div>';
    }
    return '<div class="vshift ' + shift + (hit ? ' hit' : '') + '">' +
      '<div class="vsheadd"><span class="vslab">' + range + '</span>' +
      '<span class="vdrv"><span class="pill pill-' + shift + '">' + sname + '</span>' +
      (drv ? '<b>' + esc(drv) + '</b>' + (unc ? '<span class="qmark">?</span>' : '') : '<span class="muted">없음</span>') +
      '</span></div>' + tripsHtml + '</div>';
  }

  /* 한 자리만 입력하면 앞에 0을 붙여 두 자리로 본다 (5 → 05 차량만 찾는다. 끝자리 5인 25·85 등은 찾지 않음) */
  function vehMatchQ(q) {
    q = String(q == null ? '' : q);
    return q.length === 1 ? ('0' + q) : q;
  }

  /* 검색 결과 — 그 날짜 배차표의 모든 노선에서 찾은 차량을 기존 배차 행과 같은 카드 모양으로
     노선·차량 번호를 위에 두고, 오전 기사 회차와 오후 기사 회차를 한 목록으로 합치지 않고
     각각의 교대 칸에 나눠 보여 준다. */
  /* 검색 결과 — 그 날짜 배차표의 모든 노선에서 찾은 차량을 기존 배차 행과 같은 카드 모양으로
     노선·차량 번호를 위에 두고, 오전 기사 회차와 오후 기사 회차를 한 목록으로 합치지 않고
     각각의 교대 칸에 나눠 보여 준다. q(숫자)면 차량 번호, nq 면 기사 이름으로 찾는다. */
  function renderSearchResults(ds, d, q, nq) {
    var box = $('#rows'), head = $('#listHead');
    var isName = !q;
    var mq = isName ? '' : vehMatchQ(q);
    var list = isName ? nameResults(d, nq) : vehResults(d, mq);
    var label = isName ? nq : mq;
    head.innerHTML = '<span>‘' + esc(label) + '’ 검색</span><span class="cnt">' + list.length + '대</span>';
    if (!list.length) {
      /* 타이핑 중에는 0건 안내를 보여 주지 않는다 — Enter·검색 버튼·음성 검색으로 실행했을 때만 안내 */
      if (!S.lookup.findDone) {
        box.innerHTML = '';
        head.innerHTML = '';
        $('#lookupFoot').innerHTML = '';
        return;
      }
      box.innerHTML = '<div class="emptybox">' + (isName
        ? '그 날짜에 ‘' + esc(nq) + '’ 기사님이 타는 차량이 없습니다.<br><small>이름은 정확히 일치해야 합니다. 철자를 확인하거나 ◀ ▶로 다른 날짜를 보세요.</small>'
        : '그 날짜에 끝자리 ‘' + esc(mq) + '’인 차량이 없습니다.<br><small>끝자리를 다시 확인하거나 ◀ ▶로 다른 날짜를 보세요.</small>') +
        '</div>';
      $('#lookupFoot').innerHTML = '';
      revealVehResults();
      return;
    }
    var html = list.map(function (it) {
      var v = it.v, route = it.route;
      var trips = v.trips || [];
      var b = boundaryOf(route, v);
      var lastNo = 0;
      trips.forEach(function (t) { if (t.no > lastNo) lastNo = t.no; });
      var veh = (v.no ? '순번 ' + redDigits(v.no) + ' · ' : '') + vehLabel(v.vehicle, v.company, route);
      return '<div class="row vres" data-route="' + esc(route) +
        '" data-vno="' + esc(v.no) + '" data-key="vres|' + esc(route) + '|' + esc(v.no) + '">' +
        '<div class="rowline"><span class="vroute">' + esc(route) + '번</span>' +
        '<span class="rowveh">' + veh + '</span></div>' +
        '<div class="vshifts">' + (!isName || it.hitAm ?
          vehShiftHtml(ds, route, v, 'am', b, lastNo, false) : '') +
        (!isName || it.hitPm ?
          vehShiftHtml(ds, route, v, 'pm', b, lastNo, false) : '') + '</div>' +
        '</div>';
    }).join('');
    box.innerHTML = html;
    $('#lookupFoot').innerHTML = '';
    revealVehResults();
    box.scrollTop = 0;
    fitVehList();
  }

  /* 검색 결과가 키보드·화면 아래에 가려 있으면 날짜줄과 첫 결과가 보이도록 스크롤한다.
     이미 보이면 건드리지 않는다 (입력 중 화면이 흔들리지 않게). */
  function revealVehResults() {
    /* 검색해도 화면을 저절로 스크롤하지 않는다 — 처음 전체 조회 화면처럼 손으로만 움직이게.
       입력칸은 화면 위에 붙어 있으니 자판이 올라와도 가리지 않는다. */
    var rb = $('#rows');
    if (rb) rb.scrollTop = 0;
    return;
    var dnav = $('#lookupDate');
    var field = document.querySelector('#viewLookup .vehfield');
    if (!dnav || !field || !dnav.classList.contains('vehdate')) return;
    var fr = field.getBoundingClientRect();
    var r = dnav.getBoundingClientRect();
    var vv = window.visualViewport;
    var pan = vv ? vv.offsetTop : 0;
    var visBottom = pan + (vv ? vv.height : window.innerHeight);
    var visTop = pan + fr.bottom;
    if (r.top >= visTop - 1 && r.bottom <= visBottom - 8) return;
    var y = Math.max(0, r.top + (window.pageYOffset || 0) - fr.height - 6);
    try { window.scrollTo({ top: y, behavior: 'smooth' }); }
    catch (e) { try { window.scrollTo(0, y); } catch (e2) {} }
  }

  /* 차량 검색 중: 결과 목록을 자판 위 남은 화면에 맞춰 그 안에서만 스크롤한다 (창은 스크롤하지 않음) */
  function fitVehList() {
    var box = $('#rows');
    if (!box) return;
    if (!document.body.classList.contains('vehsearching')) {
      box.style.maxHeight = ''; box.style.overflowY = '';
      box.style.webkitOverflowScrolling = ''; box.style.overscrollBehavior = '';
      return;
    }
    var vv = window.visualViewport;
    var visTop = vv ? vv.offsetTop : 0;
    var visH = vv ? vv.height : window.innerHeight;
    var top = box.getBoundingClientRect().top - visTop;
    var h = Math.round(visH - top - 12);
    if (!(h > 140)) h = 140;
    box.style.maxHeight = h + 'px';
    box.style.overflowY = 'auto';
    box.style.webkitOverflowScrolling = 'touch';
    box.style.overscrollBehavior = 'contain';
  }

  function vehApplyFocus() {
    if (!S.lookup.focus) return;
    var key = S.lookup.focus;
    S.lookup.focus = null;
    var rows = document.querySelectorAll('#rows .row');
    var el = null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-key') === key) { el = rows[i]; break; }
    }
    if (!el) return;
    el.classList.add('vhit');
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
    setTimeout(function () { el.classList.remove('vhit'); }, 3200);
  }

  function renderLookup() {
    var _rb = $('#rows'); if (_rb) { _rb.style.maxHeight=''; _rb.style.overflowY=''; }
    ensureLookup();
    var today = kstToday();

    /* 차량 번호 입력칸과 상태를 맞추고, 검색 중이면 아래 달력·노선·교대 칸은 접는다 */
    var vin = $('#vehSearch');
    if (vin && vin.value !== (S.lookup.find || '')) vin.value = S.lookup.find || '';
    var vl = $('#viewLookup');
    if (vl) vl.classList.toggle('searching', hasSearch());
    /* 검색 중에는 상단 머리글을 접고 차량 번호 입력칸을 화면 위에 고정한다 (키보드가 올라와도 입력칸이 남게).
       검색어를 다 지워 일반 조회로 돌아오면 달력이 보이게 맨 위로 올린다 (결과 카드로 넘어갈 때는 건드리지 않음). */
    var vcl = $('#vehClose'); if (vcl) vcl.hidden = !hasSearch();
    /* 차량 검색에서도 화면을 따로 바꾸지 않는다 — 내 배차 이름 검색과 같은 방식(그냥 입력칸·목록)으로 두면
       휴대폰 자판이 정상으로 뜬다. 예전의 머리글 접기·입력칸 고정은 쓰지 않는다. */
    document.body.classList.remove('vehsearching');
    var wasSearch = !!S.lookup._vehWas;
    var isSearch = hasSearch();
    S.lookup._vehWas = isSearch;
    /* 목록을 따로 스크롤하는 상자로 만들지 않는다 — 화면 전체만 스크롤되게 (이중 스크롤 방지) */
    document.body.classList.remove('vehsearching');
    if (wasSearch && !isSearch && !S.lookup.focus && (window.pageYOffset || 0) > 0) {
      try { window.scrollTo(0, 0); } catch (e) {}
    }

    /* 날짜 칩 */
    var dc = $('#dateChips');
    if (!S.index.length) {
      dc.innerHTML = '<span class="hint">날짜를 불러오는 중…</span>';
    } else {
      dc.innerHTML = calendarHtml('lookup', S.lookup.date, today);
      prefetchMonth('lookup');
    }

    /* 노선 칩 */
    var rc = $('#routeChips');
    var d = S.data[S.lookup.date];
    var have = [];
    if (d && d.routes) have = d.routes.map(function (r) { return r.route; });
    rc.innerHTML = ROUTES.map(function (r) {
      var ok = have.indexOf(r) >= 0;
      var on = r === S.lookup.route;
      return '<button type="button" class="chip' + (on ? ' on' : '') + (ok ? '' : ' off') +
        '" data-route="' + r + '"' + (ok ? '' : ' disabled aria-disabled="true"') + '>' + r +
        (ok ? '' : '<span class="w">준비 중</span>') + '</button>';
    }).join('');

    /* 오전/오후 */
    Array.prototype.forEach.call($('#shiftSeg').querySelectorAll('button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-shift') === S.lookup.shift);
      b.setAttribute('aria-selected', b.getAttribute('data-shift') === S.lookup.shift ? 'true' : 'false');
    });

    renderRows();
  }

  function renderRows() {
    var ds = S.lookup.date, route = S.lookup.route, shift = S.lookup.shift;
    var box = $('#rows');
    var head = $('#listHead');
    var dateEl = $('#lookupDate');
    var q = vehQuery();
    var nq = nameQuery();
    if (dateEl) {
      if (ds) {
        if (q || nq) {
          dateEl.classList.add('vehdate');
          dateEl.innerHTML = vehDateHtml(ds);
        } else {
          dateEl.classList.remove('vehdate');
          var dp = ds.split('-').map(Number);
          dateEl.textContent = dp[0] + '년 ' + dp[1] + '월 ' + dp[2] + '일 ' + wdOf(ds) + '요일' +
            (ds === kstToday() ? ' · 오늘' : '');
        }
      } else dateEl.textContent = '';
    }
    var d = ds ? S.data[ds] : undefined;
    var note = $('#lookupNote');
    note.hidden = true;
    note.className = 'personnote';
    note.innerHTML = '';

    if (!ds) { box.innerHTML = '<div class="loading">불러오는 중…</div>'; head.innerHTML = ''; return; }
    if (S.loading[ds]) {
      box.innerHTML = '<div class="loading">불러오는 중…</div>';
      head.innerHTML = '<span>' + dLabel(ds) + ' 배차표</span>';
      return;
    }
    if (!d) {
      head.innerHTML = '<span>' + fullLabel(ds) + '</span><span class="cnt">배차표 준비 중</span>';
      box.innerHTML = '<div class="emptybox">이 날짜 배차표가 아직 없습니다.<br>표가 올라오면 자동으로 채워집니다.</div>';
      $('#lookupFoot').innerHTML = '';
      return;
    }
    /* 차량 번호나 기사 이름을 입력한 때는 노선·교대와 상관없이 그 날짜 전체에서 찾는다 */
    if (q || nq) { renderSearchResults(ds, d, q, nq); return; }
    var r = null;
    (d.routes || []).forEach(function (x) { if (x.route === route) r = x; });
    if (!r) {
      head.innerHTML = '<span>' + fullLabel(ds) + ' · ' + esc(route || '') + '번</span><span class="cnt">준비 중</span>';
      box.innerHTML = '<div class="emptybox">' + fullLabel(ds) + ' 표에 ' + esc(route || '') +
        '번은 아직 옮겨 적지 않았습니다.<br>지금은 115-1·189-1 두 노선만 들어 있습니다.</div>';
      $('#lookupFoot').innerHTML = '';
      return;
    }

    var mx = maxTripNo(r);
    var bb = boundaryOf(route, (r.vehicles || [])[0]);
    var rangeTxt = BOUNDARY[route]
      ? (shift === 'am' ? '오전 1~' + bb + '회' : '오후 ' + (bb + 1) + '~' + mx + '회')
      : '전체 회차';
    head.innerHTML = '<span>' + esc(route) + '번 · ' + rangeTxt +
      (S.person ? ' · ' + esc(S.person) + ' 님' : '') + '</span><span class="cnt">' +
      (r.vehicles || []).length + '대</span>';

    var rows = (r.vehicles || []).slice().sort(function (a, b2) { return a.no - b2.no; });
    var p = norm(S.person);
    var html = rows.map(function (v) {
      var driver = shift === 'am' ? v.am_driver : v.pm_driver;
      var mine = !!driver && norm(driver) === p;
      var unc = isUncertainRow(ds, route, v.no, shift);
      var trips = tripList(v, shift, route);
      var key = ds + '|' + route + '|' + shift + '|' + v.no;
      var open = (S.open === key);
      var nameHtml = driver
        ? '<span class="rowname">' + esc(driver) + (unc ? '<span class="qmark">?</span>' : '') + '</span>'
        : '<span class="rowname muted">이름 없음</span>';
      var veh = (v.no ? '순번 ' + redDigits(v.no) + ' · ' : '') + vehLabel(v.vehicle, v.company, route);
      var tripsHtml = trips.length
        ? trips.map(function (t) { return tripHtml(t, false); }).join('')
        : '<span class="hint">이 교대 회차 없음</span>';
      var bigHtml = trips.map(function (t) { return tripHtml(t, true); }).join('');
      var unsure = unc
        ? '<div class="rowunsure">이 줄은 표 판독이 불확실합니다. 다른 이름일 수 있습니다.</div>'
        : '';
      return '<div class="row' + (mine ? ' mine' : '') + (mine && shift === 'am' ? ' am' : '') + (open ? ' open' : '') + '" role="button" tabindex="0" data-key="' +
        esc(key) + '"><div class="rowline">' + nameHtml +
        '<span class="rowveh">' + veh + '</span>' +
        (mine ? '<span class="badge">내 배차</span>' : '') + '</div>' +
        '<div class="rtrips' + ((trips.length === 2 || trips.length === 3) ? ' spread' : '') + '">' + tripsHtml + '</div>' +
        '<div class="rbig">' + bigHtml + '</div>' + unsure + '</div>';
    }).join('');

    box.innerHTML = html || '<div class="emptybox">이 교대에 근무자가 없습니다.</div>';
    vehApplyFocus();

    var footLines = [];
    if (!BOUNDARY[route]) footLines.push('이 노선은 표에 오전/오후 굵은 구분선이 없어 차량 전체 회차를 보여줍니다.');
    if (S.person && furloughHits(d, S.person).length) {
      note.className = 'personnote';
      note.innerHTML = esc(S.person) + ' 님은 이 날 <b>휴무</b>입니다.' +
        '<small>휴무일에도 소속 ' + esc(route || '') + '번 노선 표를 보여 드립니다.</small>';
      note.hidden = false;
      footLines.push(esc(S.person) + ' 님은 이 날 휴무입니다.');
    } else if (S.person && !inRoute(ds, route, S.person) && ownRoute(S.person) &&
      ownRoute(S.person).route === route) {
      note.className = 'personnote off';
      note.innerHTML = esc(S.person) + ' 님은 이 날 표에 이름이 없습니다.' +
        '<small>소속 ' + esc(route || '') + '번 노선 표를 보여 드립니다.</small>';
      note.hidden = false;
      footLines.push(esc(S.person) + ' 님은 이 날 표에 이름이 없어 소속 ' + esc(route) + '번 노선으로 보여 드립니다.');
    }
    $('#lookupFoot').innerHTML = footLines.join('<br>');
  }

  /* ---------------- 그리기: 전체시간표 ---------------- */
  /* 달력에서 보고 있는 달 1일~말일 + 그 달 밖 자료가 있으면 그 날짜까지 함께 보여 준다 */
  function calMonth(scope) {
    var box = S[scope];
    if (box.cal) return box.cal;
    box.cal = kstToday().slice(0, 7);
    return box.cal;
  }

  function monthDates(scope) {
    var ym = calMonth(scope || 'all');
    var y = parseInt(ym.slice(0, 4), 10);
    var m = parseInt(ym.slice(5, 7), 10);
    var first = new Date(Date.UTC(y, m - 1, 1));
    var last = new Date(Date.UTC(y, m, 0));
    var out = [];
    for (var d = new Date(first); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
      out.push(d.toISOString().slice(0, 10));
    }
    S.index.forEach(function (x) {
      if (out.indexOf(x.date) < 0) out.push(x.date);
    });
    out.sort();
    return out;
  }

  function calendarHtml(scope, ds, today) {
    var ym = calMonth(scope);
    var y = parseInt(ym.slice(0, 4), 10);
    var m = parseInt(ym.slice(5, 7), 10);
    var firstW = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var lastD = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var have = {};
    S.index.forEach(function (x) { if (x.date.slice(0, 7) === ym) have[x.date] = true; });

    var wd = ['일', '월', '화', '수', '목', '금', '토'];
    var cells = wd.map(function (w, i) {
      return '<div class="calwd' + (i === 0 ? ' sun' : (i === 6 ? ' sat' : '')) + '">' + w + '</div>';
    });
    for (var i = 0; i < firstW; i++) cells.push('<div class="calpad"></div>');
    for (var d = 1; d <= lastD; d++) {
      var dt = ym + '-' + (d < 10 ? '0' : '') + d;
      var cls = 'cald';
      if (have[dt]) cls += ' has';
      /* 고른 기사님의 그날 교대를 칸 색으로: 오전 연두 · 오후 파랑 · 휴무 빨강 */
      var sh = calShift(dt, S.person);
      var noname = false;
      if (sh) cls += ' ' + sh;
      else if (S.person && have[dt] && !S.loading[dt] &&
        Object.prototype.hasOwnProperty.call(S.data, dt) && S.data[dt]) { cls += ' noname'; noname = true; }
      if (dt === ds) cls += ' on';
      if (dt === today) cls += ' today';
      var shName = { am: ' 오전', pm: ' 오후', off: ' 휴무' }[sh] || (noname ? ' 휴무' : '');
      /* 칸 안에 오전 A / 오후 P / 휴무 휴 (월배차 계산기와 같은 표기).
         배차표는 있지만 그날 내 이름이 없는 날(빨강)도 계산기처럼 휴로 센다.
         배차가 아직 발표되지 않은 날은 아무 글자도 넣지 않는다. */
      var shTxt = { am: 'A', pm: 'P', off: '휴' }[sh] || (noname ? '휴' : '');
      cells.push('<button type="button" class="' + cls + '" data-date="' + dt + '"' +
        ' aria-label="' + fullLabel(dt) + shName + '">' +
        '<span class="dn">' + d + '</span>' +
        (shTxt ? '<span class="ds">' + shTxt + '</span>' : '') + '</button>');
    }

    var prev = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    var next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    /* 범례는 달력 아래 설명 문구 다음 줄에 색 점 + 글자로 (2026-12-07 병수 님 지시) */
    var legend = S.person
      ? '<div class="callegend footlegend"><span class="lg"><i class="sw am"></i>A 오전</span>' +
        '<span class="lgsep">·</span>' +
        '<span class="lg"><i class="sw pm"></i>P 오후</span>' +
        '<span class="lgsep">·</span>' +
        '<span class="lg"><i class="sw off"></i>휴무</span>' +
        '<span class="lgsep">·</span>' +
        '<span class="lg"><i class="sw na"></i>미게시</span></div>'
      : '';
    var foot = S.person
      ? '연두 A는 오전, 파랑 P는 오후, 빨강은 휴무이거나 그날 표에 내 이름이 없는 날(휴)입니다. 회색 칸은 배차표가 아직 발표되지 않은 날이에요. 점은 배차표가 있는 날입니다. 날짜를 누르면 그 날 시간표를 봅니다.'
      : '파란 날은 배차표가 들어온 날입니다. 날짜를 누르면 그 날 시간표를 봅니다. 달력은 좌우로 넘겨도 됩니다.';
    return '<div class="cal">' +
      '<div class="calhead">' +
      '<button type="button" class="calnav" data-cal="' + prev + '">◀</button>' +
      '<span class="calmonth">' + y + '년 ' + m + '월</span>' +
      '<button type="button" class="calnav" data-cal="' + next + '">▶</button>' +
      '</div>' +
      '<div class="calgrid">' + cells.join('') + '</div>' +
      '<div class="calfoot">' + foot + '</div>' +
      legend +
      '</div>';
  }

  /* 그 달에 실제로 있는(index에 있는) 날짜만 미리 받아 칸 색을 칠한다.
     표가 아직 없는 날은 요청하지 않는다(404 방지). */
  function prefetchMonth(scope) {
    if (!S.person || !S.index.length) return;
    var ym = calMonth(scope);
    var need = [];
    S.index.forEach(function (x) {
      if (x.date.slice(0, 7) !== ym) return;
      if (Object.prototype.hasOwnProperty.call(S.data, x.date)) return;
      if (S.loading[x.date]) return;
      need.push(x.date);
    });
    if (!need.length) return;
    need.forEach(function (ds) { S.loading[ds] = true; });
    Promise.all(need.map(function (ds) {
      return loadDate(ds).then(function () { delete S.loading[ds]; });
    })).then(function () {
      if (S.tab === 'lookup') renderLookup();
    });
  }

  function ensureAll() {
    if (!S.index.length) return;
    var dates = monthDates('all');
    if (!S.all.date || dates.indexOf(S.all.date) < 0) {
      var today = kstToday();
      S.all.date = dates.indexOf(today) >= 0 ? today : (S.index.length ? S.index[0].date : dates[0]);
    }
  }

  function shiftOfTrip(t, route, v) {
    var b = boundaryOf(route, v);
    if (!b) return null;
    return t.no <= b ? 'am' : 'pm';
  }

  function allEntries(d, routeFilter) {
    var out = [];
    if (!d || !d.routes) return out;
    d.routes.forEach(function (r) {
      if (routeFilter && routeFilter !== 'all' && r.route !== routeFilter) return;
      (r.vehicles || []).forEach(function (v) {
        (v.trips || []).forEach(function (t) {
          if (!t.depart) return;
          var sh = shiftOfTrip(t, r.route, v);
          var driver = sh === 'pm' ? (v.pm_driver || v.am_driver) : (sh === 'am' ? (v.am_driver || v.pm_driver)
            : (v.am_driver || v.pm_driver));
          out.push({
            time: t.depart, route: r.route, vehicle: v.vehicle, company: v.company,
            no: t.no, shift: sh, derived: !!t.derived, driver: driver || '',
            vno: v.no
          });
        });
      });
    });
    out.sort(function (a, b) {
      if (a.time !== b.time) return a.time < b.time ? -1 : 1;
      if (a.route !== b.route) return a.route < b.route ? -1 : 1;
      return a.vno - b.vno;
    });
    return out;
  }

  function renderAll() {
    ensureAll();
    var ds = S.all.date;
    var today = kstToday();

    /* 날짜 칩 (한 달 전체) */
    var dc = $('#allDateChips');
    if (!S.index.length) {
      dc.innerHTML = '<span class="hint">날짜를 불러오는 중…</span>';
    } else {
      var haveD = {};
      S.index.forEach(function (x) { haveD[x.date] = true; });
      dc.innerHTML = monthDates('all').map(function (dt) {
        var on = dt === ds;
        var ok = !!haveD[dt];
        return '<button type="button" class="chip' + (on ? ' on' : '') + (ok ? '' : ' off') +
          '" data-date="' + dt + '">' + dLabel(dt) + '<span class="w">' +
          (ok ? wdOf(dt) : wdOf(dt) + (dt < today ? ' 자료 없음' : ' 작업 중')) + '</span></button>';
      }).join('');
    }

    var d = ds ? S.data[ds] : undefined;
    var have = [];
    if (d && d.routes) have = d.routes.map(function (r) { return r.route; });
    if (!ds || (!have.length && !S.loading[ds])) S.all.route = 'all';

    /* 노선 칩 */
    $('#allRouteChips').innerHTML = ['all'].concat(ROUTES).map(function (r) {
      var isAll = r === 'all';
      var ok = isAll || have.indexOf(r) >= 0;
      var on = S.all.route === r;
      return '<button type="button" class="chip' + (on ? ' on' : '') + (ok ? '' : ' off') +
        '" data-route="' + r + '"' + (ok ? '' : ' disabled aria-disabled="true"') + '>' +
        (isAll ? '전체' : r) + (ok ? '' : '<span class="w">준비 중</span>') + '</button>';
    }).join('');

    var box = $('#allRows');
    var head = $('#allHead');
    if (!ds) { head.innerHTML = ''; box.innerHTML = '<div class="loading">불러오는 중…</div>'; $('#allFoot').innerHTML = ''; return; }
    if (S.loading[ds] && !d) {
      head.innerHTML = '<span>' + fullLabel(ds) + '</span>';
      box.innerHTML = '<div class="loading">불러오는 중…</div>';
      $('#allFoot').innerHTML = '';
      return;
    }
    if (!d) {
      head.innerHTML = '<span>' + fullLabel(ds) + '</span><span class="cnt">배차표 준비 중</span>';
      box.innerHTML = '<div class="emptybox">이 날짜 배차표가 아직 없습니다.</div>';
      $('#allFoot').innerHTML = '';
      return;
    }

    var list = allEntries(d, S.all.route);
    var q = norm(S.all.find || '');
    if (q) {
      var exact = list.filter(function (e) { return norm(e.vehicle || '') === q || norm(e.driver || '') === q; });
      list = exact.length ? exact : list.filter(function (e) {
        return norm(e.vehicle || '').indexOf(q) >= 0 || norm(e.driver || '').indexOf(q) >= 0;
      });
    }
    var p = norm(S.person);
    head.innerHTML = '<span>' + fullLabel(ds) + (q ? ' · 찾기' : ' 시간표') + '</span><span class="cnt">' +
      list.length + '회</span>';

    if (!list.length) {
      box.innerHTML = '<div class="emptybox">' + (q
        ? '‘' + esc(S.all.find) + '’ 에 해당하는 차량·이름이 없습니다.<br>차량번호를 다시 확인해 주세요.'
        : (S.all.route === 'all' ? '이 날짜 배차표에 옮겨 적은 회차가 없습니다.'
          : esc(S.all.route) + '번은 이 날짜 표에 아직 없습니다.<br>지금은 115-1·189-1 두 노선부터 들어 있습니다.')) +
        '</div>';
      $('#allFoot').innerHTML = '';
      return;
    }

    var rows = [];
    var lastHour = '';
    list.forEach(function (e) {
      var hour = e.time.slice(0, 2);
      if (hour !== lastHour) {
        rows.push('<div class="allhour">' + hour + '시</div>');
        lastHour = hour;
      }
      var mine = !!e.driver && norm(e.driver) === p;
      rows.push('<div class="arow' + (mine ? ' mine' : '') + '">' +
        '<b class="atime">' + esc(e.time) + '</b>' +
        '<span class="aveh"><b class="vnum">' + esc(e.vehicle ? (e.vehicle + '번') : (e.company || '—')) + '</b>' +
        '<span class="aroute">' + esc(e.route) + '</span></span>' +
        '<span class="aname">' + (e.driver ? esc(e.driver) : '<span class="muted">이름 없음</span>') + '</span>' +
        '<span class="ano">' + e.no + '회' +
        (e.shift ? '<i>' + (e.shift === 'am' ? '오전' : '오후') + '</i>' : '') + '</span>' +
        '</div>');
    });
    box.innerHTML = rows.join('');

    $('#allFoot').innerHTML =
      '내 이름(' + esc(S.person) + ')이 있는 회차는 파랗게 표시합니다.';
  }

  /* ---------------- 이름 시트 ---------------- */
  function allNames() {
    var set = {};
    Object.keys(S.data).forEach(function (ds) {
      var d = S.data[ds];
      if (!d || !d.routes) return;
      d.routes.forEach(function (r) {
        (r.vehicles || []).forEach(function (v) {
          if (v.am_driver) set[v.am_driver] = 1;
          if (v.pm_driver) set[v.pm_driver] = 1;
        });
      });
    });
    var arr = Object.keys(set);
    arr.sort(function (a, b) { return a.localeCompare(b, 'ko'); });
    var def = defaultPerson();
    if (arr.indexOf(def) < 0) arr.unshift(def);
    return arr;
  }
  function defaultPerson() {
    return (S.config && S.config.defaultPerson) || FALLBACK_PERSON;
  }

  function renderNameList(filter) {
    var q = norm(filter || '');
    var list = allNames().filter(function (n) { return !q || norm(n).indexOf(q) >= 0; });
    var cur = norm(S.person);
    var me = norm(storeGet(ME_KEY) || '');
    $('#nameList').innerHTML = list.length
      ? list.map(function (n) {
        var on = norm(n) === cur;
        var isMe = !!me && norm(n) === me;
        var badge = isMe ? '<span class="ck">내 이름</span>'
          : (on && !S.setupMe ? '<span class="ck">보는 중</span>' : '');
        return '<button type="button" class="nameitem' + (on || isMe ? ' cur' : '') + '" data-name="' + esc(n) + '">' +
          '<span>' + esc(n) + '</span>' + badge + '</button>';
      }).join('')
      : '<div class="emptybox">그런 이름이 없습니다.</div>';
  }

  /* openSheet('me') = 이 기기의 내 이름을 고르는 모드 */
  function openSheet(mode) {
    S.setupMe = (mode === 'me');
    $('#sheetWrap').hidden = false;
    $('#nameSearch').value = '';
    setHint('');
    syncSheetHead();
    renderNameList('');
    setTimeout(function () { try { $('#nameSearch').focus(); } catch (e) {} }, 60);
  }
  function closeSheet() {
    S.setupMe = false;
    $('#sheetWrap').hidden = true;
    syncSheetHead();
  }

  /* 시트 머리말·안내문·버튼 글자를 지금 모드에 맞춘다 */
  function syncSheetHead() {
    var t = $('#sheetTitle'), n = $('#sheetNote'), b = $('#sheetMeBtn');
    if (t) t.textContent = S.setupMe ? '내 이름 고르기' : '이름 선택';
    if (n) {
      n.hidden = !S.setupMe;
      n.textContent = '이 기기에서 내 배차를 볼 이름을 골라 주세요.';
    }
    if (b) b.textContent = S.setupMe ? '그만두기' : '내 이름 저장하기';
  }

  function setPerson(name) {
    if (!name) return;
    /* 이름 시트에서 다른 사람을 골라 봐도 '내 이름'은 바뀌지 않는다.
       앱을 다시 열면 항상 이 기기의 본인 이름으로 돌아온다. */
    S.person = name;
    focusPerson(name);
    closeSheet();
    render();
  }

  /* 고른 이름의 노선·교대로 전체 조회도 함께 맞춰 준다.
     (내 배차에서 이름을 고르면 전체 조회도 그 사람 기준으로 보이게)
     다만 날짜는 옮기지 않는다 — 전체 조회의 선택 날짜는 오늘(또는 사용자가 직접 고른 날)
     그대로 두고, 내 배차는 pickDate 가 그 사람의 가장 가까운 날을 따로 찾는다. */
  function focusPerson(name) {
    var p = norm(name);
    if (!p || !S.index.length) return;
    var today = kstToday();
    var dates = S.index.map(function (x) { return x.date; });
    var order = dates.filter(function (d) { return d >= today; })
      .concat(dates.filter(function (d) { return d < today; }).reverse());
    for (var i = 0; i < order.length; i++) {
      var d = S.data[order[i]];
      if (!d || !d.routes) continue;
      for (var r = 0; r < d.routes.length; r++) {
        var vs = d.routes[r].vehicles || [];
        for (var v = 0; v < vs.length; v++) {
          if (norm(vs[v].am_driver) === p || norm(vs[v].pm_driver) === p) {
            var spot = personSpot(order[i], name);
            S.lookup.route = d.routes[r].route;
            if (spot && spot.shift) S.lookup.shift = spot.shift;
            S.lookup.find = '';
            S.lookup.findDone = false;
            S.lookup.focus = null;
            S.all.route = d.routes[r].route;
            S.all.find = '';
            return;
          }
        }
      }
    }
  }

  /* '내 이름 고르기' 모드에서 고른 이름을 이 기기의 본인 이름으로 저장 */
  function setMyName(name) {
    if (!name) return;
    storeSet(ME_KEY, name);
    S.person = name;
    focusPerson(name);
    closeSheet();
    render();
  }

  /* 이 기기 사용자의 본인 이름. 처음 한 번 고른 이름을 기기에 저장해 두고
     앱을 열 때마다 이 값을 기준으로 삼는다. 아직 안 골랐으면 null. */
  function myName() {
    return storeGet(ME_KEY);
  }

  /* ---------------- 이름 음성 찾기 ---------------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var voice = null;

  function setHint(txt) {
    var el = $('#nameHint');
    if (!el) return;
    el.textContent = txt || '';
    el.hidden = !txt;
  }

  /* 들린 말에서 이름을 골라 준다. 딱 하나로 정해지면 바로 그 이름으로 바꾼다. */
  function voicePick(text) {
    var q = norm(text);
    if (!q) return false;
    var names = allNames();
    var hit = names.filter(function (n) { return norm(n) === q; });
    if (!hit.length) {
      hit = names.filter(function (n) {
        var a = norm(n);
        return a.indexOf(q) >= 0 || q.indexOf(a) >= 0;
      });
    }
    $('#nameSearch').value = text;
    renderNameList(text);
    if (hit.length === 1) {
      setHint('');
      /* '내 이름 저장하기' 중에 마이크로 찾은 경우에도 키보드로 골랐을 때처럼
         이 기기의 본인 이름으로 저장한다. */
      if (S.setupMe) setMyName(hit[0]); else setPerson(hit[0]);
      return true;
    }
    setHint(hit.length ? hit.length + '명 찾았어요. 하나를 눌러 주세요.' : '그런 이름이 없어요. 다시 말해 주세요.');
    return false;
  }

  function startVoice() {
    var btn = $('#nameMic');
    if (!SR) {
      setHint('이 브라우저에서는 음성 찾기가 안 돼요. 크롬에서 열어 보시거나 키보드 마이크를 써 주세요.');
      return;
    }
    if (voice) { try { voice.stop(); } catch (e) {} return; }
    /* 키보드가 올라와 있으면 내리고 나서 마이크를 켠다 (소리 잡기 방해 방지) */
    try { var ae = document.activeElement; if (ae && ae.blur) ae.blur(); } catch (e) {}
    setHint('마이크를 켜는 중…');
    setTimeout(function () { launchVoice(btn); }, 350);
  }

  function launchVoice(btn) {
    var got = false, stopTimer = null;
    try {
      voice = new SR();
    } catch (e) {
      voice = null;
      setHint('음성 찾기를 시작하지 못했어요. 다시 눌러 주세요.');
      return;
    }
    voice.lang = 'ko-KR';
    voice.interimResults = false;
    voice.maxAlternatives = 3;
    voice.onstart = function () {
      btn.classList.add('on');
      setHint('듣고 있어요. 이름을 말해 주세요.');
      /* 12초 동안 아무 말도 안 들리면 스스로 끝낸다 */
      clearTimeout(stopTimer);
      stopTimer = setTimeout(function () {
        if (voice && !got) { try { voice.stop(); } catch (e) {} }
      }, 12000);
    };
    voice.onresult = function (e) {
      var res = e.results && e.results[0];
      if (!res) return;
      got = true;
      clearTimeout(stopTimer);
      var picked = false;
      for (var i = 0; i < res.length && !picked; i++) picked = voicePick(res[i].transcript);
      if (!picked) {
        /* 후보를 다 합쳐서 한 번 더 ("박 병수"처럼 띄어 들린 경우) */
        var all = '';
        for (var j = 0; j < res.length; j++) all += res[j].transcript;
        voicePick(all);
      }
    };
    voice.onerror = function (e) {
      var code = (e && e.error) || '';
      got = true;
      clearTimeout(stopTimer);
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setHint('마이크 사용을 허용해 주셔야 음성 찾기가 됩니다.');
      } else if (code === 'no-speech') {
        setHint('못 들었어요. 마이크를 다시 눌러 주세요.');
      } else if (code === 'network') {
        setHint('음성 인식 서버에 연결하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.');
      } else if (code === 'audio-capture') {
        setHint('마이크를 찾지 못했어요. 다른 앱이 쓰고 있는지 확인해 주세요.');
      } else if (code === 'aborted') {
        /* 사용자가 직접 끊은 경우 — 안내 없음 */
      } else {
        setHint('음성 찾기가 잘 안 됐어요(' + code + '). 다시 눌러 주세요.');
      }
    };
    voice.onend = function () {
      clearTimeout(stopTimer);
      btn.classList.remove('on');
      voice = null;
      if (!got) setHint('못 들었어요. 마이크를 다시 눌러 주세요.');
    };
    try { voice.start(); } catch (e) {
      voice = null; btn.classList.remove('on');
      setHint('음성 찾기를 시작하지 못했어요. 다시 눌러 주세요.');
    }
  }

  /* ---------------- 전체 조회 음성 검색 (차량 번호·기사 이름) ---------------- */
  var VEH_HINT_DEFAULT = '';
  var vehVoice = null;

  function setVehHint(txt, cls) {
    var el = $('#vehHint');
    if (!el) return;
    el.textContent = txt || VEH_HINT_DEFAULT;
    el.classList.toggle('on', cls === 'on');
    el.classList.toggle('err', cls === 'err');
  }

  /* 들린 말을 검색어로 다듬는다 — "64번" → "64", "박병수 기사." → "박병수" */
  function cleanVoiceQuery(text) {
    var s = String(text == null ? '' : text).replace(/[\s.,!?~'"“”‘’]/g, '');
    for (var i = 0; i < 6; i++) {
      var t = s.replace(/(기사님|기사|님|씨|차량|버스|번호|차|호|번)$/, '');
      if (t === s) break;
      s = t;
    }
    return s;
  }

  function startVehVoice() {
    var btn = $('#vehMic');
    if (!SR) {
      setVehHint('이 브라우저에서는 음성 검색이 안 돼요. 크롬에서 열어 보시거나 키보드 마이크를 써 주세요.', 'err');
      return;
    }
    if (vehVoice) { try { vehVoice.stop(); } catch (e) {} return; }
    /* 키보드가 올라와 있으면 내리고 나서 마이크를 켠다 (소리 잡기 방해 방지) */
    try { var ae = document.activeElement; if (ae && ae.blur) ae.blur(); } catch (e) {}
    setVehHint('마이크를 켜는 중…');
    setTimeout(function () { launchVehVoice(btn); }, 300);
  }

  function launchVehVoice(btn) {
    var got = false, stopTimer = null;
    try {
      vehVoice = new SR();
    } catch (e) {
      vehVoice = null;
      setVehHint('음성 검색을 시작하지 못했어요. 다시 눌러 주세요.', 'err');
      return;
    }
    vehVoice.lang = 'ko-KR';
    vehVoice.interimResults = false;
    vehVoice.maxAlternatives = 1;
    vehVoice.onstart = function () {
      if (btn) btn.classList.add('on');
      setVehHint('말씀하세요...', 'on');
      /* 10초 동안 아무 말도 안 들리면 스스로 끝낸다 */
      clearTimeout(stopTimer);
      stopTimer = setTimeout(function () {
        if (vehVoice && !got) { try { vehVoice.stop(); } catch (e) {} }
      }, 10000);
    };
    vehVoice.onresult = function (e) {
      var res = e.results && e.results[0];
      if (!res) return;
      got = true;
      clearTimeout(stopTimer);
      var txt = (res[0] && res[0].transcript) || '';
      var cleaned = cleanVoiceQuery(txt);
      if (!cleaned) {
        setVehHint('못 알아들었어요. 마이크를 다시 눌러 주세요.', 'err');
        return;
      }
      var vin = $('#vehSearch');
      S.lookup.find = cleaned;
      S.lookup.findDone = true;
      if (vin) vin.value = cleaned;
      S.lookup.focus = null;
      renderLookup();
      /* 검색이 끝나면 자판을 내린다 */
      hideVehKeyboard();
      setVehHint('‘' + cleaned + '’ 으로 찾았어요.');
    };
    vehVoice.onerror = function (e) {
      var code = (e && e.error) || '';
      got = true;
      clearTimeout(stopTimer);
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVehHint('마이크 사용을 허용해 주셔야 음성 검색이 됩니다.', 'err');
      } else if (code === 'no-speech') {
        setVehHint('못 들었어요. 마이크를 다시 눌러 주세요.', 'err');
      } else if (code === 'network') {
        setVehHint('음성 인식 서버에 연결하지 못했어요. 인터넷을 확인하고 다시 눌러 주세요.', 'err');
      } else if (code === 'audio-capture') {
        setVehHint('마이크를 찾지 못했어요. 다른 앱이 쓰고 있는지 확인해 주세요.', 'err');
      } else if (code === 'aborted') {
        /* 사용자가 직접 끊은 경우 — 안내 없음 */
      } else {
        setVehHint('음성 검색이 잘 안 됐어요(' + code + '). 다시 눌러 주세요.', 'err');
      }
    };
    vehVoice.onend = function () {
      clearTimeout(stopTimer);
      if (btn) btn.classList.remove('on');
      vehVoice = null;
      if (!got) setVehHint('못 들었어요. 마이크를 다시 눌러 주세요.', 'err');
    };
    try { vehVoice.start(); } catch (e) {
      vehVoice = null; if (btn) btn.classList.remove('on');
      setVehHint('음성 검색을 시작하지 못했어요. 다시 눌러 주세요.', 'err');
    }
  }

  /* ---------------- 공통 그리기 ---------------- */
  /* ---------------- 식단표 ---------------- */
  function loadMenu(force) {
    if (S.menu.loading) return Promise.resolve();
    if (S.menu.data && !force) return Promise.resolve();
    S.menu.loading = true;
    return fetch('data/menu.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .then(function (j) {
        S.menu.raw = (j && j.weeks) || [];   // 카페 원본
        S.menu.data = S.menu.raw;            // 예전 이름으로 보는 곳도 그대로 쓰게 둔다
      })
      .catch(function () { if (!S.menu.raw) { S.menu.raw = []; S.menu.data = []; } })
      .then(function () { S.menu.loading = false; });
  }

  function weekLabel(w) {
    var a = String(w.start).split('-').map(Number), b = String(w.end).split('-').map(Number);
    return a[1] + '/' + a[2] + '~' + b[1] + '/' + b[2];
  }

  function mealRow(label, items) {
    if (!items || !items.length) return '<div class="mline"><b>' + label + '</b><span class="muted">메뉴 없음</span></div>';
    return '<div class="mline"><b>' + label + '</b><span>' + esc(items.join(', ')) + '</span></div>';
  }

  function renderMenu() {
    var box = $('#weekChips');
    var today = kstToday();
    var rawWeeks = menuWeeks();
    var weeks = rawWeeks.filter(function (w) {
      return (w.days || []).some(function (d) { return d.date >= today; });
    });
    if (!weeks.length) {
      $('#menuHead').innerHTML = '';
      $('#menuDays').innerHTML = '<div class="emptybox">' + (S.menu.loading
        ? '식단표를 불러오는 중…'
        : (rawWeeks.length
          ? '오늘 이후 식단표가 아직 없습니다.<br>카페에 새 주간식단표가 올라오면 자동으로 채워집니다.'
          : '아직 식단표가 없습니다.<br>카페에 주간식단표가 올라오면 자동으로 채워집니다.')) + '</div>';
      $('#menuFoot').innerHTML = '';
      box.innerHTML = '';
      return;
    }
    // 가까운 주가 앞으로 오도록 날짜 오름차순으로 정렬
    weeks.sort(function (a, b) { return String(a.start) < String(b.start) ? -1 : (String(a.start) > String(b.start) ? 1 : 0); });
    var todayWeek = -1;
    for (var wi = 0; wi < weeks.length; wi++) {
      if (today >= String(weeks[wi].start) && today <= String(weeks[wi].end)) { todayWeek = wi; break; }
    }
    if (!S.menu.init || !(S.menu.week >= 0 && S.menu.week < weeks.length)) {
      S.menu.week = todayWeek >= 0 ? todayWeek : 0;
      S.menu.init = true;
    }

    box.innerHTML = weeks.map(function (w, i) {
      return '<button type="button" class="chip' + (i === S.menu.week ? ' on' : '') +
        '" data-week="' + i + '">' + weekLabel(w) + '</button>';
    }).join('');

    var w = weeks[S.menu.week];
    var days = (w.days || []).filter(function (d) { return d.date >= today; });
    $('#menuHead').innerHTML = '<span>' + esc(String(w.start)) + ' ~ ' + esc(String(w.end)) + ' 식단표</span><span class="cnt">' +
      days.length + '일</span>';
    $('#menuDays').innerHTML = days.map(function (d) {
      return '<div class="mcard tap' + (d.date === today ? ' today' : '') + '" role="button" tabindex="0">' +
        '<div class="mtop"><b class="mdate">' + fullLabel(d.date) + '</b>' +
        (d.date === today ? '<span class="pill pill-today">오늘</span>' : '') + '</div>' +
        mealRow('아침', d.breakfast) + mealRow('점심', d.lunch) + mealRow('저녁', d.dinner) +
        '</div>';
    }).join('');
    $('#menuFoot').innerHTML = '날짜 카드를 누르면 글씨가 크게 보입니다. 카페 대진지부 주간식단표 기준이고, 식자재 수급에 따라 바뀔 수 있어요.';
  }

  function renderChrome() {
    $('#personName').textContent = S.person || '이름 고르기';
    var today = kstToday();
    var t = '오늘 ' + fullLabel(today);
    if (!S.index.length) t += ' · 불러오는 중';
    $('#topSub').textContent = t;
  }

  function render() {
    renderChrome();
    var tab = S.tab;
    $('#viewMine').hidden = tab !== 'mine';
    $('#viewLookup').hidden = tab !== 'lookup';
    $('#viewAll').hidden = tab !== 'all';
    $('#viewMenu').hidden = tab !== 'menu';
    $('#viewContacts').hidden = tab !== 'contacts';
    $('#viewContactReq').hidden = tab !== 'contactreq';
    $('#viewAdmin').hidden = tab !== 'admin';
    if (tab !== 'lookup') {
      document.body.classList.remove('vehsearching');
      fitVehList();
    }
    /* 비밀번호 칸(#adminPw)은 관리자 잠금 화면일 때만 type=password 로 둔다.
       다른 화면에 있을 때 password 칸이 DOM에 있으면 크롬이 사용자 이름·비밀번호 자동완성 창을 띄운다. */
    var apw = $('#adminPw');
    if (apw) {
      var lockOn = (tab === 'admin') && !adminAuthed();
      if (lockOn) { apw.type = 'password'; apw.setAttribute('autocomplete', 'new-password'); }
      else { apw.type = 'text'; apw.setAttribute('autocomplete', 'off'); apw.value = ''; }
    }
    if (tab === 'mine') renderMine();
    else if (tab === 'lookup') renderLookup();
    else if (tab === 'menu') { if (!S.menu.data) loadMenu().then(function () { if (S.tab === 'menu') renderMenu(); }); renderMenu(); }
    else if (tab === 'contacts') renderContacts();
    else if (tab === 'contactreq') renderContactReq();
    else if (tab === 'admin') renderAdmin();
    else renderAll();
    if (S.popupDate) renderDayPopup();
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === S.tab);
    });
  }

  function setTab(tab) {
    if (tab !== 'mine' && tab !== 'lookup' && tab !== 'all' && tab !== 'menu' && tab !== 'contacts' && tab !== 'contactreq' && tab !== 'admin') return;
    var prevTab = S.tab;
    /* 화면을 옮겨 갈 때도 지금 날짜에서 내 이름이 있는 노선·교대로 맞춰 준다 */
    if (tab === 'all') {
      ensureAll();
      var spA = personSpot(S.all.date, S.person);
      if (spA) S.all.route = spA.route;
    } else if (tab === 'lookup') {
      ensureLookup();
      var spL = personSpot(S.lookup.date, S.person);
      if (spL) { S.lookup.route = spL.route; if (spL.shift) S.lookup.shift = spL.shift; }
    }
    /* 전체 조회를 떠나면 차량 번호 검색은 접는다 (다시 들어오면 평소 화면부터) */
    if (S.tab === 'lookup' && tab !== 'lookup') { S.lookup.find = ''; S.lookup.focus = null; }
    /* 관리 탭에 들어오면 늘 월배차 달력부터 보여 준다 */
    if (tab === 'admin' && S.tab !== 'admin') { S.admin.tab = 'cal'; }
    S.tab = tab;
    storeSet('dj_tab_v1', tab);
    if (tab !== 'admin') stopLiveTimer();
    /* 비상연락망 화면을 떠나면 목록을 화면(DOM)에서 지운다 (이 기기 localStorage 저장본은 남는다).
       받지 못한 상태로 나가면 다음에 다시 들어올 때 저절로 다시 받아 보게 'idle' 로 돌려 둔다. */
    if (prevTab === 'contacts' && tab !== 'contacts') {
      var cel = $('#contactsBox');
      if (cel && cel.innerHTML) cel.innerHTML = '';
      if (ct.status === 'fetchfail') { ct.status = 'idle'; ct.error = ''; }
    }
    /* 파일 요청 화면을 떠나면 오류 문구를 지운다 */
    if (prevTab === 'contactreq' && tab !== 'contactreq') { cr.err = ''; }
    closeDayPopup();
    render();
    window.scrollTo(0, 0);
  }

  /* ---------------- 관리 탭 ---------------- */
  /* 관리 비밀번호를 풀면 상단 세 개의 전환 탭(📅 월배차 달력 / 🔄 변경 이력 / 🗺️ 실시간)이 뜬다.
     - 기본 화면: 📅 월배차 달력 (미니앱 work/monthly-calendar/index.html 을 그대로 옮김)
     - 📞 비상연락망은 2026-12-30 관리 탭에서 빼서 기사님 누구나 자기 폰에서 바로 여는 별도 탭(dj-baeccha)이 되었다.
       전화번호는 공개 저장소에 두지 않는다. 카톡으로 받은 contacts.json(평문)을 한 번 골라 이 기기(localStorage)에만
       저장하면 비밀번호 없이 바로 열린다. 예전 contacts.enc.json(암호화)은 파일 열기 비밀번호로 풀어 보여 준다.
     - 나머지 관리 기능(월배차 사진·배차/식단표 수정·노선별 운행시간표·공지)은 2026-12-20 사용자 요청으로 제거했다. */
  function adminAuthed() { return ssGet(ADMIN_AUTH_KEY) === '1'; }

  function renderAdmin() {
    var lock = $('#adminLock'), panel = $('#adminPanel');
    if (!lock || !panel) return;
    var on = adminAuthed();
    lock.hidden = on;
    panel.hidden = !on;
    if (!on) {
      stopLiveTimer();
      var err = $('#adminErr');
      if (err) err.hidden = true;
      return;
    }
    var tab = S.admin.tab === 'changes' ? 'changes' : (S.admin.tab === 'live' ? 'live' : 'cal');
    var tabs = $('#adminTabs');
    if (tabs) {
      Array.prototype.forEach.call(tabs.querySelectorAll('[data-atab]'), function (b) {
        var active = b.getAttribute('data-atab') === tab;
        if (active) b.classList.add('on'); else b.classList.remove('on');
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    var calBox = $('#adminCal'), chBox = $('#adminChanges'), lvBox = $('#adminLive');
    if (calBox) calBox.hidden = (tab !== 'cal');
    if (chBox) chBox.hidden = (tab !== 'changes');
    if (lvBox) lvBox.hidden = (tab !== 'live');
    if (tab !== 'live') stopLiveTimer();
    if (tab === 'changes') renderAdminChanges();
    else if (tab === 'live') { renderLive(); startLiveTimer(); }
    else mcRender();
  }

  /* ---- 🔄 변경 이력 ----
     data/changes.json — 카페 배차표가 고쳐질 때마다 앱 데이터가 어떻게 바뀌었는지
     (운행일·노선·줄·칸별 '무엇이 → 무엇으로')를 git 기록에서 뽑아 둔 파일.
     운행일 최신순으로 묶고, 맨 위 날짜 하나만 펼쳐 보여 준다. */
  function loadChanges() {
    if (S.changes.loading) return Promise.resolve();
    if (S.changes.data) return Promise.resolve();
    S.changes.loading = true;
    return fetch('data/changes.json', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .then(function (j) { S.changes.data = (j && j.changes) || []; })
      .catch(function () { if (!S.changes.data) S.changes.data = []; })
      .then(function () { S.changes.loading = false; });
  }

  function chgWeekday(ds) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ds || '');
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return ['일', '월', '화', '수', '목', '금', '토'][d.getDay()] || '';
  }
  function chgDateLabel(ds) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ds || '');
    return m ? (Number(m[2]) + '월 ' + Number(m[3]) + '일') : ds;
  }
  function chgAtLabel(at) {
    var m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}:\d{2})/.exec(at || '');
    return m ? (Number(m[2]) + '/' + m[3] + ' ' + m[4]) : (at || '');
  }

  function changesHtml() {
    var list = S.changes.data;
    var head = '<div class="adtochead">🔄 변경 이력</div>';
    if (!list) return head + '<div class="loading">변경 이력을 불러오는 중…</div>';
    if (!list.length) return head + '<p class="adhelp">아직 반영된 변경 이력이 없어요.</p>';
    var byDate = {};
    list.forEach(function (e) { (byDate[e.date] = byDate[e.date] || []).push(e); });
    var dates = Object.keys(byDate).sort().reverse();
    var h = '<div class="adtochead">🔄 변경 이력 <span class="chgtotal">' + list.length + '건</span></div>' +
      '<p class="adhelp">카페 배차표가 고쳐질 때마다 앱 데이터가 어떻게 바뀌었는지 운행일별로 모아 둔 거예요. 위가 가장 최근 날짜예요. 날짜를 누르면 펼쳐져요.</p><div class="chglist">';
    dates.forEach(function (ds, i) {
      var rows = byDate[ds].slice().sort(function (a, b) { return a.at < b.at ? 1 : (a.at > b.at ? -1 : 0); });
      h += '<details class="chgday"' + (i === 0 ? ' open' : '') + '>' +
        '<summary class="chgdayhead"><span class="chgdate">' + esc(chgDateLabel(ds)) + '</span>' +
        '<span class="chgwd">' + esc(chgWeekday(ds)) + '</span>' +
        '<span class="chgn">' + rows.length + '건</span></summary><div class="chgrows">';
      rows.forEach(function (e) {
        var where = e.route + ' ' + e.no + '번' + (e.vehicle ? ' (' + e.vehicle + '호)' : '');
        if (e.field === 'furlough') where = e.route + ' 휴무';
        h += '<div class="chgrow">' +
          '<div class="chgmain"><span class="chgr">' + esc(where) + '</span>' +
          '<span class="chgpart ' + (e.field === 'am_driver' ? 'am' : (e.field === 'pm_driver' ? 'pm' : 'etc')) + '">' + esc(e.label) + '</span></div>' +
          '<div class="chgval"><span class="chgfrom">' + esc(e.before) + '</span>' +
          '<span class="chgarrow">→</span><span class="chgto">' + esc(e.after) + '</span></div>' +
          '<div class="chgat">' + esc(chgAtLabel(e.at)) + ' 반영</div></div>';
      });
      h += '</div></details>';
    });
    return h + '</div>';
  }

  function renderAdminChanges() {
    var box = $('#adminChanges');
    if (!box) return;
    box.innerHTML = changesHtml();
    if (!S.changes.data && !S.changes.loading) {
      loadChanges().then(function () {
        if (S.admin.tab === 'changes' && adminAuthed()) box.innerHTML = changesHtml();
      });
    }
  }

  /* ---- 🗺️ 실시간 버스 위치 (관리 탭 하위 메뉴, 2026-12-25) ----
     · 부산 버스 실시간 위치(공공데이터포털 BusanBIMS)는 브라우저에서 바로 부르면 CORS 로 막히고,
       이 저장소는 공개라 인증키를 둘 수 없다. 그래서 앱에는 키를 두지 않고,
       사용자가 자기 중계 서버(Worker 등) 주소만 이 기기 localStorage(LIVE_PROXY_KEY)에 저장한다.
     · 주소가 없으면 지도 화면만 보여 주고 차량 위치는 절대 지어내지 않는다(미연결 · 화면 미리보기).
     · 지도(Leaflet + OpenStreetMap)는 실시간 탭을 처음 열 때만 CDN 에서 불러온다(앱 시작은 가볍게). */
  var LEAFLET_CSS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  var LEAFLET_JS_URL = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  var LIVE_MAP_CENTER = [35.225, 129.135];   // 부산 해운대·반송·기장 부근
  var LIVE_MAP_ZOOM = 12;

  function liveProxyUrl() {
    var v = storeGet(LIVE_PROXY_KEY);
    if (v == null) return LIVE_PROXY_DEFAULT;   // 저장한 적이 없으면 기본 중계 서버
    v = String(v).trim();
    return v === LIVE_PROXY_OFF ? '' : v;       // '연결 해제'를 누른 기기에서는 비어 있음
  }
  function liveClock() {
    var d = new Date();
    return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
  }

  function liveCfgFlash(msg, kind) {
    var el = $('#liveCfgMsg');
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; el.className = 'livecfgmsg'; return; }
    el.hidden = false;
    el.textContent = msg;
    el.className = 'livecfgmsg ' + (kind || 'info');
  }

  function stopLiveTimer() {
    if (S.live.timer) { clearInterval(S.live.timer); S.live.timer = null; }
  }
  function startLiveTimer() {
    stopLiveTimer();
    if (!S.live.auto || !liveProxyUrl()) return;
    S.live.timer = setInterval(function () {
      if (S.tab === 'admin' && adminAuthed() && S.admin.tab === 'live') fetchLive();
    }, 60000);
  }

  function loadLeaflet() {
    if (window.L && window.L.map) return Promise.resolve(window.L);
    if (S.live._leafletP) return S.live._leafletP;
    S.live._leafletP = new Promise(function (resolve, reject) {
      if (!document.querySelector('link[data-leaflet]')) {
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = LEAFLET_CSS_URL;
        link.setAttribute('data-leaflet', '1');
        document.head.appendChild(link);
      }
      var sc = document.createElement('script');
      sc.src = LEAFLET_JS_URL;
      sc.async = true;
      sc.setAttribute('data-leaflet', '1');
      sc.onload = function () {
        if (window.L && window.L.map) resolve(window.L);
        else { S.live._leafletP = null; reject(new Error('leaflet')); }
      };
      sc.onerror = function () { S.live._leafletP = null; if (sc.parentNode) sc.parentNode.removeChild(sc); reject(new Error('leaflet')); };
      document.head.appendChild(sc);
    });
    return S.live._leafletP;
  }

  function initLiveMap() {
    var st = S.live;
    var box = $('#liveMap');
    if (!box) return Promise.resolve();
    if (st.map) { try { st.map.invalidateSize(); } catch (e) {} return Promise.resolve(); }
    if (st.mapLoading) return Promise.resolve();
    if (st.mapFailed && !st.mapRetry) return Promise.resolve();
    st.mapLoading = true;
    st.mapRetry = false;
    return loadLeaflet().then(function (Lf) {
      st.mapLoading = false;
      if (st.map || !box) return;
      box.innerHTML = '';
      st.map = Lf.map(box, {
        center: LIVE_MAP_CENTER,
        zoom: LIVE_MAP_ZOOM,
        zoomControl: true,
        attributionControl: true
      });
      Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
      }).addTo(st.map);
      st.layer = Lf.layerGroup().addTo(st.map);
      updateLiveMarkers();
      setTimeout(function () { try { st.map.invalidateSize(); } catch (e) {} }, 120);
    }).catch(function () {
      st.mapLoading = false;
      st.mapFailed = true;
      if (box) box.innerHTML = '<div class="liveMapErr">지도를 불러오지 못했어요.<br>인터넷 연결을 확인한 뒤 <b>🔄 새로고침</b>을 눌러 주세요.</div>';
    });
  }

  function liveNum(v) {
    if (v == null) return NaN;
    var n = parseFloat(String(v).trim());
    return isFinite(n) ? n : NaN;
  }
  function livePickText(m, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = m[keys[i]];
      if (v != null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }
  function livePickCoord(m, keys, lo, hi) {
    for (var i = 0; i < keys.length; i++) {
      var n = liveNum(m[keys[i]]);
      if (isFinite(n) && n >= lo && n <= hi) return n;
    }
    return NaN;
  }
  /* 중계 서버가 돌려준 버스 한 대를 앱 공통 모양으로 바꾼다.
     키 이름은 대소문자·형식을 가리지 않고 한국어/영문 어느 쪽이 와도 받는다. */
  function liveNorm(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var m = {};
    Object.keys(raw).forEach(function (k) { m[String(k).toLowerCase()] = raw[k]; });
    var carno = livePickText(m, ['carno', 'car_no', 'vehicleno', 'vehicle_no', 'busno', 'bus_no', 'plateno', 'plate_no', 'vehicle', 'car']);
    var stop = livePickText(m, ['stopname', 'stop_name', 'stopnm', 'stop_nm', 'bstopnm', 'bstop_nm', 'nodename', 'node_name', 'currentstop', 'current_stop', 'curstop', 'cur_stop', 'laststop', 'last_stop', 'stationname', 'station_name', 'stop', 'station', 'node']);
    var dirRaw = livePickText(m, ['direction', 'directionnm', 'direction_nm', 'dir', 'way', 'heading', 'forward', 'runway', 'updown', 'routedir', 'route_dir']);
    var dir = dirRaw;
    /* 중계 서버는 1→상행, 2→하행으로 바꿔 주지만 원본(BusanBIMS) 값이 그대로 올 수도 있다.
       3·9 같은 다른 숫자 코드는 뜻을 확인하지 못했으니 숫자만 덩그러니 보여 주지 않고 비워 둔다(화면에는 —). */
    if (/^1$/.test(dirRaw)) dir = '상행';
    else if (/^2$/.test(dirRaw)) dir = '하행';
    else if (/^\d+$/.test(dirRaw)) dir = '';
    var kindRaw = livePickText(m, ['cartype', 'car_type', 'cartypenm', 'car_type_nm', 'bustype', 'bus_type', 'bustypenm', 'bus_type_nm', 'lowplate', 'low_plate', 'lowfloor', 'low_floor', 'type']);
    var kind = '';
    if (kindRaw) {
      if (kindRaw === '1') kind = '저상';          // lowplate 원본 코드(1 저상·0 일반)
      else if (kindRaw === '0') kind = '일반';
      else if (/저상/.test(kindRaw) || /low/i.test(kindRaw)) kind = '저상';
      else if (/일반/.test(kindRaw)) kind = '일반';
    }
    var lat = livePickCoord(m, ['lat', 'gpsy', 'latitude', 'y'], 33, 39.5);
    var lng = livePickCoord(m, ['lin', 'lng', 'lon', 'long', 'longitude', 'gpsx', 'x'], 124, 132);
    return { carno: carno, stop: stop, dir: dir, kind: kind, lat: lat, lng: lng };
  }
  function liveHasBusKey(o) {
    if (!o || typeof o !== 'object') return false;
    var ks = Object.keys(o);
    for (var i = 0; i < ks.length; i++) {
      var k = String(ks[i]).toLowerCase();
      if (k === 'carno' || k === 'car_no' || k === 'busno' || k === 'gpsy') return true;
    }
    return false;
  }
  /* Worker 가 돌려준 JSON 에서 버스 목록 배열을 찾는다 (배열 그대로, {items:[…]}, 공공데이터포털 response.body.items.item 등) */
  function liveFindItems(j) {
    if (Array.isArray(j)) return j;
    if (!j || typeof j !== 'object') return [];
    if (liveHasBusKey(j)) return [j];
    var keys = ['items', 'item', 'data', 'list', 'result', 'busLocationList', 'busList', 'rows', 'response', 'body', 'msgBody'];
    for (var i = 0; i < keys.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(j, keys[i])) continue;
      var v = j[keys[i]];
      if (Array.isArray(v)) return v;
      if (v && typeof v === 'object') {
        var inner = liveFindItems(v);
        if (inner.length) return inner;
      }
    }
    var ks = Object.keys(j), fallback = [];
    for (var k = 0; k < ks.length; k++) {
      var vv = j[ks[k]];
      if (Array.isArray(vv) && vv.length && vv[0] && typeof vv[0] === 'object') fallback.push(vv);
    }
    if (fallback.length === 1) return fallback[0];
    return [];
  }
  /* 중계 서버 응답(JSON 또는 BusanBIMS XML)을 버스 목록으로 바꾼다 */
  function parseLiveBuses(text) {
    var s = String(text == null ? '' : text).trim();
    if (!s) return [];
    var items = [];
    if (s.charAt(0) === '{' || s.charAt(0) === '[') {
      var j = null;
      try { j = JSON.parse(s); } catch (e) { return []; }
      items = liveFindItems(j);
    } else {
      var doc = null;
      try { doc = new DOMParser().parseFromString(s, 'application/xml'); } catch (e) { doc = null; }
      if (!doc || doc.getElementsByTagName('parsererror').length) return [];
      var nodes = doc.getElementsByTagName('item');
      if (!nodes.length) nodes = doc.getElementsByTagName('row');
      for (var i = 0; i < nodes.length; i++) {
        var o = {}, kids = nodes[i].children || [];
        for (var c = 0; c < kids.length; c++) o[String(kids[c].nodeName || '').toLowerCase()] = (kids[c].textContent || '').trim();
        items.push(o);
      }
    }
    var out = [];
    (items || []).forEach(function (raw) {
      var it = liveNorm(raw);
      if (it) out.push(it);
    });
    return out;
  }

  function updateLiveMarkers() {
    var st = S.live, Lf = window.L;
    if (!st.map || !st.layer || !Lf) return;
    st.layer.clearLayers();
    (st.cars || []).forEach(function (c) {
      if (!isFinite(c.lat) || !isFinite(c.lng)) return;
      var tip = (c.carno || '버스') + (c.stop ? ' · ' + c.stop : '') + (c.dir ? ' · ' + c.dir : '');
      var icon = Lf.divIcon({
        className: 'livepinwrap',
        html: '<div class="livepin"><span class="livepin-ico">🚌</span><span class="livepin-no">' + esc(c.carno || '?') + '</span></div>',
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      var mk = Lf.marker([c.lat, c.lng], { icon: icon, keyboard: false });
      mk.bindTooltip(esc(tip), { direction: 'top', offset: [0, -18], opacity: 0.95 });
      mk.addTo(st.layer);
    });
  }

  function renderLiveRoutes() {
    var box = $('#liveRoutes');
    if (!box) return;
    box.innerHTML = LIVE_ROUTES.map(function (r) {
      return '<button type="button" class="chip' + (r === S.live.route ? ' on' : '') + '" data-lroute="' + esc(r) + '">' + esc(r) + '</button>';
    }).join('');
  }

  function liveVehsHtml(proxy) {
    var st = S.live;
    if (!proxy) {
      return '<div class="liveguide">' +
        '<div class="liveguide-ico">🚌</div>' +
        '<b>중계 서버를 연결하면 여기에 차량이 나와요</b>' +
        '<p>아직 실제 위치를 불러오지 않았어요. 연결하면 차량마다 아래 항목을 한 장씩 보여 줘요.</p>' +
        '<div class="livelegend"><span>차량번호</span><span>현재 정류소</span><span>방향</span><span>일반 / 저상 배지</span></div>' +
        '</div>';
    }
    if (st.loading && !st.cars.length) {
      return '<div class="liveguide"><div class="liveguide-ico">⏳</div><b>버스 위치를 불러오는 중…</b></div>';
    }
    if (st.err && !st.cars.length) {
      return '<div class="liveguide liveguide-err"><b>실시간 위치를 불러오지 못했어요</b><p>' + esc(st.err) + '</p></div>';
    }
    if (st.lastAt && !st.cars.length) {
      return '<div class="liveguide"><b>지금은 이 노선에 표시할 차량이 없어요</b><p>운행 중이면 잠시 뒤 새로고침해 보세요.</p></div>';
    }
    if (!st.cars.length) {
      return '<div class="liveguide"><b>🔄 새로고침을 눌러 지금 위치를 불러와 주세요</b></div>';
    }
    return st.cars.map(function (c) {
      var kind = c.kind ? '<span class="lkind ' + (c.kind === '저상' ? 'lkind-low' : 'lkind-gen') + '">' + esc(c.kind) + '</span>' : '';
      return '<div class="livecar">' +
        '<div class="livecar-top"><b class="livecar-no">차량 ' + esc(c.carno || '번호 없음') + (c.carno ? '번' : '') + '</b>' + kind +
        '<span class="livecar-route">' + esc(st.route) + '</span></div>' +
        '<div class="livecar-rows">' +
        '<div><span>현재 정류소</span><b>' + esc(c.stop || '—') + '</b></div>' +
        '<div><span>방향</span><b>' + esc(c.dir || '—') + '</b></div>' +
        '</div>' +
        '</div>';
    }).join('');
  }

  function updateLiveChrome() {
    var st = S.live, proxy = liveProxyUrl();
    var badge = $('#liveBadge'), notice = $('#liveNotice'), last = $('#liveLast');
    var err = $('#liveErr'), count = $('#liveCount'), refresh = $('#liveRefresh'), auto = $('#liveAuto'), box = $('#liveVehs');
    if (badge) {
      var cls = 'livebadge', txt = '미연결 · 화면 미리보기';
      if (proxy) {
        if (st.loading) { cls += ' load'; txt = '불러오는 중…'; }
        else if (st.err) { cls += ' err'; txt = '연결 오류'; }
        else if (st.lastAt) { cls += ' on'; txt = '실시간 연결됨'; }
        else { cls += ' off'; txt = '연결됨 · 기다리는 중'; }
      } else { cls += ' off'; }
      badge.className = cls;
      badge.textContent = txt;
    }
    if (notice) notice.hidden = !!proxy;
    if (last) last.textContent = st.lastAt || '--:--';
    if (err) {
      var m = st.err || st.info || '';
      err.hidden = !m;
      err.textContent = m;
      err.className = 'liveerr' + (st.err ? '' : ' info');
    }
    if (count) count.textContent = proxy && st.lastAt ? (st.cars.length + '대') : '';
    if (refresh) { refresh.disabled = !!st.loading; refresh.textContent = st.loading ? '⏳ 불러오는 중…' : '🔄 새로고침'; }
    if (auto) auto.checked = !!st.auto;
    if (box) box.innerHTML = liveVehsHtml(proxy);
  }

  function renderLive() {
    if (!$('#adminLive')) return;
    renderLiveRoutes();
    var inp = $('#liveProxyInput');
    if (inp && document.activeElement !== inp) inp.value = liveProxyUrl();
    updateLiveChrome();
    initLiveMap().then(updateLiveMarkers);
  }

  /* 탭에 들어올 때: 주소가 있으면 바로 한 번 불러온다 */
  function enterLive() {
    var st = S.live;
    startLiveTimer();
    if (!liveProxyUrl()) { updateLiveChrome(); return; }
    if (st.loading) return;
    if (st.lastAt && nowMs() - st.lastFetchMs < 5000) return;
    fetchLive();
  }

  function fetchLive() {
    var st = S.live;
    var url = liveProxyUrl();
    if (!url) {
      liveCfgFlash('중계 서버 주소를 먼저 저장해 주세요.', 'info');
      var det = $('#liveSettings');
      if (det) det.open = true;
      st.info = '';
      updateLiveChrome();
      return Promise.resolve();
    }
    if (st.loading) return Promise.resolve();
    st.loading = true;
    st.err = '';
    st.info = '';
    updateLiveChrome();
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    var reqUrl = url + sep + 'lineno=' + encodeURIComponent(st.route);
    return fetch(reqUrl, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (txt) {
      st.cars = parseLiveBuses(txt);
      st.lastAt = liveClock();
      st.lastFetchMs = nowMs();
      st.err = '';
    }).catch(function (e) {
      st.err = '불러오지 못했어요' + (e && e.message ? ' (' + e.message + ')' : '') + '. 주소와 인터넷 연결을 확인해 주세요.';
    }).then(function () {
      st.loading = false;
      if (S.tab === 'admin' && S.admin.tab === 'live' && adminAuthed()) {
        updateLiveChrome();
        updateLiveMarkers();
      }
    });
  }

  function liveSelectRoute(r) {
    if (!r || LIVE_ROUTES.indexOf(r) < 0) return;
    var st = S.live;
    if (st.route === r) return;
    st.route = r;
    st.cars = [];
    st.lastAt = '';
    st.err = '';
    st.info = '';
    st.lastFetchMs = 0;
    liveCfgFlash('');
    renderLive();
    updateLiveMarkers();
    if (liveProxyUrl()) fetchLive();
  }

  function liveSaveProxy() {
    var inp = $('#liveProxyInput');
    var v = inp ? String(inp.value || '').trim() : '';
    if (!v) {
      /* 비워서 저장하면 기본 중계 서버 주소로 되돌린다 */
      try { window.localStorage.removeItem(LIVE_PROXY_KEY); } catch (e) {}
      var st0 = S.live;
      st0.cars = []; st0.lastAt = ''; st0.err = ''; st0.info = ''; st0.lastFetchMs = 0;
      liveCfgFlash('기본 중계 서버 주소로 되돌렸어요.', 'ok');
      renderLive();
      startLiveTimer();
      fetchLive();
      return;
    }
    if (!/^https?:\/\//i.test(v)) { liveCfgFlash('주소는 http:// 또는 https:// 로 시작해야 해요.', 'err'); return; }
    if (/^http:\/\//i.test(v) && location.protocol === 'https:') {
      liveCfgFlash('이 앱은 https 로 열려서 중계 서버도 https:// 주소여야 불러올 수 있어요.', 'err');
      return;
    }
    var st = S.live;
    storeSet(LIVE_PROXY_KEY, v);
    st.cars = [];
    st.lastAt = '';
    st.err = '';
    st.info = '';
    st.lastFetchMs = 0;
    liveCfgFlash('저장했어요. 실제 버스 위치를 불러옵니다.', 'ok');
    renderLive();
    startLiveTimer();
    fetchLive();
  }

  function liveClearProxy() {
    /* 지우기만 하면 기본 주소로 다시 붙어 버리므로, 해제 상태를 이 기기에 기억해 둔다 */
    try { window.localStorage.setItem(LIVE_PROXY_KEY, LIVE_PROXY_OFF); } catch (e) {}
    var st = S.live;
    st.cars = [];
    st.lastAt = '';
    st.err = '';
    st.info = '';
    st.lastFetchMs = 0;
    st.auto = false;
    stopLiveTimer();
    liveCfgFlash('연결을 해제했어요. 다시 연결하려면 주소를 저장하거나 비워서 저장해 기본 주소로 되돌려 주세요.', 'info');
    renderLive();
    updateLiveMarkers();
  }

  /* 잠글 때: 화면에 있던 차량 위치·목록을 지운다 */
  function liveClearData() {
    var st = S.live;
    st.cars = [];
    st.lastAt = '';
    st.err = '';
    st.info = '';
    st.lastFetchMs = 0;
    st.auto = false;
    stopLiveTimer();
    updateLiveMarkers();
    liveCfgFlash('');
  }

  function adminTryUnlock() {
    var input = $('#adminPw'), err = $('#adminErr'), card = $('#lockCard');
    var v = input ? input.value : '';
    if (sha256Hex(v) === ADMIN_PW_HASH) {
      ssSet(ADMIN_AUTH_KEY, '1');
      adminPwMem = v;
      if (input) input.value = '';
      if (err) err.hidden = true;
      renderAdmin();
      return true;
    }
    if (err) err.hidden = false;
    if (card) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
    if (input) {
      input.value = '';
      try { input.focus(); } catch (e) {}
    }
    return false;
  }

  function adminLockNow() {
    /* 잠금 해제는 sessionStorage에만 둔다 (localStorage에 저장하지 않는다).
       잠그면 즉시 지우고, 다음에 풀 때는 다시 관리 비밀번호를 받는다. */
    ssSet(ADMIN_AUTH_KEY, null);
    adminPwMem = '';
    S.admin.tab = 'cal';
    mc.mode = 'cal';
    /* 실시간 화면에 떠 있던 차량 위치·목록도 바로 지운다 */
    liveClearData();
    var err = $('#adminErr');
    if (err) err.hidden = true;
    renderAdmin();
  }

  /* ---- 📅 월배차 달력 ----
     · 189-1번 14대 차량. 64번이 맨 위 기본값(★).
     · 2027년 1월·2026년 12월은 내장 데이터(MC_BUILTIN). 다른 달은 지난달 마지막 날에서 이어 계산한다.
     · 달력 칸: 날짜(왼쪽 위 작고 옅게) · A/P/휴무 막대 · 순번 막대(14번)
     · 날짜를 누르면 아래 상세 카드에서 오전 A / 오후 P / 휴무 / 자동복원(수동 변경),
       빠른 칩(대휴·대무A·대무P·연차·위로휴가·교육)과 직접 입력(다른 근무형태)을 고를 수 있다
     · 직접 입력한 근무형태는 초록 배지(CUS)로 표시하고, 입력 텍스트는 textContent로만 그린다(XSS 방지)
     · '월배차 입력' 모드: 1일 순번·1일 교대, 1~31 휴무 날짜 탭, 쉼표로 숫자 입력, 달력 보기
     · 이 기기에만 저장: localStorage mc_veh · mc_data_<연월>_<차량> · mc_ov_<연월>_<차량>, sessionStorage mc_ym */
  var MC_VEHICLES = ['64', '81', '18', '85', '63', '77', '770', '9', '8', '89', '40', '75', '95', '28'];
  var MC_TOTAL_SEQ = 14;
  var MC_BUILTIN = {
    '2026-12': {
      offMap: {
        '81': [1, 4, 8, 12, 16, 19, 23, 27], '18': [1, 4, 8, 12, 16, 20, 23, 28],
        '85': [1, 5, 9, 12, 16, 20, 24, 28], '63': [1, 5, 9, 13, 16, 20, 24, 28],
        '77': [2, 5, 9, 13, 17, 21, 24, 28], '770': [2, 6, 9, 13, 17, 21, 24, 29],
        '9': [2, 6, 10, 14, 17, 21, 25, 29], '64': [2, 6, 10, 14, 17, 21, 25, 29],
        '8': [3, 7, 10, 14, 18, 22, 25, 29], '89': [3, 7, 10, 14, 18, 22, 26, 30],
        '40': [3, 7, 11, 15, 18, 22, 26, 30], '75': [3, 7, 11, 15, 18, 22, 26, 30],
        '95': [4, 8, 11, 15, 19, 23, 27, 30], '28': [4, 8, 11, 15, 19, 23, 27, 31]
      },
      base64: { seq1: 3, shift1: 'A' }
    },
    '2027-01': {
      offMap: {
        '81': [1, 4, 8, 11, 14, 17, 21, 25, 29], '18': [1, 4, 8, 11, 14, 17, 21, 25, 29],
        '85': [1, 5, 8, 11, 15, 18, 22, 25, 29], '63': [1, 5, 8, 11, 15, 18, 22, 25, 29],
        '77': [2, 5, 9, 12, 15, 18, 22, 26, 29], '770': [2, 6, 9, 12, 15, 19, 23, 26, 30],
        '9': [2, 6, 9, 12, 15, 19, 23, 26, 30], '64': [2, 6, 9, 12, 16, 19, 23, 27, 30],
        '8': [2, 6, 9, 12, 16, 19, 23, 27, 30], '89': [3, 6, 10, 13, 16, 20, 23, 27, 30],
        '40': [3, 7, 10, 13, 16, 20, 24, 28, 31], '75': [3, 7, 10, 13, 16, 20, 24, 28, 31],
        '95': [3, 7, 10, 13, 17, 21, 24, 28, 31], '28': [4, 8, 11, 14, 17, 21, 24, 28, 31]
      },
      base64: { seq1: 14, shift1: 'P' }
    }
  };

  var mc = { ym: null, veh: null, mode: 'cal', day: 1, view: null };

  function mcInitState() {
    if (mc.ym == null) mc.ym = ssGet('mc_ym') || '2027-01';
    if (mc.veh == null) mc.veh = storeGet('mc_veh') || '64';
    if (mc.view == null) mc.view = ssGet('mc_view') || 'edit';
    if (MC_VEHICLES.indexOf(mc.veh) < 0) mc.veh = '64';
  }
  function mcDaysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
  function mcParseYM(ym) { var a = String(ym).split('-').map(Number); return { y: a[0], m: a[1] }; }
  function mcFmtYM(y, m) { return y + '-' + (m < 10 ? '0' : '') + m; }
  function mcShiftYm(ym, delta) {
    var p = mcParseYM(ym), y = p.y, m = p.m + delta;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    return mcFmtYM(y, m);
  }

  function mcStoredMonth(ym, veh) {
    var raw = storeGet('mc_data_' + ym + '_' + veh);
    if (raw) { try { return JSON.parse(raw); } catch (e) {} }
    var b = MC_BUILTIN[ym];
    if (b) {
      var off = b.offMap[veh] ? b.offMap[veh].slice() : [];
      if (veh === '64' && b.base64) return { off: off, seq1: b.base64.seq1, shift1: b.base64.shift1 };
      var idx64 = MC_VEHICLES.indexOf('64');
      var idxV = MC_VEHICLES.indexOf(veh);
      var baseSeq = b.base64 ? b.base64.seq1 : 1;
      var seq1 = ((baseSeq - 1 + (idxV - idx64)) % MC_TOTAL_SEQ + MC_TOTAL_SEQ) % MC_TOTAL_SEQ + 1;
      return { off: off, seq1: seq1, shift1: b.base64 ? b.base64.shift1 : 'A' };
    }
    var prevYM = mcShiftYm(ym, -1);
    var prevRows = mcComputeMonth(prevYM, veh, true);
    if (prevRows && prevRows.length) {
      var last = prevRows[prevRows.length - 1];
      var q = mcParseYM(ym);
      var dow1 = new Date(q.y, q.m - 1, 1).getDay();
      var step = dow1 === 0 ? 5 : 3;
      var seq1b = ((last.seq - 1 - step) % MC_TOTAL_SEQ + MC_TOTAL_SEQ) % MC_TOTAL_SEQ + 1;
      var shift1 = last.baseShift;
      if (last.isOff) shift1 = shift1 === 'P' ? 'A' : 'P';
      return { off: [], seq1: seq1b, shift1: shift1 };
    }
    return { off: [], seq1: 1, shift1: 'A' };
  }
  function mcSaveMonth(ym, veh, data) {
    storeSet('mc_data_' + ym + '_' + veh, JSON.stringify(data));
  }
  function mcOverrides(ym, veh) {
    var raw = storeGet('mc_ov_' + ym + '_' + veh);
    if (!raw) return {};
    try { return JSON.parse(raw); } catch (e) { return {}; }
  }
  function mcSaveOverrides(ym, veh, ov) {
    storeSet('mc_ov_' + ym + '_' + veh, JSON.stringify(ov));
  }

  function mcComputeMonth(ym, veh, skipChainCheck) {
    var p = mcParseYM(ym), y = p.y, m = p.m;
    var n = mcDaysInMonth(y, m);
    if (skipChainCheck && !storeGet('mc_data_' + ym + '_' + veh) && !MC_BUILTIN[ym]) return null;
    var cfg = mcStoredMonth(ym, veh);
    var offSet = {};
    (cfg.off || []).forEach(function (d) { offSet[d] = true; });
    var ov = mcOverrides(ym, veh);
    var rows = [];
    var seq = cfg.seq1 || 1;
    var curShift = cfg.shift1 || 'A';
    var prevOff = false;

    for (var d = 1; d <= n; d++) {
      var dow = new Date(y, m - 1, d).getDay();
      if (d > 1) {
        var step = dow === 0 ? 5 : 3;
        seq = ((seq - 1 - step) % MC_TOTAL_SEQ + MC_TOTAL_SEQ) % MC_TOTAL_SEQ + 1;
        if (prevOff) curShift = curShift === 'P' ? 'A' : 'P';
      }
      var isOff = !!offSet[d];
      var autoStatus = isOff ? 'OFF' : curShift;
      var finalStatus = ov[d] || autoStatus;
      rows.push({
        day: d, dow: dow, seq: seq, isOff: isOff, baseShift: curShift,
        autoStatus: autoStatus, status: finalStatus,
        modified: !!(ov[d] && ov[d] !== autoStatus)
      });
      prevOff = isOff;
    }
    return rows;
  }

  function mcRender() {
    var panel = $('#adminPanel');
    if (!panel || panel.hidden) return;
    mcInitState();

    var p = mcParseYM(mc.ym), y = p.y, m = p.m;
    $('#mcMonthLabel').textContent = y + '년 ' + m + '월';
    $('#mcEditTitle').textContent = y + '년 ' + m + '월 · ' + mc.veh + '번 휴무일 선택';
    $('#mcToggleMode').textContent = mc.mode === 'cal' ? '월배차 입력' : '달력 보기';
    $('#mcCalView').hidden = mc.mode !== 'cal';
    $('#mcDetailCard').hidden = mc.mode !== 'cal';
    $('#mcEditView').hidden = mc.mode !== 'edit';

    var vSel = $('#mcVehSelect');
    if (!vSel.options.length) {
      MC_VEHICLES.forEach(function (v) {
        var op = document.createElement('option');
        op.value = v;
        op.textContent = v === '64' ? '64번 ★' : v + '번';
        if (v === mc.veh) op.selected = true;
        vSel.appendChild(op);
      });
    }
    vSel.value = mc.veh;

    var rows = mcComputeMonth(mc.ym, mc.veh);
    /* 기존 달력(자동 계산) / 수정본 전환. 기존 달력에서는 고친 값을 빼고 autoStatus 로 보여 주며, 상세 카드의 고치기 버튼은 숨긴다. */
    var showBase = mc.view === 'base';
    var stOf = function (r) { var s = (showBase ? r.autoStatus : r.status); return String(s == null ? '' : s); };
    Array.prototype.forEach.call(document.querySelectorAll('#mcViewSwitch button'), function (b) {
      var isOn = b.getAttribute('data-view') === mc.view;
      if (isOn) b.classList.add('on'); else b.classList.remove('on');
      b.setAttribute('aria-selected', isOn ? 'true' : 'false');
      b.onclick = function () {
        mc.view = b.getAttribute('data-view') === 'base' ? 'base' : 'edit';
        ssSet('mc_view', mc.view);
        mcRender();
      };
    });
    /* 요약 집계: OFF·휴무·대휴·연차·위로휴가(이름에 '휴가'가 들어간 것)는 휴무 일수, 그 외(직접 입력한 근무형태 포함)는 근무 일수.
       끝 글자가 A면 오전, P면 오후에도 함께 센다 (예: 대무A → 근무·오전). */
    var cntA = 0, cntP = 0, cntOff = 0, cntWork = 0;
    rows.forEach(function (r) {
      var st = stOf(r);
      if (st === 'OFF' || st === '휴무' || st === '대휴' || st === '연차' || st === '위로휴가' || st.indexOf('휴가') >= 0) {
        cntOff++;
      } else {
        cntWork++;
        if (st === 'A' || st.slice(-1) === 'A') cntA++;
        else if (st === 'P' || st.slice(-1) === 'P') cntP++;
      }
    });
    $('#mcStWork').textContent = cntWork + '일';
    $('#mcStA').textContent = cntA + '일';
    $('#mcStP').textContent = cntP + '일';
    $('#mcStOff').textContent = cntOff + '일';

    var grid = $('#mcCalGrid');
    grid.innerHTML = '';
    var firstDow = new Date(y, m - 1, 1).getDay();
    for (var i = 0; i < firstDow; i++) {
      var emp = document.createElement('div');
      emp.className = 'mc-day-cell empty';
      grid.appendChild(emp);
    }
    var now = new Date();
    var isThisMonth = now.getFullYear() === y && (now.getMonth() + 1) === m;
    var todayDate = now.getDate();
    if (mc.day > rows.length) mc.day = 1;

    rows.forEach(function (r) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mc-day-cell'
        + (r.day === mc.day ? ' selected' : '')
        + (isThisMonth && r.day === todayDate ? ' today' : '');
      var dowCls = r.dow === 0 ? 'sun' : (r.dow === 6 ? 'sat' : '');
      var st = stOf(r);
      var label = st === 'OFF' ? '휴무' : st;
      var cls = (st === 'A' || st === 'P' || st === 'OFF') ? st : 'CUS';
      /* 직접 입력한 근무형태가 섞이므로 innerHTML 대신 textContent 로만 그린다 (XSS 방지) */
      if (r.modified) {
        var dot = document.createElement('span');
        dot.className = 'mc-dot-mod';
        btn.appendChild(dot);
      }
      var numWrap = document.createElement('div');
      numWrap.className = 'mc-day-num-wrap';
      var num = document.createElement('span');
      num.className = 'mc-day-num' + (dowCls ? ' ' + dowCls : '');
      num.textContent = String(r.day);
      numWrap.appendChild(num);
      btn.appendChild(numWrap);
      var bar = document.createElement('div');
      bar.className = 'mc-bar-shift ' + cls + (label.length >= 3 ? ' long' : '');
      bar.textContent = label;
      btn.appendChild(bar);
      var seqEl = document.createElement('div');
      seqEl.className = 'mc-bar-seq';
      seqEl.appendChild(document.createTextNode(String(r.seq)));
      var seqUnit = document.createElement('span');
      seqUnit.textContent = '번';
      seqEl.appendChild(seqUnit);
      btn.appendChild(seqEl);
      btn.onclick = function () { mc.day = r.day; mcRender(); };
      grid.appendChild(btn);
    });

    var sel = rows[mc.day - 1] || rows[0];
    if (!sel) return;
    var dows = ['일', '월', '화', '수', '목', '금', '토'];
    var nameOf = function (s) {
      s = String(s == null ? '' : s);
      return s === 'OFF' ? '휴무' : (s === 'A' ? '오전 (A)' : (s === 'P' ? '오후 (P)' : s));
    };
    var selSt = stOf(sel);
    var stName = nameOf(selSt);
    $('#mcDetDate').textContent = m + '월 ' + sel.day + '일 (' + dows[sel.dow] + ')';
    $('#mcDetMeta').textContent = mc.veh + '번 · ' + stName + ' · 순번 ' + sel.seq + '번'
      + (showBase && sel.modified ? ' · 수정본은 ' + nameOf(sel.status) : '');
    $('#mcDetBaseNote').hidden = !showBase;
    $('#mcOvRow').hidden = showBase;
    $('#mcQuickCus').hidden = showBase;
    var customOvRow = document.querySelector('#mcDetailCard .mc-custom-ov');
    if (customOvRow) customOvRow.hidden = showBase;

    var ov = mcOverrides(mc.ym, mc.veh);
    Array.prototype.forEach.call(document.querySelectorAll('#mcOvRow .mc-btn-pill, #mcQuickCus .mc-quick-chip'), function (b) {
      var code = b.getAttribute('data-ov');
      var isAct = code === '' ? !ov[sel.day] : ov[sel.day] === code;
      if (isAct) b.classList.add('active'); else b.classList.remove('active');
      b.onclick = function () {
        var nextOv = mcOverrides(mc.ym, mc.veh);
        if (code === '') delete nextOv[sel.day];
        else nextOv[sel.day] = code;
        mcSaveOverrides(mc.ym, mc.veh, nextOv);
        mcRender();
      };
    });
    /* 빠른 칩에 없는 근무형태는 직접 입력칸에 그대로 보여 준다 */
    var MC_PRESET_OV = ['', 'A', 'P', 'OFF', '대휴', '대무A', '대무P', '연차', '위로휴가', '교육'];
    var curOvVal = String(ov[sel.day] == null ? '' : ov[sel.day]);
    var customIn = $('#mcInCustomOv');
    customIn.value = MC_PRESET_OV.indexOf(curOvVal) < 0 ? curOvVal : '';
    var mcApplyCustomOv = function () {
      var val = String(customIn.value || '').trim();
      if (!val) return;
      var nextOv = mcOverrides(mc.ym, mc.veh);
      nextOv[sel.day] = val;
      mcSaveOverrides(mc.ym, mc.veh, nextOv);
      mcRender();
    };
    $('#mcBtnCustomOv').onclick = mcApplyCustomOv;
    customIn.onkeydown = function (e) {
      if (e.key === 'Enter') { e.preventDefault(); mcApplyCustomOv(); }
    };

    var offVehs = [];
    MC_VEHICLES.forEach(function (v) {
      var d = mcStoredMonth(mc.ym, v);
      if ((d.off || []).indexOf(sel.day) >= 0) offVehs.push(v + '번');
    });
    $('#mcDetOthers').textContent = offVehs.length
      ? '이 날 월배차 휴무 차량: ' + offVehs.join(', ')
      : '이 달의 다른 차량 월배차 휴무 기록이 아직 없어요.';

    var cfg = mcStoredMonth(mc.ym, mc.veh);
    var seqSel = $('#mcInSeq1');
    if (!seqSel.options.length) {
      for (var k = 1; k <= MC_TOTAL_SEQ; k++) {
        var op2 = document.createElement('option');
        op2.value = String(k);
        op2.textContent = k + '번';
        seqSel.appendChild(op2);
      }
    }
    seqSel.value = String(cfg.seq1 || 1);
    $('#mcInShift1').value = cfg.shift1 || 'A';
    $('#mcInOffText').value = (cfg.off || []).slice().sort(function (a, b) { return a - b; }).join(', ');

    var pick = $('#mcPickGrid');
    pick.innerHTML = '';
    var offSet = {};
    (cfg.off || []).forEach(function (d) { offSet[d] = true; });
    for (var d2 = 1; d2 <= rows.length; d2++) {
      (function (dd) {
        var pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'mc-pick-day' + (offSet[dd] ? ' off' : '');
        pb.textContent = String(dd);
        pb.onclick = function () {
          var next = mcStoredMonth(mc.ym, mc.veh);
          var s = {};
          (next.off || []).forEach(function (x) { s[x] = true; });
          if (s[dd]) delete s[dd]; else s[dd] = true;
          next.off = Object.keys(s).map(Number).sort(function (a, b) { return a - b; });
          mcSaveMonth(mc.ym, mc.veh, next);
          mcRender();
        };
        pick.appendChild(pb);
      })(d2);
    }
  }

  /* ---- 📞 비상연락망 (기사님 누구나 여는 별도 탭 — 관리 비밀번호와 분리, 2026-12-30) ----
     · 전화번호는 공개 저장소에 절대 올리지 않는다 (data/contacts*.json 커밋 금지).
     · 이 탭에 들어갔을 때 이 기기(localStorage: dj_ct_saved_v1)에 저장된 파일이 없으면
       bus-proxy 워커(GET /contacts/file, 비번 없음)에서 자동으로 받아 저장하고 곧바로 목록을 보여 준다 (2026-12-31).
     · 이미 저장돼 있으면 서버를 부르지 않고 이 저장본만 바로 연다. 받지 못하면(오프라인 등)
       안내와 [다시 시도] 버튼을 보여 주고, 폰에 contacts.json 파일이 있으면 골라서 쓸 수도 있다.
     · 예전 contacts.enc.json 은 '파일 열기 비밀번호'로 풀고(keyStreamBytes), 열더라도 관리자 잠금은 풀리지 않는다.
     · 파일 열기 비밀번호는 화면·소스 주석 어디에도 적지 않는다.
     · 이름·번호를 고치거나 추가·삭제한 '내역'만 따로 이 기기(localStorage: dj_admin_contacts_v1)에 남기고
       원본 저장본은 건드리지 않는다. '원본으로 복원'을 누르면 그 내역을 지워 처음 상태로 돌아간다. ---- */
  var CT_SAVE_KEY = 'dj_ct_saved_v1';        // localStorage: 이 기기에만 저장하는 연락처 원본(복호화된 목록)
  var CT_SS_KEY = 'dj_ct_plain_v1';          // sessionStorage: 이번에 연 동안만 두는 복사본 (잠그면 지운다)
  var CT_EDIT_KEY = 'dj_admin_contacts_v1';  // localStorage: 이 기기에서 고친 이름·번호·추가·삭제 내역

  var ct = { status: 'idle', error: '', data: null, doc: null, pw: '', loading: null, q: '',
    mode: false, edit: null, del: null, add: null, reset: false, msg: '', pendingDoc: null, fetching: null };

  var CT_CALL_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8c1.2 2.3 3.1 4.2 5.4 5.4l1.8-1.8c.3-.3.7-.4 1.1-.2 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V19c0 .6-.4 1-1 1C10.6 20 4 13.4 4 5c0-.6.5-1 1-1h3.2c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.2 1.1l-2 1.9z"/></svg>';

  /* 적은 번호에 하이픈을 넣어 보기 좋게 만든다 (글자가 섞였으면 그대로 둔다) */
  function ctPhoneFmt(v) {
    var s = String(v == null ? '' : v).trim();
    var d = s.replace(/[^0-9]/g, '');
    if (!d) return '';
    if (/[^0-9\s\-()+.]/.test(s)) return s;
    if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 2) === '02'
      ? d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6)
      : d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    if (d.length === 9) return d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5);
    if (d.length === 8) return d.slice(0, 4) + '-' + d.slice(4);
    return s;
  }
  function ctTelHref(phone) { return String(phone || '').replace(/[^0-9+]/g, ''); }
  function ctKey(name, phone) {
    return String(name == null ? '' : name).trim() + '|' + String(phone == null ? '' : phone).trim();
  }
  function ctPhoneOk(phone) { return String(phone || '').replace(/[^0-9+]/g, '').length >= 7; }

  function ctEdits() {
    var o = storeJson(CT_EDIT_KEY, {});
    if (!o.main || typeof o.main !== 'object') o.main = {};
    if (!o.mem || typeof o.mem !== 'object') o.mem = {};
    if (!Array.isArray(o.adds)) o.adds = [];
    if (!Array.isArray(o.del)) o.del = [];
    return o;
  }
  function ctEditChars() {
    var o = ctEdits();
    return Object.keys(o.main).length + Object.keys(o.mem).length + o.adds.length + o.del.length;
  }
  function ctFindEntry(id) {
    var d = ct.data || {};
    var all = (d.mainContacts || []).concat(d.members || []);
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    return null;
  }

  /* 열쇠 스트림: sha256(비밀번호 + '|' + i) 를 i = 0, 1, 2 … 순서로 이어 붙인 바이트 (앱 밖 도구와 같은 규칙) */
  function keyStreamBytes(pw, n) {
    var out = [], i = 0, hex, j;
    while (out.length < n) {
      hex = sha256Hex(String(pw) + '|' + i);
      for (j = 0; j < 64 && out.length < n; j += 2) out.push(parseInt(hex.substr(j, 2), 16));
      i += 1;
    }
    return out;
  }

  function ctDecrypt(pw, payload) {
    var bin = atob(String(payload || ''));
    var n = bin.length, ks = keyStreamBytes(pw, n), bytes = new Array(n), i;
    for (i = 0; i < n; i++) bytes[i] = (bin.charCodeAt(i) & 255) ^ ks[i];
    var text;
    try {
      text = new TextDecoder('utf-8').decode(new Uint8Array(bytes));
    } catch (e) {
      text = '';
      for (i = 0; i < n; i++) text += '%' + ('0' + bytes[i].toString(16)).slice(-2);
      text = decodeURIComponent(text);
    }
    return JSON.parse(text);
  }

  /* 원본 + 이 기기의 수정 내역을 합쳐 화면에 쓸 목록을 만든다 */
  function ctApply(data) {
    ct.doc = data;
    var e = ctEdits();
    var dels = {};
    e.del.forEach(function (k) { dels[k] = 1; });
    var used = {};
    function uniq(k) {
      if (!used[k]) { used[k] = 1; return k; }
      used[k] += 1;
      return k + '#' + used[k];
    }
    var mains = [];
    ((data && data.mainContacts) || []).forEach(function (c) {
      var key = uniq(ctKey(c.label, c.phone));
      if (dels[key]) return;
      var ov = e.main[key] || null;
      mains.push({
        id: key, kind: 'main',
        label: (ov && ov.label) || c.label || '',
        phone: (ov && ov.phone) || c.phone || '',
        edited: !!ov, isNew: false,
        orig: { name: c.label || '', phone: c.phone || '', uncertain: false }
      });
    });
    var ms = [];
    ((data && data.members) || []).forEach(function (m) {
      var key = uniq(ctKey(m.name, m.phone));
      if (dels[key]) return;
      var ov = e.mem[key] || null;
      ms.push({
        id: key, kind: 'member',
        name: (ov && ov.name) || m.name || '',
        phone: (ov && ov.phone) || m.phone || '',
        uncertain: ov ? !!ov.uncertain : !!m.uncertain,
        edited: !!ov, isNew: false,
        orig: { name: m.name || '', phone: m.phone || '', uncertain: !!m.uncertain }
      });
    });
    e.adds.forEach(function (a) {
      if (!a || !a.id || dels[a.id]) return;
      if (a.kind === 'main') {
        mains.push({ id: a.id, kind: 'main', label: a.label || '', phone: a.phone || '',
          edited: false, isNew: true, orig: null });
      } else {
        ms.push({ id: a.id, kind: 'member', name: a.name || '', phone: a.phone || '',
          uncertain: !!a.uncertain, edited: false, isNew: true, orig: null });
      }
    });
    ms.sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || ''), 'ko'); });
    ct.data = {
      mainContacts: mains,
      members: ms,
      count: ms.length,
      updated: (data && data.updated) || ''
    };
    ct.status = 'ready';
    ct.error = '';
  }

  function ctClear() {
    ct.status = 'idle'; ct.error = ''; ct.data = null; ct.doc = null; ct.loading = null; ct.pw = ''; ct.q = '';
    ct.mode = false; ct.edit = null; ct.del = null; ct.add = null; ct.reset = false; ct.msg = '';
    ct.pendingDoc = null; ct.fetching = null;
    ssSet(CT_SS_KEY, null);
  }
  function ctRender() {
    if (S.tab === 'contacts') renderContacts();
  }
  function ctSaveLocal(data) {
    try { window.localStorage.setItem(CT_SAVE_KEY, JSON.stringify(data)); } catch (e) {}
  }
  function ctLocalData() {
    var raw = storeGet(CT_SAVE_KEY);
    if (!raw) return null;
    try {
      var d = JSON.parse(raw);
      return (d && typeof d === 'object' && (Array.isArray(d.members) || Array.isArray(d.mainContacts))) ? d : null;
    } catch (e) { return null; }
  }
  /* bus-proxy 워커(GET /contacts/file)에서 비상연락망을 비번 없이 받는다 (2026-12-31) */
  function ctFetchRemote() {
    return fetch(PUSH_API + '/contacts/file', { method: 'GET', cache: 'no-store' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, j: j || {} }; });
      });
  }
  /* 받아 온 contacts.json 을 이 기기(localStorage)에만 저장하고 화면에 올린다 */
  function ctStoreFetched(data, msg) {
    var plain = ctNormalizePlain(data);
    if (!plain) return false;
    ctSaveLocal(plain);
    try { ssSet(CT_SS_KEY, JSON.stringify(plain)); } catch (e) {}
    ctApply(plain);
    ct.msg = msg || '';
    ct.error = '';
    return true;
  }
  /* 📞 비상연락망 탭에 처음 들어왔을 때 — 저장본이 없으면 자동으로 받아 저장한다 */
  function ctAutoFetch() {
    if (ct.fetching) return ct.fetching;
    ct.status = 'fetching'; ct.error = '';
    ctRender();
    ct.fetching = ctFetchRemote().then(function (res) {
      ct.fetching = null;
      if (res.status === 200 && res.j.ok && res.j.data) {
        if (!ctStoreFetched(res.j.data, '비상연락망을 이 폰에 받아 저장했어요. 다음부터는 인터넷 없이도 바로 열려요.')) {
          ct.status = 'fetchfail';
          ct.error = '받은 파일을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.';
        }
        ctRender();
        return;
      }
      ct.status = 'fetchfail';
      if (res.status === 503) ct.error = res.j.error || '아직 받을 수 있는 비상연락망 파일이 없어요. 잠시 뒤 다시 시도해 주세요.';
      else ct.error = res.j.error || '지금은 받을 수 없어요. 잠시 뒤 다시 시도해 주세요.';
      ctRender();
    }).catch(function () {
      ct.fetching = null;
      ct.status = 'fetchfail';
      ct.error = '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
      ctRender();
    });
    return ct.fetching;
  }
  /* 이 기기에 저장된 연락처를 연다 (서버는 부르지 않는다 — 저장본이 없을 때만 ctAutoFetch 가 받는다). */
  function ctLoad() {
    if (ct.loading) return ct.loading;
    var saved = ssGet(CT_SS_KEY);
    if (saved) {
      try { ctApply(JSON.parse(saved)); ctRender(); return Promise.resolve(); }
      catch (e) { ssSet(CT_SS_KEY, null); }
    }
    var local = ctLocalData();
    if (local) {
      try { ssSet(CT_SS_KEY, JSON.stringify(local)); } catch (e) {}
      ctApply(local);
      ctRender();
      return Promise.resolve();
    }
    ct.status = 'idle';
    ct.error = '';
    ctRender();
    return Promise.resolve();
  }
  /* 숨겨 둔 <input type="file"> 을 눌러 폰에 보관한 contacts.enc.json(또는 contacts.json)을 고르게 한다 */
  function ctPickFile() {
    var f = $('#ctFile');
    if (f) { try { f.click(); } catch (e) {} }
  }
  /* 고른 파일을 읽어 이 기기(localStorage)에만 저장한다.
     · 평문 contacts.json (members / mainContacts 배열) → 비밀번호 없이 곧바로 저장 (2026-12-30, v198)
     · payload 가 있으면(예전 암호화 contacts.enc.json) '파일 열기 비밀번호'로 풀어서 저장 */
  function ctNormalizePlain(data) {
    if (!data || typeof data !== 'object') return null;
    var hasMain = Array.isArray(data.mainContacts), hasMem = Array.isArray(data.members);
    if (!hasMain && !hasMem) return null;
    return {
      v: data.v || 1,
      source: data.source || '',
      updated: data.updated || '',
      mainContacts: hasMain ? data.mainContacts : [],
      members: hasMem ? data.members : []
    };
  }
  function ctReadFile(file) {
    if (!file) return;
    ct.error = '';
    var reader = new FileReader();
    reader.onload = function () {
      var doc = null;
      try { doc = JSON.parse(String(reader.result || '')); } catch (e) { doc = null; }
      if (!doc || typeof doc !== 'object') {
        ct.status = ct.data ? 'ready' : 'idle';
        ct.error = '연락처 파일을 읽지 못했습니다. 카카오톡으로 받은 contacts.json 파일을 골라 주세요.';
        ctRender();
        return;
      }
      if (doc.payload) {
        ct.pendingDoc = doc;
        /* 예전 암호화 파일은 '파일 열기 비밀번호'를 물어본다 (관리자 잠금과 무관) */
        ct.status = 'needpw'; ct.error = ''; ctRender();
        return;
      }
      var plain = ctNormalizePlain(doc);
      if (!plain) {
        ct.status = ct.data ? 'ready' : 'idle';
        ct.error = '연락처 파일 형식이 아닙니다. 카카오톡으로 받은 contacts.json 파일을 골라 주세요.';
        ctRender();
        return;
      }
      ct.pendingDoc = null;
      ctSaveLocal(plain);
      try { ssSet(CT_SS_KEY, JSON.stringify(plain)); } catch (e) {}
      ctApply(plain);
      ct.msg = 'contacts.json을 이 기기에만 저장했습니다. 다음부터는 비밀번호 없이 바로 열려요.';
      ctRender();
    };
    reader.onerror = function () {
      ct.status = 'idle';
      ct.error = '파일을 읽지 못했습니다. 다시 한 번 골라 주세요.';
      ctRender();
    };
    reader.readAsText(file, 'utf-8');
  }
  /* 암호화된 연락처 파일(payload)을 '파일 열기 비밀번호'로 푼다.
     비밀번호가 맞는지는 복호화가 되는지로 확인한다 — 풀려도 관리자 잠금은 풀지 않는다. */
  function ctDecryptPending(pw) {
    var doc = ct.pendingDoc;
    if (!doc) { ct.status = 'idle'; ctLoad(); return false; }
    var data = null, bad = false;
    try { data = ctDecrypt(pw, doc.payload); } catch (e) { bad = true; }
    if (!data || !Array.isArray(data.members)) bad = true;
    if (bad) {
      ct.status = 'needpw';
      ct.error = '파일 열기 비밀번호가 맞지 않습니다. 다시 입력해 주세요.';
      ctRender();
      return false;
    }
    ct.pendingDoc = null;
    ctSaveLocal(data);
    try { ssSet(CT_SS_KEY, JSON.stringify(data)); } catch (e) {}
    ctApply(data);
    ct.msg = '연락처 파일을 이 기기에만 저장했습니다.';
    ctRender();
    return true;
  }
  function ctNormQ() { return String(ct.q || '').replace(/\s+/g, '').toLowerCase(); }
  function ctFilter() {
    var ms = (ct.data && ct.data.members) || [];
    var q = ctNormQ();
    if (!q) return ms;
    var dig = q.replace(/[^0-9]/g, '');
    return ms.filter(function (m) {
      var nm = String(m.name || '').replace(/\s+/g, '').toLowerCase();
      if (nm.indexOf(q) >= 0) return true;
      if (dig && String(m.phone || '').replace(/[^0-9]/g, '').indexOf(dig) >= 0) return true;
      return false;
    });
  }
  /* 검색 중일 때 주요 연락처도 명칭·번호로 걸러낸다 */
  function ctFilterMain() {
    var ms = (ct.data && ct.data.mainContacts) || [];
    var q = ctNormQ();
    if (!q) return ms;
    var dig = q.replace(/[^0-9]/g, '');
    return ms.filter(function (m) {
      var nm = String(m.label || '').replace(/\s+/g, '').toLowerCase();
      if (nm.indexOf(q) >= 0) return true;
      if (dig && String(m.phone || '').replace(/[^0-9]/g, '').indexOf(dig) >= 0) return true;
      return false;
    });
  }

  function ctMsgHtml() { return ct.msg ? '<p class="adminmsg">' + esc(ct.msg) + '</p>' : ''; }
  function ctBadges(m) {
    return (m.uncertain ? '<span class="ctunc">확인 필요</span>' : '') +
      (m.isNew ? '<span class="ctnew">추가</span>' : '');
  }
  function ctCallHtml(m) {
    if (ct.mode) {
      return '<button type="button" class="ctcall edit" data-ctedit="' + esc(m.id) + '" aria-label="' + esc(m.label || m.name) + ' 수정">수정</button>';
    }
    return '<a class="ctcall" href="tel:' + esc(ctTelHref(m.phone)) + '" aria-label="' + esc(m.label || m.name) + ' 전화 걸기">' + CT_CALL_SVG + '</a>';
  }
  function ctDelHtml(m) {
    var nm = esc(m.label || m.name || '');
    return '<div class="ctrow ctrowdel">' +
      '<span class="ctdeltxt">' + nm + (m.kind === 'main' ? ' 연락처를 지울까요?' : ' 님을 지울까요?') + '</span>' +
      '<span class="ctdelacts"><button type="button" class="adbtn danger" data-ctdelok="' + esc(m.id) + '">지우기</button>' +
      '<button type="button" class="adbtn" data-ctdelno="1">취소</button></span></div>';
  }
  function ctFormHtml(m) {
    var isMain = m.kind === 'main';
    var val = isMain ? (m.label || '') : (m.name || '');
    return '<div class="ctrow ctediting"><div class="ctform" data-ctform="' + esc(m.id) + '" data-ctform-kind="' + (isMain ? 'main' : 'member') + '">' +
      '<label class="ctfl"><span>' + (isMain ? '명칭' : '이름') + '</span>' +
        '<input class="ctin" data-ctf-name type="text" value="' + esc(val) + '" autocomplete="off" spellcheck="false"></label>' +
      '<label class="ctfl"><span>전화번호</span>' +
        '<input class="ctin" data-ctf-phone type="tel" inputmode="tel" value="' + esc(m.phone) + '" autocomplete="off"></label>' +
      (isMain ? '' : '<label class="ctchk"><input type="checkbox" data-ctf-unc' + (m.uncertain ? ' checked' : '') + '> 번호 확인 필요</label>') +
      (isMain ? '' : '<p class="ctfhint" hidden></p>') +
      '<p class="ctferr" hidden></p>' +
      '<div class="ctfrow"><button type="button" class="adbtn primary" data-ctsave="1">저장</button>' +
        '<button type="button" class="adbtn" data-ctcancel="1">취소</button>' +
        '<button type="button" class="adbtn danger ctright" data-ctdelkey="' + esc(m.id) + '">삭제</button></div>' +
      '</div></div>';
  }
  function ctMainRowHtml(m) {
    if (ct.edit === m.id) return ctFormHtml(m);
    if (ct.del === m.id) return ctDelHtml(m);
    var inner = '<span class="ctml">' + esc(m.label) + ctBadges(m) + '</span>' +
      '<span class="ctmn">' + esc(m.phone) + '</span>';
    var left = ct.mode ? '<div class="ctlink">' + inner + '</div>'
      : '<a class="ctlink" href="tel:' + esc(ctTelHref(m.phone)) + '">' + inner + '</a>';
    return '<div class="ctmain">' + left + ctCallHtml(m) + '</div>';
  }
  function ctRowHtml(m) {
    if (ct.edit === m.id) return ctFormHtml(m);
    if (ct.del === m.id) return ctDelHtml(m);
    var inner = '<span class="ctname">' + esc(m.name) + ctBadges(m) + '</span>' +
      '<span class="ctnum">' + esc(m.phone) + '</span>';
    var left = ct.mode ? '<div class="ctlink">' + inner + '</div>'
      : '<a class="ctlink" href="tel:' + esc(ctTelHref(m.phone)) + '">' + inner + '</a>';
    return '<div class="ctrow' + (m.uncertain ? ' unc' : '') + '">' + left + ctCallHtml(m) + '</div>';
  }
  function ctAddFormHtml() {
    var kind = (ct.add && ct.add.kind) === 'main' ? 'main' : 'member';
    var isMain = kind === 'main';
    return '<div class="adcard ctaddcard">' +
      '<div class="adcardhead"><b>연락처 추가</b><button type="button" class="ctx" data-ctaddcancel="1" aria-label="추가 화면 닫기">×</button></div>' +
      '<div class="chips ctkind">' +
        '<button type="button" class="chip' + (isMain ? '' : ' on') + '" data-ctkind="member">조합원</button>' +
        '<button type="button" class="chip' + (isMain ? ' on' : '') + '" data-ctkind="main">주요 연락처</button></div>' +
      '<label class="ctfl"><span data-cta-namelab>' + (isMain ? '명칭' : '이름') + '</span>' +
        '<input class="ctin" data-cta-name type="text" placeholder="' + (isMain ? '예: 배차실' : '예: 홍길동') + '" autocomplete="off" spellcheck="false"></label>' +
      '<label class="ctfl"><span>전화번호</span>' +
        '<input class="ctin" data-cta-phone type="tel" inputmode="tel" placeholder="010-1234-5678" autocomplete="off"></label>' +
      '<label class="ctchk"' + (isMain ? ' hidden' : '') + ' data-cta-uncwrap><input type="checkbox" data-cta-unc> 번호 확인 필요</label>' +
      '<p class="ctferr" data-cta-err hidden></p>' +
      '<div class="ctfrow"><button type="button" class="adbtn primary" data-ctaddsave="1">추가</button>' +
        '<button type="button" class="adbtn" data-ctaddcancel="1">취소</button></div>' +
      '</div>';
  }
  /* 검색 중에는 검색창 바로 아래(#ctSearchRes)에 매칭 결과만 보여 준다.
     조합원 결과를 먼저, 주요 연락처 매칭은 그 아래에 둔다. 일치 항목이 없는 섹션은 숨긴다.
     검색어가 비어 있으면 기본 순서(주요 연락처 → 조합원)로 돌아간다. */
  function ctPushList() {
    var head = $('#ctHead'), rows = $('#ctRows'), res = $('#ctSearchRes'), mainCard = $('#ctMainCard');
    if (!head || !rows || !ct.data) return;
    var searching = !!ctNormQ();
    var list = ctFilter();
    if (searching) {
      var mains = ctFilterMain();
      var html = '';
      if (list.length) {
        html += '<div class="listhead ctreshead"><span>조합원 검색 결과</span> <span class="cnt">' + list.length + '명</span></div>' +
          '<div class="ctrows">' + list.map(ctRowHtml).join('') + '</div>';
      }
      if (mains.length) {
        html += '<div class="adcard ctmaincard"><div class="adcardhead"><b>주요 연락처</b>' +
          '<span class="adsub">' + mains.length + '곳</span></div>' + mains.map(ctMainRowHtml).join('') + '</div>';
      }
      if (!list.length && !mains.length) html = '<div class="emptybox">찾는 이름이나 번호가 없습니다.</div>';
      head.hidden = true; rows.hidden = true;
      head.innerHTML = ''; rows.innerHTML = '';
      if (mainCard) mainCard.hidden = true;
      if (res) { res.innerHTML = html; res.hidden = false; }
      return;
    }
    if (res) { res.hidden = true; res.innerHTML = ''; }
    if (mainCard) mainCard.hidden = false;
    head.hidden = false; rows.hidden = false;
    head.innerHTML = '조합원 <span class="cnt">' + list.length + '명</span>';
    rows.innerHTML = list.length ? list.map(ctRowHtml).join('')
      : '<div class="emptybox">찾는 이름이나 번호가 없습니다.</div>';
  }
  function ctBodyHtml() {
    var d = ct.data || { mainContacts: [], members: [] };
    var fixed = ctEditChars();
    var mains = (d.mainContacts || []).map(ctMainRowHtml).join('') ||
      '<div class="ctempt">주요 연락처가 없습니다.</div>';
    var head = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">이 기기에만</span></div>';
    var bar = '<div class="ctbar">' +
      '<button type="button" class="ctact primary" data-ctaddopen="1">＋ 연락처 추가</button>' +
      '<button type="button" class="ctact' + (ct.mode ? ' on' : '') + '" data-ctmode="1" aria-pressed="' + (ct.mode ? 'true' : 'false') + '">' +
        (ct.mode ? '편집 끝' : '✏️ 편집') + '</button></div>';
    var search = '<div class="ctsearchrow"><span class="ctico" aria-hidden="true">🔍</span>' +
      '<input id="ctFind" class="search" type="search" placeholder="이름 또는 전화번호 뒷자리 찾기" autocomplete="off" enterkeyhint="search" aria-label="연락처 검색">' +
      '</div>';
    var resetHtml = '';
    if (fixed) {
      resetHtml = ct.reset
        ? '<div class="ctresetask"><p>이 기기에 저장한 수정·추가·삭제를 모두 지우고<br>원본 연락처로 되돌릴까요?</p>' +
          '<button type="button" class="adbtn danger" data-ctresetok="1">원본으로 복원</button> ' +
          '<button type="button" class="adbtn" data-ctresetno="1">취소</button></div>'
        : '<div class="ctreset"><button type="button" class="ctlinkbtn" data-ctreset="1">고친 연락처 원본으로 복원</button></div>';
    }
    return head + bar + search +
      '<div class="ctsearchres" id="ctSearchRes" hidden></div>' +
      ctMsgHtml() + (ct.error ? '<p class="ctupload-err">' + esc(ct.error) + '</p>' : '') + (ct.add ? ctAddFormHtml() : '') +
      '<div class="adcard ctmaincard" id="ctMainCard"><div class="adcardhead"><b>주요 연락처</b>' +
        '<span class="adsub">' + (d.mainContacts || []).length + '곳</span></div>' + mains + '</div>' +
      '<div class="listhead" id="ctHead"></div>' +
      '<div class="ctrows" id="ctRows"></div>' +
      resetHtml +
      '<div class="ctreset"><button type="button" class="ctlinkbtn" data-ctpick="2">다른 연락처 파일 불러오기 (.json)</button></div>' +
      '<input type="file" id="ctFile" class="ctfile" accept=".json,application/json" hidden>' +
      '<p class="adhelp">번호를 누르면 바로 전화가 걸립니다. 이 목록은 이 기기(localStorage)에만 저장되고, 공개 저장소에는 올라가지 않아요.</p>';
  }
  /* 암호화된 연락처 파일의 '파일 열기 비밀번호' 확인 — 맞는지는 복호화로 판단한다 (관리자 잠금과 분리) */
  function ctUnlock() {
    var inp = $('#ctPw'), v = inp ? String(inp.value || '') : '';
    if (!v) {
      var err0 = $('#contactsBox .lockerr');
      if (err0) { err0.hidden = false; err0.textContent = '비밀번호를 입력해 주세요.'; }
      if (inp) { try { inp.focus(); } catch (e) {} }
      return;
    }
    if (ctDecryptPending(v)) return;
    var card = $('#contactsBox .lockcard');
    if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
    var inp2 = $('#ctPw');
    if (inp2) { try { inp2.focus(); } catch (e) {} }
  }
  function ctRefresh() { ctApply(ct.doc); renderContacts(); }

  function ctSaveEdit() {
    var form = document.querySelector('#contactsBox .ctform');
    if (!form) return;
    var id = form.getAttribute('data-ctform') || '';
    var kind = form.getAttribute('data-ctform-kind') === 'main' ? 'main' : 'member';
    var nameEl = form.querySelector('[data-ctf-name]');
    var phEl = form.querySelector('[data-ctf-phone]');
    var uncEl = form.querySelector('[data-ctf-unc]');
    var errEl = form.querySelector('.ctferr');
    var name = String((nameEl && nameEl.value) || '').replace(/\s+/g, ' ').trim();
    var phone = ctPhoneFmt((phEl && phEl.value) || '');
    var unc = !!(uncEl && uncEl.checked);
    var bad = !name ? (kind === 'main' ? '명칭을 적어 주세요.' : '이름을 적어 주세요.')
      : (!ctPhoneOk(phone) ? '전화번호를 다시 확인해 주세요.' : '');
    if (bad) { if (errEl) { errEl.hidden = false; errEl.textContent = bad; } return; }
    var e = ctEdits();
    if (id.indexOf('new-') === 0) {
      e.adds.forEach(function (a) {
        if (!a || a.id !== id) return;
        if (a.kind === 'main') { a.label = name; a.phone = phone; }
        else { a.name = name; a.phone = phone; a.uncertain = unc; }
      });
    } else {
      var entry = ctFindEntry(id);
      var orig = (entry && entry.orig) || { name: '', phone: '', uncertain: false };
      var same = name === orig.name && phone === orig.phone && unc === !!orig.uncertain;
      if (kind === 'main') {
        if (same) delete e.main[id]; else e.main[id] = { label: name, phone: phone };
      } else {
        if (same) delete e.mem[id]; else e.mem[id] = { name: name, phone: phone, uncertain: unc };
      }
    }
    storeJsonSet(CT_EDIT_KEY, e);
    ct.edit = null;
    ct.msg = '연락처를 저장했습니다. (이 기기에만 저장)';
    ctRefresh();
  }

  function ctAddSave() {
    var card = $('#contactsBox .ctaddcard');
    if (!card) return;
    var kind = (ct.add && ct.add.kind) === 'main' ? 'main' : 'member';
    var name = String((card.querySelector('[data-cta-name]') || {}).value || '').replace(/\s+/g, ' ').trim();
    var phone = ctPhoneFmt((card.querySelector('[data-cta-phone]') || {}).value || '');
    var unc = kind !== 'main' && !!((card.querySelector('[data-cta-unc]') || {}).checked);
    var errEl = card.querySelector('[data-cta-err]');
    var bad = !name ? (kind === 'main' ? '명칭을 적어 주세요.' : '이름을 적어 주세요.')
      : (!ctPhoneOk(phone) ? '전화번호를 다시 확인해 주세요.' : '');
    if (bad) { if (errEl) { errEl.hidden = false; errEl.textContent = bad; } return; }
    var dupKey = ctKey(name, phone);
    var dup = ((ct.data && ct.data.members) || []).some(function (m) { return ctKey(m.name, m.phone) === dupKey; }) ||
      (kind === 'main' && ((ct.data && ct.data.mainContacts) || []).some(function (m) { return ctKey(m.label, m.phone) === dupKey; }));
    if (dup) { if (errEl) { errEl.hidden = false; errEl.textContent = '같은 이름·번호가 이미 있습니다.'; } return; }
    var e = ctEdits();
    var id = 'new-' + nowMs() + '-' + Math.floor(Math.random() * 1000);
    if (kind === 'main') e.adds.push({ id: id, kind: 'main', label: name, phone: phone });
    else e.adds.push({ id: id, kind: 'member', name: name, phone: phone, uncertain: unc });
    storeJsonSet(CT_EDIT_KEY, e);
    ct.add = null;
    ct.msg = (kind === 'main' ? '주요 연락처에 ' : '조합원 목록에 ') + name + (kind === 'main' ? '을' : ' 님을') + ' 추가했습니다. (이 기기에만 저장)';
    ctRefresh();
  }

  function ctDoDelete(id) {
    var e = ctEdits();
    var rest = [];
    var wasNew = false;
    e.adds.forEach(function (a) {
      if (a && a.id === id) { wasNew = true; return; }
      rest.push(a);
    });
    e.adds = rest;
    if (!wasNew) {
      if (e.del.indexOf(id) < 0) e.del.push(id);
      delete e.mem[id];
      delete e.main[id];
    }
    storeJsonSet(CT_EDIT_KEY, e);
    ct.edit = null; ct.del = null;
    ct.msg = '연락처를 지웠습니다. (이 기기에만 저장)';
    ctRefresh();
  }

  function ctRestoreAll() {
    try { window.localStorage.removeItem(CT_EDIT_KEY); } catch (e) {}
    ct.edit = null; ct.del = null; ct.add = null; ct.reset = false;
    ct.msg = '이 기기에 저장한 수정 내역을 지우고 원본 연락처로 되돌렸습니다.';
    ctRefresh();
  }

  function ctKindSwitch(kind) {
    if (!ct.add) return;
    ct.add.kind = kind === 'main' ? 'main' : 'member';
    var card = $('#contactsBox .ctaddcard');
    if (!card) return;
    var chips = card.querySelectorAll('[data-ctkind]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('on', chips[i].getAttribute('data-ctkind') === ct.add.kind);
    }
    var isMain = ct.add.kind === 'main';
    var lab = card.querySelector('[data-cta-namelab]');
    if (lab) lab.textContent = isMain ? '명칭' : '이름';
    var inp = card.querySelector('[data-cta-name]');
    if (inp) inp.placeholder = isMain ? '예: 배차실' : '예: 홍길동';
    var uw = card.querySelector('[data-cta-uncwrap]');
    if (uw) uw.hidden = isMain;
  }

  function renderContacts() {
    var box = $('#contactsBox');
    if (!box) return;
    if (ct.status === 'idle') {
      if (ctLocalData()) { ctLoad(); return; }
      /* 이 폰에 저장된 비상연락망이 없으면 서버에서 자동으로 받아 저장한다 (2026-12-31) */
      ctAutoFetch();
      return;
    }
    var head = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">이 기기에만</span></div>';
    var body;
    if (ct.status === 'fetching') {
      body = head + '<div class="loading">비상연락망을 이 폰에 받는 중…</div>';
    } else if (ct.status === 'fetchfail') {
      body = head +
        '<div class="adcard ctupload">' +
          '<div class="ctupload-ico" aria-hidden="true">📡</div>' +
          '<p class="ctupload-title">비상연락망을 받지 못했어요</p>' +
          '<p class="ctupload-help">' + esc(ct.error || '인터넷 연결을 확인한 뒤 다시 시도해 주세요.') + '</p>' +
          '<button type="button" class="ctact primary ctupload-btn" data-ctretry="1">다시 시도</button>' +
          '<p class="ctupload-sub">이 폰에 contacts.json 파일이 있으면 <button type="button" class="ctlinkbtn" data-ctpick="1">파일에서 고르기</button></p>' +
          '<input type="file" id="ctFile" class="ctfile" accept=".json,application/json" hidden>' +
        '</div>';
    } else if (ct.status === 'ready') {
      body = ctBodyHtml();
    } else if (ct.status === 'needpw') {
      body = head +
        '<div class="lockcard ctlockcard"><div class="lockico" aria-hidden="true">🔒</div>' +
        '<h2 class="locktitle">파일 열기 비밀번호</h2>' +
        '<p class="locksub">예전 암호화 파일(contacts.enc.json)이에요. 풀 비밀번호를 한 번 입력해 주세요.<br>카카오톡으로 받은 contacts.json을 고르면 비밀번호 없이 바로 열려요.</p>' +
        '<input id="ctPw" class="lockinput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="new-password" autocapitalize="off" spellcheck="false" aria-label="파일 열기 비밀번호">' +
        '<button id="ctGo" class="lockbtn" type="button" data-ctopen="1">열기</button>' +
        '<p class="lockerr"' + (ct.error ? '' : ' hidden') + '>' + esc(ct.error || '') + '</p>' +
        '<button type="button" class="ctlinkbtn" data-ctpick="3">다른 파일 고르기</button>' +
        '<input type="file" id="ctFile" class="ctfile" accept=".json,application/json" hidden>' +
        '</div>';
    } else {
      body = head + '<div class="loading">비상연락망을 여는 중…</div>';
    }
    box.innerHTML = body;
    if (ct.status === 'ready') {
      var f = $('#ctFind');
      if (f && ct.q) f.value = ct.q;
      ctPushList();
      var ef = document.querySelector('#contactsBox [data-ctf-name]');
      if (ef) {
        try {
          ef.focus();
          var L = ef.value.length;
          ef.setSelectionRange(L, L);
        } catch (e) {}
      }
    }
  }

  /* ---------------- 📥 파일 요청 (2026-12-31 — 비번 없이 바로 받기) ----------------
     버튼 하나([📥 비상연락망 받기])로 bus-proxy 워커(GET /contacts/file, 비번 없음)에서 비상연락망
     contacts.json 을 받아 '📞 비상연락망' 탭이 쓰는 자리(localStorage dj_ct_saved_v1)에 그대로 저장하고
     바로 그 탭으로 넘어가 목록을 연다.
     이미 이 폰에 저장돼 있으면 이 탭에 들어오자마자 📞 비상연락망 목록을 보여 준다. */
  var cr = { busy: false, err: '' };

  function crFailMsg(status, j) {
    if (!status) return '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
    if (status === 503) return (j && j.error) || '아직 받을 수 있는 비상연락망 파일이 없어요. 잠시 뒤 다시 시도해 주세요.';
    return (j && j.error) || '지금은 받을 수 없어요. 잠시 뒤 다시 시도해 주세요.';
  }

  function crDownload() {
    if (cr.busy) return;
    cr.busy = true; cr.err = '';
    renderContactReq();
    ctFetchRemote().then(function (res) {
      cr.busy = false;
      if (res.status === 200 && res.j.ok && res.j.data) {
        if (!ctStoreFetched(res.j.data, '비상연락망을 이 폰에 받아 저장했어요. 다음부터는 비상연락망을 누르면 바로 열려요.')) {
          cr.err = '받은 파일을 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.';
          renderContactReq();
          return;
        }
        cr.err = '';
        setTab('contacts');
        return;
      }
      cr.err = crFailMsg(res.status, res.j);
      renderContactReq();
    }).catch(function () {
      cr.busy = false;
      cr.err = crFailMsg(0, null);
      renderContactReq();
    });
  }

  function renderContactReq() {
    var box = $('#contactReqBox');
    if (!box) return;
    /* 이미 이 폰에 저장돼 있으면 바로 비상연락망 목록을 보여 준다 */
    if (ctLocalData()) { if (S.tab !== 'contacts') setTab('contacts'); return; }
    var head = '<div class="adtochead">📥 파일 요청 <span class="adtocpriv">이 기기에만</span></div>';
    var body = '<div class="lockcard creqcard">' +
      '<div class="lockico" aria-hidden="true">📥</div>' +
      '<h2 class="locktitle">비상연락망 받기</h2>' +
      '<p class="locksub">버튼 하나만 누르면 비상연락망을 이 폰에 내려받아 저장해요.</p>' +
      '<button id="crGo" class="lockbtn" type="button" data-creqgo="1"' + (cr.busy ? ' disabled' : '') + '>' + (cr.busy ? '받는 중…' : '📥 비상연락망 받기') + '</button>' +
      '<p class="lockerr"' + (cr.err ? '' : ' hidden') + '>' + esc(cr.err || '') + '</p>' +
      '<p class="creqnote">받은 연락처는 이 폰에만 저장되고, 공개 저장소에는 올라가지 않아요.<br>비상연락망 탭을 열면 저장된 파일이 없을 때 저절로 받아요.</p>' +
      '</div>';
    box.innerHTML = head + body;
  }

  /* ---------------- 이벤트 ---------------- */
  function wire() {
    $('#personBtn').addEventListener('click', function () { openSheet(); });
    /* 출발 전 알람 스위치·몇 분 전 저장 */
    var alarmBtn = $('#alarmToggle');
    if (alarmBtn) alarmBtn.addEventListener('click', alarmToggleClick);
    var alarmLeadInp = $('#alarmLeadInput');
    if (alarmLeadInp) {
      alarmLeadInp.addEventListener('input', function () {
        var d = String(alarmLeadInp.value || '').replace(/[^0-9]/g, '').slice(0, 2);
        if (alarmLeadInp.value !== d) alarmLeadInp.value = d;
      });
      alarmLeadInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); alarmLeadSave(); try { alarmLeadInp.blur(); } catch (err) {} }
      });
      alarmLeadInp.addEventListener('change', function () { alarmLeadSave(); });
    }
    $('#sheetWrap').addEventListener('click', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-close')) closeSheet();
      var btn = t && t.closest ? t.closest('[data-name]') : null;
      if (btn) {
        var nm = btn.getAttribute('data-name');
        if (S.setupMe) setMyName(nm); else setPerson(nm);
      }
    });
    var meBtn = $('#sheetMeBtn');
    if (meBtn) meBtn.addEventListener('click', function () {
      S.setupMe = !S.setupMe;
      syncSheetHead();
      renderNameList($('#nameSearch').value);
    });
    $('#nameSearch').addEventListener('input', function (e) { renderNameList(e.target.value); });
    var mic = $('#nameMic');
    if (mic) mic.addEventListener('click', startVoice);

    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
    });

    /* 내 배차 팝업: 닫기 버튼·배경·Escape 로 닫기, 회차 카드를 누르면 큰 글씨 */
    var popWrap = $('#dayPopup');
    if (popWrap) {
      popWrap.addEventListener('click', function (e) {
        var t = e.target;
        if (t && t.getAttribute && t.getAttribute('data-mclose')) { closeDayPopup(); return; }
      });
    }
    /* 팝업 본문의 회차 줄은 처음부터 큰 글씨로 펼쳐져 있고(.citem open) 접히는 단계가 없어
       누르는 동작을 두지 않는다. 접기/펼치기는 내 배차 탭·아래 배차표에서만 그대로 쓴다. */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && S.popupDate) { e.preventDefault(); closeDayPopup(); }
    });

    /* 달력 좌우 스와이프: 왼쪽으로 넘기면 다음 달, 오른쪽으로 넘기면 이전 달 */
    var calSwipe = (function () {
      var box = $('#dateChips');
      var sx = 0, sy = 0, dx = 0, dy = 0, live = false, quiet = 0, id = null;
      function inCal(el) { return !!(el && el.closest && el.closest('.cal')); }
      function begin(idv, x, y, el) {
        live = false; dx = 0; dy = 0; id = idv;
        if (!inCal(el)) return;
        live = true; sx = x; sy = y;
      }
      function move(idv, x, y) {
        if (!live || idv !== id) return;
        dx = x - sx; dy = y - sy;
      }
      function end(idv) {
        if (!live || idv !== id) return;
        live = false; id = null;
        /* 가로로 충분히, 그리고 세로보다 확실히 크게 넘겼을 때만 달을 바꾼다 */
        if (Math.abs(dx) < 84 || Math.abs(dx) <= Math.abs(dy) * 1.8) return;
        quiet = Date.now() + 600;   /* 넘긴 손가락이 날짜를 누른 것으로 잡히지 않게 */
        goLookupMonth(shiftYm(calMonth('lookup'), dx < 0 ? 1 : -1));
      }
      function stop() { live = false; id = null; }
      if (window.PointerEvent) {
        box.addEventListener('pointerdown', function (e) {
          if (e.pointerType === 'mouse' && e.button !== 0) { live = false; id = null; return; }
          begin(e.pointerId, e.clientX, e.clientY, e.target);
        }, { passive: true });
        box.addEventListener('pointermove', function (e) {
          move(e.pointerId, e.clientX, e.clientY);
        }, { passive: true });
        document.addEventListener('pointerup', function (e) { end(e.pointerId); }, { passive: true });
        document.addEventListener('pointercancel', stop, { passive: true });
      } else {
        box.addEventListener('touchstart', function (e) {
          if (e.touches.length !== 1) { live = false; id = null; return; }
          begin(1, e.touches[0].clientX, e.touches[0].clientY, e.target);
        }, { passive: true });
        box.addEventListener('touchmove', function (e) {
          if (e.touches.length !== 1) return;
          move(1, e.touches[0].clientX, e.touches[0].clientY);
        }, { passive: true });
        box.addEventListener('touchend', function (e) {
          if (e.touches && e.touches.length) return;
          end(1);
        }, { passive: true });
        box.addEventListener('touchcancel', stop, { passive: true });
      }
      return { quiet: function () { return Date.now() < quiet; } };
    })();

    $('#dateChips').addEventListener('click', function (e) {
      if (calSwipe.quiet()) return;
      var nav2 = e.target.closest ? e.target.closest('[data-cal]') : null;
      if (nav2) {
        goLookupMonth(nav2.getAttribute('data-cal'));
        return;
      }
      var c = e.target.closest ? e.target.closest('[data-date]') : null;
      if (!c) return;
      S.lookup.date = c.getAttribute('data-date');
      var spotLook = personSpot(S.lookup.date, S.person);
      S.lookup.route = spotLook ? spotLook.route : null;
      if (spotLook && spotLook.shift) S.lookup.shift = spotLook.shift;
      S.lookup.focus = null;
      S.open = null;
      ensureLookup();
      renderLookup();
      /* 달력에서 날짜를 직접 눌렀을 때만 내 배차 팝업을 띄운다 */
      openDayPopup(S.lookup.date);
    });

    $('#routeChips').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-route]') : null;
      if (!c || c.disabled) return;
      S.lookup.route = c.getAttribute('data-route');
      S.open = null;
      S.lookup.focus = null;
      renderLookup();
    });

    $('#shiftSeg').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-shift]') : null;
      if (!c) return;
      S.lookup.shift = c.getAttribute('data-shift');
      S.open = null;
      S.lookup.focus = null;
      renderLookup();
    });

    /* 차량 번호 검색 — 입력할 때마다 그 날짜 배차표 전체 노선에서 번호가 맞는 차량을 찾는다 */
    var vehInput = $('#vehSearch');
    if (vehInput) {
      var onVehInput = function (e) {
        /* 한 글자씩 타이핑하는 중에는 자판을 내리지 않는다 (blur 는 Enter·검색 버튼·음성 완료 때만) */
        S.lookup.find = e.target.value || '';
        S.lookup.findDone = false;
        S.lookup.focus = null;
        setVehHint('');
        renderLookup();
      };
      /* input: 타이핑·붙여넣기, search: 입력칸의 ✕ 지우개 */
      vehInput.addEventListener('input', onVehInput);
      vehInput.addEventListener('search', onVehInput);
      /* 검색/Enter 키 — 검색을 실행하고 자판을 내린다.
         안드로이드 한글 자판은 조합 중에 Enter 가 isComposing·keyCode 229 로 올 수 있어
         그 경우에도 검색과 blur 를 건너뛰지 않는다. */
      vehInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.keyCode === 13 || (e.keyCode === 229 && e.key === 'Enter')) {
          e.preventDefault();
          S.lookup.find = e.target.value || '';
          S.lookup.findDone = true;
          S.lookup.focus = null;
          renderLookup();
          hideVehKeyboard();
        }
      });
      /* 검색 버튼 — 누르면 바로 검색하고 자판을 내린다 */
      var vehGo = $('#vehGo');
      if (vehGo) {
        /* 누르는 순간 입력칸 포커스가 빠져 검색어를 놓치는 일이 없게 */
        try { vehGo.addEventListener('pointerdown', function (e) { e.preventDefault(); }); } catch (ePD) {}
        vehGo.addEventListener('mousedown', function (e) { e.preventDefault(); });
        vehGo.addEventListener('click', function () {
          S.lookup.find = vehInput.value || '';
          S.lookup.findDone = true;
          S.lookup.focus = null;
          renderLookup();
          hideVehKeyboard();
        });
      }
      var vehMic = $('#vehMic');
      if (vehMic) vehMic.addEventListener('click', startVehVoice);
      var vehClose = $('#vehClose');
      if (vehClose) vehClose.addEventListener('click', function () {
        S.lookup.find = '';
        S.lookup.findDone = false;
        vehInput.value = '';
        S.lookup.focus = null;
        setVehHint('');
        renderLookup();
        hideVehKeyboard();
        try { window.scrollTo(0, 0); } catch (err) {}
      });
    }
    /* 검색 중 날짜 좌우 화살표 — 같은 번호로 하루씩 옮겨 가며 찾아본다 */
    var lookupDateEl = $('#lookupDate');
    if (lookupDateEl) lookupDateEl.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-vday]') : null;
      if (!b || b.disabled) return;
      var vd = b.getAttribute('data-vday');
      if (vd) vehGoDate(vd);
    });

    $('#menuDays').addEventListener('click', function (e) {
      var it = e.target.closest ? e.target.closest('.mcard.tap') : null;
      if (!it) return;
      it.classList.toggle('open');
    });

    $('#menuDays').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var it = e.target.closest ? e.target.closest('.mcard.tap') : null;
      if (!it || e.target !== it) return;
      e.preventDefault();
      it.classList.toggle('open');
    });

    $('#weekChips').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-week]') : null;
      if (!c) return;
      S.menu.week = parseInt(c.getAttribute('data-week'), 10) || 0;
      renderMenu();
    });

    $('#allDateChips').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-date]') : null;
      if (!c) return;
      var ds = c.getAttribute('data-date');
      S.all.date = ds;
      var spotAll = personSpot(ds, S.person);
      S.all.route = spotAll ? spotAll.route : 'all';
      if (!Object.prototype.hasOwnProperty.call(S.data, ds) && !S.loading[ds]) {
        S.loading[ds] = true;
        renderAll();
        loadDate(ds).then(function () {
          delete S.loading[ds];
          /* 자료를 받은 뒤에 이름에 맞는 노선을 다시 맞춘다 */
          var spB = personSpot(ds, S.person);
          if (spB) S.all.route = spB.route;
          renderAll();
        });
        return;
      }
      renderAll();
    });

    $('#allFind').addEventListener('input', function (e) {
      S.all.find = e.target.value;
      renderAll();
    });

    $('#allRouteChips').addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-route]') : null;
      if (!c || c.disabled) return;
      S.all.route = c.getAttribute('data-route');
      renderAll();
    });

    $('#mine').addEventListener('click', function (e) {
      var it = e.target.closest ? e.target.closest('.citem.tap') : null;
      if (!it) return;
      it.classList.toggle('open');
    });

    $('#mine').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var it = e.target.closest ? e.target.closest('.citem.tap') : null;
      if (!it || e.target !== it) return;
      e.preventDefault();
      it.classList.toggle('open');
    });

    $('#rows').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.row') : null;
      if (!row) return;
      /* 차량 번호 검색 결과 카드는 결과를 읽는 용도만 — 눌러도 화면이 넘어가지 않는다 (2026-12-19) */
      if (row.classList.contains('vres')) return;
      var key = row.getAttribute('data-key');
      S.open = (S.open === key) ? null : key;
      renderRows();
    });

    $('#rows').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var row = e.target.closest ? e.target.closest('.row') : null;
      if (!row || e.target !== row) return;
      if (row.classList.contains('vres')) return;
      e.preventDefault();
      var key = row.getAttribute('data-key');
      S.open = (S.open === key) ? null : key;
      renderRows();
    });

    /* 공지 배너 접기 — 접은 공지는 새 공지가 올라올 때 다시 보인다 */
    $('#mine').addEventListener('click', function (e) {
      var x = e.target.closest ? e.target.closest('[data-nclose]') : null;
      if (!x) return;
      e.preventDefault();
      var card = x.closest('.noticecard');
      storeSet(NOTICE_SEEN_KEY, card ? card.getAttribute('data-notice') : '');
      renderMine();
    });

    /* ---------------- 관리 탭 이벤트 ---------------- */
    $('#adminGo').addEventListener('click', adminTryUnlock);
    $('#adminPw').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); adminTryUnlock(); }
    });
    $('#adminPw').addEventListener('input', function () {
      var err = $('#adminErr');
      if (err) err.hidden = true;
    });
    $('#adminLockBtn').addEventListener('click', adminLockNow);

    /* 관리 탭 위쪽 전환 — 📅 월배차 달력 / 📞 비상연락망 */
    var adminTabs = $('#adminTabs');
    if (adminTabs) adminTabs.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-atab]') : null;
      if (!b) return;
      var k = b.getAttribute('data-atab');
      if (k !== 'cal' && k !== 'changes' && k !== 'live') return;
      if (S.admin.tab === k) return;
      S.admin.tab = k;
      renderAdmin();
      try { window.scrollTo(0, 0); } catch (err) {}
      if (k === 'live') enterLive();
    });

    /* 🗺️ 실시간 버스 위치 이벤트 */
    var adminLive = $('#adminLive');
    if (adminLive) {
      adminLive.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var rb = t.closest('[data-lroute]');
        if (rb) { liveSelectRoute(rb.getAttribute('data-lroute')); return; }
        if (t.closest('#liveRefresh')) {
          S.live.mapFailed = false;
          S.live.mapRetry = true;
          renderLive();
          fetchLive();
          return;
        }
        if (t.closest('#liveSave')) { liveSaveProxy(); return; }
        if (t.closest('#liveClear')) { liveClearProxy(); return; }
      });
      adminLive.addEventListener('change', function (e) {
        if (!e.target || e.target.id !== 'liveAuto') return;
        var st = S.live;
        st.auto = !!e.target.checked;
        if (st.auto && !liveProxyUrl()) st.info = '중계 서버 주소를 저장하면 1분마다 자동으로 갱신돼요.';
        else if (st.auto) { st.info = '1분마다 자동으로 새로고침해요.'; startLiveTimer(); }
        else { st.info = ''; stopLiveTimer(); }
        updateLiveChrome();
      });
    }

    /* 📅 월배차 달력 */
    $('#mcPrevM').addEventListener('click', function () {
      mcInitState(); mc.ym = mcShiftYm(mc.ym, -1); ssSet('mc_ym', mc.ym); mcRender();
    });
    $('#mcNextM').addEventListener('click', function () {
      mcInitState(); mc.ym = mcShiftYm(mc.ym, 1); ssSet('mc_ym', mc.ym); mcRender();
    });
    $('#mcVehSelect').addEventListener('change', function (e) {
      mcInitState(); mc.veh = e.target.value; storeSet('mc_veh', mc.veh); mcRender();
    });
    $('#mcToggleMode').addEventListener('click', function () {
      mcInitState(); mc.mode = mc.mode === 'cal' ? 'edit' : 'cal'; mcRender();
    });
    $('#mcInSeq1').addEventListener('change', function (e) {
      mcInitState();
      var next = mcStoredMonth(mc.ym, mc.veh);
      next.seq1 = Number(e.target.value);
      mcSaveMonth(mc.ym, mc.veh, next);
      mcRender();
    });
    $('#mcInShift1').addEventListener('change', function (e) {
      mcInitState();
      var next = mcStoredMonth(mc.ym, mc.veh);
      next.shift1 = e.target.value;
      mcSaveMonth(mc.ym, mc.veh, next);
      mcRender();
    });
    $('#mcInOffText').addEventListener('change', function (e) {
      mcInitState();
      var raw = String(e.target.value || '').split(/[\s,]+/).map(Number).filter(function (n) { return n >= 1 && n <= 31; });
      var uniq = [];
      raw.forEach(function (n) { if (uniq.indexOf(n) < 0) uniq.push(n); });
      uniq.sort(function (a, b) { return a - b; });
      var next = mcStoredMonth(mc.ym, mc.veh);
      next.off = uniq;
      mcSaveMonth(mc.ym, mc.veh, next);
      mcRender();
    });
    $('#mcBtnApplyText').addEventListener('click', function () {
      mcInitState(); mc.mode = 'cal'; mcRender();
    });

    /* 비상연락망 */
    $('#contactsBox').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-ctretry]')) { ctAutoFetch(); return; }
      if (t.closest('[data-ctpick]')) { ctPickFile(); return; }
      if (t.closest('[data-ctopen]')) { ctUnlock(); return; }
      if (t.closest('[data-ctaddopen]')) { ct.add = { kind: 'member' }; ct.edit = null; ct.del = null; ct.reset = false; ct.msg = ''; renderContacts(); return; }
      if (t.closest('[data-ctaddcancel]')) { ct.add = null; renderContacts(); return; }
      var kindBtn = t.closest('[data-ctkind]');
      if (kindBtn) { ctKindSwitch(kindBtn.getAttribute('data-ctkind')); return; }
      if (t.closest('[data-ctaddsave]')) { ctAddSave(); return; }
      if (t.closest('[data-ctmode]')) { ct.mode = !ct.mode; ct.edit = null; ct.del = null; renderContacts(); return; }
      var edBtn = t.closest('[data-ctedit]');
      if (edBtn) { ct.edit = edBtn.getAttribute('data-ctedit'); ct.del = null; ct.msg = ''; renderContacts(); return; }
      if (t.closest('[data-ctcancel]')) { ct.edit = null; renderContacts(); return; }
      if (t.closest('[data-ctsave]')) { ctSaveEdit(); return; }
      var delBtn = t.closest('[data-ctdelkey]');
      if (delBtn) { ct.del = delBtn.getAttribute('data-ctdelkey'); ct.edit = null; renderContacts(); return; }
      if (t.closest('[data-ctdelno]')) { ct.del = null; renderContacts(); return; }
      var delOk = t.closest('[data-ctdelok]');
      if (delOk) { ctDoDelete(delOk.getAttribute('data-ctdelok')); return; }
      if (t.closest('[data-ctreset]')) { ct.reset = true; ct.msg = ''; renderContacts(); return; }
      if (t.closest('[data-ctresetno]')) { ct.reset = false; renderContacts(); return; }
      if (t.closest('[data-ctresetok]')) { ctRestoreAll(); return; }
    });
    $('#contactsBox').addEventListener('input', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === 'ctPw') {
        var pwErr = document.querySelector('#contactsBox .lockerr');
        if (pwErr) pwErr.hidden = true;
        return;
      }
      if (t.id === 'ctFind') { ct.q = t.value || ''; ctPushList(); return; }
      /* 번호를 고치면 '확인 필요' 표시를 저절로 풀어 준다 (직접 누른 경우는 그대로 둔다) */
      if (t.hasAttribute && t.hasAttribute('data-ctf-phone')) {
        var cb = document.querySelector('#contactsBox [data-ctf-unc]');
        if (cb && cb.checked && !cb.getAttribute('data-touched')) {
          cb.checked = false;
          var ft = document.querySelector('#contactsBox .ctform');
          var hint = ft && ft.querySelector('.ctfhint');
          if (hint) { hint.hidden = false; hint.textContent = '번호를 고쳐서 \'확인 필요\' 표시를 풀었습니다.'; }
        }
      }
      if (t.hasAttribute && t.hasAttribute('data-ctf-unc')) t.setAttribute('data-touched', '1');
    });
    $('#contactsBox').addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.id === 'ctFile') {
        var file = t.files && t.files[0];
        t.value = '';
        ctReadFile(file);
        return;
      }
      if (!t || !t.hasAttribute || !t.hasAttribute('data-ctf-unc')) return;
      t.setAttribute('data-touched', '1');
      var ft = document.querySelector('#contactsBox .ctform');
      var hint = ft && ft.querySelector('.ctfhint');
      if (hint) hint.hidden = true;
    });
    $('#contactsBox').addEventListener('search', function (e) {
      var t = e.target;
      if (!t || t.id !== 'ctFind') return;
      ct.q = t.value || '';
      ctPushList();
    });
    $('#contactsBox').addEventListener('keydown', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === 'ctPw') {
        if (e.key === 'Enter') { e.preventDefault(); ctUnlock(); }
        return;
      }
      if (e.key !== 'Enter') return;
      if (t.hasAttribute && (t.hasAttribute('data-ctf-phone') || t.hasAttribute('data-ctf-name'))) { e.preventDefault(); ctSaveEdit(); return; }
      if (t.hasAttribute && (t.hasAttribute('data-cta-name') || t.hasAttribute('data-cta-phone'))) { e.preventDefault(); ctAddSave(); }
    });

    /* 📥 파일 요청 화면 — 버튼 하나로 비번 없이 받기 (2026-12-31) */
    var crBox = $('#contactReqBox');
    if (crBox) {
      crBox.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('[data-creqgo]')) { crDownload(); return; }
      });
    }

  }

  /* ---------------- 출발 전 알람 (2026-12-27, v190) ----------------
     내 배차 맨 위 오른쪽 스위치로 켜고 끈다. 켜 두면 콩이가 저녁에 다음 날 '내 회차'
     출발 N분 전 알람을 폰 시계에 넣고, 끄면 넣어 둔 알람을 끈다.
     스위치 상태·몇 분 전은 bus-proxy 워커(/push/pref)에 이름별로 보관하고 이 폰에도 기억한다. */
  function alarmHttpOk() {
    return location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  }
  function alarmSupported() { return alarmHttpOk(); }
  function alarmDeviceId() {
    var id = storeGet(ALARM_DEVICE_KEY);
    if (!id) {
      id = 'dev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      storeSet(ALARM_DEVICE_KEY, id);
    }
    return id;
  }
  function alarmLeadFromStore() {
    var v = parseInt(storeGet(ALARM_LEAD_KEY), 10);
    if (!isFinite(v) || v < ALARM_LEAD_MIN || v > ALARM_LEAD_MAX) return ALARM_LEAD_DEFAULT;
    return v;
  }
  function pushJson(path, body) {
    return fetch(PUSH_API + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || ('서버 ' + r.status));
        return j;
      });
    });
  }
  function alarmErrText(e) {
    var m = e && e.message ? e.message : String(e);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '인터넷 연결이 안 되는 것 같아요. 연결을 확인하고 다시 눌러 주세요.';
    return m;
  }
  function alarmNote(txt, kind) {
    S.alarm.note = txt || '';
    S.alarm.noteKind = kind || '';
    renderAlarm();
  }
  function alarmPrefBody(enabled) {
    return {
      person: myName() || defaultPerson() || FALLBACK_PERSON,
      enabled: !!enabled,
      lead: S.alarm.lead,
      device: alarmDeviceId()
    };
  }
  function alarmLeadShow() {
    var row = $('#alarmLeadRow');
    var inp = $('#alarmLeadInput');
    if (row) row.hidden = !alarmSupported() || S.alarm.state !== 'on';
    if (inp && document.activeElement !== inp) inp.value = String(S.alarm.lead);
  }
  function renderAlarm() {
    var card = $('#alarmCard'), btn = $('#alarmToggle'), sub = $('#alarmSub'), note = $('#alarmNote');
    if (!card || !btn) return;
    var a = S.alarm;
    var on = a.state === 'on';
    card.classList.toggle('on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.disabled = !!a.busy;
    if (a.state === 'unsupported') sub.textContent = '이 화면에서는 켤 수 없어요';
    else if (a.busy) sub.textContent = a.pending === 'off' ? '끄는 중…' : '켜는 중…';
    else if (a.saving) sub.textContent = '바꾸는 중…';
    else if (on) sub.textContent = '켜짐 · 출발 ' + a.lead + '분 전';
    else sub.textContent = '꺼짐';
    if (note) {
      note.hidden = !a.note;
      note.textContent = a.note || '';
      note.className = 'alarmnote' + (a.noteKind ? ' ' + a.noteKind : '');
    }
    alarmLeadShow();
  }
  function alarmToggleClick() {
    if (S.alarm.busy) return;
    if (S.alarm.state === 'on') alarmOff();
    else alarmOn();
  }
  function alarmOn() {
    if (S.alarm.busy) return;
    S.alarm.busy = true; S.alarm.pending = 'on'; S.alarm.note = ''; renderAlarm();
    pushJson('/push/pref', alarmPrefBody(true)).then(function (j) {
      if (j && j.lead) S.alarm.lead = j.lead;
      storeSet(ALARM_LEAD_KEY, String(S.alarm.lead));
      storeSet(ALARM_KEY, 'on');
      S.alarm.state = 'on';
      S.alarm.note = '';
      S.alarm.noteKind = 'ok';
    }).catch(function (e) {
      S.alarm.state = 'off';
      alarmNote('켜지 못했어요: ' + alarmErrText(e), 'err');
    }).then(function () {
      S.alarm.busy = false;
      renderAlarm();
    });
  }
  function alarmOff() {
    if (S.alarm.busy) return;
    S.alarm.busy = true; S.alarm.pending = 'off'; S.alarm.note = ''; renderAlarm();
    pushJson('/push/pref', alarmPrefBody(false)).then(function () {
      storeSet(ALARM_KEY, 'off');
      S.alarm.state = 'off';
      S.alarm.note = '';
      S.alarm.noteKind = 'ok';
    }).catch(function (e) {
      alarmNote('끄지 못했어요: ' + alarmErrText(e), 'err');
    }).then(function () {
      S.alarm.busy = false;
      renderAlarm();
    });
  }
  function alarmLeadSave() {
    var inp = $('#alarmLeadInput');
    var raw = inp ? String(inp.value == null ? '' : inp.value).trim() : '';
    var v = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || !isFinite(v)) { alarmNote('숫자로 적어 주세요. (출발 1~60분 전)', 'err'); return; }
    if (v < ALARM_LEAD_MIN || v > ALARM_LEAD_MAX) {
      alarmNote('출발 ' + ALARM_LEAD_MIN + '분 전부터 ' + ALARM_LEAD_MAX + '분 전 사이로 적어 주세요.', 'err');
      return;
    }
    S.alarm.lead = v;
    storeSet(ALARM_LEAD_KEY, String(v));
    if (S.alarm.state !== 'on') { renderAlarm(); return; }
    S.alarm.saving = true; S.alarm.note = ''; renderAlarm();
    pushJson('/push/pref', alarmPrefBody(true)).then(function (j) {
      var saved = (j && j.lead) || v;
      S.alarm.lead = saved;
      storeSet(ALARM_LEAD_KEY, String(saved));
      S.alarm.note = '';
      S.alarm.noteKind = 'ok';
    }).catch(function (e) {
      S.alarm.note = '바꾸지 못했어요: ' + alarmErrText(e);
      S.alarm.noteKind = 'err';
    }).then(function () {
      S.alarm.saving = false;
      renderAlarm();
    });
  }
  function loadAlarm() {
    S.alarm.lead = alarmLeadFromStore();
    if (!alarmSupported()) { S.alarm.state = 'unsupported'; renderAlarm(); return; }
    S.alarm.state = storeGet(ALARM_KEY) === 'on' ? 'on' : 'off';
    renderAlarm();
    pushJson('/push/pref').then(function (j) {
      var name = myName() || defaultPerson() || FALLBACK_PERSON;
      var p = j && j.prefs ? j.prefs[name] : null;
      if (p) {
        S.alarm.state = p.enabled ? 'on' : 'off';
        if (p.lead && p.lead >= ALARM_LEAD_MIN && p.lead <= ALARM_LEAD_MAX) S.alarm.lead = p.lead;
        storeSet(ALARM_LEAD_KEY, String(S.alarm.lead));
        storeSet(ALARM_KEY, S.alarm.state);
      }
      renderAlarm();
    }).catch(function () {});
  }

  /* ---------------- 소프트 키보드 (2026-12-19) ---------------- */
  /* Android Chrome: viewport meta 의 interactive-widget=resizes-content 로 키보드가 올라오면 layout viewport 가
     줄어들어 결과 목록을 끝까지 스크롤할 수 있다. 그 옵션을 따르지 않아 visualViewport 만 줄어드는 기기에서도
     결과가 키보드에 가리지 않게, 키보드 높이만큼 아래 여백(--kbextra)을 보충한다.
     키보드가 올라와 있는 동안에는 탭바를 숨겨 결과에 화면을 내어 준다. */
  var kbBaseH = 0, kbLastW = 0;
  function kbTouch() { return (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window; }
  function kbIsOpen() {
    var h = window.innerHeight || 0;
    if (!kbTouch() || !h) return false;
    if (kbBaseH && h < kbBaseH - 120) return true;
    var vv = window.visualViewport;
    if (vv && vv.scale < 1.05 && h - vv.height > 120) return true;
    return false;
  }
  function syncKeyboard() {
    var h = window.innerHeight || 0, w = window.innerWidth || 0;
    var vv = window.visualViewport;
    if (kbLastW && Math.abs(w - kbLastW) > 50) kbBaseH = h;   /* 회전 등 폭이 바뀌면 기준 높이를 다시 잡는다 */
    kbLastW = w;
    var open = kbIsOpen();
    if (h && (!kbBaseH || (!open && h > kbBaseH))) kbBaseH = h;
    var extra = 0;
    if (open && vv && vv.scale < 1.05) extra = Math.max(0, Math.round(h - vv.height));
    document.body.classList.toggle('kbopen', open);
    document.documentElement.style.setProperty('--kbextra', (extra > 120 ? extra : 0) + 'px');
    /* 키보드가 올라온 채 차량 검색 중이면 결과가 가려지지 않게 자리를 맞춘다 */
    if (document.body.classList.contains('vehsearching')) setTimeout(fitVehList, 80);
  }
  function wireKeyboard() {
    kbBaseH = window.innerHeight || 0;
    kbLastW = window.innerWidth || 0;
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncKeyboard);
      window.visualViewport.addEventListener('scroll', syncKeyboard);
    }
    window.addEventListener('resize', syncKeyboard);
    window.addEventListener('orientationchange', function () { setTimeout(syncKeyboard, 300); });
    syncKeyboard();
  }

  /* ---------------- 시작 ---------------- */
  var lastLoad = 0;

  /* 앱을 다시 열었을 때 새 배차표를 다시 확인한다 */
  function refreshData() {
    return loadVehicleClass().then(loadIndex).then(function () {
      var today = kstToday();
      var todo = S.index.map(function (x) { return x.date; }).filter(function (d) {
        return d >= today || !Object.prototype.hasOwnProperty.call(S.data, d);
      });
      if (!todo.length) { render(); return null; }
      todo.forEach(function (d) {
        if (Object.prototype.hasOwnProperty.call(S.data, d)) delete S.data[d];
        S.loading[d] = true;
      });
      render();
      return Promise.all(todo.map(function (d) {
        return loadDate(d).then(function () { delete S.loading[d]; });
      })).then(function () { render(); });
    }).catch(function () {});
  }

  function boot() {
    wire();
    wireKeyboard();
    ensureStart();
    loadAlarm();
    lastLoad = Date.now();
    /* 앱을 새로 열면 늘 '내 배차'부터 보여 준다 (지난 탭을 기억해 두지 않는다) */
    S.tab = 'mine';
    try { storeSet('dj_tab_v1', 'mine'); } catch (e) {}
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Date.now() - lastLoad > 5 * 60 * 1000) {
        lastLoad = Date.now();
        refreshData();
      }
    });

    var today = kstToday();
    var first = pickDate(today);

    Promise.all([loadConfig(), loadIndex(), loadMenu(), loadVehicleClass()]).then(function () {
      var savedMe = myName();
      S.person = savedMe || '';
      first = pickDate(today);
      if (S.index.length) {
        S.index.forEach(function (x) { if (!Object.prototype.hasOwnProperty.call(S.data, x.date)) S.loading[x.date] = true; });
      }
      ensureLookup();
      render();

      if (!first) {
        if (!savedMe) openSheet('me');
        return;
      }

      loadDate(first).then(function () {
        delete S.loading[first];
        render();
        var rest = S.index.map(function (x) { return x.date; });
        return Promise.all(rest.map(function (ds) {
          return loadDate(ds).then(function () { delete S.loading[ds]; });
        }));
      }).then(function () {
        render();
        S.booted = true;
        /* 이 기기에서 처음 열었다면 내 이름부터 고르게 한다 */
        if (!storeGet(ME_KEY)) openSheet('me');
      });
    }).catch(function () {
      $('#mine').innerHTML = '<div class="emptybox">배차 데이터를 불러오지 못했습니다.<br>인터넷 연결을 확인한 뒤 앱을 다시 열어 주세요.</div>';
    });
  }

  function ensureStart() {
    /* 이름을 아직 안 골랐으면 비워 둔다 (남의 이름으로 시작하지 않게) */
    S.person = storeGet(ME_KEY) || '';
    renderChrome();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* 화면 점검용 통로 (앱 동작에는 영향 없음) */
  window.__dj = {
    state: S,
    render: render,
    setTab: setTab,
    lookup: function (o) {
      o = o || {};
      if (o.date) S.lookup.date = o.date;
      if (o.route) S.lookup.route = o.route;
      if (o.shift) S.lookup.shift = o.shift;
      if (o.find != null) S.lookup.find = o.find;
      S.open = null;
      render();
    },
    person: function (n) { S.person = n; render(); },
    resolveDay: resolveDay,
    personSpot: personSpot,
    popup: { open: openDayPopup, close: closeDayPopup },
    admin: {
      authed: adminAuthed,
      unlock: function (pw) { var i = $('#adminPw'); if (i) i.value = String(pw == null ? '' : pw); return adminTryUnlock(); },
      lock: adminLockNow,
      tab: function (k) { S.admin.tab = (k === 'changes' || k === 'live') ? k : 'cal'; renderAdmin(); return S.admin.tab; },
      render: renderAdmin,
      overrides: overridesAll,
      notices: noticesAll,
      cal: mc,
      calendar: mcRender,
      contacts: function () {
        return { status: ct.status, mode: ct.mode, edit: ct.edit, del: ct.del, add: ct.add,
          count: ct.data ? ct.data.count : 0, edits: ctEditChars(), saved: !!ctLocalData() };
      },
      contactSave: ctSaveEdit,
      contactAdd: ctAddSave
    },
    live: {
      state: function () { return S.live; },
      fetch: fetchLive,
      parse: parseLiveBuses,
      save: liveSaveProxy,
      clear: liveClearProxy,
      enter: enterLive,
      proxyUrl: liveProxyUrl
    },
    alarm: {
      state: function () { return S.alarm; },
      on: alarmOn,
      off: alarmOff,
      saveLead: alarmLeadSave,
      render: renderAlarm,
      supported: alarmSupported
    },
    contactReq: {
      state: function () { return { busy: cr.busy, err: cr.err }; },
      render: renderContactReq
    }
  };

  /* 서비스 워커 (홈 화면 앱처럼 동작) */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
