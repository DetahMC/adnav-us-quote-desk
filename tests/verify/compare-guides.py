"""Proves two copies of Shipping_Packaging_Guide.xlsx hold the same packing rules and numbers,
whatever the sheet names or layout. Usage: python3 -I compare-guides.py before.xlsx after.xlsx"""
import sys, openpyxl

def facts(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    sheet = lambda *names: next([list(r) for r in wb[n].iter_rows(values_only=True) if any(c is not None for c in r)] for n in names if n in wb.sheetnames)
    f = {}
    for r in sheet('Box Sizes')[1:]: f[('box', r[0])] = tuple(r[1:5])
    ks = sheet('Kits & Systems')
    for r in ks[1:]: f[('kit', r[0])] = tuple(zip(ks[0][1:7], r[1:7]))
    for r in sheet('Cables', 'Accessories')[1:]: f[('cables', r[0], r[1], r[2], r[3])] = tuple(r[4:7])
    for r in sheet('Quantity Data', 'Boxes by Qty (Data)')[1:]: f[('qty', r[0], r[1], r[2])] = tuple(r[3:9])
    grid = sheet('Boxes by Quantity', 'Boxes by Qty (Grid)')
    if grid[0][0] == 'Quantity':  # one row per quantity
        for r in grid[1:]:
            if not isinstance(r[0], int): continue  # a note under the table
            for h, v in zip(grid[0][1:], r[1:]): f[('grid', h.split('\n')[0], r[0])] = v
    else:  # one row per item group
        for r in grid[1:]:
            if r[1] is None: continue  # a legend under the table
            for h, v in zip(grid[0][2:], r[2:]): f[('grid', r[0], int(h.split()[1]))] = v
    for r in sheet('Quantity Rules', 'Qty Rules')[1:]:
        if r[0] != 'Check' and r[1] is not None: f[('rule', r[0], r[1])] = r[-1] if len(r) > 3 else r[2]
    return f

a, b = facts(sys.argv[1]), facts(sys.argv[2])
diff = sorted(set(a) ^ set(b), key=str) + sorted((k for k in a.keys() & b.keys() if a[k] != b[k]), key=str)
for k in diff: print('DIFFERENT', k, a.get(k), '->', b.get(k))
print(f'{len(a)} facts before, {len(b)} after, {len(diff)} different')
sys.exit(1 if diff else 0)
