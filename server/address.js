// Address suggestions while the salesperson types a street address, like a maps search box.
//
// Where the suggestions come from (all free), first one available wins:
//   - Geoverio Address Autocomplete (200+ million US addresses), with the same GEOVERIO_API_KEY the
//     sales tax cross-check already uses. Free tier: 10,000 requests a month, 30 a minute, shared
//     with the tax lookups. The key stays on the server.
//   - Geoapify address autocomplete, when GEOAPIFY_API_KEY is set (free plan, 3,000 a day).
//   - Photon (komoot's free OpenStreetMap search, no key). Fewer US house numbers.
// If one is busy or out of quota, the next one answers.
// Each suggestion is then checked with the US Census Bureau geocoder, and the Census spelling is
// used when it finds the same building, because the sales tax lookup also starts from the Census match.
// A suggestion must keep the house number and the street the salesperson typed: a "nearest guess"
// on another street is never offered.
// Only the text typed in the street box is sent.
const STATES = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY', 'Puerto Rico': 'PR' };
const CODES = new Set(Object.values(STATES));
const titleCase = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw)\b/g, (m) => m.toUpperCase());

// USPS street words: both spellings compare as the same word.
const WORDS = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', NE: 'NORTHEAST', NW: 'NORTHWEST', SE: 'SOUTHEAST', SW: 'SOUTHWEST', AVE: 'AVENUE', AV: 'AVENUE', BLVD: 'BOULEVARD', ST: 'STREET', RD: 'ROAD', DR: 'DRIVE', LN: 'LANE', CT: 'COURT', PL: 'PLACE', PKWY: 'PARKWAY', HWY: 'HIGHWAY', CIR: 'CIRCLE', TER: 'TERRACE', TRL: 'TRAIL', SQ: 'SQUARE', FWY: 'FREEWAY', EXPY: 'EXPRESSWAY', CTR: 'CENTER', PLZ: 'PLAZA', LOOP: 'LOOP', WAY: 'WAY', MT: 'MOUNT', FT: 'FORT', STE: 'SUITE', SAINT: 'ST' };
const SHORT = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [v, k]));
const DIRS = new Set(['NORTH', 'SOUTH', 'EAST', 'WEST', 'NORTHEAST', 'NORTHWEST', 'SOUTHEAST', 'SOUTHWEST']);
const tokens = (s) => String(s || '').toUpperCase().replace(/[.,#]/g, ' ').split(/\s+/).filter(Boolean);
const full = (t) => WORDS[t] || t;

/** "3800 Hamner Av" -> { num: '3800', words: ['HAMNER', 'AV'] } */
export function parseTyped(q) {
  const m = String(q || '').trim().match(/^(\d+[A-Za-z]?(?:-\d+)?)\s+(.+)$/);
  return m ? { num: m[1].toUpperCase(), words: tokens(m[2]) } : null;
}

/** Does the street "West Ocean Avenue" continue what was typed ("Ocean Av", "W Oce", ...)? */
export function streetContinues(typedWords, street) {
  const R = tokens(street).map(full);
  const T = typedWords.map((t, i) => (i < typedWords.length - 1 ? full(t) : t));
  const tryFrom = (j0) => {
    for (let i = 0; i < T.length; i++) {
      const r = R[j0 + i]; if (!r) return false;
      if (i < T.length - 1) { if (r !== T[i]) return false; continue; }
      const t = T[i]; // last word may still be half typed: "Penn", "Av", "W"
      if (!(r.startsWith(t) || (SHORT[r] || '').startsWith(t) || r === full(t))) return false;
    }
    return true;
  };
  // The salesperson may leave out a leading direction ("Ocean Ave" for "W Ocean Ave").
  if (tryFrom(0) || (DIRS.has(R[0]) && tryFrom(1))) return true;
  // ...or type the city after the whole street ("3800 Hamner Ave Norco").
  for (let n = T.length - 1; n >= 1; n--) {
    const head = typedWords.slice(0, n).map(full);
    const R2 = DIRS.has(R[0]) && head[0] !== R[0] ? R.slice(1) : R;
    if (R2.length === n && head.every((t, i) => t === R2[i])) return true;
  }
  return false;
}
const sameNumber = (a, b) => String(a || '').toUpperCase().replace(/\s/g, '') === String(b || '').toUpperCase().replace(/\s/g, '');

async function getJson(url, ms = 6000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'quote-desk/1.0', Accept: 'application/json' } }); return r.ok ? await r.json() : { failed: r.status }; } catch { return { failed: 'unreachable' }; } finally { clearTimeout(t); }
}

