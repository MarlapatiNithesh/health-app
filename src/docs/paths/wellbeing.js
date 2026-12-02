import { arr, bool, int, num, obj, op, pathParam, query, str, uuid } from '../spec-helpers.js';

const consent = [403];
const id = pathParam('id');
const image = { type: 'object', properties: { image: { type: 'string', format: 'binary' } }, required: ['image'] };
const upload = (summary, description, errors = []) => {
  const base = op({ summary, description, tags: ['Nutrition'], errors: [400, 415, 422, 429, ...errors] });
  return { ...base, requestBody: { required: true, content: { 'multipart/form-data': { schema: image } } } };
};
const date = query('date', str({ format: 'date' }), 'YYYY-MM-DD in the member time zone. Defaults to today.');
const meal = {
  mealType: str({ enum: ['breakfast', 'lunch', 'dinner', 'snack'], description: 'Chosen from the time of day when omitted' }),
  title: str({ maxLength: 200 }), calories: num({ minimum: 0, maximum: 10000 }),
  proteinG: num(), carbsG: num(), fatG: num(), fiberG: num(), sugarG: num(), sodiumMg: num(),
  glycemicIndex: int({ minimum: 0, maximum: 110, nullable: true }),
  items: arr(obj({ name: str(), grams: num(), calories: num() }, ['name'])),
  notes: str({ maxLength: 500 }),
};

export const nutritionPaths = {
  '/me/nutrition': {
    get: op({
      summary: 'Food & intake screen for one day', tags: ['Nutrition'], errors: consent, params: [date],
      description: 'Calories against target, macros against targets, water, glycaemic label, latest glucose and meals by section. Targets are `null` until the member saves a baseline; nothing is invented.',
    })
  },
  '/me/nutrition/history': {
    get: op({
      summary: 'Meals by day, newest first, with water and a summary, in plain words', tags: ['Nutrition'], errors: consent,
      params: [query('days', int({ minimum: 1, maximum: 90, default: 14 }))],
    }),
  },
  '/me/nutrition/stats': {
    get: op({
      summary: 'Statistics: calories per day, water, weight change', tags: ['Nutrition'], errors: consent,
      params: [query('days', int({ minimum: 7, maximum: 31, default: 7 }))],
    })
  },
  '/me/nutrition/meals': {
    post: op({
      summary: 'Log a meal', tags: ['Nutrition'], status: 201, errors: consent,
      description: 'Returns `warnings` when the title or items mention an ingredient the member excluded. A future `loggedAt` is rejected.',
      body: obj({ ...meal, source: str({ enum: ['manual', 'label_scan', 'barcode'], default: 'manual' }), loggedAt: str({ format: 'date-time' }) }, ['title', 'calories']),
    })
  },
  '/me/nutrition/meals/{id}': {
    patch: op({ summary: 'Edit a meal', tags: ['Nutrition'], errors: [404, ...consent], params: [id], body: obj(meal) }),
    delete: op({ summary: 'Delete a meal', tags: ['Nutrition'], errors: [404, ...consent], params: [id] }),
  },
  '/me/nutrition/water': {
    post: op({
      summary: 'Log water', tags: ['Nutrition'], status: 201, errors: consent,
      description: 'Send `glasses` (250 ml each) or `ml`, not both. Today and the statistics read the same total.',
      body: obj({ glasses: num({ minimum: 0.5, maximum: 20 }), ml: int({ minimum: 50, maximum: 5000 }), recordedAt: str({ format: 'date-time' }) }),
    })
  },
  '/me/nutrition/scan/label': {
    post: upload(
      'Scan a nutrition-facts label',
      'Reads the printed values with OCR. Returns `needs_review` with the values found (missing ones are `null`) or `unreadable`. Nothing is saved: log the reviewed values with `POST /meals`. Plate recognition is not supported.',
      consent,
    )
  },
  '/me/nutrition/scan/photo': {
    post: {
      ...op({
        summary: 'Analyse a photo of a meal', tags: ['Nutrition'], errors: [400, 415, 429, 502, 503, 504, ...consent],
        description: 'Step 1 checks the photo itself (size, light, exposure, contrast, blur) with no AI: a bad photo returns `status: "poor_quality"` with `quality.issues` and `quality.tips`, and nothing is sent to the AI. Step 2 asks a vision model to identify each food and estimate its weight (with a low-high range and a household measure). Step 3 looks each food up in the USDA FoodData Central database and scales the per-100 g values to the estimated weight, so the numbers come from the database, not from the AI. A food with no close database match keeps the AI estimate and is labelled `source.type: "ai_estimate"`. Response: `items[]` (name, household, grams, gramsRange, confidence, source, per100g, nutrition), summed `nutrition`, `range.calories`, and `reliability` (`level` high/medium/low, database coverage). Weight is the main uncertainty: the app must let the member correct it. Always an estimate (`estimate: true`). With no photo, send `dishHint` text for a rougher estimate. No AI key gives `503 vision_unavailable`; the server never makes up numbers. Nothing is saved and the image is not stored. Log the reviewed meal with `POST /meals` and `source: "food_photo"`.',
      }),
      requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { image: { type: 'string', format: 'binary' }, dishHint: { type: 'string', maxLength: 300 } } } } } },
    }
  },
  '/me/nutrition/calculate': {
    post: op({
      summary: 'Nutrition for foods the member named or corrected', tags: ['Nutrition'], errors: [503, ...consent],
      description: 'Each food is looked up by name in the USDA database and scaled to its weight in grams. Foods with no close match come back with `matched: false` and are listed in `unmatched`. Allergy `warnings` are included.',
      body: obj({ foods: arr(obj({ name: str({ maxLength: 120 }), grams: num({ minimum: 1, maximum: 3000 }) }, ['name', 'grams'])) }, ['foods']),
    })
  },
  '/me/nutrition/search': {
    get: op({
      summary: 'Search the USDA food database', tags: ['Nutrition'], errors: [503, ...consent],
      description: 'Returns up to 10 foods with values per 100 g (`servingGrams: 100`). A barcode (8-14 digits) looks the product up on Open Food Facts instead.',
      params: [query('q', str({ minLength: 2, maxLength: 80 }))],
    })
  },
  '/me/nutrition/scan/barcode': {
    post: op({
      summary: 'Look up a packaged food by barcode', tags: ['Nutrition'], errors: [404, 429, 503, ...consent],
      description: 'Uses the public Open Food Facts database. Returns per-100 g and per-serving values and allergy warnings.',
      body: obj({ code: str({ pattern: '^[0-9]{8,14}$' }) }, ['code']),
    })
  },
};

