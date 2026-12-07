"""전체 조회 달력 칸 색·글자 빠른 확인 (390px) — 12/5 noname 빨강, 12/9 파랑, 12/20 회색."""
import sys, os, json
from playwright.sync_api import sync_playwright
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8766/'
EXE = '/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=EXE, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script("try{localStorage.setItem('dj_me_v1','박병수');}catch(e){}")
    p = ctx.new_page()
    p.goto(BASE, wait_until='networkidle'); p.wait_for_timeout(900)
    p.click('.tab[data-tab="lookup"]'); p.wait_for_timeout(3000)
    out = p.evaluate("""() => {
      const pick=(d)=>{const e=document.querySelector('.cald[data-date="'+d+'"]');
        if(!e) return null; const cs=getComputedStyle(e);
        return {cls:e.className, txt:e.innerText.replace(/\\n/g,' '), bg:cs.backgroundColor,
                color:cs.color, after:getComputedStyle(e,'::after').backgroundColor,
                afterTop:getComputedStyle(e,'::after').top};};
      return {d05:pick('2026-12-05'), d09:pick('2026-12-09'), d20:pick('2026-12-20'), d11:pick('2026-12-11')};
    }""")
    for k, v in out.items():
        print(k, json.dumps(v, ensure_ascii=False))
    b.close()
