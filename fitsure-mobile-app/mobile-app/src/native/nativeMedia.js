import { isNative, toNative } from './nativeBridge';

// Get a photo or a document from the person.
// In the phone app the app itself opens the camera / gallery / file picker (and asks for permission),
// then hands the file back. In a normal browser this falls back to the browser's own file chooser.
let counter = 0;

const toFile = (base64, mime, name) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new File([bytes], name || 'file', { type: mime || 'application/octet-stream' });
};

function browserPick(kind) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = kind === 'file' ? '*/*' : kind === 'document' ? 'image/*,application/pdf' : 'image/*';
    if (kind === 'camera') input.setAttribute('capture', 'environment');
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * kind: 'camera' (back camera), 'gallery' (photos), 'document' (a photo or a PDF from the phone's files).
 * Resolves with a File, or null when the person closed it without choosing.
 * Rejects with an Error whose `code` is 'denied' when camera permission is off.
 */
export function pickMedia(kind) {
  if (!isNative) return browserPick(kind);
  return new Promise((resolve, reject) => {
    counter += 1;
    const id = counter;
    const onResult = (event) => {
      const d = event?.detail;
      if (!d || d.id !== id) return;
      window.removeEventListener('nativeMedia', onResult);
      if (d.status === 'ok' && d.base64) {
        try { resolve(toFile(d.base64, d.mime, d.name)); } catch (err) { reject(err); }
      } else if (d.status === 'denied') {
        const err = new Error('Camera permission is off for FitSure');
        err.code = 'denied';
        reject(err);
      } else if (d.status === 'error') {
        reject(new Error(d.message || 'Could not open it'));
      } else {
        resolve(null);
      }
    };
    window.addEventListener('nativeMedia', onResult);
    toNative('PICK_MEDIA', { kind, id });
  });
}
