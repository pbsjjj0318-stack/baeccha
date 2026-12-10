"""월배차 계산기 v4 — 배차 미발표일 제외 + 전체 조회 달력 A/P/휴 표기 검증 (390x844).

기준(2026-12-07):
  · data/2026-12-01.json ~ 2026-12-11.json 만 실제 배차. 12/12 이후는 계산·달력 색에서 제외('미정').
  · 발표된 날의 근무/휴무는 실제 일배차표 그대로(다른 차량 대무 포함).
  · 82대 × 두 기사 전수로 화면 숫자·달력 글자를 실제 표에서 직접 계산한 값과 대조한다.

사용: python3 tools/test_monthly_calc_v4.py [base_url] [out_dir]
"""
import sys, os, json, re
from playwright.sync_api import sync_playwright
from _pw import admin_pw

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8765/'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/downloads/baeccha'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXE = '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
os.makedirs(OUT, exist_ok=True)
errors, fails = [], []


def ck(name, cond, extra=''):
    print(('  OK  ' if cond else '  FAIL') + ' ' + name + (('  ' + str(extra)) if extra else ''))
    if not cond:
        fails.append(name)


# ── 실제 일배차표에서 직접 계산 ─────────────────────────────────────────────
MONTH = '2026-12'
idx = json.load(open(os.path.join(ROOT, 'data', 'index.json'), encoding='utf-8'))
DATES = sorted(x['date'] for x in idx['dates'] if x['date'][:7] == MONTH)
DOCS = {ds: json.load(open(os.path.join(ROOT, 'data', ds + '.json'), encoding='utf-8')) for ds in DATES}
MONTHLY = json.load(open(os.path.join(ROOT, 'data', 'monthly-2026-12.json'), encoding='utf-8'))


def mnum(s):
    d = re.sub(r'[^0-9]', '', str(s if s is not None else ''))
    return int(d) if d else 0


def vmatch(val, no):
    a, b = mnum(val), mnum(no)
    return bool(a and b and (a == b or a == 1800 + b or a == 2000 + b))


def find_driver(doc, who, pref_route, pref_no, same_only):
    same_route = first = None
    for r in doc.get('routes') or []:
        if same_only and pref_route and r['route'] != pref_route:
            continue
        for v in r.get('vehicles') or []:
            if v.get('am_driver') == who:
                role = 'am'
            elif v.get('pm_driver') == who:
                role = 'pm'
            else:
                continue
            hit = {'role': role, 'route': r['route'], 'vehicle': str(v.get('vehicle')),
                   'no': str(v.get('no'))}
            if pref_route and r['route'] == pref_route and vmatch(v.get('vehicle'), pref_no):
                return hit
            if same_route is None and pref_route and r['route'] == pref_route:
                same_route = hit
            if first is None:
                first = hit
    return same_route or first


def is_twin(who):
    for ds in DATES:
        n = 0
        for r in DOCS[ds].get('routes') or []:
            for v in r.get('vehicles') or []:
                if v.get('am_driver') == who:
                    n += 1
                if v.get('pm_driver') == who:
                    n += 1
                if n >= 2:
                    return True
    return False


def crew_of(route, no):
    pairs = {}
    for ds in DATES:
        for r in DOCS[ds].get('routes') or []:
            if r['route'] != route:
                continue
            for v in r.get('vehicles') or []:
                if vmatch(v.get('vehicle'), no) and v.get('am_driver') and v.get('pm_driver'):
                    k = '|'.join(sorted([v['am_driver'], v['pm_driver']]))
                    pairs[k] = pairs.get(k, 0) + 1
    if not pairs:
        return None
    best = max(pairs.items(), key=lambda kv: kv[1])[0]
    return best.split('|')


def expected_counts(route, no, who):
    same = is_twin(who)
    cnt = {'am': 0, 'pm': 0, 'off': 0}
    day = {}
    for ds in DATES:
        hit = find_driver(DOCS[ds], who, route, no, same)
        if hit:
            cnt[hit['role']] += 1
            day[int(ds[8:])] = hit['role']
        else:
            cnt['off'] += 1
            day[int(ds[8:])] = 'off'
    return cnt, day


