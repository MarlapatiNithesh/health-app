import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

function getLocalIp() {
  const ifaces = os.networkInterfaces();
  const nonVirtual = [];
  const allIpv4 = [];

  for (const [name, addrs] of Object.entries(ifaces)) {
    const isVirtual = /vethernet|virtual|vmware|hyper-v|wsl|loopback|docker/i.test(name);
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        if (!isVirtual) {
          nonVirtual.push({ name, address: addr.address });
        }
        allIpv4.push({ name, address: addr.address });
      }
    }
  }
  const preferred = nonVirtual.find((i) => /wi-fi|wifi|ethernet|wlan/i.test(i.name));
  if (preferred) return preferred.address;
  if (nonVirtual.length > 0) return nonVirtual[0].address;
  if (allIpv4.length > 0) return allIpv4[0].address;
  return '127.0.0.1';
}

function updateEnvFile(filePath, key, value) {
  let content = '';
  if (fs.existsSync(filePath)) {
    content = fs.readFileSync(filePath, 'utf8');
  }

  const regex = new RegExp(`^${key}=.*$`, 'm');
  let updated;
  if (regex.test(content)) {
    updated = content.replace(regex, `${key}=${value}`);
  } else {
    updated = content.trim() ? `${content.trim()}\n${key}=${value}\n` : `${key}=${value}\n`;
  }

  fs.writeFileSync(filePath, updated, 'utf8');
}

const localIp = getLocalIp();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const parentDir = path.resolve(__dirname, '..');
const rootDir = path.resolve(__dirname, '../..');

// Check possible expo-mobile locations (deduplicated so the same .env isn't updated twice)
const targetDirs = [
  ...new Set(
    [
      path.join(parentDir, 'expo-mobile'),
      path.join(rootDir, 'fitsure-mobile-app', 'expo-mobile'),
      path.join(rootDir, 'fitsure-app', 'expo-mobile'),
      path.join(rootDir, 'expo-mobile')
    ].map((dir) => path.resolve(dir))
  )
];

for (const dir of targetDirs) {
  if (fs.existsSync(dir)) {
    const expoEnv = path.join(dir, '.env');
    try {
      updateEnvFile(expoEnv, 'EXPO_PUBLIC_DEV_MACHINE_IP', localIp);
      console.log(`[sync-dev-ip] Updated ${expoEnv} with EXPO_PUBLIC_DEV_MACHINE_IP=${localIp}`);
    } catch (err) {
      console.warn(`[sync-dev-ip] Notice: Could not update ${expoEnv}: ${err.message}`);
    }
  }
}

// A USB phone/emulator reaches this PC's servers through adb reverse; without it the app shows "connection refused".
// Every connected device gets the forwards (a plain `adb reverse` fails when more than one is attached).
try {
  const serials = execSync('adb devices', { encoding: 'utf8' })
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts[1] === 'device')
    .map((parts) => parts[0]);
  for (const serial of serials) {
    for (const port of [8081, 4000, 5173]) execSync(`adb -s ${serial} reverse tcp:${port} tcp:${port}`, { stdio: 'ignore' });
  }
  console.log(serials.length ? `[sync-dev-ip] adb reverse set on ${serials.join(', ')}` : '[sync-dev-ip] No Android device found over adb; skipping adb reverse');
} catch {
  console.log('[sync-dev-ip] adb not available; skipping adb reverse');
}
