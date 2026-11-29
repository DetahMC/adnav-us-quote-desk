# Renders every scenario quote to page images and fails on any red pixel
# (red text, red lines, red borders, red marks), apart from the US flag in the
# logo banner. Also fails unless every recalculated price calculator reads
# "Ready" on its "Ready for BD Operations review?" line (cell C46).
import sys, glob, os, warnings
from PIL import Image
import openpyxl
warnings.filterwarnings('ignore')
d = sys.argv[1]; bad = 0
for f in sorted(glob.glob(os.path.join(d, 'img', '*.png'))):
    im = Image.open(f).convert('RGB'); w, h = im.size; px = im.load(); n = 0
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if r > 150 and g < 90 and b < 90 and not (y < h * 0.11 and w * 0.36 < x < w * 0.50): n += 1
    if n: bad += 1; print('RED PIXELS', n, os.path.basename(f))
pages = len(glob.glob(os.path.join(d, 'img', '*.png')))
for f in sorted(glob.glob(os.path.join(d, 'recalc', '*.xlsx'))):
    v = openpyxl.load_workbook(f, data_only=True)['Quote Calculator']['C46'].value
    if not str(v).startswith('Ready'): bad += 1; print('CALCULATOR NOT READY', os.path.basename(f), v)
print(f'{pages} quote pages scanned for red, {len(glob.glob(os.path.join(d, "recalc", "*.xlsx")))} calculators checked, {bad} problems')
sys.exit(1 if bad else 0)
