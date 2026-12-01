# Helper for zip_table.mjs: Census 2020 blocks -> for each ZIP code area, the counties and incorporated cities it covers.
# Usage: python3 -I zcta_combos.py <folder with tab20_zcta520_*_natl.txt and BlockAssign_ST*.zip> zcta_combos.json
import sys, zipfile, io, json, collections, glob
C = sys.argv[1]
places = {}
for line in open(C + '/tab20_zcta520_place20_natl.txt', encoding='utf-8-sig'):
    c = line.rstrip('\n').split('|')
    if c[9] and c[9] != 'GEOID_PLACE_20': places[c[9]] = (c[10], c[14])
counties = {}
for line in open(C + '/tab20_zcta520_county20_natl.txt', encoding='utf-8-sig'):
    c = line.rstrip('\n').split('|')
    if c[9] and c[9] != 'GEOID_COUNTY_20': counties[c[9]] = c[10]
baf = {}; ST = {}
for f in glob.glob(C + '/BlockAssign_ST*.zip'):
    z = zipfile.ZipFile(f); n = [x for x in z.namelist() if 'INCPLACE' in x][0]
    fips, ab = f.split('_ST')[1][:2], f.split('_ST')[1][3:5]; ST[fips] = ab
    for line in io.TextIOWrapper(z.open(n), encoding='latin-1'):
        b, p = line.strip().split('|')
        if p and p != 'PLACEFP' and places.get(fips + p, ('', 'U'))[1].startswith('C'): baf[b] = fips + p
out = collections.defaultdict(lambda: collections.defaultdict(lambda: collections.Counter()))
for line in open(C + '/tab20_zcta520_tabblock20_natl.txt', encoding='utf-8-sig'):
    c = line.split('|')
    if not c[1] or c[9][:2] not in ST: continue
    b = c[9]
    out[ST[b[:2]]][c[1]][b[:5] + '|' + baf.get(b, '')] += 1
json.dump({'states': out, 'places': {k: v[0] for k, v in places.items() if v[1].startswith('C')}, 'counties': counties}, open(sys.argv[2], 'w'))
print({k: len(v) for k, v in out.items()})
