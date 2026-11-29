import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
export async function pdfItems(path){
  const doc=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(path)),verbosity:0}).promise;
  const out=[];
  for(let p=1;p<=doc.numPages;p++){const pg=await doc.getPage(p);const tc=await pg.getTextContent();
    for(const it of tc.items) out.push({page:p,x:it.transform[4],y:it.transform[5],str:it.str});}
  return out;
}