/** "2263 SANTA CLARA AVE, ALAMEDA, CA, 94501" -> {street, city, state, zip} */
function fromCensus(m) {
  const [street, city, state, zip] = String(m || '').split(',').map((s) => s.trim());
  return street && state && zip ? { street: titleCase(street), city: titleCase(city), state, zip } : null;
}
async function census(line, ms = 5000) {
  const d = await getJson('https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=' + encodeURIComponent(line), ms);
  return (d?.result?.addressMatches || []).map((m) => fromCensus(m.matchedAddress)).filter(Boolean);
}

// ---- where the typing suggestions come from
async function geoverio(text, key, state) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const qs = new URLSearchParams({ q: text, limit: '8' }); if (/^[A-Z]{2}$/.test(state || '')) qs.set('state', state);
    const r = await fetch('https://autocomplete.geoverio.com/v1/autocomplete?' + qs, { signal: ctl.signal, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'User-Agent': 'quote-desk/1.0' } });
    if (!r.ok) return { failed: r.status, list: [] };
    const d = await r.json();
    return { list: (d.suggestions || []).map((p) => ({ num: p.house || '', streetName: p.street || '', city: p.city || '', state: String(p.state || '').toUpperCase(), zip: String(p.zip || '').slice(0, 5) })) };
  } catch { return { failed: 'unreachable', list: [] }; } finally { clearTimeout(t); }
}
async function geoapify(text, key) {
  const d = await getJson('https://api.geoapify.com/v1/geocode/autocomplete?' + new URLSearchParams({ text, filter: 'countrycode:us,pr', format: 'json', lang: 'en', limit: '8', apiKey: key }), 5000);
  if (d.failed) return { failed: true, list: [] };
  return { list: (d.results || []).map((p) => ({ num: p.housenumber || '', streetName: p.street || '', city: p.city || p.town || p.village || p.suburb || p.county || '', state: (p.state_code || STATES[p.state] || (p.country_code === 'pr' ? 'PR' : '')).toUpperCase(), zip: String(p.postcode || '').slice(0, 5) })) };
}
async function photon(text) {
  const d = await getJson('https://photon.komoot.io/api/?limit=10&lang=en&layer=house&layer=street&bbox=-180,15,-60,72&q=' + encodeURIComponent(text), 5000);
  if (d.failed) return { failed: true, list: [] };
  return { list: (d.features || []).filter((f) => ['US', 'PR'].includes(f.properties?.countrycode)).map(({ properties: p }) => ({ num: p.housenumber || '', streetName: p.street || (p.type === 'street' ? p.name : '') || '', city: p.city || p.town || p.village || p.district || '', state: STATES[p.state] || (p.countrycode === 'PR' ? 'PR' : ''), zip: String(p.postcode || '').slice(0, 5) })) };
}

