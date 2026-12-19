"""차량 구분 배지(수소·전기·일반) 로컬 검증 — 390×844.

사용:
  LD_LIBRARY_PATH=... python3 tools/test_vehicle_class.py <URL> [스크린샷 폴더]
URL 예: http://127.0.0.1:8766/
"""
import json
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha-vcls'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VC = json.load(open(os.path.join(ROOT, 'data', 'vehicle-class.json'), encoding='utf-8'))

os.makedirs(OUT, exist_ok=True)
fails = []


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        fails.append(msg)


def badges_in_rows(page):
    """렌더된 줄마다 (차량번호, 배지문자 또는 '') 를 돌려준다."""
    return page.evaluate("""() => {
      const out = [];
      document.querySelectorAll('#rows .row').forEach(row => {
        const vehEl = row.querySelector('.rowveh');
        const txt = vehEl ? vehEl.textContent : '';
        const m = txt.match(/차량\\s*(\\d+)\\s*번/);
        const b = row.querySelector('.rowveh .vcls');
        out.push({ veh: m ? m[1] : null, badge: b ? b.textContent.trim() : '', cls: b ? b.className : '',
                   rowline: row.querySelector('.rowline') ? row.querySelector('.rowline').getBoundingClientRect().height : 0,
                   text: txt });
      });
      return out;
    }""")


def badges_in_cards(page):
    return page.evaluate("""() => {
      const out = [];
      document.querySelectorAll('#mine .card').forEach(card => {
        card.querySelectorAll('.cmeta').forEach(meta => {
          const txt = meta.textContent;
          const m = txt.match(/차량\\s*(\\d+)\\s*번/);
          const b = meta.querySelector('.vcls');
          out.push({ veh: m ? m[1] : null, badge: b ? b.textContent.trim() : '', text: txt,
                     cdate: (card.querySelector('.cdate') || {}).textContent || '' });
        });
      });
      return out;
    }""")


