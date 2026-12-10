"""라이브(GitHub Pages) 390px 검증 + 요청 스크린샷 3장.

사용: python3 tools/verify_live.py [live_url] [out_dir]
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'https://pbsjjj0318-stack.github.io/baeccha/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul',
                        user_agent='Mozilla/5.0 (Linux; Android 14, SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: (errors.append(m.text) if m.type == 'error' else None))
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    bad = []
    page.on('response', lambda r: (bad.append('%s %s' % (r.status, r.url)) if r.status >= 400 else None))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1800)
    print('loaded app.js:', page.evaluate("() => [...document.scripts].map(s=>s.getAttribute('src')).filter(Boolean).join(',')"))

    # 개인일정 자료는 더 이상 없다 — 여기서 직접 부르면 404 가 콘솔 오류로 잡히므로 밖(curl)에서 확인한다.

    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(500)
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(800)
    toc = page.eval_on_selector_all('#adminHome [data-asub]', 'els => els.map(e => e.dataset.asub)')
    names = page.eval_on_selector_all('#adminHome .adtocmain b', 'els => els.map(e => e.textContent)')
    print('TOC:', toc, names, '| 4:', toc == ['monthly', 'edit', 'routes', 'contacts'])
    print('personal gone:', page.evaluate("() => !document.querySelector('#adminPersonal') && !document.querySelector('#adminHome [data-asub=\"personal\"]')"))
    page.screenshot(path=os.path.join(OUT, 'admin-home-v3-390.png'))
    print('saved', os.path.join(OUT, 'admin-home-v3-390.png'))

    # 배차 및 식단표 수정 (통합)
    page.click('#adminHome [data-asub="edit"]')
    page.wait_for_timeout(1800)
    seg = page.evaluate("""() => ({tabs: [...document.querySelectorAll('#adminEditSeg [data-edittab]')].map(b=>b.textContent.trim()),
      on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
      rows: document.querySelectorAll('#adminDispatch .adrow').length,
      date: (document.querySelector('#adDate')||{}).value})""")
    print('EDIT:', json.dumps(seg, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-edit-merged-390.png'))
    print('saved', os.path.join(OUT, 'admin-edit-merged-390.png'))
    page.click('#adminEditSeg [data-edittab="menu"]')
    page.wait_for_timeout(1600)
    print('MENU tab:', page.evaluate("""() => ({on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
      days: document.querySelectorAll('#adminMenu .mday').length, menuShown: !document.querySelector('#adminMenu').hidden,
      dispatchShown: !document.querySelector('#adminDispatch').hidden})"""))

    # 노선별 운행시간표
    page.click('#adminHomeBtn')
    page.wait_for_timeout(400)
    page.click('#adminHome [data-asub="routes"]')
    page.wait_for_timeout(1800)
    rt = page.evaluate("""() => ({routes: [...document.querySelectorAll('#adminRoutes [data-rtroute]')].map(b=>b.textContent.trim()),
      days: [...document.querySelectorAll('#adminRoutes [data-rtday]')].map(b=>b.textContent.trim()),
      date: (document.querySelector('#rtDate')||{}).value,
      rows: document.querySelectorAll('#adminRoutes .rttable tbody tr').length,
      cols: document.querySelectorAll('#adminRoutes .rttable thead th').length,
      boundary: document.querySelectorAll('#adminRoutes .rttable .rtpfirst').length,
      title: (document.querySelector('#adminRoutes .adhead')||{}).textContent})""")
    print('ROUTES:', json.dumps(rt, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-timetable-390.png'))
    print('saved', os.path.join(OUT, 'admin-timetable-390.png'))

    # 다른 탭 정상 + 잠금
    page.get_by_role('button', name='🚌 내 배차').click()
    page.wait_for_timeout(800)
    print('mine rows:', page.evaluate("() => document.querySelectorAll('#mine .card, #mine .mcard, #mine .daycard').length"))
    print('LEAK:', page.evaluate("() => document.body.innerText.includes('개인일정') || document.body.innerText.includes('구글 캘린더')"))
    print('BAD RESPONSES:', bad)
    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:8]:
        print('  !', e)
    b.close()
