"""전체 조회 — 차량 번호·기사 이름 검색 + 음성 검색 + 검색 시 자판(blur) 내리기 390×844 검증.

사용:
  LD_LIBRARY_PATH=... python3 tools/test_lookup_name_voice.py <URL> [스크린샷 폴더]
"""
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha-name-voice'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
fails = []

MOCK_SR = """
(() => {
  window.__voiceDelay = 900;
  window.__voiceText = '64번';
  window.__voiceMode = 'ok';
  window.__srLog = [];
  function MockSR() {
    this.lang = '';
    this.interimResults = null;
    this.maxAlternatives = null;
    this._t = null;
    window.__lastSR = this;
  }
  MockSR.prototype.start = function () {
    window.__srLog.push({ lang: this.lang, interimResults: this.interimResults, maxAlternatives: this.maxAlternatives });
    if (this.onstart) this.onstart();
    const self = this;
    this._t = setTimeout(function () {
      if (window.__voiceMode === 'denied') {
        if (self.onerror) self.onerror({ error: 'not-allowed' });
        if (self.onend) self.onend();
        return;
      }
      if (self.onresult) self.onresult({ results: [[{ transcript: window.__voiceText }]] });
      if (self.onend) self.onend();
    }, window.__voiceDelay);
  };
  MockSR.prototype.stop = function () {
    clearTimeout(this._t);
    if (this.onerror) this.onerror({ error: 'aborted' });
    if (this.onend) this.onend();
  };
  window.SpeechRecognition = MockSR;
  window.webkitSpeechRecognition = MockSR;
})();
"""

