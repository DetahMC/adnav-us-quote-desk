// Copies the browser libraries from node_modules into web/vendor so the site
// has no CDN dependency. Run after `npm install` when upgrading versions.
import fs from 'fs';
const files = {
  'node_modules/jszip/dist/jszip.min.js': 'web/vendor/jszip.min.js',
  'node_modules/pdfjs-dist/build/pdf.min.js': 'web/vendor/pdf.min.js',
  'node_modules/pdfjs-dist/build/pdf.worker.min.js': 'web/vendor/pdf.worker.min.js',
  'node_modules/docx-preview/dist/docx-preview.min.js': 'web/vendor/docx-preview.min.js',
  // Trade shows PDF, loaded only when someone downloads it (Urbanist is under the SIL Open Font License).
  'node_modules/jspdf/dist/jspdf.umd.min.js': 'web/vendor/jspdf.umd.min.js',
  'node_modules/@expo-google-fonts/urbanist/500Medium/Urbanist_500Medium.ttf': 'web/vendor/fonts/Urbanist-Medium.ttf',
  'node_modules/@expo-google-fonts/urbanist/700Bold/Urbanist_700Bold.ttf': 'web/vendor/fonts/Urbanist-Bold.ttf',
  'node_modules/@expo-google-fonts/urbanist/LICENSE_FONT': 'web/vendor/fonts/OFL.txt',
  // Text recognition for Salesforce quotes printed through Adobe PDF (no readable text), loaded only when needed.
  'node_modules/tesseract.js/dist/tesseract.min.js': 'web/vendor/tesseract/tesseract.min.js',
  'node_modules/tesseract.js/dist/worker.min.js': 'web/vendor/tesseract/worker.min.js',
  'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js': 'web/vendor/tesseract/tesseract-core-lstm.wasm.js',
  'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js': 'web/vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
  'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz': 'web/vendor/tesseract/eng.traineddata.gz',
};
for (const d of ['tesseract', 'fonts']) fs.mkdirSync(`web/vendor/${d}`, { recursive: true });
for (const [from, to] of Object.entries(files)) { fs.copyFileSync(from, to); console.log(to); }
