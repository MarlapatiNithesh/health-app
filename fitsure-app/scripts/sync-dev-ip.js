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
const rootDir = path.resolve(__dirname, '..');

// Check possible expo-mobile locations
const targetDirs = [
  path.join(rootDir, 'expo-mobile'),
  path.join(rootDir, 'fitsure-app', 'expo-mobile')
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
try {
  execSync('adb reverse tcp:8081 tcp:8081 && adb reverse tcp:4000 tcp:4000 && adb reverse tcp:5173 tcp:5173', { stdio: 'ignore' });
  console.log('[sync-dev-ip] adb reverse set for ports 8081, 4000, 5173');
} catch {
  console.log('[sync-dev-ip] No Android device found over adb; skipping adb reverse');
}
