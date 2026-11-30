"""전체 조회 달력 검사 — (1) '표는 있으나 내 이름 없는 날'이 휴무와 같은 빨강인지,
(2) 고른 날짜가 교대 색을 유지한 채 진한 윤곽으로 보이는지.

사용: LD_LIBRARY_PATH=/workspace/tmpdeps/root/usr/lib/x86_64-linux-gnu:/workspace/tmpdeps/root/lib/x86_64-linux-gnu \
      python3 tools/test_cal_namenone_red.py [출력폴더]
"""
import functools
import http.server
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join('/workspace/downloads')
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
PORT = 8795
BASE_URL = os.environ.get('DJ_URL', 'http://127.0.0.1:%d/' % PORT)   # DJ_URL 로 배포본도 검사

os.makedirs(OUT, exist_ok=True)
results = []

RED_BG = 'rgb(254, 226, 226)'
RED_LINE = 'rgb(252, 165, 165)'
RED_DOT = 'rgb(220, 38, 38)'
AM_BG = 'rgb(220, 252, 231)'
PM_BG = 'rgb(219, 234, 254)'
PLAIN_BG = 'rgb(246, 248, 252)'
NAVY = 'rgb(29, 78, 216)'
INK = 'rgb(28, 43, 69)'


def check(label, cond, extra=''):
    results.append((label, bool(cond)))
    print(('OK   ' if cond else 'FAIL ') + label + (('  -> ' + str(extra)) if extra and not cond else ''))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


STYLE_JS = """(dates) => {
  const out = {};
  for (const d of dates) {
    const el = document.querySelector('.cald[data-date="' + d + '"]');
    if (!el) { out[d] = null; continue; }
    const cs = getComputedStyle(el);
    const af = getComputedStyle(el, '::after');
    const r = el.getBoundingClientRect();
    out[d] = {
      cls: el.className,
      bg: cs.backgroundColor, color: cs.color, fw: cs.fontWeight, shadow: cs.boxShadow,
      dot: af.backgroundColor, dotDisplay: af.display, dotW: af.width,
      rect: {x: r.x, y: r.y, w: r.width, h: r.height}
    };
  }
  return out;
}"""

NOV = ['2026-11-04', '2026-11-21', '2026-11-24', '2026-11-30', '2026-11-07', '2026-11-01']
DEC = ['2026-12-05', '2026-12-02', '2026-12-10', '2026-12-20', '2026-12-09', '2026-12-03']


def is_sel(sh):
    """선택 윤곽(진한 2.5px 안쪽 + 바깥 링)인지"""
    return 'rgb(29, 78, 216) 0px 0px 0px 2.5px inset' in sh and \
        'rgba(29, 78, 216, 0.22) 0px 0px 0px 2px' in sh


