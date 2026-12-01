// Manufacturer Integration Adapter Registry
// Defines honest, officially supported integration paths per wearable manufacturer.
// Proprietary BLE protocols are NEVER guessed or fabricated.

export const MANUFACTURER_ADAPTERS = [
  {
    id: 'samsung',
    name: 'Samsung Galaxy Watch / Fit / Ring',
    providerKey: 'samsung_health',
    directBleSupported: false,
    bleNote: 'Uses encrypted Samsung Accessory / Health protocols over BLE; does not broadcast raw 0x180D/0x1822 GATT by default.',
    primaryIntegration: 'health_connect',
    supportedPaths: ['health_connect'],
    metrics: ['steps', 'heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'temperature', 'blood_pressure_systolic', 'blood_pressure_diastolic'],
    setupSteps: 'Open Samsung Health → Settings → Health Connect → Allow FitSure to read all metrics.',
    matchRegex: /galaxy\s*(watch|fit|ring)|samsung|sm-[rf]/i,
  },
  {
    id: 'noise',
    name: 'Noise (ColorFit / NoiseFit / Luna Ring)',
    providerKey: 'noise',
    directBleSupported: false,
    bleNote: 'Noise watches and Luna Ring use proprietary vendor BLE GATT characteristics; standard 0x180D/0x1822 services are not exposed.',
    primaryIntegration: 'health_connect',
    supportedPaths: ['health_connect', 'apple_health'],
    metrics: ['steps', 'heart_rate', 'spo2', 'sleep', 'calories', 'hrv', 'temperature'],
    setupSteps: 'Open NoiseFit → Profile/Settings → Google Health Connect (or Apple Health on iOS) and enable sharing.',
    matchRegex: /noisefit|noise\s*(colorfit|pro|pulse|luna|halo|fit)/i,
  },
  {
    id: 'boat',
    name: 'boAt (Wave / Lunar / Smart Ring)',
    providerKey: 'boat',
    directBleSupported: false,
    bleNote: 'boAt watches (e.g. Wave Astra 3 / KaHa hardware) only expose standard BLE Battery (0x180F) and Device Info (0x180A); HR and SpO2 use encrypted proprietary framing that third-party apps cannot decode directly over BLE.',
    primaryIntegration: 'health_connect',
    supportedPaths: ['health_connect', 'apple_health'],
    metrics: ['steps', 'heart_rate', 'spo2', 'sleep', 'calories'],
    setupSteps: 'Install boAt Crest on this phone → Settings → Google Fit / Health Connect (or Apple Health on iOS) and enable sync so measured HR & SpO2 reach FitSure.',
    matchRegex: /\bboat\b|wave\s*(astra|call|pro|lite|beat|astra|genesis|ultima|style|fusion|neo|elite)|waveastra|lunar\s*(call|connect|peak)|storm\s*call|xtend/i,
  },
  {
    id: 'fire_boltt',
    name: 'Fire-Boltt',
    providerKey: 'fire_boltt',
    directBleSupported: false,
    bleNote: 'Most Fire-Boltt models expose at most BLE Heart Rate (0x180D) when Continuous HR / Broadcast is enabled on the watch; SpO2 and Sleep use Da Fit proprietary BLE.',
    primaryIntegration: 'health_connect',
    supportedPaths: ['health_connect', 'apple_health', 'ble_watch'],
    metrics: ['steps', 'heart_rate', 'spo2', 'sleep', 'calories', 'blood_pressure_systolic', 'blood_pressure_diastolic'],
    setupSteps: 'Turn on Continuous Heart Rate on your watch for 0x180D BLE live HR, or open Da Fit → Profile → Health Connect to sync SpO2, HR, and Sleep into FitSure.',
    matchRegex: /fire[-\s]?bolt{1,2}|bsw\d+|ninja\s*call|talk\s*pro|hurricane|phoenix(\s*(pro|amoled))?|invincible/i,
  },
  {
    id: 'apple_watch',
    name: 'Apple Watch',
    providerKey: 'apple_watch',
    directBleSupported: false,
    bleNote: 'Apple Watch syncs strictly with paired iPhone Apple HealthKit; it cannot stream standard BLE 0x180D/0x1822 to Android or third-party central apps.',
    primaryIntegration: 'apple_health',
    supportedPaths: ['apple_health'],
    metrics: ['steps', 'heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'temperature', 'distance'],
    setupSteps: 'On iPhone, allow FitSure in Settings → Health → Data Access & Devices.',
    matchRegex: /apple\s*watch|watch\d+,\d+/i,
  },
  {
    id: 'garmin',
    name: 'Garmin (Forerunner / Fenix / Venu / Instinct)',
    providerKey: 'garmin',
    directBleSupported: true,
    bleNote: 'Supports standard BLE Heart Rate (0x180D) when Broadcast Heart Rate is turned on; full metrics sync via Garmin OAuth API or Health Connect / Apple Health.',
    primaryIntegration: 'oauth',
    supportedPaths: ['oauth', 'ble_watch', 'health_connect', 'apple_health'],
    metrics: ['steps', 'heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'distance'],
    setupSteps: 'Connect Garmin via Cloud OAuth in FitSure, or turn on Broadcast Heart Rate on your Garmin watch for live BLE.',
    matchRegex: /garmin|forerunner|fenix|venu|instinct|epix|vivomove|vivosmart/i,
  },
  {
    id: 'fitbit',
    name: 'Fitbit (Charge / Versa / Sense / Inspire)',
    providerKey: 'fitbit',
    directBleSupported: false,
    bleNote: 'Fitbit encrypts BLE telemetry to the official Fitbit app; connect via Fitbit OAuth API or Health Connect / Apple Health.',
    primaryIntegration: 'oauth',
    supportedPaths: ['oauth', 'health_connect', 'apple_health'],
    metrics: ['steps', 'heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'temperature', 'distance'],
    setupSteps: 'Connect Fitbit via Cloud OAuth in FitSure, or enable Health Connect in the Fitbit app.',
    matchRegex: /fitbit|versa|charge\s*\d|sense|inspire|luxe/i,
  },
  {
    id: 'oura',
    name: 'Oura Ring (Gen 3 / Gen 4)',
    providerKey: 'oura',
    directBleSupported: false,
    bleNote: 'Oura Ring uses proprietary encrypted BLE between the ring and Oura app; connect via Oura Cloud API v2 or Health Connect / Apple Health.',
    primaryIntegration: 'oauth',
    supportedPaths: ['oauth', 'health_connect', 'apple_health'],
    metrics: ['heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'temperature', 'steps'],
    setupSteps: 'Connect Oura via Cloud OAuth in FitSure, or enable Health Connect / Apple Health in the Oura app.',
    matchRegex: /oura/i,
  },
  {
    id: 'ultrahuman',
    name: 'Ultrahuman Ring AIR',
    providerKey: 'ultrahuman',
    directBleSupported: false,
    bleNote: 'Ultrahuman Ring AIR uses proprietary BLE to the Ultrahuman app; connect via Ultrahuman API or Health Connect / Apple Health.',
    primaryIntegration: 'oauth',
    supportedPaths: ['oauth', 'health_connect', 'apple_health'],
    metrics: ['heart_rate', 'hrv', 'spo2', 'sleep', 'temperature', 'steps', 'calories'],
    setupSteps: 'Connect Ultrahuman via Cloud OAuth in FitSure, or enable Health Connect / Apple Health in the Ultrahuman app.',
    matchRegex: /ultrahuman/i,
  },
  {
    id: 'whoop',
    name: 'WHOOP (4.0)',
    providerKey: 'whoop',
    directBleSupported: true,
    bleNote: 'Supports standard BLE Heart Rate (0x180D) when HR Broadcast is enabled in WHOOP app; full recovery/HRV/SpO2 sync via WHOOP OAuth API.',
    primaryIntegration: 'oauth',
    supportedPaths: ['oauth', 'ble_watch', 'health_connect', 'apple_health'],
    metrics: ['heart_rate', 'hrv', 'spo2', 'sleep', 'calories', 'respiratory_rate', 'temperature'],
    setupSteps: 'Connect WHOOP via Cloud OAuth in FitSure, or toggle HR Broadcast in WHOOP Device Settings for live BLE.',
    matchRegex: /whoop/i,
  },
  {
    id: 'polar',
    name: 'Polar (H10 / Verity Sense / Vantage / Ignite)',
    providerKey: 'polar',
    directBleSupported: true,
    bleNote: 'Full native standard BLE Heart Rate (0x180D) + RR-intervals (HRV), plus Polar AccessLink OAuth API and Health Connect / Apple Health.',
    primaryIntegration: 'ble_watch',
    supportedPaths: ['ble_watch', 'oauth', 'health_connect', 'apple_health'],
    metrics: ['heart_rate', 'hrv', 'steps', 'calories', 'sleep', 'distance'],
    setupSteps: 'Connect Polar directly over Bluetooth in FitSure for live HR + HRV, or link Polar Flow via OAuth.',
    matchRegex: /polar/i,
  },
];

export function identifyManufacturer({ name = '', manufacturerName = '', modelNumber = '', capabilities = null } = {}) {
  const combined = `${name} ${manufacturerName} ${modelNumber}`.trim();
  const matched = MANUFACTURER_ADAPTERS.find((a) => a.matchRegex.test(combined)) || null;

  if (matched) {
    if (capabilities && capabilities.proprietaryOnly && !matched.directBleSupported) {
      return {
        ...matched,
        diagnosis: `${matched.name} connected over Bluetooth, but it does not expose standard GATT health services (0x180D / 0x1822). ${matched.setupSteps}`,
      };
    }
    return {
      ...matched,
      diagnosis: matched.bleNote,
    };
  }

  if (capabilities?.proprietaryOnly) {
    return {
      id: 'proprietary_ble',
      name: name || 'Bluetooth Wearable',
      providerKey: 'ble_watch',
      directBleSupported: false,
      primaryIntegration: 'health_connect',
      supportedPaths: ['health_connect', 'apple_health'],
      metrics: [],
      setupSteps: 'This watch uses a private Bluetooth protocol. Sync it through its official app and enable Health Connect (Android) or Apple Health (iOS).',
      diagnosis: 'Connected over Bluetooth, but no standard GATT health services (0x180D Heart Rate, 0x1822 Pulse Oximeter, 0x1809 Thermometer, 0x1810 BP) were found.',
    };
  }

  return {
    id: 'standard_ble',
    name: name || 'Standard BLE Sensor',
    providerKey: 'ble_watch',
    directBleSupported: true,
    primaryIntegration: 'ble_watch',
    supportedPaths: ['ble_watch'],
    metrics: capabilities?.supportedMetrics || ['heart_rate'],
    setupSteps: 'Keep the sensor worn properly; live readings synchronize automatically.',
    diagnosis: 'Standard Bluetooth LE GATT health profile active.',
  };
}
