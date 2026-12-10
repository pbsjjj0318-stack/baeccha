"""월배차 '사진 바꾸기' 자동 크롭 검증 — 카페 스크린샷 5장을 올려 결과 크기를 본다.

사용: python3 tools/test_monthly_upload.py <base_url>
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
D = '/workspace/downloads/baeccha/drive'
FILES = {
    '115-1': 'Screenshot_20261207_035237_Naver_Cafe.jpg',
    '129-1': 'Screenshot_20261207_035240_Naver_Cafe.jpg',
    '187': 'Screenshot_20261207_035243_Naver_Cafe.jpg',
    '189': 'Screenshot_20261207_035245_Naver_Cafe.jpg',
    '189-1': 'Screenshot_20261207_035247_Naver_Cafe.jpg',
}
EXPECT = {'115-1': (1080, 559), '129-1': (1080, 602), '187': (1080, 327),
          '189': (1080, 612), '189-1': (1080, 502)}
errors = []

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1200)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(400)
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(800)

    for route, f in FILES.items():
        page.click('#adminMonthly [data-mroute="%s"]' % route)
        page.wait_for_timeout(250)
        page.set_input_files('#mFile', os.path.join(D, f))
        page.wait_for_timeout(1200)
        got = page.evaluate("""() => { const i = document.querySelector('#mImg');
          return [i.naturalWidth, i.naturalHeight]; }""")
        print(route, 'got', got, 'expected', EXPECT[route], 'OK' if tuple(got) == EXPECT[route] else 'DIFF')

    # 저장 크기
    sizes = page.evaluate("""() => { const m = JSON.parse(localStorage.getItem('dj_monthly_imgs_v1') || '{}');
      const o = {}; Object.keys(m).forEach(k => o[k] = Math.round(m[k].length / 1024)); return o; }""")
    print('stored KB:', json.dumps(sizes, ensure_ascii=False))
    print('total KB:', sum(sizes.values()))
    print('console errors:', len(errors), errors[:5])
    b.close()
