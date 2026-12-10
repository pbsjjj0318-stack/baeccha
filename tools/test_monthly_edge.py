"""월배차 계산기 예외·비밀번호 재확인 경로 점검 (로컬)."""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1000)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.fill('#adminPw', admin_pw()); page.click('#adminGo')
    page.wait_for_timeout(600)
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(1200)
    page.click('#adminMonthly [data-mroute="189-1"]')
    page.wait_for_timeout(800)

    # 12/1이 휴무인 차량 (189-1 81)
    page.click('#adminMonthly [data-mveh="81"]')
    page.wait_for_timeout(1300)
    print('189-1/81:', page.evaluate("""() => {
      const box = document.querySelector('#adminMonthly .mcalcbox');
      return {off: box.querySelector('.moffline').innerText,
              seg: [...box.querySelectorAll('.mstartseg button')].map(e=>e.textContent + (e.classList.contains('on')?'(선택)':'')),
              sums: [...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
              drv: [...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' ')),
              notes: [...box.querySelectorAll('.mcalnote')].map(e=>e.innerText),
              d1: box.querySelector('.mcd').innerText.replace(/\\n/g,' '),
              d2: [...box.querySelectorAll('.mcd')][1].innerText.replace(/\\n/g,' ')};
    }"""))

    # 115-1 (20대) / 129-1 (23대) 칩 배치
    for rt in ('115-1', '129-1', '189'):
        page.click('#adminMonthly [data-mroute="%s"]' % rt)
        page.wait_for_timeout(600)
        print(rt, page.evaluate("() => document.querySelectorAll('#adminMonthly [data-mveh]').length"),
              page.evaluate("() => document.querySelectorAll('#adminMonthly .vchips .chip').length"))
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-chips-115-1-390.png'))

    # 목록에 없는 차량 번호는 선택이 풀려 있어야 한다 (노선을 바꿔도 이전 선택이 남지 않음)
    page.click('#adminMonthly [data-mroute="115-1"]')
    page.wait_for_timeout(400)
    print('115-1 selected after route switch:',
          page.evaluate("() => (document.querySelector('#adminMonthly .vchips .chip.on')||{}).textContent || null"))

    # 비상연락망: 원본(contacts.enc.json)을 내린 뒤에는 목록 대신 안내 문구만, 콘솔 오류 없이
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="contacts"]')
    page.wait_for_timeout(1200)
    print('contacts panel:', page.evaluate("() => (document.querySelector('#adminContacts .emptybox')||{}).innerText || null"))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-removed-390.png'))
    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:8]:
        print('  !', e)
    b.close()