const cache = new Map();
export async function suggestAddress({ q, city = '', state = '', zip = '' }, { fetchers } = {}) {
  const typed = parseTyped(q); if (!typed || !typed.words.length || typed.words.join('').length < 2) return { suggestions: [] }; // a house number and part of a street
  // Only what is typed in the street box is searched. City, state and ZIP already on the quote may
  // belong to an earlier address, so they only put matching places first; they never hide others.
  const text = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  const prefer = (s) => (state && s.state === String(state).toUpperCase() ? 0 : 1) + (/^\d{5}/.test(zip) && s.zip === String(zip).slice(0, 5) ? 0 : 1);
  const ckey = [text, state, zip].join('|');
  if (cache.has(ckey)) return cache.get(ckey);
  const st = String(state || '').toUpperCase();
  const chain = [
    process.env.GEOVERIO_API_KEY && ['geoverio', (t) => geoverio(t, process.env.GEOVERIO_API_KEY, st)],
    process.env.GEOAPIFY_API_KEY && ['geoapify', (t) => geoapify(t, process.env.GEOAPIFY_API_KEY)],
    ['photon', photon],
  ].filter(Boolean);
  // Keep only places on the street that was typed. A street without the house number becomes
  // "typed number + that street", and is offered only if the Census Bureau finds that building.
  const pick = (list) => {
    const seen = new Set(); const out = [];
    for (const p of list) {
      if (!p.streetName || !CODES.has(p.state) || !streetContinues(typed.words, p.streetName)) continue;
      if (p.num && !sameNumber(p.num, typed.num)) continue;
      const c = { street: `${typed.num} ${p.streetName}`, city: p.city, state: p.state, zip: p.zip, mustCheck: !p.num || !p.zip };
      const k = `${c.street}|${c.city}|${c.state}`.toUpperCase(); if (seen.has(k)) continue; seen.add(k); out.push(c);
    }
    return out;
  };
  // The first source with a usable answer wins; one that is busy, or knows nothing on that street, hands over.
  let source = 'census'; let anyAnswered = false; let cands = [];
  for (const [name, fn] of chain) {
    const found = await (fetchers?.[name] || fn)(text);
    if (found.failed) continue;
    anyAnswered = true; cands = pick(found.list);
    if (cands.length) { source = name; break; }
  }
  // Half-typed last word ("1406 Oak Hill D"): ask the first source without it, and keep only streets
  // that the half word starts ("Oak Hill Dr", not "Oak Hill Rd").
  if (!cands.length && typed.words.length > 1 && chain.length) {
    const [name, fn] = chain[0];
    const found = await (fetchers?.[name] || fn)(text.replace(/\s+\S+$/, ''));
    if (!found.failed) { anyAnswered = true; cands = pick(found.list); if (cands.length) source = name; }
  }
  // Use the Census Bureau's spelling where it finds the same building (same match the tax lookup uses).
  const check = fetchers?.census || census;
  const checked = await Promise.all(cands.slice(0, 8).map(async (s) => {
    const c = (await check(`${s.street}, ${s.city}, ${s.state} ${s.zip}`.replace(/\s+$/, '')))[0];
    const same = c && c.state === s.state && sameNumber(parseTyped(c.street)?.num, typed.num) && streetContinues(typed.words, parseTyped(c.street)?.words.join(' '));
    if (same) return { street: c.street, city: c.city, state: c.state, zip: c.zip, census: true };
    return s.mustCheck ? null : { street: s.street, city: s.city, state: s.state, zip: s.zip, census: false };
  }));
  let suggestions = checked.filter(Boolean);
  // A full address typed in one go ("2263 Santa Clara Ave Alameda CA") that the search did not list.
  if (!suggestions.length) suggestions = (await check(text)).filter((c) => sameNumber(parseTyped(c.street)?.num, typed.num) && streetContinues(typed.words.slice(0, 1), parseTyped(c.street)?.words.join(' '))).slice(0, 5).map((c) => ({ ...c, census: true }));
  suggestions = suggestions.map((x, i) => [x, prefer(x), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([x]) => x);
  const seen2 = new Set(); suggestions = suggestions.filter((s) => { const k = `${s.street}|${s.zip}`.toUpperCase(); if (seen2.has(k)) return false; seen2.add(k); return true; }).slice(0, 5);
  const res = { suggestions, source: suggestions.length && cands.length ? source : 'census' };
  if (anyAnswered) { cache.set(ckey, res); if (cache.size > 500) cache.delete(cache.keys().next().value); } // never remember a failed lookup
  return res;
}
