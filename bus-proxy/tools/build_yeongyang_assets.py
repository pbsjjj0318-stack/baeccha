#!/usr/bin/env python3
"""영양실 통합 관리(/yeongyang/) 화면 파일을 묶어 yeongyang_assets.js 을 만든다.

    python3 tools/build_yeongyang_assets.py

yeongyang_src/ 안의 파일(.html .css .js)을 모두 읽어 YEONGYANG_ASSETS 로 내보낸다.
새 화면(예: yeongyang_src/settings.html)을 추가하면 그대로 이 묶음에 들어간다.
worker 에서 어느 주소로 내보낼지는 yeongyang.js 의 PAGES 표에서 정한다.
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "yeongyang_src"
OUT = ROOT / "yeongyang_assets.js"

TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
}
CACHE = {
    ".html": "no-cache",
    ".css": "no-cache",
    ".js": "no-cache",
}


def main():
    entries = []
    for p in sorted(SRC.rglob("*")):
        if not p.is_file() or p.suffix not in TYPES:
            continue
        rel = p.relative_to(SRC).as_posix()
        text = p.read_text(encoding="utf-8")
        entries.append(
            "  %s: { type: %s, cache: %s, body: %s },"
            % (json.dumps(rel), json.dumps(TYPES[p.suffix]), json.dumps(CACHE[p.suffix]), json.dumps(text, ensure_ascii=False))
        )
    out = (
        "// 이 파일은 tools/build_yeongyang_assets.py 가 yeongyang_src/ 에서 만든 것입니다. 직접 고치지 말 것.\n"
        "// 고친 뒤에는 tools/build_yeongyang_assets.py 를 다시 실행해서 이 파일을 갱신한다.\n"
        "export const YEONGYANG_ASSETS = {\n" + "\n".join(entries) + "\n};\n"
    )
    OUT.write_text(out, encoding="utf-8")
    print("wrote", OUT, len(entries), "files,", len(out), "bytes")


if __name__ == "__main__":
    main()