def expect_from_vc(veh):
    """앱 규칙 그대로: 정확한 키가 있으면 그것, 없으면 끝자리(접미사)가 맞는 키들의 분류가 모두 같을 때만."""
    if veh is None:
        return ''
    k = str(veh).strip()
    if k in VC:
        return VC[k]
    if not k.isdigit() or len(k) < 2:
        return ''
    hits = {v for kk, v in VC.items() if kk.isdigit() and len(kk) > len(k) and kk.endswith(k)}
    return hits.pop() if len(hits) == 1 else ''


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
    page.wait_for_timeout(500)

    # 1) 상태가 JSON 과 같은지
    state_vc = page.evaluate('() => window.__dj.state.vehicleClass')
    check(state_vc == VC, 'state.vehicleClass == data/vehicle-class.json (%d대)' % len(VC))

    # 2) 내 배차 탭 카드 — 모든 카드의 배지를 JSON 과 대조
    cards = badges_in_cards(page)
    check(len(cards) > 0, '내 배차 카드 %d줄 렌더됨' % len(cards))
    bad = [c for c in cards if c['badge'] != expect_from_vc(c['veh'] or '')]
    check(not bad, '내 배차 카드 배지 == JSON (%s)' % (bad[:3] if bad else 'ok'))
    today = [c for c in cards if '오늘' in c['cdate']]
    # 카드에 .cdate 는 12/19 (토) 형태
    print('  today cards:', [(c['cdate'], c['veh'], c['badge']) for c in cards if c['veh'] == '1864'][:3])

    # 오늘 카드 스크린샷
    page.screenshot(path=os.path.join(OUT, 'mine_390.png'))
    page.locator('#mine .card').first.screenshot(path=os.path.join(OUT, 'mine_today_card_390.png'))

    # 3) 전체 조회 — 날짜별·노선별 모든 차량 배지 대조
    page.evaluate("() => window.__dj.setTab('lookup')")
    page.wait_for_timeout(300)
    combos = [('2026-12-19', '115-1', 'am'), ('2026-12-19', '189-1', 'am'), ('2026-12-19', '129-1', 'am'),
              ('2026-12-19', '189', 'am'), ('2026-12-19', '187', 'am'),
              ('2026-12-20', '115-1', 'am'), ('2026-12-20', '189-1', 'am'), ('2026-12-20', '187', 'am'),
              ('2026-12-18', '115-1', 'am'), ('2026-12-21', '115-1', 'am'), ('2026-12-21', '189-1', 'am'),
              ('2026-12-21', '129-1', 'am'), ('2026-12-21', '189', 'am'), ('2026-12-21', '187', 'am'),
              ('2026-12-26', '115-1', 'am'), ('2026-12-26', '189-1', 'am'), ('2026-12-26', '129-1', 'am')]
    for ds, route, sh in combos:
        page.evaluate("(o) => window.__dj.lookup(o)", {'date': ds, 'route': route, 'shift': sh, 'find': ''})
        page.wait_for_timeout(250)
        rows = badges_in_rows(page)
        bad = [r for r in rows if r['veh'] and r['badge'] != expect_from_vc(r['veh'])]
        check(len(rows) > 0 and not bad, '전체 조회 %s %s: %d줄 배지 == JSON %s' % (ds, route, len(rows), bad[:2] if bad else ''))
        # 넘침 검사
        over = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check(over <= 0, '전체 조회 %s %s 가로 넘침 없음 (%s)' % (ds, route, over))
        # rowline 한 줄인지 (줄바꿈: 높이 40 초과면 접힘)
        maxh = max([r['rowline'] for r in rows] or [0])
        check(maxh <= 44, '전체 조회 %s %s rowline 한 줄 (최대 높이 %.1f)' % (ds, route, maxh))

    # 12/18 115-1 — 1821 수소 배지 스크린샷
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-18', 'route': '115-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'lookup_rows_390.png'))
    page.locator('#rows .row').first.screenshot(path=os.path.join(OUT, 'lookup_row_1821_390.png'))
    r1821 = [r for r in badges_in_rows(page) if r['veh'] == '1821']
    check(r1821 and r1821[0]['badge'] == '수소' and 'vcls-h' in r1821[0]['cls'], '1821 → 수소 배지')

    # 12/21 115-1 — 1832 일반
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-21', 'route': '115-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    r1832 = [r for r in badges_in_rows(page) if r['veh'] == '1832']
    check(r1832 and r1832[0]['badge'] == '일반' and 'vcls-g' in r1832[0]['cls'], '1832 → 일반 배지')
    page.locator('#rows .row').first.screenshot(path=os.path.join(OUT, 'lookup_row_1832_390.png'))

    # 12/21 189-1 — 2자리 '64'(박병수) → 1864 수소
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-21', 'route': '189-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    r64 = [r for r in badges_in_rows(page) if r['veh'] == '64']
    check(r64 and r64[0]['badge'] == '수소' and 'vcls-h' in r64[0]['cls'], '12/21 189-1 ‘64’ → 수소 배지 (박병수 차)')
    mine = page.locator('#rows .row.mine')
    if mine.count():
        mine.first.screenshot(path=os.path.join(OUT, 'lookup_row_mine_64_390.png'))
    # 12/19 189-1 — 3자리 '770' → 2770 수소
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '189-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    r770 = [r for r in badges_in_rows(page) if r['veh'] == '770']
    check(r770 and r770[0]['badge'] == '수소', '12/19 189-1 ‘770’ → 수소 배지')
    # 충돌 ‘70’(1870 전기 · 2770 수소)과 짝 없는 ‘278’ 은 배지 없음
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    rows115 = {r['veh']: r['badge'] for r in badges_in_rows(page)}
    check(rows115.get('70') == '', '충돌 번호 ‘70’ 은 추측하지 않고 배지 없음 (%r)' % rows115.get('70'))
    check(rows115.get('278') == '', '짝 없는 ‘278’ 은 배지 없음 (%r)' % rows115.get('278'))
    check(rows115.get('05') == '수소' and rows115.get('25') == '전기' and rows115.get('32') == '일반',
          '2자리 표기 배지: 05 수소·25 전기·32 일반 (%r/%r/%r)' % (rows115.get('05'), rows115.get('25'), rows115.get('32')))
    page.screenshot(path=os.path.join(OUT, 'lookup_rows_115_390.png'))
    page.locator('#rows .row').first.screenshot(path=os.path.join(OUT, 'lookup_row_1805_390.png'))

    # 내 배차 카드에 2자리 ‘64’ 수소 배지 (12/21 카드)
    page.evaluate("() => window.__dj.setTab('mine')")
    page.wait_for_timeout(300)
    cards2 = badges_in_cards(page)
    c64 = [c for c in cards2 if c['veh'] == '64']
    check(c64 and c64[0]['badge'] == '수소', '내 배차 카드 ‘64’ → 수소 배지 (%s)' % c64[:1])
    page.screenshot(path=os.path.join(OUT, 'mine_390_short_badges.png'))

    # 12/19 187 — 1846 수소, 1815 수소, 1813 배지 없음
    page.evaluate("() => window.__dj.setTab('lookup')")
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '187', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(300)
    rows187 = {r['veh']: r['badge'] for r in badges_in_rows(page)}
    check(rows187.get('1846') == '수소' and rows187.get('1815') == '수소' and rows187.get('1813') == '',
          '12/19 187번: 1846 수소·1815 수소·1813 배지 없음 (%s)' % rows187)
    page.screenshot(path=os.path.join(OUT, 'lookup_rows_187_390.png'))

    # 4) 차량 번호 검색 결과
    for ds, q, veh, want in [('2026-12-18', '1821', '1821', '수소'), ('2026-12-21', '1832', '1832', '일반'),
                             ('2026-12-26', '1806', '1806', '전기'), ('2026-12-19', '1813', '1813', '')]:
        page.evaluate("(o) => window.__dj.lookup(o)", {'date': ds, 'find': q})
        page.wait_for_timeout(350)
        rows = badges_in_rows(page)
        hit = [r for r in rows if r['veh'] == veh]
        check(len(rows) >= 1 and hit and hit[0]['badge'] == want,
              '검색 %s ‘%s’ → 배지 %r (실제 %s)' % (ds, q, want, hit[:1]))
        over = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        check(over <= 0, '검색 %s ‘%s’ 가로 넘침 없음 (%s)' % (ds, q, over))
        # 카드 안 .rowline 높이 (한 줄)
        h = page.evaluate("() => { const r = document.querySelector('#rows .row .rowline'); return r ? r.getBoundingClientRect().height : 0; }")
        check(h <= 44, '검색 %s ‘%s’ rowline 한 줄 (%.1f)' % (ds, q, h))
        if ds == '2026-12-18':
            page.screenshot(path=os.path.join(OUT, 'search_1821_390.png'))
            page.locator('#rows .row').first.screenshot(path=os.path.join(OUT, 'search_1821_card_390.png'))
        if ds == '2026-12-19':
            page.screenshot(path=os.path.join(OUT, 'search_1813_390.png'))
        if ds == '2026-12-26':
            page.screenshot(path=os.path.join(OUT, 'search_1806_390.png'))

    # 5) 펼친 상세 (open row) — 차량 줄에 배지 유지
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-18', 'route': '115-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(250)
    page.locator('#rows .row').first.click()
    page.wait_for_timeout(300)
    rows = badges_in_rows(page)
    check(rows and rows[0]['veh'] == '1821' and rows[0]['badge'] == '수소', '펼친 상세 줄에도 배지 유지')
    page.locator('#rows .row').first.screenshot(path=os.path.join(OUT, 'lookup_row_1821_open_390.png'))

    # 6) 팝업 카드 (cardHtml popupBig) — 12/18 115-1 박병수? 박병수 12/18 = 115-1 no.1 이인우/권민기 → 팝업은 박병수 기준이므로 다른 날짜
    #    12/19 박병수 189-1 1864(수소) — 팝업 열어 배지 확인
    page.evaluate("() => window.__dj.popup.open('2026-12-19')")
    page.wait_for_timeout(400)
    pb = page.evaluate("""() => { const b = document.querySelector('#dayPopupBody .vcls'); return b ? b.textContent.trim() : ''; }""")
    check(pb == '수소', '날짜 팝업 내 배차 카드에도 배지 (1864 → %r)' % pb)
    page.screenshot(path=os.path.join(OUT, 'popup_390.png'))
    page.evaluate("() => window.__dj.popup.close()")

    # 6-2) 분류 JSON 에 4자리 키만 있어도 2~3자리 표기가 끝자리로 이어지는지 (별칭 키 없이)
    ctx3 = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx3.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    p3 = ctx3.new_page()
    four_only = {k: v for k, v in VC.items() if k.isdigit() and len(k) == 4}
    p3.route('**/vehicle-class.json', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(four_only, ensure_ascii=False)))
    p3.goto(URL, wait_until='networkidle')
    p3.wait_for_function('window.__dj && window.__dj.state.booted === true', timeout=15000)
    p3.evaluate("() => window.__dj.setTab('lookup')")
    p3.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-21', 'route': '189-1', 'shift': 'am', 'find': ''})
    p3.wait_for_timeout(300)
    rb = p3.evaluate("""() => { const out = {}; document.querySelectorAll('#rows .row').forEach(row => {
        const m = row.querySelector('.rowveh').textContent.match(new RegExp('차량[ ]*([0-9()]+)[ ]*번')); const b = row.querySelector('.rowveh .vcls');
        if (m) out[m[1]] = b ? b.textContent.trim() : ''; }); return out; }""")
    check(rb.get('64') == '수소' and rb.get('63') == '수소' and rb.get('85') == '수소' and rb.get('770') == '수소',
          '4자리 키만 있는 JSON: 2~3자리 64·63·85·770 도 끝자리로 연결 (%r/%r/%r/%r)'
          % (rb.get('64'), rb.get('63'), rb.get('85'), rb.get('770')))
    p3.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-19', 'route': '115-1', 'shift': 'am', 'find': ''})
    p3.wait_for_timeout(300)
    rb2 = p3.evaluate("""() => { const out = {}; document.querySelectorAll('#rows .row').forEach(row => {
        const m = row.querySelector('.rowveh').textContent.match(new RegExp('차량[ ]*([0-9()]+)[ ]*번')); const b = row.querySelector('.rowveh .vcls');
        if (m) out[m[1]] = b ? b.textContent.trim() : ''; }); return out; }""")
    check(rb2.get('70') == '' and rb2.get('278') == '' and rb2.get('05') == '수소',
          '4자리 키만 있는 JSON: 70(충돌)·278(짝 없음) 배지 없음, 05 수소 (%r/%r/%r)' % (rb2.get('70'), rb2.get('278'), rb2.get('05')))
    ctx3.close()

    # 7) 콘솔 에러 0
    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])

    # 8) 파일 없을 때 폴백 — 요청 차단
    ctx2 = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx2.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page2 = ctx2.new_page()
    err2 = []
    page2.on('console', lambda m: err2.append(m.text) if m.type == 'error' else None)
    page2.on('pageerror', lambda e: err2.append(str(e)))
    page2.route('**/vehicle-class.json', lambda r: r.abort())
    page2.goto(URL, wait_until='networkidle')
    page2.wait_for_function('window.__dj && window.__dj.state.booted === true', timeout=15000)
    page2.wait_for_timeout(500)
    n_badge = page2.evaluate("() => document.querySelectorAll('#mine .vcls').length")
    vc2 = page2.evaluate("() => window.__dj.state.vehicleClass")
    check(n_badge == 0 and vc2 == {}, 'vehicle-class.json 없음 → 배지 0·빈 객체, 앱 정상 (카드 %d장)'
          % page2.evaluate("() => document.querySelectorAll('#mine .card').length"))
    # 콘솔 에러는 네트워크 차단으로 인한 fetch 실패 1건은 브라우저가 기록할 수 있음
    print('  blocked-file console logs:', err2[:3])
    ctx2.close()

    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
