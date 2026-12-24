#!/usr/bin/env python3
"""배차 데이터 변경 이력(data/changes.json)을 git 기록에서 만든다.

data/YYYY-MM-DD.json 이 커밋마다 어떻게 바뀌었는지 비교해, 날짜·노선·줄·칸별로
'무엇이 → 무엇으로' 바뀌었는지 적는다. 관리 탭 '🔄 변경 이력' 화면이 이 파일을 읽는다.

사용: python3 build_changes.py      (저장소 안에서 실행)
"""
import json
import os
import re
import subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data", "changes.json")

DATE_RE = re.compile(r"^data/(\d{4}-\d{2}-\d{2})\.json$")
FIELD_LABEL = {"am_driver": "오전", "pm_driver": "오후", "vehicle": "차량"}


def git(*args):
    r = subprocess.run(["git", *args], cwd=HERE, capture_output=True)
    if r.returncode != 0:
        return ""
    return r.stdout.decode("utf-8", "replace")


def parse_json(text):
    try:
        return json.loads(text)
    except Exception:
        return None


def depart_list(v):
    out = []
    for t in v.get("trips", []):
        out.append(t.get("depart") or t.get("raw") or "")
    return " ".join(out)


def name_disp(x):
    return x if x else "-"


def is_noise(it):
    """판독 형식만 바뀐 것(이름 가림 * -> 실명, 차량번호 자릿수 05 -> 1805)은 이력에서 뺀다."""
    a, b = str(it.get("before", "")), str(it.get("after", ""))
    if "*" in a or "*" in b:
        return True
    if it.get("field") == "vehicle" and a.isdigit() and b.isdigit():
        return True
    return False


def diff_day(old, new):
    """하루치 JSON 두 판을 비교해 바뀐 항목 목록을 돌려준다."""
    out = []
    oroutes = {r["route"]: r for r in (old or {}).get("routes", [])}
    nroutes = {r["route"]: r for r in (new or {}).get("routes", [])}
    for rname in nroutes:
        nr = nroutes[rname]
        orr = oroutes.get(rname)
        if orr is None:
            continue  # 노선이 새로 생긴 것은 이력으로 남기지 않는다
        oveh = {v["no"]: v for v in orr.get("vehicles", [])}
        nveh = {v["no"]: v for v in nr.get("vehicles", [])}
        for no in sorted(set(oveh) | set(nveh)):
            ov, nv = oveh.get(no), nveh.get(no)
            if ov is None or nv is None:
                continue
            base = {"route": rname, "no": no,
                    "vehicle": str(nv.get("vehicle") or ov.get("vehicle") or "")}
            for f in ("am_driver", "pm_driver", "vehicle"):
                a, b = ov.get(f), nv.get(f)
                if (a or "") != (b or ""):
                    item = dict(base, field=f, label=FIELD_LABEL[f],
                                before=name_disp(a), after=name_disp(b))
                    out.append(item)
            ta, tb = depart_list(ov), depart_list(nv)
            if ta != tb:
                out.append(dict(base, field="trips", label="운행시각",
                                before=ta, after=tb))
        fa, fb = (orr.get("furlough") or ""), (nr.get("furlough") or "")
        if fa != fb:
            out.append({"route": rname, "no": 0, "vehicle": "", "field": "furlough",
                        "label": "휴무", "before": fa or "-", "after": fb or "-"})
    return out


def drop_flipflops(entries):
    """같은 칸이 몇 분 사이에 갔다가 그대로 돌아온 것(실수로 바뀌었다 되돌린 것)은 이력에서 뺀다."""
    from datetime import datetime
    groups = {}
    for i, e in enumerate(entries):
        groups.setdefault((e["date"], e["route"], e["no"], e["field"]), []).append(i)
    drop = set()
    for idx in groups.values():
        k = 0
        while k + 1 < len(idx):
            a, b = entries[idx[k]], entries[idx[k + 1]]
            if a["before"] == b["after"] and a["after"] == b["before"]:
                try:
                    t1 = datetime.strptime(a["at"], "%Y-%m-%d %H:%M")
                    t2 = datetime.strptime(b["at"], "%Y-%m-%d %H:%M")
                    if abs((t2 - t1).total_seconds()) <= 600:
                        drop.add(idx[k]); drop.add(idx[k + 1])
                        k += 2
                        continue
                except ValueError:
                    pass
            k += 1
    return [e for i, e in enumerate(entries) if i not in drop]


def main():
    log = git("log", "--reverse", "--date=format-local:%Y-%m-%d %H:%M",
              "--name-only", "--format=@@%H|%ad|%s", "--", "data")
    entries = []
    cur = None
    for line in log.splitlines():
        if line.startswith("@@"):
            h, ad, subj = line[2:].split("|", 2)
            cur = (h, ad, subj)
            continue
        if not cur:
            continue
        m = DATE_RE.match(line.strip())
        if not m:
            continue
        ds = m.group(1)
        h, at, subj = cur
        parent = git("rev-parse", h + "^").strip()
        if not parent:
            continue
        old_t = git("show", f"{parent}:data/{ds}.json")
        new_t = git("show", f"{h}:data/{ds}.json")
        old = parse_json(old_t)
        new = parse_json(new_t)
        if not old or not new:
            continue
        for it in diff_day(old, new):
            if is_noise(it):
                continue
            entries.append(dict(it, date=ds, at=at, note=subj, commit=h[:7]))
    # 같은 날짜·같은 줄·같은 칸이 여러 번 바뀌면 전부 남긴다(시간순)
    entries.sort(key=lambda e: (e["date"], e["at"]))
    entries = drop_flipflops(entries)
    payload = {"built": subprocess.run(["date", "+%Y-%m-%d %H:%M"],
                                        capture_output=True).stdout.decode().strip(),
               "count": len(entries), "changes": entries}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    print(f"changes.json: {len(entries)}건")


if __name__ == "__main__":
    main()