export const setupPaths = {
  '/me/setup/baseline': {
    get: op({ summary: 'Baseline vitals and diet (saved values and the choices to show)', tags: ['Setup'] }),
    put: op({
      summary: 'Save baseline vitals and diet', tags: ['Setup'],
      body: obj({
        bpTarget: str({ enum: ['normal', 'elevated', 'stage1'] }), glucoseBenchmark: str({ enum: ['normal', 'pre_diabetic', 'diabetic'] }),
        dietaryFrameworks: arr(str()), allergies: arr(str()), calorieTarget: int({ minimum: 800, maximum: 6000 }),
        waterTargetGlasses: int({ minimum: 1, maximum: 30 }),
        activityLevel: str({ enum: ['sedentary', 'light', 'moderate', 'active', 'very_active'] }),
        goal: str({ enum: ['weight', 'weight_loss', 'weight_gain', 'maintenance', 'metabolic', 'cardio', 'longevity', 'balanced'] }),
        macroTargets: obj({ carbsG: num(), proteinG: num(), fatG: num(), fiberG: num() }),
      }, ['bpTarget', 'glucoseBenchmark']),
    }),
  },
  '/me/setup/onboarding': { get: op({ summary: 'Setup progress (step 1 of 3 and so on)', tags: ['Setup'] }) },
  '/me/setup/onboarding/complete': {
    post: op({
      summary: 'Finish setup', tags: ['Setup'],
      description: 'Idempotent. Both setup steps can be skipped. Returns the handoff summary.',
    })
  },
  '/me/setup/onboarding/handoff': { get: op({ summary: 'Telemetry handoff screen', tags: ['Setup'], description: 'Sensor streams, guardian, targets and the next meal window, all from stored data.' }) },
};

