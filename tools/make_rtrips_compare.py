#!/usr/bin/env python3
"""전·후 비교 이미지 만들기 — 전체 조회 카드 앞 4줄을 나란히 붙인다."""
from PIL import Image, ImageDraw, ImageFont

OUT = '/workspace/downloads/baeccha_roundtime/'
pairs = [
    ('lookup_rows_only_before.png', 'lookup_rows_only_final.png',
     'before_vs_after_am.png', '12/14  189-1  AM  : 20px -> 24px'),
    ('lookup_rows_only_before_pm_189-1.png', 'lookup_rows_only_after_pm_189-1.png',
     'before_vs_after_pm.png', '12/14  189-1  PM (4 trips)  : 20px -> 24px'),
]

font = None
for f in ['/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf']:
    try:
        font = ImageFont.truetype(f, 26)
        break
    except Exception:
        pass
if font is None:
    font = ImageFont.load_default()

for a, b, out, cap in pairs:
    ia = Image.open(OUT + a)
    ib = Image.open(OUT + b)
    h = 520  # 앞 1~2줄만 (2배 해상도라 260 CSS px)
    ia = ia.crop((0, 0, ia.width, min(h, ia.height)))
    ib = ib.crop((0, 0, ib.width, min(h, ib.height)))
    pad, top = 16, 64
    W = ia.width + ib.width + pad * 3
    H = max(ia.height, ib.height) + top + pad
    img = Image.new('RGB', (W, H), 'white')
    d = ImageDraw.Draw(img)
    d.text((pad, 16), cap, fill='black', font=font)
    d.text((pad, top - 26), 'BEFORE', fill='#b91c1c', font=font)
    d.text((pad * 2 + ia.width, top - 26), 'AFTER', fill='#1d4ed8', font=font)
    img.paste(ia, (pad, top))
    img.paste(ib, (pad * 2 + ia.width, top))
    d.line([(pad * 2 + ia.width - pad // 2, 0), (pad * 2 + ia.width - pad // 2, H)], fill='#d1d5db', width=3)
    img.save(OUT + out)
    print('saved', OUT + out, img.size)
