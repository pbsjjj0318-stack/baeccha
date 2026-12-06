"""관리 → 개인일정(보기 전용) 로컬 검증.

사용: python3 tools/test_personal_readonly.py [out_dir]
- 로컬 HTTP 서버를 띄우고 390×844 헤드리스 브라우저로 확인한다.
- 구글 로그인은 하지 않는다. 연결 상태는 sessionStorage 토큰 + googleapis 응답 흉내로 만든다.
"""
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                    # projects/daejin-baeccha
OUT = sys.argv[1] if len(sys.argv) > 1 else '/workspace/downloads/baeccha'
PORT = 8767
BASE = 'http://127.0.0.1:%d/' % PORT
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)

LIVE_SEED = [
    {"id": "lv1", "summary": "실시간 확인 일정", "status": "confirmed",
     "start": {"date": "2026-12-20"}, "end": {"date": "2026-12-21"}},
    {"id": "lv2", "summary": "실시간 저녁 모임", "status": "confirmed",
     "start": {"dateTime": "2026-12-21T19:00:00+09:00", "timeZone": "Asia/Seoul"},
     "end": {"dateTime": "2026-12-21T21:00:00+09:00", "timeZone": "Asia/Seoul"}},
]

MOCK = """(() => {
  window.__greq = 0;
  const realFetch = window.fetch.bind(window);
  const events = %s;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (url.indexOf('googleapis.com/calendar/v3') < 0) return realFetch(input, init);
    window.__greq += 1;
    return Promise.resolve(new Response(JSON.stringify({items: events}),
      {status: 200, headers: {'Content-Type': 'application/json'}}));
  };
})();""" % json.dumps(LIVE_SEED, ensure_ascii=False)

errors = []
info = {}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
srv = socketserver.TCPServer(('127.0.0.1', PORT), Quiet)
threading.Thread(target=srv.serve_forever, daemon=True).start()


