"""Android simgelerini ve açılış ekranını üretir. Kaynak: assets/icon.png (1024x1024 önerilir), yoksa icon-192.png."""
import glob, os
from PIL import Image, ImageDraw

RES = 'android/app/src/main/res'
BG = (11, 16, 32, 255)   # #0b1020
src = 'assets/icon.png' if os.path.exists('assets/icon.png') else 'icon-192.png'
print('simge kaynağı:', src)
logo = Image.open(src).convert('RGBA')

def fit(im, size):
    return im.resize((size, size), Image.LANCZOS)

def centered(canvas, im):
    canvas.paste(im, ((canvas.width - im.width) // 2, (canvas.height - im.height) // 2), im)
    return canvas

legacy = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
adaptive = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
for d, s in legacy.items():
    folder = f'{RES}/mipmap-{d}'
    os.makedirs(folder, exist_ok=True)
    sq = centered(Image.new('RGBA', (s, s), BG), fit(logo, int(s * 0.82)))
    sq.save(f'{folder}/ic_launcher.png')
    mask = Image.new('L', (s * 4, s * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, s * 4 - 1, s * 4 - 1), fill=255)
    rd = sq.copy(); rd.putalpha(mask.resize((s, s), Image.LANCZOS))
    rd.save(f'{folder}/ic_launcher_round.png')
    a = adaptive[d]
    centered(Image.new('RGBA', (a, a), (0, 0, 0, 0)), fit(logo, int(a * 0.56))).save(f'{folder}/ic_launcher_foreground.png')
os.makedirs(f'{RES}/values', exist_ok=True)
open(f'{RES}/values/ic_launcher_background.xml', 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0B1020</color>\n</resources>\n')
n = 0
for p in glob.glob(f'{RES}/drawable*/splash.png'):
    w, h = Image.open(p).size
    centered(Image.new('RGBA', (w, h), BG), fit(logo, int(min(w, h) * 0.34))).convert('RGB').save(p)
    n += 1
print('açılış ekranı yenilendi:', n)
