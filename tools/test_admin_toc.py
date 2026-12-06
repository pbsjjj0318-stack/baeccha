"""관리 탭 목차(월배차·운행시간표·식단표·개인일정) 로컬 검증 + 390px 스크린샷.

사용: python3 tools/test_admin_toc.py <base_url> <out_dir>
"""
import sys, os, json
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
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
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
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
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(600)

    toc = page.eval_on_selector_all('#adminHome [data-asub]', 'els => els.map(e => e.dataset.asub)')
    print('TOC:', toc)
    print('backBtn hidden on home:', page.eval_on_selector('#adminHomeBtn', 'e => e.hidden'))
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
    page.set_input_files('#mFile', '/workspace/downloads/baeccha/drive/Screenshot_20261207_035245_Naver_Cafe.jpg')
    page.wait_for_timeout(1500)
    up = page.evaluate("""() => { const m = JSON.parse(localStorage.getItem('dj_monthly_imgs_v1') || '{}');
      const i = document.querySelector('#mImg');
      return {routes: Object.keys(m), len: (m['189-1']||'').length, srcHead: i.getAttribute('src').slice(0,30),
              nw: i.naturalWidth, badge: !!document.querySelector('#adminMonthly .mbadge'),
              resetBtn: !!document.querySelector('#adminMonthly [data-mreset]')}; }""")
    print('UPLOAD:', json.dumps(up, ensure_ascii=False))
    shot(page, 'admin-toc-2c-monthly-custom-390.png')
    page.click('#adminMonthly [data-mreset]')
    page.wait_for_timeout(800)
    print('after reset:', page.evaluate("() => [localStorage.getItem('dj_monthly_imgs_v1'), document.querySelector('#mImg').getAttribute('src')]"))

    # 2) 운행시간표 · 배차 수정
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="timetable"]')
    page.wait_for_timeout(1500)
    tt = page.evaluate("""() => ({date: (document.querySelector('#adDate')||{}).value,
      rows: document.querySelectorAll('#adminDispatch .adrow').length,
      route: (document.querySelector('#adminDispatch .adroutes .chip.on')||{}).textContent,
      head: (document.querySelector('#adminDispatch .adhead')||{}).textContent})""")
    print('TIMETABLE:', json.dumps(tt, ensure_ascii=False))
    shot(page, 'admin-toc-3-timetable-390.png')
    # 수정 버튼 한 번 열어 확인
    page.locator('#adminDispatch [data-aedit]').first.click()
    page.wait_for_timeout(400)
    print('edit opened:', page.locator('#adminDispatch .adrow.editing').count())
    shot(page, 'admin-toc-3b-timetable-edit-390.png')
    page.locator('#adminDispatch [data-acancel]').first.click()

    # 3) 식단표 수정
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="menu"]')
    page.wait_for_timeout(1500)
    mn = page.evaluate("""() => ({days: document.querySelectorAll('#adminMenu .mday').length,
      week: (document.querySelector('#adminMenu .chips .chip.on')||{}).textContent})""")
    print('MENU:', json.dumps(mn, ensure_ascii=False))
    shot(page, 'admin-toc-4-menu-390.png')

    # 4) 개인일정
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="personal"]')
    page.wait_for_timeout(700)
    shot(page, 'admin-toc-5-personal-390.png')
    print('personal empty days:', page.eval_on_selector('#adminPersonal .adhead', 'e => e.textContent'))

    # 추가
    page.fill('#pTitle', '테스트 일정')
    page.fill('#pMemo', '확인용 메모')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(600)
    pev = page.evaluate("() => JSON.parse(localStorage.getItem('dj_personal_events_v1') || '{}')")
    print('AFTER ADD:', json.dumps(pev, ensure_ascii=False))
    shot(page, 'admin-toc-5b-personal-added-390.png')

    # 달력 점 표시 확인
    print('cal dots:', page.evaluate("() => document.querySelectorAll('#adminPersonal .cald.has').length"),
          'upcoming:', page.evaluate("() => document.querySelectorAll('#adminPersonal .upev').length"))

    # 수정
    page.click('#adminPersonal [data-pedit]')
    page.wait_for_timeout(300)
    page.fill('#pTitle', '고친 일정')
    page.click('#adminPersonal [data-psave]')
    page.wait_for_timeout(500)
    print('AFTER EDIT:', page.evaluate("() => JSON.parse(localStorage.getItem('dj_personal_events_v1') || '{}')"))

    # 삭제
    page.click('#adminPersonal [data-pdel]')
    page.wait_for_timeout(300)
    shot(page, 'admin-toc-5c-personal-delete-ask-390.png')
    page.click('#adminPersonal [data-pdelok]')
    page.wait_for_timeout(500)
    print('AFTER DELETE:', page.evaluate("() => localStorage.getItem('dj_personal_events_v1')"))

    # 일반 화면에 새지 않는지
    page.get_by_role('button', name='🚌 내 배차').click()
    page.wait_for_timeout(800)
    leak = page.evaluate("() => document.body.innerText.includes('고친 일정') || document.body.innerText.includes('개인일정')")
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
