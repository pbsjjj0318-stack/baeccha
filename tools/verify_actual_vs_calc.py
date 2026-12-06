"""계산기(월배차 계산기) vs 카페 실제 일일 배차표(12/1~11) 대조.

  · 기존 계산: 월배차 사진에서 읽은 휴무일 + '휴무 다음 날 교대가 바뀐다' 규칙
  · 수정 후 계산: 1~11일은 실제 일일 배차표 그대로, 12일 이후는 월배차 휴무일 규칙

출력: 불일치 요약 + 차량별 표 + CSV(downloads/baeccha/calc-vs-actual-2026-12.csv)
"""
import os, sys, json, csv

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
sys.path.insert(0, os.path.join(BASE, 'tools'))
import compare_start_shift as C   # noqa: E402

OUT_CSV = sys.argv[1] if len(sys.argv) > 1 else '/workspace/downloads/baeccha/calc-vs-actual-2026-12.csv'


def actual_map(route, no, focus):
    """12/1~11 그 기사의 A/P/휴 (그 차에 안 타면 휴)"""
    m = {}
    for d, ds in enumerate(C.DEC, 1):
        v = C.veh_of(C.load(ds), route, no)
        if not v:
            m[d] = 'off'
        elif v['am_driver'] == focus:
            m[d] = 'am'
        elif v['pm_driver'] == focus:
            m[d] = 'pm'
        else:
            m[d] = 'off'
    return m


def seq_old(off, start):
    return C.seq(off, start)


def seq_new(off, actual, start):
    is_off = set(off or [])
    out, cur, prev_off, started = [], start, False, False
    for d in range(1, 32):
        if actual and d in actual:
            s = actual[d]
            out.append(s)
            if s != 'off':
                cur = s
            prev_off = (s == 'off')
            started = True
            continue
        if d in is_off:
            out.append('off')
            prev_off = True
            continue
        if started and prev_off:
            cur = 'pm' if cur == 'am' else 'am'
        started = True
        prev_off = False
        out.append(cur)
    return out


def label(x):
    return {'am': '오전', 'pm': '오후', 'off': '휴무'}.get(x, x)


def main():
    with open(os.path.join(BASE, 'data', 'monthly-2026-12.json'), encoding='utf-8') as f:
        mcal = json.load(f)
    rows, bad_before, bad_after = [], [], []
    per_vehicle = []
    for r in mcal['routes']:
        for v in r['vehicles']:
            route, no, off = r['route'], str(v['no']), v.get('off') or []
            x = C.calc(route, no, off)
            if not x['focus']:
                continue
            act = actual_map(route, no, x['focus'])
            old = seq_old(off, x['new'])          # 기존 계산기(11월 규칙 + 월배차 휴무)
            new = seq_new(off, act, (act.get(1) if act.get(1) != 'off' else next(
                (act[d] for d in range(1, 12) if act[d] != 'off'), 'am')))
            nbad = 0
            for d in range(1, 12):
                if old[d - 1] != act[d]:
                    bad_before.append(dict(route=route, no=no, focus=x['focus'], date='2026-12-%02d' % d,
                                           actual=label(act[d]), old=label(old[d - 1])))
                    nbad += 1
                if new[d - 1] != act[d]:
                    bad_after.append(dict(route=route, no=no, focus=x['focus'], date='2026-12-%02d' % d,
                                          actual=label(act[d]), new=label(new[d - 1])))
            per_vehicle.append((route, no, x['focus'], nbad))
    print('대조 차량: %d대 (12월 1~11일 × 11일 = %d칸)' % (len(per_vehicle), len(per_vehicle) * 11))
    print('기존 계산 불일치: %d칸 / %d대' % (len(bad_before), len([p for p in per_vehicle if p[3] > 0])))
    print('수정 후 불일치: %d칸' % len(bad_after))
    print()
    print('| 노선 | 순번 | 기사 | 기존 불일치 |')
    print('|---|---|---|---|')
    for route, no, focus, nbad in sorted(per_vehicle, key=lambda z: -z[3]):
        if nbad:
            print('| %s | %s | %s | %d일 |' % (route, no, focus, nbad))
    os.makedirs(os.path.dirname(OUT_CSV), exist_ok=True)
    with open(OUT_CSV, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=['route', 'no', 'focus', 'date', 'actual', 'old'])
        w.writeheader()
        for b in bad_before:
            w.writerow(b)
    print()
    print('CSV:', OUT_CSV, '(%d줄)' % len(bad_before))
    # 64번 확인
    for route, no, focus, nbad in per_vehicle:
        if route == '189-1' and no == '64':
            x = C.calc(route, no, [v['off'] for r in mcal['routes'] if r['route'] == route
                                   for v in r['vehicles'] if str(v['no']) == no][0])
            act = actual_map(route, no, focus)
            print('189-1 64 (%s):' % focus, ' '.join('%d%s' % (d, {'am': 'A', 'pm': 'P', 'off': '휴'}[act[d]])
                                                     for d in range(1, 12)), '· 기존 불일치', nbad)
    return 0


if __name__ == '__main__':
    sys.exit(main())
