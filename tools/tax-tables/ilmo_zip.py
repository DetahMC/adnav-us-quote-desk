# Helper for zip_table.mjs: every ZIP's rates from the Illinois and Missouri address files in server/data.
# Usage: python3 -I ilmo_zip.py <repo root>   (writes ilmo_zip.json)
import gzip, json, collections, sys
R = sys.argv[1]; out = {}
il = json.load(gzip.open(R + '/server/data/il-address.json.gz'))
rate = lambda k: round(float(il['codes'][k].split('|')[0] or 'nan') / 100, 6)
z = {}
for zp, v in il['zips'].items():
    c = collections.Counter()
    if isinstance(v, int): c[f'{rate(v):.6f}'] += 1
    else:
        for ranges in v.values():
            for lo, hi, k in ranges:
                if isinstance(k, list): c['?multi'] += 1
                else: c[('?' if rate(k)!=rate(k) else '')+f'{rate(k):.6f}'] += 1
    z[zp] = dict(c)
out['IL'] = z
mo = json.load(gzip.open(R + '/server/data/mo-address.json.gz'))
z = {}; zu = {}
for zp, v in mo['zips'].items():
    c = collections.Counter(); cu = collections.Counter()
    for ranges in v.values():
        for lo, hi, k in ranges:
            ks = k if isinstance(k, list) else [k]
            for kk in ks:
                s, u = mo['rates'][mo['codes'][kk]]; c[f'{s:.6f}'] += 1; cu[f'{u:.6f}'] += 1
    z[zp] = dict(c); zu[zp] = dict(cu)
for zp, k in mo['uniform'].items():
    s, u = mo['rates'][mo['codes'][k]]; z.setdefault(zp, {}); z[zp][f'{s:.6f}'] = z[zp].get(f'{s:.6f}', 0) + 1; zu.setdefault(zp, {}); zu[zp][f'{u:.6f}'] = zu[zp].get(f'{u:.6f}', 0) + 1
out['MO'] = z; out['MO_USE'] = zu
json.dump(out, open('ilmo_zip.json', 'w'))
print(len(out['IL']), len(out['MO']))
