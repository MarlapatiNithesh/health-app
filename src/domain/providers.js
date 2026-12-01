export const PROVIDER_CAPABILITIES = {
  garmin: {
    name: 'Garmin',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'oauth_cloud_api',
    tier: 1,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep', 'respiratory_rate', 'temperature', 'distance'],
    instructions: 'Connect via Garmin Connect OAuth (or bridge recent data through Health Connect / Apple Health).',
  },
  oura: {
    name: 'Oura',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'oauth_cloud_api',
    tier: 1,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep', 'respiratory_rate', 'temperature'],
    instructions: 'Connect via Oura Cloud v2 OAuth for continuous ring sleep, HRV, temperature, and SpO2.',
  },
  whoop: {
    name: 'WHOOP',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'oauth_cloud_api',
    tier: 1,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'calories', 'sleep', 'respiratory_rate', 'temperature'],
    instructions: 'Connect via WHOOP OAuth API for recovery, HRV, SpO2, respiratory rate, and sleep staging.',
  },
  fitbit: {
    name: 'Fitbit',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'oauth_cloud_api',
    tier: 2,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep', 'respiratory_rate', 'temperature', 'distance'],
    instructions: 'Connect via Fitbit Web API OAuth (or Health Connect on Android).',
  },
  polar: {
    name: 'Polar',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'ble_gatt_and_oauth',
    bleServices: ['180d', '180f'],
    tier: 2,
    supportedMetrics: ['heart_rate', 'hrv', 'resting_heart_rate', 'steps', 'calories', 'sleep'],
    instructions: 'Connect chest straps/watches directly over Bluetooth LE HR (0x180D) + Polar AccessLink OAuth.',
  },
  suunto: { name: 'Suunto', type: 'oauth', connectionType: 'oauth', syncStrategy: 'oauth_cloud_api', tier: 2 },
  coros: { name: 'COROS', type: 'oauth', connectionType: 'oauth', syncStrategy: 'oauth_cloud_api', tier: 2 },
  ringconn: { name: 'RingConn', type: 'oauth', connectionType: 'oauth', syncStrategy: 'oauth_cloud_api', tier: 2 },
  withings: { name: 'Withings', type: 'oauth', connectionType: 'oauth', syncStrategy: 'oauth_cloud_api', tier: 2 },
  ultrahuman: {
    name: 'Ultrahuman',
    type: 'oauth',
    connectionType: 'oauth',
    syncStrategy: 'oauth_cloud_api',
    tier: 2,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'sleep', 'temperature'],
    instructions: 'Connect via Ultrahuman Partnership API OAuth (or Health Connect / Apple Health).',
  },

  apple_watch: {
    name: 'Apple Watch',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'apple_healthkit',
    via: 'apple_health',
    tier: 2,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep', 'respiratory_rate', 'temperature', 'distance'],
    instructions: 'Apple Watch syncs on iOS through Apple Health (HealthKit). Grant read access in Health Permissions.',
  },
  samsung_health: {
    name: 'Samsung Health',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'health_connect_and_ble',
    via: 'health_connect',
    tier: 2,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep', 'respiratory_rate', 'temperature', 'blood_pressure_systolic', 'blood_pressure_diastolic', 'distance'],
    instructions: 'Samsung Galaxy Watch syncs vitals into Health Connect via Samsung Health. Enable Health Connect sync on Android.',
  },
  noise: {
    name: 'Noise',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'phone_sdk_bridge_and_ble',
    via: 'health_connect',
    tier: 3,
    supportedMetrics: ['heart_rate', 'spo2', 'steps', 'calories', 'sleep'],
    instructions: 'Noise watches use proprietary BLE packets for SpO2/sleep. Enable NoiseFit -> Health Connect (Android) or Apple Health (iOS), or enable HR Broadcast for live BLE BPM.',
  },
  boat: {
    name: 'boAt',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'phone_sdk_bridge_and_ble',
    via: 'health_connect',
    tier: 3,
    supportedMetrics: ['heart_rate', 'spo2', 'steps', 'calories', 'sleep'],
    instructions: 'boAt watches require boAt Crest / ProGear -> Health Connect or Apple Health for background sync; live HR works if HR Broadcast is supported.',
  },
  fire_boltt: {
    name: 'Fire-Boltt',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'phone_sdk_bridge_and_ble',
    via: 'health_connect',
    tier: 3,
    supportedMetrics: ['heart_rate', 'spo2', 'steps', 'calories', 'sleep'],
    instructions: 'Fire-Boltt watches expose standard BLE 0x180D only when HR Broadcast is active; sync full metrics through Da Fit / Health Connect or Apple Health.',
  },
  amazfit: {
    name: 'Amazfit / Zepp',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'phone_sdk_bridge_and_ble',
    via: 'health_connect',
    tier: 2,
    supportedMetrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'steps', 'calories', 'sleep'],
    instructions: 'Enable Discoverable + Heart Rate Push in Zepp App for live BLE HR, and Zepp -> Health Connect / Apple Health for SpO2 & sleep.',
  },
  apple_health: {
    name: 'Apple Health',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'apple_healthkit',
    via: 'apple_health',
    tier: 3,
  },
  health_connect: {
    name: 'Health Connect',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'android_health_connect',
    via: 'health_connect',
    tier: 3,
  },
  ble_watch: {
    name: 'Bluetooth LE Wearable',
    type: 'phone_sdk',
    connectionType: 'ble',
    syncStrategy: 'direct_ble_gatt',
    bleServices: ['180d', '1822', '1809', '1810', '1808', '181d', '180f'],
    via: 'ble_watch',
    tier: 1,
    instructions: 'Connect wearables exposing standard Bluetooth LE Health GATT services (0x180D, 0x1822, etc.) from Device Sync.',
  },
  phone_pedometer: {
    name: 'Phone Motion Sensor',
    type: 'phone_sdk',
    connectionType: 'phone_sdk',
    syncStrategy: 'on_device_pedometer',
    via: 'phone_pedometer',
    tier: 3,
  },

  inbody: {
    name: 'InBody',
    type: 'manual',
    connectionType: 'manual',
    tier: 2,
    instructions: 'Add measurements or connect manually via manual device entry.',
  },
  glucobase_cgm: {
    name: 'GlucoBase CGM',
    type: 'manual',
    connectionType: 'manual',
    tier: 2,
    instructions: 'Add glucose readings or connect manually via manual device entry.',
  },
  manual: {
    name: 'Manual Entry',
    type: 'manual',
    connectionType: 'manual',
    tier: 4,
    instructions: 'Add measurements or readings manually.',
  },
};

export function getProviderConfig(provider) {
  if (!provider) return null;
  const key = String(provider).toLowerCase();
  return PROVIDER_CAPABILITIES[key] || null;
}

export function isOauthProvider(provider) {
  const cfg = getProviderConfig(provider);
  return cfg?.type === 'oauth';
}

export function isManualProvider(provider) {
  const cfg = getProviderConfig(provider);
  return cfg?.type === 'manual';
}

export function listSupportedProviders() {
  return Object.entries(PROVIDER_CAPABILITIES).map(([key, val]) => ({
    provider: key,
    name: val.name,
    connectionType: val.connectionType,
    type: val.type,
    via: val.via || null,
    tier: val.tier,
    instructions: val.instructions || null,
  }));
}
