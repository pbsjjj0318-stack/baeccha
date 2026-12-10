"""월배차 계산기 v2 — 총 근무일수·11월 말일 기준 시작 교대 검증 (390x844).

※ v3(tools/test_monthly_calc_v3.py)로 대체됨. 대무(다른 차량 근무)를 반영하기 전 기준의
   숫자(64번 22/11/11/9)를 기대값으로 두고 있어 지금 앱에서는 실패한다. 기록용으로만 남긴다.
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors, fails = [], []


def ck(name, cond, extra=''):
    print(('  OK  ' if cond else '  FAIL') + ' ' + name + (('  ' + str(extra)) if extra else ''))
    if not cond:
        fails.append(name)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(900)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(700)
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(1500)
    page.wait_for_selector('#adminMonthly [data-mveh]', timeout=10000)

    def pick(route, no):
        page.click('#adminMonthly [data-mroute="%s"]' % route)
        page.wait_for_selector('#adminMonthly [data-mveh="%s"]' % no, timeout=10000)
        page.click('#adminMonthly [data-mveh="%s"]' % no)
        page.wait_for_function(
            "() => { const b=document.querySelector('#adminMonthly .mcalcbox .mstartseg button.on');"
            " return !!b; }", timeout=10000)
        page.wait_for_timeout(900)
        return page.evaluate("""() => {
          const box=document.querySelector('#adminMonthly .mcalcbox');
          return {on:[...box.querySelectorAll('.mstartseg button')].filter(b=>b.classList.contains('on')).map(b=>b.textContent)[0],
            sums:[...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
            drv:[...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' ')),
            notes:[...box.querySelectorAll('.mcalnote')].map(e=>e.innerText),
            days:[...box.querySelectorAll('.mcd')].map(e=>e.innerText.replace(/\\n/g,''))};
        }""")

    r = pick('189-1', '64')
    print('189-1/64:', json.dumps({k: r[k] for k in ('on', 'sums', 'drv', 'notes')}, ensure_ascii=False))
    ck('64번 12/1 오후(P) 시작', '오후(P)' in r['on'] and '12/1' in r['on'], r['on'])
    ck('64번 총 근무(실제표 기준)', r['sums'][0].startswith('22'), r['sums'])
    ck('64번 오전11·오후11', r['sums'][1].startswith('11') and r['sums'][2].startswith('11'), r['sums'])
    ck('64번 휴무 9일', r['sums'][3].startswith('9'), r['sums'])
    ck('기사별 줄에 총 근무 22일', all('총 근무 22일' in x for x in r['drv']), r['drv'])
    ck('실제 배차표 대조 안내', any('12월 1~11일은 카페 실제 배차표와 대조' in x for x in r['notes']), r['notes'])
    ck('64번 12/1 오후·12/2 휴무·12/3 오전', r['days'][:3] == ['1P', '2휴', '3A'], r['days'][:3])
    total_days = len([d for d in r['days'] if not d.endswith('휴')])
    ck('달력 근무일수 = 22', total_days == 22, total_days)

    page.evaluate("() => { const b=document.querySelector('#adminMonthly .mcalcbox'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - 80); }")
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v2-390.png'))

    r81 = pick('189-1', '81')
    print('189-1/81:', json.dumps({k: r81[k] for k in ('on', 'notes')}, ensure_ascii=False))
    ck('81번 12/1 휴무 → 첫 근무일 12/2 시작', '12/2' in r81['on'], r81['on'])
    ck('81번도 실제 배차표 대조 안내', any('실제 배차표와 대조' in x for x in r81['notes']), r81['notes'])

    r35 = pick('129-1', '35')
    print('129-1/35:', json.dumps({k: r35[k] for k in ('on', 'notes')}, ensure_ascii=False))
    ck('35번도 실제 배차표 대조 안내', any('실제 배차표와 대조' in x for x in r35['notes']), r35['notes'])

    r94 = pick('115-1', '94')
    first11 = [d for d in r94['days'][:11]]
    print('115-1/94 1~11:', first11)
    ck('94번 1~11일 실제 표와 일치', first11 == ['1A', '2A', '3A', '4A', '5휴', '6P', '7P', '8휴', '9휴', '10휴', '11A'], first11)

    page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v2-full-390.png'))

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:8]:
        print('  !', e)
    ck('콘솔 오류 0건', len(errors) == 0)
    b.close()

print('\nRESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ' → ' + ', '.join(fails)))
