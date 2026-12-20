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

  var S = {
    person: null,
    tab: 'mine',
    index: [],          // [{date, weekday, routes}]
    data: {},           // date -> 배차 JSON (관리자 수정을 덮어쓴 것) | null
    raw: {},            // date -> 카페 원본 배차 JSON (수정 되돌리기용)
    loading: {},
    config: null,
    vehicleClass: {},   // 차량 번호 -> '수소'·'전기'·'일반' (data/vehicle-class.json, 손으로 굽는 별도 파일) | 값 없는 차는 미정
    lookup: { date: null, route: null, shift: 'am', find: '', focus: null },   // find: 차량 번호 검색어, focus: 결과를 눌러 넘어온 차량 줄
    all: { date: null, route: 'all', find: '', cal: null },   // 전체시간표 화면
    menu: { data: null, raw: null, loading: false, week: 0 },  // 식단표 화면
    admin: { sub: 'home', date: null, route: null, edit: null, week: 0,
      noticeEdit: null, del: null, msg: '',                      // 관리 탭
      mmonth: null, mroute: null, mZoom: false,                // 월배차 (달·노선·확대) — 달을 고르기 전에는 이번 달
      mveh: {}, mstart: '', mfocus: '',                          // 월배차 계산기 (달|노선별 차량·시작 교대·보는 기사)
      editTab: 'dispatch',                                       // 배차 및 식단표 수정 — 안쪽 전환 탭
      rt: null },                                                // 노선별 운행시간표
    open: null,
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
  /* 입력값에서 숫자만 남긴다 — 숫자 키보드로 번호 끝자리만 쳐도 찾을 수 있게 */
  function vehQuery() { return String(S.lookup.find || '').replace(/\D/g, ''); }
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
  function vehShiftHtml(ds, route, v, shift, b, lastNo) {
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
    return '<div class="vshift ' + shift + '">' +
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
  function renderVehResults(ds, d, q) {
    var box = $('#rows'), head = $('#listHead');
    var mq = vehMatchQ(q);
    var list = vehResults(d, mq);
    head.innerHTML = '<span>차량 번호 ‘' + esc(mq) + '’ 검색</span><span class="cnt">' + list.length + '대</span>';
    if (!list.length) {
      box.innerHTML = '<div class="emptybox">그 날짜에 끝자리 ‘' + esc(mq) + '’인 차량이 없습니다.' +
        '<br><small>끝자리를 다시 확인하거나 ◀ ▶로 다른 날짜를 보세요.</small></div>';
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
        '<div class="vshifts">' + vehShiftHtml(ds, route, v, 'am', b, lastNo) +
        vehShiftHtml(ds, route, v, 'pm', b, lastNo) + '</div>' +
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
    if (vl) vl.classList.toggle('searching', !!vehQuery());
    /* 검색 중에는 상단 머리글을 접고 차량 번호 입력칸을 화면 위에 고정한다 (키보드가 올라와도 입력칸이 남게).
       검색어를 다 지워 일반 조회로 돌아오면 달력이 보이게 맨 위로 올린다 (결과 카드로 넘어갈 때는 건드리지 않음). */
    var vcl = $('#vehClose'); if (vcl) vcl.hidden = !vehQuery();
    /* 차량 검색에서도 화면을 따로 바꾸지 않는다 — 내 배차 이름 검색과 같은 방식(그냥 입력칸·목록)으로 두면
       휴대폰 자판이 정상으로 뜬다. 예전의 머리글 접기·입력칸 고정은 쓰지 않는다. */
    document.body.classList.remove('vehsearching');
    var wasSearch = !!S.lookup._vehWas;
    var isSearch = !!vehQuery();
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
    if (dateEl) {
      if (ds) {
        if (q) {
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
    /* 차량 번호를 입력한 때는 노선·교대와 상관없이 그 날짜 전체에서 찾는다 */
    if (q) { renderVehResults(ds, d, q); return; }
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
    $('#viewAdmin').hidden = tab !== 'admin';
    if (tab !== 'lookup') {
      document.body.classList.remove('vehsearching');
      fitVehList();
    }
    if (tab === 'mine') renderMine();
    else if (tab === 'lookup') renderLookup();
    else if (tab === 'menu') { if (!S.menu.data) loadMenu().then(function () { if (S.tab === 'menu') renderMenu(); }); renderMenu(); }
    else if (tab === 'admin') renderAdmin();
    else renderAll();
    if (S.popupDate) renderDayPopup();
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === S.tab);
    });
  }

  function setTab(tab) {
    if (tab !== 'mine' && tab !== 'lookup' && tab !== 'all' && tab !== 'menu' && tab !== 'admin') return;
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
    /* 관리 탭에 들어오면 늘 목차부터 보여 준다 */
    if (tab === 'admin' && S.tab !== 'admin') { S.admin.sub = 'home'; S.admin.msg = ''; }
    S.tab = tab;
    storeSet('dj_tab_v1', tab);
    if (tab !== 'admin') {
      var cel = $('#adminContacts');
      if (cel && cel.innerHTML) cel.innerHTML = '';
    }
    closeDayPopup();
    render();
    window.scrollTo(0, 0);
  }

  /* ---------------- 관리 탭 ---------------- */
  function adminAuthed() { return ssGet(ADMIN_AUTH_KEY) === '1'; }

  function adminMsgHtml() {
    return '<p class="adminmsg"' + (S.admin.msg ? '' : ' hidden') + '>' + esc(S.admin.msg || '') + '</p>';
  }
  /* 다시 그리지 않고 지금 보이는 패널의 안내줄만 바꾼다 (입력하던 값을 잃지 않게) */
  function setPanelMsg(txt) {
    var el = document.querySelector('#adminPanel .apanel:not([hidden]) .adminmsg');
    if (!el) return;
    el.textContent = txt || '';
    el.hidden = !txt;
  }

  /* 관리 목차 — 병수 님이 정한 4개만 노출한다 (배차·식단표 수정은 한 화면에서 탭으로 전환) */
  var ADMIN_MENU = [
    { key: 'monthly', ico: '📅', name: '월배차', sub: '노선별 월간 배차표 보기·교체' },
    { key: 'edit', ico: '📝', name: '배차 및 식단표 수정', sub: '운행시간표·배차 수정과 주간 식단표 메뉴 수정' },
    { key: 'routes', ico: '🕒', name: '노선별 운행시간표', sub: '노선·요일별 순번 회차 출발 시각 보기' },
    { key: 'contacts', ico: '📞', name: '비상연락망', sub: '지금은 비공개 보호로 내려 두었습니다' }
  ];
  var ADMIN_PANELS = { home: '#adminHome', monthly: '#adminMonthly', edit: '#adminEdit',
    routes: '#adminRoutes', notice: '#adminNotice', contacts: '#adminContacts' };

  function renderAdmin() {
    var lock = $('#adminLock'), panel = $('#adminPanel');
    if (!lock || !panel) return;
    var on = adminAuthed();
    lock.hidden = on;
    panel.hidden = !on;
    if (!on) {
      var err = $('#adminErr');
      if (err) err.hidden = true;
      /* 잠긴 뒤에는 비상연락망 목록을 화면(DOM)에서도 지운다 */
      var cel0 = $('#adminContacts');
      if (cel0 && cel0.innerHTML) cel0.innerHTML = '';
      return;
    }
    var sub = S.admin.sub || 'home';
    Object.keys(ADMIN_PANELS).forEach(function (k) {
      var el = $(ADMIN_PANELS[k]);
      if (el) el.hidden = (k !== sub);
    });
    /* 비상연락망은 그 화면을 열 때만 그려 두고, 다른 화면으로 옮기면 바로 지운다 */
    if (sub !== 'contacts') {
      var cel = $('#adminContacts');
      if (cel && cel.innerHTML) cel.innerHTML = '';
    }
    var back = $('#adminHomeBtn');
    if (back) back.hidden = (sub === 'home');
    if (sub === 'home') renderAdminHome();
    else if (sub === 'monthly') renderAdminMonthly();
    else if (sub === 'edit') renderAdminEdit();
    else if (sub === 'routes') renderAdminRoutes();
    else if (sub === 'notice') renderAdminNotice();
    else if (sub === 'contacts') renderAdminContacts();
  }

  /* ---- 목차 2) 배차 및 식단표 수정 — 한 화면 안에서 탭(🚌 배차 수정 / 🍚 식단표 수정)으로 전환한다 ---- */
  function renderAdminEdit() {
    var tab = S.admin.editTab === 'menu' ? 'menu' : 'dispatch';
    var seg = $('#adminEditSeg');
    if (seg) {
      Array.prototype.forEach.call(seg.querySelectorAll('[data-edittab]'), function (b) {
        var on = b.getAttribute('data-edittab') === tab;
        if (on) b.classList.add('on'); else b.classList.remove('on');
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }
    var d = $('#adminDispatch'), m = $('#adminMenu');
    if (d) d.hidden = (tab !== 'dispatch');
    if (m) m.hidden = (tab !== 'menu');
    if (tab === 'menu') renderAdminMenu();
    else renderAdminDispatch();
  }

  function renderAdminHome() {
    var box = $('#adminHome');
    if (!box) return;
    box.innerHTML = adminMsgHtml() +
      '<div class="adtochead">관리 목차</div>' +
      '<div class="adtoc">' + ADMIN_MENU.map(function (m) {
        return '<button type="button" class="adtoccard" data-asub="' + m.key + '">' +
          '<span class="adtocico" aria-hidden="true">' + m.ico + '</span>' +
          '<span class="adtocmain"><b>' + m.name + '</b><small>' + m.sub + '</small></span>' +
          '<span class="adtocarrow" aria-hidden="true">›</span></button>';
      }).join('') + '</div>' +
      '<p class="adtocnote">고친 배차·식단은 이 기기에만 저장되고 다른 기사님 폰에는 보이지 않습니다.</p>';
  }

  /* ---- 목차 1) 월배차 ---- */
  var MONTHLY_ROUTES = ['189-1', '115-1', '129-1', '189', '187'];
  /* 달마다 따로 둔다 — 2026년 12월은 5개 노선, 2027년 1월은 지금 189-1번 표만 들어 있다.
     사진은 12월 assets/monthly/<노선>.jpg, 다른 달은 assets/monthly/<노선>-<연월>.jpg */
  var MONTHLY_MONTHS = [
    { key: '2026-12', name: '2026년 12월', short: '12월', routes: ['189-1', '115-1', '129-1', '189', '187'] },
    { key: '2027-01', name: '2027년 1월', short: '1월', routes: ['189-1'] }
  ];
  var MONTHLY_KEY = 'dj_monthly_imgs_v1';       // 노선별로 바꾼 월배차 사진 (dataURL)

  function monthlyMonth(key) {
    for (var i = 0; i < MONTHLY_MONTHS.length; i++) if (MONTHLY_MONTHS[i].key === key) return MONTHLY_MONTHS[i];
    return MONTHLY_MONTHS[0];
  }
  /* 처음 열 때 보여 줄 달 — 이번 달 표가 있으면 이번 달, 없으면 첫 달(2026년 12월) */
  function monthlyDefaultMonth() {
    var ym = String(kstToday()).slice(0, 7);
    for (var i = 0; i < MONTHLY_MONTHS.length; i++) if (MONTHLY_MONTHS[i].key === ym) return ym;
    return MONTHLY_MONTHS[0].key;
  }
  function monthlyImgs() {
    var o = storeJson(MONTHLY_KEY, {});
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  }
  /* 12월은 예전처럼 노선 이름으로, 다른 달은 '연월:노선'으로 기기에 바꾼 사진을 둔다 */
  function monthlyImgKey(month, route) { return month === '2026-12' ? route : (month + ':' + route); }
  function monthlyCustom(month, route) { return !!monthlyImgs()[monthlyImgKey(month, route)]; }
  function monthlySrc(month, route) {
    var imgs = monthlyImgs();
    return imgs[monthlyImgKey(month, route)] ||
      ('assets/monthly/' + route + (month === '2026-12' ? '' : '-' + month) + '.jpg');
  }

  function renderAdminMonthly() {
    var box = $('#adminMonthly');
    if (!box) return;
    var meta = monthlyMonth(S.admin.mmonth || monthlyDefaultMonth());
    var month = meta.key;
    S.admin.mmonth = month;
    var route = meta.routes.indexOf(S.admin.mroute) >= 0 ? S.admin.mroute : meta.routes[0];
    S.admin.mroute = route;
    var custom = monthlyCustom(month, route);
    var monthChips = MONTHLY_MONTHS.map(function (mm) {
      return '<button type="button" class="chip' + (mm.key === month ? ' on' : '') +
        '" data-mmonth="' + mm.key + '">' + esc(mm.name) + '</button>';
    }).join('');
    var chips = meta.routes.map(function (rt) {
      return '<button type="button" class="chip' + (rt === route ? ' on' : '') +
        '" data-mroute="' + rt + '">' + rt + '</button>';
    }).join('');
    var mtitle = esc(route) + '번 ' + esc(meta.short) + ' 배차표';
    box.innerHTML = adminMsgHtml() +
      '<div class="adtochead">📅 월배차</div>' +
      '<div class="field"><div class="label">달</div><div class="chips mmonths">' + monthChips + '</div></div>' +
      '<div class="field"><div class="label">노선</div><div class="chips mchips' + (meta.routes.length < 3 ? ' mfew' : '') + '">' + chips + '</div></div>' +
      '<div class="mbar"><b class="mtitle">' + mtitle +
        (custom ? '<span class="mbadge">내 사진</span>' : '') + '</b>' +
        '<button type="button" class="mzoom" data-mzoom="1">' +
        (S.admin.mZoom ? '작게 보기' : '🔍 크게 보기') + '</button></div>' +
      '<div class="mwrap' + (S.admin.mZoom ? ' big' : '') + '" id="mWrap">' +
        '<img id="mImg" src="' + esc(monthlySrc(month, route)) + '" alt="' + mtitle + '">' +
      '</div>' +
      '<div class="adrowacts macts">' +
        '<button type="button" class="adbtn" data-mupload="1">+ 사진 바꾸기(기기 저장)</button>' +
        (custom ? '<button type="button" class="adbtn danger" data-mreset="1">원본으로 되돌리기</button>' : '') +
      '</div>' +
      '<input id="mFile" type="file" accept="image/*" hidden>' +
      '<p class="adhelp">순번과 <b>휴</b> 표시만 있는 ' + esc(meta.short) + ' 배차표입니다. 글씨가 작으면 <b>크게 보기</b>를 눌러 옆으로 밀어 보세요. 사진을 바꾸면 이 기기에만 저장되고 언제든 원본으로 되돌릴 수 있습니다.</p>' +
      mcalcHtml(month, route);
    var im = $('#mImg');
    if (im) im.addEventListener('error', function () {
      var wrap = $('#mWrap');
      if (wrap) wrap.innerHTML = '<div class="emptybox">배차표 사진을 불러오지 못했습니다.<br>인터넷 연결을 확인한 뒤 다시 열어 주세요.</div>';
    });
  }

  /* ---- 목차 1-2) 월배차 계산: 차량(순번)별 휴무일과 오전(A)/오후(P)·총 근무 일수 ----
     · 표에서 읽은 '휴' 칸은 data/monthly-<연월>.json 에 있다. (월배차표 계획값 — 12월 5개 노선, 2027년 1월 189-1번)
     · 기준은 '실제 일배차표(data/YYYY-MM-DD.json)가 있는 날'만이다 (2026-12-07 병수 님 지시).
       - index.json 의 날짜 목록을 그대로 따르므로 자료가 늘면 자동으로 범위가 늘어난다.
       - 아직 그 달 일배차표가 하나도 없으면 계산·달력에 넣지 않고 모두 '미정'으로 둔다.
     · 발표된 날의 근무/휴무는 실제 일배차표를 그대로 쓴다 (다른 차량 대무 포함).
     · 규칙: 휴무일 다음 날마다 오전(A) ↔ 오후(P)가 바뀐다.
       - 그 달 첫 근무일의 시작 교대는 '전 달 마지막 상태'로 정한다 (2026-12-07 병수 님 확정).
         ① 전 달 말일이 근무일이면 그날의 오전/오후를 그대로 이어받는다.
         ② 전 달 말일이 휴무면 그 전 마지막 근무일에서 휴무로 한 번 뒤집는다(오전이었으면 이 달은 오후).
         ③ 이 달 안에서는 휴무 다음 날마다 오전↔오후가 뒤집힌다.
       - 전 달 자료로도 판단이 안 되는 차량만 발표된 날 실제 배차표와 맞춰 보고 '확인 필요'로 표시한다.
     · 사용자가 [오전 시작]/[오후 시작]을 눌러 직접 바꿔 볼 수 있다 (발표된 날 안에서만). ---- */
  function mcalUrl(month) { return 'data/monthly-' + month + '.json'; }

  /* 전 달 마지막 9일 — 그 달 첫 근무일의 시작 교대를 전 달 말일에서 이어받을 때 본다
     (2026-12 이면 2026-11-30 ~ 2026-11-22) */
  function mdrvPrevDates(month) {
    var y = parseInt(String(month).slice(0, 4), 10), m = parseInt(String(month).slice(5, 7), 10);
    var d = new Date(Date.UTC(y, m - 1, 0)), out = [], i, mm, dd;
    for (i = 0; i < 9; i++) {
      mm = d.getUTCMonth() + 1; dd = d.getUTCDate();
      out.push(d.getUTCFullYear() + '-' + (mm < 10 ? '0' : '') + mm + '-' + (dd < 10 ? '0' : '') + dd);
      d.setUTCDate(dd - 1);
    }
    return out;
  }
  function mdrvPrevLabel(month) {
    var p = mdrvPrevDates(month)[0] || '';
    return parseInt(p.slice(5, 7), 10) + '월 ' + parseInt(p.slice(8, 10), 10) + '일';
  }
  function mdrvMonthNum(month) { return parseInt(String(month).slice(5, 7), 10); }
  function mdrvYearNum(month) { return parseInt(String(month).slice(0, 4), 10); }

  /* 이 달에 실제 일배차표(data/YYYY-MM-DD.json)가 있는 날짜만 계산에 쓴다.
     index.json 의 날짜 목록을 그대로 따르므로 자료가 늘거나 줄면 범위도 자동으로 따라간다. */
  function mdrvMonthDates(month) {
    var out = [];
    (S.index || []).forEach(function (x) {
      if (String(x.date).slice(0, 7) === month) out.push(String(x.date));
    });
    out.sort();
    return out;
  }
  function mdrvDayNum(ds) { return parseInt(String(ds).slice(8, 10), 10) || 0; }
  function mdrvAnnMap(dates) {
    var m = {};
    (dates || []).forEach(function (ds) { m[mdrvDayNum(ds)] = true; });
    return m;
  }

  var mcalByMonth = {};      // 연월 -> { status, data, error }
  var mdrvCache = {};
  var mdrvInfo = { month: '', route: '', no: '', status: 'idle', days: [], crew: null, focus: '', start: 'am', drv: {} };

  function mcalEntry(month) {
    if (!mcalByMonth[month]) mcalByMonth[month] = { status: 'idle', data: null, error: '' };
    return mcalByMonth[month];
  }
  function mcalLoad(month) {
    var me = mcalEntry(month);
    if (me.status === 'loading' || me.status === 'ready') return;
    me.status = 'loading'; me.error = '';
    fetch(mcalUrl(month) + '?t=' + nowMs(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http'); return r.json(); })
      .then(function (j) { me.data = j; me.status = 'ready'; mcalRerender(); })
      .catch(function () { me.status = 'error'; me.error = '계산 자료를 불러오지 못했습니다.'; mcalRerender(); });
  }
  function mcalRerender() {
    if (S.tab === 'admin' && S.admin.sub === 'monthly' && adminAuthed()) renderAdminMonthly();
  }
  function mcalRouteData(month, route) {
    var rs = (mcalEntry(month).data && mcalEntry(month).data.routes) || [], i;
    for (i = 0; i < rs.length; i++) if (rs[i].route === route) return rs[i];
    return null;
  }
  /* 휴무일 다음 근무일마다 교대가 바뀌는 1~31일 교대표 */
  function mcalSeq(off, start) {
    var isOff = {}, seq = [], cur = start, prevOff = false, started = false, d;
    (off || []).forEach(function (x) { isOff[x] = true; });
    for (d = 1; d <= 31; d++) {
      if (isOff[d]) { seq.push('off'); prevOff = true; continue; }
      if (started && prevOff) cur = (cur === 'am' ? 'pm' : 'am');
      started = true; prevOff = false;
      seq.push(cur);
    }
    return seq;
  }
  function mcalFirstWork(off) {
    var isOff = {};
    (off || []).forEach(function (x) { isOff[x] = true; });
    for (var d = 1; d <= 31; d++) if (!isOff[d]) return d;
    return 1;
  }
  function mdrvDay(ds) {
    if (mdrvCache[ds]) return mdrvCache[ds];
    mdrvCache[ds] = fetch('data/' + ds + '.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
    return mdrvCache[ds];
  }
  /* 표의 순번(예: 64, 770, 05)과 배차 자료의 차량번호(예: 64, 2770, 1805)를 같은 차로 본다 */
  function mdrvMatch(val, no) {
    var a = parseInt(String(val == null ? '' : val).replace(/[^0-9]/g, ''), 10);
    var b = parseInt(String(no == null ? '' : no).replace(/[^0-9]/g, ''), 10);
    if (!a || !b) return false;
    return a === b || a === 1800 + b || a === 2000 + b;
  }
  /* 한 날짜 자료에서 그 노선·차량(순번)을 찾는다 (그날 휴무면 null) */
  function mdrvInDay(doc, route, no) {
    var rs = (doc && doc.routes) || [], r = null, x;
    for (x = 0; x < rs.length; x++) if (rs[x].route === route) r = rs[x];
    if (!r) return null;
    for (x = 0; x < (r.vehicles || []).length; x++) {
      var v = r.vehicles[x];
      if (mdrvMatch(v.vehicle, no) && v.am_driver && v.pm_driver) return v;
    }
    return null;
  }
  function mdrvRoleOf(v, who) {
    if (!v || !who) return '';
    if (v.am_driver === who) return 'am';
    if (v.pm_driver === who) return 'pm';
    return '';
  }
  /* 하루 자료 전체(모든 노선·모든 차량)에서 그 기사가 탄 칸을 찾는다 — 다른 차로 대신 근무(대무)까지 포함.
     같은 이름이 하루에 여러 칸에 보이면(동명이인) ① 보던 차 ② 같은 노선 ③ 먼저 나온 칸 순으로 고른다.
     sameOnly 면 같은 노선 안의 칸만 본다(동명이인이 있는 이름은 다른 노선의 같은 이름을 대무로 오인하지 않게). */
  function mdrvFindDriver(doc, who, prefRoute, prefNo, sameOnly) {
    if (!doc || !who) return null;
    var rs = doc.routes || [], x, y, r, v, role, sameRoute = null, first = null, hit;
    for (x = 0; x < rs.length; x++) {
      r = rs[x];
      if (sameOnly && prefRoute && r.route !== prefRoute) continue;
      for (y = 0; y < (r.vehicles || []).length; y++) {
        v = r.vehicles[y];
        role = (v.am_driver === who) ? 'am' : ((v.pm_driver === who) ? 'pm' : '');
        if (!role) continue;
        hit = { role: role, route: r.route, vehicle: String(v.vehicle == null ? '' : v.vehicle),
          no: String(v.no == null ? '' : v.no) };
        if (prefRoute && r.route === prefRoute && mdrvMatch(v.vehicle, prefNo)) return hit;
        if (!sameRoute && prefRoute && r.route === prefRoute) sameRoute = hit;
        if (!first) first = hit;
      }
    }
    return sameRoute || first;
  }
  /* 12월 1~11일 사이 하루에 같은 이름이 두 칸 이상 나오면 동명이인이 있는 이름으로 본다 */
  function mdrvNameTwin(list, who) {
    var i, doc, rs, x, r, y, v, n;
    if (!who) return false;
    for (i = 0; i < list.length; i++) {
      doc = list[i]; if (!doc) continue;
      n = 0; rs = doc.routes || [];
      for (x = 0; x < rs.length; x++) {
        r = rs[x];
        for (y = 0; y < (r.vehicles || []).length; y++) {
          v = r.vehicles[y];
          if (v.am_driver === who) n += 1;
          if (v.pm_driver === who) n += 1;
          if (n >= 2) return true;
        }
      }
    }
    return false;
  }
  /* 그 기사가 12월 1~11일 어느 노선·차량에서 오전/오후를 뛰었는지 전부 훑는다 (어디에도 없으면 그날만 휴무) */
  function mdrvScanDriver(list, who, prefRoute, prefNo, sameOnly) {
    var map = {}, where = {}, i, hit, dn;
    for (i = 0; i < list.length; i++) {
      dn = mdrvDayNum(list[i] && list[i].date) || (i + 1);
      hit = mdrvFindDriver(list[i], who, prefRoute, prefNo, sameOnly);
      if (hit) { map[dn] = hit.role; where[dn] = hit; }
      else map[dn] = 'off';
    }
    return { map: map, where: where };
  }
  /* 12월 1~11일 배차표로 이 차량의 두 기사를 찾고, 두 기사 각각의 실제 근무(대무 포함)를 모은다.
     (시작 교대는 아래에서 11월 말일 기준으로 다시 정한다. 이 대조는 확인이 안 될 때의 대비책) */
  function mdrvLoad(month, route, no, off) {
    mdrvInfo = { month: month, route: route, no: String(no), status: 'loading', days: [], crew: null, focus: '', start: 'am', drv: {}, dates: [] };
    var dates = mdrvMonthDates(month);
    Promise.all(dates.map(function (ds) { return mdrvDay(ds); })).then(function (list) {
      var days = [], pairs = {}, best = '', bestN = 0, byDay = {}, okDays = {};
      list.forEach(function (doc, i) {
        var dn = mdrvDayNum(dates[i]);
        if (!doc) return;
        okDays[dn] = true;                    // 그날 배차표를 읽었다
        var rs = doc.routes || [], r = null, x, vi, v;
        for (x = 0; x < rs.length; x++) if (rs[x].route === route) r = rs[x];
        if (!r) return;
        for (vi = 0; vi < (r.vehicles || []).length; vi++) {
          v = r.vehicles[vi];
          if (!mdrvMatch(v.vehicle, no)) continue;
          if (!v.am_driver || !v.pm_driver) continue;
          days.push({ d: dn, am: v.am_driver, pm: v.pm_driver });
          byDay[dn] = { am: v.am_driver, pm: v.pm_driver };
          var k = [v.am_driver, v.pm_driver].sort().join('|');
          pairs[k] = (pairs[k] || 0) + 1;
        }
      });
      Object.keys(pairs).forEach(function (k) { if (pairs[k] > bestN) { bestN = pairs[k]; best = k; } });
      var crew = best ? best.split('|') : null;
      var focus = crew ? (crew.indexOf(S.person) >= 0 ? S.person : crew[0]) : '';
      /* 두 기사 각각 12/1~11 전체 노선·차량에서 실제 근무/휴무를 훑는다 */
      var drv = {};
      (crew || []).forEach(function (name) {
        var twin = mdrvNameTwin(list, name);
        drv[name] = mdrvScanDriver(list, name, route, no, twin);
        drv[name].twin = twin;
      });
      var info = {
        month: month, route: route, no: String(no), status: 'ready', days: days,
        byDay: byDay, okDays: okDays, dates: dates,
        crew: crew, focus: focus, drv: drv, start: 'am', decStart: 'am',
        basis: 'dec', novDate: '', novRole: '', match: 0, seen: 0
      };
      mdrvInfo = info;
      mcalRerender();

      /* 전 달 말일 기준으로 시작 교대를 다시 정한다 (기사 두 명 각각)
         · 전 달 말일 근무 → 그날 교대를 그대로 이어받아 이 달 첫 상태가 된다
         · 전 달 말일 휴무 → 그 전 마지막 근무일에서 휴무 횟수만큼 뒤집는다
         · 전 달 말일에 대체 기사가 운행했으면 그 전 근무일에서 이어받는다 (다른 차 대무도 근무로 센다)
         · 이 달 첫날이 휴무면 첫 근무일에서 한 번 더 뒤집힌다 (이 달 규칙) */
      if (!crew || !crew.length) return;
      var prev = mdrvPrevDates(month);
      Promise.all(prev.map(function (ds) { return mdrvDay(ds); })).then(function (nov) {
        if (mdrvInfo !== info) return;
        crew.forEach(function (name) {
          var d = drv[name];
          if (!d) return;
          var flips = 0, prevOff = false, lastDs = '', at30 = false, role = '', i, hit;
          for (i = 0; i < nov.length; i++) {
            hit = mdrvFindDriver(nov[i], name, route, no, d.twin);
            if (!hit) { if (!prevOff) flips += 1; prevOff = true; continue; }
            prevOff = false;
            role = hit.role; lastDs = prev[i]; at30 = (i === 0);
            break;
          }
          if (!role) return;
          var state1 = (flips % 2 === 0) ? role : (role === 'am' ? 'pm' : 'am');
          var st = mcalStateAtFirstWork(off, state1);
          /* 11월 기준과 12월 실제 기록이 크게 어긋나면 12월 기록을 쓰고 '확인 필요'로 표시한다 */
          var alt = (st === 'am' ? 'pm' : 'am');
          var sN = mcalSeq(off, st), sO = mcalSeq(off, alt), hitN = 0, hitO = 0, seen = 0, dd, rl;
          for (dd = 1; dd <= 31; dd++) {
            if (!okDays[dd]) continue;
            rl = (d.map[dd] === 'am' || d.map[dd] === 'pm') ? d.map[dd] : '';
            if (!rl) continue;
            seen += 1;
            if (sN[dd - 1] === rl) hitN += 1;
            if (sO[dd - 1] === rl) hitO += 1;
          }
          d.seen = seen;
          if (seen >= 3 && hitN === 0 && hitO >= 3) {
            d.start = alt; d.basis = 'decx'; d.novState = '';
          } else {
            d.start = st; d.novState = state1;
            d.basis = at30 ? 'nov30' : (flips > 0 ? 'novoff' : 'novlast');
            d.novDate = lastDs; d.novRole = role; d.novOff = flips;
          }
        });
        info.start = (drv[focus] && drv[focus].start) || 'am';
        mcalRerender();
      }).catch(function () {});
    }).catch(function () {
      mdrvInfo = { month: month, route: route, no: String(no), status: 'error', days: [], crew: null, focus: '', start: 'am', drv: {}, basis: 'dec' };
      mcalRerender();
    });
  }
  /* 카페 일일 배차표(발표된 날짜 전체)에서 그 기사의 A/P/휴를 그대로 읽는다 (다른 노선·차량 대무 포함) */
  function mcalcActualMap(info, who) {
    var map = {}, ok = 0, where = {}, d;
    d = (info && who && info.drv) ? info.drv[who] : null;
    if (!d) return { map: map, ok: 0, where: where };
    var dates = (info && info.dates) || [];
    dates.forEach(function (ds) {
      var dn = mdrvDayNum(ds);
      if (!info.okDays || !info.okDays[dn]) return;   // 그날 자료를 못 읽으면 '미정'으로 둔다
      ok += 1;
      map[dn] = d.map[dn] || 'off';
      if (d.where && d.where[dn]) where[dn] = d.where[dn];
    });
    return { map: map, ok: ok, where: where };
  }
  /* 월 전체 교대표: 실제 배차표가 있는 날은 그대로, 규칙 계산은 발표된 날 안에서만.
     배차가 아직 발표되지 않은 날(ann 에 없는 날)은 'na'(미정)로 두어 색도 일수도 넣지 않는다. */
  function mcalcMonthSeq(off, actual, start, ann) {
    var isOff = {}, seq = [], cur = start, prevOff = false, started = false, d, s;
    (off || []).forEach(function (x) { isOff[x] = true; });
    for (d = 1; d <= 31; d++) {
      if (ann && !ann[d]) { seq.push('na'); continue; }
      if (actual) {
        s = actual[d];
        if (!s) { seq.push('na'); continue; }      // 발표됐지만 자료를 못 읽은 날도 비워 둔다
        seq.push(s);
        if (s !== 'off') cur = s;
        prevOff = (s === 'off');
        started = true;
        continue;
      }
      if (isOff[d]) { seq.push('off'); prevOff = true; continue; }
      if (started && prevOff) cur = (cur === 'am' ? 'pm' : 'am');
      started = true;
      prevOff = false;
      seq.push(cur);
    }
    return seq;
  }
  /* 12/1 상태에서 출발해, 앞쪽 휴무 다음 근무일마다 뒤집어 첫 근무일 상태를 구한다 */
  function mcalStateAtFirstWork(off, s1) {
    var isOff = {}, cur = s1, prevOff = false;
    (off || []).forEach(function (x) { isOff[x] = true; });
    for (var d = 1; d <= 31; d++) {
      if (isOff[d]) { prevOff = true; continue; }
      return prevOff ? (cur === 'am' ? 'pm' : 'am') : cur;
    }
    return cur;
  }
  function mcalcCounts(seq) {
    var n = { am: 0, pm: 0, off: 0, na: 0 };
    seq.forEach(function (s) {
      if (s === 'am') n.am += 1;
      else if (s === 'pm') n.pm += 1;
      else if (s === 'off') n.off += 1;
      else n.na += 1;
    });
    return n;
  }
  function mcalcCalHtml(seq, annCount, month) {
    var y = parseInt(month.slice(0, 4), 10), m = parseInt(month.slice(5, 7), 10);
    var firstW = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    var dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    var wd = ['일', '월', '화', '수', '목', '금', '토'], cells = '', i, d, s;
    for (i = 0; i < 7; i++) {
      cells += '<div class="mcwd' + (i === 0 ? ' sun' : (i === 6 ? ' sat' : '')) + '">' + wd[i] + '</div>';
    }
    for (i = 0; i < firstW; i++) cells += '<div class="mpad"></div>';
    for (d = 1; d <= dim; d++) {
      s = seq[d - 1];
      if (s === 'na' || !s) {
        cells += '<div class="mcd na"><b>' + d + '</b><span>미정</span></div>';
        continue;
      }
      cells += '<div class="mcd ' + (s === 'am' ? 'am' : (s === 'pm' ? 'pm' : 'off')) + '">' +
        '<b>' + d + '</b><span>' + (s === 'am' ? 'A' : (s === 'pm' ? 'P' : '휴')) + '</span></div>';
    }
    return '<div class="cal mcalc-cal"><div class="calhead"><span class="calmonth">' + y + '년 ' + m + '월</span>' +
      '<span class="mcalhint">' + (annCount ? '배차 발표 ' + annCount + '일' : '') + '</span></div>' +
      '<div class="mgrid">' + cells + '</div>' +
      '<div class="callegend mcallegend footlegend"><span class="lg"><i class="sw am"></i>A 오전</span>' +
      '<span class="lgsep">·</span>' +
      '<span class="lg"><i class="sw pm"></i>P 오후</span>' +
      '<span class="lgsep">·</span>' +
      '<span class="lg"><i class="sw off"></i>휴무</span>' +
      '<span class="lgsep">·</span>' +
      '<span class="lg"><i class="sw na"></i>미정</span></div>' +
      '</div>';
  }
  function mdShort(ds) {
    var x = String(ds || '');
    if (x.length < 10) return x;
    return x.slice(5, 7).replace(/^0/, '') + '/' + x.slice(8, 10).replace(/^0/, '');
  }
  /* 한 기사의 12월 교대표·일수
     · 실제 배차표가 있는 날(현재 12/1~11)은 그 표 그대로(다른 차 대무 포함)
     · 배차가 아직 발표되지 않은 날은 '미정'으로 두고 일수에 넣지 않는다
     · manualStart 가 있으면 발표된 날 안에서만 규칙으로 다시 계산한다 (직접 바꿔 보기) */
  function mcalcDriver(info, off, who, manualStart, month) {
    var act = mcalcActualMap(info, who);
    var dates = (info && info.dates && info.dates.length) ? info.dates : mdrvMonthDates(month);
    var ann = mdrvAnnMap(dates);
    var haveActual = !manualStart && dates.length > 0 && act.ok >= dates.length;
    var d = (info && info.drv) ? info.drv[who] : null;
    var fw = 1, i;
    if (haveActual) {
      for (i = 1; i <= 31; i++) { if (ann[i] && act.map[i] && act.map[i] !== 'off') { fw = i; break; } }
    } else {
      fw = mcalFirstWork(off);
    }
    var start = manualStart ? manualStart
      : (haveActual ? act.map[fw] : ((d && d.start) || 'am'));
    if (start !== 'am' && start !== 'pm') start = 'am';
    var seq = mcalcMonthSeq(off, haveActual ? act.map : null, start, ann);
    var cnt = mcalcCounts(seq);
    return { who: who, act: act, haveActual: haveActual, fw: fw, start: start,
      seq: seq, cnt: cnt, work: cnt.am + cnt.pm, drv: d };
  }
  function mcalcBody(month, route, v) {
    var off = v.off || [];
    var info = (mdrvInfo.month === month && mdrvInfo.route === route && mdrvInfo.no === String(v.no)) ? mdrvInfo : null;
    var manual = (S.admin.mstart === 'am' || S.admin.mstart === 'pm');
    var ready = !!(info && info.status === 'ready' && info.crew && info.crew.length === 2 && info.drv);
    var crew = ready ? info.crew : null;
    var focus = ready ? ((S.admin.mfocus && crew.indexOf(S.admin.mfocus) >= 0) ? S.admin.mfocus : info.focus) : '';
    var dates = (info && info.dates && info.dates.length) ? info.dates : mdrvMonthDates(month);
    var ann = mdrvAnnMap(dates);
    var lastDs = dates.length ? dates[dates.length - 1] : '';
    var rangeTxt = dates.length ? (dLabel(dates[0]) + '~' + dLabel(lastDs)) : '';
    var cur, i, fw0, st0, seq0, c0;
    if (ready) {
      cur = mcalcDriver(info, off, focus, manual ? S.admin.mstart : '', month);
    } else {
      fw0 = mcalFirstWork(off);
      st0 = manual ? S.admin.mstart : ((info && info.status === 'ready' && info.start) || 'am');
      seq0 = mcalcMonthSeq(off, null, st0, ann);
      c0 = mcalcCounts(seq0);
      cur = { who: '', act: { map: {}, ok: 0, where: {} }, haveActual: false, fw: fw0,
        start: st0, seq: seq0, cnt: c0, work: c0.am + c0.pm, drv: null };
    }
    var cnt = cur.cnt, work = cur.work, seq = cur.seq, fw = cur.fw, start = cur.start;
    var fwLab = mdShort(month + '-' + (fw < 10 ? '0' : '') + fw);
    var mFirst = mdShort(month + '-01');
    var mNum = mdrvMonthNum(month), yNum = mdrvYearNum(month);
    var prevLab = mdrvPrevLabel(month);
    var prevNum = mNum - 1; if (prevNum < 1) prevNum = 12;
    var prevMonthTxt = prevNum + '월';
    var noData = dates.length === 0;
    var offTxt = off.map(function (d) { return dLabel(month + '-' + (d < 10 ? '0' : '') + d) + '(' + wdOf(month + '-' + (d < 10 ? '0' : '') + d) + ')'; }).join(', ');
    var roleTxt = function (r) { return r === 'am' ? '오전(A)' : '오후(P)'; };
    var drvD = cur.drv;
    var needCheck = !manual && ready && !cur.haveActual && !!drvD &&
      (drvD.basis === 'dec' || drvD.basis === 'decx');
    var seg = noData ? '' : ('<div class="mstartseg">' +
      '<button type="button" class="' + (start === 'am' ? 'on' : '') + '" data-mstart="am">' + fwLab + ' 오전(A) 시작</button>' +
      '<button type="button" class="' + (start === 'pm' ? 'on' : '') + '" data-mstart="pm">' + fwLab + ' 오후(P) 시작</button>' +
      '</div>');
    var notes = [];
    if (dates.length) {
      notes.push('<b>' + rangeTxt + ' 실제 배차표 ' + dates.length + '일치 기준</b>입니다. 배차가 아직 발표되지 않은 ' +
        (lastDs ? dLabel(addDays(lastDs, 1)) + ' 이후' : '날') + '는 계산에서 제외했습니다.');
    }
    if (cur.haveActual) {
      notes.push('발표된 날은 카페 실제 배차표와 대조해 그대로 맞췄습니다. (다른 차량 대무 포함)');
      var extra = [], missed = [], planOff, s, w, lab;
      dates.forEach(function (ds) {
        var dn = mdrvDayNum(ds);
        planOff = off.indexOf(dn) >= 0;
        s = cur.act.map[dn];
        if (!s) return;
        if (s === 'off' && !planOff) extra.push(dLabel(ds));
        if (s !== 'off' && planOff) {
          w = cur.act.where[dn];
          lab = dLabel(ds) + '(';
          if (w) lab += (w.route !== route ? w.route + ' ' : '') +
            (mdrvMatch(w.vehicle, v.no) ? '' : w.vehicle + '번 ') + (w.role === 'am' ? '오전' : '오후');
          missed.push(lab + ')');
        }
      });
      if (extra.length) notes.push('월배차표에는 없지만 실제 표에서 쉰 날: ' + extra.join(', '));
      if (missed.length) notes.push('월배차표에는 휴무지만 실제 표에서 근무한 날: ' + missed.join(', '));
    } else if (manual) {
      notes.push('직접 고른 시작 교대로 발표된 날만 규칙으로 다시 계산한 화면입니다. 실제 배차표와 다를 수 있습니다.');
    } else if (info && info.status === 'ready') {
      if (noData) {
        notes.push(yNum + '년 ' + mNum + '월 일배차표가 아직 카페에 올라오지 않아 발표된 날이 없습니다. 일배차표가 올라오면 그날부터 오전(A)·오후(P)·총 근무 일수를 그 표대로 반영합니다.');
      } else {
        if (drvD && drvD.basis === 'nov30') {
          notes.push(prevLab + ' 배차표에서 ' + esc(focus) + ' 님이 ' + roleTxt(drvD.novRole) +
            ' 근무였습니다. 그 교대를 그대로 이어 ' + fwLab + '은 ' + roleTxt(start) + '입니다.');
        } else if (drvD && drvD.basis === 'novoff') {
          notes.push(prevLab + '은 이 차에 타지 않아, 그 전 마지막 근무일(' + mdShort(drvD.novDate) + ')의 ' + roleTxt(drvD.novRole) +
            '에서 한 번 뒤집힌 ' + roleTxt(start) + '으로 시작합니다.');
        } else if (drvD && drvD.basis === 'novlast') {
          notes.push(prevLab + '은 대체 기사가 운행해, 그 전 마지막 근무일(' + mdShort(drvD.novDate) + ')의 ' + roleTxt(drvD.novRole) +
            ' 교대를 이어받았습니다.');
        } else {
          notes.push(prevMonthTxt + ' 자료에서 기사 교대를 확인하지 못해 ' + mNum + '월 발표된 날 기록과 맞췄습니다. 확인이 필요합니다.');
        }
        notes.push('발표된 날의 실제 배차표를 읽지 못해 위 기준으로 계산했습니다.');
      }
    }
    var crewHtml = '';
    if (ready) {
      var rows = crew.map(function (name) {
        var c = (name === focus) ? cur
          : mcalcDriver(info, off, name, manual ? (S.admin.mstart === 'am' ? 'pm' : 'am') : '', month);
        return '<button type="button" class="mdrvrow' + (name === focus ? ' on' : '') + '" data-mfocus="' + esc(name) + '">' +
          '<span class="mname">' + esc(name) + ' 님</span>' + (S.person === name ? '<span class="me">나</span>' : '') +
          '<span class="mtot">오전 ' + c.cnt.am + '일 · 오후 ' + c.cnt.pm + '일 · <b>총 근무 ' + c.work + '일</b> · 휴무 ' + c.cnt.off + '일</span></button>';
      }).join('');
      crewHtml = '<div class="mdrv">' + rows + '</div>' +
        '<p class="mcalnote mdrvhint">이름을 누르면 그 기사 기준으로 달력과 일수가 바뀝니다.</p>';
      if (needCheck) crewHtml += '<p class="mcalnote">기사 교대를 ' + prevMonthTxt + ' 자료로 확정하지 못했습니다. <span class="mchk">확인 필요</span></p>';
    } else if (info && info.status === 'loading') {
      crewHtml = '<p class="mcalnote">이 차량 기사 이름을 배차표에서 확인하는 중…</p>';
    } else if (noData) {
      crewHtml = '<p class="mcalnote">일배차표가 아직 없어 기사 이름은 표가 올라온 뒤에 보입니다.</p>';
    } else {
      crewHtml = '<p class="mcalnote">이 차량의 기사 이름을 배차표에서 찾지 못했습니다. 일수 계산은 그대로 볼 수 있습니다.</p>';
    }
    return '<div class="mcalcbox">' +
      '<p class="moffline"><b>' + esc(v.no) + '</b>번 차량 월배차표 휴무: ' + esc(offTxt) + ' <span class="moffcnt">· 계획 ' + off.length + '일</span>' +
        '<span class="moffplan">월배차표 계획값 · 실제와 다를 수 있음</span></p>' +
      crewHtml +
      seg +
      (noData ? '' : ('<div class="msum">' +
        '<div class="msumbox tot"><b>' + work + '</b><span>총 근무</span></div>' +
        '<div class="msumbox am"><b>' + cnt.am + '</b><span>오전 A</span></div>' +
        '<div class="msumbox pm"><b>' + cnt.pm + '</b><span>오후 P</span></div>' +
        '<div class="msumbox off"><b>' + cnt.off + '</b><span>휴무</span></div>' +
      '</div>')) +
      (notes.length ? '<p class="mcalnote mbasis">' + notes.join('<br>') + '</p>' : '') +
      (noData ? '' : ('<p class="mcalnote mcalwork">발표된 ' + dates.length + '일 기준 총 근무 <b>' + work + '일</b> = 오전 ' + cnt.am + '일 + 오후 ' + cnt.pm + '일 · 휴무 ' + cnt.off + '일</p>')) +
      mcalcCalHtml(seq, dates.length, month) +
      '<p class="mcalnote">월배차표 계산 규칙은 휴무일 다음 날마다 오전과 오후가 바뀌는 것입니다. 회색 <b>미정</b> 칸은 배차가 아직 발표되지 않아 계산하지 않은 날입니다(범례 참고).' +
        ((!noData && fw !== 1 && !cur.haveActual) ? ' ' + mFirst + '은 휴무라 첫 근무일(' + fwLab + ') 기준입니다.' : '') + '</p>' +
      '</div>';
  }
  function mcalcHtml(month, route) {
    var me = mcalEntry(month);
    if (me.status === 'idle') { mcalLoad(month); return '<div class="loading">계산 자료를 불러오는 중…</div>'; }
    if (me.status === 'loading') return '<div class="loading">계산 자료를 불러오는 중…</div>';
    if (me.status === 'error') return '<div class="emptybox">' + esc(me.error) + '<br>인터넷 연결을 확인한 뒤 다시 열어 주세요.</div>';
    var rd = mcalRouteData(month, route);
    if (!rd) return '';
    var list = rd.vehicles || [];
    var mkey = month + '|' + route;
    var sel = (S.admin.mveh && S.admin.mveh[mkey]) || '';
    var cur = null;
    list.forEach(function (v) { if (v.no === sel) cur = v; });
    var chips = list.map(function (v) {
      return '<button type="button" class="chip' + (v.no === sel ? ' on' : '') + '" data-mveh="' + esc(v.no) + '">' + esc(v.no) + '</button>';
    }).join('');
    var mm = monthlyMonth(month);
    var html = '<div class="adtochead mcalc-head">🧮 휴무·오전/오후·총 근무일 계산</div>' +
      '<div class="field"><div class="label">차량번호(순번)</div><div class="chips vchips">' + chips + '</div></div>';
    if (!cur) return html + '<p class="adhelp">차량번호를 고르면 ' + esc(mm.short) + ' 휴무일과 오전(A)·오후(P)·총 근무 일수를 계산합니다.</p>';
    return html + mcalcBody(month, route, cur);
  }

  /* ---- 목차 3) 노선별 운행시간표 — 보기 전용.
          · data/YYYY-MM-DD.json 의 노선별 순번·차량·회차 출발 시각을 표로 보여 준다.
          · 요일 구분(평일/토요일/일요일·공휴일)은 가장 최근 날짜로 자동 맞추고, 날짜로도 바꿀 수 있다.
          · 고치는 일은 '배차 및 식단표 수정'에서 한다. ---- */
  var RT_DAY_TYPES = [
    { key: 'week', name: '평일' },
    { key: 'sat', name: '토요일' },
    { key: 'sun', name: '일요일·공휴일' }
  ];
  function rtWdType(wd) { return wd === '토' ? 'sat' : (wd === '일' ? 'sun' : 'week'); }
  function rtTypeName(k) {
    for (var i = 0; i < RT_DAY_TYPES.length; i++) if (RT_DAY_TYPES[i].key === k) return RT_DAY_TYPES[i].name;
    return '평일';
  }
  function rtIndexEntry(ds) {
    for (var i = 0; i < S.index.length; i++) if (S.index[i].date === ds) return S.index[i];
    return null;
  }
  /* 그 요일 종류에서 가장 최근 날짜 — 오늘이 그 종류이면 오늘, 아니면 오늘에 가장 가까운 지난 날 */
  function rtLatestDate(type) {
    var today = kstToday(), past = '', future = '';
    S.index.forEach(function (x) {
      if (rtWdType(wdOf(x.date)) !== type) return;
      if (x.date <= today) { if (x.date > past) past = x.date; }
      else if (!future || x.date < future) future = x.date;
    });
    return past || future || '';
  }
  function rtState() {
    var st = S.admin.rt;
    if (!st) st = S.admin.rt = { route: null, type: null, date: null };
    if (!st.type) st.type = rtWdType(wdOf(kstToday()));
    var ent = st.date ? rtIndexEntry(st.date) : null;
    if (!ent) st.date = rtLatestDate(st.type);
    ent = st.date ? rtIndexEntry(st.date) : null;
    if (ent) st.type = rtWdType(wdOf(st.date));
    if (!st.route || ROUTES.indexOf(st.route) < 0) {
      var sp = st.date ? personSpot(st.date, S.person) : null;
      st.route = (sp && sp.route) || ROUTES[0];
    }
    return st;
  }

  function renderAdminRoutes() {
    var box = $('#adminRoutes');
    if (!box) return;
    if (!S.index.length) {
      box.innerHTML = adminMsgHtml() + '<div class="emptybox">배차 데이터를 불러오는 중…</div>';
      return;
    }
    var st = rtState();
    var ds = st.date;
    if (ds && !Object.prototype.hasOwnProperty.call(S.data, ds) && !S.loading[ds]) {
      S.loading[ds] = true;
      loadDate(ds).then(function () {
        delete S.loading[ds];
        if (S.tab === 'admin' && S.admin.sub === 'routes') renderAdmin();
      });
    }
    var dateMin = S.index.length ? S.index[0].date : '';
    var dateMax = S.index.length ? S.index[S.index.length - 1].date : '';
    var typeChips = RT_DAY_TYPES.map(function (t) {
      var d = rtLatestDate(t.key);
      return '<button type="button" class="chip rtday' + (t.key === st.type ? ' on' : '') + '" data-rtday="' + t.key + '">' +
        esc(t.name) + (d ? '<i>최근 ' + esc(dLabel(d)) + '</i>' : '') + '</button>';
    }).join('');
    var head = adminMsgHtml() +
      '<div class="adtochead">🕒 노선별 운행시간표</div>' +
      '<div class="field"><div class="label">노선</div><div class="chips adroutes rtroutes">' +
        ROUTES.map(function (rt) {
          return '<button type="button" class="chip' + (rt === st.route ? ' on' : '') + '" data-rtroute="' + rt + '">' + rt + '</button>';
        }).join('') + '</div></div>' +
      '<div class="field"><div class="label">요일 구분</div><div class="chips rtdaytypes">' + typeChips + '</div></div>' +
      '<div class="adcard rtdatecard"><label class="adin"><span>날짜 (바꾸면 그 날 표로 바뀝니다)</span>' +
        '<input type="date" id="rtDate" class="adselect" value="' + esc(ds || '') + '"' +
        (dateMin ? ' min="' + dateMin + '"' : '') + (dateMax ? ' max="' + dateMax + '"' : '') + '></label></div>';

    var d = S.data[ds];
    if (!d) {
      box.innerHTML = head + '<div class="emptybox">' + (S.loading[ds]
        ? '운행시간표를 불러오는 중…'
        : '이 날짜 운행시간표가 아직 없습니다.<br>다른 날짜를 골라 주세요.') + '</div>';
      return;
    }
    var r = null;
    (d.routes || []).forEach(function (x) { if (x.route === st.route) r = x; });
    if (!r) {
      box.innerHTML = head + '<div class="emptybox">' + esc(ds ? fullLabel(ds) : '') +
        ' 표에 ' + esc(st.route) + '번은 아직 없습니다.</div>';
      return;
    }
    var vehs = (r.vehicles || []).slice().sort(function (a, b) { return a.no - b.no; });
    var maxTrip = 0;
    vehs.forEach(function (v) { maxTrip = Math.max(maxTrip, (v.trips || []).length); });

    var cols = '';
    for (var i = 1; i <= maxTrip; i++) cols += '<th scope="col">' + i + '회</th>';
    var rows = vehs.map(function (v) {
      var b = boundaryOf(st.route, v);
      var byNo = {};
      (v.trips || []).forEach(function (t) { byNo[t.no] = t; });
      var tds = '';
      for (var n = 1; n <= maxTrip; n++) {
        var t = byNo[n];
        var pm = b && n > b;
        tds += '<td class="' + (pm ? 'rtpm' : 'rtam') + (b && n === b + 1 ? ' rtpfirst' : '') + '">' +
          (t ? esc(t.depart || t.raw || '—') : '<span class="rtblank">·</span>') + '</td>';
      }
      return '<tr><th scope="row" class="rtno">' + esc(v.no) + '</th>' +
        '<td class="rtveh">' + esc(v.vehicle || '—') + '</td>' + tds + '</tr>';
    }).join('');

    box.innerHTML = head +
      '<div class="adhead"><b>' + esc(fullLabel(ds)) + ' · ' + esc(st.route) + '번</b>' +
        '<span class="cnt">' + vehs.length + '대 · ' + maxTrip + '회</span></div>' +
      '<div class="rtlegend"><span class="rtlg am">오전</span><span class="rtlg pm">오후</span>' +
        '<span class="rtlgnote">굵은 세로선이 교대 경계예요. 표는 옆으로 밀어 볼 수 있습니다.</span></div>' +
      '<div class="rtwrap"><table class="rttable"><thead><tr>' +
        '<th scope="col" class="rtno">순번</th><th scope="col" class="rtveh">차량</th>' + cols +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="adhelp">' + esc(rtTypeName(st.type)) + ' 표를 가장 최근 날짜로 맞춰 보여 줍니다. 시각을 고치려면 <b>배차 및 식단표 수정</b>에서 하세요.</p>';
  }

  /* ---- 목차 4) 비상연락망 ----
     · 연락처 원본(data/contacts.enc.json)은 공개 저장소에 두지 않는다. 2026-12-10 개인정보 보호를 위해
       저장소에서 내렸고, 파일이 없으면 목록 대신 안내 문구만 보여 준다(오류·빈 화면 없이).
     · 관리자 잠금을 풀고 이 화면을 열 때만 읽어서 보여 주고, 잠그면 메모리·세션에서 지운다.
     · 일반 탭(내 배차·전체 조회·주간 식단표)에서는 이 자료를 읽지도 그리지도 않는다.
     · 이름·번호를 고치거나 추가·삭제한 '내역'만 이 기기(localStorage)에 남기고 원본은 건드리지 않는다.
       '원본으로 복원'을 누르면 그 내역을 지워 처음 상태로 돌아간다. ---- */
  var CT_URL = 'data/contacts.enc.json';
  /* 연락처 원본을 공개 저장소에서 내렸다 (2026-12-10 개인정보 보호).
     다시 올릴 때는 이 값을 false 로 바꾸면 아래 읽기·복호화 경로가 그대로 살아난다. */
  var CT_OFF = true;
  var CT_OFF_MSG = '비공개 보호를 위해 연락처 데이터가 제거되었습니다.';
  var CT_SS_KEY = 'dj_ct_plain_v1';          // sessionStorage: 이번에 연 동안만 두는 복호화본
  var CT_EDIT_KEY = 'dj_admin_contacts_v1';  // localStorage: 이 기기에서 고친 이름·번호·추가·삭제 내역

  var ct = { status: 'idle', error: '', data: null, doc: null, pw: '', loading: null, q: '',
    mode: false, edit: null, del: null, add: null, reset: false, msg: '' };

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
    ssSet(CT_SS_KEY, null);
  }
  function ctRender() {
    if (S.tab === 'admin' && S.admin.sub === 'contacts' && adminAuthed()) renderAdminContacts();
  }
  function ctLoad(pw) {
    if (ct.loading) return ct.loading;
    if (pw != null && pw !== '') ct.pw = String(pw);
    if (!ct.pw) { ct.status = 'needpw'; ctRender(); return Promise.resolve(); }
    var saved = ssGet(CT_SS_KEY);
    if (saved) {
      try { ctApply(JSON.parse(saved)); ctRender(); return Promise.resolve(); }
      catch (e) { ssSet(CT_SS_KEY, null); }
    }
    ct.status = 'loading'; ct.error = '';
    ctRender();
    ct.loading = fetch(CT_URL + '?t=' + nowMs(), { cache: 'no-store' }).then(function (res) {
      if (!res || !res.ok) {
        var e1 = new Error('http');
        e1.code = (res && res.status === 404) ? 'gone' : 'http';
        throw e1;
      }
      return res.json();
    }).then(function (doc) {
      ct.loading = null;
      var data = null, bad = false;
      try { data = ctDecrypt(ct.pw, doc && doc.payload); } catch (err) { bad = true; }
      if (!data || !Array.isArray(data.members)) bad = true;
      if (bad) { var e2 = new Error('decrypt'); e2.code = 'decrypt'; throw e2; }
      try { ssSet(CT_SS_KEY, JSON.stringify(data)); } catch (err) {}
      ctApply(data);
      ctRender();
    }).catch(function (err) {
      ct.loading = null;
      var dec = !!(err && err.code === 'decrypt');
      var gone = !!(err && err.code === 'gone');
      ct.status = dec ? 'needpw' : (gone ? 'gone' : 'error');
      ct.error = dec
        ? '비밀번호가 맞지 않습니다. 관리 비밀번호로 다시 열어 주세요.'
        : (gone
          ? CT_OFF_MSG
          : '연락처를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 열어 주세요.');
      if (dec) ct.pw = '';
      ctRender();
    });
    return ct.loading;
  }
  function ctFilter() {
    var ms = (ct.data && ct.data.members) || [];
    var q = String(ct.q || '').replace(/\s+/g, '').toLowerCase();
    if (!q) return ms;
    var dig = q.replace(/[^0-9]/g, '');
    return ms.filter(function (m) {
      var nm = String(m.name || '').replace(/\s+/g, '').toLowerCase();
      if (nm.indexOf(q) >= 0) return true;
      if (dig && String(m.phone || '').replace(/[^0-9]/g, '').indexOf(dig) >= 0) return true;
      return false;
    });
  }

  function ctMsgHtml() { return ct.msg ? '<p class="adminmsg">' + esc(ct.msg) + '</p>' : ''; }
  function ctBadges(m) {
    return (m.uncertain ? '<span class="ctunc">확인 필요</span>' : '') +
      (m.isNew ? '<span class="ctnew">추가</span>' : '') +
      (m.edited ? '<span class="ctfix">수정됨</span>' : '');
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
  function ctPushList() {
    var head = $('#ctHead'), rows = $('#ctRows');
    if (!head || !rows || !ct.data) return;
    var list = ctFilter();
    head.innerHTML = (ct.q ? '검색 결과 ' : '조합원 ') + '<span class="cnt">' + list.length + '명</span>';
    rows.innerHTML = list.length ? list.map(ctRowHtml).join('')
      : '<div class="emptybox">찾는 이름이나 번호가 없습니다.</div>';
  }
  function ctBodyHtml() {
    var d = ct.data || { mainContacts: [], members: [] };
    var fixed = ctEditChars();
    var mains = (d.mainContacts || []).map(ctMainRowHtml).join('') ||
      '<div class="ctempt">주요 연락처가 없습니다.</div>';
    var head = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">관리자만</span>' +
      (fixed ? '<span class="ctfixed">' + fixed + '곳 고침</span>' : '') + '</div>';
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
    return head + bar + search + ctMsgHtml() + (ct.add ? ctAddFormHtml() : '') +
      '<div class="adcard ctmaincard"><div class="adcardhead"><b>주요 연락처</b>' +
        '<span class="adsub">' + (d.mainContacts || []).length + '곳</span></div>' + mains + '</div>' +
      '<div class="listhead" id="ctHead"></div>' +
      '<div class="ctrows" id="ctRows"></div>' +
      resetHtml +
      '<p class="adhelp">번호를 누르면 바로 전화가 걸립니다. 고친 내용은 이 기기에만 저장되고, 관리자 잠금을 잠그면 목록은 바로 지워집니다.</p>';
  }
  function ctUnlock() {
    var inp = $('#ctPw'), v = inp ? inp.value : '';
    if (sha256Hex(v) !== ADMIN_PW_HASH) {
      ct.status = 'needpw';
      ct.error = '비밀번호가 맞지 않습니다.';
      var card = $('#adminContacts .lockcard');
      if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); }
      var err = $('#adminContacts .lockerr');
      if (err) { err.hidden = false; err.textContent = ct.error; }
      if (inp) { inp.value = ''; try { inp.focus(); } catch (e) {} }
      return;
    }
    adminPwMem = v;
    ct.status = 'idle'; ct.error = ''; ct.msg = '';
    ctLoad(v);
  }
  function ctRefresh() { ctApply(ct.doc); renderAdminContacts(); }

  function ctSaveEdit() {
    var form = document.querySelector('#adminContacts .ctform');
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
    var card = $('#adminContacts .ctaddcard');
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
    var card = $('#adminContacts .ctaddcard');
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

  function renderAdminContacts() {
    var box = $('#adminContacts');
    if (!box) return;
    if (CT_OFF) {
      box.innerHTML = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">관리자만</span></div>' +
        '<div class="emptybox">' + esc(CT_OFF_MSG) + '</div>';
      return;
    }
    if (ct.status === 'idle') { ctLoad(adminPwMem || null); if (ct.status === 'idle') return; }
    var body;
    if (ct.status === 'ready') body = ctBodyHtml();
    else if (ct.status === 'needpw') {
      body = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">관리자만</span></div>' +
        '<div class="lockcard ctlockcard"><div class="lockico" aria-hidden="true">🔒</div>' +
        '<h2 class="locktitle">비밀번호 확인</h2>' +
        '<p class="locksub">관리 비밀번호를 한 번 더 입력해 주세요</p>' +
        '<input id="ctPw" class="lockinput" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="관리자 비밀번호">' +
        '<button id="ctGo" class="lockbtn" type="button" data-ctopen="1">열기</button>' +
        '<p class="lockerr"' + (ct.error ? '' : ' hidden') + '>' + esc(ct.error || '') + '</p></div>';
    } else if (ct.status === 'gone' || ct.status === 'error') {
      body = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">관리자만</span></div>' +
        '<div class="emptybox">' + esc(ct.error || '연락처를 불러오지 못했습니다.') + '</div>';
    } else {
      body = '<div class="adtochead">📞 비상연락망 <span class="adtocpriv">관리자만</span></div>' +
        '<div class="loading">비상연락망을 여는 중…</div>';
    }
    box.innerHTML = body;
    if (ct.status === 'ready') {
      var f = $('#ctFind');
      if (f && ct.q) f.value = ct.q;
      ctPushList();
      var ef = document.querySelector('#adminContacts [data-ctf-name]');
      if (ef) {
        try {
          ef.focus();
          var L = ef.value.length;
          ef.setSelectionRange(L, L);
        } catch (e) {}
      }
    }
  }

  /* 기기에서 고른 사진을 줄여서 localStorage에 넣는다 */
  /* 카페 스크린샷처럼 위아래 검은 여백·아래 미리보기 줄이 붙은 사진은 표 부분만 잘라 낸다.
     잘라 낼 곳을 찾지 못하면(사진 등) 원본 그대로 둔다. */
  function monthlyCropCanvas(cv) {
    try {
      var W = cv.width, H = cv.height;
      if (W < 80 || H < 80) return null;
      var data = cv.getContext('2d').getImageData(0, 0, W, H).data;
      var sx = Math.max(1, Math.round(W / 200));
      var bright = function (x, y) {
        var i = (y * W + x) * 4;
        return (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) > 90;
      };
      var x, y, c, cols = Math.ceil(W / sx);
      var rowFrac = new Array(H);
      for (y = 0; y < H; y++) {
        c = 0;
        for (x = 0; x < W; x += sx) if (bright(x, y)) c++;
        rowFrac[y] = c / cols;
      }
      /* 밝은 줄이 이어지는 구간 — 사이가 살짝 어두운 것은 같은 표로 본다 */
      var bands = [], start = -1, gap = 0, maxGap = Math.max(4, Math.round(H * 0.02));
      for (y = 0; y < H; y++) {
        if (rowFrac[y] > 0.45) {
          if (start < 0) start = y;
          gap = 0;
        } else if (start >= 0) {
          gap++;
          if (gap > maxGap) { bands.push([start, y - gap]); start = -1; }
        }
      }
      if (start >= 0) bands.push([start, H - 1]);
      bands = bands.filter(function (bd) { return bd[1] - bd[0] > H * 0.05; });
      if (!bands.length) return null;
      var best = bands[0];
      bands.forEach(function (bd) { if (bd[1] - bd[0] > best[1] - best[0]) best = bd; });
      var top = best[0], bot = best[1];
      var colFrac = new Array(W);
      for (x = 0; x < W; x++) {
        c = 0;
        for (y = top; y <= bot; y += 2) if (bright(x, y)) c++;
        colFrac[x] = c / (Math.floor((bot - top) / 2) + 1);
      }
      var left = -1, right = -1;
      for (x = 0; x < W; x++) if (colFrac[x] > 0.3) { if (left < 0) left = x; right = x; }
      if (left < 0) return null;
      var mw = right - left + 1, mh = bot - top + 1;
      if (mw < W * 0.4 || mw * mh < W * H * 0.04) return null;
      var out = document.createElement('canvas');
      out.width = mw;
      out.height = mh;
      out.getContext('2d').drawImage(cv, left, top, mw, mh, 0, 0, mw, mh);
      return out;
    } catch (e) { return null; }
  }

  function monthlyUpload(file) {
    if (!file) return;
    if (file.type && !/^image\//.test(file.type)) {
      S.admin.msg = '사진 파일을 골라 주세요.';
      renderAdmin();
      return;
    }
    var month = S.admin.mmonth || monthlyDefaultMonth();
    var route = S.admin.mroute || monthlyMonth(month).routes[0];
    var mkey = monthlyImgKey(month, route);
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var maxW = 1400, w = img.width || maxW, h = img.height || maxW;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        var data = fr.result;
        try {
          var cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          var cut = monthlyCropCanvas(cv);
          data = (cut || cv).toDataURL('image/jpeg', 0.82);
        } catch (e) {}
        var all = monthlyImgs();
        all[mkey] = data;
        try {
          window.localStorage.setItem(MONTHLY_KEY, JSON.stringify(all));
        } catch (e) {
          S.admin.msg = '저장 공간이 부족해 사진을 넣지 못했습니다. 더 작은 사진으로 다시 해 주세요.';
          renderAdmin();
          return;
        }
        S.admin.msg = route + '번 ' + monthlyMonth(month).short + ' 배차표 사진을 바꿨습니다. (이 기기에만 저장) 원본으로 되돌리려면 아래 버튼을 누르세요.';
        renderAdmin();
      };
      img.onerror = function () {
        S.admin.msg = '사진을 읽지 못했습니다. 다른 사진으로 다시 해 주세요.';
        renderAdmin();
      };
      img.src = fr.result;
    };
    fr.onerror = function () {
      S.admin.msg = '사진을 읽지 못했습니다. 다른 사진으로 다시 해 주세요.';
      renderAdmin();
    };
    fr.readAsDataURL(file);
  }

  function monthlyReset() {
    var month = S.admin.mmonth || monthlyDefaultMonth();
    var route = S.admin.mroute || monthlyMonth(month).routes[0];
    var mkey = monthlyImgKey(month, route);
    var all = monthlyImgs();
    if (!all[mkey]) return;
    delete all[mkey];
    storeJsonSet(MONTHLY_KEY, all);
    S.admin.msg = route + '번 ' + monthlyMonth(month).short + ' 배차표를 원본 사진으로 되돌렸습니다.';
    renderAdmin();
  }

  function adminTryUnlock() {
    var input = $('#adminPw'), err = $('#adminErr'), card = $('#lockCard');
    var v = input ? input.value : '';
    if (sha256Hex(v) === ADMIN_PW_HASH) {
      ssSet(ADMIN_AUTH_KEY, '1');
      adminPwMem = v;
      if (input) input.value = '';
      if (err) err.hidden = true;
      S.admin.msg = '';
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
    ssSet(ADMIN_AUTH_KEY, null);
    adminPwMem = '';
    S.admin.sub = 'home';
    S.admin.edit = null;
    S.admin.noticeEdit = null;
    S.admin.del = null;
    S.admin.draft = {};
    S.admin.msg = '';
    /* 비상연락망은 잠그면 메모리·세션에서 바로 지운다 */
    ctClear();
    var err = $('#adminErr');
    if (err) err.hidden = true;
    var box = $('#adminExportBox');
    if (box) { box.hidden = true; box.value = ''; }
    var msg = $('#adminExportMsg');
    if (msg) msg.hidden = true;
    renderAdmin();
  }

  /* ---- 공지사항 ---- */
  function renderAdminNotice() {
    var box = $('#adminNotice');
    if (!box) return;
    var list = noticesAll().slice().sort(function (a, b) { return (b.stamp || 0) - (a.stamp || 0); });
    var editing = null;
    list.forEach(function (n) { if (n.id && n.id === S.admin.noticeEdit) editing = n; });
    var draft = S.admin.draft || {};
    var title = draft.title != null ? draft.title : (editing ? (editing.title || '') : '');
    var body = draft.body != null ? draft.body : (editing ? (editing.body || '') : '');

    var itemsHtml = list.length ? list.map(function (n) {
      var on = !!n.active;
      var del = S.admin.del === n.id;
      return '<div class="nitem' + (on ? '' : ' off') + '">' +
        '<div class="nitemtop"><b>' + esc(n.title || '제목 없음') + '</b>' +
        '<span class="nstate' + (on ? ' on' : '') + '">' + (on ? '보임' : '숨김') + '</span></div>' +
        (n.body ? '<div class="nitemsub">' + esc(n.body).replace(/\n/g, '<br>') + '</div>' : '') +
        (del
          ? '<div class="nitemacts"><span class="nask">정말 삭제할까요?</span>' +
            '<button type="button" class="adbtn danger" data-ndelok="' + esc(n.id) + '">삭제</button>' +
            '<button type="button" class="adbtn" data-ndelno="1">취소</button></div>'
          : '<div class="nitemacts">' +
            '<button type="button" class="adbtn" data-ntog="' + esc(n.id) + '">' + (on ? '숨기기' : '다시 보이기') + '</button>' +
            '<button type="button" class="adbtn" data-nedit="' + esc(n.id) + '">수정</button>' +
            '<button type="button" class="adbtn danger" data-ndel="' + esc(n.id) + '">삭제</button></div>') +
        '</div>';
    }).join('') : '<div class="emptybox">아직 올린 공지가 없습니다.<br>위에서 첫 공지를 등록해 보세요.</div>';

    box.innerHTML = adminMsgHtml() +
      '<div class="adcard">' +
      '<div class="adcardhead"><b>' + (editing ? '공지 수정' : '새 공지 올리기') + '</b>' +
      (editing ? '<span class="adsub">수정 중</span>' : '') + '</div>' +
      '<label class="adin"><span>제목</span><input id="adNTitle" type="text" value="' + esc(title) + '" placeholder="예: 내일 64번 차량 교체" autocomplete="off"></label>' +
      '<label class="adin"><span>내용</span><textarea id="adNBody" rows="3" placeholder="기사님들께 알릴 내용을 적어 주세요">' + esc(body) + '</textarea></label>' +
      '<div class="adrowacts">' +
      '<button type="button" class="adbtn primary" data-nsave="1">' + (editing ? '수정 저장' : '등록') + '</button>' +
      (editing ? '<button type="button" class="adbtn" data-ncancel="1">취소</button>' : '') +
      '</div></div>' +
      '<div class="adcard"><div class="adcardhead"><b>올린 공지</b><span class="adsub">' + list.length + '건</span></div>' +
      itemsHtml + '</div>' +
      '<p class="adhelp">보이는 공지는 <b>내 배차</b> 탭 맨 위에 뜹니다. 새 공지를 올리거나 다시 보이게 하면 기사님 화면에 다시 나타나고, ×를 누르면 접힙니다.</p>';
  }

  function noticeSave() {
    var title = (($('#adNTitle') || {}).value || '').trim();
    var body = (($('#adNBody') || {}).value || '').trim();
    if (!title && !body) { setPanelMsg('제목이나 내용을 적어 주세요.'); return; }
    var stamp = nowMs();
    var list = noticesAll();
    if (S.admin.noticeEdit) {
      list = list.map(function (n) {
        if (n.id !== S.admin.noticeEdit) return n;
        return { id: n.id, title: title, body: body, active: true, stamp: stamp };
      });
      S.admin.msg = '공지를 수정했습니다.';
    } else {
      list.push({ id: 'n' + stamp, title: title, body: body, active: true, stamp: stamp });
      S.admin.msg = '공지를 등록했습니다. 내 배차 탭 맨 위에 보입니다.';
    }
    storeJsonSet(NOTICE_KEY, list);
    S.admin.noticeEdit = null;
    S.admin.draft = {};
    S.admin.del = null;
    render();
  }

  /* ---- 목차 2) 운행시간표 · 배차 수정 ---- */
  function ensureAdminDate() {
    if (!S.index.length) return;
    var dates = S.index.map(function (x) { return x.date; });
    if (S.admin.date && dates.indexOf(S.admin.date) >= 0) return;
    var today = kstToday(), pick = null, i;
    for (i = 0; i < dates.length; i++) if (dates[i] === today) { pick = today; break; }
    if (!pick) for (i = 0; i < dates.length; i++) if (dates[i] > today) { pick = dates[i]; break; }
    S.admin.date = pick || dates[dates.length - 1] || dates[0];
    S.admin.route = null;
    S.admin.edit = null;
  }

  function renderAdminDispatch() {
    var box = $('#adminDispatch');
    if (!box) return;
    ensureAdminDate();
    if (!S.index.length) {
      box.innerHTML = adminMsgHtml() + '<div class="emptybox">배차 데이터를 불러오는 중…</div>';
      return;
    }
    var ds = S.admin.date;
    var loaded = Object.prototype.hasOwnProperty.call(S.data, ds);
    if (!loaded && !S.loading[ds]) {
      S.loading[ds] = true;
      loadDate(ds).then(function () {
        delete S.loading[ds];
        if (S.tab === 'admin' && S.admin.sub === 'edit' && S.admin.editTab !== 'menu') renderAdmin();
      });
    }
    var ovAll = overridesAll();
    var dateOpts = S.index.map(function (x) {
      return '<option value="' + esc(x.date) + '"' + (x.date === ds ? ' selected' : '') + '>' +
        fullLabel(x.date) + (ovAll[x.date] ? ' · 수정' : '') + '</option>';
    }).join('');
    var head = adminMsgHtml() +
      '<div class="adtochead">🕒 운행시간표 · 배차 수정</div>' +
      '<div class="adcard">' +
      '<label class="adin"><span>날짜</span><select id="adDate" class="adselect">' + dateOpts + '</select></label>' +
      '</div>';

    var d = S.data[ds];
    if (!d) {
      box.innerHTML = head + '<div class="emptybox">' + (S.loading[ds]
        ? '배차표를 불러오는 중…'
        : '이 날짜 배차표가 아직 없습니다.<br>다른 날짜를 골라 주세요.') + '</div>';
      return;
    }

    var have = (d.routes || []).map(function (r) { return r.route; });
    if (!S.admin.route || have.indexOf(S.admin.route) < 0) {
      S.admin.route = have[0] || ROUTES[0];
      S.admin.edit = null;
    }
    var route = S.admin.route;
    var r = null;
    (d.routes || []).forEach(function (x) { if (x.route === route) r = x; });

    var chips = ROUTES.map(function (rt) {
      var ok = have.indexOf(rt) >= 0;
      return '<button type="button" class="chip' + (rt === route ? ' on' : '') + (ok ? '' : ' off') + '"' +
        ' data-aroute="' + rt + '"' + (ok ? '' : ' disabled aria-disabled="true"') + '>' + rt + '</button>';
    }).join('');

    var routeOv = (ovAll[ds] || {})[route] || {};
    var hasOv = Object.keys(routeOv).length > 0;
    var rows = [];
    if (r) {
      (r.vehicles || []).slice().sort(function (a, b) { return a.no - b.no; }).forEach(function (v) {
        rows.push(adminRowHtml(ds, route, v, routeOv, hasOv));
      });
    }

    box.innerHTML = head +
      '<div class="field"><div class="label">노선</div><div class="chips adroutes">' + chips + '</div></div>' +
      '<div class="adhead"><b>' + fullLabel(ds) + ' · ' + esc(route) + '번</b>' +
      '<span class="cnt">' + (r ? (r.vehicles || []).length + '대' : '준비 중') + '</span></div>' +
      (r ? rows.join('') : '<div class="emptybox">이 날짜 표에 ' + esc(route) + '번은 아직 없습니다.</div>') +
      (hasOv ? '<button type="button" class="adbtn wide" data-arevert="1">이 날짜·노선 원본으로 되돌리기</button>' : '') +
      '<p class="adhelp">순번·차량과 오전·오후 기사 이름, 회차 시각을 볼 수 있어요. <b>수정</b>을 누르면 그 줄을 바로 고칠 수 있고, 저장하면 이 기기의 <b>내 배차</b>·<b>전체 조회</b>에 바로 반영됩니다.</p>';
  }

  function adminRowHtml(ds, route, v, routeOv, hasOv) {
    var key = vehKey(v);
    var edited = !!(routeOv && routeOv[key]);
    var editing = S.admin.edit === key;
    var tripsTxt = (v.trips || []).map(function (t) { return esc(t.depart || t.raw || '—'); }).join(' · ');
    var top = '<div class="adrowtop"><b>순번 ' + esc(v.no) + '</b>' +
      '<span class="adveh">차량 ' + esc(v.vehicle || '—') + '번</span>' +
      (edited ? '<span class="adbadge">수정됨</span>' : '') +
      '<button type="button" class="adbtn small" data-aedit="' + esc(key) + '">' + (editing ? '닫기' : '수정') + '</button></div>';
    if (!editing) {
      return '<div class="adrow" data-veh="' + esc(key) + '">' + top +
        '<div class="adnames">오전 ' + (v.am_driver ? esc(v.am_driver) : '<i>이름 없음</i>') +
        '<span class="sep">·</span>오후 ' + (v.pm_driver ? esc(v.pm_driver) : '<i>이름 없음</i>') + '</div>' +
        '<div class="adtrips">' + tripsTxt + '</div></div>';
    }
    var tripInputs = (v.trips || []).map(function (t) {
      return '<label class="tripin"><span>' + esc(t.no) + '회</span>' +
        '<input type="text" inputmode="text" data-trip="' + esc(t.no) + '" value="' + esc(t.depart || '') + '" placeholder="04:40" maxlength="5"></label>';
    }).join('');
    return '<div class="adrow editing" data-veh="' + esc(key) + '">' + top +
      '<div class="adform">' +
      '<label class="adin"><span>오전 기사</span><input type="text" data-f="am" value="' + esc(v.am_driver || '') + '" placeholder="이름"></label>' +
      '<label class="adin"><span>오후 기사</span><input type="text" data-f="pm" value="' + esc(v.pm_driver || '') + '" placeholder="이름"></label>' +
      '<div class="adtripwrap">' + tripInputs + '</div>' +
      '<div class="adrowacts"><button type="button" class="adbtn primary" data-asave="' + esc(key) + '">저장</button>' +
      '<button type="button" class="adbtn" data-acancel="1">취소</button></div>' +
      '</div></div>';
  }

  function saveDispatchRow(row) {
    if (!row) return;
    var ds = S.admin.date, route = S.admin.route;
    var amEl = row.querySelector('[data-f="am"]'), pmEl = row.querySelector('[data-f="pm"]');
    var am = amEl ? amEl.value.trim() : '';
    var pm = pmEl ? pmEl.value.trim() : '';
    var trips = {}, bad = '';
    Array.prototype.forEach.call(row.querySelectorAll('[data-trip]'), function (inp) {
      var no = inp.getAttribute('data-trip');
      var v = (inp.value || '').trim();
      if (!v) return;
      var m = v.match(/^(\d{1,2}):(\d{2})$/);
      if (!m) { bad = v; return; }
      trips[no] = ('0' + m[1]).slice(-2) + ':' + m[2];
    });
    if (bad) { setPanelMsg('회차 시각은 04:40 처럼 적어 주세요. (' + bad + ')'); return; }
    var key = row.getAttribute('data-veh');
    var all = overridesAll();
    all[ds] = all[ds] || {};
    all[ds][route] = all[ds][route] || {};
    all[ds][route][key] = { am: am, pm: pm, trips: trips };
    storeJsonSet(OVERRIDE_KEY, all);
    pruneDispatchOverride(ds, route, key);
    reapplyDay(ds);
    S.admin.edit = null;
    S.admin.msg = '배차표를 저장했습니다. 내 배차·전체 조회에 바로 반영됩니다.';
    render();
  }

  /* 원본과 똑같아지면 수정 내역에서 지운다 ('수정됨' 표시가 남지 않게) */
  function pruneDispatchOverride(ds, route, key) {
    var rawDay = S.raw[ds];
    if (!rawDay) return;
    var r = null, v = null;
    (rawDay.routes || []).forEach(function (x) { if (x.route === route) r = x; });
    if (!r) return;
    (r.vehicles || []).forEach(function (x) { if (vehKey(x) === key) v = x; });
    if (!v) return;
    var all = overridesAll();
    var o = all[ds] && all[ds][route] && all[ds][route][key];
    if (!o) return;
    var same = (o.am || '') === (v.am_driver || '') && (o.pm || '') === (v.pm_driver || '');
    if (same) {
      (v.trips || []).forEach(function (t) {
        var tv = o.trips && o.trips[String(t.no)];
        if (tv != null && tv !== '' && tv !== (t.depart || '')) same = false;
      });
    }
    if (!same) return;
    delete all[ds][route][key];
    if (!Object.keys(all[ds][route]).length) delete all[ds][route];
    if (!Object.keys(all[ds]).length) delete all[ds];
    storeJsonSet(OVERRIDE_KEY, all);
  }

  function revertRouteOverrides() {
    var ds = S.admin.date, route = S.admin.route;
    var all = overridesAll();
    if (all[ds] && all[ds][route]) {
      delete all[ds][route];
      if (!Object.keys(all[ds]).length) delete all[ds];
      storeJsonSet(OVERRIDE_KEY, all);
      reapplyDay(ds);
      S.admin.msg = fullLabel(ds) + ' ' + route + '번을 원본으로 되돌렸습니다.';
    }
    S.admin.edit = null;
    render();
  }

  /* ---- 식단표 수정 ---- */
  function splitMenu(txt) {
    return String(txt || '').split(/[,\n]/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function renderAdminMenu() {
    var box = $('#adminMenu');
    if (!box) return;
    if (!S.menu.data) {
      loadMenu().then(function () { if (S.tab === 'admin' && S.admin.sub === 'edit' && S.admin.editTab === 'menu') renderAdmin(); });
    }
    var weeks = menuWeeks().slice().sort(function (a, b) {
      return String(a.start) < String(b.start) ? -1 : (String(a.start) > String(b.start) ? 1 : 0);
    });
    if (!weeks.length) {
      box.innerHTML = adminMsgHtml() + '<div class="adtochead">🍚 식단표 수정</div>' +
        '<div class="emptybox">' + (S.menu.loading
        ? '식단표를 불러오는 중…' : '아직 식단표가 없습니다.<br>카페에 주간식단표가 올라오면 여기서 고칠 수 있습니다.') + '</div>';
      return;
    }
    /* 처음 열면 이번 주(오늘이 낀 주)부터 보여 준다 */
    if (!S.admin.weekInit) {
      var todayDs = kstToday(), idx = -1;
      weeks.forEach(function (w, i) {
        if (idx < 0 && todayDs >= String(w.start) && todayDs <= String(w.end)) idx = i;
      });
      S.admin.week = idx >= 0 ? idx : weeks.length - 1;
      S.admin.weekInit = true;
    }
    if (!(S.admin.week >= 0 && S.admin.week < weeks.length)) S.admin.week = 0;
    var edits = storeJson(MENU_EDIT_KEY, {});
    var chips = weeks.map(function (w, i) {
      return '<button type="button" class="chip' + (i === S.admin.week ? ' on' : '') + '" data-mweek="' + i + '">' + weekLabel(w) + '</button>';
    }).join('');
    var w = weeks[S.admin.week];
    var daysHtml = (w.days || []).map(function (dd) {
      var e = edits[dd.date] || {};
      var isEdit = !!edits[dd.date];
      return '<div class="mday' + (isEdit ? ' edited' : '') + '" data-date="' + esc(dd.date) + '">' +
        '<div class="mdaytop"><b>' + fullLabel(dd.date) + '</b>' +
        (isEdit ? '<span class="adbadge">수정됨</span>' : '') + '</div>' +
        '<label class="adin"><span>점심</span><textarea data-mlunch rows="2">' +
        esc((e.lunch || dd.lunch || []).join(', ')) + '</textarea></label>' +
        '<label class="adin"><span>저녁</span><textarea data-mdinner rows="2">' +
        esc((e.dinner || dd.dinner || []).join(', ')) + '</textarea></label>' +
        '<div class="adrowacts"><button type="button" class="adbtn primary" data-msave="' + esc(dd.date) + '">저장</button></div>' +
        '</div>';
    }).join('');
    var weekHasEdit = (w.days || []).some(function (dd) { return !!edits[dd.date]; });
    box.innerHTML = adminMsgHtml() +
      '<div class="adtochead">🍚 식단표 수정</div>' +
      '<div class="field"><div class="label">주</div><div class="chips">' + chips + '</div></div>' +
      '<div class="adhead"><b>' + esc(String(w.start)) + ' ~ ' + esc(String(w.end)) + '</b><span class="cnt">' + (w.days || []).length + '일</span></div>' +
      daysHtml +
      (weekHasEdit ? '<button type="button" class="adbtn wide" data-mrevert="1">이 주 원본으로 되돌리기</button>' : '') +
      '<p class="adhelp">메뉴는 쉼표나 줄바꿈으로 나눠 적으면 됩니다. 저장하면 <b>주간 식단표</b> 탭에 바로 반영됩니다.</p>';
  }

  function saveMenuDay(date) {
    var day = document.querySelector('.mday[data-date="' + date + '"]');
    if (!day) return;
    var lunch = splitMenu((day.querySelector('[data-mlunch]') || {}).value);
    var dinner = splitMenu((day.querySelector('[data-mdinner]') || {}).value);
    var edits = storeJson(MENU_EDIT_KEY, {});
    edits[date] = { lunch: lunch, dinner: dinner };
    storeJsonSet(MENU_EDIT_KEY, edits);
    pruneMenuEdit(date);
    S.admin.msg = fullLabel(date) + ' 식단을 저장했습니다. 주간 식단표에 바로 반영됩니다.';
    render();
  }

  /* 원본과 똑같아지면 수정 내역에서 지운다 */
  function pruneMenuEdit(date) {
    var rawDay = null;
    (S.menu.raw || []).forEach(function (w) {
      (w.days || []).forEach(function (d) { if (d.date === date) rawDay = d; });
    });
    if (!rawDay) return;
    var edits = storeJson(MENU_EDIT_KEY, {});
    var e = edits[date];
    if (!e) return;
    if (JSON.stringify(e.lunch || []) === JSON.stringify(rawDay.lunch || []) &&
      JSON.stringify(e.dinner || []) === JSON.stringify(rawDay.dinner || [])) {
      delete edits[date];
      storeJsonSet(MENU_EDIT_KEY, edits);
    }
  }

  function revertMenuWeek() {
    var weeks = menuWeeks().slice().sort(function (a, b) {
      return String(a.start) < String(b.start) ? -1 : (String(a.start) > String(b.start) ? 1 : 0);
    });
    var w = weeks[S.admin.week];
    if (!w) return;
    var edits = storeJson(MENU_EDIT_KEY, {});
    (w.days || []).forEach(function (d) { delete edits[d.date]; });
    storeJsonSet(MENU_EDIT_KEY, edits);
    S.admin.msg = weekLabel(w) + ' 주를 원본으로 되돌렸습니다.';
    render();
  }

  /* ---- 내보내기 ---- */
  function adminExportText() {
    return JSON.stringify({
      app: '대진여객 배차 앱 관리자 수정 내역',
      exportedAt: new Date().toISOString(),
      overrides: overridesAll(),
      menu: storeJson(MENU_EDIT_KEY, {}),
      notices: noticesAll()
    }, null, 2);
  }

  function adminCopyExport() {
    var txt = adminExportText();
    var box = $('#adminExportBox'), msg = $('#adminExportMsg');
    function done(ok) {
      if (msg) {
        msg.hidden = false;
        msg.textContent = ok ? '복사했습니다. 다른 기기로 옮길 때 붙여넣어 주세요.'
          : '자동 복사가 안 됩니다. 아래 내용을 길게 눌러 복사해 주세요.';
      }
      if (box) { box.value = txt; box.hidden = !!ok; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { done(true); }).catch(function () { done(false); });
      return;
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      done(!!ok);
    } catch (e) { done(false); }
  }

  /* ---------------- 이벤트 ---------------- */
  function wire() {
    $('#personBtn').addEventListener('click', function () { openSheet(); });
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
        var v = e.target.value || '';
        var digits = v.replace(/\D/g, '');
        if (digits !== v && !e.isComposing) { try { e.target.value = digits; } catch (err) {} }
        S.lookup.find = digits;
        S.lookup.focus = null;
        renderLookup();
      };
      /* input: 타이핑·붙여넣기, search: 입력칸의 ✕ 지우개 */
      vehInput.addEventListener('input', onVehInput);
      vehInput.addEventListener('search', onVehInput);
      vehInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); try { e.target.blur(); } catch (err) {} }
      });
      var vehClose = $('#vehClose');
      if (vehClose) vehClose.addEventListener('click', function () {
        S.lookup.find = '';
        vehInput.value = '';
        S.lookup.focus = null;
        renderLookup();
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
    var homeBtn = $('#adminHomeBtn');
    if (homeBtn) homeBtn.addEventListener('click', function () {
      S.admin.sub = 'home';
      S.admin.msg = '';
      renderAdmin();
      try { window.scrollTo(0, 0); } catch (e) {}
    });

    /* 관리 목차 */
    $('#adminHome').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-asub]') : null;
      if (!b) return;
      S.admin.sub = b.getAttribute('data-asub');
      S.admin.editTab = 'dispatch';   /* 배차 및 식단표 수정은 늘 '배차 수정' 탭부터 */
      S.admin.msg = '';
      ct.msg = '';
      renderAdmin();
      try { window.scrollTo(0, 0); } catch (e) {}
    });

    /* 배차 및 식단표 수정 — 위쪽 전환 탭 */
    var editSeg = $('#adminEditSeg');
    if (editSeg) editSeg.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-edittab]') : null;
      if (!b) return;
      var k = b.getAttribute('data-edittab');
      if (k !== 'dispatch' && k !== 'menu') return;
      if (S.admin.editTab === k) return;
      S.admin.editTab = k;
      S.admin.msg = '';
      renderAdmin();
      try { window.scrollTo(0, 0); } catch (err) {}
    });

    /* 월배차 */
    $('#adminMonthly').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var vb = t.closest('[data-mveh]');
      if (vb) {
        var no = vb.getAttribute('data-mveh');
        var month0 = S.admin.mmonth || monthlyDefaultMonth();
        var route0 = S.admin.mroute;
        if (!S.admin.mveh) S.admin.mveh = {};
        S.admin.mveh[month0 + '|' + route0] = no;
        S.admin.mstart = '';
        S.admin.mfocus = '';
        S.admin.msg = '';
        var rd0 = mcalRouteData(month0, route0), off0 = [];
        ((rd0 && rd0.vehicles) || []).forEach(function (v) { if (v.no === no) off0 = v.off || []; });
        mdrvLoad(month0, route0, no, off0);
        renderAdmin();
        return;
      }
      var fb = t.closest('[data-mfocus]');
      if (fb) {
        S.admin.mfocus = fb.getAttribute('data-mfocus');
        renderAdmin();
        return;
      }
      var sb = t.closest('[data-mstart]');
      if (sb) {
        S.admin.mstart = sb.getAttribute('data-mstart');
        renderAdmin();
        return;
      }
      var mb = t.closest('[data-mmonth]');
      if (mb) {
        S.admin.mmonth = mb.getAttribute('data-mmonth');
        S.admin.mroute = null;
        S.admin.mstart = '';
        S.admin.mfocus = '';
        S.admin.msg = '';
        renderAdmin();
        return;
      }
      var rb = t.closest('[data-mroute]');
      if (rb) {
        S.admin.mroute = rb.getAttribute('data-mroute');
        S.admin.mfocus = '';
        S.admin.msg = '';
        renderAdmin();
        return;
      }
      if (t.closest('[data-mzoom]')) {
        S.admin.mZoom = !S.admin.mZoom;
        var wrap = $('#mWrap'), btn = t.closest('[data-mzoom]');
        if (wrap) wrap.classList.toggle('big', S.admin.mZoom);
        if (btn) btn.textContent = S.admin.mZoom ? '작게 보기' : '🔍 크게 보기';
        return;
      }
      if (t.closest('[data-mupload]')) {
        var f = $('#mFile');
        if (f) { try { f.click(); } catch (err) {} }
        return;
      }
      if (t.closest('[data-mreset]')) { monthlyReset(); return; }
    });
    $('#adminMonthly').addEventListener('change', function (e) {
      var t = e.target;
      if (!t || t.id !== 'mFile') return;
      var file = t.files && t.files[0];
      t.value = '';
      monthlyUpload(file);
    });

    /* 노선별 운행시간표 */
    $('#adminRoutes').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var rb = t.closest('[data-rtroute]');
      if (rb) { S.admin.rt.route = rb.getAttribute('data-rtroute'); S.admin.msg = ''; renderAdmin(); return; }
      var db = t.closest('[data-rtday]');
      if (db) {
        var k = db.getAttribute('data-rtday');
        S.admin.rt.type = k;
        S.admin.rt.date = rtLatestDate(k);
        S.admin.msg = '';
        renderAdmin();
        return;
      }
    });
    $('#adminRoutes').addEventListener('change', function (e) {
      var t = e.target;
      if (!t || t.id !== 'rtDate') return;
      var ds = String(t.value || '').slice(0, 10);
      var ent = rtIndexEntry(ds);
      if (!ent) { renderAdmin(); return; }
      S.admin.rt.date = ds;
      S.admin.rt.type = rtWdType(wdOf(ds));
      S.admin.msg = '';
      renderAdmin();
    });

    /* 비상연락망 */
    $('#adminContacts').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-ctopen]')) { ctUnlock(); return; }
      if (t.closest('[data-ctaddopen]')) { ct.add = { kind: 'member' }; ct.edit = null; ct.del = null; ct.reset = false; ct.msg = ''; renderAdminContacts(); return; }
      if (t.closest('[data-ctaddcancel]')) { ct.add = null; renderAdminContacts(); return; }
      var kindBtn = t.closest('[data-ctkind]');
      if (kindBtn) { ctKindSwitch(kindBtn.getAttribute('data-ctkind')); return; }
      if (t.closest('[data-ctaddsave]')) { ctAddSave(); return; }
      if (t.closest('[data-ctmode]')) { ct.mode = !ct.mode; ct.edit = null; ct.del = null; renderAdminContacts(); return; }
      var edBtn = t.closest('[data-ctedit]');
      if (edBtn) { ct.edit = edBtn.getAttribute('data-ctedit'); ct.del = null; ct.msg = ''; renderAdminContacts(); return; }
      if (t.closest('[data-ctcancel]')) { ct.edit = null; renderAdminContacts(); return; }
      if (t.closest('[data-ctsave]')) { ctSaveEdit(); return; }
      var delBtn = t.closest('[data-ctdelkey]');
      if (delBtn) { ct.del = delBtn.getAttribute('data-ctdelkey'); ct.edit = null; renderAdminContacts(); return; }
      if (t.closest('[data-ctdelno]')) { ct.del = null; renderAdminContacts(); return; }
      var delOk = t.closest('[data-ctdelok]');
      if (delOk) { ctDoDelete(delOk.getAttribute('data-ctdelok')); return; }
      if (t.closest('[data-ctreset]')) { ct.reset = true; ct.msg = ''; renderAdminContacts(); return; }
      if (t.closest('[data-ctresetno]')) { ct.reset = false; renderAdminContacts(); return; }
      if (t.closest('[data-ctresetok]')) { ctRestoreAll(); return; }
    });
    $('#adminContacts').addEventListener('input', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.id === 'ctFind') { ct.q = t.value || ''; ctPushList(); return; }
      /* 번호를 고치면 '확인 필요' 표시를 저절로 풀어 준다 (직접 누른 경우는 그대로 둔다) */
      if (t.hasAttribute && t.hasAttribute('data-ctf-phone')) {
        var cb = document.querySelector('#adminContacts [data-ctf-unc]');
        if (cb && cb.checked && !cb.getAttribute('data-touched')) {
          cb.checked = false;
          var ft = document.querySelector('#adminContacts .ctform');
          var hint = ft && ft.querySelector('.ctfhint');
          if (hint) { hint.hidden = false; hint.textContent = '번호를 고쳐서 \'확인 필요\' 표시를 풀었습니다.'; }
        }
      }
      if (t.hasAttribute && t.hasAttribute('data-ctf-unc')) t.setAttribute('data-touched', '1');
    });
    $('#adminContacts').addEventListener('change', function (e) {
      var t = e.target;
      if (!t || !t.hasAttribute || !t.hasAttribute('data-ctf-unc')) return;
      t.setAttribute('data-touched', '1');
      var ft = document.querySelector('#adminContacts .ctform');
      var hint = ft && ft.querySelector('.ctfhint');
      if (hint) hint.hidden = true;
    });
    $('#adminContacts').addEventListener('search', function (e) {
      var t = e.target;
      if (!t || t.id !== 'ctFind') return;
      ct.q = t.value || '';
      ctPushList();
    });
    $('#adminContacts').addEventListener('keydown', function (e) {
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

    $('#adminNotice').addEventListener('input', function (e) {
      var t = e.target;
      if (!t || (t.id !== 'adNTitle' && t.id !== 'adNBody')) return;
      S.admin.draft = {
        title: ($('#adNTitle') || {}).value || '',
        body: ($('#adNBody') || {}).value || ''
      };
    });
    $('#adminNotice').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-nsave]')) { noticeSave(); return; }
      if (t.closest('[data-ncancel]')) {
        S.admin.noticeEdit = null; S.admin.draft = {}; S.admin.msg = ''; renderAdmin(); return;
      }
      var ed = t.closest('[data-nedit]');
      if (ed) { S.admin.noticeEdit = ed.getAttribute('data-nedit'); S.admin.draft = {}; S.admin.del = null; renderAdmin(); return; }
      var tg = t.closest('[data-ntog]');
      if (tg) {
        var id = tg.getAttribute('data-ntog');
        var stamp = nowMs();
        var list = noticesAll().map(function (n) {
          if (n.id !== id) return n;
          var on = !n.active;
          return { id: n.id, title: n.title, body: n.body, active: on, stamp: on ? stamp : (n.stamp || 0) };
        });
        storeJsonSet(NOTICE_KEY, list);
        S.admin.msg = '공지 상태를 바꿨습니다.';
        render();
        return;
      }
      var del = t.closest('[data-ndel]');
      if (del) { S.admin.del = del.getAttribute('data-ndel'); renderAdmin(); return; }
      if (t.closest('[data-ndelno]')) { S.admin.del = null; renderAdmin(); return; }
      var delOk = t.closest('[data-ndelok]');
      if (delOk) {
        var did = delOk.getAttribute('data-ndelok');
        storeJsonSet(NOTICE_KEY, noticesAll().filter(function (n) { return n.id !== did; }));
        S.admin.del = null;
        S.admin.msg = '공지를 삭제했습니다.';
        render();
      }
    });

    $('#adminDispatch').addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.id === 'adDate') {
        S.admin.date = t.value;
        S.admin.route = null;
        S.admin.edit = null;
        S.admin.msg = '';
        renderAdmin();
      }
    });
    $('#adminDispatch').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var rb = t.closest('[data-aroute]');
      if (rb && !rb.disabled) { S.admin.route = rb.getAttribute('data-aroute'); S.admin.edit = null; S.admin.msg = ''; renderAdmin(); return; }
      var eb = t.closest('[data-aedit]');
      if (eb) {
        var k = eb.getAttribute('data-aedit');
        S.admin.edit = S.admin.edit === k ? null : k;
        renderAdmin();
        return;
      }
      if (t.closest('[data-acancel]')) { S.admin.edit = null; renderAdmin(); return; }
      var sb = t.closest('[data-asave]');
      if (sb) { saveDispatchRow(sb.closest('.adrow')); return; }
      if (t.closest('[data-arevert]')) { revertRouteOverrides(); return; }
    });

    $('#adminMenu').addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var wb = t.closest('[data-mweek]');
      if (wb) { S.admin.week = parseInt(wb.getAttribute('data-mweek'), 10) || 0; S.admin.msg = ''; renderAdmin(); return; }
      var sb = t.closest('[data-msave]');
      if (sb) { saveMenuDay(sb.getAttribute('data-msave')); return; }
      if (t.closest('[data-mrevert]')) { revertMenuWeek(); return; }
    });

    $('#adminExport').addEventListener('click', adminCopyExport);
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
      sub: function (k) { S.admin.sub = k || 'home'; S.admin.msg = ''; renderAdmin(); return S.admin.sub; },
      render: renderAdmin,
      overrides: overridesAll,
      menuEdits: function () { return storeJson(MENU_EDIT_KEY, {}); },
      monthlies: monthlyImgs,
      notices: noticesAll,
      contacts: function () {
        return { status: ct.status, mode: ct.mode, edit: ct.edit, del: ct.del, add: ct.add,
          count: ct.data ? ct.data.count : 0, edits: ctEditChars() };
      },
      contactSave: ctSaveEdit,
      contactAdd: ctAddSave,
      exportText: adminExportText
    }
  };

  /* 서비스 워커 (홈 화면 앱처럼 동작) */
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
