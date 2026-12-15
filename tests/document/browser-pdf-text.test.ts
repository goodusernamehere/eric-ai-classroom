import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { extractPdfText, PdfTextEmptyError, pdfTextFile } from '@/lib/document/browser-pdf-text';

async function pdfWith(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const line of lines) {
    const page = doc.addPage();
    page.drawText(line, { x: 48, y: 700, size: 18, font });
  }
  return doc.save();
}

describe('browser PDF text', () => {
  it('reads every page and keeps the PDF name on a text/plain file', async () => {
    const data = await pdfWith([
      'Photosynthesis turns light into sugar.',
      'The second page names chlorophyll.',
    ]);
    const seen: number[] = [];
    const { text, pageCount } = await extractPdfText(data, (done) => seen.push(done));
    expect(pageCount).toBe(2);
    expect(text).toContain('Photosynthesis turns light into sugar.');
    expect(text).toContain('chlorophyll');
    expect(seen).toEqual([1, 2]);
    const file = pdfTextFile(new File([data], 'slides.pdf', { type: 'application/pdf' }), text);
    expect(file.name).toBe('slides.pdf');
    expect(file.type).toBe('text/plain');
    expect(file.size).toBeLessThan(data.byteLength);
    expect(await file.text()).toBe(text);
  });

  it('refuses a PDF whose pages have no text', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    await expect(extractPdfText(await doc.save())).rejects.toBeInstanceOf(PdfTextEmptyError);
  });
});
