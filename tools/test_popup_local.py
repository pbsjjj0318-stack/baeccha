"""전체 조회 달력에서 날짜를 눌렀을 때 '내 배차' 팝업 동작을 로컬 서버로 검사한다.

사용: LD_LIBRARY_PATH=/workspace/tmpdeps/root/usr/lib/x86_64-linux-gnu:/workspace/tmpdeps/root/lib/x86_64-linux-gnu \
      python3 tools/test_popup_local.py [출력폴더]
"""
import functools
import http.server
import json
import os
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'downloads', 'popup_local')
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
PORT = 8791

os.makedirs(OUT, exist_ok=True)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    handler = functools.partial(Quiet, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), handler)
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd


results = []


def check(label, cond, extra=''):
    results.append((label, bool(cond)))
    print(('OK   ' if cond else 'FAIL ') + label + (('  -> ' + str(extra)) if extra and not cond else ''))


def main():
    httpd = serve()
    errors = []
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True)
        ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');localStorage.setItem('dj_person_v1','박병수');}catch(e){}")
        page = ctx.new_page()
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        page.goto('http://127.0.0.1:%d/' % PORT, wait_until='networkidle')
        page.wait_for_timeout(1500)

        # 내 배차 탭 정상 (popup 없음)
        check('최초 진입에 팝업 없음', page.locator('#dayPopup').is_hidden())
        page.screenshot(path=os.path.join(OUT, 'a_mine.png'))

        # 전체 조회 탭
        page.get_by_role('button', name='🔎 전체 조회').click()
        page.wait_for_timeout(1200)
        check('탭 진입만으로는 팝업 없음', page.locator('#dayPopup').is_hidden())

        # 달 이동(▶)으로는 팝업이 뜨지 않는다 (오늘 날짜와 상관없이: 이동 뒤 원래 달로 돌아온다)
        calmonth = page.locator('.calmonth').first
        month0 = calmonth.inner_text()
        check('12월 달력', '12월' in month0, month0)
        page.locator('.calnav').nth(1).click()
        page.wait_for_timeout(900)
        check('월 이동(▶)만으로는 팝업 없음', page.locator('#dayPopup').is_hidden())
        check('월 이동(▶) 동작', calmonth.inner_text() != month0, calmonth.inner_text())
        page.locator('.calnav').nth(0).click()
        page.wait_for_timeout(900)
        check('월 이동(◀)로 12월 복귀', calmonth.inner_text() == month0, calmonth.inner_text())

        # 노선/오전오후 칩 클릭은 팝업을 띄우지 않는다
        page.locator('#routeChips .chip:not([disabled])').first.click()
        page.wait_for_timeout(500)
        page.locator('#shiftSeg button[data-shift="pm"]').click()
        page.wait_for_timeout(500)
        check('노선·오전오후 칩으로는 팝업 없음', page.locator('#dayPopup').is_hidden())

        # 12/3 클릭
        cell = page.locator('.cald[data-date="2026-12-03"]')
        cell.click()
        page.wait_for_timeout(1200)
        check('12/3 클릭 시 팝업 표시', page.locator('#dayPopup').is_visible())
        sub = page.locator('#dayPopupSub').inner_text()
        check('팝업 제목 12월 3일 (목) · 박병수 님', '12월 3일 (목)' in sub and '박병수' in sub, sub)
        body = page.locator('#dayPopupBody').inner_text()
        check('팝업 안에 날짜 표시', '12월 3일 (목)' in page.locator('#dayPopup').inner_text())
        check('팝업 본문: 순번 11', '순번 11' in body, body[:120])
        check('팝업 본문: 오전 배지', '오전' in body)
        check('팝업 본문: 노선·차량', '번 ·' in body and '차량' in body, body[:160])
        # 아래 전체 배차표는 그대로
        head = page.locator('#listHead').inner_text()
        check('아래 배차표 그대로 렌더', '번 ·' in head and '대' in head, head)
        check('달력 선택 표시 그대로', page.locator('.cald.on[data-date="2026-12-03"]').count() == 1)
        rows = page.locator('#rows .row')
        check('아래 배차표 줄 수 > 1', rows.count() > 1, rows.count())
        shot = os.path.join(OUT, 'b_popup_1203.png')
        page.screenshot(path=shot)
        print('saved', shot)

        # 날짜를 한 번 눌렀을 때 곧바로 큰 글씨로 펼쳐진 팝업 (작은 목록 단계 없음)
        opened = page.locator('#dayPopupBody .citem.open')
        check('팝업 여는 순간 회차 줄이 펼쳐짐(.citem.open)', opened.count() >= 1, opened.count())
        check('팝업에 작은 목록(.ctrips) 없음', page.locator('#dayPopupBody .ctrips').count() == 0,
              page.locator('#dayPopupBody .ctrips').count())
        check('팝업에 접기 버튼(.citem.tap) 없음', page.locator('#dayPopupBody .citem.tap').count() == 0)
        big = page.locator('#dayPopupBody .cbig').first
        check('팝업 큰 글씨 회차 보임(.cbig)', big.is_visible())
        big_txt = big.inner_text()
        check('팝업 큰 글씨에 회차 시간', '회' in big_txt and ':' in big_txt, big_txt[:80])
        fs = big.locator('strong').first.evaluate('el => getComputedStyle(el).fontSize')
        check('팝업 회차 글씨 25px', fs == '25px', fs)
        # 회차 줄을 다시 눌러도 작아지지 않는다
        page.locator('#dayPopupBody .citem').first.click(position={'x': 20, 'y': 8})
        page.wait_for_timeout(300)
        check('다시 눌러도 펼친 채', page.locator('#dayPopupBody .citem.open').count() == opened.count()
              and page.locator('#dayPopupBody .cbig').first.is_visible())

        # 닫기 버튼
        page.locator('#dayPopupClose').click()
        page.wait_for_timeout(400)
        check('닫기(×) 동작', page.locator('#dayPopup').is_hidden())
        check('닫은 뒤 아래 배차표 유지', page.locator('#rows .row').count() > 1)

        # 다시 열고 Escape
        page.locator('.cald[data-date="2026-12-04"]').click()
        page.wait_for_timeout(800)
        check('12/4 팝업', page.locator('#dayPopup').is_visible())
        page.keyboard.press('Escape')
        page.wait_for_timeout(300)
        check('Escape 닫기', page.locator('#dayPopup').is_hidden())

        # 휴무일(12/2)
        page.locator('.cald[data-date="2026-12-02"]').click()
        page.wait_for_timeout(800)
        body2 = page.locator('#dayPopupBody').inner_text()
        check('12/2 휴무 팝업', page.locator('#dayPopup').is_visible() and '휴무' in body2, body2[:120])
        page.screenshot(path=os.path.join(OUT, 'b2_popup_off.png'))
        # 배경 눌러 닫기
        page.locator('.modalbackdrop').click(position={'x': 12, 'y': 12})
        page.wait_for_timeout(300)
        check('배경 클릭 닫기', page.locator('#dayPopup').is_hidden())

        # 표가 없는 미래 날짜(12/20)
        page.locator('.cald[data-date="2026-12-20"]').click()
        page.wait_for_timeout(900)
        body3 = page.locator('#dayPopupBody').inner_text()
        check('자료 없는 날 안내', page.locator('#dayPopup').is_visible() and ('아직' in body3), body3[:140])
        page.screenshot(path=os.path.join(OUT, 'c_popup_nodata.png'))
        page.locator('#dayPopupClose').click()
        page.wait_for_timeout(300)

        # 팝업이 열린 채로 탭을 누를 수는 없고(모달), 닫으면 다른 탭 정상
        page.locator('.cald[data-date="2026-12-01"]').click()
        page.wait_for_timeout(700)
        page.keyboard.press('Escape')
        page.wait_for_timeout(300)
        page.locator('#routeChips .chip:not([disabled])').first.click()
        page.wait_for_timeout(400)
        check('팝업 닫힌 뒤 칩 조작에 팝업 안 뜸', page.locator('#dayPopup').is_hidden())
        page.get_by_role('button', name='🍚 주간 식단표').click()
        page.wait_for_timeout(900)
        check('주간 식단표 탭 정상', page.locator('#dayPopup').is_hidden() and page.locator('#menuDays .mcard').count() > 0)
        page.screenshot(path=os.path.join(OUT, 'd_menu.png'))
        page.get_by_role('button', name='🚌 내 배차').click()
        page.wait_for_timeout(900)
        check('내 배차 탭 정상', page.locator('#mine .card').count() > 0)
        page.screenshot(path=os.path.join(OUT, 'e_mine_back.png'))
        # 내 배차 탭 카드의 기존 접기/펼치기는 그대로
        mine_row = page.locator('#mine .citem.tap').first
        check('내 배차 카드에 접기/펼치기(.citem.tap) 있음', page.locator('#mine .citem.tap').count() >= 1)
        check('내 배차 카드는 처음엔 작은 목록', not mine_row.evaluate("el => el.classList.contains('open')"))
        check('내 배차 카드 작은 목록(.ctrips) 있음', page.locator('#mine .citem.tap .ctrips').first.is_visible())
        mine_row.click()
        page.wait_for_timeout(300)
        check('내 배차 카드 누르면 큰 글씨', mine_row.evaluate("el => el.classList.contains('open')")
              and page.locator('#mine .citem.tap .cbig').first.is_visible())
        mine_row.click()
        page.wait_for_timeout(300)
        check('내 배차 카드 다시 누르면 원래대로', not mine_row.evaluate("el => el.classList.contains('open')")
              and page.locator('#mine .citem.tap .ctrips').first.is_visible())

        # 오늘(11/30, 오후)과 12/6(차량 다른 날) 팝업 화면
        page.get_by_role('button', name='🔎 전체 조회').click()
        page.wait_for_timeout(800)
        if page.locator('.cald[data-date="2026-11-30"]').count() == 0:
            page.locator('.calnav').first.click()
            page.wait_for_timeout(800)
        page.locator('.cald[data-date="2026-11-30"]').click()
        page.wait_for_timeout(900)
        t30 = page.locator('#dayPopupBody').inner_text()
        check('11/30(오늘) 오후 팝업', page.locator('#dayPopup').is_visible() and '오후' in t30, t30[:160])
        page.screenshot(path=os.path.join(OUT, 'f_popup_today.png'))
        page.keyboard.press('Escape')
        page.wait_for_timeout(300)

        # 같은 날짜를 또 누르면 다시 열린다
        page.get_by_role('button', name='🔎 전체 조회').click()
        page.wait_for_timeout(900)
        page.locator('.cald[data-date="2026-11-27"]').click()
        page.wait_for_timeout(800)
        check('다시 날짜 클릭 시 다시 열림', page.locator('#dayPopup').is_visible())

        check('콘솔 오류 0건', not errors, errors[:4])
        b.close()

        # 이름을 안 고른 새 기기: 날짜를 눌러도 팝업은 뜨지 않고 안내만
        b2 = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
        c2 = b2.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                            is_mobile=True, has_touch=True)
        p2 = c2.new_page()
        err2 = []
        p2.on('pageerror', lambda e: err2.append(str(e)))
        p2.goto('http://127.0.0.1:%d/' % PORT, wait_until='networkidle')
        p2.wait_for_timeout(1500)
        # 첫 실행 이름 시트는 닫고 전체 조회로
        if p2.locator('#sheetWrap').is_visible():
            p2.locator('#sheetWrap .sheetclose').click()
            p2.wait_for_timeout(400)
        p2.get_by_role('button', name='🔎 전체 조회').click()
        p2.wait_for_timeout(1000)
        p2.locator('.cald.has').first.click()
        p2.wait_for_timeout(900)
        check('이름 미선택이면 팝업 안 뜸', p2.locator('#dayPopup').is_hidden())
        check('이름 미선택 콘솔 오류 0건', not err2, err2[:3])
        b2.close()
    httpd.shutdown()
    ok = all(r[1] for r in results)
    print('RESULT:', 'PASS' if ok else 'FAIL')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
