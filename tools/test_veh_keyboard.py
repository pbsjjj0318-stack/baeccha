"""차량 번호 검색 — 소프트 키보드가 올라온 상태(390×430) 로컬 검증.

사용:
  LD_LIBRARY_PATH=... python3 tools/test_veh_keyboard.py <URL> [스크린샷 폴더]
"""
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha-vcls'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
fails = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        fails.append(msg)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('window.__dj && window.__dj.state.booted === true', timeout=15000)
    meta = page.evaluate("() => document.querySelector('meta[name=viewport]').content")
    check('interactive-widget=resizes-content' in meta, 'viewport meta 에 interactive-widget=resizes-content')

    page.evaluate("() => window.__dj.setTab('lookup')")
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-18', 'route': '115-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(250)
    page.evaluate("() => { window.__noReload = 'keep'; }")

    # 입력칸을 실제로 눌러 포커스하고 숫자 키보드처럼 입력
    vin = page.locator('#vehSearch')
    vin.click()
    page.keyboard.type('70', delay=60)
    page.wait_for_timeout(500)

    def info():
        return page.evaluate("""() => {
          const vin = document.querySelector('#vehSearch');
          const field = document.querySelector('#viewLookup .vehfield');
          const tab = document.querySelector('.tabbar');
          const rows = [...document.querySelectorAll('#rows .row')];
          const fr = field.getBoundingClientRect();
          const vr = vin.getBoundingClientRect();
          const visible = rows.filter(r => { const b = r.getBoundingClientRect(); return b.top >= fr.bottom - 1 && b.top < window.innerHeight - 40; });
          const first = rows.length ? rows[0].getBoundingClientRect() : null;
          const last = rows.length ? rows[rows.length-1].getBoundingClientRect() : null;
          const tr = tab ? tab.getBoundingClientRect() : null;
          return { active: document.activeElement === vin, val: vin.value,
                   kbopen: document.body.classList.contains('kbopen'),
                   searching: document.body.classList.contains('vehsearching'),
                   tabHidden: getComputedStyle(tab).display === 'none',
                   tabTop: tr ? tr.top : null,
                   fieldTop: fr.top, fieldBottom: fr.bottom, fieldPos: getComputedStyle(field).position,
                   vinTop: vr.top, vinBottom: vr.bottom,
                   rows: rows.length, visibleRows: visible.length,
                   firstTop: first ? first.top : null, firstBottom: first ? first.bottom : null,
                   lastTop: last ? last.top : null, lastBottom: last ? last.bottom : null,
                   scrollY: window.scrollY, vh: window.innerHeight,
                   docH: document.documentElement.scrollHeight,
                   overX: document.documentElement.scrollWidth - window.innerWidth,
                   kept: window.__noReload === 'keep' };
        }""")

    # ---------- 1) 390×844 (키보드 없음) ----------
    s = info()
    check(s['active'] and s['val'] == '70', '844: 입력칸 포커스 유지·값 70 (%s)' % (s['val'],))
    check(s['rows'] > 1, '844: 검색 결과 %d건' % s['rows'])
    check(s['searching'] and s['fieldPos'] == 'sticky', '844: 검색 중 입력칸 상단 고정(sticky)')
    check(s['visibleRows'] >= 1, '844: 보이는 결과 카드 %d건' % s['visibleRows'])
    check(s['overX'] <= 0, '844: 가로 넘침 없음 (%s)' % s['overX'])
    page.screenshot(path=os.path.join(OUT, 'search_70_390x844.png'))
    # 아래 끝까지 스크롤
    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(350)
    s = info()
    check(s['lastBottom'] <= (s['tabTop'] if not s['tabHidden'] else s['vh']) + 1,
          '844: 끝까지 스크롤하면 마지막 결과가 탭바 위에 보임 (마지막 아래 %.1f / 탭바 위 %.1f)' % (s['lastBottom'], s['tabTop']))
    check(s['vinTop'] >= -1 and s['vinBottom'] <= s['vh'], '844: 스크롤해도 입력칸 화면 위에 남음 (%.1f~%.1f)' % (s['vinTop'], s['vinBottom']))
    page.screenshot(path=os.path.join(OUT, 'search_70_390x844_bottom.png'))
    page.evaluate("() => window.scrollTo(0, 0)")
    page.wait_for_timeout(200)

    # ---------- 2) 키보드 올라온 상태 390×430 ----------
    page.set_viewport_size({'width': 390, 'height': 430})
    page.wait_for_timeout(500)
    s = info()
    check(s['kbopen'] and s['tabHidden'], '430: 키보드 감지 → 탭바 숨김 (kbopen=%s tabHidden=%s)' % (s['kbopen'], s['tabHidden']))
    check(s['active'] and s['val'] == '70', '430: 입력칸 포커스 유지·값 70')
    check(s['vinTop'] >= -1 and s['vinBottom'] <= 430, '430: 입력칸이 키보드 위에 보임 (%.1f~%.1f)' % (s['vinTop'], s['vinBottom']))
    check(s['visibleRows'] >= 1, '430: 키보드 위에 결과 카드 %d건 보임 (전체 %d건)' % (s['visibleRows'], s['rows']))
    check(s['fieldTop'] >= -1, '430: 검색칸이 화면 위에 고정 (top %.1f)' % s['fieldTop'])
    check(s['overX'] <= 0, '430: 가로 넘침 없음 (%s)' % s['overX'])
    page.screenshot(path=os.path.join(OUT, 'search_70_390x430_keyboard.png'))

    # 결과 목록 끝까지 스크롤
    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(400)
    s = info()
    check(s['lastBottom'] <= 430 + 1, '430: 끝까지 스크롤하면 마지막 결과(아래 %.1f)가 키보드 위에 보임' % s['lastBottom'])
    check(s['lastTop'] >= s['fieldBottom'] - 1, '430: 마지막 결과 머리줄이 고정된 입력칸 아래에 그대로 보임 (카드 위 %.1f / 입력칸 아래 %.1f)' % (s['lastTop'], s['fieldBottom']))
    check(s['lastBottom'] > 430 - 110, '430: 마지막 결과가 화면 아래쪽까지 내려옴 (%.1f)' % s['lastBottom'])
    check(s['vinTop'] >= -1 and s['vinBottom'] <= 430, '430: 스크롤 중에도 입력칸이 화면 위에 남음 (%.1f~%.1f)' % (s['vinTop'], s['vinBottom']))
    page.screenshot(path=os.path.join(OUT, 'search_70_390x430_keyboard_bottom.png'))

    # ⌫ 로 지우고 다시 입력 — 포커스 유지, 새로고침 없음
    page.locator('#vehSearch').focus()
    page.keyboard.press('Backspace')
    page.keyboard.press('Backspace')
    page.wait_for_timeout(300)
    s = info()
    check(s['active'] and s['val'] == '' and not s['searching'], '430: ⌫ 두 번 → 빈 검색어·일반 조회 복귀·포커스 유지')
    page.keyboard.type('70', delay=80)
    page.wait_for_timeout(500)
    s = info()
    check(s['active'] and s['val'] == '70' and s['rows'] >= 1, '430: 다시 입력 70 → 결과 %d건·포커스 유지' % s['rows'])
    check(s['visibleRows'] >= 1, '430: 다시 입력한 결과도 키보드 위에 보임')
    check(s['kept'], '430: 입력 중 새로고침 없음')
    page.screenshot(path=os.path.join(OUT, 'search_70_390x430_keyboard.png'))

    # 결과 카드를 눌러도 화면이 넘어가지 않음 (읽기 전용 카드)
    page.locator('#rows .row').first.click()
    page.wait_for_timeout(600)
    stayed = page.evaluate("""() => ({ find: window.__dj.state.lookup.find, route: window.__dj.state.lookup.route,
      vres: document.querySelectorAll('#rows .vres').length, rows: document.querySelectorAll('#rows .row').length,
      searching: document.body.classList.contains('vehsearching'), tab: window.__dj.state.tab,
      active: document.activeElement && document.activeElement.id })""")
    check(stayed['find'] == '70' and stayed['vres'] == 2 and stayed['searching'] and stayed['tab'] == 'lookup',
          '430: 결과 카드를 눌러도 화면 유지·검색어 70 남음 (%s)' % stayed)
    page.screenshot(path=os.path.join(OUT, 'search_70_390x430_card_tap.png'))

    # ---------- 3) 키보드 내려간 상태로 복귀 ----------
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(400)
    st = page.evaluate("""() => ({ kbopen: document.body.classList.contains('kbopen'),
      tabShown: getComputedStyle(document.querySelector('.tabbar')).display !== 'none' })""")
    check((not st['kbopen']) and st['tabShown'], '844 복귀: 키보드 닫힘 감지 해제·탭바 다시 보임')

    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])
    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
