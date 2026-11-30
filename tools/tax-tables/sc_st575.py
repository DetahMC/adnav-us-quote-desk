"""Build server/data/sc-st575.json from South Carolina DOR ST-575 (sales tax rate by municipality).
Usage: python3 sc_st575.py ST575.pdf ST500.pdf out.json   (needs pdftotext)"""
import json, re, subprocess, sys

def text(pdf):
    return subprocess.run(['pdftotext', '-layout', pdf, '-'], capture_output=True, text=True, check=True).stdout

ROW = re.compile(r'^\s*(\*)?\s*(\S.*?)\s{2,}(\S.*?)\s{2,}(No Local Tax Imposed|(?:[A-Z]{2,3} \(\d{4}\),?\s*)+)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%')
def main(st575, st500, out):
    t = text(st575)
    rev = re.search(r'\(Rev\. ([\d/]+)\)', t).group(1)
    places, uninc = {}, {}
    for line in t.splitlines():
        m = ROW.match(line)
        if not m: continue
        star, name, county, codes, rate = m.group(1), m.group(2).strip(), m.group(3).strip(), m.group(4).strip(), float(m.group(5)) / 100
        rec = {'rate': round(rate, 6), 'codes': codes}
        if name == 'Unincorporated': uninc[county.upper()] = rec
        else: places.setdefault(name.upper(), {})[county.upper()] = rec
    # ST-500 county chart: the unincorporated rate must match it for every county.
    t5 = text(st500)
    eff = re.search(r'Effective (\w+ \d+, \d{4})', t5).group(1)
    chart = {c.strip().upper(): float(r) / 100 for c, r in re.findall(r'([A-Z][A-Za-z\-\. ]+?)\s+(\d+)%', t5) if c.strip() != 'Horry-Myrtle Beach' and len(c.split()) <= 2}
    bad = [c for c, r in chart.items() if c in uninc and abs(uninc[c]['rate'] - r) > 1e-9]
    missing = [c for c in chart if c not in uninc]
    if bad or missing or len(uninc) != 46: sys.exit(f'ST-500/ST-575 check failed: bad={bad} missing={missing} counties={len(uninc)}')
    json.dump({'source': f'South Carolina DOR ST-575 (Rev. {rev}), checked against ST-500 effective {eff}',
               'url': 'https://dor.sc.gov/sites/dor/files/Documents/SCDOR%20Documents/ST575.pdf',
               'unincorporated': uninc, 'places': places}, open(out, 'w'), indent=1, sort_keys=True)
    print(f'{len(places)} municipalities, {len(uninc)} counties; ST-500 agrees')

if __name__ == '__main__': main(*sys.argv[1:4])
