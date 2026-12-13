#!/usr/bin/env python3
"""전체 조회 탭 카드(줄)의 회차시간 글씨 크기 전·후 비교용 스크린샷·측정.

사용:
  python3 tools/shot_lookup_rows.py <출력폴더> <태그>
  python3 tools/shot_lookup_rows.py ../../../downloads/baeccha_roundtime before
"""
import sys, os, json
from playwright.sync_api import sync_playwright

URL = 'https://pbsjjj0318-stack.github.io/baeccha/'
OUT = sys.argv[1] if len(sys.argv) > 1 else 'downloads'
TAG = sys.argv[2] if len(sys.argv) > 2 else 'shot'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
DATE = sys.argv[3] if len(sys.argv) > 3 else None
SHIFT = sys.argv[4] if len(sys.argv) > 4 else None
ROUTE = sys.argv[5] if len(sys.argv) > 5 else None

os.makedirs(OUT, exist_ok=True)

errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.type + ': ' + m.text) if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(1500)

    # 이름 고르기 시트가 뜨면 박병수 선택
    try:
        btn = page.get_by_role('button', name='박병수', exact=True)
        if btn.count():
            btn.first.click()
            page.wait_for_timeout(1200)
            print('person selected')
    except Exception as e:
        print('person pick skip', e)

    # 전체 조회 탭
    page.get_by_role('button', name='🔎 전체 조회').click()
    page.wait_for_timeout(1800)

    # 날짜 지정 (달력 칸 클릭)
    if DATE:
        cell = page.locator('.cald[data-date="%s"]' % DATE)
        if cell.count():
            cell.first.click()
            page.wait_for_timeout(1600)
            print('date picked', DATE)
        else:
            print('date cell not found', DATE)

    # 날짜 팝업이 떠 있으면 닫는다
    try:
        page.keyboard.press('Escape')
        page.wait_for_timeout(800)
    except Exception:
        pass

    if ROUTE:
        chip = page.locator('#routeChips .chip', has_text=ROUTE)
        if chip.count():
            chip.first.click()
            page.wait_for_timeout(1400)
            print('route picked', ROUTE)

    if SHIFT:
        seg = page.locator('#shiftSeg button[data-shift="%s"]' % SHIFT)
        if seg.count():
            seg.first.click()
            page.wait_for_timeout(1400)
            print('shift picked', SHIFT)

    # 내 배차 팝업이 떠 있으면 닫는다
    try:
        page.keyboard.press('Escape')
        page.wait_for_timeout(500)
    except Exception:
        pass

    shot_list = os.path.join(OUT, 'lookup_rows_%s.png' % TAG)
    page.screenshot(path=shot_list)
    print('saved', shot_list)

    # 목록 영역만
    box = page.locator('#rows')
    if box.count() and box.first.is_visible():
        page.locator('#rows').screenshot(path=os.path.join(OUT, 'lookup_rows_only_%s.png' % TAG))
        print('saved', os.path.join(OUT, 'lookup_rows_only_%s.png' % TAG))

    info = page.evaluate("""() => {
      const cs = el => el ? getComputedStyle(el) : null;
      const rows = [...document.querySelectorAll('#rows .row')];
      const first = rows[0];
      const rt = document.querySelector('#rows .rtrips');
      const tr = document.querySelector('#rows .rtrips .tr');
      const bz = document.querySelector('#rows .rtrips .tr b');
      const doc = document.documentElement;
      // 줄마다 회차 아이템이 몇 줄로 꺾였는지 (item top 값 종류 수)
      const lines = rows.map(r => {
        const items = [...r.querySelectorAll('.rtrips .tr')];
        const tops = new Set(items.map(i => Math.round(i.getBoundingClientRect().top)));
        return {n: items.length, lines: tops.size, h: Math.round(r.getBoundingClientRect().height)};
      });
      return {
        date: (document.querySelector('#listHead span')||{}).textContent,
        rowCount: rows.length,
        rtrips: rt && {fs: cs(rt).fontSize, fw: cs(rt).fontWeight},
        tr: tr && {fs: cs(tr).fontSize, w: Math.round(tr.getBoundingClientRect().width), h: Math.round(tr.getBoundingClientRect().height)},
        badge: bz && {fs: cs(bz).fontSize, w: Math.round(bz.getBoundingClientRect().width)},
        mine: (()=>{const m=document.querySelector('#rows .row.mine .rtrips'); return m?{fs:cs(m).fontSize}:null})(),
        ctrips: (()=>{const c=document.querySelector('.ctrips'); return c?{fs:cs(c).fontSize}:null})(),
        docOverflowX: doc.scrollWidth - doc.clientWidth,
        rowsOverflowX: (()=>{const r=document.querySelector('#rows'); return r? r.scrollWidth - r.clientWidth : null})(),
        lines: lines,
        bodyText: (document.body.innerText||'').slice(0,200)
      };
    }""")
    print(json.dumps(info, ensure_ascii=False, indent=1))
    print('console errors/warnings:', len(errors))
    for e in errors[:10]:
        print(' ', e)
    b.close()
