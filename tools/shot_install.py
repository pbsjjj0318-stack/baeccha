"""390px 폰 폭 스크린샷 — 설치 페이지(install.html) 세 가지 상태.

사용:
  LD_LIBRARY_PATH=/workspace/tmpdeps/root/usr/lib/x86_64-linux-gnu:/workspace/tmpdeps/root/lib/x86_64-linux-gnu \
  python3 tools/shot_install.py <install.html 주소> <출력폴더>
"""
import os
import sys

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8791/install.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha_install'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

CHROME_UA = ('Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 '
             '(KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
KAKAO_UA = ('Mozilla/5.0 (Linux; Android 14; SM-S911N; wv) AppleWebKit/537.36 '
            '(KHTML, like Gecko) Version/4.0 Chrome/128.0 Mobile Safari/537.36 '
            'KAKAOTALK 10.5.0')

os.makedirs(OUT, exist_ok=True)


def shot(page, name):
    p = os.path.join(OUT, name)
    page.screenshot(path=p)
    print('saved', p)
    return p


# 헤드리스 브라우저에서는 beforeinstallprompt 가 오지 않으므로,
# 크롬 안드로이드에서 실제로 오는 이벤트와 같은 모양으로 한 번 보내 화면을 확인한다.
FAKE_BIP = """
(() => {
  const e = new Event('beforeinstallprompt');
  e.prompt = () => { window.__promptCalled = true; };
  e.userChoice = Promise.resolve({outcome: 'accepted', platform: 'web'});
  window.dispatchEvent(e);
})();
"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])

    # ① 크롬(안드로이드) — 설치 버튼이 보이는 상태
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, user_agent=CHROME_UA)
    page = ctx.new_page()
    page.goto(URL, wait_until='networkidle')
    page.wait_for_timeout(1500)
    # 실제 이벤트가 안 오면 같은 모양으로 보내 버튼 상태를 확인
    if page.locator('#installBtn').is_hidden():
        page.evaluate(FAKE_BIP)
        page.wait_for_timeout(400)
        print('beforeinstallprompt: 합성 이벤트로 확인')
    print('설치 버튼 보임:', page.locator('#installBtn').is_visible())
    print('상단 인앱 안내 숨김:', page.locator('#inappNote').is_hidden())
    print('설치 안내 문구:', repr(page.locator('#installStat').inner_text()))
    page.wait_for_timeout(500)
    shot(page, '1_chrome_install_button.png')
    page.locator('#installBtn').click()
    page.wait_for_timeout(500)
    print('설치 성공 문구:', page.locator('#installStat').inner_text())
    shot(page, '1b_chrome_after_install.png')

    # ② 카톡 인앱 브라우저
    ctx2 = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                         is_mobile=True, has_touch=True, user_agent=KAKAO_UA)
    page2 = ctx2.new_page()
    # 카톡 인앱 웹뷰처럼 설치 프롬프트가 오지 않는 상황을 흉내 낸다
    page2.add_init_script("window.addEventListener('beforeinstallprompt', function (e) { e.stopImmediatePropagation(); }, true);")
    page2.goto(URL, wait_until='networkidle')
    page2.wait_for_timeout(2600)
    print('인앱 안내 보임:', page2.locator('#inappNote').is_visible())
    shot(page2, '2_kakao_inapp.png')

    # ③ 이미 설치된 상태(standalone)
    ctx3 = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                         is_mobile=True, has_touch=True, user_agent=CHROME_UA)
    page3 = ctx3.new_page()
    # 헤드리스에는 설치된 앱 실행이 없어 display-mode 를 흉내 낸다
    page3.add_init_script("""
      (function () {
        var orig = window.matchMedia.bind(window);
        window.matchMedia = function (q) {
          if (String(q).indexOf('display-mode: standalone') >= 0) {
            return { matches: true, media: q, onchange: null,
              addEventListener: function () {}, removeEventListener: function () {},
              addListener: function () {}, removeListener: function () {}, dispatchEvent: function () { return false; } };
          }
          return orig(q);
        };
      })();
    """)
    page3.goto(URL, wait_until='networkidle')
    page3.wait_for_timeout(1200)
    print('standalone 감지:', page3.evaluate('window.matchMedia("(display-mode: standalone)").matches'))
    print('이미 설치 안내 보임:', page3.locator('#installedBox').is_visible())
    print('설치 영역 숨김:', page3.locator('#installer').is_hidden())
    shot(page3, '3_already_installed.png')

    b.close()
print('done')