const window = obj({ start: str({ example: '08:00' }), end: str({ example: '09:30' }), reminderMinutesBefore: int(), note: str() }, ['start', 'end']);
export const alarmPaths = {
  '/me/alarms': {
    get: op({
      summary: 'Chrono-Care alarms', tags: ['Alarms'], errors: consent,
      description: 'Medication alarms come from the real schedule. Meal windows, hydration and the glucose alarm start from documented defaults and carry `isDefault: true` until changed.',
    }),
    put: op({
      summary: 'Save alarm settings (each section is optional)', tags: ['Alarms'], errors: [404, ...consent],
      body: obj({
        smartChimes: bool(),
        medicationTones: { type: 'object', additionalProperties: obj({ tone: str({ enum: ['high_priority', 'gentle', 'silent'] }), haptic: bool() }, ['tone']), description: 'Keyed by medication id' },
        mealWindows: obj({ breakfast: window, lunch: window, snack: window, dinner: window }),
        fastingStartsAt: str({ example: '21:30' }),
        hydration: obj({ enabled: bool(), everyMinutes: int({ minimum: 15, maximum: 480 }), from: str(), to: str() }),
        glucoseAlarm: obj({ enabled: bool(), highAbove: num(), lowBelow: num(), overrideSilent: bool() }),
        escalation: obj({ enabled: bool(), afterMinutes: int({ minimum: 5, maximum: 240 }), caregiverContactId: { ...uuid(), nullable: true } }),
      }),
    }),
  },
};

export const guardianPaths = {
  '/me/guardians': {
    get: op({ summary: 'CloseOne Guardian: guardians, slots and alert triggers', tags: ['Guardians'] }),
    post: op({
      summary: 'Add a guardian (existing contact or a new person)', tags: ['Guardians'], status: 201, errors: [404, 409],
      description: 'Up to 5. The limit holds when requests arrive at the same moment. A guardian needs a phone number or email.',
      body: obj({
        contactId: uuid(), name: str(), phone: str(), email: str({ format: 'email' }), relationship: str(),
        accessLevel: str({ enum: ['primary', 'clinical', 'standard'] }), alertChannels: arr(str({ enum: ['sms', 'call', 'email', 'push'] })),
      }),
    }),
  },
  '/me/guardians/{id}': {
    patch: op({ summary: 'Edit a guardian', tags: ['Guardians'], errors: [404], params: [id], body: obj({ relationship: str(), accessLevel: str({ enum: ['primary', 'clinical', 'standard'] }), alertChannels: arr(str()) }) }),
    delete: op({ summary: 'Stop alerting a guardian (the care-team contact stays)', tags: ['Guardians'], errors: [404], params: [id] }),
  },
  '/me/guardians/triggers': {
    put: op({
      summary: 'Switch triggers on or off and change their thresholds', tags: ['Guardians'],
      description: 'Keys: biometric_vitals, missed_medication, dehydration, excess_sugar, inactivity. Each takes `enabled` and/or `threshold`.',
      body: obj({}),
    })
  },
  '/me/guardians/status': { get: op({ summary: 'Which enabled triggers are breached right now', tags: ['Guardians'] }) },
  '/me/guardians/preview': { post: op({ summary: 'The alert a guardian would receive, from real data', tags: ['Guardians'], description: 'Marked `simulation: true`. Nothing is sent.' }) },
};

