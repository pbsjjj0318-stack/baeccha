#!/bin/sh
# 로컬 390px 검증: 정적 서버를 띄우고 tools/test_admin_toc.py 를 실행한다.
# 사용: sh tools/run_local_test.sh [port]
PORT="${1:-8765}"
export LD_LIBRARY_PATH=/workspace/.cache/libs/usr/lib/x86_64-linux-gnu:/workspace/.cache/libs/lib/x86_64-linux-gnu:/workspace/.cache/syslibs/usr/lib/x86_64-linux-gnu:/workspace/.cache/syslibs/lib/x86_64-linux-gnu
cd "$(dirname "$0")/.." || exit 1
python3 -m http.server "$PORT" >/tmp/baeccha-srv.log 2>&1 &
SRV=$!
sleep 1.5
python3 tools/test_admin_toc.py "http://127.0.0.1:$PORT/" /workspace/downloads/baeccha
RC=$?
kill $SRV 2>/dev/null
exit $RC
