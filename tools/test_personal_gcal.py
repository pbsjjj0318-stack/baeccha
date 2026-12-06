"""관리 → 개인일정 — 구글 캘린더 연동(연결 카드·양방향·오류 안내) 로컬 검증.

사용: python3 tools/test_personal_gcal.py <base_url> <out_dir>
구글 API 는 fetch 가로채기로 흉내 낸다(실제 구글 로그인은 하지 않는다).
"""
import sys, os, json, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)

SEED = [
    {"id": "ga1", "summary": "치과 예약", "status": "confirmed",
     "start": {"date": "2026-12-09"}, "end": {"date": "2026-12-10"}},
    {"id": "ga2", "summary": "저녁 모임", "status": "confirmed",
     "start": {"dateTime": "2026-12-12T19:00:00+09:00", "timeZone": "Asia/Seoul"},
     "end": {"dateTime": "2026-12-12T21:00:00+09:00", "timeZone": "Asia/Seoul"}},
    {"id": "ga3", "summary": "제주 여행", "status": "confirmed",
     "start": {"date": "2026-12-20"}, "end": {"date": "2026-12-23"}},
]

MOCK = """(() => {
  window.__greq = [];
  window.__gmode = 'ok';
  window.__gevents = %s;
  const realFetch = window.fetch.bind(window);
  const json = (obj, status) => Promise.resolve(new Response(JSON.stringify(obj),
      {status: status || 200, headers: {'Content-Type': 'application/json'}}));
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (url.indexOf('googleapis.com/calendar/v3') < 0) return realFetch(input, init);
    init = init || {};
    const method = (init.method || 'GET').toUpperCase();
    window.__greq.push({url: url, method: method, body: init.body || null,
                        auth: (init.headers || {})['Authorization'] || ''});
    if (window.__gmode === 'setup403') {
      return json({error: {code: 403, message: 'Calendar API has not been used in project 384872248553 before or it is disabled.',
        errors: [{reason: 'accessNotConfigured'}]}}, 403);
    }
    if (window.__gmode === 'expired401') return json({error: {code: 401, message: 'Invalid Credentials'}}, 401);
    if (method === 'GET') return json({items: window.__gevents || []});
    if (method === 'POST') {
      const b = JSON.parse(init.body);
      const ev = {id: 'new1', summary: b.summary, description: b.description, status: 'confirmed',
                  start: {date: b.start.date}, end: {date: b.end.date}};
      window.__gevents = (window.__gevents || []).concat([ev]);
      return json(ev);
    }
    if (method === 'PATCH') {
      const b = JSON.parse(init.body);
      const id = decodeURIComponent(url.split('/events/')[1]);
      const ev = (window.__gevents || []).filter(e => e.id === id)[0] || {id: id};
      const out = Object.assign({}, ev, {summary: b.summary, description: b.description,
                                          start: b.start, end: b.end});
      window.__gevents = (window.__gevents || []).map(e => e.id === id ? out : e);
      return json(out);
    }
    if (method === 'DELETE') {
      const id = decodeURIComponent(url.split('/events/')[1]);
      window.__gevents = (window.__gevents || []).filter(e => e.id !== id);
      return Promise.resolve(new Response(null, {status: 204}));
    }
    return json({});
  };
})();""" % json.dumps(SEED, ensure_ascii=False)

errors = []
result = {}

