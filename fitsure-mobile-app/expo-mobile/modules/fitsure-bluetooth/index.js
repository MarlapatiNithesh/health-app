import { requireOptionalNativeModule } from 'expo-modules-core';

// The phone's own Bluetooth lists: saved devices and the "Pair new device" search. Empty if the native part is missing.
const native = requireOptionalNativeModule('FitsureBluetooth');
export const hasNativeBluetooth = Boolean(native);
export async function getBondedDevices() {
  try { return native ? await native.getBondedDevices() : []; } catch { return []; }
}
export async function startDiscovery(onDevice, onDone) {
  if (!native) return false;
  const subs = [native.addListener('onDevice', onDevice), native.addListener('onDone', () => { subs.forEach((s) => s.remove()); onDone?.(); })];
  try { return await native.startDiscovery(); } catch { subs.forEach((s) => s.remove()); return false; }
}
export async function stopDiscovery() { try { await native?.stopDiscovery(); } catch { /* nothing to stop */ } }
export async function saveToDownloads(filename, base64, mime) { if (!native) throw new Error('NATIVE_MISSING'); return native.saveToDownloads(filename, base64, mime); }
export async function pairDevice(address) { try { return native ? await native.pairDevice(address) : 'failed'; } catch { return 'failed'; } }
