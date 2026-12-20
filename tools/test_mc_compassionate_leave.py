"""관리 → 📅 월배차 달력 '위로휴가' 항목 검증 (390×844).

사용:
  BAECCHA_ADMIN_PW='****' python3 tools/test_mc_compassionate_leave.py [base_url] [out_dir]
  - base_url 생략 시 저장소 루트를 로컬 서버로 띄워 검사
  - base_url 을 주면 그 주소(라이브)를 검사
"""
import functools
import http.server
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright
from _pw import admin_pw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = sys.argv[1] if len(sys.argv) > 1 else None
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
PORT = 8796

os.makedirs(OUT, exist_ok=True)
fails = []


def ck(name, cond, extra=''):
    print(('  OK  ' if cond else '  FAIL') + ' ' + name + (('  ' + str(extra)) if extra else ''))
    if not cond:
        fails.append(name)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


CELL_JS = """(day) => {
  const cells = [...document.querySelectorAll('#mcCalGrid .mc-day-cell:not(.empty)')];
  const c = cells[day - 1];
  if (!c) return null;
  const bar = c.querySelector('.mc-bar-shift');
  const cs = getComputedStyle(bar);
  const r = bar.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(bar);
  const tr = range.getBoundingClientRect();
  return {text: bar.textContent, cls: bar.className,
          fontSize: cs.fontSize, letterSpacing: cs.letterSpacing,
          clientW: bar.clientWidth, scrollW: bar.scrollWidth,
          padL: cs.paddingLeft, padR: cs.paddingRight,
          textW: tr.width, boxW: r.width, cellW: c.getBoundingClientRect().width};
}"""


def num(txt):
    d = ''.join(ch for ch in txt if ch.isdigit())
    return int(d) if d else -1


