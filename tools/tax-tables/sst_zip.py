# Helper for zip_table.mjs: every ZIP's combined rates from the Streamlined Sales Tax rate and boundary files.
# Usage: python3 -I sst_zip.py <folder with the SST B and R files> sst_zip.json [YYYYMMDD]
# For each SST state: every ZIP's set of combined rates (from all live boundary records), with record counts.
import csv, io, json, sys, zipfile, glob, os, collections
D = sys.argv[1]; OUT = sys.argv[2]; DAY = sys.argv[3] if len(sys.argv) > 3 else '20261215'
FIPS = {'AR':'05','GA':'13','IA':'19','KS':'20','MN':'27','NE':'31','NV':'32','NC':'37','ND':'38','OH':'39','OK':'40','SD':'46','TN':'47','UT':'49','VT':'50','WA':'53','WV':'54','WI':'55','WY':'56'}
SR = {'VT':0.06}
def opener(f):
    if f.lower().endswith('.zip'):
        z = zipfile.ZipFile(f); return io.TextIOWrapper(z.open(z.namelist()[0]), encoding='latin-1')
    return open(f, encoding='latin-1')
norm = lambda x: str(int(x)) if x.strip().isdigit() else x.strip()
res = {}
for st in sys.argv[4:] or FIPS:
    b = sorted(glob.glob(f'{D}/{st}B*'))[-1]; r = sorted(glob.glob(f'{D}/{st}R*'))[-1]
    rates = collections.defaultdict(list)
    for line in opener(r):
        c = line.rstrip('\r\n').split(',')
        if len(c) < 9: continue
        rates[(norm(c[1]), norm(c[2]))].append((c[7], c[8], float(c[4] or 0)))
    def rate(t, code):
        if norm(t) == '45' and code.startswith('L'): t = '63'
        for f, to, v in rates.get((norm(t), norm(code)), []):
            if f <= DAY <= to: return v
        return None
    zips = collections.defaultdict(collections.Counter); missing = collections.Counter()
    for line in opener(b):
        t = line[:1]
        if t not in 'A4Zz': continue
        c = line.rstrip('\r\n').split(',')
        if not (c[1] <= DAY <= c[2]): continue
        if t == 'A': zs = [c[15]]
        else:
            lo, hi = c[17], c[19]
            if lo == hi: zs = [lo]
            else: zs = [str(z).zfill(5) for z in range(int(lo), int(hi) + 1)] if hi.isdigit() and lo.isdigit() and int(hi) - int(lo) < 2000 else []
        sp = []
        for i in range(29, len(c) - 2, 3):
            if c[i+1]: sp.append((c[i+2], c[i+1]))
        s = rate('45', FIPS[st]); s = SR.get(st, 0) if s is None else s
        tot = s; miss = False
        for typ, code in ([('00', c[24])] if c[24] else []) + ([('01', c[25])] if c[25] else []) + sp:
            v = rate(typ, code)
            if v is None: miss = True; missing[(typ, code)] += 1; continue
            tot += v
        key = round(tot, 6)
        for z in zs: zips[z][('?' if miss else '') + f'{key:.6f}'] += 1
    res[st] = {z: dict(v) for z, v in zips.items()}
    print(st, len(zips), 'missing codes', len(missing), list(missing.items())[:5], file=sys.stderr)
res['files'] = {st: os.path.basename(sorted(glob.glob(f'{D}/{st}B*'))[-1]) for st in FIPS}
json.dump(res, open(OUT, 'w'))
