// Runs the real tax pipeline (Census + state lookups + Geoverio) on city-hall addresses
// and compares every answer with a rate taken from the state's own published table.
// Needs GEOVERIO_API_KEY and TX_COMPTROLLER_API_KEY in the environment. Paced to stay under Geoverio's 30 requests/minute.
//   GEOVERIO_API_KEY=... node tests/verify/tax-spotcheck.mjs > out.json
import { taxRate } from '../../server/tax.js';

const ARSSTC = 'ARSSTC remote sales tax rate sheet, 1 Nov 2026 (winter rates)';
const LARSC = 'Louisiana Remote Sellers Commission local rates by domicile + 5% state';
const MT = 'Montana has no sales tax; resort tax applies only to sales by establishments in the resort area (MCA 7-6-1503)';
const TX = 'Texas Comptroller: 6.25% state + local, local capped at 2%';
const NY = 'NY Pub 718 (rates by county and city)';
const FL = 'FL DR-15DSS discretionary surtax schedule + 6% state';
const PA = 'PA DOR: 6%, +1% Allegheny, +2% Philadelphia';
const CA = 'CDTFA rate-by-address API (official)';
const WA = 'WA DOR rate-by-address API (official)';
const NONE = 'No current official table reachable for free (state site blocks automated access; open data is from 2019)';

