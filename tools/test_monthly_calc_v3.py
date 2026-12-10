"""[지난 기준 — v4로 대체됨] 월배차 계산기 v3 — 대무(다른 차량 근무) 반영·기사별 일수·기사 전환 검증 (390x844).

사용: python3 tools/test_monthly_calc_v3.py [base_url] [out_dir]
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
            "() => { const b=document.querySelector('#adminMonthly .mcalcbox');"
            " return !!(b && (b.querySelector('.mdrvrow') || b.innerText.indexOf('찾지 못했습니다') >= 0)); }",
            timeout=10000)
        page.wait_for_timeout(500)
        return read()

    def read():
        return page.evaluate("""() => {
          const box=document.querySelector('#adminMonthly .mcalcbox');
          return {on:[...box.querySelectorAll('.mstartseg button')].filter(b=>b.classList.contains('on')).map(b=>b.textContent)[0],
            sums:[...box.querySelectorAll('.msumbox')].map(e=>e.innerText.replace(/\\n/g,' ')),
            drv:[...box.querySelectorAll('.mdrvrow')].map(e=>e.innerText.replace(/\\n/g,' ')),
            sel:(box.querySelector('.mdrvrow.on')||{textContent:''}).innerText.split('\\n')[0],
            notes:[...box.querySelectorAll('.mcalnote')].map(e=>e.innerText),
            days:[...box.querySelectorAll('.mcd')].map(e=>e.innerText.replace(/\\n/g,''))};
        }""")

    def switch(name):
        page.evaluate("(n)=>{const b=document.querySelector('#adminMonthly .mdrvrow[data-mfocus=\"'+n+'\"]'); if(b) b.click();}", name)
        page.wait_for_timeout(250)
        return read()

    # ── 189-1 64번 박병수 (본인) — 12/6 대무(770번 오전)
    r = pick('189-1', '64')
    print('189-1/64 기본:', json.dumps({k: r[k] for k in ('on', 'sums', 'drv', 'notes')}, ensure_ascii=False))
    ck('64번 기본 선택 = 본인 박병수', r['sel'].startswith('박병수'), r['sel'])
    ck('64번 총 근무 23일', r['sums'][0].startswith('23'), r['sums'])
    ck('64번 오전 12·오후 11', r['sums'][1].startswith('12') and r['sums'][2].startswith('11'), r['sums'])
    ck('64번 휴무 8일', r['sums'][3].startswith('8'), r['sums'])
    ck('64번 12/1~11 실제 기록', r['days'][:11] == ['1P', '2휴', '3A', '4A', '5휴', '6A', '7P', '8P', '9P', '10휴', '11A'], r['days'][:11])
    ck('64번 12/1 오후(P) 시작', '오후(P)' in r['on'], r['on'])
    ck('박병수 줄 총 근무 23일', any('박병수' in x and '총 근무 23일' in x for x in r['drv']), r['drv'])
    ck('강민구 줄 총 근무 23일', any('강민구' in x and '총 근무 23일' in x for x in r['drv']), r['drv'])
    ck('안내: 12/6(770번 오전)', any('12/6(770번 오전)' in x for x in r['notes']), r['notes'])
    ck('안내: 12/5 실제로 쉰 날', any('실제 표에서 쉰 날: 12/5' in x for x in r['notes']), r['notes'])
    ck('달력 근무일수 23', len([d for d in r['days'] if not d.endswith('휴')]) == 23)

    page.evaluate("() => { const b=document.querySelector('#adminMonthly .mcalcbox'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - 80); }")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v3-390.png'))
    print('saved', os.path.join(OUT, 'admin-monthly-calc-v3-390.png'))

    # ── 같은 차량 강민구로 전환 — 12/6 휴무·12/10 오후 근무
    k = switch('강민구')
    print('189-1/64 강민구:', json.dumps({x: k[x] for x in ('on', 'sums', 'notes')}, ensure_ascii=False))
    ck('전환 후 선택 = 강민구', k['sel'].startswith('강민구'), k['sel'])
    ck('강민구 총 근무 23일', k['sums'][0].startswith('23'), k['sums'])
    ck('강민구 오전 11·오후 12', k['sums'][1].startswith('11') and k['sums'][2].startswith('12'), k['sums'])
    ck('강민구 휴무 8일', k['sums'][3].startswith('8'), k['sums'])
    ck('강민구 12/1~11 실제 기록', k['days'][:11] == ['1A', '2휴', '3P', '4P', '5휴', '6휴', '7A', '8A', '9A', '10P', '11P'], k['days'][:11])
    ck('강민구 12/1 오전(A) 시작', '오전(A)' in k['on'], k['on'])
    ck('강민구 안내: 12/10(오후)', any('12/10(오후)' in x for x in k['notes']), k['notes'])

    # 차량을 바꾸면 기사 선택이 초기화된다
    r2 = pick('189-1', '85')
    ck('차량 변경 시 선택 초기화', r2['sel'].startswith('김은태'), r2['sel'])
    ck('85번 김은태 12/5(1863번 오전) 대무', any('12/5(1863번 오전)' in x for x in r2['notes']), r2['notes'])

    # ── 189 23번 정장현 (대무·휴무 차이 큰 차량)
    r3 = pick('189', '23')
    j = switch('정장현')
    print('189/23 정장현:', json.dumps({x: j[x] for x in ('sums', 'notes')}, ensure_ascii=False))
    ck('23번 정장현 총 근무 23일', j['sums'][0].startswith('23'), j['sums'])
    ck('23번 정장현 오전 9·오후 14', j['sums'][1].startswith('9') and j['sums'][2].startswith('14'), j['sums'])
    ck('23번 정장현 12/1~11 실제 기록', j['days'][:11] == ['1P', '2P', '3휴', '4A', '5A', '6A', '7P', '8P', '9P', '10휴', '11휴'], j['days'][:11])

    # ── 대무가 없던 차량은 그대로 (회귀)
    r4 = pick('115-1', '94')
    ck('94번 1~11일 실제 표와 일치', r4['days'][:11] == ['1A', '2A', '3A', '4A', '5휴', '6P', '7P', '8휴', '9휴', '10휴', '11A'], r4['days'][:11])

    page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v3-full-390.png'))

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:8]:
        print('  !', e)
    ck('콘솔 오류 0건', len(errors) == 0)
    b.close()

print('\nRESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ' → ' + ', '.join(fails)))