def lookup_letters(who):
    """전체 조회 달력 칸 글자: pm이 있으면 P, am만 있으면 A, 그날 일이 없으면 휴, 배차표 없으면 ''."""
    out = {}
    for ds in DATES:
        d = DOCS[ds]
        am = pm = False
        for r in d.get('routes') or []:
            for v in r.get('vehicles') or []:
                if v.get('am_driver') == who:
                    am = True
                if v.get('pm_driver') == who:
                    pm = True
        if pm:
            out[ds] = 'P'
            continue
        if am:
            out[ds] = 'A'
            continue
        res = str((d.get('furlough') or {}).get('예비', ''))
        if who in [t for t in re.split(r'[\s,·、/]+', res) if t]:
            out[ds] = ''          # 예비는 교대가 아니라 비워 둔다
            continue
        out[ds] = '휴'            # 배차표는 있지만 그날 일이 없는 날

    return out


print('실제 배차일:', len(DATES), DATES[0], '~', DATES[-1])
LAST = int(DATES[-1][8:])

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    page = ctx.new_page()
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: %s' % e))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_timeout(900)
    page.get_by_role('button', name='⚙️ 관리').click()
    page.fill('#adminPw', admin_pw())
    page.click('#adminGo')
    page.wait_for_timeout(700)
    page.click('#adminHome [data-asub="monthly"]')
    page.wait_for_timeout(1800)

    def read():
        return page.evaluate("""() => {
          const box=document.querySelector('#adminMonthly .mcalcbox');
          if(!box) return null;
          const grab=(el)=>el.innerText.replace(/\\n/g,' ');
          return {
            off: box.querySelector('.moffline') ? grab(box.querySelector('.moffline')) : '',
            sums:[...box.querySelectorAll('.msumbox')].map(grab),
            rows:[...box.querySelectorAll('.mdrvrow')].map(e=>({name:(e.querySelector('.mname')||{innerText:''}).innerText.trim(),
              on:e.classList.contains('on'),
              tot:(e.querySelector('.mtot')||{innerText:''}).innerText.replace(/\\n/g,' ')})),
            focused:((box.querySelector('.mdrvrow.on .mname')||{innerText:''}).innerText||'').trim(),
            on:(box.querySelector('.mstartseg button.on')||{innerText:''}).innerText,
            notes:[...box.querySelectorAll('.mcalnote')].map(grab),
            cells:[...box.querySelectorAll('.mcd')].map(e=>({t:e.innerText.replace(/\\n/g,''),c:e.className}))
          };
        }""")

    def pick(route, no):
        page.click('#adminMonthly [data-mroute="%s"]' % route)
        page.wait_for_selector('#adminMonthly [data-mveh="%s"]' % no, timeout=15000)
        page.click('#adminMonthly [data-mveh="%s"]' % no)
        page.wait_for_function(
            "() => { const b=document.querySelector('#adminMonthly .mcalcbox');"
            " return !!(b && (b.querySelectorAll('.mdrvrow').length===2 || b.innerText.indexOf('찾지 못했습니다') >= 0)); }",
            timeout=15000)
        page.wait_for_timeout(220)
        return read()

    def nums(txt):
        m = re.search(r'오전 (\d+)일 · 오후 (\d+)일 · 총 근무 (\d+)일 · 휴무 (\d+)일', txt)
        return tuple(int(x) for x in m.groups()) if m else None

    # ── 1) 본인(189-1 64번) 화면
    r0 = pick('189-1', '64')
    print('\n[본인] 189-1/64', r0['sums'])
    print('  안내:', ' | '.join(r0['notes'])[:400])
    ck('64번 박병수 총근무/오전/오후/휴무 = 실제 1~11일 집계',
       [s.split(' ')[0] for s in r0['sums']] == ['8', '4', '4', '3'], r0['sums'])
    ck('64번 달력 1~11일 = 실제 표 (A/P/휴)',
       [c['t'] for c in r0['cells']][:11] == ['1P', '2휴', '3A', '4A', '5휴', '6A', '7P', '8P', '9P', '10휴', '11A'],
       [c['t'] for c in r0['cells']][:11])
    ck('64번 달력 12~31일 모두 미정·색 없음',
       all(c['t'].endswith('미정') and 'na' in c['c'] for c in r0['cells'][11:]) and len(r0['cells']) == 31,
       [c['t'] for c in r0['cells'][11:]])
    ck('12/1 오후(P) 시작 유지', '오후(P)' in r0['on'], r0['on'])
    ck('안내: 12/1~12/11 실제 배차표 기준 문구', any('실제 배차표 11일치 기준' in n for n in r0['notes']), r0['notes'][:1])
    ck('안내: 미발표일 계산 제외 문구', any('계산에서 제외했습니다' in n for n in r0['notes']), r0['notes'][:1])
    ck('안내: 대무 12/6(770번 오전) 유지', any('12/6(770번 오전)' in n for n in r0['notes']), r0['notes'])
    ck('안내: 12/5 실제로 쉰 날 유지', any('실제 표에서 쉰 날: 12/5' in n for n in r0['notes']), r0['notes'])
    ck('월배차표 휴무는 계획값 표기', '계획값' in r0['off'] or '계획' in r0['off'], r0['off'])
    lg = page.locator('#adminMonthly .mcalc-cal .callegend')
    lgt = lg.inner_text().replace('\n', ' ')
    ck('계산기 범례: A 오전·P 오후·휴무·미정, 달력 아래',
       all(w in lgt for w in ('A 오전', 'P 오후', '휴무', '미정')) and
       page.evaluate("() => {const g=document.querySelector('#adminMonthly .mgrid');"
                     " const l=document.querySelector('#adminMonthly .mcalc-cal .callegend');"
                     " return !!(g&&l) && l.getBoundingClientRect().top >= g.getBoundingClientRect().bottom - 2;}"),
       lgt)

    page.evaluate("() => { const b=document.querySelector('#adminMonthly .mcalcbox'); window.scrollTo(0, b.getBoundingClientRect().top + window.scrollY - 70); }")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v4-390.png'))
    page.evaluate("() => { const c=document.querySelector('#adminMonthly .mcalc-cal'); if(c) window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 70); }")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'admin-monthly-calc-v4-cal-390.png'))
    print('  saved', os.path.join(OUT, 'admin-monthly-calc-v4-390.png'))

    # 강민구 전환
    page.evaluate("() => { const b=document.querySelector('#adminMonthly .mdrvrow[data-mfocus=\"강민구\"]'); if(b) b.click(); }")
    page.wait_for_timeout(300)
    k = read()
    ck('강민구 전환 8/4/4/3', [s.split(' ')[0] for s in k['sums']] == ['8', '4', '4', '3'], k['sums'])
    ck('강민구 달력 1~11일 실제 표',
       [c['t'] for c in k['cells']][:11] == ['1A', '2휴', '3P', '4P', '5휴', '6휴', '7A', '8A', '9A', '10P', '11P'],
       [c['t'] for c in k['cells']][:11])

    # ── 2) 82대 × 두 기사 전수 대조
    print('\n[전수] 82대 × 두 기사 …')
    bad, checked, skipped = [], 0, 0
    for rd in MONTHLY['routes']:
        route = rd['route']
        for veh in rd['vehicles']:
            crew = crew_of(route, str(veh['no']))
            if not crew:
                skipped += 1
                continue
            try:
                r = pick(route, str(veh['no']))
            except Exception as e:
                bad.append((route, veh['no'], 'pick 실패', str(e)[:80]))
                continue
            if not r or len(r['rows']) != 2:
                bad.append((route, veh['no'], '기사 두 줄 없음', r['sums'] if r else None))
                continue
            for name, tot in [(x['name'].replace(' 님', ''), x['tot']) for x in r['rows']]:
                exp, daymap = expected_counts(route, str(veh['no']), name)
                got = nums(tot)
                checked += 1
                if got != (exp['am'], exp['pm'], exp['am'] + exp['pm'], exp['off']):
                    bad.append((route, veh['no'], name, 'got', got, 'exp', exp))
            # 달력: 발표된 날 글자 / 이후 미정
            cells = r['cells']
            if len(cells) != 31:
                bad.append((route, veh['no'], '달력 31칸 아님', len(cells)))
            else:
                for c in cells[LAST:]:
                    if not (c['t'].endswith('미정') and 'na' in c['c']):
                        bad.append((route, veh['no'], '미발표일 색', c))
                        break
                # 달력에 보이는(고른) 기사 기준 1~11일 글자 확인
                nm = (r.get('focused') or r['rows'][0]['name']).replace(' 님', '')
                _, daymap = expected_counts(route, str(veh['no']), nm)
                want = {d: ('A' if v == 'am' else ('P' if v == 'pm' else '휴')) for d, v in daymap.items()}
                for d in range(1, LAST + 1):
                    t = cells[d - 1]['t']
                    if not t.endswith(want[d]):
                        bad.append((route, veh['no'], nm, 'day', d, t, want[d]))
                        break
    print('  검사한 기사 줄:', checked, '· 기사 못 찾은 차량:', skipped)
    ck('82대 × 두 기사 전수 불일치 0건', len(bad) == 0, bad[:6])

    # ── 3) 전체 조회 달력 A/P/휴 표기
    page.click('.tab[data-tab="lookup"]')
    page.wait_for_timeout(2500)
    cal = page.evaluate("""() => [...document.querySelectorAll('#viewLookup .cald')].map(e=>({
        ds:e.getAttribute('data-date'), t:e.innerText.replace(/\\n/g,''), c:e.className}))""")
    letters = {c['ds']: c['t'] for c in cal if c['ds']}
    exp_l = lookup_letters('박병수')
    only_letters = {ds: letters.get(ds, '').replace(ds[8:].lstrip('0'), '') for ds in letters}
    # 칸 글자 = 날짜숫자 + 교대글자
    got_l = {}
    for c in cal:
        ds = c['ds']
        if not ds:
            continue
        t = c['t']
        d = str(int(ds[8:]))
        got_l[ds] = t[len(d):] if t.startswith(d) else t
    ck('전체 조회 달력 1~11일 A/P/휴 = 실제 표',
       all(got_l.get(ds, '') == exp_l[ds] for ds in DATES), [(ds, got_l.get(ds), exp_l[ds]) for ds in DATES])
    ck('전체 조회 달력 12일 이후 글자 없음·색 없음',
       all(got_l.get(ds, '') == '' and ' am' not in (' ' + x['c']) and ' pm' not in (' ' + x['c'])
           and ' off' not in (' ' + x['c']) for ds in [c['ds'] for c in cal if c['ds'] and c['ds'] > DATES[-1]]
           for x in cal if x['ds'] == ds),
       [(ds, got_l.get(ds)) for ds in [c['ds'] for c in cal if c['ds'] and c['ds'] > DATES[-1]]][:3])
    lkt = page.locator('#viewLookup .callegend').inner_text().replace('\n', ' ')
    ck('전체 조회 달력 범례: A 오전·P 오후·휴무·미발표', all(w in lkt for w in ('A 오전', 'P 오후', '휴무', '미발표')), lkt)
    ck('전체 조회 범례는 설명 문구 아래 줄', page.evaluate(
        "() => {const f=document.querySelector('#viewLookup .calfoot'); const l=document.querySelector('#viewLookup .callegend');"
        " return !!(f&&l) && l.getBoundingClientRect().top >= f.getBoundingClientRect().bottom - 2;}"))

    page.evaluate("() => { const c=document.querySelector('#viewLookup .cal'); if(c) window.scrollTo(0, c.getBoundingClientRect().top + window.scrollY - 70); }")
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(OUT, 'all-view-calendar-a-p-390.png'))
    print('  saved', os.path.join(OUT, 'all-view-calendar-a-p-390.png'))

    print('\nCONSOLE ERRORS:', len(errors))
    for e in errors[:8]:
        print('  !', e)
    ck('콘솔 오류 0건', len(errors) == 0, errors[:3])
    b.close()

print('\nRESULT:', 'ALL PASS' if not fails else ('FAIL %d → %s' % (len(fails), ', '.join(fails))))
