import os from 'node:os';
import path from 'node:path';

/** Reads the text in an image with tesseract.js. The worker is always released, even when reading fails. */
export async function recognizeImageText(buffer) {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, { cachePath: path.join(os.tmpdir(), 'fitsure-tessdata') });
  try {
    const result = await worker.recognize(buffer);
    return result?.data?.text ?? '';
  } finally {
    await worker.terminate().catch(() => {});
  }
}