def new_ctx(b, token=None, mode='ok'):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    ctx.add_init_script(MOCK)
    if token:
        ctx.add_init_script(
            "try{sessionStorage.setItem('dj_gcal_token_v1','test-token');"
            "sessionStorage.setItem('dj_gcal_exp_v1',String(Date.now()+1800000));"
            "sessionStorage.setItem('dj_gcal_mail_v1','pbsjjj0318@gmail.com');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: (errors.append(m.text) if m.type == 'error' else None))
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    if mode != 'ok':
        page.add_init_script("window.__gmode = '%s';" % mode)
    return ctx, page

def enter_personal(page, skip_goto=False):
    if not skip_goto:
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_timeout(900)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(400)
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(500)
    page.click('#adminHome [data-asub="personal"]')
    page.wait_for_timeout(1200)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])

    # ---------- 1) 연결 안 한 상태 — 로컬 일정 그대로 ----------
    ctx, page = new_ctx(b)
    ext = []
    page.on('request', lambda r: ext.append(r.url) if ('gstatic.com' in r.url or 'googleapis.com' in r.url or 'firebase' in r.url) else None)
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1200)
    page.get_by_role('button', name='🔎 전체 조회').click()
    page.wait_for_timeout(800)
    result['extOnPlainLoad'] = list(ext)
    print('EXT requests on plain load:', len(ext))
    enter_personal(page, skip_goto=True)
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-390.png'))
    print('shot 1 saved')
    result['cardText'] = page.inner_text('#adminPersonal .gcarcard')
    result['connectBtn'] = page.inner_text('#adminPersonal [data-gcalconnect]')
    print('CARD (not connected):', result['cardText'].replace('\n', ' | '))

    page.fill('#pTitle', '테스트 일정')
    page.fill('#pMemo', '확인용 메모')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(500)
    result['localAdd'] = page.evaluate("() => JSON.parse(localStorage.getItem('dj_personal_events_v1')||'{}')")
    print('LOCAL ADD:', json.dumps(result['localAdd'], ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-2-local-added-390.png'))

    page.click('#adminPersonal [data-pedit]')
    page.wait_for_timeout(300)
    page.fill('#pTitle', '고친 일정')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(400)
    result['localEdit'] = page.evaluate("() => JSON.parse(localStorage.getItem('dj_personal_events_v1')||'{}')")
    print('LOCAL EDIT:', json.dumps(result['localEdit'], ensure_ascii=False))

    page.click('#adminPersonal [data-pdel]')
    page.wait_for_timeout(250)
    page.click('#adminPersonal [data-pdelok]')
    page.wait_for_timeout(400)
    result['localDelete'] = page.evaluate("() => localStorage.getItem('dj_personal_events_v1')")
    print('LOCAL DELETE:', result['localDelete'])

    # 일반 탭에 구글 UI 가 새지 않는지
    page.get_by_role('button', name='🚌 내 배차').click()
    page.wait_for_timeout(700)
    leak = page.evaluate("() => document.body.innerText.indexOf('구글 캘린더') >= 0")
    result['leak'] = leak
    print('LEAK on 내 배차:', leak)
    print('requests while local:', page.evaluate("() => window.__greq.length"))
    ctx.close()

    # ---------- 2) 연결된 상태 — 구글 일정 표시 + 추가/수정/삭제 ----------
    ctx, page = new_ctx(b, token=True)
    enter_personal(page)
    page.wait_for_timeout(1500)
    # 12월 달력으로 (오늘 2026-12-07)
    print('gcal requests:', json.dumps(page.evaluate("() => window.__greq"), ensure_ascii=False)[:400])
    info = page.evaluate("""() => {
      const box = document.querySelector('#adminPersonal');
      return {
        card: box.querySelector('.gcarcard').innerText.replace(/\\n/g,' | '),
        dots: [...box.querySelectorAll('.cald.has')].map(e => e.dataset.pday),
        events: [...box.querySelectorAll('.pevitem')].length,
        badge: [...box.querySelectorAll('.pevitem .pevtag')].map(e => e.textContent),
        upcoming: [...box.querySelectorAll('.upev .uptitle')].map(e => e.textContent),
        hasSetupBtn: !!box.querySelector('[data-gcalrefresh]'),
        help: (box.querySelector('.adhelp')||{}).innerText
      };
    }""")
    result['connected'] = info
    print('CONNECTED:', json.dumps(info, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-3-connected-390.png'))

    # 12/12 (시간 있는 일정) 눌러 보기
    page.click('#adminPersonal [data-pday="2026-12-12"]')
    page.wait_for_timeout(400)
    print('12/12 items:', page.evaluate("() => [...document.querySelectorAll('#adminPersonal .pevitem')].map(e => e.innerText.replace(/\\n/g,' / '))"))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-4-timed-390.png'))

    # 추가 → POST
    page.fill('#pTitle', '구글에 적는 일정')
    page.fill('#pMemo', 'POST 확인')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(1200)
    reqs = page.evaluate("() => window.__greq")
    posts = [r for r in reqs if r['method'] == 'POST']
    result['post'] = posts[-1] if posts else None
    print('POST:', json.dumps(result['post'], ensure_ascii=False))
    print('after add items:', page.evaluate("() => [...document.querySelectorAll('#adminPersonal .pevitem .pevtop b')].map(e => e.textContent)"))
    print('msg:', page.evaluate("() => (document.querySelector('#adminPersonal .adminmsg')||{}).innerText"))

    # 수정 → PATCH
    page.click('#adminPersonal [data-pedit]')
    page.wait_for_timeout(400)
    page.fill('#pTitle', '구글에서 고친 일정')
    page.fill('#pDate', '2026-12-15')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(1200)
    reqs = page.evaluate("() => window.__greq")
    patches = [r for r in reqs if r['method'] == 'PATCH']
    result['patch'] = patches[-1] if patches else None
    print('PATCH:', json.dumps(result['patch'], ensure_ascii=False))
    print('after patch dots 12/15:', page.evaluate("() => [...document.querySelectorAll('#adminPersonal .cald.has')].map(e => e.dataset.pday)"))

    # 삭제 → DELETE
    page.click('#adminPersonal [data-pdel]')
    page.wait_for_timeout(300)
    page.click('#adminPersonal [data-pdelok]')
    page.wait_for_timeout(1200)
    reqs = page.evaluate("() => window.__greq")
    dels = [r for r in reqs if r['method'] == 'DELETE']
    result['delete'] = dels[-1] if dels else None
    print('DELETE:', json.dumps(result['delete'], ensure_ascii=False))
    print('msg:', page.evaluate("() => (document.querySelector('#adminPersonal .adminmsg')||{}).innerText"))

    # 여러 날 일정(12/20~22) 수정 — 기간이 유지되는지
    page.click('#adminPersonal [data-pday="2026-12-20"]')
    page.wait_for_timeout(400)
    print('12/20 items:', page.evaluate("() => [...document.querySelectorAll('#adminPersonal .pevitem')].map(e => e.innerText.replace(/\\n/g,' / '))"))
    page.click('#adminPersonal [data-pedit]')
    page.wait_for_timeout(400)
    page.fill('#pTitle', '제주 여행 (고침)')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(1200)
    reqs = page.evaluate("() => window.__greq")
    patches = [r for r in reqs if r['method'] == 'PATCH']
    result['patchMulti'] = patches[-1] if patches else None
    print('PATCH multi-day:', json.dumps(result['patchMulti'], ensure_ascii=False))
    print('dots:', page.evaluate("() => [...document.querySelectorAll('#adminPersonal .cald.has')].map(e => e.dataset.pday)"))
    print('CONSOLE ERRORS so far:', errors[:5])
    ctx.close()

    # ---------- 2b) 연결된 상태에서 기기에만 있던 일정은 '기기' 표시 ----------
    ctx, page = new_ctx(b, token=True)
    page.add_init_script("try{localStorage.setItem('dj_personal_events_v1', JSON.stringify({'2026-12-08':[{id:'e1',title:'기기 메모',memo:'연결 전에 적은 것'}]}));}catch(e){}")
    enter_personal(page)
    page.wait_for_timeout(1200)
    page.click('#adminPersonal [data-pday="2026-12-08"]')
    page.wait_for_timeout(400)
    r = page.evaluate("""() => [...document.querySelectorAll('#adminPersonal .pevitem')].map(e => e.innerText.replace(/\\n/g,' / '))""")
    result['localBadge'] = r
    print('LOCAL WITH TOKEN:', json.dumps(r, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-7-localbadge-390.png'))
    ctx.close()

    # ---------- 3) 403 accessNotConfigured — 안내 + 설정 링크 ----------
    ctx, page = new_ctx(b, token=True, mode='setup403')
    enter_personal(page)
    page.wait_for_timeout(1200)
    s = page.evaluate("""() => { const b = document.querySelector('#adminPersonal');
      const a = b.querySelector('.gcallink');
      return {err: (b.querySelector('.gcarerr')||{}).innerText,'link': a && a.getAttribute('href')}; }""")
    result['setup403'] = s
    print('403:', json.dumps(s, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-5-setup-390.png'))
    ctx.close()

    # ---------- 4) 401 — 토큰 지우고 다시 연결 안내 ----------
    ctx, page = new_ctx(b, token=True, mode='expired401')
    enter_personal(page)
    page.wait_for_timeout(1200)
    r = page.evaluate("""() => ({token: sessionStorage.getItem('dj_gcal_token_v1'),
      btn: (document.querySelector('#adminPersonal [data-gcalconnect]')||{}).innerText,
      err: (document.querySelector('#adminPersonal .gcarerr')||{}).innerText})""")
    result['expired401'] = r
    print('401:', json.dumps(r, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-6-expired-390.png'))
    ctx.close()

    # ---------- 5) 구글 모듈을 못 불러올 때 — 안내만 하고 멈춤 ----------
    ctx, page = new_ctx(b)
    ctx.route('**://www.gstatic.com/**', lambda route: route.abort())
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(800)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(400)
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(400)
    page.click('#adminHome [data-asub="personal"]')
    page.wait_for_timeout(900)
    page.click('#adminPersonal [data-gcalconnect]')
    page.wait_for_timeout(2500)
    r = page.evaluate("""() => ({btn: (document.querySelector('#adminPersonal [data-gcalconnect]')||{}).innerText,
      err: (document.querySelector('#adminPersonal .gcarerr')||{}).innerText,
      title: (document.querySelector('#adminPersonal .pevtop b')||{}).innerText})""")
    result['fbFail'] = r
    print('FB FAIL:', json.dumps(r, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-personal-gcal-8-fbfail-390.png'))
    ctx.close()

    real = [e for e in errors if 'net::ERR_FAILED' not in e]
    print('CONSOLE ERRORS (excluding the deliberate gstatic abort test):', len(real))
    for e in real[:10]:
        print('  !', e)
    print('aborted-resource logs (expected in test 5):', len(errors) - len(real))
    print('RESULT', json.dumps({k: v for k, v in result.items()}, ensure_ascii=False)[:1500])
    b.close()
