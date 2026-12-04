// Address suggestions while the salesperson types a street address, like a maps search box.
//
// Where the suggestions come from, first one available wins:
//   - Google Places Autocomplete, only when GOOGLE_MAPS_API_KEY is set on the server. Google's free
//     monthly allowance covers this desk (typing sessions that end in a pick are free; 10,000 picks a
//     month free). Picking a Google suggestion fetches its ZIP once (placeDetails below).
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
const WORDS = { N: 'NORTH', S: 'SOUTH', E: 'EAST', W: 'WEST', NE: 'NORTHEAST', NW: 'NORTHWEST', SE: 'SOUTHEAST', SW: 'SOUTHWEST', AVE: 'AVENUE', AV: 'AVENUE', BLVD: 'BOULEVARD', ST: 'STREET', RD: 'ROAD', DR: 'DRIVE', LN: 'LANE', CT: 'COURT', PL: 'PLACE', PKWY: 'PARKWAY', HWY: 'HIGHWAY', CIR: 'CIRCLE', TER: 'TERRACE', TRL: 'TRAIL', SQ: 'SQUARE', FWY: 'FREEWAY', EXPY: 'EXPRESSWAY', CTR: 'CENTER', PLZ: 'PLAZA', LOOP: 'LOOP', WAY: 'WAY', MT: 'MOUNT', FT: 'FORT', STE: 'SUITE', SAINT: 'ST', LNDG: 'LANDING', XING: 'CROSSING', HOLW: 'HOLLOW', CV: 'COVE', PT: 'POINT', RDG: 'RIDGE', BND: 'BEND', GLN: 'GLEN', HTS: 'HEIGHTS', VW: 'VIEW', VLY: 'VALLEY', CRK: 'CREEK', CRES: 'CRESCENT', ALY: 'ALLEY', SPGS: 'SPRINGS', SPG: 'SPRING', FLS: 'FALLS', MDW: 'MEADOW', MDWS: 'MEADOWS', ISL: 'ISLE', CYN: 'CANYON', GRV: 'GROVE', HBR: 'HARBOR', HL: 'HILL', HLS: 'HILLS', KNL: 'KNOLL', LK: 'LAKE', LKS: 'LAKES', MNR: 'MANOR', ORCH: 'ORCHARD', PNES: 'PINES', RNCH: 'RANCH', SHR: 'SHORE', SHRS: 'SHORES', STA: 'STATION', TRCE: 'TRACE', VIS: 'VISTA', VLG: 'VILLAGE', CSWY: 'CAUSEWAY', EXT: 'EXTENSION', FRK: 'FORK', GDNS: 'GARDENS', GTWY: 'GATEWAY', JCT: 'JUNCTION', PSGE: 'PASSAGE', SKWY: 'SKYWAY', TPKE: 'TURNPIKE', WLS: 'WELLS', BYP: 'BYPASS', CMN: 'COMMON', CTS: 'COURTS', DRS: 'DRIVES', EST: 'ESTATE', ESTS: 'ESTATES' };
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

