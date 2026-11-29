// Copies the browser libraries from node_modules into web/vendor so the site
// has no CDN dependency. Run after `npm install` when upgrading versions.
import fs from 'fs';
const files = {
  'node_modules/jszip/dist/jszip.min.js': 'web/vendor/jszip.min.js',
  'node_modules/pdfjs-dist/build/pdf.min.js': 'web/vendor/pdf.min.js',
  'node_modules/pdfjs-dist/build/pdf.worker.min.js': 'web/vendor/pdf.worker.min.js',
  'node_modules/docx-preview/dist/docx-preview.min.js': 'web/vendor/docx-preview.min.js',
};
for (const [from, to] of Object.entries(files)) { fs.copyFileSync(from, to); console.log(to); }
