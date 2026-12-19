"""차량 번호 검색 끝자리(접미사) 일치 검증 — JSON 원본과 기계 대조.

사용:
  LD_LIBRARY_PATH=... python3 tools/test_veh_suffix.py <URL> <저장소 루트> [스크린샷 폴더]
"""
import json
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
ROOT = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[3] if len(sys.argv) > 3 else '/workspace/downloads/baeccha-vcls'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
ROUTES = ['115-1', '189-1', '129-1', '189', '187']
os.makedirs(OUT, exist_ok=True)
fails = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        fails.append(msg)


def digits(x):
    return ''.join(ch for ch in str('' if x is None else x) if ch.isdigit())


def expected(ds, q):
    d = json.load(open(os.path.join(ROOT, 'data', ds + '.json'), encoding='utf-8'))
    out = []
    for ri, r in enumerate(d.get('routes', [])):
        for v in r.get('vehicles', []):
            num = digits(v.get('vehicle'))
            if not num:
                continue
            if num != q and not num.endswith(q):
                continue
            out.append({
                'route': r['route'], 'no': v.get('no'), 'veh': str(v.get('vehicle')),
                'exact': 0 if num == q else 1,
                'rorder': ROUTES.index(r['route']) if r['route'] in ROUTES else 90 + ri,
            })
    out.sort(key=lambda x: (x['exact'], x['rorder'], x['no'] or 0))
    return [(x['route'], x['no'], x['veh']) for x in out]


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
    page.evaluate("() => window.__dj.setTab('lookup')")
    page.wait_for_timeout(300)

    dates = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']
    queries = ['85', '70', '278', '1870', '13', '53', '770', '2770', '59', '18']
    total = 0
    for ds in dates:
        for q in queries:
            exp = expected(ds, q)
            page.evaluate("(o) => window.__dj.lookup(o)", {'date': ds, 'route': '115-1', 'shift': 'am', 'find': q})
            page.wait_for_timeout(90)
            got = page.evaluate("""() => [...document.querySelectorAll('#rows .row.vres')].map(r => ({
                route: r.getAttribute('data-route'),
                no: Number(r.getAttribute('data-vno')),
                veh: (() => { const m = r.querySelector('.rowveh').textContent.match(new RegExp('차량[ ]*([0-9()]+)[ ]*번')); return m ? m[1] : null; })()
            }))""")
            got_t = [(g['route'], g['no'], g['veh']) for g in got]
            cnt = page.evaluate("() => document.querySelector('#listHead .cnt') ? document.querySelector('#listHead .cnt').textContent : ''")
            ok = got_t == exp and cnt == '%d대' % len(exp)
            total += len(exp)
            check(ok, '검색 %s ‘%s’ → %s (%d대) %s' % (ds, q, exp, len(exp), '' if ok else ('실제 ' + str(got_t))))
    print('  기계 대조 결과 줄 수 합계:', total)

    # 12/19 ‘85’ — 1853 이 나오면 안 됨
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '85'})
    page.wait_for_timeout(200)
    txt = page.locator('#rows').inner_text()
    check('1853' not in txt, '12/19 ‘85’ 결과에 1853 없음')
    check('‘85’ 검색' in page.locator('#listHead').inner_text(), '12/19 ‘85’ 검색 머리말')
    foot = page.locator('#lookupFoot').inner_text()
    check('번호는 끝자리로 찾습니다 (예: 70 → 70·770·1870)' in foot, '안내 문구 끝자리 규칙 반영: %r' % foot[:40])
    page.screenshot(path=os.path.join(OUT, 'search_85_390.png'))

    # 결과 없음 문구
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '9999'})
    page.wait_for_timeout(200)
    eb = page.locator('#rows').inner_text()
    check('로 끝나는 차량 번호가 없습니다' in eb, '결과 없음 문구 끝자리 규칙 반영: %r' % eb[:40])
    page.screenshot(path=os.path.join(OUT, 'search_9999_empty_390.png'))

    # ‘2770’ → 2770만 (12/19 189-1? 원본대로)
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '2770'})
    page.wait_for_timeout(200)
    print('  12/19 2770 결과:', page.locator('#listHead').inner_text().replace('\n', ' '))

    # 오전/오후 분리·카드 탭 이동 유지 (12/19 ‘85’ 결과 첫 카드)
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '85'})
    page.wait_for_timeout(200)
    n_res = page.locator('#rows .row.vres').count()
    if n_res:
        sh = page.locator('#rows .row.vres').first.locator('.vshift').count()
        check(sh == 2, '결과 카드에 오전/오후 칸 2개 (실제 %d)' % sh)
        page.locator('#rows .row.vres').first.click()
        page.wait_for_timeout(500)
        st = page.evaluate("() => ({find: window.__dj.state.lookup.find, vres: document.querySelectorAll('#rows .vres').length, rows: document.querySelectorAll('#rows .row').length, hit: document.querySelectorAll('#rows .vhit').length})")
        check(st['find'] == '' and st['vres'] == 0 and st['rows'] > 0, '결과 카드 누르면 노선 표로 이동·강조 (%s)' % st)

    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])
    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
