// Salesforce quotes "printed" to PDF through Adobe PDF (Distiller) keep their text only as drawings
// (a Type 3 font with no character map), so pdf.js reads gibberish (Q-030362, 30 Nov 2026). The
// site then reads the page image with OCR. This turns the OCR words into the same text runs pdf.js
// gives (page, x, y in PDF points with y up, str), so the Salesforce parser reads both the same way.

/** True when pdf.js text looks unreadable: mostly symbols, or no ordinary words at all. */
export function looksGarbled(items) {
  const s = items.map((i) => i.str || '').join(' ');
  const letters = (s.match(/[A-Za-z0-9]/g) || []).length;
  const visible = (s.match(/\S/g) || []).length;
  if (!visible) return true;
  return letters / visible < 0.6 || !/\b(Quote|Bill|Ship|Total|Qty)\b/.test(s);
}

/**
 * lines: OCR lines [{baseline:{x0,y0,x1,y1}, words:[{text, bbox:{x0,y0,x1,y1}}]}] in image pixels.
 * scale: image pixels per PDF point. pageHeight: page height in points.
 * Words closer than about two spaces are joined into one run, as a PDF writes them.
 */
export function ocrLinesToItems(lines, { scale, pageHeight, page = 1 }) {
  const out = [];
  for (const ln of lines || []) {
    const words = (ln.words || []).filter((w) => String(w.text || '').trim()).sort((a, b) => a.bbox.x0 - b.bbox.x0);
    if (!words.length) continue;
    const h = Math.max(...words.map((w) => w.bbox.y1 - w.bbox.y0));
    const baseAt = (x) => { const b = ln.baseline; if (!b || b.x1 === b.x0) return words[0].bbox.y1; return b.y0 + ((b.y1 - b.y0) * (x - b.x0)) / (b.x1 - b.x0); };
    let run = null;
    const flush = () => { if (run) out.push({ page, x: run.x0 / scale, y: pageHeight - baseAt(run.x0) / scale, str: run.text }); run = null; };
    for (const w of words) {
      if (run && w.bbox.x0 - run.x1 <= h * 0.9) { run.text += ' ' + w.text.trim(); run.x1 = w.bbox.x1; }
      else { flush(); run = { x0: w.bbox.x0, x1: w.bbox.x1, text: w.text.trim() }; }
    }
    flush();
  }
  return out;
}
