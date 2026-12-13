#!/usr/bin/env python3
"""최종 확인용 — 배포된 앱 전체 조회 탭 목록을 390px로 찍고 콘솔 오류를 센다."""
import json
from playwright.sync_api import sync_playwright
EXE='/workspace/.cache/chs/chrome-headless-shell-linux64/chrome-headless-shell'
OUT='/workspace/downloads/baeccha_roundtime/'
errs=[]
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=EXE,args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    page=ctx.new_page()
    page.on('console', lambda m: errs.append(m.type+': '+m.text) if m.type=='error' else None)
    page.on('pageerror', lambda e: errs.append('pageerror: '+str(e)))
    page.goto('https://pbsjjj0318-stack.github.io/baeccha/',wait_until='networkidle'); page.wait_for_timeout(1500)
    btn=page.get_by_role('button',name='박병수',exact=True)
    if btn.count(): btn.first.click(); page.wait_for_timeout(1300)
    page.get_by_role('button',name='🔎 전체 조회').click(); page.wait_for_timeout(1600)
    page.locator('.cald[data-date="2026-12-14"]').first.click(); page.wait_for_timeout(1500)
    page.keyboard.press('Escape'); page.wait_for_timeout(900)
    page.evaluate("window.scrollTo(0, document.querySelector('#listHead').getBoundingClientRect().top + window.scrollY - 70)")
    page.wait_for_timeout(700)
    page.screenshot(path=OUT+'final_lookup_list_390.png')
    print(json.dumps(page.evaluate("""()=>({fs:getComputedStyle(document.querySelector('#rows .rtrips')).fontSize,
      rows:document.querySelectorAll('#rows .row').length,
      overflowX:document.documentElement.scrollWidth-document.documentElement.clientWidth})"""),ensure_ascii=False))
    print('console errors:',errs)
    b.close()
