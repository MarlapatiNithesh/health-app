/**
 * Normalizes a phone string into E.164 format where possible.
 * Assumes 10-digit Indian mobile numbers (starting with 6-9) map to +91.
 */
export function normalizePhoneE164(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/[^0-9+]/g, '');
  if (!stripped) return null;

  if (stripped.startsWith('+')) {
    return /^\+[1-9][0-9]{7,14}$/.test(stripped) ? stripped : null;
  }
  if (/^[6-9][0-9]{9}$/.test(stripped)) {
    return `+91${stripped}`;
  }
  if (/^91[6-9][0-9]{9}$/.test(stripped)) {
    return `+${stripped}`;
  }
  if (/^[1-9][0-9]{7,14}$/.test(stripped)) {
    return `+${stripped}`;
  }
  return null;
}
