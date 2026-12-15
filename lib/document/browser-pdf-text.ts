/**
 * Read a PDF's text in the browser (pdf.js on the main thread).
 *
 * The home-page upload used to POST the file. `proxy.ts` matches that route,
 * and Next copies the body for the proxy before the upload handler runs. On
 * the hosted gateway that copy stops after a small window, so a multi-megabyte
 * PDF sits at a few percent and the request dies. The bytes that leave the
 * browser are this text, not the PDF.
 */

type PdfTextItem = { str?: string };

type PdfPage = {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>;
  cleanup: () => void;
};

type PdfDocument = {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
};

type PdfjsModule = {
  getDocument: (params: Record<string, unknown>) => { promise: Promise<PdfDocument> };
};

/** How far local reading may fill the upload chip before the small text POST. */
export const PDF_TEXT_READ_PROGRESS = 0.9;

export class PdfTextEmptyError extends Error {
  constructor() {
    super('This PDF has no text to read.');
    this.name = 'PdfTextEmptyError';
  }
}

let pdfjsPromise: Promise<PdfjsModule> | undefined;

async function loadPdfjs(): Promise<PdfjsModule> {
  pdfjsPromise ??= (async () => {
    const [pdfjs, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.mjs'),
    ]);
    // A real Worker would be another script the proxy does not serve. pdf.js
    // uses this handler on the main thread instead (`PDFWorker` fake worker).
    (globalThis as { pdfjsWorker?: { WorkerMessageHandler: unknown } }).pdfjsWorker = {
      WorkerMessageHandler: worker.WorkerMessageHandler,
    };
    return pdfjs as unknown as PdfjsModule;
  })();
  return pdfjsPromise;
}

function lineOf(items: readonly PdfTextItem[]): string {
  return items
    .map((item) => (typeof item.str === 'string' ? item.str : ''))
    .join(' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * The PDF's text, pages separated by a blank line. `onPage` is called after
 * each page (`done` / `total`). Throws {@link PdfTextEmptyError} when every
 * page's text layer is empty.
 */
export async function extractPdfText(
  data: Uint8Array,
  onPage?: (done: number, total: number) => void,
): Promise<{ text: string; pageCount: number }> {
  const pdfjs = await loadPdfjs();
  // pdf.js takes ownership of the buffer it is given.
  const owned = new Uint8Array(data);
  const task = pdfjs.getDocument({
    data: owned,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
  });
  const doc = await task.promise;
  const parts: string[] = [];
  try {
    const total = doc.numPages;
    for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
      const page = await doc.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const line = lineOf(content.items);
        if (line) parts.push(line);
      } finally {
        page.cleanup();
      }
      onPage?.(pageNumber, total);
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }
  const text = parts.join('\n\n');
  if (!text.trim()) throw new PdfTextEmptyError();
  return { text, pageCount: doc.numPages };
}

/** A `text/plain` file carrying `text`, keeping the PDF's display name. */
export function pdfTextFile(original: File, text: string): File {
  return new File([text], original.name, {
    type: 'text/plain',
    lastModified: original.lastModified,
  });
}
