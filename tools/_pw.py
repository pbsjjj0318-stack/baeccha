"""로컬 검증용 관리 비밀번호를 환경변수에서 읽는다.

관리 비밀번호를 저장소(공개)에 적어 두지 않기 위한 도우미.
사용:  BAECCHA_ADMIN_PW='****' python3 tools/verify_live.py
"""
import os
import sys


def admin_pw():
    v = os.environ.get('BAECCHA_ADMIN_PW', '').strip()
    if not v:
        sys.exit('관리 비밀번호가 필요합니다. BAECCHA_ADMIN_PW 환경변수에 넣고 다시 실행하세요.')
    return v
