"""비상연락망 검색 결과 상단 배치 검증 (390×844).

사용: BAECCHA_ADMIN_PW=**** python3 tools/test_admin_contacts_search.py <base_url> <out_dir> [contacts.enc.json]

검증 내용
 1) contacts.enc.json 업로드 → 기본 화면 순서(주요 연락처 → 조합원 211명)
 2) 검색어 입력 시 검색창(.ctsearchrow) 바로 아래 #ctSearchRes 에 결과가 오고,
    주요 연락처 카드·조합원 머리글(#ctHead)·목록(#ctRows)은 숨겨진다
 3) 조합원+주요 연락처가 함께 걸리는 검색어(이창호)는 조합원 결과가 먼저, 주요 연락처가 그 아래
 4) 주요 연락처만 걸리는 검색어(배차실)는 주요 연락처 매칭만 상단에
 5) 일치 0건(1234)은 빈 자리 없이 안내 상자가 바로 아래에
 6) 검색어를 지우면 원래 화면(주요 연락처 → 조합원)으로 돌아온다
 7) 콘솔 오류 0건
"""
import sys, os, json
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
CT_FILE = sys.argv[3] if len(sys.argv) > 3 else '/workspace/attachments/2026-12-20/contacts.enc.json'
EXE = '/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'

os.makedirs(OUT, exist_ok=True)
errors = []
ok_all = True


def check(label, cond, detail=''):
    global ok_all
    print(('PASS ' if cond else 'FAIL ') + label + ((' :: ' + str(detail)) if detail else ''))
    if not cond:
        ok_all = False


