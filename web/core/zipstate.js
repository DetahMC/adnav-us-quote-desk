// Which state a ZIP code belongs to, from its first three digits (USPS ZIP
// prefix assignments). Used only to catch a ZIP typed against the wrong state;
// a few ZIPs near state lines are exceptions, so a mismatch is a warning.
const RANGES = `AL 350-369|AK 995-999|AZ 850-865|AR 716-729|CA 900-961|CO 800-816|CT 060-069|DE 197-199|DC 200-200,202-205,569-569|FL 320-349|GA 300-319,398-399|HI 967-968|ID 832-838|IL 600-629|IN 460-479|IA 500-528|KS 660-679|KY 400-427|LA 700-714|ME 039-049|MD 206-219|MA 010-027,055-055|MI 480-499|MN 550-567|MS 386-397|MO 630-658|MT 590-599|NE 680-693|NV 889-898|NH 030-038|NJ 070-089|NM 870-884|NY 005-005,063-063,100-149|NC 270-289|ND 580-588|OH 430-459|OK 730-749|OR 970-979|PA 150-196|RI 028-029|SC 290-299|SD 570-577|TN 370-385|TX 750-799,885-885|UT 840-847|VT 050-054,056-059|VA 201-201,220-246|WA 980-994|WV 247-268|WI 530-549|WY 820-831`;
const MAP = new Map();
for (const part of RANGES.split('|')) {
  const [st, list] = part.split(' ');
  for (const r of list.split(',')) { const [a, b] = r.split('-').map(Number); for (let n = a; n <= b; n++) MAP.set(n, st); }
}
/** Two-letter state for a ZIP, or '' when the prefix is not a state (military, territories) or the ZIP is malformed. */
export function zipState(zip) {
  const m = /^(\d{3})\d{2}(?:-?\d{4})?$/.exec(String(zip || '').trim());
  return m ? MAP.get(Number(m[1])) || '' : '';
}
export const validZip = (zip) => /^\d{5}(?:-\d{4})?$/.test(String(zip || '').trim());
