"""Build server/data/il-address.json.gz from Illinois DOR "Machine Readable Files - Address Specific"
(AllAddressRates<Mon><Year>.zip, ~94 million addresses). Keeps, per ZIP code, either the one rate that
covers every address, or per street the house-number ranges of each rate.
Usage: python3 il_address.py AllAddressRatesJul2026.zip out.json.gz [workdir]
Needs unzip and GNU sort (several GB of temporary disk)."""
import gzip, json, os, re, subprocess, sys

def street_key(s):
    return re.sub(r'\s+', ' ', s.upper().replace('.', ' ').replace('#', ' ')).strip()

def main(zpath, out, work='.'):
    flat = os.path.join(work, 'il-flat.tsv')
    codes, code_ix = [], {}
    rows = 0
    codes_file = flat + '.codes.json'
    if os.path.exists(codes_file):  # flattening already done (rerun after a stop)
        codes = json.load(open(codes_file))
    else:
      with open(flat, 'w') as f:
        p = subprocess.Popen(['unzip', '-p', zpath], stdout=subprocess.PIPE, text=True, bufsize=1 << 20)
        next(p.stdout)
        for line in p.stdout:
            c = line.rstrip('\n').split(',')
            if len(c) < 8: continue
            m = re.match(r'^(\d+)\s+(.*)$', c[0])
            if not m: continue
            key = f'{c[7]}|{c[5]}|{c[6]}'
            ix = code_ix.get(key)
            if ix is None: ix = code_ix[key] = len(codes); codes.append(key)
            f.write(f'{c[3]}\t{street_key(m.group(2))}\t{int(m.group(1)):09d}\t{ix}\n'); rows += 1
        p.wait()
      json.dump(codes, open(codes_file, 'w'))
    print('rows', rows, 'codes', len(codes), file=sys.stderr)
    srt = flat + '.sorted'
    if not os.path.exists(srt + '.done'):
      subprocess.run(['sort', '-S', '4G', '--parallel=4', '-T', work, '-t', '\t', '-k1,1', '-k2,2', '-k3,3', '-k4,4', '-u', '-o', srt, flat], check=True, env={**os.environ, 'LC_ALL': 'C'})
      open(srt + '.done', 'w').close()
    index = {}
    def flush(z, streets):
        for st in streets: streets[st] = [r[:3] for r in streets[st]]
        allc = {c if isinstance(c, int) else tuple(c) for rs in streets.values() for (_, _, c) in rs}
        index[z] = next(iter(allc)) if len(allc) == 1 and isinstance(next(iter(allc)), int) else streets
    cur_zip, streets, cur_st, ranges = None, {}, None, None
    with open(srt) as f:
        for line in f:
            z, st, n, c = line.rstrip('\n').split('\t'); n = int(n); c = int(c)
            st = f'{st}|{"O" if n % 2 else "E"}'  # each side of a street separately: city lines often run down the middle
            if z != cur_zip:
                if cur_zip: flush(cur_zip, streets)
                cur_zip, streets, cur_st = z, {}, None
            if st != cur_st:
                cur_st = st; ranges = streets.setdefault(st, [])
            # [low, high, code, number before high]; a list of codes = the same number is listed with more than one rate.
            last = ranges[-1] if ranges else None
            if last and last[1] == n and last[2] != c:  # same number, another rate: only this number is ambiguous
                if isinstance(last[2], list):
                    if c not in last[2]: last[2].append(c)
                    continue
                if last[0] < n: last[1] = last[3]; ranges.append([n, n, [last[2], c], n])
                else: last[2] = [last[2], c]
            elif last and last[2] == c: last[3] = last[1]; last[1] = n
            else: ranges.append([n, n, c, n])
        if cur_zip: flush(cur_zip, streets)
    data = {'source': os.path.basename(zpath), 'codes': codes, 'zips': index}
    with gzip.open(out, 'wt') as g: json.dump(data, g, separators=(',', ':'))
    print('zips', len(index), 'single-rate zips', sum(1 for v in index.values() if isinstance(v, int)), 'bytes', os.path.getsize(out), file=sys.stderr)

if __name__ == '__main__': main(*sys.argv[1:4])