NO_SR = """
(() => {
  try { delete window.SpeechRecognition; } catch (e) {}
  try { delete window.webkitSpeechRecognition; } catch (e) {}
  window.SpeechRecognition = undefined;
  window.webkitSpeechRecognition = undefined;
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
          const mic = document.querySelector('#vehMic');
          const go = document.querySelector('#vehGo');
          const head = document.querySelector('#listHead');
          const hint = document.querySelector('#vehHint');
          const rows = [...document.querySelectorAll('#rows .row.vres')];
          const label = document.querySelector('#viewLookup .vlabel span');
          return {
            active: document.activeElement === vin,
            activeId: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null,
            val: vin.value,
            head: head ? head.textContent : '',
            hint: hint ? hint.textContent : '',
            hintCls: hint ? hint.className : '',
            rows: rows.length,
            firstRow: rows.length ? rows[0].innerText.replace(/\\s+/g, ' ').trim() : '',
            hitShifts: document.querySelectorAll('#rows .vshift.hit').length,
            micOn: mic ? mic.classList.contains('on') : null,
            micBg: mic ? getComputedStyle(mic).backgroundColor : null,
            goVisible: go ? go.getBoundingClientRect().width > 0 : null,
            micVisible: mic ? mic.getBoundingClientRect().width > 0 : null,
            label: label ? label.textContent : '',
            placeholder: vin.getAttribute('placeholder'),
            enterkeyhint: vin.getAttribute('enterkeyhint'),
            searching: document.querySelector('#viewLookup').classList.contains('searching'),
            closeShown: !document.querySelector('#vehClose').hidden,
            overX: document.documentElement.scrollWidth - window.innerWidth
          };
        }""")

    # ---------- 0) 기본 화면 ----------
    s = info()
    check(s['micVisible'] and s['goVisible'], '마이크·검색 버튼 보임')
    check('기사 이름' in s['label'], '라벨에 기사 이름 안내 (%s)' % s['label'])
    check('이름' in (s['placeholder'] or '') and '64' in (s['placeholder'] or ''), 'placeholder 에 이름·예시 안내 (%s)' % s['placeholder'])
    check(s['enterkeyhint'] == 'search', '입력칸 enterkeyhint=search')
    check(s['overX'] <= 0, '기본 화면 가로 넘침 없음 (%s)' % s['overX'])
    page.screenshot(path=os.path.join(OUT, '01_lookup_default_390.png'))

    # ---------- 1) 차량 번호 타이핑 ----------
    vin = page.locator('#vehSearch')
    vin.click()
    page.keyboard.type('64', delay=80)
    page.wait_for_timeout(400)
    s = info()
    check(s['val'] == '64', '차량번호 입력값 64 (%s)' % s['val'])
    check(s['active'], '타이핑 중에는 포커스 유지(자판 안 내려감)')
    check(s['rows'] >= 1, '차량번호 64 결과 %d대' % s['rows'])
    check('‘64’ 검색' in s['head'] and ('%d대' % s['rows']) in s['head'], '결과 머리글: %s' % s['head'])
    check('64' in s['firstRow'], '첫 결과 카드에 64번 차량 (%s)' % s['firstRow'][:60])
    check(s['searching'] and s['closeShown'], '검색 중 상태·검색 닫기 버튼 표시')
    page.screenshot(path=os.path.join(OUT, '02_vehicle_64_390.png'))

    # Enter → blur
    page.keyboard.press('Enter')
    page.wait_for_timeout(300)
    s = info()
    check(not s['active'], 'Enter 후 입력칸에서 포커스 빠짐(자판 닫힘): %s' % s['activeId'])
    check(s['rows'] >= 1 and s['val'] == '64', 'Enter 후에도 검색 결과 유지')

    # ---------- 2) 기사 이름 검색 ----------
    vin.click()
    page.keyboard.press('Control+a')
    page.keyboard.press('Backspace')
    page.wait_for_timeout(200)
    page.keyboard.type('박병수', delay=120)
    page.wait_for_timeout(500)
    s = info()
    check(s['val'] == '박병수', '기사 이름 입력값 박병수 (%s)' % s['val'])
    check(s['active'], '이름 타이핑 중에는 포커스 유지')
    check(s['rows'] >= 1, '이름 박병수 결과 %d대' % s['rows'])
    check('‘박병수’ 검색' in s['head'], '이름 결과 머리글: %s' % s['head'])
    check('박병수' in s['firstRow'], '이름 결과 카드에 박병수 (%s)' % s['firstRow'][:80])
    check(s['hitShifts'] >= 1, '이름이 맞은 교대 칸 표시 %d개' % s['hitShifts'])
    page.screenshot(path=os.path.join(OUT, '03_name_park_390.png'))

    # 부분 이름 '병수'
    page.keyboard.press('Control+a')
    page.keyboard.type('병수', delay=120)
    page.wait_for_timeout(500)
    s = info()
    check(s['rows'] >= 1 and '‘병수’ 검색' in s['head'], '부분 이름 병수 결과 %d대 · %s' % (s['rows'], s['head']))

    # 검색 버튼 → blur
    page.locator('#vehGo').click()
    page.wait_for_timeout(250)
    s = info()
    check(not s['active'], '검색 버튼 클릭 후 포커스 빠짐(자판 닫힘): %s' % s['activeId'])
    check(s['rows'] >= 1 and s['val'] == '병수', '검색 버튼 후 결과·검색어 유지')

    # ---------- 3) 음성 검색 ----------
    page.evaluate("() => { window.__voiceText = '64번'; window.__voiceDir = 1; }")
    page.locator('#vehMic').click()
    page.wait_for_timeout(520)   # 300ms 후 launch → onstart → '말씀하세요...' 상태
    s = info()
    check(s['micOn'] is True, '음성 듣는 중 마이크 활성 스타일')
    check(s['hint'] == '말씀하세요...', '음성 듣는 중 안내: %s' % s['hint'])
    check('on' in s['hintCls'], '안내 강조 클래스 on')
    page.screenshot(path=os.path.join(OUT, '04_voice_listening_390.png'))
    page.wait_for_timeout(900)   # 결과 콜백
    s = info()
    check(s['val'] == '64', "'64번' → '64' 로 정리 (%s)" % s['val'])
    check('‘64’ 검색' in s['head'] and s['rows'] >= 1, "음성 '64번' 검색 결과 %d대 · %s" % (s['rows'], s['head']))
    check(not s['active'], '음성 검색 후 포커스 빠짐(자판 닫힘): %s' % s['activeId'])
    check(s['micOn'] is False, '음성 끝나면 마이크 활성 스타일 해제')
    check(s['hint'] == '‘64’ 으로 찾았어요.', '음성 검색 완료 안내: %s' % s['hint'])
    srlog = page.evaluate("() => window.__srLog[window.__srLog.length - 1]")
    check(srlog == {'lang': 'ko-KR', 'interimResults': False, 'maxAlternatives': 1},
          'SpeechRecognition 옵션 ko-KR·interimResults=false·maxAlternatives=1 (%s)' % srlog)
    page.screenshot(path=os.path.join(OUT, '05_voice_64_result_390.png'))

    page.evaluate("() => { window.__voiceText = '박병수 기사.'; }")
    page.locator('#vehMic').click()
    page.wait_for_timeout(1500)
    s = info()
    check(s['val'] == '박병수', "'박병수 기사.' → '박병수' 로 정리 (%s)" % s['val'])
    check('‘박병수’ 검색' in s['head'] and s['rows'] >= 1, "음성 '박병수 기사' 검색 결과 %d대 · %s" % (s['rows'], s['head']))
    check(not s['active'], '음성 이름 검색 후 포커스 빠짐')
    page.screenshot(path=os.path.join(OUT, '06_voice_name_result_390.png'))

    # 권한 거부
    page.evaluate("() => { window.__voiceMode = 'denied'; }")
    page.locator('#vehMic').click()
    page.wait_for_timeout(1500)
    s = info()
    check('허용' in s['hint'], '권한 거부 안내: %s' % s['hint'])
    check(s['micOn'] is False, '권한 거부 후 마이크 활성 해제')
    page.evaluate("() => { window.__voiceMode = 'ok'; }")

    # ---------- 4) 날짜 ◀ ▶ 클릭 시 blur ----------
    page.locator('#vehSearch').focus()
    page.wait_for_timeout(150)
    prev_active = page.evaluate("() => document.activeElement === document.querySelector('#vehSearch')")
    check(prev_active, '날짜 화살표 전 입력칸 포커스')
    page.evaluate("""() => {
      const btn = [...document.querySelectorAll('#lookupDate .dnav')].find(b => !b.disabled);
      btn.click();
    }""")
    page.wait_for_timeout(300)
    s = info()
    check(not s['active'], '날짜 ◀ ▶ 후 포커스 빠짐(자판 닫힘): %s' % s['activeId'])

    # 검색 닫기 → 일반 조회 복귀
    page.locator('#vehClose').click()
    page.wait_for_timeout(300)
    s = info()
    check(s['val'] == '' and not s['searching'] and s['rows'] == 0, '검색 닫기 → 일반 조회 복귀')
    check('찾습니다' in s['hint'] and '기사 이름' in s['hint'], '힌트 기본 문구 복귀: %s' % s['hint'])

    check(not errors, '콘솔 에러 0건 (%s)' % errors[:3])
    ctx.close()

    # ---------- 5) 미지원 브라우저 ----------
    ctx2 = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                         is_mobile=True, has_touch=True)
    ctx2.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    ctx2.add_init_script(NO_SR)
    p2 = ctx2.new_page()
    errs2 = []
    p2.on('pageerror', lambda e: errs2.append(str(e)))
    p2.goto(URL, wait_until='networkidle')
    p2.wait_for_function('window.__dj && window.__dj.state.booted === true', timeout=15000)
    p2.evaluate("() => { window.__dj.setTab('lookup'); }")
    p2.wait_for_timeout(400)
    p2.locator('#vehMic').click()
    p2.wait_for_timeout(200)
    hint2 = p2.locator('#vehHint').inner_text()
    check('음성 검색이 안 돼요' in hint2, '미지원 브라우저 안내: %s' % hint2)
    check(not errs2, '미지원 브라우저 콘솔 에러 0건 (%s)' % errs2[:2])
    ctx2.close()
    b.close()

print('\n결과:', 'ALL PASS' if not fails else ('FAIL %d건: %s' % (len(fails), fails)))
sys.exit(0 if not fails else 1)
