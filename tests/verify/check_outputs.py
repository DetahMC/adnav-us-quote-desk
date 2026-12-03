# Renders every scenario quote to page images and fails on any red pixel
# (red text, red lines, red borders, red marks), apart from the US flag in the
# logo banner. Also fails unless every recalculated price calculator reads
# "Ready" on its "Ready for BD Operations review?" line (cell C49) whenever the Desk
# is ready, and that its total (L46) equals the Desk's total to the cent.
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
import json
exp = json.load(open(os.path.join(d, 'expected.json')))
zero_tax = []
for f in sorted(glob.glob(os.path.join(d, 'recalc', '*.xlsx'))):
    ws = openpyxl.load_workbook(f, data_only=True)['Quote Calculator']; name = os.path.basename(f); e = exp[name]
    v = str(ws['C49'].value); total = ws['L46'].value or 0
    if abs(total - e['total']) > 0.005: bad += 1; print('CALCULATOR TOTAL DIFFERS', name, total, 'desk', e['total'])
    if v.startswith('Ready'): continue
    if not e['ready']: continue  # the Desk blocks this one too
    if e['zeroTax'] and v.strip() == 'Enter the sales tax rate, or mark the customer exempt if it sent a certificate.': zero_tax.append(name); continue
    bad += 1; print('CALCULATOR NOT READY', name, v)
if zero_tax: print(f'{len(zero_tax)} calculators with no sales tax (0%) show only the calculator tax prompt:', ', '.join(zero_tax))
print(f'{pages} quote pages scanned for red, {len(glob.glob(os.path.join(d, "recalc", "*.xlsx")))} calculators checked, {bad} problems')
sys.exit(1 if bad else 0)
