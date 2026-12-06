"""비상연락망 v2 (글씨 확대·수정/추가/삭제) 로컬 검증 — 390x844.

검사 항목
 1) 잠금 해제 → 목록 (이름/번호 글씨 크기, 전화 버튼)
 2) 검색
 3) 편집 모드 → 조합원 이름·번호 수정 → 저장 → 반영
 4) 새로고침 후에도 수정 유지 (localStorage)
 5) 주요 연락처 수정
 6) 연락처 추가 (조합원 / 주요 연락처)
 7) 삭제(확인 후) → 목록에서 사라짐
 8) 원본으로 복원 → 원래대로
 9) 일반 탭 누출 0건 / 잠그면 세션·메모리에서 지워짐 / 콘솔 오류 0건
"""
import sys, os, json
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
EXE = '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors = []
fails = []


def ck(name, cond, extra=''):
    print(('  OK  ' if cond else '  FAIL') + ' ' + name + (('  ' + str(extra)) if extra else ''))
    if not cond:
        fails.append(name)


def ensure_edit(on=True):
    is_on = page.evaluate("() => !!document.querySelector('#adminContacts [data-ctmode].on')")
    if is_on != on:
        page.click('#adminContacts [data-ctmode]')
        page.wait_for_timeout(350)


def open_contacts():
    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(600)
    if page.is_visible('#adminPw'):
        page.fill('#adminPw', '4186')
        page.click('#adminGo')
        page.wait_for_timeout(700)
    page.click('#adminHome [data-asub="contacts"]')
    page.wait_for_timeout(1400)
    if page.is_visible('#ctPw'):
        page.fill('#ctPw', '4186')
        page.click('#ctGo')
        page.wait_for_timeout(1300)


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True,
                        user_agent='Mozilla/5.0 (Linux; Android 14; SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1000)

    page.get_by_role('button', name='⚙️ 관리').click()
    page.fill('#adminPw', '4186')
    page.click('#adminGo')
    page.wait_for_timeout(700)
    page.click('#adminHome [data-asub="contacts"]')
    page.wait_for_timeout(1600)

    info = page.evaluate("""() => {
      const box = document.querySelector('#adminContacts');
      const row = box.querySelector('.ctrow');
      const nm = row && row.querySelector('.ctname');
      const num = row && row.querySelector('.ctnum');
      const cs = e => e ? getComputedStyle(e) : {};
      return {
        rows: box.querySelectorAll('.ctrow').length,
        mains: box.querySelectorAll('.ctmain').length,
        head: (box.querySelector('#ctHead') || {}).innerText,
        nameSize: parseFloat(cs(nm).fontSize),
        numSize: parseFloat(cs(num).fontSize),
        callSize: row ? Math.round(row.querySelector('.ctcall').getBoundingClientRect().width) : 0,
        searchSize: parseFloat(cs(box.querySelector('#ctFind')).fontSize),
        mainLabelSize: parseFloat(cs(box.querySelector('.ctml')).fontSize),
        rowH: row ? Math.round(row.getBoundingClientRect().height) : 0,
        addBtn: !!box.querySelector('[data-ctaddopen]'),
        editBtn: !!box.querySelector('[data-ctmode]'),
        mainNumSize: parseFloat(cs(box.querySelector('.ctmn')).fontSize),
        mainLink: !!box.querySelector('.ctmain a.ctlink'),
        memberLink: !!box.querySelector('.ctrow a.ctlink')
      };
    }""")
    print('LIST:', json.dumps(info, ensure_ascii=False))
    ck('조합원 211명', info['rows'] == 211, info['rows'])
    ck('주요 연락처 5곳', info['mains'] == 5, info['mains'])
    ck('이름 글씨 21px 이상', info['nameSize'] >= 21, info['nameSize'])
    ck('번호 글씨 19.5px 이상', info['numSize'] >= 19.5, info['numSize'])
    ck('주요 연락처 번호 19.5px 이상', info['mainNumSize'] >= 19.5, info['mainNumSize'])
    ck('전화 버튼 50px 이상', info['callSize'] >= 50, info['callSize'])
    ck('검색창 19px 이상', info['searchSize'] >= 19, info['searchSize'])
    ck('주요 연락처 이름 18.5px 이상', info['mainLabelSize'] >= 18.5, info['mainLabelSize'])
    ck('추가/편집 버튼', info['addBtn'] and info['editBtn'])
    page.set_viewport_size({'width': 390, 'height': 1240})
    page.wait_for_timeout(350)
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-v2-390.png'))
    page.set_viewport_size({'width': 390, 'height': 844})
    page.wait_for_timeout(250)
    page.evaluate("() => { const h=document.querySelector('#ctHead'); window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 40); }")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-list-390.png'))
    page.evaluate("() => window.scrollTo(0, 0)")

    # 검색
    page.fill('#ctFind', '구정헌')
    page.wait_for_timeout(400)
    ck('검색 결과 1명', page.evaluate("() => document.querySelectorAll('#adminContacts .ctrow').length") == 1)
    page.fill('#ctFind', '36783666')
    page.wait_for_timeout(400)
    ck('번호 뒷자리 검색', page.evaluate("() => [...document.querySelectorAll('#adminContacts .ctrow')].some(r=>r.innerText.includes('구정헌'))"))
    page.fill('#ctFind', '')
    page.wait_for_timeout(300)

    # ---- 편집: 구정헌 번호 고치기 ----
    ensure_edit(True)
    ck('편집 모드 진입', page.evaluate("() => !!document.querySelector('#adminContacts [data-ctmode].on')"))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-editmode-390.png'))
    # 구정헌 행의 수정 버튼
    page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctrow')].find(x => x.innerText.includes('구정헌'));
      r.querySelector('[data-ctedit]').click();
    }""")
    page.wait_for_timeout(400)
    ck('수정 폼 열림', page.evaluate("() => !!document.querySelector('#adminContacts .ctform')"))
    ck('확인 필요 체크되어 있음', page.evaluate("() => { const c=document.querySelector('#adminContacts [data-ctf-unc]'); return !!(c&&c.checked); }"))
    page.fill('#adminContacts [data-ctf-phone]', '010-3678-9999')
    page.wait_for_timeout(200)
    ck('번호 고치면 확인 필요 자동 해제', page.evaluate("() => { const c=document.querySelector('#adminContacts [data-ctf-unc]'); return !!(c&&!c.checked); }"))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-edit-390.png'))
    page.click('#adminContacts [data-ctsave]')
    page.wait_for_timeout(500)
    ed = page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctrow')].find(x => x.innerText.includes('구정헌'));
      return r ? {txt: r.innerText.replace(/\\n/g,' '), fix: !!r.querySelector('.ctfix'), unc: !!r.querySelector('.ctunc')} : null;
    }""")
    print('EDITED ROW:', json.dumps(ed, ensure_ascii=False))
    ck('수정한 번호 반영', ed and '010-3678-9999' in ed['txt'])
    ck('수정됨 배지', ed and ed['fix'])
    ck('확인 필요 해제', ed and not ed['unc'])
    ls = page.evaluate("() => localStorage.getItem('dj_admin_contacts_v1')")
    print('LOCALSTORAGE:', ls)

    # ---- 새로고침 후 유지 ----
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(1000)
    open_contacts()
    keep = page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctrow')].find(x => x.innerText.includes('구정헌'));
      return r ? r.innerText.replace(/\\n/g,' ') : null;
    }""")
    print('AFTER RELOAD:', keep)
    ck('새로고침 후에도 수정 유지', keep and '010-3678-9999' in keep)

    # ---- 주요 연락처 수정 ----
    ensure_edit(True)
    page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctmain')].find(x => x.innerText.includes('배차실'));
      r.querySelector('[data-ctedit]').click();
    }""")
    page.wait_for_timeout(400)
    page.fill('#adminContacts [data-ctf-phone]', '051-722-7000')
    page.click('#adminContacts [data-ctsave]')
    page.wait_for_timeout(500)
    main = page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctmain')].find(x => x.innerText.includes('배차실'));
      return r ? {txt: r.innerText.replace(/\\n/g,' '), fix: !!r.querySelector('.ctfix'), href: (r.querySelector('a.ctlink')||{}).getAttribute ? r.querySelector('a.ctlink').getAttribute('href') : null} : null;
    }""")
    print('MAIN EDITED:', json.dumps(main, ensure_ascii=False))
    ck('주요 연락처 수정 반영', main and '051-722-7000' in main['txt'])
    ensure_edit(False)
    href = page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctmain')].find(x => x.innerText.includes('배차실'));
      const a = r && r.querySelector('a.ctlink');
      return a ? a.getAttribute('href') : null;
    }""")
    ck('주요 연락처 전화링크 갱신', href == 'tel:0517227000', href)

    # ---- 추가 (조합원) ----
    page.click('#adminContacts [data-ctaddopen]')
    page.wait_for_timeout(400)
    page.fill('#adminContacts [data-cta-name]', '홍길동')
    page.fill('#adminContacts [data-cta-phone]', '01012345678')
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-add-390.png'))
    page.click('#adminContacts [data-ctaddsave]')
    page.wait_for_timeout(500)
    add = page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctrow')].find(x => x.innerText.includes('홍길동'));
      return r ? {txt: r.innerText.replace(/\\n/g,' '), newb: !!r.querySelector('.ctnew')} : null;
    }""")
    print('ADDED:', json.dumps(add, ensure_ascii=False))
    ck('조합원 추가', add and '홍길동' in add['txt'])
    ck('추가 배지', add and add['newb'])
    ck('번호 하이픈 자동', add and '010-1234-5678' in add['txt'])
    ck('조합원 수 212', page.evaluate("() => document.querySelector('#ctHead').innerText").find('212') >= 0,
       page.evaluate("() => document.querySelector('#ctHead').innerText"))

    # ---- 추가 (주요 연락처) ----
    page.click('#adminContacts [data-ctaddopen]')
    page.wait_for_timeout(300)
    page.click('#adminContacts [data-ctkind="main"]')
    page.wait_for_timeout(200)
    page.fill('#adminContacts [data-cta-name]', '야간 당직')
    page.fill('#adminContacts [data-cta-phone]', '0517227999')
    page.click('#adminContacts [data-ctaddsave]')
    page.wait_for_timeout(500)
    ck('주요 연락처 추가', page.evaluate("() => [...document.querySelectorAll('#adminContacts .ctmain')].some(x=>x.innerText.includes('야간 당직'))"))

    # ---- 삭제 ----
    ensure_edit(True)
    page.evaluate("""() => {
      const r = [...document.querySelectorAll('#adminContacts .ctrow')].find(x => x.innerText.includes('홍길동'));
      r.querySelector('[data-ctedit]').click();
    }""")
    page.wait_for_timeout(300)
    page.click('#adminContacts [data-ctdelkey]')
    page.wait_for_timeout(400)
    ck('삭제 확인 문구', page.evaluate("() => document.body.innerText.includes('지울까요')"))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-delete-390.png'))
    page.click('#adminContacts [data-ctdelok]')
    page.wait_for_timeout(500)
    ck('삭제 후 사라짐', page.evaluate("() => ![...document.querySelectorAll('#adminContacts .ctrow,.ctmain')].some(x=>x.innerText.includes('홍길동'))"))

    # ---- 원본으로 복원 ----
    page.evaluate("() => window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(300)
    ck('복원 버튼 있음', page.evaluate("() => !!document.querySelector('#adminContacts [data-ctreset]')"))
    page.screenshot(path=os.path.join(OUT, 'admin-contacts-reset-390.png'))
    page.click('#adminContacts [data-ctreset]')
    page.wait_for_timeout(300)
    page.click('#adminContacts [data-ctresetok]')
    page.wait_for_timeout(600)
    rest = page.evaluate("""() => {
      const box = document.querySelector('#adminContacts');
      const gu = [...box.querySelectorAll('.ctrow')].find(x => x.innerText.includes('구정헌'));
      const ba = [...box.querySelectorAll('.ctmain')].find(x => x.innerText.includes('배차실'));
      return {gu: gu && gu.innerText.replace(/\\n/g,' '), ba: ba && ba.innerText.replace(/\\n/g,' '),
        rows: box.querySelectorAll('.ctrow').length,
        yd: [...box.querySelectorAll('.ctmain')].some(x=>x.innerText.includes('야간 당직')),
        ls: localStorage.getItem('dj_admin_contacts_v1')};
    }""")
    print('RESTORED:', json.dumps(rest, ensure_ascii=False))
    ck('구정헌 원래 번호', rest['gu'] and '010-3678-3666' in rest['gu'])
    ck('배차실 원래 번호', rest['ba'] and '051-722-7624' in rest['ba'])
    ck('추가한 곳 사라짐', not rest['yd'])
    ck('조합원 211명 복귀', rest['rows'] == 211, rest['rows'])
    ck('localStorage 비움', not rest['ls'], rest['ls'])

    # ---- 일반 탭 누출 ----
    for tab, nm in (('mine', '🚌 내 배차'), ('lookup', '🔎 전체 조회'), ('menu', '🍚 주간 식단표')):
        page.get_by_role('button', name=nm).click()
        page.wait_for_timeout(500)
        leak = page.evaluate("""() => {
          const t = document.body.innerText;
          const hits = ['비상연락망', '조합원', '구정헌', '010-3678-3666', '051-722-7624', '대진여객사무실'].filter(s => t.includes(s));
          return {hits, dom: document.querySelectorAll('.ctrow,.ctmain').length};
        }""")
        print('LEAK on %s:' % tab, json.dumps(leak, ensure_ascii=False))
        ck('누출 없음 ' + tab, not leak['hits'] and leak['dom'] == 0)

    # ---- 잠그면 지워짐 ----
    open_contacts()
    print('before lock session:', page.evaluate("() => !!sessionStorage.getItem('dj_ct_plain_v1')"))
    page.click('#adminLockBtn')
    page.wait_for_timeout(400)
    after = page.evaluate("() => [sessionStorage.getItem('dj_ct_plain_v1'), sessionStorage.getItem('dj_admin_auth_v1'), document.querySelector('#adminContacts').innerHTML.length]")
    print('after lock:', after)
    ck('잠그면 세션 비움', after[0] is None and after[1] is None)
    ck('잠그면 화면 비움', after[2] == 0)

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:12]:
        print('  !', e)
    ck('콘솔 오류 0건', len(errors) == 0)
    b.close()

print('\nRESULT:', 'ALL PASS' if not fails else ('FAIL ' + str(len(fails)) + ' → ' + ', '.join(fails)))
