"""관리 탭 목차(월배차·배차 및 식단표 수정·비상연락망) 로컬 검증 + 390px 스크린샷.

사용: python3 tools/test_admin_toc.py <base_url> <out_dir>
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

os.makedirs(OUT, exist_ok=True)
errors = []
logs = []


def shot(page, name):
    p = os.path.join(OUT, name)
    page.screenshot(path=p, full_page=False)
    print('saved', p)
    return p


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul',
                        user_agent='Mozilla/5.0 (Linux; Android 14, SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: (errors.append(m.text) if m.type == 'error' else logs.append(m.text)))
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1500)

    # 관리 탭 → 잠금 해제
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(500)
    shot(page, 'admin-toc-1-lock-390.png')
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(600)

    toc = page.eval_on_selector_all('#adminHome [data-asub]', 'els => els.map(e => e.dataset.asub)')
    names = page.eval_on_selector_all('#adminHome .adtocmain b', 'els => els.map(e => e.textContent)')
    print('TOC:', toc, names)
    print('TOC count 4:', len(toc) == 4 and toc == ['monthly', 'edit', 'routes', 'contacts'])
    print('personal card gone:', page.evaluate("() => !document.querySelector('#adminHome [data-asub=\"personal\"]') && !document.querySelector('#adminPersonal')"))
    print('note text:', page.eval_on_selector('#adminHome .adtocnote', 'e => e.textContent'))
    print('backBtn hidden on home:', page.eval_on_selector('#adminHomeBtn', 'e => e.hidden'))
    shot(page, 'admin-home-v3-390.png')
    shot(page, 'admin-toc-390.png')

    # 1) 월배차
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(1200)
    page.wait_for_function("() => { const i = document.querySelector('#mImg'); return i && i.complete; }")
    info = page.evaluate("""() => {
      const im = document.querySelector('#mImg');
      const w = document.querySelector('#mWrap');
      return {src: im.getAttribute('src'), nw: im.naturalWidth, nh: im.naturalHeight,
              shownW: Math.round(im.getBoundingClientRect().width), wrapW: Math.round(w.getBoundingClientRect().width),
              scrollW: Math.round(w.scrollWidth), backVisible: !document.querySelector('#adminHomeBtn').hidden};
    }""")
    print('MONTHLY:', json.dumps(info, ensure_ascii=False))
    shot(page, 'admin-toc-2-monthly-390.png')

    # 189-1 로 바꿔 보기
    page.click('#adminMonthly [data-mroute="189-1"]')
    page.wait_for_timeout(900)
    print('189-1 src:', page.eval_on_selector('#mImg', 'e => e.getAttribute("src")'),
          'nw', page.eval_on_selector('#mImg', 'e => e.naturalWidth'))
    page.click('#adminMonthly [data-mzoom]')
    page.wait_for_timeout(500)
    z = page.evaluate("""() => { const w = document.querySelector('#mWrap');
      return {scrollW: Math.round(w.scrollWidth), clientW: Math.round(w.clientWidth),
              scrollH: Math.round(w.scrollHeight), clientH: Math.round(w.clientHeight),
              zoomed: w.classList.contains('big')}; }""")
    print('ZOOM:', json.dumps(z, ensure_ascii=False))
    shot(page, 'admin-toc-2b-monthly-big-390.png')
    page.click('#adminMonthly [data-mzoom]')

    # 사진 바꾸기(기기 저장) → 원본 되돌리기
    page.set_input_files('#mFile', os.path.join(ROOT, 'assets', 'monthly', '189.jpg'))
    page.wait_for_timeout(1500)
    up = page.evaluate("""() => { const m = JSON.parse(localStorage.getItem('dj_monthly_imgs_v1') || '{}');
      const i = document.querySelector('#mImg');
      return {routes: Object.keys(m), len: (m['189-1']||'').length, srcHead: i.getAttribute('src').slice(0,30),
              nw: i.naturalWidth, badge: !!document.querySelector('#adminMonthly .mbadge'),
              resetBtn: !!document.querySelector('#adminMonthly [data-mreset]')}; }""")
    print('UPLOAD:', json.dumps(up, ensure_ascii=False))
    page.click('#adminMonthly [data-mreset]')
    page.wait_for_timeout(800)
    print('after reset:', page.evaluate("() => [localStorage.getItem('dj_monthly_imgs_v1'), document.querySelector('#mImg').getAttribute('src')]"))

    # 2) 배차 및 식단표 수정 (한 화면 · 전환 탭)
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="edit"]')
    page.wait_for_timeout(1500)
    seg = page.evaluate("""() => { const s = document.querySelector('#adminEditSeg');
      return {shown: !!s && !document.querySelector('#adminEdit').hidden,
              tabs: [...document.querySelectorAll('#adminEditSeg [data-edittab]')].map(b => b.textContent.trim()),
              on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
              dispatchShown: !document.querySelector('#adminDispatch').hidden,
              menuShown: !document.querySelector('#adminMenu').hidden}; }""")
    print('EDIT SEG:', json.dumps(seg, ensure_ascii=False))
    tt = page.evaluate("""() => ({date: (document.querySelector('#adDate')||{}).value,
      rows: document.querySelectorAll('#adminDispatch .adrow').length,
      route: (document.querySelector('#adminDispatch .adroutes .chip.on')||{}).textContent,
      head: (document.querySelector('#adminDispatch .adhead')||{}).textContent})""")
    print('TIMETABLE:', json.dumps(tt, ensure_ascii=False))
    shot(page, 'admin-edit-merged-390.png')
    shot(page, 'admin-toc-3-timetable-390.png')
    # 수정 버튼 한 번 열어 확인
    page.locator('#adminDispatch [data-aedit]').first.click()
    page.wait_for_timeout(400)
    print('edit opened:', page.locator('#adminDispatch .adrow.editing').count())
    shot(page, 'admin-toc-3b-timetable-edit-390.png')
    # 배차 수정 저장이 통합 화면에서 그대로 되는지
    page.locator('#adminDispatch .adrow.editing [data-trip]').first.fill('05:05')
    page.locator('#adminDispatch .adrow.editing [data-asave]').first.click()
    page.wait_for_timeout(900)
    dsav = page.evaluate("""() => ({msg: (document.querySelector('#adminEdit .adminmsg:not([hidden])')||{}).textContent,
      on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
      dispatchShown: !document.querySelector('#adminDispatch').hidden,
      editShown: !document.querySelector('#adminEdit').hidden,
      firstTrips: (document.querySelector('#adminDispatch .adtrips')||{}).textContent})""")
    print('DISPATCH SAVE:', json.dumps(dsav, ensure_ascii=False))
    if page.locator('#adminDispatch [data-arevert]').count():
        page.locator('#adminDispatch [data-arevert]').first.click()
        page.wait_for_timeout(900)
    print('after dispatch revert:', page.evaluate("() => localStorage.getItem('dj_admin_overrides_v1')"))
    page.locator('#adminDispatch [data-acancel]').first.click() if page.locator('#adminDispatch [data-acancel]').count() else None

    # 전환 탭 → 식단표 수정
    page.click('#adminEditSeg [data-edittab="menu"]')
    page.wait_for_timeout(1500)
    mn = page.evaluate("""() => ({on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
      days: document.querySelectorAll('#adminMenu .mday').length,
      week: (document.querySelector('#adminMenu .chips .chip.on')||{}).textContent,
      dispatchShown: !document.querySelector('#adminDispatch').hidden,
      menuShown: !document.querySelector('#adminMenu').hidden,
      head: (document.querySelector('#adminMenu .adtochead')||{}).textContent})""")
    print('MENU:', json.dumps(mn, ensure_ascii=False))
    shot(page, 'admin-toc-4-menu-390.png')
    # 주를 하나 바꿔 보기
    weeks = page.locator('#adminMenu [data-mweek]')
    if weeks.count() > 1:
        weeks.nth(0).click()
        page.wait_for_timeout(900)
        print('after week switch days:', page.locator('#adminMenu .mday').count())
    # 식단 저장이 통합 화면에서 그대로 되는지 (저장 뒤에도 식단표 탭 유지)
    first = page.locator('#adminMenu .mday').first
    fdate = first.get_attribute('data-date')
    first.locator('[data-mlunch]').fill('테스트메뉴')
    first.locator('[data-msave]').click()
    page.wait_for_timeout(900)
    sav = page.evaluate("""() => ({msg: (document.querySelector('#adminEdit .adminmsg:not([hidden])')||{}).textContent,
      on: (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent,
      menuShown: !document.querySelector('#adminMenu').hidden,
      editShown: !document.querySelector('#adminEdit').hidden,
      days: document.querySelectorAll('#adminMenu .mday').length})""")
    print('MENU SAVE:', json.dumps(sav, ensure_ascii=False), 'date', fdate)
    page.screenshot(path=os.path.join(OUT, 'admin-edit-merged-menu-save-390.png'))
    # 되돌리기
    page.click('#adminMenu [data-mrevert]')
    page.wait_for_timeout(900)
    print('after revert:', page.evaluate("() => localStorage.getItem('dj_admin_menu_v1')"))

    # 다시 배차 수정 탭
    page.click('#adminEditSeg [data-edittab="dispatch"]')
    page.wait_for_timeout(900)
    print('back to dispatch:', page.evaluate("() => [ (document.querySelector('#adminEditSeg .edittab.on')||{}).textContent, !document.querySelector('#adminDispatch').hidden ]"))

    # 3) 노선별 운행시간표
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="routes"]')
    page.wait_for_timeout(1500)
    rt = page.evaluate("""() => { const t = document.querySelector('#adminRoutes .rttable');
      const r = document.querySelector('#adminRoutes .adtochead');
      return {head: r ? r.textContent : null,
              routes: [...document.querySelectorAll('#adminRoutes [data-rtroute]')].map(b => b.textContent.trim()),
              days: [...document.querySelectorAll('#adminRoutes [data-rtday]')].map(b => b.textContent.trim()),
              date: (document.querySelector('#rtDate')||{}).value,
              cols: document.querySelectorAll('#adminRoutes .rttable thead th').length,
              rows: document.querySelectorAll('#adminRoutes .rttable tbody tr').length,
              firstRow: t ? [...t.querySelectorAll('tbody tr:first-child th, tbody tr:first-child td')].map(c => c.textContent.trim()).slice(0,8) : [],
              boundaryCells: document.querySelectorAll('#adminRoutes .rttable .rtpfirst').length,
              title: (document.querySelector('#adminRoutes .adhead')||{}).textContent}; }""")
    print('ROUTES:', json.dumps(rt, ensure_ascii=False))
    shot(page, 'admin-timetable-390.png')
    # 노선·요일 전환
    page.click('#adminRoutes [data-rtroute="189-1"]')
    page.wait_for_timeout(700)
    page.click('#adminRoutes [data-rtday="sat"]')
    page.wait_for_timeout(1200)
    rt2 = page.evaluate("""() => ({route: (document.querySelector('#adminRoutes .rtroutes .chip.on')||{}).textContent,
      day: (document.querySelector('#adminRoutes .rtdaytypes .chip.on')||{}).innerText,
      date: (document.querySelector('#rtDate')||{}).value,
      rows: document.querySelectorAll('#adminRoutes .rttable tbody tr').length,
      title: (document.querySelector('#adminRoutes .adhead')||{}).textContent})""")
    print('ROUTES 189-1 sat:', json.dumps(rt2, ensure_ascii=False))
    shot(page, 'admin-timetable-2-sat-390.png')
    # 날짜 직접 바꾸기
    page.fill('#rtDate', '2026-12-10')
    page.wait_for_timeout(1200)
    print('date change:', page.evaluate("() => [(document.querySelector('#rtDate')||{}).value, (document.querySelector('#adminRoutes .rtdaytypes .chip.on')||{}).innerText, document.querySelectorAll('#adminRoutes .rttable tbody tr').length]"))
    # 가로 스크롤 가능 여부
    print('hscroll:', page.evaluate("() => { const w = document.querySelector('#adminRoutes .rtwrap'); return {scrollW: w.scrollWidth, clientW: w.clientWidth, canScroll: w.scrollWidth > w.clientWidth}; }"))
    page.click('#adminRoutes [data-rtday="week"]')
    page.wait_for_timeout(900)

    # 일반 화면에 새지 않는지
    page.get_by_role('button', name='🚌 내 배차').click()
    page.wait_for_timeout(800)
    leak = page.evaluate("() => document.body.innerText.includes('개인일정') || document.body.innerText.includes('구글 캘린더')")
    print('LEAK on 내 배차:', leak)

    # 관리 탭으로 돌아오면 목차인지
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(600)
    print('re-enter sub:', page.evaluate("() => document.querySelector('#adminHome').hidden ? 'not-home' : 'home'"))
    shot(page, 'admin-toc-6-reenter-390.png')

    # 테스트 흔적 정리
    page.evaluate("() => { localStorage.removeItem('dj_personal_events_v1'); localStorage.removeItem('dj_monthly_imgs_v1'); }")
    print('cleaned:', page.evaluate("() => [localStorage.getItem('dj_personal_events_v1'), localStorage.getItem('dj_monthly_imgs_v1')]"))

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:10]:
        print('  !', e)
    b.close()