def main():
    httpd = None if BASE else serve()
    url = BASE or ('http://127.0.0.1:%d/' % PORT)
    errors = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul')
        ctx.add_init_script("try{localStorage.clear();localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
        page.goto(url, wait_until='networkidle')
        page.wait_for_timeout(1200)

        ver = page.evaluate("""() => ({
          css: [...document.styleSheets].map(s => s.href).filter(Boolean).map(h => h.split('/').pop()),
          js: [...document.scripts].map(s => s.getAttribute('src')).filter(Boolean)})""")
        print('assets:', ver)

        # 관리 탭 → 비밀번호
        page.get_by_role('button', name='⚙️ 관리').click()
        page.wait_for_timeout(500)
        page.fill('#adminPw', admin_pw())
        page.click('#adminGo')
        page.wait_for_selector('#mcCalGrid .mc-day-cell', timeout=10000)
        page.wait_for_timeout(500)

        # 1) 빠른 칩
        chips = page.eval_on_selector_all('#mcQuickCus .mc-quick-chip', 'els => els.map(e => [e.dataset.ov, e.textContent.trim()])')
        print('chips:', chips)
        ck('빠른 칩 순서: 대휴·대무A·대무P·연차·위로휴가·교육',
           [c[0] for c in chips] == ['대휴', '대무A', '대무P', '연차', '위로휴가', '교육'], chips)
        ck('위로휴가 칩 라벨', any(c == ['위로휴가', '위로휴가'] for c in chips), chips)

        ym = page.evaluate("() => { const m = document.querySelector('#mcMonthLabel').textContent.match(/(\\d+)년 (\\d+)월/); return m[1] + '-' + (m[2].length < 2 ? '0' : '') + m[2]; }")
        veh = page.eval_on_selector('#mcVehSelect', 'e => e.value')
        print('month/veh:', ym, veh)

        # 2) 위로휴가 지정 전 상태
        before = page.evaluate("""() => ({
          work: document.querySelector('#mcStWork').textContent,
          a: document.querySelector('#mcStA').textContent,
          p: document.querySelector('#mcStP').textContent,
          off: document.querySelector('#mcStOff').textContent})""")
        print('before:', before)

        # 휴무가 아닌 날(3일) 고르기
        page.locator('#mcCalGrid .mc-day-cell:not(.empty)').nth(2).click()
        page.wait_for_timeout(300)
        print('selected meta:', page.locator('#mcDetMeta').text_content())
        b3 = page.evaluate(CELL_JS, 3)
        print('cell3 before:', b3)

        page.screenshot(path=os.path.join(OUT, 'mc-compassionate-before-390.png'))

        # 3) 위로휴가 칩 탭
        page.locator('#mcQuickCus .mc-quick-chip', has_text='위로휴가').click()
        page.wait_for_timeout(400)

        after = page.evaluate("""() => ({
          work: document.querySelector('#mcStWork').textContent,
          a: document.querySelector('#mcStA').textContent,
          p: document.querySelector('#mcStP').textContent,
          off: document.querySelector('#mcStOff').textContent})""")
        print('after:', after)

        ov = page.evaluate("(k) => localStorage.getItem(k)", 'mc_ov_%s_%s' % (ym, veh))
        print('override:', ov)
        ck('저장값 = 위로휴가', ov is not None and '"3":"위로휴가"' in ov, ov)

        cell = page.evaluate(CELL_JS, 3)
        print('cell3 after:', cell)
        ck('칸 막대 글자 = 위로휴가', cell and cell['text'] == '위로휴가', cell and cell['text'])
        ck('칸 막대 클래스 CUS long', cell and 'CUS' in cell['cls'] and 'long' in cell['cls'], cell and cell['cls'])
        ck('글자 크기 10.5px', cell and cell['fontSize'] == '10.5px', cell and cell['fontSize'])
        ck('자간 -0.04em (-0.42px)', cell and abs(float(cell['letterSpacing'].replace('px', '')) + 0.42) < 0.02,
           cell and cell['letterSpacing'])
        ck('말줄임 없음 (scrollWidth ≤ clientWidth)', cell and cell['scrollW'] <= cell['clientW'], cell and (cell['scrollW'], cell['clientW']))
        ck('글자 폭이 막대 안에 들어감', cell and cell['textW'] <= cell['clientW'] + 0.5, cell and (round(cell['textW'], 2), cell['clientW']))

        ck('휴무 일수 +1', num(after['off']) == num(before['off']) + 1, (before['off'], after['off']))
        ck('근무 일수 -1', num(after['work']) == num(before['work']) - 1, (before['work'], after['work']))

        meta = page.locator('#mcDetMeta').text_content()
        ck('상세 카드에 위로휴가 표시', '위로휴가' in meta, meta)
        ck('직접 입력칸 비어 있음(기본값 제외)', page.input_value('#mcInCustomOv') == '', page.input_value('#mcInCustomOv'))
        act = page.locator('#mcQuickCus .mc-quick-chip.active').all_text_contents()
        ck('위로휴가 칩 활성', [t.strip() for t in act] == ['위로휴가'], act)

        page.screenshot(path=os.path.join(OUT, 'mc-compassionate-after-390.png'))
        page.locator('#mcCalGrid').screenshot(path=os.path.join(OUT, 'mc-compassionate-cal-390.png'))

        # 4) 이름에 '휴가'가 들어간 직접 입력도 휴무로 집계되는지
        page.fill('#mcInCustomOv', '경조휴가')
        page.click('#mcBtnCustomOv')
        page.wait_for_timeout(400)
        after2 = page.evaluate("""() => ({work: document.querySelector('#mcStWork').textContent,
          off: document.querySelector('#mcStOff').textContent})""")
        ck('직접 입력 경조휴가도 휴무 일수 유지(+1)', num(after2['off']) == num(before['off']) + 1 and num(after2['work']) == num(before['work']) - 1,
           (before, after2))
        cell2 = page.evaluate(CELL_JS, 3)
        ck('경조휴가 칸 표시', cell2 and cell2['text'] == '경조휴가', cell2 and cell2['text'])

        # 5) 자동복원으로 되돌리기 + 저장 흔적 정리
        page.locator('#mcOvRow .mc-btn-pill', has_text='자동복원').click()
        page.wait_for_timeout(400)
        restored = page.evaluate("""() => ({work: document.querySelector('#mcStWork').textContent,
          off: document.querySelector('#mcStOff').textContent})""")
        ck('자동복원 후 원래 집계', restored == {'work': before['work'], 'off': before['off']}, restored)
        cell3 = page.evaluate(CELL_JS, 3)
        ck('자동복원 후 원래 칸', cell3 and cell3['text'] != '위로휴가' and cell3['text'] != '경조휴가', cell3 and cell3['text'])
        page.evaluate("() => { Object.keys(localStorage).filter(k => k.indexOf('mc_ov_') === 0).forEach(k => localStorage.removeItem(k)); }")

        print('CONSOLE ERRORS:', len(errors))
        for e in errors[:8]:
            print('  !', e)
        ck('콘솔 오류 0건', len(errors) == 0, errors[:3])
        b.close()

    if httpd:
        httpd.shutdown()
    print('\nRESULT:', 'ALL PASS' if not fails else ('FAIL %d -> %s' % (len(fails), ', '.join(fails))))
    return 0 if not fails else 1


if __name__ == '__main__':
    sys.exit(main())
