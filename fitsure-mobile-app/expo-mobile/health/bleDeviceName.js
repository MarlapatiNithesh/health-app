// Pure BLE device name & BT SIG manufacturer resolution helpers (shared across mobile app & tests)

const BT_SIG_COMPANIES = {
  0x004c: { name: 'Apple', consumerWearable: true },
  0x0075: { name: 'Samsung', consumerWearable: true },
  0x00e0: { name: 'Google / Wear OS', consumerWearable: true },
  0x0087: { name: 'Garmin', consumerWearable: true },
  0x006b: { name: 'Polar', consumerWearable: true },
  0x0157: { name: 'Amazfit / Zepp', consumerWearable: true },
  0x038f: { name: 'Xiaomi', consumerWearable: true },
  0x027d: { name: 'Huawei', consumerWearable: true },
  0x079a: { name: 'Oppo', consumerWearable: true },
  0x005d: { name: 'Realtek', consumerWearable: false },
  0x0059: { name: 'Nordic Semi', consumerWearable: false },
  0x0131: { name: 'Infineon / Cypress', consumerWearable: false },
  0x000a: { name: 'Qualcomm', consumerWearable: false },
  0x0046: { name: 'MediaTek', consumerWearable: false },
  0x000d: { name: 'Texas Instruments', consumerWearable: false },
  0x010f: { name: 'Broadcom', consumerWearable: false },
  0x0006: { name: 'Microsoft', consumerWearable: false },
};

const GENERIC_NAME_RE = /^(?:unknown|smart\s*watch|watch|smart\s*band|band|fitness\s*(?:band|tracker)|tracker|wearable|ble(?:\s+device)?|device|health|bt|gadget|peripheral)$/i;

export function isGenericBleName(name) {
  const s = String(name || '').trim();
  if (!s) return true;
  if (GENERIC_NAME_RE.test(s)) return true;
  if (/^(?:BLE\s+Wearable|Watch)\s*\([0-9A-Fa-f:]+\)$/i.test(s)) return true;
  return false;
}

function decodeBase64ToBytes(base64) {
  if (!base64 || typeof base64 !== 'string') return null;
  try {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(base64, 'base64'));
    }
    if (typeof atob === 'function') {
      const bin = atob(base64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
      return out;
    }
  } catch {}
  return null;
}

/**
 * Decodes the 2-byte Little-Endian BT SIG Company ID from manufacturerData base64.
 */
export function decodeManufacturerData(base64) {
  const bytes = decodeBase64ToBytes(base64);
  if (!bytes || bytes.length < 2) return null;
  const companyId = bytes[0] | (bytes[1] << 8);
  const match = BT_SIG_COMPANIES[companyId] || null;
  return {
    companyId,
    companyHex: `0x${companyId.toString(16).toUpperCase().padStart(4, '0')}`,
    brand: match?.name || null,
    consumerWearable: Boolean(match?.consumerWearable),
  };
}

export function formatMacSuffix(id) {
  const clean = String(id || '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (clean.length >= 4) return `${clean.slice(-4, -2)}:${clean.slice(-2)}`;
  return String(id || '').slice(-5).toUpperCase();
}

/**
 * Chooses the clearest human-readable watch name across Android BT stack fields,
 * BLE Scan Response AD localName, GAP Device Name (0x2A00), and Device Info model (0x2A24).
 */
export function resolveBleDisplayName({
  id,
  localName,
  name,
  bondedAlias,
  bondedName,
  gapName,
  modelNumber,
  manufacturerData,
} = {}) {
  const mfrInfo = decodeManufacturerData(manufacturerData);
  const candidates = [
    { value: bondedAlias, priority: 6 },
    { value: gapName, priority: 5 },
    { value: modelNumber, priority: 5 },
    { value: localName, priority: 4 },
    { value: name, priority: 3 },
    { value: bondedName, priority: 2 },
  ]
    .map((c) => ({ ...c, clean: String(c.value || '').replace(/\0/g, '').trim() }))
    .filter((c) => Boolean(c.clean));

  const specific = candidates.filter((c) => !isGenericBleName(c.clean));
  let best = '';
  if (specific.length > 0) {
    // Prefer higher specificity/priority; break close ties by longer descriptive string
    specific.sort((a, b) => {
      const lenDiff = b.clean.length - a.clean.length;
      if (Math.abs(lenDiff) >= 4) return lenDiff;
      return b.priority - a.priority || lenDiff;
    });
    best = specific[0].clean;
  } else if (candidates.length > 0) {
    const raw = candidates[0].clean;
    if (mfrInfo?.consumerWearable && mfrInfo.brand) {
      best = `${raw} (${mfrInfo.brand})`;
    } else {
      best = raw;
    }
  }

  return {
    name: best,
    isGeneric: isGenericBleName(best),
    manufacturerHint: mfrInfo?.brand || null,
    companyHex: mfrInfo?.companyHex || null,
    consumerWearable: Boolean(mfrInfo?.consumerWearable),
    macSuffix: formatMacSuffix(id),
  };
}
