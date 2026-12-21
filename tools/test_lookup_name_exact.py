"""전체 조회 — 기사 이름 정확 일치 검색(자기 회차만) + 차량 번호 검색 유지 + 타이핑 중 0건 침묵 390×844 검증.

사용:
  LD_LIBRARY_PATH=... python3 tools/test_lookup_name_exact.py <URL> [스크린샷 폴더]
"""
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha-name-exact'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
fails = []

MOCK_SR = """
(() => {
  window.__voiceDelay = 900;
  window.__voiceText = '김동우 기사';
  function MockSR() { this.lang=''; this.interimResults=null; this.maxAlternatives=null; this._t=null; }
  MockSR.prototype.start = function () {
    if (this.onstart) this.onstart();
    const self = this;
    this._t = setTimeout(function () {
      if (self.onresult) self.onresult({ results: [[{ transcript: window.__voiceText }]] });
      if (self.onend) self.onend();
    }, window.__voiceDelay);
  };
  MockSR.prototype.stop = function () { clearTimeout(this._t); if (this.onend) this.onend(); };
  window.SpeechRecognition = MockSR;
  window.webkitSpeechRecognition = MockSR;
})();
"""


def check(cond, msg):
    print(('PASS ' if cond else 'FAIL ') + msg)
    if not cond:
        fails.append(msg)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    ctx.add_init_script(MOCK_SR)
    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL, wait_until='networkidle')
    page.wait_for_function('window.__dj && window.__dj.state.booted === true', timeout=15000)

    page.evaluate("() => window.__dj.setTab('lookup')")
    page.evaluate("(o) => window.__dj.lookup(o)", {'date': '2026-12-21', 'route': '189-1', 'shift': 'am', 'find': ''})
    page.wait_for_timeout(500)

    def info():
        return page.evaluate("""() => {
          const vin = document.querySelector('#vehSearch');
          const head = document.querySelector('#listHead');
          const rows = [...document.querySelectorAll('#rows .row.vres')];
          const empty = document.querySelector('#rows .emptybox');
          return {
            active: document.activeElement === vin,
            activeId: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
            val: vin.value,
            head: head ? head.textContent : '',
            headHtml: head ? head.innerHTML : '',
            empty: empty ? empty.innerText.replace(/\\s+/g, ' ').trim() : '',
            rows: rows.length,
            cards: rows.map(r => ({
              route: r.getAttribute('data-route'),
              vno: r.getAttribute('data-vno'),
              text: r.innerText.replace(/\\s+/g, ' ').trim(),
              shifts: [...r.querySelectorAll('.vshift')].map(s => (s.classList.contains('am') ? 'am' : 'pm') + ':' + s.innerText.replace(/\\s+/g, ' ').trim()),
              hits: r.querySelectorAll('.vshift.hit').length
            })),
            hint: document.querySelector('#vehHint').textContent,
            closeShown: !document.querySelector('#vehClose').hidden,
            overX: document.documentElement.scrollWidth - window.innerWidth
          };
        }""")

    vin = page.locator('#vehSearch')

    def clear_type(text, delay=110):
        vin.click()
        page.keyboard.press('Control+a')
        page.keyboard.press('Backspace')
        page.wait_for_timeout(150)
        page.keyboard.type(text, delay=delay)
        page.wait_for_timeout(350)

    # ---------- 0) 기본 ----------
    s = info()
    check('이름은 정확히' in s['hint'], '힌트에 이름 정확 일치 안내: %s' % s['hint'])
    check(s['overX'] <= 0, '기본 화면 가로 넘침 없음 (%s)' % s['overX'])

    # ---------- 1) 김동우: 타이핑 중 '김동' 은 조용히 ----------
    clear_type('김동')
    s = info()
    check(s['active'], "타이핑 중 '김동' 포커스 유지")
    check(s['rows'] == 0, "'김동' 결과 0대 (%d)" % s['rows'])
    check(s['empty'] == '', "'김동' 타이핑 중 0건 안내 없음 (%r)" % s['empty'])
    check(s['head'].strip() == '', "'김동' 타이핑 중 머리글 없음 (%r)" % s['head'])
    page.screenshot(path=os.path.join(OUT, '01_typing_silent_390.png'))

    # '우' 까지 쳐서 김동우 완성
    page.keyboard.type('우', delay=110)
    page.wait_for_timeout(350)
    s = info()
    check(s['val'] == '김동우', "입력값 김동우 (%s)" % s['val'])
    check(s['rows'] == 1, "'김동우' 정확 일치 1대 (%d)" % s['rows'])
    if s['cards']:
        c = s['cards'][0]
        check(c['route'] == '115-1' and c['vno'] == '22' and '93' in c['text'], "'김동우' → 115-1 순번22 차량93 (%s %s)" % (c['route'], c['text'][:50]))
        check(len(c['shifts']) == 1 and c['shifts'][0].startswith('am:') and '김동우' in c['shifts'][0] and '유탄웅' not in c['text'],
              "이름 카드는 자기 교대 칸만(오전 김동우, 짝 기사 없음): %s" % c['shifts'])
        check(c['hits'] == 0, '이름 검색 카드에 hit 강조 없음 (%d)' % c['hits'])
    check('김동우1' not in s['head'], '검색어 표시에 김동우1 없음')
    page.screenshot(path=os.path.join(OUT, '02_kimdongwoo_390.png'))

    # Enter → 실행·blur
    page.keyboard.press('Enter')
    page.wait_for_timeout(300)
    s = info()
    check(not s['active'], 'Enter 후 포커스 빠짐: %s' % s['activeId'])
    check(s['activeId'] == 'BODY', 'Enter 후 activeElement=body (%s)' % s['activeId'])
    check(s['rows'] == 1 and s['val'] == '김동우', 'Enter 후 결과 유지')

    # Enter 후 2초 동안 입력칸에 포커스가 되돌아오지 않는다
    page.evaluate("""() => {
      window.__focusLog = [];
      window.__focusTimer = setInterval(() => {
        const a = document.activeElement;
        window.__focusLog.push(a ? (a.id || a.tagName) : 'none');
      }, 100);
    }""")
    page.wait_for_timeout(2000)
    flog = page.evaluate("() => { clearInterval(window.__focusTimer); return window.__focusLog; }")
    check(all(x != 'vehSearch' for x in flog), 'Enter 후 2초간 입력칸 재포커스 없음 (%s)' % sorted(set(flog)))

    # ---------- 1b) 안드로이드 한글 조합 중 Enter(isComposing·keyCode 229) ----------
    clear_type('김동우')
    s = info()
    check(s['active'], '조합 Enter 전 입력칸 포커스')
    page.evaluate("""() => {
      const vin = document.querySelector('#vehSearch');
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: true });
      try { Object.defineProperty(ev, 'keyCode', { get: () => 229 }); } catch (e) {}
      try { Object.defineProperty(ev, 'isComposing', { get: () => true }); } catch (e) {}
      vin.dispatchEvent(ev);
    }""")
    page.wait_for_timeout(300)
    s = info()
    check(s['rows'] == 1 and s['val'] == '김동우', 'isComposing Enter 후에도 검색 실행·결과 유지 (rows=%d)' % s['rows'])
    check(s['activeId'] == 'BODY', 'isComposing Enter 후 activeElement=body (%s)' % s['activeId'])

    # ---------- 1c) 검색 버튼 클릭 후 2초간 재포커스 없음 ----------
    clear_type('김동우1')
    page.locator('#vehGo').click()
    page.wait_for_timeout(200)
    page.evaluate("""() => {
      window.__focusLog2 = [];
      window.__focusTimer2 = setInterval(() => {
        const a = document.activeElement;
        window.__focusLog2.push(a ? (a.id || a.tagName) : 'none');
      }, 100);
    }""")
    page.wait_for_timeout(2000)
    flog2 = page.evaluate("() => { clearInterval(window.__focusTimer2); return window.__focusLog2; }")
    check(all(x != 'vehSearch' for x in flog2), '검색 버튼 후 2초간 입력칸 재포커스 없음 (%s)' % sorted(set(flog2)))

    # ---------- 2) 김동우1 ----------
    clear_type('김동우1')
    s = info()
    check(s['rows'] == 1, "'김동우1' 1대 (%d)" % s['rows'])
    if s['cards']:
        c = s['cards'][0]
        check(c['route'] == '189' and c['vno'] == '20' and '02' in c['text'], "'김동우1' → 189 순번20 차량02 (%s %s)" % (c['route'], c['text'][:50]))
        check(len(c['shifts']) == 1 and c['shifts'][0].startswith('am:') and '김동우1' in c['shifts'][0] and '오송택' not in c['text'],
              "김동우1 카드 자기 칸만: %s" % c['shifts'])
    page.screenshot(path=os.path.join(OUT, '03_kimdongwoo1_390.png'))

    # ---------- 3) 박병수 ----------
    clear_type('박병수')
    s = info()
    check(s['rows'] == 1, "'박병수' 1대 (%d)" % s['rows'])
    if s['cards']:
        c = s['cards'][0]
        check(c['route'] == '189-1' and c['vno'] == '7' and '64' in c['text'], "박병수 → 189-1 순번7 차량64 (%s %s)" % (c['route'], c['text'][:60]))
        check(len(c['shifts']) == 1 and c['shifts'][0].startswith('am:') and '박병수' in c['shifts'][0],
              '박병수 카드 오전 한 칸만: %s' % c['shifts'])
        check('임성민' not in c['text'] and not any(x.startswith('pm:') for x in c['shifts']),
              '박병수 카드에 짝 기사(임성민 오후) 칸 없음: %s' % c['text'][:80])
    page.screenshot(path=os.path.join(OUT, '04_parkbyeongsu_390.png'))

    # ---------- 4) 부분 이름 '병수' — 타이핑 중 침묵, Enter 후 0건 안내 ----------
    clear_type('병수')
    s = info()
    check(s['rows'] == 0 and s['empty'] == '' and s['head'].strip() == '', "'병수' 타이핑 중 조용함 (rows=%d empty=%r head=%r)" % (s['rows'], s['empty'], s['head']))
    check(s['active'], "'병수' 타이핑 중 포커스 유지")
    page.locator('#vehGo').click()
    page.wait_for_timeout(300)
    s = info()
    check('‘병수’ 기사님이 타는 차량이 없습니다' in s['empty'], '검색 버튼 후 0건 안내: %r' % s['empty'][:80])
    check('정확히' in s['empty'], '0건 안내에 정확 일치 언급: %r' % s['empty'])
    check(not s['active'], '검색 버튼 후 포커스 빠짐: %s' % s['activeId'])
    check(s['activeId'] == 'BODY', '검색 버튼 후 activeElement=body (%s)' % s['activeId'])
    page.screenshot(path=os.path.join(OUT, '05_partial_none_390.png'))

    # ---------- 5) 차량 번호 64 회귀 — 오전·오후 두 칸 모두 ----------
    clear_type('64', delay=90)
    s = info()
    check(s['rows'] >= 1, "'64' 차량 검색 결과 %d대" % s['rows'])
    card64 = [c for c in s['cards'] if c['route'] == '189-1' and c['vno'] == '7']
    check(bool(card64), "'64' 결과에 189-1 순번7 차량64 포함")
    if card64:
        c = card64[0]
        check(len(c['shifts']) == 2, "'64' 카드에 오전·오후 두 칸 (%d): %s" % (len(c['shifts']), c['shifts']))
        check(any(x.startswith('am:') and '박병수' in x for x in c['shifts']) and any(x.startswith('pm:') and '임성민' in x for x in c['shifts']),
              "'64' 카드 오전 박병수·오후 임성민: %s" % c['shifts'])
        check(c['hits'] == 0, '번호 검색 카드에 hit 강조 없음')
    page.keyboard.press('Enter')
    page.wait_for_timeout(250)
    s = info()
    check(not s['active'] and s['rows'] >= 1, 'Enter 후 blur·결과 유지')
    page.screenshot(path=os.path.join(OUT, '06_vehicle_64_two_shifts_390.png'))

    # ---------- 6) 음성 검색 '김동우 기사' → 정확 일치 1대 ----------
    page.evaluate("() => { window.__voiceText = '김동우 기사.'; }")
    page.locator('#vehMic').click()
    page.wait_for_timeout(1500)
    s = info()
    check(s['val'] == '김동우', "음성 '김동우 기사.' → '김동우' (%s)" % s['val'])
    check(s['rows'] == 1 and s['cards'] and s['cards'][0]['route'] == '115-1', "음성 '김동우' 정확 일치 1대 (%d)" % s['rows'])
    check(not s['active'], '음성 검색 후 포커스 빠짐')
    check(s['activeId'] == 'BODY', '음성 검색 후 activeElement=body (%s)' % s['activeId'])
    check('찾았어요' in s['hint'], '음성 완료 안내: %s' % s['hint'])
    page.screenshot(path=os.path.join(OUT, '07_voice_kimdongwoo_390.png'))

    # ---------- 7) 날짜 ◀ ▶ blur·실행 상태 ----------
    vin.focus()
    page.wait_for_timeout(150)
    page.evaluate("""() => {
      const btn = [...document.querySelectorAll('#lookupDate .dnav')].find(b => !b.disabled);
      btn.click();
    }""")
    page.wait_for_timeout(400)
    s = info()
    check(not s['active'], '날짜 ◀ ▶ 후 포커스 빠짐: %s' % s['activeId'])
    check(s['activeId'] == 'BODY', '날짜 ◀ ▶ 후 activeElement=body (%s)' % s['activeId'])
    check(s['val'] == '김동우' and ('‘김동우’ 검색' in s['head'] or s['empty'] != ''), '날짜 이동 후에도 검색 유지(결과 또는 0건 안내)')
    page.screenshot(path=os.path.join(OUT, '08_date_arrow_390.png'))

    # ---------- 8) 검색 닫기 → 기본 복귀 ----------
    page.locator('#vehClose').click()
    page.wait_for_timeout(300)
    s = info()
    check(s['val'] == '' and s['rows'] == 0 and not s['closeShown'], '검색 닫기 → 일반 조회 복귀')
    check('정확히' in s['hint'], '힌트 기본 문구 복귀: %s' % s['hint'])

    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])
    ctx.close()
    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
