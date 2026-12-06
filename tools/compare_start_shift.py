"""월배차 계산기 '시작 교대' 판정 — 예전(12월 1~11일 대조) vs 새 기준(11월 말일) 비교표.

새 기준(2026-12-07 병수 님 확정)
  ① 11/30 근무 → 그날 그 기사의 오전/오후를 그대로 이어받는다.
  ② 11/30 휴무 → 그 전 마지막 근무일의 교대에서 휴무로 한 번 뒤집는다.
  ③ 12월 안에서는 휴무 다음 날마다 오전↔오후가 바뀐다.
"""
import json, os, sys

BASE = os.path.join(os.path.dirname(__file__), '..')
ME = '박병수'
MONTH = '2026-12'
NOV = ['2026-11-30', '2026-11-29', '2026-11-28', '2026-11-27', '2026-11-26',
       '2026-11-25', '2026-11-24', '2026-11-23', '2026-11-22']
DEC = ['%s-%02d' % (MONTH, d) for d in range(1, 12)]


def load(ds):
    p = os.path.join(BASE, 'data', ds + '.json')
    if not os.path.exists(p):
        return None
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def to_int(v):
    s = ''.join(ch for ch in str(v or '') if ch.isdigit())
    return int(s) if s else 0


def match(val, no):
    a, b = to_int(val), to_int(no)
    if not a or not b:
        return False
    return a == b or a == 1800 + b or a == 2000 + b


def veh_of(doc, route, no):
    if not doc:
        return None
    for r in doc.get('routes', []):
        if r.get('route') != route:
            continue
        for v in r.get('vehicles', []):
            if match(v.get('vehicle'), no) and v.get('am_driver') and v.get('pm_driver'):
                return v
    return None


def seq(off, start):
    offs = set(off or [])
    out, cur, prev_off, started = [], start, False, False
    for d in range(1, 32):
        if d in offs:
            out.append('off')
            prev_off = True
            continue
        if started and prev_off:
            cur = 'pm' if cur == 'am' else 'am'
        started = True
        prev_off = False
        out.append(cur)
    return out


def first_work_state(off, s1):
    offs = set(off or [])
    cur, prev_off = s1, False
    for d in range(1, 32):
        if d in offs:
            prev_off = True
            continue
        return ('pm' if cur == 'am' else 'am') if prev_off else cur
    return cur


def calc(route, no, off):
    # 12월 1~11일 두 기사
    pairs, days = {}, []
    for i, ds in enumerate(DEC):
        v = veh_of(load(ds), route, no)
        if not v:
            continue
        days.append((i + 1, v['am_driver'], v['pm_driver']))
        k = tuple(sorted([v['am_driver'], v['pm_driver']]))
        pairs[k] = pairs.get(k, 0) + 1
    crew = max(pairs, key=lambda k: pairs[k]) if pairs else None
    focus = (ME if ME in crew else crew[0]) if crew else ''
    old = 'am'
    if crew:
        sa = sb = 0
        A, B = seq(off, 'am'), seq(off, 'pm')
        for d, am, pm in days:
            role = 'am' if am == focus else ('pm' if pm == focus else '')
            if not role:
                continue
            sa += A[d - 1] == role
            sb += B[d - 1] == role
        old = 'pm' if sb > sa else 'am'
    # 11월 말일 기준 (11/30 → 없으면 그 전 근무일, 휴무 횟수만큼 뒤집음)
    new, basis, basis_ds, role, flips, state1 = None, 'dec', '', '', 0, ''
    prev_off = False
    for i, ds in enumerate(NOV):
        v = veh_of(load(ds), route, no)
        if not v:
            if not prev_off:
                flips += 1
            prev_off = True
            continue
        prev_off = False
        c0, c1 = crew
        st0 = 'am' if v['am_driver'] == c0 else ('pm' if v['pm_driver'] == c0 else '')
        if not st0:
            st0 = 'pm' if v['am_driver'] == c1 else ('am' if v['pm_driver'] == c1 else '')
        if not st0:
            continue
        role = st0 if focus == c0 else ('pm' if st0 == 'am' else 'am')
        basis_ds = ds
        state1 = role if flips % 2 == 0 else ('pm' if role == 'am' else 'am')
        basis = 'nov30' if i == 0 else ('novoff' if flips else 'novlast')
        break
    if state1:
        new = first_work_state(off, state1)
    else:
        new, basis = old, 'dec'
    cont = seq(off, new)
    work = sum(1 for x in cont if x != 'off')
    return dict(route=route, no=no, crew=crew, focus=focus, old=old, new=new,
                basis=basis, basis_ds=basis_ds, role=role, work=work, state1=state1,
                off=len(off or []), seq=cont)


def main():
    with open(os.path.join(BASE, 'data', 'monthly-2026-12.json'), encoding='utf-8') as f:
        mcal = json.load(f)
    rows, diffs = [], []
    for r in mcal['routes']:
        for v in r['vehicles']:
            c = calc(r['route'], str(v['no']), v.get('off'))
            rows.append(c)
            if c['old'] != c['new']:
                diffs.append(c)
    print('차량 %d대 · 시작 교대가 바뀐 차량 %d대' % (len(rows), len(diffs)))
    print()
    print('| 노선 | 순번 | 두 기사 | 기준 | 예전(12월 대조) | 새 기준(11월 말일) | 총 근무 |')
    print('|---|---|---|---|---|---|---|')
    for c in diffs:
        print('| %s | %s | %s | %s | %s | %s | %d일 |' % (
            c['route'], c['no'], '·'.join(c['crew'] or []),
            ('11/30 근무' if c['basis'] == 'nov30' else ('%s 휴무' % c['basis_ds'][5:].replace('-', '/'))),
            '오전' if c['old'] == 'am' else '오후', '오전' if c['new'] == 'am' else '오후', c['work']))
    print()
    same = [c for c in rows if c['old'] == c['new']]
    print('같은 판정 %d대 (그중 11월 기준 확정 %d대, 12월 대조로 남은 차량 %d대)' % (
        len(same), len([c for c in same if c['basis'] != 'dec']), len([c for c in rows if c['basis'] == 'dec'])))
    print()
    tgt = [c for c in rows if c['route'] == '189-1' and c['no'] == '64'][0]
    print('189-1 64번:', tgt['focus'], tgt['new'], 'basis', tgt['basis'], '총 근무', tgt['work'], '일')
    print('12월 1~5일:', tgt['seq'][:5])
    return 0


if __name__ == '__main__':
    sys.exit(main())
