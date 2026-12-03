"""설치 가능 조건(manifest·아이콘·서비스 워커·HTTPS)을 확인한다.

사용:
  LD_LIBRARY_PATH=/workspace/tmpdeps/root/usr/lib/x86_64-linux-gnu:/workspace/tmpdeps/root/lib/x86_64-linux-gnu \
  python3 tools/check_installable.py <앱 주소>
"""
import json
import sys
import urllib.request

from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else
        'https://pbsjjj0318-stack.github.io/baeccha/').rstrip('/') + '/'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

results = []


def check(label, cond, extra=''):
    results.append((label, bool(cond)))
    print(('OK   ' if cond else 'FAIL ') + label + (('  -> ' + str(extra)) if extra and not cond else ''))


def get(url):
    req = urllib.request.Request(url, headers={'Cache-Control': 'no-cache'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status, r.read()


check('HTTPS 주소', BASE.startswith('https://'), BASE)

status, raw = get(BASE + 'manifest.json')
check('manifest.json 200', status == 200, status)
man = json.loads(raw.decode('utf-8'))
check('name 있음', bool(man.get('name')), man.get('name'))
check('short_name 있음', bool(man.get('short_name')), man.get('short_name'))
check('start_url 있음', bool(man.get('start_url')), man.get('start_url'))
check('scope 있음', bool(man.get('scope')), man.get('scope'))
check('display standalone', man.get('display') == 'standalone', man.get('display'))
check('theme_color 있음', bool(man.get('theme_color')), man.get('theme_color'))
sizes = {}
for ic in man.get('icons', []):
    sizes.setdefault(ic.get('sizes'), []).append(ic)
    st, body = get(BASE + ic['src'].lstrip('./'))
    check('아이콘 %s %s 200' % (ic['src'], ic.get('sizes')), st == 200 and len(body) > 500, st)
check('192 아이콘', '192x192' in sizes, list(sizes))
check('512 아이콘', '512x512' in sizes, list(sizes))
check('maskable 아이콘', any((i.get('purpose') or '').find('maskable') >= 0
                             for lst in sizes.values() for i in lst), list(sizes))

st, body = get(BASE + 'install.html')
check('install.html 200', st == 200, st)
check('install.html 에 manifest 링크', b'rel="manifest"' in body)
st, body = get(BASE)
root_manifest = b'rel="manifest"' in body
print('   루트 manifest 링크 있음:', root_manifest)
check('루트(/)에는 manifest 링크 없음 — 예전 QR 주소로는 설치 안 됨', not root_manifest)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1500)
    root_has_manifest = page.evaluate("!!document.querySelector('link[rel=\"manifest\"]')")
    root_manifest_url = page.evaluate("(() => { const l = document.querySelector('link[rel=\"manifest\"]'); return l ? l.href : null; })()")
    print('   루트 manifest 링크:', root_has_manifest, root_manifest_url)

    sw = page.evaluate("""async () => {
      if (!('serviceWorker' in navigator)) return {ok: false, why: 'no sw'};
      try {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((res, rej) => setTimeout(() => rej(new Error('ready timeout')), 6000))
        ]);
        return {ok: true, scope: reg.scope, active: !!reg.active, state: reg.active && reg.active.state};
      } catch (e) { return {ok: false, why: String(e)}; }
    }""")
    print('   SW:', sw)
    check('서비스 워커 등록·활성', sw.get('ok') and sw.get('active'), sw)
    # 설치 페이지도 서비스 워커 범위 안에 있다
    page2 = ctx.new_page()
    page2.goto(BASE + 'install.html', wait_until='networkidle')
    page2.wait_for_timeout(1500)
    inst_has_manifest = page2.evaluate("!!document.querySelector('link[rel=\"manifest\"]')")
    check('install.html 에 manifest 링크', inst_has_manifest)
    ctrl = page2.evaluate("!!navigator.serviceWorker.controller")
    check('install.html 이 서비스 워커 범위 안', ctrl, ctrl)
    b.close()

ok = all(r[1] for r in results)
print('RESULT:', 'PASS' if ok else 'FAIL')
sys.exit(0 if ok else 1)
