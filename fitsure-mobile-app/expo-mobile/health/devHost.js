import { NativeModules, Platform } from 'react-native';

let Constants = null;
try {
  Constants = require('expo-constants')?.default || require('expo-constants');
} catch {
  Constants = null;
}

const isAndroid = Platform.OS === 'android';

const parseJsonSafe = (value) => {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export const extractHost = (val) => {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (/^(assets|file):\/\//i.test(trimmed)) return null;
  const match = trimmed.match(/^(?:[a-zA-Z+.-]+:\/\/)?([^/:?#\s]+)/);
  const host = match ? match[1] : null;
  if (!host) return null;
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '0.0.0.0' || lower === 'index.android.bundle') return null;
  // Expo/ngrok tunnel domains only expose port 80/443 for Metro, not Express :4000 or Vite :5173.
  if (lower.endsWith('.exp.direct') || lower.endsWith('.ngrok.io') || lower.endsWith('.ngrok-free.app')) {
    return null;
  }
  return host;
};

export const getDevServerHost = () => {
  try {
    const fromPlatform =
      extractHost(Platform?.constants?.ServerHost) ||
      extractHost(NativeModules?.PlatformConstants?.ServerHost);
    if (fromPlatform) return fromPlatform;

    const sourceCodeUrl =
      NativeModules?.SourceCode?.getConstants?.()?.scriptURL ||
      NativeModules?.SourceCode?.scriptURL;
    const fromScript = extractHost(sourceCodeUrl);
    if (fromScript) return fromScript;

    if (Constants) {
      const fromConstants =
        extractHost(Constants.expoConfig?.hostUri) ||
        extractHost(Constants.expoGoConfig?.debuggerHost) ||
        extractHost(Constants.manifest2?.extra?.expoClient?.hostUri) ||
        extractHost(Constants.manifest2?.extra?.expoGo?.debuggerHost) ||
        extractHost(Constants.linkingUri) ||
        extractHost(Constants.experienceUrl);
      if (fromConstants) return fromConstants;
    }

    const expoConstants = NativeModules?.ExponentConstants;
    if (expoConstants) {
      const manifest = parseJsonSafe(expoConstants.manifest2) || parseJsonSafe(expoConstants.manifest);
      const fromNativeManifest =
        extractHost(manifest?.debuggerHost) ||
        extractHost(manifest?.hostUri) ||
        extractHost(manifest?.extra?.expoClient?.hostUri) ||
        extractHost(manifest?.extra?.expoGo?.debuggerHost) ||
        extractHost(expoConstants.experienceUrl);
      if (fromNativeManifest) return fromNativeManifest;
    }

    const fromDev = extractHost(NativeModules?.DevSettings?.reloadWithLauncherUrl);
    if (fromDev) return fromDev;

    return extractHost(process.env.EXPO_PUBLIC_DEV_MACHINE_IP);
  } catch {
    return null;
  }
};

const PROD_API_URL = 'https://health-app-4qiu.onrender.com';

export const getDefaultApiHost = () => {
  const rawApiUrl = process.env.EXPO_PUBLIC_API_URL
    ? process.env.EXPO_PUBLIC_API_URL.replace(/\/+$/, '')
    : null;
  if (rawApiUrl) return rawApiUrl;
  if (typeof __DEV__ !== 'undefined' && !__DEV__) return PROD_API_URL;
  const devHost = getDevServerHost();
  if (devHost) return `http://${devHost}:4000`;
  return PROD_API_URL;
};

export const buildWebCandidates = () => {
  // An installed (release) APK opens the app bundled inside it straight away: no server, no network, no guessing.
  if (isAndroid && typeof __DEV__ !== 'undefined' && !__DEV__) {
    return ['file:///android_asset/app/index.html', `${PROD_API_URL}/app/`];
  }
  const devHost = getDevServerHost();
  const devMachineIp = extractHost(process.env.EXPO_PUBLIC_DEV_MACHINE_IP);
  const envWebUrl = process.env.EXPO_PUBLIC_WEB_URL || null;
  const envApiUrl = process.env.EXPO_PUBLIC_API_URL || null;
  const envApiWebUrl = envApiUrl ? `${envApiUrl.replace(/\/+$/, '')}/app/` : null;

  const list = [
    envWebUrl,
    envApiWebUrl,
    devHost ? `http://${devHost}:4000/app/` : null,
    devMachineIp && devMachineIp !== devHost ? `http://${devMachineIp}:4000/app/` : null,
    isAndroid ? 'file:///android_asset/app/index.html' : null,
    `${PROD_API_URL}/app/`,
    isAndroid ? 'http://127.0.0.1:4000/app/' : null,
    'http://localhost:4000/app/',
  ];

  return Array.from(new Set(list.filter(Boolean)));
};

export const buildApiCandidates = (apiBase) => {
  const devHost = getDevServerHost();
  const devMachineIp = extractHost(process.env.EXPO_PUBLIC_DEV_MACHINE_IP);
  const candidateSet = new Set();

  if (devHost) candidateSet.add(`http://${devHost}:4000`);
  if (devMachineIp) candidateSet.add(`http://${devMachineIp}:4000`);
  if (isAndroid) candidateSet.add('http://127.0.0.1:4000');

  if (apiBase && typeof apiBase === 'string') {
    const clean = apiBase.trim().replace(/\/+$/, '');
    if (clean) candidateSet.add(clean);
  }

  if (isAndroid) candidateSet.add('http://10.0.2.2:4000');
  candidateSet.add('http://127.0.0.1:4000');
  candidateSet.add('http://localhost:4000');

  return Array.from(candidateSet);
};