with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul',
                        user_agent='Mozilla/5.0 (Linux; Android 14, SM-S911N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Mobile Safari/537.36')
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: (errors.append(m.text) if m.type == 'error' else None))
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(1200)
    print('base:', page.url, 'title:', page.title())
    print('asset app.js:', page.evaluate("() => (document.querySelector('script[src*=\"app.js\"]')||{}).getAttribute('src')"))

    page.get_by_role('button', name='⚙️ 관리').click()
    page.wait_for_timeout(400)
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(600)
    page.click('#adminTabs [data-atab="contacts"]')
    page.wait_for_timeout(500)

    # 1) 업로드
    page.set_input_files('#ctFile', CT_FILE)
    page.wait_for_selector('#ctFind', timeout=8000)
    page.wait_for_timeout(500)

    def state():
        return page.evaluate("""() => {
          const q = s => document.querySelector(s);
          const box = s => { const e = q(s); if (!e) return null; const r = e.getBoundingClientRect();
            return {top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height)}; };
          const res = q('#ctSearchRes');
          const first = res && !res.hidden ? res.firstElementChild : null;
          const order = [...document.querySelectorAll('#adminContacts > *')].filter(e => !e.hidden && e.getBoundingClientRect().height > 0)
              .map(e => e.id ? '#' + e.id : (e.className || e.tagName));
          return {
            search: box('.ctsearchrow'), res: box('#ctSearchRes'), resHidden: res ? res.hidden : null,
            mainCardHidden: q('#ctMainCard') ? q('#ctMainCard').hidden : null, mainCard: box('#ctMainCard'),
            headHidden: q('#ctHead') ? q('#ctHead').hidden : null, head: box('#ctHead'),
            rowsHidden: q('#ctRows') ? q('#ctRows').hidden : null, rows: box('#ctRows'),
            headText: q('#ctHead') ? q('#ctHead').textContent : '',
            resHtmlHead: res && !res.hidden ? res.innerHTML.slice(0, 200) : '',
            resFirstClass: first ? (first.className || first.tagName) : '',
            resFirstText: first ? first.textContent.slice(0, 60) : '',
            resKids: res ? [...res.children].map(c => (c.className||c.tagName) + ':' + c.textContent.trim().slice(0, 24)) : [],
            resMemberCount: res ? res.querySelectorAll('.ctrow').length : 0,
            resMainCount: res ? res.querySelectorAll('.ctmain').length : 0,
            emptyBox: res ? !!res.querySelector('.emptybox') : false,
            visibleTextTop: (() => { const kids = [...document.querySelectorAll('#adminContacts > *')].filter(e => !e.hidden && e.getBoundingClientRect().height > 0);
               return kids.slice(0, 6).map(e => (e.id ? '#' + e.id : (e.className || e.tagName))); })(),
            findValue: (q('#ctFind')||{}).value,
            activeId: document.activeElement ? document.activeElement.id : ''
          };
        }""")

    s0 = state()
    print('DEFAULT:', json.dumps(s0, ensure_ascii=False))
    check('default: 검색창 보임', s0['search'] and s0['search']['h'] > 0, s0['search'])
    check('default: 주요 연락처 카드 보임', s0['mainCardHidden'] is False and s0['mainCard'] and s0['mainCard']['h'] > 0)
    check('default: 조합원 211명', '211' in s0['headText'], s0['headText'])
    check('default: 순서 주요 연락처 → 조합원', s0['mainCard']['top'] < s0['head']['top'], (s0['mainCard']['top'], s0['head']['top']))
    check('default: 검색 결과 영역 숨김', s0['resHidden'] is True)
    check('default: 주요 연락처 5곳', s0['mainCard']['h'] > 200)
    page.screenshot(path=os.path.join(OUT, 'ct-search-0-default-390.png'))

    # 2) 조합원 검색 (김경훈)
    page.locator('#ctFind').click()
    page.locator('#ctFind').press_sequentially('김경훈', delay=40)
    page.wait_for_timeout(300)
    s1 = state()
    print('SEARCH 김경훈:', json.dumps(s1, ensure_ascii=False))
    check('김경훈: 입력 후에도 검색창에 포커스 유지', s1['activeId'] == 'ctFind', s1['activeId'])
    check('김경훈: 검색 결과 영역이 검색창 바로 아래', s1['resHidden'] is False and 0 < s1['res']['top'] - s1['search']['bottom'] <= 24,
          (s1['search']['bottom'], s1['res']['top']))
    check('김경훈: 주요 연락처 카드·조합원 기본목록 숨김', s1['mainCardHidden'] is True and s1['headHidden'] is True and s1['rowsHidden'] is True)
    check('김경훈: 조합원 결과 1명 이상', s1['resMemberCount'] >= 1, s1['resMemberCount'])
    check('김경훈: 검색 결과 첫 항목이 조합원 머리글', s1['resFirstClass'].startswith('listhead') and '조합원 검색 결과' in s1['resFirstText'], s1['resFirstText'])
    check('김경훈: 주요 연락처 매칭 없음(0곳이면 숨김)', s1['resMainCount'] == 0, s1['resMainCount'])
    page.screenshot(path=os.path.join(OUT, 'ct-search-1-member-390.png'))

    # 3) 둘 다 걸리는 검색어 (이창호)
    page.locator('#ctFind').fill('이창호')
    page.wait_for_timeout(300)
    s2 = state()
    print('SEARCH 이창호:', json.dumps(s2, ensure_ascii=False))
    check('이창호: 조합원 1 + 주요 연락처 1', s2['resMemberCount'] == 1 and s2['resMainCount'] == 1, (s2['resMemberCount'], s2['resMainCount']))
    check('이창호: 조합원 결과가 주요 연락처보다 위', s2['resKids'] and s2['resKids'][0].startswith('listhead') and any(k.startswith('adcard') for k in s2['resKids']),
          s2['resKids'])
    check('이창호: 상단 위치가 검색창 바로 아래', 0 < s2['res']['top'] - s2['search']['bottom'] <= 24, (s2['search']['bottom'], s2['res']['top']))
    page.screenshot(path=os.path.join(OUT, 'ct-search-2-both-390.png'))

    # 4) 주요 연락처만 (배차실)
    page.locator('#ctFind').fill('배차실')
    page.wait_for_timeout(300)
    s3 = state()
    print('SEARCH 배차실:', json.dumps(s3, ensure_ascii=False))
    check('배차실: 조합원 0 + 주요 연락처 1', s3['resMemberCount'] == 0 and s3['resMainCount'] == 1, (s3['resMemberCount'], s3['resMainCount']))
    check('배차실: 주요 연락처 카드가 검색창 바로 아래', s3['resKids'] and s3['resKids'][0].startswith('adcard') and 0 < s3['res']['top'] - s3['search']['bottom'] <= 24,
          (s3['resKids'], s3['search']['bottom'], s3['res']['top']))
    check('배차실: 조합원 머리글 없음', '조합원 검색 결과' not in ' '.join(s3['resKids']), s3['resKids'])
    page.screenshot(path=os.path.join(OUT, 'ct-search-3-main-390.png'))

    # 5) 일치 0건
    page.locator('#ctFind').fill('1234')
    page.wait_for_timeout(300)
    s4 = state()
    print('SEARCH 1234:', json.dumps(s4, ensure_ascii=False))
    check('1234: 일치 0건 안내 상자', s4['emptyBox'] is True and s4['resMemberCount'] == 0 and s4['resMainCount'] == 0)
    check('1234: 안내 상자가 검색창 바로 아래', 0 < s4['res']['top'] - s4['search']['bottom'] <= 24, (s4['search']['bottom'], s4['res']['top']))
    page.screenshot(path=os.path.join(OUT, 'ct-search-4-empty-390.png'))

    # 6) 지우기 → 원래 화면
    page.locator('#ctFind').fill('')
    page.wait_for_timeout(300)
    s5 = state()
    print('CLEARED:', json.dumps(s5, ensure_ascii=False))
    check('지우기: 검색 결과 영역 숨김', s5['resHidden'] is True)
    check('지우기: 주요 연락처·조합원 목록 다시 보임', s5['mainCardHidden'] is False and s5['headHidden'] is False and s5['rowsHidden'] is False)
    check('지우기: 조합원 211명 복귀', '211' in s5['headText'] and '조합원' in s5['headText'], s5['headText'])
    check('지우기: 순서 주요 연락처 → 조합원', s5['mainCard']['top'] < s5['head']['top'], (s5['mainCard']['top'], s5['head']['top']))
    check('지우기: 입력값 비었고 포커스 유지', s5['findValue'] == '' and s5['activeId'] == 'ctFind', (s5['findValue'], s5['activeId']))
    page.screenshot(path=os.path.join(OUT, 'ct-search-5-cleared-390.png'))

    # 7) 검색 중 편집·삭제 버튼 흐름도 깨지지 않는지 (조합원 1명 검색 → 편집 열기 → 취소)
    page.locator('#ctFind').fill('이창호')
    page.wait_for_timeout(250)
    page.locator('#adminContacts [data-ctmode]').click()
    page.wait_for_timeout(300)
    page.locator('#ctSearchRes [data-ctedit]').first.click()
    page.wait_for_timeout(300)
    s6 = state()
    check('검색 중 편집 폼 열림', page.locator('#ctSearchRes .ctform').count() == 1, page.locator('#ctSearchRes .ctform').count())
    check('편집 폼 열려도 검색어 유지', s6['findValue'] == '이창호', s6['findValue'])
    page.locator('#ctSearchRes [data-ctcancel]').first.click()
    page.wait_for_timeout(200)
    page.locator('#adminContacts [data-ctmode]').click()
    page.wait_for_timeout(200)
    page.locator('#ctFind').fill('')
    page.wait_for_timeout(250)
    s7 = state()
    check('편집 취소 후 원래 화면 복귀', s7['resHidden'] is True and s7['mainCardHidden'] is False and '211' in s7['headText'], s7['headText'])

    # 테스트 흔적 정리 (이 컨텍스트에만 저장된 연락처)
    page.evaluate("() => { try { localStorage.removeItem('dj_ct_saved_v1'); sessionStorage.removeItem('dj_ct_plain_v1'); } catch(e){} }")

    print('CONSOLE ERRORS:', len(errors))
    for e in errors[:10]:
        print('  !', e)
    check('콘솔 오류 0건', len(errors) == 0, errors[:3])
    b.close()

print('RESULT:', 'ALL PASS' if ok_all else 'SOME FAILED')
sys.exit(0 if ok_all else 1)
