import { requireOptionalNativeModule } from 'expo-modules-core';

// The phone's own Bluetooth lists: saved devices and the "Pair new device" search. Empty if the native part is missing.
const native = requireOptionalNativeModule('FitsureBluetooth');
export const hasNativeBluetooth = Boolean(native);
export async function getBondedDevices() {
  try { return native ? await native.getBondedDevices() : []; } catch { return []; }
}
export async function lookupDevice(address) {
  try { return native && typeof native.lookupDevice === 'function' ? await native.lookupDevice(address) : null; } catch { return null; }
}
export async function startDiscovery(onDevice, onDone) {
  if (!native) return false;
  const subs = [native.addListener('onDevice', onDevice), native.addListener('onDone', () => { subs.forEach((s) => s.remove()); onDone?.(); })];
  try { return await native.startDiscovery(); } catch { subs.forEach((s) => s.remove()); return false; }
}
export async function stopDiscovery() { try { await native?.stopDiscovery(); } catch { /* nothing to stop */ } }
export async function saveToDownloads(filename, base64, mime) { if (!native) throw new Error('NATIVE_MISSING'); return native.saveToDownloads(filename, base64, mime); }
export async function pairDevice(address) { try { return native ? await native.pairDevice(address) : 'failed'; } catch { return 'failed'; } }
export async function speakText(text, languageTag = 'en-IN', rate = 0.92) {
  try { return native && typeof native.speakText === 'function' ? await native.speakText(String(text || ''), String(languageTag || 'en-IN'), Number(rate) || 0.92) : false; } catch { return false; }
}
export async function stopSpeaking() {
  try { return native && typeof native.stopSpeaking === 'function' ? await native.stopSpeaking() : false; } catch { return false; }
}
export async function startSpeechRecognition(languageTag = 'en-IN') {
  try { return native && typeof native.startSpeechRecognition === 'function' ? await native.startSpeechRecognition(String(languageTag || 'en-IN')) : 'unavailable'; } catch { return 'failed'; }
}
export async function stopSpeechRecognition() {
  try { return native && typeof native.stopSpeechRecognition === 'function' ? await native.stopSpeechRecognition() : false; } catch { return false; }
}
export function subscribeVoiceEvents(onEvent) {
  if (!native || typeof native.addListener !== 'function') return () => {};
  const subs = [
    native.addListener('onSpeechPartial', (d) => onEvent?.({ event: 'partial', ...(d || {}) })),
    native.addListener('onSpeechResult', (d) => onEvent?.({ event: 'result', ...(d || {}) })),
    native.addListener('onSpeechError', (d) => onEvent?.({ event: 'error', ...(d || {}) })),
    native.addListener('onSpeechEnd', (d) => onEvent?.({ event: 'end', ...(d || {}) })),
    native.addListener('onTtsDone', (d) => onEvent?.({ event: 'tts_done', ...(d || {}) })),
  ];
  return () => subs.forEach((s) => { try { s?.remove?.(); } catch {} });
}
export async function syncBackgroundConfig({ apiUrl, token, voiceEnabled, voiceLang, refreshToken }) {
  try { return native && typeof native.syncBackgroundConfig === 'function' ? await native.syncBackgroundConfig(apiUrl || null, token || null, voiceEnabled, voiceLang || null, refreshToken || null) : false; } catch { return false; }
}
export async function clearBackgroundSession() {
  try { return native && typeof native.clearBackgroundSession === 'function' ? await native.clearBackgroundSession() : false; } catch { return false; }
}
export async function scheduleDoseAlarms(doses = []) {
  try { return native && typeof native.scheduleDoseAlarms === 'function' ? await native.scheduleDoseAlarms(JSON.stringify(doses || [])) : false; } catch { return false; }
}
export async function cancelDoseAlarms(doseId = '') {
  try { return native && typeof native.cancelDoseAlarms === 'function' && doseId ? await native.cancelDoseAlarms(String(doseId)) : false; } catch { return false; }
}
export async function showActionableNotification({ title, body, doseId = '', notifId = '', medName = '', isCritical = false, spokenText = '' }) {
  try { return native && typeof native.showActionableNotification === 'function' ? await native.showActionableNotification(title, body, doseId, notifId, medName, Boolean(isCritical), spokenText) : false; } catch { return false; }
}
export async function uploadMultipart({ url, token, fieldName = 'image', filename = 'meal.jpg', mime = 'image/jpeg', base64Data, hint = '' }) {
  if (!native || typeof native.uploadMultipart !== 'function') throw new Error('NATIVE_MISSING');
  return native.uploadMultipart(url, token, fieldName, filename, mime, base64Data, hint);
}
