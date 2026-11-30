// Alaska has no state sales tax. Cities and boroughs that belong to the Alaska Remote Seller Sales
// Tax Commission tax remote sales at the rates on the Commission's monthly rate sheet, and many limit
// the tax to the first part of the price ("tax caps": per single item and/or per transaction).
// server/data/ak-rates.json is built by tools/tax-tables/ak_rates.py from that sheet.
// Returned layers carry each rate and cap; web/core/pricing.js applies the caps to the quote.
// Blocks: towns with seasonal rates (the rate at invoice may differ), Haines (townsite and rural
// areas differ, no map), and any member town the Census places differently from the sheet.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
let DATA = null;
const data = () => (DATA ||= JSON.parse(fs.readFileSync(path.join(DIR, 'data', 'ak-rates.json'), 'utf8')));
export const AK_LOOKUP = 'https://arsstc.org/business-sellers/tax-rates/';
export const akSource = () => data().source;

const key = (s) => String(s || '').toUpperCase().replace(/,/g, ' ')
  .replace(/\s*(CITY AND BOROUGH( OF)?|MUNICIPALITY( OF)?|CITY OF|CENSUS AREA)\s*$/, '').replace(/^(MUNICIPALITY OF|CITY OF)\s+/, '')
  .replace(/\s+(CITY|BOROUGH|TOWN|CDP)$/, '').replace(/\s+/g, ' ').trim();

/** geo: Census match {county, place}. Returns {rate, layers:[{name, rate, item, txn, cite}], jurisdiction} or {block}. */
export function alaskaRate(geo) {
  const d = data();
  const placeKey = key(geo.place); const boroKey = key(geo.county);
  if (boroKey === 'HAINES') return { block: 'Haines Borough taxes the townsite and the rural area at different rates, and no map of the line is published' };
  const layers = [];
  const cap = (k) => d.caps[k] || {};
  const borough = Object.entries(d.boroughs).find(([n]) => key(n) === boroKey);
  if (borough) layers.push({ name: borough[0], rate: borough[1].rate, item: cap(boroKey).item ?? null, txn: cap(boroKey).txn ?? null, cite: cap(boroKey).cite || '' });
  const city = placeKey ? d.cities[placeKey] : null;
  if (city) {
    if (key(city.borough) !== boroKey && !/CENSUS TRACT/i.test(city.borough) && !borough) return { block: `the rate sheet lists ${city.name} under ${city.borough}, but the Census Bureau places the address in ${geo.county}` };
    // Unified city-boroughs (Juneau, Sitka...) are listed once, as the borough.
    if (!(borough && key(city.name) === boroKey)) layers.push({ name: city.name, rate: city.rate, item: cap(placeKey).item ?? null, txn: cap(placeKey).txn ?? null, cite: cap(placeKey).cite || '' });
  }
  for (const l of layers) if (d.seasonal.includes(key(l.name))) return { block: `${l.name} has seasonal sales tax rates, so the rate when the order is invoiced may differ from today's` };
  const rate = +layers.reduce((a, l) => a + l.rate, 0).toFixed(6);
  const where = [geo.place, geo.county].filter(Boolean).join(', ');
  if (!layers.length) return { rate: 0, layers: [], jurisdiction: `${where || 'Alaska'} (no Commission member sales tax)` };
  return { rate, layers, jurisdiction: `${where}, Alaska` };
}