def main():
    httpd = None if os.environ.get('DJ_URL') else serve()
    errors = []
    page_png = {}
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True)
        ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');"
                            "localStorage.setItem('dj_person_v1','박병수');}catch(e){}")
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        page.goto(BASE_URL, wait_until='networkidle')
        page.wait_for_timeout(1500)
        page.get_by_role('button', name='🔎 전체 조회').click()
        page.wait_for_selector('.cald[data-date="2026-11-24"]', timeout=15000)
        page.wait_for_timeout(2500)

        # ================= 11월 =================
        check('11월 달력', '11월' in page.locator('.calmonth').first.inner_text(),
              page.locator('.calmonth').first.inner_text())
        nov = page.evaluate(STYLE_JS, NOV)
        p = os.path.join(OUT, 'baeccha_cal_namenone_red_nov_390.png')
        page.screenshot(path=p)
        page_png['nov'] = p
        page.locator('.cal').first.screenshot(path=os.path.join(OUT, 'baeccha_cal_namenone_red_nov_cal_390.png'))

        # ================= 12월 =================
        page.locator('.calnav').nth(1).click()
        page.wait_for_selector('.cald[data-date="2026-12-05"]', timeout=15000)
        page.wait_for_timeout(2800)
        check('12월 달력', '12월' in page.locator('.calmonth').first.inner_text(),
              page.locator('.calmonth').first.inner_text())
        dec = page.evaluate(STYLE_JS, DEC)
        p = os.path.join(OUT, 'baeccha_cal_namenone_red_390.png')
        page.screenshot(path=p)
        page_png['dec'] = p
        page.locator('.cal').first.screenshot(path=os.path.join(OUT, 'baeccha_cal_namenone_red_cal_390.png'))
        legend = page.locator('.callegend').first.inner_text()
        foot = page.locator('.calfoot').first.inner_text()
        print('legend:', legend.replace('\n', ' | '))
        print('foot:', foot)

        # ---------- 1) 빨강 = 휴무·이름없음 ----------
        off_days = ['2026-11-24', '2026-12-02', '2026-12-10']
        off_extra = ['2026-11-07', '2026-11-11', '2026-11-15']
        nm_days = ['2026-11-04', '2026-11-21', '2026-12-05']
        allst = dict(nov, **dec)
        for d in off_days + ['2026-11-07'] + nm_days + DEC:
            s = allst.get(d)
            print(' ', d, s and s['cls'], s and s['bg'], s and s['shadow'], s and s['dot'])

        check('휴무일 배경 모두 같음',
              {allst[d]['bg'] for d in off_days} == {RED_BG},
              {d: allst[d]['bg'] for d in off_days})
        for d in nm_days:
            s = allst[d]
            check(d + ' noname 클래스', 'noname' in s['cls'], s['cls'])
            check(d + ' 배경 = 휴무 빨강', s['bg'] == RED_BG, s['bg'])
            check(d + ' 테두리 = 휴무 테두리',
                  {allst[x]['shadow'] for x in off_days} == {s['shadow']}, s['shadow'])
            check(d + ' 점 = 휴무 빨간 점', s['dot'] == RED_DOT and s['dotDisplay'] == 'block', s['dot'])
            check(d + ' 글자 진한 남색', s['color'] == INK and s['fw'] == '900', (s['color'], s['fw']))

        check('휴무 글자색·굵기 같음',
              all(x['color'] == INK for x in (allst[d] for d in off_days)), '(ok)')

        s20 = allst['2026-12-20']
        check('12/20 표 없음 중립 바탕', s20['bg'] == PLAIN_BG, s20['bg'])
        check('12/20 noname/off 아님', 'noname' not in s20['cls'] and 'off' not in s20['cls'], s20['cls'])
        check('12/20 빨강 아님', s20['bg'] != RED_BG, s20['bg'])
        s09, s03 = allst['2026-12-09'], allst['2026-12-03']
        check('12/9 오후 파랑 유지', 'pm' in s09['cls'] and s09['bg'] == PM_BG, (s09['cls'], s09['bg']))
        check('12/3 오전 연두 유지', 'am' in s03['cls'] and s03['bg'] == AM_BG, (s03['cls'], s03['bg']))
        s30 = allst['2026-11-30']
        # 첫 화면은 오늘(11/30)이 기본 선택이라 선택 윤곽이 오늘 테두리보다 위에 보인다
        check('오늘(11/30) 기본 선택 + 선택 윤곽', 'today' in s30['cls'] and 'on' in s30['cls'] and
              is_sel(s30['shadow']), (s30['cls'], s30['shadow']))
        s01 = allst['2026-11-01']
        check('오전 연두 + 점 초록', s01['bg'] == AM_BG and s01['dot'] == 'rgb(22, 163, 74)', (s01['bg'], s01['dot']))

        # ---------- 2) 픽셀 색 비교 ----------
        def sample(png, rect, scale=2):
            im = Image.open(png).convert('RGB')
            px = int((rect['x'] + rect['w'] * 0.22) * scale)
            py = int((rect['y'] + rect['h'] * 0.22) * scale)
            return im.getpixel((px, py))

        pix = {}
        for d in ['2026-11-04', '2026-11-21', '2026-11-24', '2026-12-05', '2026-12-02',
                  '2026-12-10', '2026-12-20', '2026-12-09', '2026-12-03']:
            src = nov if d in nov else dec
            png = page_png['nov'] if d in nov else page_png['dec']
            pix[d] = sample(png, src[d]['rect'])
        print('pixel:', pix)
        check('픽셀: 휴무 3곳 동일색', len({pix[d] for d in off_days}) == 1, {d: pix[d] for d in off_days})
        for d in nm_days:
            check('픽셀: ' + d + ' = 휴무색', pix[d] == pix[off_days[0]], (pix[d], pix[off_days[0]]))
        check('픽셀: 12/20 중립(빨강 아님)', pix['2026-12-20'] != pix[off_days[0]], pix['2026-12-20'])
        check('픽셀: 12/9 파랑 ≠ 빨강', pix['2026-12-09'] != pix[off_days[0]], pix['2026-12-09'])
        check('픽셀: 12/3 연두 ≠ 빨강', pix['2026-12-03'] != pix[off_days[0]], pix['2026-12-03'])

        # ---------- 3) 안내문/범례 ----------
        check('범례 오전·오후 유지', '오전' in legend and '오후' in legend, legend)
        check('범례 휴무·이름 없음', '휴무' in legend and '이름' in legend, legend)
        check('안내문: 빨강=휴무이거나 이름 없음', '빨강은 휴무' in foot and '이름이 없는' in foot, foot)
        check('안내문: 옛 "색 없이" 문구 없음', '색 없이' not in foot, foot)

        # ---------- 4) 고른 날짜 = 교대 색 + 진한 윤곽 ----------
        def sel(d):
            page.locator('.cald[data-date="%s"]' % d).click()
            page.wait_for_timeout(900)
            page.keyboard.press('Escape')
            page.wait_for_timeout(400)
            return page.evaluate(STYLE_JS, [d])[d]

        a = sel('2026-12-09')
        check('12/9 선택: 파랑 배경 유지', a['bg'] == PM_BG, (a['cls'], a['bg']))
        check('12/9 선택: 진한 윤곽', is_sel(a['shadow']), a['shadow'])
        check('12/9 선택: 글자 남색(흰 글씨 아님)', a['color'] == INK, a['color'])
        p = os.path.join(OUT, 'baeccha_cal_selected_outline_390.png')
        page.screenshot(path=p)
        page.locator('.cal').first.screenshot(path=os.path.join(OUT, 'baeccha_cal_selected_outline_cal_390.png'))
        p1209 = os.path.join(OUT, 'baeccha_cal_selected_1209_cal_390.png')
        page.locator('.cal').first.screenshot(path=p1209)

        bday = sel('2026-12-10')
        before = page.evaluate(STYLE_JS, ['2026-12-09'])['2026-12-09']
        check('12/10 선택: 빨강 배경 유지', bday['bg'] == RED_BG, (bday['cls'], bday['bg']))
        check('12/10 선택: 진한 윤곽', is_sel(bday['shadow']), bday['shadow'])
        check('12/10 선택: 점 색은 빨강(선택 중엔 숨김, 이전과 같음)',
              bday['dot'] == RED_DOT and bday['dotDisplay'] == 'none', (bday['dot'], bday['dotDisplay']))
        check('12/10 선택 뒤 12/9 원래 파랑으로 복귀',
              before['bg'] == PM_BG and before['shadow'] == allst['2026-12-09']['shadow'] and
              before['dotDisplay'] == 'block',
              (before['bg'], before['shadow'], before['dotDisplay']))
        page.locator('.cal').first.screenshot(path=os.path.join(OUT, 'baeccha_cal_selected_1210_cal_390.png'))

        n20 = sel('2026-12-20')
        check('12/20 선택: 중립 배경 + 윤곽', n20['bg'] == PLAIN_BG and is_sel(n20['shadow']),
              (n20['bg'], n20['shadow']))

        n05 = sel('2026-12-05')
        check('12/5(이름없음) 선택: 빨강 + 윤곽', n05['bg'] == RED_BG and is_sel(n05['shadow']),
              (n05['bg'], n05['shadow']))

        # 오늘(11/30) — 선택 전/후
        page.locator('.calnav').first.click()
        page.wait_for_selector('.cald[data-date="2026-11-30"]', timeout=15000)
        page.wait_for_timeout(2000)
        t_before = page.evaluate(STYLE_JS, ['2026-11-30'])['2026-11-30']
        check('오늘 선택 전: 얇은 오늘 테두리', 'today' in t_before['cls'] and not is_sel(t_before['shadow']) and
              t_before['shadow'] == 'rgb(63, 111, 204) 0px 0px 0px 2px inset', t_before['shadow'])
        t_sel = sel('2026-11-30')
        check('오늘 선택: 선택 윤곽 우선 + 오후 파랑 유지',
              'today' in t_sel['cls'] and is_sel(t_sel['shadow']) and t_sel['bg'] == PM_BG,
              (t_sel['cls'], t_sel['shadow'], t_sel['bg']))
        page.screenshot(path=os.path.join(OUT, 'baeccha_cal_selected_today_390.png'))
        # 해제(다른 날) 후 오늘 테두리 복귀
        sel('2026-11-28')
        t_back = page.evaluate(STYLE_JS, ['2026-11-30'])['2026-11-30']
        check('다른 날 선택 시 오늘 테두리 복귀', t_back['shadow'] == 'rgb(63, 111, 204) 0px 0px 0px 2px inset',
              t_back['shadow'])

        # 달 크기 그대로(레이아웃 흔들림 없음)
        box = page.evaluate("""() => {const c=document.querySelector('.cald'); const r=c.getBoundingClientRect();
          return {w:r.width,h:r.height};}""")
        check('칸 크기 44.86×38 유지', abs(box['h'] - 38) < 0.6 and 44 < box['w'] < 46, box)

        check('콘솔 오류 0건', not errors, errors[:4])
        b.close()

    if httpd:
        httpd.shutdown()
    ok = all(c for _, c in results)
    print('RESULT:', 'PASS' if ok else 'FAIL', '(%d/%d)' % (sum(1 for _, c in results if c), len(results)))
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
