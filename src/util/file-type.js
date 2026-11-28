/**
 * Decide what a file really is from its first bytes. The client-supplied content type and file
 * extension are never trusted: they only decide how a file is *labelled*, not whether it is accepted.
 */
export function detectFileType(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: '.pdf' };
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString('latin1') === 'PNG') return { mime: 'image/png', ext: '.png' };
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: '.jpg' };
  const head = buffer.subarray(0, 4).toString('latin1');
  if (head === 'II*\u0000' || head === 'MM\u0000*') return { mime: 'image/tiff', ext: '.tif' };
  if (buffer.length >= 12 && head === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

/** A display-safe file name: no directories, no control characters, bounded length, always ends with the real extension. */
export function safeFilename(name, ext) {
  const base = String(name ?? '')
    .replace(/[\\/]+/g, '/').split('/').pop()
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^\p{L}\p{N}._ ()-]/gu, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, '') || 'document';
  return `${stem}${ext}`;
}
