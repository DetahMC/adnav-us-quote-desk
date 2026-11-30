// County and city tables from the states' own publications (server/local-tables.js),
// applied to what the Census geocoder returns for an address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { localTable } from '../server/local-tables.js';

const geo = (county, countyFips, place = '') => ({ found: true, county, countyFips, place });

test('South Carolina ST-575: city row by county, unincorporated row outside city limits', () => {
  assert.equal(localTable('SC', geo('Richland County', '45079', 'Columbia city')).rate, 0.08);
  assert.equal(localTable('SC', geo('Horry County', '45051', 'Myrtle Beach city')).rate, 0.09);
  assert.equal(localTable('SC', geo('Horry County', '45051')).rate, 0.08);
  assert.equal(localTable('SC', geo('Greenville County', '45045')).rate, 0.06);
  assert.equal(localTable('SC', geo('Williamsburg County', '45089')).rate, 0.08, 'Williamsburg 1% Capital Projects from 1 May 2026');
  // Lake City is a city named "... City": the Census name is "Lake City city".
  assert.ok(localTable('SC', geo('Florence County', '45041', 'Lake City city')).rate > 0);
  // A town in two counties has a different rate in each.
  assert.equal(localTable('SC', geo('Saluda County', '45081', 'Batesburg-Leesville town')).rate, 0.08);
  assert.equal(localTable('SC', geo('Lexington County', '45063', 'Batesburg-Leesville town')).rate, 0.07);
  assert.ok(localTable('SC', geo('Lexington County', '45063', 'Nowhere town')).block);
});

test('Virginia Tax locality table by county or independent city', () => {
  assert.equal(localTable('VA', geo('Richmond city', '51760', 'Richmond city')).rate, 0.06);
  assert.equal(localTable('VA', geo('Fredericksburg city', '51630')).rate, 0.053);
  assert.equal(localTable('VA', geo('Williamsburg city', '51830')).rate, 0.07);
  assert.ok(localTable('VA', geo('Atlantis', '51999')).block);
});

test('Mississippi 7%, except Jackson and Tupelo which a person must check', () => {
  assert.equal(localTable('MS', geo('Forrest County', '28035', 'Hattiesburg city')).rate, 0.07);
  assert.equal(localTable('MS', geo('Jackson County', '28059', 'Pascagoula city')).rate, 0.07, 'Jackson County is not the city of Jackson');
  assert.match(localTable('MS', geo('Hinds County', '28049', 'Jackson city')).block, /Special Infrastructure/);
  assert.match(localTable('MS', geo('Lee County', '28081', 'Tupelo city')).block, /Water/);
});

test('Idaho 6%, except the resort cities with their own sales tax', () => {
  assert.equal(localTable('ID', geo('Ada County', '16001', 'Boise City city')).rate, 0.06);
  assert.equal(localTable('ID', geo('Blaine County', '16013')).rate, 0.06);
  for (const c of ['Ketchum city', 'Sun Valley city', 'McCall city', 'Sandpoint city', 'Lava Hot Springs city']) assert.ok(localTable('ID', geo('X County', '16000', c)).block, c);
});

test('Hawaii: published maximum pass-on rate where the county surcharge applies', () => {
  for (const f of ['15001', '15003', '15007', '15009']) assert.equal(localTable('HI', geo('County', f)).rate, 0.04712);
  assert.ok(localTable('HI', geo('Kalawao County', '15005')).block);
});

test('no table: other states, or an address the Census did not find', () => {
  assert.equal(localTable('TX', geo('Travis County', '48453')), null);
  assert.equal(localTable('SC', { found: false }), null);
});

test('Arizona remote seller tables: state + county + city, single item tiers, reservations and new towns go to a person', () => {
  const az = (county, place, extra = {}, addr) => localTable('AZ', { ...geo(county, '04013', place), ...extra }, addr);
  const phx = az('Maricopa County', 'Phoenix city', {}, { city: 'Phoenix', zip: '85016' });
  assert.equal(phx.rate, 0.091);
  assert.deepEqual([phx.azSingleItem.over, phx.azSingleItem.overRate], [14338, 0.02]);
  assert.equal(az('Maricopa County', 'Chandler city').rate, 0.078);
  assert.equal(az('Maricopa County', 'Chandler city').azSingleItem, undefined);
  assert.equal(az('Pima County', 'Tucson city').rate, 0.087);
  assert.equal(az('Mohave County', '').rate, 0.056);
  assert.equal(az('Apache County', '').rate, 0.061);
  assert.ok(az('Apache County', '', { reservation: 'Navajo Nation Reservation' }).block);
  assert.ok(az('Pinal County', '', {}, { city: 'San Tan Valley', zip: '85140' }).block, 'new town the Census does not show yet');
  assert.ok(az('Pinal County', 'Florence town').block, 'unreadable in the state PDF');
  assert.ok(az('Maricopa County', 'Phoenix city', {}, { city: 'Phoenix', zip: '85004' }).block, 'stadium district');
});
