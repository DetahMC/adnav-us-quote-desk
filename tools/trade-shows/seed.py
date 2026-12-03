"""Build server/data/tradeshows-seed.json from Trade_Show_Attendance_2026-2027_v3.xlsx (Sean, 3 Dec 2026).
Usage: python3 -I tools/trade-shows/seed.py <xlsx> server/data/tradeshows-seed.json
The seed is used only until the first edit on the Trade shows page; after that the saved copy rules."""
import json, re, sys, datetime as dt
import openpyxl

MON = {m: i for i, m in enumerate(['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'], 1)}
# First names on the sheet -> saved account owner ids where one exists (details come from the owners list).
OWNER = {'Sean': 'sean-suri', 'Max': 'new-person-qonn', 'James': 'james-whitney-lf6w'}

def iso(y, m, d): return dt.date(int(y), m, int(d)).isoformat()

def dates(t):
    """-> (start, end, month, note). month = 'YYYY-MM' when only the month is known."""
    t = (t or '').strip()
    if not t or t.upper() == 'TBD': return '', '', '', ''
    m = re.fullmatch(r'(\w{3}) (\d+)(?:-(\d+))?, (\d{4})', t)
    if m: return iso(m[4], MON[m[1].lower()], m[2]), iso(m[4], MON[m[1].lower()], m[3]) if m[3] else '', '', ''
    m = re.fullmatch(r'(\w{3}) (\d+) - (\w{3}) (\d+), (\d{4})', t)
    if m: return iso(m[5], MON[m[1].lower()], m[2]), iso(m[5], MON[m[3].lower()], m[4]), '', ''
    m = re.fullmatch(r'(\w{3}) (\d+), (\d{4}) \(start\)', t)
    if m: return iso(m[3], MON[m[1].lower()], m[2]), '', '', ''
    m = re.fullmatch(r'(\w{3}) (\d{4}) \(dates TBD\)', t)
    if m: return '', '', f'{m[2]}-{MON[m[1].lower()]:02d}', ''
    raise SystemExit(f'Unknown date format: {t!r}')

def main(src, out):
    wb = openpyxl.load_workbook(src)
    shows, people = [], {}
    for ws in wb:
        hdr = [c.value for c in ws[4]]
        col = {h: i for i, h in enumerate(hdr) if h}
        for n, row in enumerate(ws.iter_rows(min_row=5, values_only=True)):
            name = row[col['Event']]
            if not name: continue
            start, end, month, _ = dates(row[col['Dates']])
            who = (row[col["Who's Attending"]] or '').strip().rstrip('.')
            seats = row[col['# of People']] if '# of People' in col else None
            notes = (row[col['Notes']] or '').strip()
            everyone = who.lower() == 'entire team'
            named = []
            if not everyone:
                for p in [x.strip() for x in who.split(',') if x.strip()]:
                    if re.fullmatch(r'\?+|\d+ more', p): continue
                    pid = p.lower()
                    people.setdefault(pid, {'id': pid, 'name': p, 'title': '', 'email': '', 'phone': '', **({'ownerId': OWNER[p]} if p in OWNER else {})})
                    named.append(pid)
            booth = ''
            if notes.lower() == 'walking the floor': booth, notes = 'floor', ''
            status = {'Yes': 'yes', 'TBD': 'maybe', 'No': 'no'}[row[col['Attending?']]]
            pending = 'pending' in name.lower()
            shows.append({'id': f'{ws.title}-{n + 1:02d}', 'name': name.strip(), 'start': start, 'end': end, 'month': month,
                          'city': '' if (row[col['Location']] or '') == 'TBD' else (row[col['Location']] or '').strip(),
                          'status': status, 'people': named, 'everyone': everyone,
                          'seats': int(seats) if isinstance(seats, (int, float)) else None,
                          'booth': booth, 'notes': notes, 'pending': pending})
    json.dump({'shows': shows, 'people': sorted(people.values(), key=lambda p: p['name'].lower())}, open(out, 'w'), indent=1)
    print(len(shows), 'shows,', len(people), 'people')

main(*sys.argv[1:3])
