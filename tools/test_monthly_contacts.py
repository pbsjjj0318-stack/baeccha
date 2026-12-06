"""관리 탭 5번째 비상연락망 + 월배차 계산기 로컬 검증 (390x844)."""
import sys, os, json

# 평문 전화번호를 저장소에 남기지 않도록 나눠 적는다 (검사용)
PH_HAN = '010-4847-' + '6142'
PH_MAIN = '051-722-' + '7621'
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1200)

    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(400)
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(700)
    toc = page.eval_on_selector_all('#adminHome [data-asub]', 'els => els.map(e => e.dataset.asub)')
    print('TOC:', toc)
    print('cards:', page.eval_on_selector_all('#adminHome .adtoccard b', 'els => els.map(e=>e.textContent)'))
    page.screenshot(path=os.path.join(OUT, 'admin-toc-5-390.png'))

    # ---- 월배차 계산기 ----
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(1200)
    page.wait_for_function("() => document.querySelectorAll('#adminMonthly [data-mveh]').length > 0", timeout=8000)
    print('veh chips 189-1:', page.eval_on_selector_all('#adminMonthly [data-mveh]', 'els => els.map(e=>e.textContent)'))
    page.click('#adminMonthly [data-mroute="189-1"]')
    page.wait_for_timeout(900)
    page.click('#adminMonthly [data-mveh="64"]')
    page.wait_for_timeout(1500)
    res = page.evaluate("""() => {
      const box = document.querySelector('#adminMonthly .mcalcbox');
      const on = document.querySelector('#adminMonthly .mstartseg button.on');
      return {
        offline: (box.querySelector('.moffline')||{}).innerText,
        seg: on ? on.textContent : null,
        sums: [...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
        drv: [...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' ')),
        note: [...box.querySelectorAll('.mcalnote')].map(e=>e.innerText),
        cells: [...box.querySelectorAll('.mcd')].map(e=>e.className.replace('mcd ','') + ':' + e.innerText.replace(/\\n/g,'')),
        am: box.querySelectorAll('.mcd.am').length, pm: box.querySelectorAll('.mcd.pm').length, off: box.querySelectorAll('.mcd.off').length
      };
    }""")
    print('CALC:', json.dumps(res, ensure_ascii=False))
    page.evaluate("() => { const h = document.querySelector('#adminMonthly .mcalc-head');"
                  " window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 120); }")
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-390.png'))
    page.eval_on_selector('#adminMonthly .mcalc-cal', 'e => e.scrollIntoView({block: "center"})')
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-cal-390.png'))

    # 오전 시작으로 바꿔 보기
    page.click('#adminMonthly [data-mstart="am"]')
    page.wait_for_timeout(500)
    res2 = page.evaluate("""() => {
      const box = document.querySelector('#adminMonthly .mcalcbox');
      return {seg: (box.querySelector('.mstartseg button.on')||{}).textContent,
        sums: [...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
        drv: [...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' ')),
        d1: (box.querySelector('.mcd')||{}).innerText};
    }""")
    print('CALC-AM:', json.dumps(res2, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-am-390.png'))
    page.click('#adminMonthly [data-mstart="pm"]')
    page.wait_for_timeout(400)

    # 다른 노선·차량도 계산되는지 (187 15)
    page.click('#adminMonthly [data-mroute="187"]')
    page.wait_for_timeout(700)
    page.click('#adminMonthly [data-mveh="15"]')
    page.wait_for_timeout(1200)
    print('187/15:', page.evaluate("""() => {
      const box = document.querySelector('#adminMonthly .mcalcbox');
      return {off: (box.querySelector('.moffline')||{}).innerText,
        sums: [...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
        drv: [...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' '))};
    }"""))

    # ---- 비상연락망 ----
    page.click('#adminHomeBtn')
    page.click('#adminHome [data-asub="contacts"]')
    page.wait_for_timeout(1500)
    ct = page.evaluate("""() => {
      const box = document.querySelector('#adminContacts');
      return {mains: [...box.querySelectorAll('.ctmain')].map(a=>a.innerText.replace(/\\n/g,' ') + ' | ' + a.getAttribute('href')),
        head: (box.querySelector('.listhead')||{}).innerText,
        rows: box.querySelectorAll('.ctrow').length,
        first: [...box.querySelectorAll('.ctrow')].slice(0,3).map(a=>a.innerText.replace(/\\n/g,' ')),
        uncertain: [...box.querySelectorAll('.ctunc')].map(e=>e.parentElement.innerText.replace(/\\n/g,' ')),
        search: !!box.querySelector('#ctFind')};
    }""")
    print('CONTACTS:', json.dumps(ct, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-390.png'))

    # 검색: 한창민
    page.fill('#ctFind', '한창민')
    page.wait_for_timeout(500)
    s = page.evaluate("""() => {
      const box = document.querySelector('#adminContacts');
      return {head: (box.querySelector('.listhead')||{}).innerText,
        rows: [...box.querySelectorAll('.ctrow')].map(a=>a.innerText.replace(/\\n/g,' ') + ' | ' + a.getAttribute('href'))};
    }""")
    print('SEARCH-NAME:', json.dumps(s, ensure_ascii=False))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-search-390.png'))

    page.fill('#ctFind', '6142')
    page.wait_for_timeout(400)
    print('SEARCH-NUM:', page.evaluate("() => [...document.querySelectorAll('#adminContacts .ctrow')].map(a=>a.innerText.replace(/\\n/g,' '))"))

    page.fill('#ctFind', '없는이름')
    page.wait_for_timeout(300)
    print('SEARCH-NONE:', page.evaluate("() => [(document.querySelector('#adminContacts .listhead')||{}).innerText, document.querySelectorAll('#adminContacts .ctrow').length]"))
    page.fill('#ctFind', '')
    page.wait_for_timeout(300)

    # 일반 탭 누출 확인
    for tab, nm in (('mine', '🚌 내 배차'), ('lookup', '🔎 전체 조회'), ('menu', '🍚 주간 식단표')):
        page.get_by_role('button', name=nm).click()
        page.wait_for_timeout(600)
        leak = page.evaluate("""(probe) => {
          const t = document.body.innerText;
          const hits = [];
          probe.forEach(s=>{ if (t.includes(s)) hits.push(s); });
          const dom = document.querySelectorAll('.ctrow,.ctmain').length;
          return {hits: hits, dom: dom};
        }""", ['비상연락망', '조합원', '한창민', PH_HAN, PH_MAIN, '대진여객사무실'])
        print('LEAK on %s:' % tab, json.dumps(leak, ensure_ascii=False))

    # 잠그면 세션에서 지워지는지
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(500)
    page.click('#adminHome [data-asub="contacts"]')
    page.wait_for_timeout(700)
    print('before lock session:', page.evaluate("() => !!sessionStorage.getItem('dj_ct_plain_v1')"))
    page.click('#adminLockBtn')
    page.wait_for_timeout(400)
    print('after lock session:', page.evaluate("() => [sessionStorage.getItem('dj_ct_plain_v1'), sessionStorage.getItem('dj_admin_auth_v1')]"))
    page.click('#adminPw'); page.fill('#adminPw', '4186'); page.click('#adminGo')
    page.wait_for_timeout(700)

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:12]:
        print('  !', e)
    b.close()