// Google Places Autocomplete (New). Only the typed text and the bias state go to Google.
const GOOGLE_STATE_CENTER = { AL: [32.8, -86.8], AK: [61.4, -150.0], AZ: [33.7, -111.9], AR: [34.8, -92.3], CA: [36.8, -119.4], CO: [39.6, -105.0], CT: [41.6, -72.7], DE: [39.2, -75.5], DC: [38.9, -77.0], FL: [28.1, -81.6], GA: [33.6, -84.0], HI: [21.3, -157.8], ID: [43.6, -116.2], IL: [41.5, -88.5], IN: [39.8, -86.2], IA: [41.7, -93.1], KS: [38.5, -97.0], KY: [38.0, -85.0], LA: [30.6, -91.4], ME: [44.1, -70.0], MD: [39.1, -76.8], MA: [42.3, -71.5], MI: [42.7, -84.0], MN: [45.0, -93.5], MS: [32.3, -89.6], MO: [38.5, -92.3], MT: [46.0, -110.5], NE: [41.2, -96.8], NV: [36.6, -115.5], NH: [43.0, -71.5], NJ: [40.3, -74.5], NM: [35.1, -106.4], NY: [41.4, -74.3], NC: [35.6, -79.4], ND: [46.9, -97.8], OH: [40.2, -82.8], OK: [35.6, -97.3], OR: [44.6, -122.6], PA: [40.4, -76.6], RI: [41.7, -71.5], SC: [34.0, -81.0], SD: [43.9, -97.6], TN: [35.9, -86.4], TX: [31.0, -97.5], UT: [40.5, -111.9], VT: [44.1, -72.7], VA: [37.8, -77.6], WA: [47.4, -121.8], WV: [38.5, -81.0], WI: [43.6, -89.0], WY: [42.0, -106.5], PR: [18.2, -66.4] };
async function google(text, key, states, session, names = false) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const body = { input: text, includedRegionCodes: ['us', 'pr'], languageCode: 'en', ...(session ? { sessionToken: session } : {}) };
    const c = GOOGLE_STATE_CENTER[states[0]]; if (c) body.locationBias = { circle: { center: { latitude: c[0], longitude: c[1] }, radius: 50000 } };
    const r = await fetch('https://places.googleapis.com/v1/places:autocomplete', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key } , body: JSON.stringify(body) });
    if (!r.ok) return { failed: r.status, list: [] };
    const d = await r.json();
    const list = [];
    for (const x of d.suggestions || []) {
      const p = x.placePrediction; if (!p?.placeId) continue;
      const main = p.structuredFormat?.mainText?.text || String(p.text?.text || '').split(',')[0];
      // "Kemp, TX, USA" or, for a business, "A Avenue, Long Beach, MS, USA": the town and state are last.
      const parts = String(p.structuredFormat?.secondaryText?.text || '').split(',').map((v) => v.trim()).filter((v) => v && !/^(USA|United States|Puerto Rico)$/i.test(v));
      const rest = parts.length >= 2 ? parts.slice(-2) : [parts[0] || '', ''];
      const stTok = (rest[1] || '').split(/\s+/)[0]; const stCode = (CODES.has(stTok) ? stTok : STATES[rest[1]] || '').toUpperCase();
      if (names) { if (CODES.has(stCode)) list.push({ label: main, city: rest[0] || '', state: stCode, placeId: p.placeId }); continue; }
      const m = String(main).match(/^(\d+[A-Za-z]?(?:-\d+)?)\s+(.+)$/); if (!m) continue;
      list.push({ num: m[1], streetName: m[2], city: rest[0] || '', state: stCode, zip: '', placeId: p.placeId });
    }
    return { list };
  } catch { return { failed: 'unreachable', list: [] }; } finally { clearTimeout(t); }
}
/** Google Place Details, address fields only: { street, city, state, zip } or { error }. */
async function googleDetails(id, session) {
  const key = process.env.GOOGLE_MAPS_API_KEY; if (!key || !/^[\w-]{10,300}$/.test(String(id || ''))) return { error: 'not available' };
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}${session ? '?sessionToken=' + encodeURIComponent(session) : ''}`, { signal: ctl.signal, headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'addressComponents' } });
    if (!r.ok) return { error: `Google answered ${r.status}` };
    const d = await r.json(); const get = (type, short) => { const c = (d.addressComponents || []).find((x) => (x.types || []).includes(type)); return c ? (short ? c.shortText : c.longText) : ''; };
    const street = [get('street_number', true), get('route', true)].filter(Boolean).join(' ');
    const out = { street, city: get('locality') || get('sublocality') || get('postal_town') || get('neighborhood') || get('administrative_area_level_3'), state: get('administrative_area_level_1', true) || (get('country', true) === 'PR' ? 'PR' : ''), zip: get('postal_code', true) };
    if (!out.street || !out.zip) return { error: 'Google has no street address for that place' };
    return out;
  } catch { return { error: 'Google could not be reached' }; } finally { clearTimeout(t); }
}
/** A picked Google suggestion: its street, city, state and ZIP (Place Details, address fields only). */
export async function placeDetails(id, session) {
  const out = await googleDetails(id, session); if (out.error) return out;
  const c = (await census(`${out.street}, ${out.city}, ${out.state} ${out.zip}`))[0];
  const mine = parseTyped(out.street); const theirs = parseTyped(c?.street);
  const same = c && c.state === out.state && mine && theirs && sameNumber(theirs.num, mine.num) && streetContinues(mine.words, theirs.words.join(' ')) && streetContinues(theirs.words, mine.words.join(' '));
  return same ? { ...c, census: true } : { ...out, census: false };
}

/**
 * The Census Bureau's street list misses real addresses (business campuses, new buildings: 5600 West Sand Lake
 * Road, Orlando, Sean 4 Dec 2026). Google Maps, then Geoverio, is asked for the same house number, street, state
 * and ZIP. Found: { found: true, source, matched }. The Census is still what places a street inside tax lines.
 */
export async function verifyAddress({ line1, city, state, zip }, { fetchers } = {}) {
  const typed = parseTyped(line1); const zip5 = String(zip || '').slice(0, 5); state = String(state || '').toUpperCase();
  if (!typed || !/^\d{5}$/.test(zip5) || !CODES.has(state)) return { found: false };
  const text = `${line1}, ${city}, ${state} ${zip5}`;
  const same = (num, streetName) => { const t = parseTyped(`${num} ${streetName}`); return !!t && sameNumber(t.num, typed.num) && streetContinues(typed.words, streetName) && streetContinues(t.words, typed.words.join(' ')); };
  const show = (a) => `${titleCase(a.street)}, ${titleCase(a.city)}, ${a.state} ${a.zip}`;
  const gKey = process.env.GOOGLE_MAPS_API_KEY;
  if (gKey || fetchers?.google) {
    const g = await (fetchers?.google || ((q) => google(q, gKey, [state])))(text);
    for (const p of (g.list || []).filter((x) => x.state === state && same(x.num, x.streetName)).slice(0, 2)) {
      const d = await (fetchers?.details || googleDetails)(p.placeId);
      const dt = d && !d.error && parseTyped(d.street);
      if (dt && d.state === state && String(d.zip).slice(0, 5) === zip5 && same(dt.num, dt.words.join(' '))) return { found: true, source: 'Google Maps', matched: show({ ...d, zip: zip5 }) };
    }
  }
  const vKey = process.env.GEOVERIO_API_KEY;
  if (vKey || fetchers?.geoverio) {
    const v = await (fetchers?.geoverio || ((q) => geoverio(q, vKey, state)))(text);
    const hit = (v.list || []).find((x) => x.state === state && x.zip === zip5 && same(x.num, x.streetName));
    if (hit) return { found: true, source: 'Geoverio', matched: show({ street: `${hit.num} ${hit.streetName}`, city: hit.city || city, state, zip: zip5 }) };
  }
  return { found: false };
}

// The salesperson's own state, from their internet address, so homes and customers near them come
// first, the way a maps search box does. GeoJS (free, no key) answers; Geoverio IP Lookup (same key
// as the tax check) is asked only if GeoJS does not. Remembered for a day per address.
const ipStates = new Map();
const toCode = (g) => { g = String(g || '').trim(); return CODES.has(g.toUpperCase()) ? g.toUpperCase() : STATES[g] || ''; };
async function timed(url, opts = {}, ms = 3000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: ctl.signal }); return r.ok ? await r.json() : null; } catch { return null; } finally { clearTimeout(t); }
}
export async function stateOfIp(ip) {
  ip = String(ip || '').trim().replace(/^::ffff:/, '');
  if (!/^[\d.]+$|^[\da-f:]+$/i.test(ip) || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/i.test(ip)) return '';
  const hit = ipStates.get(ip); if (hit && Date.now() - hit.at < 864e5) return hit.state;
  let state = '';
  const g = await timed(`https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`, { headers: { Accept: 'application/json' } });
  if (g && g.country_code === 'US') state = toCode(g.region);
  if (!state && process.env.GEOVERIO_API_KEY) {
    const d = await timed(`https://ip.geoverio.com/v1/ip/${encodeURIComponent(ip)}?fields=location`, { headers: { Authorization: `Bearer ${process.env.GEOVERIO_API_KEY}`, Accept: 'application/json' } });
    const l = d?.location || {}; if (l.country === 'US') state = toCode(l.region);
  }
  ipStates.set(ip, { state, at: Date.now() }); if (ipStates.size > 2000) ipStates.delete(ipStates.keys().next().value);
  return state;
}