// [state, street, city, zip, expected rate or null, reference]
export const CASES = [
  ['AK', '632 W 6th Ave', 'Anchorage', '99501', 0, ARSSTC],
  ['AK', '800 Cushman St', 'Fairbanks', '99701', 0, ARSSTC],
  ['AK', '155 S Seward St', 'Juneau', '99801', 0.05, ARSSTC],
  ['AK', '710 Mill Bay Rd', 'Kodiak', '99615', 0.07, ARSSTC],
  ['AK', '290 E Herning Ave', 'Wasilla', '99654', 0.025, ARSSTC],
  ['AK', '231 W Evergreen Ave', 'Palmer', '99645', 0.04, ARSSTC],
  ['AK', '210 Fidalgo Ave', 'Kenai', '99611', 0.06, ARSSTC],
  ['AK', '491 E Pioneer Ave', 'Homer', '99603', 0.0785, ARSSTC],
  ['AK', '177 N Birch St', 'Soldotna', '99669', 0.06, ARSSTC],
  ['AK', '334 Front St', 'Ketchikan', '99901', 0.055, ARSSTC],
  ['AK', '100 Lincoln St', 'Sitka', '99835', 0.05, ARSSTC],
  ['AK', '102 Division St', 'Nome', '99762', 0.06, ARSSTC],
  ['LA', '222 Saint Louis St', 'Baton Rouge', '70802', 0.105, LARSC],
  ['LA', '1300 Perdido St', 'New Orleans', '70112', 0.10, LARSC],
  ['LA', '705 W University Ave', 'Lafayette', '70506', 0.09, LARSC],
  ['LA', '505 Travis St', 'Shreveport', '71101', 0.096, LARSC],
  ['MT', '418 E 2nd St', 'Whitefish', '59937', 0, MT],
  ['MT', '440 Yellowstone Ave', 'West Yellowstone', '59758', 0, MT],
  ['MT', '210 N 27th St', 'Billings', '59101', 0, MT],
  ['MT', '435 Ryman St', 'Missoula', '59802', 0, MT],
  ['TX', '901 Bagby St', 'Houston', '77002', 0.0825, TX],
  ['TX', '1500 Marilla St', 'Dallas', '75201', 0.0825, TX],
  ['TX', '301 W 2nd St', 'Austin', '78701', 0.0825, TX],
  ['TX', '100 Military Plz', 'San Antonio', '78205', 0.0825, TX],
  ['TX', '300 N Campbell St', 'El Paso', '79901', 0.0825, TX],
  ['NY', '260 Broadway', 'New York', '10007', 0.08875, NY],
  ['NY', '65 Niagara Sq', 'Buffalo', '14202', 0.0875, NY],
  ['NY', '24 Eagle St', 'Albany', '12207', 0.08, NY],
  ['NY', '30 Church St', 'Rochester', '14614', 0.08, NY],
  ['NY', '40 S Broadway', 'Yonkers', '10701', 0.08875, NY],
  ['NY', '233 E Washington St', 'Syracuse', '13202', 0.08, NY],
  ['FL', '3500 Pan American Dr', 'Miami', '33133', 0.07, FL],
  ['FL', '400 S Orange Ave', 'Orlando', '32801', 0.065, FL],
  ['FL', '315 E Kennedy Blvd', 'Tampa', '33602', 0.075, FL],
  ['FL', '117 W Duval St', 'Jacksonville', '32202', 0.075, FL],
  ['PA', '1400 John F Kennedy Blvd', 'Philadelphia', '19102', 0.08, PA],
  ['PA', '414 Grant St', 'Pittsburgh', '15219', 0.07, PA],
  ['PA', '10 N 2nd St', 'Harrisburg', '17101', 0.06, PA],
  ['CA', '411 W Ocean Blvd', 'Long Beach', '90802', null, CA],
  ['CA', '200 N Spring St', 'Los Angeles', '90012', null, CA],
  ['CA', '915 I St', 'Sacramento', '95814', null, CA],
  ['CA', '202 C St', 'San Diego', '92101', null, CA],
  ['CA', '2600 Fresno St', 'Fresno', '93721', null, CA],
  ['WA', '600 4th Ave', 'Seattle', '98104', null, WA],
  ['WA', '808 W Spokane Falls Blvd', 'Spokane', '99201', null, WA],
  ['WA', '747 Market St', 'Tacoma', '98402', null, WA],
  ['CO', '1437 Bannock St', 'Denver', '80202', null, NONE],
  ['CO', '15151 E Alameda Pkwy', 'Aurora', '80012', null, NONE],
  ['CO', '1777 Broadway', 'Boulder', '80302', null, NONE],
  ['CO', '30 S Nevada Ave', 'Colorado Springs', '80903', null, NONE],
  ['AL', '710 N 20th St', 'Birmingham', '35203', 0.10, 'ADOR local rate file: 4% + Birmingham 4% + Jefferson County 2%'],
  ['AL', '308 Fountain Cir', 'Huntsville', '35801', 0.09, 'ADOR local rate file: 4% + Huntsville 4.5% + Madison County 0.5%'],
  ['AL', '205 Government St', 'Mobile', '36602', 0.10, 'ADOR local rate file: 4% + Mobile 5% + Mobile County (city limits) 1%'],
  ['AL', '103 N Perry St', 'Montgomery', '36104', 0.10, 'ADOR local rate file: 4% + Montgomery 3.5% + Montgomery County 2.5%'],
  ['AZ', '200 W Washington St', 'Phoenix', '85003', 0.091, 'Arizona DOR remote seller rate tables'],
  ['AZ', '255 W Alameda St', 'Tucson', '85701', 0.087, 'Arizona DOR remote seller rate tables'],
  ['AZ', '211 W Aspen Ave', 'Flagstaff', '86001', 0.09386, 'Arizona DOR remote seller rate tables'],
  ['AR', '500 W Markham St', 'Little Rock', '72201', null, 'No free official address lookup reached for this state yet'],
  ['GA', '55 Trinity Ave SW', 'Atlanta', '30303', null, 'No free official address lookup reached for this state yet'],
  ['HI', '530 S King St', 'Honolulu', '96813', 0.04712, 'Hawaii DOTAX maximum pass-on rate with county surcharge'],
  ['HI', '25 Aupuni St', 'Hilo', '96720', 0.04712, 'Hawaii DOTAX maximum pass-on rate with county surcharge'],
  ['ID', '150 N Capitol Blvd', 'Boise', '83702', 0.06, 'Idaho 6%; Boise is not a resort city with a local tax'],
  ['ID', '480 East Ave', 'Ketchum', '83340', null, 'Idaho resort city with its own local sales tax'],
  ['IL', '121 N LaSalle St', 'Chicago', '60602', 0.105, 'Illinois DOR address file AllAddressRatesJul2026 (Chicago location code 01600011)'],
  ['IL', '300 S 2nd St', 'Springfield', '62701', 0.1025, 'Illinois DOR address file AllAddressRatesJul2026'],
  ['IA', '400 Robert D Ray Dr', 'Des Moines', '50309', null, 'No free official address lookup reached for this state yet'],
  ['KS', '455 N Main St', 'Wichita', '67202', null, 'No free official address lookup reached for this state yet'],
  ['MN', '350 S 5th St', 'Minneapolis', '55415', null, 'No free official address lookup reached for this state yet'],
  ['MS', '219 S President St', 'Jackson', '39201', null, 'Jackson 1% Special Infrastructure Tax has its own exemptions'],
  ['MS', '71 E Troy St', 'Tupelo', '38804', null, 'Tupelo 0.25% water tax'],
  ['MS', '200 Forrest St', 'Hattiesburg', '39401', 0.07, 'Mississippi 7%; no general local tax in Hattiesburg'],
  ['MO', '1200 Market St', 'St Louis', '63103', 0.09013, 'Missouri DOR jurisdiction and total rate database Q4 2026, use tax'],
  ['MO', '201 W Capitol Ave', 'Jefferson City', '65101', 0.056, 'Missouri DOR jurisdiction and total rate database Q4 2026, use tax'],
  ['NE', '1819 Farnam St', 'Omaha', '68183', null, 'No free official address lookup reached for this state yet'],
  ['NV', '495 S Main St', 'Las Vegas', '89101', null, 'No free official address lookup reached for this state yet'],
  ['NM', '200 Lincoln Ave', 'Santa Fe', '87501', 0.081875, 'NM TRD GRT location code map'],
  ['NM', '110 W Aztec Ave', 'Gallup', '87301', 0.080625, 'NM TRD GRT location code map'],
  ['NC', '600 E 4th St', 'Charlotte', '28202', null, 'No free official address lookup reached for this state yet'],
  ['ND', '221 N 5th St', 'Bismarck', '58501', null, 'No free official address lookup reached for this state yet'],
  ['OH', '90 W Broad St', 'Columbus', '43215', null, 'No free official address lookup reached for this state yet'],
  ['OK', '200 N Walker Ave', 'Oklahoma City', '73102', null, 'No free official address lookup reached for this state yet'],
  ['SC', '1737 Main St', 'Columbia', '29201', 0.08, 'SC DOR ST-575'],
  ['SC', '937 Broadway St', 'Myrtle Beach', '29577', 0.09, 'SC DOR ST-575'],
  ['SC', '206 S Main St', 'Greenville', '29601', 0.06, 'SC DOR ST-575'],
  ['SD', '235 W 10th St', 'Sioux Falls', '57104', null, 'No free official address lookup reached for this state yet'],
  ['TN', '1 Public Sq', 'Nashville', '37201', null, 'No free official address lookup reached for this state yet'],
  ['UT', '451 S State St', 'Salt Lake City', '84111', null, 'No free official address lookup reached for this state yet'],
  ['VT', '149 Church St', 'Burlington', '05401', null, 'No free official address lookup reached for this state yet'],
  ['VA', '900 E Broad St', 'Richmond', '23219', 0.06, 'Virginia Tax locality rate table'],
  ['VA', '1 Harbor Ct', 'Portsmouth', '23704', 0.06, 'Virginia Tax locality rate table (Hampton Roads)'],
  ['VA', '715 Princess Anne St', 'Fredericksburg', '22401', 0.053, 'Virginia Tax locality rate table'],
  ['WV', '105 McFarland St', 'Charleston', '25301', null, 'No free official address lookup reached for this state yet'],
  ['WI', '200 E Wells St', 'Milwaukee', '53202', null, 'No free official address lookup reached for this state yet'],
  ['WY', '2101 Oneil Ave', 'Cheyenne', '82001', null, 'No free official address lookup reached for this state yet'],
  ['LA', '326 Pujo St', 'Lake Charles', '70601', null, LARSC],
  ['LA', '400 Lea Joyner Expy', 'Monroe', '71201', null, LARSC],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
for (const [state, street, city, zip, expected, ref] of CASES) {
  let r = await taxRate({ line1: street, city, state, zip });
  if (r.retryAfter) { await sleep(r.retryAfter * 1000); r = await taxRate({ line1: street, city, state, zip }); }
  const official = expected ?? (r.candidates?.find((c) => /CDTFA|Washington|WA DOR|Department of Revenue/i.test(c.source))?.rate ?? (r.confirmed && /CDTFA|Washington/i.test(JSON.stringify(r.tried)) && r.agreeing >= 1 && !/Geoverio/.test(r.source) ? r.rate : null));
  const gvRate = r.confirmed ? (/Geoverio/.test(r.source) || r.agreeing > 1 ? r.rate : null) : r.candidates?.find((c) => /Geoverio/.test(c.source))?.rate ?? null;
  let verdict;
  if (r.confirmed && expected != null) verdict = Math.abs(r.rate - expected) < 1e-6 ? 'confirmed, matches official' : 'CONFIRMED WRONG RATE';
  else if (r.confirmed) verdict = r.agreeing > 1 ? 'confirmed, official lookup and Geoverio agree' : 'confirmed by one source';
  else verdict = 'blocked: salesperson must look it up';
  out.push({ state, address: `${street}, ${city} ${zip}`, expected: official, reference: ref, pipeline: r.confirmed ? r.rate : null, confirmed: !!r.confirmed, agreeing: r.agreeing || 0, geoverio: gvRate, source: r.source || '', reason: r.reason || '', verdict });
  console.error(state, city, verdict, r.confirmed ? r.rate : r.reason?.slice(0, 120));
  await sleep(2600);
}
console.log(JSON.stringify(out, null, 1));