export const profilePaths = {
  '/me/identity': {
    get: op({ summary: 'Profile & health identity hub', tags: ['Profile'], description: 'Identity, 30-day telemetry (BP, HbA1c, adherence), hub cards and the medical ID. Values with no data are `null`.' }),
    patch: op({
      summary: 'Save identity details', tags: ['Profile'],
      body: obj({
        organDonor: { type: 'boolean', nullable: true }, residence: { type: 'string', nullable: true },
        insuranceProvider: { type: 'string', nullable: true }, insurancePlan: { type: 'string', nullable: true },
        insuranceGroup: { type: 'string', nullable: true }, copayAmount: { type: 'number', nullable: true },
        social: obj({ tobacco: str({ enum: ['never', 'former', 'current'] }), alcoholUnitsPerWeek: num(), occupation: str(), sleepHoursAverage: num() }),
      }),
    }),
  },
  '/me/history': {
    get: op({ summary: 'Surgical, family and immunization history', tags: ['Profile'], errors: consent, params: [query('kind', str({ enum: ['surgical', 'family', 'immunization'] }))] }),
    post: op({
      summary: 'Add a history entry', tags: ['Profile'], status: 201, errors: consent,
      body: obj({ kind: str({ enum: ['surgical', 'family', 'immunization'] }), title: str(), detail: str(), relation: str({ description: 'Required for family history' }), occurredOn: str({ format: 'date' }), occurredYear: int() }, ['kind', 'title']),
    }),
  },
  '/me/history/{id}': { delete: op({ summary: 'Delete a history entry', tags: ['Profile'], errors: [404, ...consent], params: [id] }) },
  '/me/dossier': {
    get: op({
      summary: 'Clinical dossier for a physician', tags: ['Profile'], errors: consent, params: [query('detail', str({ enum: ['clinical', 'concise'], default: 'clinical' }))],
      description: '`synthesis.findings` come from rules over the member data (`source: "rules"`), not from an AI model.',
    })
  },
  '/me/analytics': {
    get: op({
      summary: 'Health analytics dossier', tags: ['Profile'], errors: consent, params: [query('days', int({ enum: [7, 14, 30, 90], default: 14 }))],
      description: 'Glucose time-in-range (70-180), distribution, mean, GMI, CV, 24-hour AGP percentiles, blood-pressure trend and nocturnal dip, post-meal rise. All from stored readings; no data gives `null`s.',
    })
  },
  '/me/analytics/export.pdf': {
    get: op({
      summary: 'Download the analytics report as a PDF', tags: ['Profile'], errors: [429, ...consent], noBody: true,
      params: [query('days', int({ enum: [7, 14, 30, 90], default: 14 }))], ok: 'An `application/pdf` attachment.',
    })
  },
  '/me/dossier/export.pdf': {
    get: op({
      summary: 'Download the clinical dossier as a PDF', tags: ['Profile'], errors: [429, ...consent], noBody: true,
      params: [query('detail', str({ enum: ['clinical', 'concise'], default: 'clinical' }))], ok: 'An `application/pdf` attachment.',
    })
  },
  '/me/app-settings': {
    get: op({ summary: 'Settings & Security screen', tags: ['Settings'], description: '`security.twoFactor.available` and `passkey.available` are `false`: this backend does not offer them yet.' }),
    put: op({
      summary: 'Save preferences', tags: ['Settings'],
      body: obj({
        biometricLock: bool(), realTimeSync: bool(), glucoseAlerts: str({ enum: ['off', 'push', 'push_haptic'] }), autoDispatch: bool(),
        medicationChimes: bool(), morningBriefing: obj({ enabled: bool(), time: str({ example: '07:30' }) }), microNudges: bool(),
      }),
    }),
  },
  '/me/export/fhir': {
    get: op({
      summary: 'Download all records as a FHIR R4 Bundle', tags: ['Settings'], errors: [429, ...consent], noBody: true,
      ok: 'A `application/fhir+json` attachment.',
    })
  },
  '/me/devices': { get: op({ summary: 'Connected devices with battery and last sync', tags: ['Devices'] }) },
  '/me/devices/{id}/calibrate': {
    post: op({
      summary: 'Fingerstick calibration of a glucose monitor', tags: ['Devices'], errors: [404, 409],
      description: 'Compares the meter value with the sensor\'s latest reading (must be under 30 minutes old), stores the offset and logs the fingerstick as a reading.',
      params: [id], body: obj({ meterValue: num({ minimum: 20, maximum: 600 }), unit: str({ enum: ['mg/dL', 'mmol/L'], default: 'mg/dL' }) }, ['meterValue']),
    })
  },
  '/me/medicine-scan': {
    post: {
      ...op({
        summary: 'Add medicine by photo: read the label into a draft', tags: ['Care'], errors: [400, 415, 422, 429, ...consent],
        description: 'Returns a draft to review, duplicate/allergy/expiry `checks`, and `interactionCheck.performed: false` because no drug-interaction database is connected. Save with `POST /me/care/medications`.',
      }),
      requestBody: { required: true, content: { 'multipart/form-data': { schema: image } } },
    }
  },
};

