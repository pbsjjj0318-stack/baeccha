"""390px 폰 폭 스크린샷 — 전체 조회 달력 팝업(한 번에 큰 글씨)과 내 배차 카드 접기/펼치기.

사용:
  LD_LIBRARY_PATH=/workspace/tmpdeps/root/usr/lib/x86_64-linux-gnu:/workspace/tmpdeps/root/lib/x86_64-linux-gnu \
  python3 tools/shot_popup_big.py <URL> <출력폴더> [날짜 YYYY-MM-DD]
"""
import os
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8791/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha_popup_big'
DAY = sys.argv[3] if len(sys.argv) > 3 else '2026-12-03'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

os.makedirs(OUT, exist_ok=True)


def shot(page, name):
    p = os.path.join(OUT, name)
    page.screenshot(path=p)
    print('saved', p)
    return p


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');localStorage.setItem('dj_person_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(1500)

    # ① 전체 조회 달력에서 날짜를 한 번 눌렀을 때 — 곧바로 큰 글씨 회차가 펼쳐진 팝업
    page.get_by_role('button', name='🔎 전체 조회').click()
    page.wait_for_timeout(1500)
    shot(page, '1_before_click.png')

    # 전체 조회 배차표: 순번·차량 번호(.rowveh) 글씨 크기와 줄바꿈 확인
    page.evaluate("document.querySelector('#listHead').scrollIntoView({block:'start'})")
    page.wait_for_timeout(500)
    shot(page, '1b_rows.png')
    info = page.evaluate('''() => {
      const rows = Array.from(document.querySelectorAll('#rows .row'));
      const veh = document.querySelector('#rows .rowveh');
      const heights = rows.map(r => Math.round(r.querySelector('.rowline').getBoundingClientRect().height));
      return {
        rows: rows.length,
        fs: veh ? getComputedStyle(veh).fontSize : null,
        color: veh ? getComputedStyle(veh).color : null,
        weight: veh ? getComputedStyle(veh).fontWeight : null,
        text: veh ? veh.textContent : null,
        lineHeights: heights,
        twoLineRows: heights.filter(h => h > 40).length,
      };
    }''')
    print('ROWS', info)
    cell = page.locator('.cald[data-date="%s"]' % DAY)
    if cell.count() == 0:
        page.locator('.calnav').first.click()
        page.wait_for_timeout(900)
        cell = page.locator('.cald[data-date="%s"]' % DAY)
    cell.click()
    page.wait_for_timeout(1200)
    shot(page, '2_popup_big_once.png')

    # ② 닫기 — 팝업만 닫히고 아래 배차표는 그대로
    page.locator('#dayPopupClose').click()
    page.wait_for_timeout(600)
    shot(page, '3_popup_closed.png')

    # ③ 내 배차 탭 카드의 기존 접기/펼치기
    page.get_by_role('button', name='🚌 내 배차').click()
    page.wait_for_timeout(1200)
    row = page.locator('#mine .citem.tap').first
    row.click()
    page.wait_for_timeout(500)
    shot(page, '4_mine_card_big.png')
    row.click()
    page.wait_for_timeout(500)
    shot(page, '5_mine_card_small.png')

    b.close()
print('done')
