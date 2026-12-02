// Node environment for the browser core: same code, Node stand-ins for DOM APIs.
import fs from 'fs';
import JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { loadPriceList } from '../web/core/pricing.js';
import { loadPackaging } from '../web/core/packaging.js';
const root = new URL('../', import.meta.url);
export const read = (p) => fs.readFileSync(new URL(p, root));
loadPriceList(JSON.parse(read('web/data/pricelist.json')));
loadPackaging(JSON.parse(read('web/data/packaging.json')));
export const env = {
  JSZip, DOMParser, XMLSerializer,
  bidTemplate: new Uint8Array(read('web/templates/bid-template.docx')),
  estimateTemplate: new Uint8Array(read('web/templates/estimate-template.docx')),
  calcTemplate: new Uint8Array(read('web/templates/price-calculator.xlsx')),
  bankLetter: new Uint8Array(read('web/templates/bank-letter.pdf')),
  directory: {},
};