export const securityPaths = {
  '/me/guardians/alerts': { get: op({ summary: 'Alerts sent to guardians, newest first', tags: ['Guardians'], params: [query('limit', int({ minimum: 1, maximum: 50, default: 20 }))] }) },
};

export const phoneAndWearablePaths = {
  '/me/phone-health/connection': {
    get: op({ summary: 'Get active phone health platform link (Health Connect / HealthKit)', tags: ['Devices'] }),
    put: op({
      summary: 'Connect or update phone health platform permissions', tags: ['Devices'],
      body: obj({
        provider: str({ enum: ['health_connect', 'apple_health', 'samsung_health', 'apple_watch', 'phone_pedometer'] }),
        platform: str({ enum: ['android', 'ios', 'watchos', 'web'] }),
        permissions: arr(str()),
        status: str({ enum: ['connected', 'disconnected', 'pending'] }),
        deviceId: str(),
      }),
    }),
  },
  '/me/phone-health/sync': {
    post: op({
      summary: 'Sync native phone health telemetry batch (idempotent via Idempotency-Key)', tags: ['Devices'],
      body: obj({
        samples: arr(obj({
          provider: str(), metric: str(), externalId: str(), recordedAt: str({ format: 'date-time' }),
          value: num(), unit: str(), aggregation: str(),
        }, ['metric', 'value'])),
      }),
    }),
  },
  '/me/health/manual': {
    post: op({
      summary: 'Log manual health samples (steps, hydration, vitals)', tags: ['Vitals'], status: 201,
      body: obj({
        samples: arr(obj({
          provider: str(), externalId: str(), metric: str(), value: num(), unit: str(), recordedAt: str({ format: 'date-time' }),
        }, ['metric', 'value'])),
      }, ['samples']),
    }),
  },
  '/wearables/connections': {
    get: op({ summary: 'List connected wearable providers', tags: ['Devices'] }),
    delete: op({ summary: 'Disconnect all wearable links for the member', tags: ['Devices'] }),
  },
  '/wearables/connections/{provider}/connect': {
    post: op({
      summary: 'Connect a wearable provider (direct or OAuth session)', tags: ['Devices'],
      params: [pathParam('provider', str())],
      body: obj({ direct: bool(), model: str() }),
    }),
  },
  '/wearables/sdk-session': {
    post: op({ summary: 'Create a mobile SDK bridge session for native health sync', tags: ['Devices'], body: obj({}) }),
  },
  '/wearables/sdk-sync': {
    post: op({ summary: 'Trigger or record an SDK bridge telemetry sync', tags: ['Devices'], body: obj({}) }),
  },
  '/wearables/sdk-connection/{provider}': {
    delete: op({ summary: 'Disconnect a native SDK wearable provider link', tags: ['Devices'], params: [pathParam('provider', str())], errors: [404] }),
  },
  '/wearables/womens-health': {
    get: op({ summary: 'List women\'s health cycle telemetry records', tags: ['Vitals'] }),
  },
  '/wearables/import/apple/xml': {
    post: {
      ...op({
        summary: 'Import Apple Health export.xml telemetry directly', tags: ['Devices'], errors: [400, 422],
      }),
      requestBody: { required: true, content: { 'application/xml': { schema: str({ format: 'binary' }) } } },
    },
  },
};

export const wellbeingTags = ['Nutrition', 'Setup', 'Alarms', 'Guardians', 'Profile', 'Settings', 'Devices', 'Security'];
export const wellbeingPaths = { ...nutritionPaths, ...setupPaths, ...alarmPaths, ...guardianPaths, ...profilePaths, ...securityPaths, ...phoneAndWearablePaths };
