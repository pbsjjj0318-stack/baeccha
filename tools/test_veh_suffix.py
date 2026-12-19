"""차량 번호 검색 끝자리(접미사) 일치 검증 — JSON 원본과 기계 대조.

규칙(2026-12-19 최종):
  - plate === q 또는 plate.endsWith(q) (중간 일치 금지: 85로 1853 안 나옴)
  - 한 자리 입력은 앞에 0을 붙여 두 자리로 본다: 5 → 05 (끝자리 5인 25·85 등은 안 나옴), 0 → 00
  - 정확히 같은 번호 먼저 → 노선 순서 → 순번 순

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


def eff(q):
    return ('0' + q) if len(q) == 1 else q


def expected(ds, q):
    q = eff(q)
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

    dates = ['2026-12-13', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-26']
    queries = ['5', '0', '05', '85', '70', '278', '1870', '13', '53', '770', '2770', '59', '18']
    total = 0
    for ds in dates:
        for q in queries:
            exp = expected(ds, q)
            page.evaluate("(o) => window.__dj.lookup(o)", {'date': ds, 'route': '115-1', 'shift': 'am', 'find': q})
            page.wait_for_timeout(80)
            got = page.evaluate("""() => [...document.querySelectorAll('#rows .row.vres')].map(r => ({
                route: r.getAttribute('data-route'),
                no: Number(r.getAttribute('data-vno')),
                veh: (() => { const m = r.querySelector('.rowveh').textContent.match(new RegExp('차량[ ]*([0-9()]+)[ ]*번')); return m ? m[1] : null; })()
            }))""")
            got_t = [(g['route'], g['no'], g['veh']) for g in got]
            cnt = page.evaluate("() => document.querySelector('#listHead .cnt') ? document.querySelector('#listHead .cnt').textContent : ''")
            head = page.evaluate("() => document.querySelector('#listHead').innerText")
            ok = got_t == exp and cnt == '%d대' % len(exp) and ('‘%s’ 검색' % eff(q)) in head
            total += len(exp)
            check(ok, '검색 %s ‘%s’(→ %s) → %s (%d대) %s' % (ds, q, eff(q), exp, len(exp), '' if ok else ('실제 ' + str(got_t) + ' / ' + head)))
    print('  기계 대조 결과 줄 수 합계:', total)

    # 12/19 ‘5’ — 05 차량만. 25·85·1885 등은 안 나오고 1853 도 없음
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '5'})
    page.wait_for_timeout(200)
    txt5 = page.locator('#rows').inner_text()
    head5 = page.locator('#listHead').inner_text()
    check(page.locator('#vehSearch').input_value() == '5', '‘5’ 입력칸 값 유지')
    check('05' in txt5 and '1853' not in txt5 and '차량 85' not in txt5 and '1885' not in txt5,
          '12/19 ‘5’ → 끝자리 05 차량만 (85·1885·1853 없음)')
    check('‘05’ 검색' in head5, '‘5’ → ‘05’ 로 해석해 머리말 표시: %r' % head5.replace('\n', ' '))
    foot = page.locator('#lookupFoot').inner_text()
    check('번호는 끝자리로 찾습니다 (예: 5 → 05, 70 → 70·770·1870)' in foot, '안내 문구 규칙 반영: %r' % foot[:44])
    page.screenshot(path=os.path.join(OUT, 'search_5_result_390.png'))

    # ‘05’ → ‘5’ 와 같은 결과
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '05'})
    page.wait_for_timeout(200)
    txt05 = page.locator('#rows').inner_text()
    check(txt05.strip() == txt5.strip(), '12/19 ‘05’ 결과 == ‘5’ 결과')
    page.screenshot(path=os.path.join(OUT, 'search_05_result_390.png'))

    # ‘5’ 인데 그 날짜에 05 차량이 없으면 결과 없음 안내 (12/18? 05 있음 → 12/20에 없음? 확인용으로 없는 날짜 탐색)
    no05 = None
    for ds in dates:
        if not expected(ds, '5'):
            no05 = ds
            break
    if no05:
        page.evaluate("(o) => window.__dj.lookup(o)", {'date': no05, 'route': '115-1', 'shift': 'am', 'find': '5'})
        page.wait_for_timeout(200)
        eb = page.locator('#rows').inner_text()
        check('그 날짜에 끝자리 ‘05’인 차량이 없습니다' in eb, '%s ‘5’ → 결과 없음 안내: %r' % (no05, eb[:40]))
    else:
        print('  (모든 시험 날짜에 05 차량이 있어 결과 없음 안내는 9999 로 확인)')

    # 결과 없음 문구 (끝자리 기준)
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '9999'})
    page.wait_for_timeout(200)
    eb = page.locator('#rows').inner_text()
    check('그 날짜에 끝자리 ‘9999’인 차량이 없습니다' in eb, '결과 없음 문구 끝자리 기준: %r' % eb[:40])
    page.screenshot(path=os.path.join(OUT, 'search_9999_empty_390.png'))

    # 12/19 ‘85’ — 1853 이 나오면 안 됨
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '85'})
    page.wait_for_timeout(200)
    txt = page.locator('#rows').inner_text()
    check('1853' not in txt, '12/19 ‘85’ 결과에 1853 없음')
    check('‘85’ 검색' in page.locator('#listHead').inner_text(), '12/19 ‘85’ 검색 머리말')
    page.screenshot(path=os.path.join(OUT, 'search_85_390.png'))

    # 12/26 ‘5’ → 1805 포함 (4자리 끝자리 05)
    exp26 = expected('2026-12-26', '5')
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-26', 'route': '115-1', 'shift': 'am', 'find': '5'})
    page.wait_for_timeout(200)
    check(any(e[2] == '1805' for e in exp26) and '1805' in page.locator('#rows').inner_text(),
          '12/26 ‘5’ → 1805(끝자리 05) 포함')

    # ‘2770’ → 2770만 (원본대로)
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '2770'})
    page.wait_for_timeout(200)
    print('  12/19 2770 결과:', page.locator('#listHead').inner_text().replace('\n', ' '))

    # ‘1870’ → 12/20에 1870만
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-20', 'route': '115-1', 'shift': 'am', 'find': '1870'})
    page.wait_for_timeout(200)
    check(page.locator('#rows .row.vres').count() == 1 and '1870' in page.locator('#rows').inner_text(), '12/20 ‘1870’ → 1870만')

    # 오전/오후 분리 유지 + 결과 카드는 눌러도 넘어가지 않음 (12/19 ‘85’ 결과 첫 카드)
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': '85'})
    page.wait_for_timeout(300)
    n_res = page.locator('#rows .row.vres').count()
    if n_res:
        sh = page.locator('#rows .row.vres').first.locator('.vshift').count()
        check(sh == 2, '결과 카드에 오전/오후 칸 2개 (실제 %d)' % sh)
        meta = page.evaluate("""() => { const c = document.querySelector('#rows .row.vres');
            return { role: c.getAttribute('role'), tab: c.getAttribute('tabindex'), cursor: getComputedStyle(c).cursor,
                     html: document.querySelector('#rows').innerText, head: document.querySelector('#listHead').innerText,
                     find: window.__dj.state.lookup.find, route: window.__dj.state.lookup.route, tab_: window.__dj.state.tab, y: Math.round(scrollY) }; }""")
        check(meta['role'] is None and meta['tab'] is None and meta['cursor'] == 'default',
              '결과 카드 읽기 전용 속성 (role=%s tabindex=%s cursor=%s)' % (meta['role'], meta['tab'], meta['cursor']))
        page.screenshot(path=os.path.join(OUT, 'search_85_card_before_tap_390.png'))
        page.locator('#rows .row.vres').first.click()
        page.wait_for_timeout(600)
        after = page.evaluate("""() => { return { html: document.querySelector('#rows').innerText, head: document.querySelector('#listHead').innerText,
                     find: window.__dj.state.lookup.find, route: window.__dj.state.lookup.route, tab_: window.__dj.state.tab, y: Math.round(scrollY),
                     vres: document.querySelectorAll('#rows .vres').length, hit: document.querySelectorAll('#rows .vhit').length,
                     search: document.body.classList.contains('vehsearching') }; }""")
        check(after['find'] == '85' and after['tab_'] == 'lookup' and after['vres'] == n_res and after['hit'] == 0
              and after['html'] == meta['html'] and after['head'] == meta['head'],
              '결과 카드를 눌러도 화면·검색 상태 그대로 (%s)' % {k: after[k] for k in ('find', 'route', 'tab_', 'vres', 'hit')})
        page.screenshot(path=os.path.join(OUT, 'search_85_card_after_tap_390.png'))

    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])
    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
