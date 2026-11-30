import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCityLine } from '../web/core/salesforce.js';

test('city, state and ZIP are read from every layout Salesforce prints', () => {
  const want = (line, city, state, zip) => assert.deepEqual(parseCityLine(line), { city, state, zip }, line);
  want('Long Beach, Mississippi, 39532', 'Long Beach', 'MS', '39532');
  want('Huntsville, AL 35824', 'Huntsville', 'AL', '35824');
  want('Austin, TX, 78701-1234', 'Austin', 'TX', '78701');
  want('Dayton OH 45431', 'Dayton', 'OH', '45431');
  want('Dayton, OH 454311234', 'Dayton', 'OH', '45431');
  want('Fort Walton Beach, Florida 32548 United States', 'Fort Walton Beach', 'FL', '32548');
  want('Salt Lake City, UT  84111', 'Salt Lake City', 'UT', '84111');
  want('Rapid City South Dakota 57701', 'Rapid City', 'SD', '57701');
  assert.equal(parseCityLine('Suite 250'), null);
});
