#!/usr/bin/env python3
"""폰 폭별 전체 조회 회차시간 줄바꿈 검사 (360 / 384 / 390 / 392 / 412).

각 폭에서 세 회차가 한 줄에 남는지(3/1), 넘쳐서 두 줄이 되는지(3/2)를 출력한다.
사용: LD_LIBRARY_PATH=... python3 tools/check_rtrips_widths.py
"""
import json
from playwright.sync_api import sync_playwright

URL = 'https://pbsjjj0318-stack.github.io/baeccha/'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
DATE = '2026-12-14'


def run(pw, w):
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': w, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(1300)
    btn = page.get_by_role('button', name='박병수', exact=True)
    if btn.count():
        btn.first.click()
        page.wait_for_timeout(1200)
    page.get_by_role('button', name='🔎 전체 조회').click()
    page.wait_for_timeout(1500)
    page.locator('.cald[data-date="%s"]' % DATE).first.click()
    page.wait_for_timeout(1500)
    page.keyboard.press('Escape')
    page.wait_for_timeout(800)
    res = page.evaluate("""() => {
      const rows = [...document.querySelectorAll('#rows .row')];
      const lines = rows.map(x => {
        const it = [...x.querySelectorAll('.rtrips .tr')];
        const t = new Set(it.map(i => Math.round(i.getBoundingClientRect().top)));
        return it.length + '/' + t.size;
      });
      const m = document.querySelector('#rows .row.mine');
      const mi = m ? [...m.querySelectorAll('.rtrips .tr')] : [];
      const mt = new Set(mi.map(i => Math.round(i.getBoundingClientRect().top)));
      const fs = [...new Set([...document.querySelectorAll('#rows .rtrips')]
        .map(e => getComputedStyle(e).fontSize))];
      const clipped = rows.filter(x => { const rt = x.querySelector('.rtrips');
        return rt && rt.scrollWidth > rt.clientWidth + 2; }).length;
      return {w: innerWidth, fs, perRowLines: [...new Set(lines)],
              mine: mi.length + '/' + mt.size, clipped,
              docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth};
    }""")
    print(json.dumps(res, ensure_ascii=False))
    b.close()


with sync_playwright() as pw:
    for w in [360, 384, 390, 392, 412]:
        run(pw, w)
