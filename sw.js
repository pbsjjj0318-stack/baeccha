/* 대진여객 배차 — 오프라인에서도 열리도록 최소 캐시만 둡니다. (네트워크 우선) */
var CACHE = 'dj-baeccha-v190';
var ASSETS = ['./', 'index.html', 'install.html', 'app.css?v=190', 'app.js?v=190', 'manifest.json',
  'data/monthly-2026-12.json', 'data/monthly-2027-01.json',
  'data/vehicle-class.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  'assets/monthly/115-1.jpg', 'assets/monthly/129-1.jpg', 'assets/monthly/187.jpg',
  'assets/monthly/189.jpg', 'assets/monthly/189-1.jpg', 'assets/monthly/189-1-2027-01.jpg'];

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
    }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (k) { if (k !== CACHE) return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req, { cache: 'no-store' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') {
          return caches.match('index.html').then(function (idx) {
            if (idx) return idx;
            return new Response('오프라인입니다. 인터넷에 연결한 뒤 다시 열어 주세요.',
              { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
          });
        }
        return new Response('', { status: 504 });
      });
    })
  );
});

/* ===== 출발 전 알림 (2026-12-27, v190) — bus-proxy 워커가 보낸 웹푸시를 폰 알림으로 띄운다 =====
   페이로드 예: {"title":"🚌 09:56 출발 5분 전","body":"189-1 · 1864호 · 3회차","tag":"…","url":"./"} */
self.addEventListener('push', function (e) {
  var data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch (err) {
    try { data = { body: e.data ? e.data.text() : '' }; } catch (err2) { data = {}; }
  }
  if (!data || typeof data !== 'object') data = {};
  var title = data.title || '🚌 출발 알림';
  var tag = data.tag || 'dj-alarm';
  var opts = {
    body: data.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: tag,
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: data.url || './' }
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var target = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url && c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) return c.focus();
    }
    return self.clients.openWindow(target);
  }));
});
