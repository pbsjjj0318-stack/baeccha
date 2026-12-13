#!/usr/bin/env python3
"""전체 조회 회차시간 글씨 크기 후보(22~28px)를 라이브 페이지에 주입해
한 줄에 몇 개씩 들어가는지·줄 높이가 어떤지 재는 탐색 스크립트."""
import sys, os, json
from playwright.sync_api import sync_playwright

URL = 'https://pbsjjj0318-stack.github.io/baeccha/'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(1500)
    try:
        btn = page.get_by_role('button', name='박병수', exact=True)
        if btn.count():
            btn.first.click()
            page.wait_for_timeout(1200)
    except Exception:
        pass
    page.get_by_role('button', name='🔎 전체 조회').click()
    page.wait_for_timeout(1600)
    page.locator('.cald[data-date="2026-12-14"]').first.click()
    page.wait_for_timeout(1400)
    page.keyboard.press('Escape')
    page.wait_for_timeout(800)

    def measure(tag):
        return page.evaluate("""(tag) => {
          const rows = [...document.querySelectorAll('#rows .row')];
          const sample = rows.filter(r => r.querySelectorAll('.rtrips .tr').length >= 3);
          const first = sample[0];
          const rt = first && first.querySelector('.rtrips');
          const r = first && first.getBoundingClientRect();
          const items = first ? [...first.querySelectorAll('.rtrips .tr')] : [];
          const tops = new Set(items.map(i => Math.round(i.getBoundingClientRect().top)));
          return {
            tag,
            avail: rt ? Math.round(rt.clientWidth) : null,
            rowW: r ? Math.round(r.width) : null,
            itemW: items[0] ? Math.round(items[0].getBoundingClientRect().width) : null,
            items: [...new Set(rows.map(x=>x.querySelectorAll('.rtrips .tr').length))],
            perLine: tops.size ? Math.ceil(items.length / tops.size) : null,
            lineTops: tops.size,
            rowH: r ? Math.round(r.height) : null,
            sumWidths: items.length ? Math.round(items.reduce((a,i)=>a+i.getBoundingClientRect().width,0)) : null,
            gap: rt ? getComputedStyle(rt).columnGap : null,
            fs: rt ? getComputedStyle(rt).fontSize : null
          };
        }""", tag)

    print(json.dumps(measure('as-is (20px)'), ensure_ascii=False))

    for fs in [22, 23, 24, 25, 26, 27, 28]:
        page.evaluate("""(fs) => {
          let s = document.getElementById('__probe');
          if (!s) { s = document.createElement('style'); s.id='__probe'; document.head.appendChild(s); }
          s.textContent = '#rows .rtrips{font-size:'+fs+'px !important} #rows .row.mine .rtrips{font-size:'+(fs+2)+'px !important}';
        }""", fs)
        page.wait_for_timeout(250)
        print(json.dumps(measure('%dpx' % fs), ensure_ascii=False))

    # pm: 4회차 줄
    page.locator('#shiftSeg button[data-shift="pm"]').first.click()
    page.wait_for_timeout(1200)
    for fs in [20, 24, 25, 26, 27]:
        page.evaluate("""(fs) => {
          let s = document.getElementById('__probe');
          if (!s) { s = document.createElement('style'); s.id='__probe'; document.head.appendChild(s); }
          s.textContent = '#rows .rtrips{font-size:'+fs+'px !important} #rows .row.mine .rtrips{font-size:'+(fs+2)+'px !important}';
        }""", fs)
        page.wait_for_timeout(250)
        print(json.dumps(measure('pm %dpx' % fs), ensure_ascii=False))
    b.close()
