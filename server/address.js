// Address suggestions while the salesperson types a street address, like a maps search box.
// Typing suggestions come from Photon (komoot's free OpenStreetMap search, no key), limited to the US.
// Each suggestion is then checked with the US Census Bureau geocoder, and the Census spelling is
// used when it finds the address, because the sales tax lookup also starts from the Census match.
// Only the text typed in the street box (and city, state or ZIP if already filled) is sent.
const STATES = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY', 'Puerto Rico': 'PR' };
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw)\b/g, (m) => m.toUpperCase());

async function getJson(url, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'quote-desk/1.0', Accept: 'application/json' } }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); }
}

/** "2263 SANTA CLARA AVE, ALAMEDA, CA, 94501" -> {street, city, state, zip} */
function fromCensus(m) {
  const [street, city, state, zip] = String(m || '').split(',').map((s) => s.trim());
  return street && state && zip ? { street: titleCase(street), city: titleCase(city), state, zip } : null;
}
async function census(line) {
  const d = await getJson('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(line), 8000);
  return (d?.result?.addressMatches || []).map((m) => fromCensus(m.matchedAddress)).filter(Boolean);
}

const cache = new Map();
export async function suggestAddress({ q, city = '', state = '', zip = '' }) {
  const text = [q, city, state, zip].map((s) => String(s || '').trim()).filter(Boolean).join(', ').slice(0, 200);
  if (!/^\d+\w*\s+\S{2,}/.test(String(q || '').trim())) return { suggestions: [] }; // a house number and part of a street
  if (cache.has(text)) return cache.get(text);
  const photon = await getJson('https://photon.komoot.io/api/?limit=6&lang=en&layer=house&bbox=-180,15,-60,72&q=' + encodeURIComponent(text));
  const seen = new Set(); const out = [];
  for (const f of photon?.features || []) {
    const p = f.properties || {};
    if (p.countrycode !== 'US' || !p.housenumber || !p.street || !p.postcode) continue;
    const s = { street: `${p.housenumber} ${p.street}`, city: p.city || p.town || p.village || p.district || '', state: STATES[p.state] || '', zip: String(p.postcode).slice(0, 5) };
    const k = `${s.street}|${s.zip}`.toUpperCase(); if (seen.has(k) || !s.state) continue; seen.add(k); out.push(s);
  }
  // Use the Census Bureau's spelling where it finds the address (same match the tax lookup uses).
  const checked = await Promise.all(out.slice(0, 5).map(async (s) => { const c = (await census(`${s.street}, ${s.city}, ${s.state} ${s.zip}`))[0]; return c ? { ...c, census: true } : { ...s, census: false }; }));
  let suggestions = checked;
  if (!suggestions.length) suggestions = (await census(text)).slice(0, 5).map((c) => ({ ...c, census: true }));
  const res = { suggestions };
  cache.set(text, res); if (cache.size > 500) cache.delete(cache.keys().next().value);
  return res;
}
