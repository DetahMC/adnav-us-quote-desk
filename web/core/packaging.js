// Boxes, dimensions and weights for an order, from the shipping packaging guide.
// Items of the same packaging group are packed together, as the guide's
// quantity tables assume.
// Parts the guide does not cover are assigned once in Settings > Shipping
// (overrides: {PART: groupKey | 'box:<Box name>' (one box per unit) | 'none'}).
let PK = null; let OVR = {};
export function loadPackaging(data, overrides) {
  PK = { ...data, partGroups: data.partGroups.map(([re, g]) => [new RegExp(re), g]), noShip: (data.noShip || []).map((re) => new RegExp(re)), guideNamed: (data.guideNamed || []).map((re) => new RegExp(re)) };
  if (overrides) OVR = overrides;
  return PK;
}
export function setPackagingOverrides(o) { OVR = o || {}; }
export function packagingInfo() { return PK ? { boxes: PK.boxes, groups: PK.groups, source: PK.source, mapped: PK._mapped } : null; }

/** The packing from the guide (and its family rules), ignoring admin changes. */
export function guideGroupFor(part) {
  const p = String(part || '').toUpperCase();
  if (PK.noShip.some((re) => re.test(p))) return 'none';
  for (const [re, g] of PK.partGroups) if (re.test(p)) return g;
  return null;
}
/** True when the Shipping and Packaging Guide itself names this part (or it ships nothing). */
export function inGuide(part) {
  const p = String(part || '').toUpperCase();
  return PK.noShip.some((re) => re.test(p)) || PK.guideNamed.some((re) => re.test(p));
}
export function groupLabel(g) { return g.startsWith('box:') ? `1 ${g.slice(4)} box each` : (PK.groups[g] && PK.groups[g].label) || g; }
export function groupFor(part) {
  const p = String(part || '').toUpperCase();
  if (OVR[p]) return OVR[p];
  if (PK.noShip.some((re) => re.test(p))) return 'none';
  for (const [re, g] of PK.partGroups) if (re.test(p)) return g;
  return null;
}

function boxesFor(groupKey, n) {
  const out = {};
  const add = (box, k = 1) => { out[box] = (out[box] || 0) + k; };
  if (groupKey.startsWith('box:')) { if (PK.boxes[groupKey.slice(4)]) add(groupKey.slice(4), n); return out; }
  const g = PK.groups[groupKey];
  if (!g) return out;
  if (g.perUnit) for (const [b, k] of Object.entries(g.perUnit)) add(b, k * n);
  else if (g.rule) {
    const q = Math.floor(n / g.rule.per), r = n % g.rule.per;
    if (q) add('Large', q);
    if (r) add(g.rule.rem[String(r)]);
  } else if (g.ranges) {
    let left = n;
    while (left > 0) {
      const take = Math.min(left, g.per);
      const rng = g.ranges.find(([a, b]) => take >= a && take <= b);
      for (const [b, k] of Object.entries(rng[2])) add(b, k);
      left -= take;
    }
  }
  return out;
}

/** lines: [{part, qty}] -> {boxes:[{box,count,dims,weight}], totalBoxes, totalWeight, unknown:[part]} */
export function packOrder(lines) {
  if (!PK) return { boxes: [], totalBoxes: 0, totalWeight: 0, unknown: [], notes: [], assumed: [], complete: false };
  const byGroup = {};
  const unknown = [];
  const assumed = []; // physical parts the guide does not name: packed by the desk's assumption, shown to the salesperson
  // Sean (30 Nov 2026, feedback item 2): a GNSS Compass evaluation kit and its cables all fit in its
  // Compass Box. The cable boxes on the Accessories sheet are only for Compass cables ordered without a kit,
  // so Compass cables on an order with Compass kits travel inside the kit boxes.
  const hasCompassKit = lines.some((l) => Number(l.qty) > 0 && groupFor(l.part) === 'compass-ek');
  let withKit = 0;
  for (const l of lines) {
    const qty = Number(l.qty) || 0;
    if (!Number.isInteger(qty) || qty <= 0) continue; // the quantity check on the line reports it
    const g = groupFor(l.part);
    if (!g) { unknown.push(l.part); continue; }
    if (g === 'none') continue;
    if (hasCompassKit && g === 'large-cables' && /^GC/i.test(String(l.part))) { withKit += qty; continue; }
    if (!OVR[String(l.part).toUpperCase()] && !inGuide(l.part)) assumed.push({ part: String(l.part).toUpperCase(), packedAs: groupLabel(g) });
    byGroup[g] = (byGroup[g] || 0) + qty;
    // A group whose boxes also add boxes of another group (none in the guide today).
    const grp = PK.groups[g];
    if (grp && grp.adds) for (const [g2, k] of Object.entries(grp.adds)) byGroup[g2] = (byGroup[g2] || 0) + k * qty;
  }
  const notes = [...new Set(Object.keys(byGroup).map((g) => PK.groups[g] && PK.groups[g].note).filter(Boolean))];
  if (withKit) notes.push(`${withKit} GNSS Compass cable${withKit > 1 ? 's' : ''} packed inside the Compass kit box${byGroup['compass-ek'] > 1 ? 'es' : ''}: a kit and its cables fit in one Compass Box.`);
  const totals = {};
  for (const [g, n] of Object.entries(byGroup)) for (const [b, k] of Object.entries(boxesFor(g, n))) totals[b] = (totals[b] || 0) + k;
  const boxes = Object.entries(totals).map(([box, count]) => ({ box, count, dims: PK.boxes[box].dims.join(' x '), dimsCm: PK.boxes[box].dims, weight: PK.boxes[box].weight }));
  const totalBoxes = boxes.reduce((s, b) => s + b.count, 0);
  const totalWeight = Math.round(boxes.reduce((s, b) => s + b.count * b.weight, 0) * 10) / 10;
  return { boxes, totalBoxes, totalWeight, unknown, notes, assumed, complete: unknown.length === 0 && totalBoxes > 0 };
}

/**
 * The packing the quote uses: the guide's boxes, or the boxes the salesperson set by hand
 * (q.boxesManual = [{box, count}]) when the guide's answer is wrong for this order.
 * A hand-set list replaces the guide's boxes entirely and keeps the guide's answer in `auto`.
 */
export function quotePacking(lines, manual) {
  const auto = packOrder(lines);
  if (!Array.isArray(manual) || !PK) return auto;
  const totals = {};
  for (const r of manual) { const n = Number(r && r.count); if (PK.boxes[r && r.box] && Number.isInteger(n) && n > 0) totals[r.box] = (totals[r.box] || 0) + n; }
  const boxes = Object.entries(totals).map(([box, count]) => ({ box, count, dims: PK.boxes[box].dims.join(' x '), dimsCm: PK.boxes[box].dims, weight: PK.boxes[box].weight }));
  const totalBoxes = boxes.reduce((s, b) => s + b.count, 0);
  const totalWeight = Math.round(boxes.reduce((s, b) => s + b.count * b.weight, 0) * 10) / 10;
  return { boxes, totalBoxes, totalWeight, unknown: [], notes: [], assumed: [], manual: true, auto, complete: totalBoxes > 0 };
}
/** "2 × Compass Box, 1 × Large" */
export function boxesText(boxes) { return (boxes || []).map((b) => `${b.count} × ${b.box}`).join(', ') || 'no boxes'; }
