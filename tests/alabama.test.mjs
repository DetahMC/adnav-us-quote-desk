// Alabama local rates from the state's own monthly file (server/alabama.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { alabamaRate } from '../server/alabama.js';

const none = async () => [];
const geo = (place, county, fips) => ({ place, county, countyFips: fips });
test('cities: state 4% + city + the county tax for city limits', async () => {
  assert.equal((await alabamaRate(geo('Huntsville city', 'Madison County', '01089'), 'Huntsville', none)).rate, 0.09);
  assert.equal((await alabamaRate(geo('Madison city', 'Madison County', '01089'), 'Madison', none)).rate, 0.09);
  assert.equal((await alabamaRate(geo('Birmingham city', 'Jefferson County', '01073'), 'Birmingham', none)).rate, 0.10);
  assert.equal((await alabamaRate(geo('Tuscaloosa city', 'Tuscaloosa County', '01125'), 'Tuscaloosa', none)).rate, 0.10);
  assert.equal((await alabamaRate(geo('Mobile city', 'Mobile County', '01097'), 'Mobile', none)).rate, 0.10);
  assert.equal((await alabamaRate(geo('Montgomery city', 'Montgomery County', '01101'), 'Montgomery', none)).rate, 0.10);
});
test('blocks what the file cannot settle', async () => {
  assert.match((await alabamaRate(geo('Spanish Fort city', 'Baldwin County', '01003'), 'Spanish Fort', none)).block, /districts/);
  assert.match((await alabamaRate(geo('', 'Madison County', '01089'), 'Huntsville', async () => ['Huntsville city'])).block, /police jurisdiction/);
  assert.match((await alabamaRate(geo('', 'Madison County', '01089'), 'Huntsville', async () => null)).block, /could not be reached/);
  assert.match((await alabamaRate(geo('Southside city', 'Calhoun County', '01015'), 'Southside', none)).block || '', /cannot be read/);
});
