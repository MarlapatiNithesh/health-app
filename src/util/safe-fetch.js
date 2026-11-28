import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { ApplicationError } from '../errors/application-error.js';

const bad = (message) => new ApplicationError(message, 400, 'invalid_url');

/** True for loopback, private, link-local, CGNAT, multicast, reserved and unspecified addresses (IPv4 and IPv6). */
export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19));
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff');
  }
  return true; // not an address at all: never trust it
}

// Checked again at connect time, so a hostname cannot resolve to a public address for validation
// and to an internal one for the actual request (DNS rebinding).
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: 4 }];
    const blocked = list.find((a) => isPrivateAddress(a.address));
    if (blocked || list.length === 0) return callback(new Error('Address is not allowed'));
    if (options?.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

function validate(rawUrl) {
  let url;
  try { url = new URL(rawUrl); } catch { throw bad('URL is not valid'); }
  if (url.protocol !== 'https:') throw bad('Only https URLs are allowed');
  if (url.username || url.password) throw bad('URLs with credentials are not allowed');
  if (url.port && url.port !== '443') throw bad('Only the standard https port is allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host)) throw bad('This address is not allowed');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) throw bad('This address is not allowed');
  return url;
}

/**
 * Download a public file safely: https only, no internal addresses, no credentials, limited redirects,
 * a hard size cap and a timeout. Resolves { buffer, contentType }.
 */
export async function fetchPublicFile(rawUrl, { maxBytes = 20 * 1024 * 1024, timeoutMs = 10_000, maxRedirects = 3 } = {}) {
  let url = validate(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await new Promise((resolve, reject) => {
      const req = https.get(url, { lookup: safeLookup, timeout: timeoutMs, headers: { 'User-Agent': 'fitsure-document-fetch', Accept: '*/*' } }, resolve);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
    }).catch(() => { throw bad('Could not download the document'); });

    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.resume();
      url = validate(new URL(response.headers.location, url).toString());
      continue;
    }
    if (response.statusCode !== 200) {
      response.resume();
      throw bad('Could not download the document');
    }
    const declared = Number(response.headers['content-length']);
    if (declared > maxBytes) { response.destroy(); throw new ApplicationError('File is too large', 413, 'file_too_large'); }

    const chunks = [];
    let total = 0;
    const buffer = await new Promise((resolve, reject) => {
      response.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) { response.destroy(); reject(new ApplicationError('File is too large', 413, 'file_too_large')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', () => reject(bad('Could not download the document')));
      response.setTimeout(timeoutMs, () => response.destroy(new Error('timeout')));
    });
    return { buffer, contentType: String(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() };
  }
  throw bad('Too many redirects');
}