def new_ctx(b, token=False, mock=True):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 '
                                   '(KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    if mock:
        ctx.add_init_script(MOCK)
    if token:
        ctx.add_init_script(
            "try{sessionStorage.setItem('dj_gcal_token_v1','test-token');"
            "sessionStorage.setItem('dj_gcal_exp_v1',String(Date.now()+1800000));"
            "sessionStorage.setItem('dj_gcal_mail_v1','pbsjjj0318@gmail.com');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    return ctx, page


def unlock_personal(page, goto=True):
    if goto:
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_timeout(900)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(350)
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(700)
    page.click('#adminHome [data-asub="personal"]')
    page.wait_for_timeout(1400)


def snapshot(page):
    return page.evaluate("""() => {
      const box = document.querySelector('#adminPersonal');
      const t = (sel) => { const e = box.querySelector(sel); return e ? e.innerText : null; };
      return {
        banner: t('.pcalbanner'),
        bannerLive: !!box.querySelector('.pcalbanner.live'),
        card: (t('.gcarcard') || '').replace(/\\n/g, ' | '),
        connectBtn: (t('[data-gcalconnect]') || '').replace(/\\n/g, ' '),
        refreshBtn: !!box.querySelector('[data-gcalrefresh]'),
        month: t('.calmonth'),
        dots: [...box.querySelectorAll('.cald.has')].map(e => e.dataset.pday),
        dayHead: t('.adhead'),
        items: [...box.querySelectorAll('.pevitem')].map(e => e.innerText.replace(/\\n/g, ' | ')),
        badges: [...box.querySelectorAll('.pevitem .pevtag')].map(e => e.textContent),
        editBtns: box.querySelectorAll('[data-pedit],[data-pdel],[data-psave],[data-pdelok]').length,
        hasForm: !!box.querySelector('#pTitle, #pDate, #pMemo'),
        upcomingHead: (() => { const a = [...box.querySelectorAll('.adcard .adcardhead')]; const e = a[a.length - 1]; return e ? e.innerText : null; })(),
        upcoming: [...box.querySelectorAll('.upev')].map(e => e.innerText.replace(/\\n/g, ' | ')),
        help: t('.adhelp'),
        bodyText: box.innerText
      };
    }""")


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])

    # ---------- 1) 잠그기 전 + 일반 탭에 개인일정이 새지 않는지 ----------
    ctx, page = new_ctx(b)
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1000)
    for tab, label in [('🚌 내 배차', 'mine'), ('🔎 전체 조회', 'lookup'), ('🍚 주간 식단표', 'menu')]:
        page.get_by_role('button', name=tab).click()
        page.wait_for_timeout(600)
        info['leak_' + label] = page.evaluate(
            "() => { const s = document.body.innerText; return {구글: s.indexOf('구글 캘린더') >= 0, 낚시: s.indexOf('낚시') >= 0, 위로휴가: s.indexOf('위로휴가') >= 0}; }")
    print('LEAK:', json.dumps(info['leak_mine'] | info['leak_lookup'] | info['leak_menu'], ensure_ascii=False))

    # 잠금 화면에서는 아무것도 안 보인다
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(400)
    info['locked'] = page.evaluate("() => document.querySelector('#adminLock').hidden === false")
    print('locked screen shown:', info['locked'])

    # ---------- 2) 4186 → 개인일정 (가져다 둔 일정) ----------
    unlock_personal(page, goto=False)
    s = snapshot(page)
    info['snapshot'] = {k: v for k, v in s.items() if k != 'bodyText' and k != 'upcoming'}
    print('BANNER:', s['banner'].replace('\n', ' | '))
    print('CARD  :', s['card'])
    print('MONTH :', s['month'], '| dots:', len(s['dots']))
    print('DAY   :', s['dayHead'].replace('\n', ' | '), '| items:', s['items'])
    print('FORM/EDIT BUTTONS:', s['hasForm'], s['editBtns'])
    print('UPCOMING head:', (s['upcomingHead'] or '').replace('\n', ' | '))
    print('UPCOMING:', s['upcoming'][:6])
    page.screenshot(path=os.path.join(OUT, 'admin-personal-readonly-390.png'))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-readonly-390-full.png'), full_page=True)

    # 12/10, 12/17, 12/26 날짜를 눌러 본다
    for day, want in [('2026-12-10', ['휴무', '2']), ('2026-12-17', ['낚시', '휴무', '7']),
                      ('2026-12-26', ['위로휴가', 'A', '4'])]:
        page.click('#adminPersonal [data-pday="%s"]' % day)
        page.wait_for_timeout(500)
        d = snapshot(page)
        info['day_' + day] = {'head': d['dayHead'].replace('\n', ' | '), 'items': d['items']}
        ok = all(any(w in it for it in d['items']) for w in want)
        print(day, '→', d['items'], 'OK' if ok else 'MISSING %s' % want)
    page.screenshot(path=os.path.join(OUT, 'admin-personal-readonly-390-dec17.png'))

    # 예정된 일정의 첫 줄을 눌러 그 날로 이동
    page.click('#adminPersonal [data-pjump]')
    page.wait_for_timeout(500)
    print('jump head:', snapshot(page)['dayHead'].replace('\n', ' | '))

    # ---------- 3) 잠그면 세션의 일정도 지워지는지 ----------
    page.click('#adminLockBtn')
    page.wait_for_timeout(400)
    info['ssAfterLock'] = page.evaluate("() => sessionStorage.getItem('dj_pcal_plain_v1')")
    print('sessionStorage after lock:', info['ssAfterLock'])
    unlock_personal(page, goto=False)
    s2 = snapshot(page)
    info['afterRelock'] = {'banner': (s2['banner'] or '').replace('\n', ' | '),
                           'items': s2['items']}
    print('RE-UNLOCK:', info['afterRelock'])
    ctx.close()

    # ---------- 4) 구글 연결 상태 — 실시간 일정을 받아 보여 주는지 ----------
    ctx, page = new_ctx(b, token=True)
    unlock_personal(page)
    page.wait_for_timeout(1200)
    l = snapshot(page)
    info['live'] = {'banner': (l['banner'] or '').replace('\n', ' | '),
                    'bannerLive': l['bannerLive'], 'card': l['card'],
                    'dots': len(l['dots']), 'items': l['items'],
                    'upcoming': l['upcoming'][:4],
                    'greq': page.evaluate("() => window.__greq")}
    print('LIVE banner:', info['live']['banner'])
    print('LIVE card  :', info['live']['card'])
    print('LIVE items :', info['live']['items'])
    print('LIVE upcoming:', info['live']['upcoming'])
    page.screenshot(path=os.path.join(OUT, 'admin-personal-live-390.png'))
    ctx.close()

    b.close()

srv.shutdown()

# ---------- 5) 파일 자체에 평문이 없는지 ----------
raw = open(os.path.join(ROOT, 'data', 'personal-cal.json'), encoding='utf-8').read()
info['plainLeak'] = {w: (w in raw) for w in ['낚시', '위로휴가', '김장', '모임', '휴무']}
print('PLAIN LEAK IN FILE:', info['plainLeak'])
info['consoleErrors'] = errors
print('CONSOLE ERRORS:', len(errors), errors[:6])

json.dump(info, open(os.path.join(OUT, 'personal-readonly-result.json'), 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
print('result json saved')