const cache = new Map();
export async function suggestAddress({ q, city = '', state = '', zip = '', near = '', session = '' }, { fetchers } = {}) {
  const typed = parseTyped(q);
  // No house number yet ("Leidos Long Beach", "Oak Hill Dr Kemp"): only Google can search by name.
  // Its places are listed as Google gives them; picking one fills the address (placeDetails).
  if (!typed) {
    const words = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (words.replace(/\s/g, '').length < 4 || !process.env.GOOGLE_MAPS_API_KEY) return { suggestions: [] };
    const nk = ['name', words, state, near].join('|'); if (cache.has(nk)) return cache.get(nk);
    const found = await (fetchers?.googleNames || ((t) => google(t, process.env.GOOGLE_MAPS_API_KEY, [near, state].map((x) => String(x || '').toUpperCase()).filter((x) => CODES.has(x)), session, true)))(words);
    if (found.failed) return { suggestions: [] };
    const res = { suggestions: found.list.filter((p) => CODES.has(p.state)).slice(0, 5).map((p) => ({ street: p.label, city: p.city, state: p.state, zip: '', placeId: p.placeId })), source: 'google' };
    cache.set(nk, res); return res;
  }
  if (!typed.words.length || typed.words.join('').length < 2) return { suggestions: [] }; // a house number and part of a street
  // Only what is typed in the street box is searched. City, state and ZIP already on the quote may
  // belong to an earlier address, so they only put matching places first; they never hide others.
  const text = String(q || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  const st = String(state || '').toUpperCase(); const me = String(near || '').toUpperCase();
  // Places in the quote's state, then the salesperson's own state, come first; nothing is hidden.
  const prefer = (s) => (st && s.state === st ? 0 : 2) + (/^\d{5}/.test(zip) && s.zip === String(zip).slice(0, 5) ? 0 : 1) + (me && s.state === me ? 0 : 1);
  const ckey = [text, st, zip, me].join('|');
  if (cache.has(ckey)) return cache.get(ckey);
  const bias = [...new Set([st, me].filter((x) => CODES.has(x)))];
  // Geoverio ranks by one state: ask for the quote's state and the salesperson's state side by side.
  const gv = async (t) => {
    const key = process.env.GEOVERIO_API_KEY; const runs = await Promise.all((bias.length ? bias : ['']).map((b) => geoverio(t, key, b)));
    const ok = runs.filter((x) => !x.failed); return ok.length ? { list: ok.flatMap((x) => x.list) } : runs[0];
  };
  const chain = [
    process.env.GOOGLE_MAPS_API_KEY && ['google', (t) => google(t, process.env.GOOGLE_MAPS_API_KEY, [me, st].filter((x) => CODES.has(x)), session)],
    process.env.GEOVERIO_API_KEY && ['geoverio', gv],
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
      const c = { street: `${typed.num} ${p.streetName}`, city: p.city, state: p.state, zip: p.zip, mustCheck: !p.placeId && (!p.num || !p.zip), ...(p.placeId ? { placeId: p.placeId } : {}) };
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
  const sameBuilding = (c, s) => c && c.state === s.state && sameNumber(parseTyped(c.street)?.num, typed.num) && streetContinues(typed.words, parseTyped(c.street)?.words.join(' '));
  const checked = await Promise.all(cands.slice(0, 8).map(async (s) => {
    // Google suggestions get their ZIP and Census check when picked (placeDetails), not while typing.
    if (s.placeId) return { street: s.street, city: s.city, state: s.state, zip: '', placeId: s.placeId };
    let c = (await check(`${s.street}, ${s.city}, ${s.state} ${s.zip}`.replace(/\s+$/, '')))[0];
    // A source can carry a wrong town (a county name, say) or ZIP: try the street with the ZIP alone,
    // then with the town alone, and take the Census Bureau's town and ZIP when it finds that building.
    if (!sameBuilding(c, s) && s.zip) c = (await check(`${s.street}, ${s.state} ${s.zip}`))[0];
    if (!sameBuilding(c, s) && s.city) c = (await check(`${s.street}, ${s.city}, ${s.state}`))[0];
    if (!sameBuilding(c, s)) { const only = await check(`${s.street}, ${s.state}`); if (only.length === 1) c = only[0]; } // one such building in the state
    if (sameBuilding(c, s)) return { street: c.street, city: c.city, state: c.state, zip: c.zip, census: true };
    return s.mustCheck ? null : { street: s.street, city: s.city, state: s.state, zip: s.zip, census: false };
  }));
  let suggestions = checked.filter(Boolean);
  // A full address typed in one go ("2263 Santa Clara Ave Alameda CA") that the search did not list.
  if (!suggestions.length) suggestions = (await check(text)).filter((c) => sameNumber(parseTyped(c.street)?.num, typed.num) && streetContinues(typed.words.slice(0, 1), parseTyped(c.street)?.words.join(' '))).slice(0, 5).map((c) => ({ ...c, census: true }));
  suggestions = suggestions.map((x, i) => [x, prefer(x), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([x]) => x);
  const seen2 = new Set(); suggestions = suggestions.filter((s) => { const k = `${s.street}|${s.zip || s.city + s.state}`.toUpperCase(); if (seen2.has(k)) return false; seen2.add(k); return true; }).slice(0, 5);
  const res = { suggestions, source: suggestions.length && cands.length ? source : 'census' };
  if (anyAnswered) { cache.set(ckey, res); if (cache.size > 500) cache.delete(cache.keys().next().value); } // never remember a failed lookup
  return res;
}
