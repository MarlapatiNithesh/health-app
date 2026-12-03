import { arr, bool, dateTime, int, num, obj, op, pathParam, query, ref, str, uuid, withStatus } from '../spec-helpers.js';

const T = ['Care'];
const consent = [403];
const clock = str({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', example: '08:00' });
const schedule = arr(obj({ time: clock, note: str() }, ['time']));
const supply = obj({ remaining: num(), perDose: num(), unit: str() }, ['remaining']);
const id = pathParam('id');
const reminders = arr(int({ minimum: 1, maximum: 43200 }));

export const carePaths = {
  '/me/care/plan': { get: op({
    summary: 'Care plan screen', tags: T, errors: consent,
    description: 'Today\'s doses with status, medications with supply and refill state, appointments (booked and unbooked) and the missed-dose protocol, in one call.',
    ok: ref('Ok'),
  }) },
  '/me/care/settings': {
    get: op({ summary: 'Goals, daily plan, missed-dose rules, emergency number and protocols', tags: T, errors: consent }),
    put: op({
      summary: 'Update care settings (partial)', tags: T, errors: consent,
      body: obj({
        goals: obj({ steps: int(), sleepHours: num(), activeMinutes: int() }),
        dailyPlan: arr(obj({ key: str(), kind: str({ enum: ['metric_log', 'activity'] }), metric: str(), title: str(), dueTime: clock, target: num(), unit: str() })),
        missedDose: obj({ enabled: bool(), repeatEveryMinutes: int(), repeatForMinutes: int(), notifyCaregiverAfterMinutes: int({ nullable: true }), caregiverContactId: uuid() }),
        emergencyNumber: str({ example: '112' }),
        emergencyProtocols: arr(obj({ key: str(), title: str(), steps: arr(obj({ text: str(), timerMinutes: int() })), warning: obj({ title: str(), text: str() }) })),
      }),
    }),
  },
  '/me/care/refills': { post: op({
    summary: 'Request refills for several medications at once', tags: T, errors: [404, ...consent],
    body: obj({ medicationIds: arr(uuid()) }, ['medicationIds']),
  }) },
  '/me/care/doses/{id}/take': { post: op({
    summary: 'Mark a dose taken (draws down supply exactly once)', tags: T, errors: [404, ...consent], params: [id],
    body: obj({ takenAt: dateTime() }),
  }) },
  '/me/care/doses/{id}/snooze': { post: op({
    summary: 'Snooze a dose reminder', tags: T, errors: [404, ...consent], params: [id], body: obj({ minutes: int({ minimum: 1, maximum: 180, default: 15 }) }),
  }) },
  '/me/care/doses/{id}/skip': { post: op({ summary: 'Skip a dose', tags: T, errors: [404, ...consent], params: [id] }) },
  '/me/care/meals/{id}/complete': { post: op({ summary: 'Mark a scheduled meal task done', tags: T, errors: [404, ...consent], params: [id] }) },
  '/me/care/meals/{id}/snooze': { post: op({
    summary: 'Snooze a scheduled meal reminder', tags: T, errors: [404, ...consent], params: [id], body: obj({ minutes: int({ minimum: 1, maximum: 180, default: 15 }) }),
  }) },
  '/me/care/meals/{id}/skip': { post: op({ summary: 'Skip a scheduled meal task', tags: T, errors: [404, ...consent], params: [id] }) },
  '/me/care/history': { get: op({
    summary: 'Medicine history: every dose by day, with plain status words', tags: T, errors: [422, ...consent],
    description: 'Newest day first. A dose from an earlier day that was never taken is shown as missed. Includes a summary of doses taken and missed.',
    params: [query('days', int({ minimum: 1, maximum: 90, default: 14 }))],
  }) },
  '/me/care/medications': {
    get: op({ summary: 'Active medications with supply and refill state', tags: T, errors: consent }),
    post: op({
      summary: 'Add a medication with its dose schedule', tags: T, status: 201, errors: consent,
      body: obj({
        name: str(), dose: str(), frequency: str(), route: str({ enum: ['oral', 'sublingual', 'topical', 'iv', 'im', 'inhaled', 'other'] }),
        startedAt: dateTime(), schedule, supply, purpose: str(),
      }, ['name', 'schedule']),
    }),
  },
  '/me/care/medications/{id}': {
    patch: op({
      summary: 'Change schedule, supply or purpose', tags: T, errors: [404, ...consent], params: [id],
      body: obj({ schedule, supply, purpose: str() }),
    }),
    delete: op({ summary: 'Remove a medication', tags: T, errors: [404, ...consent], params: [id] }),
  },
  '/me/care/medications/{id}/refill': { post: op({ summary: 'Request a refill for one medication', tags: T, errors: [404, ...consent], params: [id] }) },
  '/me/care/medications/{id}/continuation': { post: op({
    summary: 'Record continuation decision when a prescription course nears completion', tags: T, errors: [404, ...consent], params: [id],
    body: obj({ decision: str({ enum: ['end_as_prescribed', 'doctor_advised_continue', 'consult_doctor'] }), note: str() }, ['decision']),
  }) },
  '/me/care/medications/{id}/renew': { post: op({
    summary: 'Confirm and start a doctor-approved prescription renewal schedule', tags: T, status: 201, errors: [404, ...consent], params: [id],
    body: obj({ doctorConfirmed: bool(), durationDays: int({ minimum: 1, maximum: 365 }), endsOn: str({ format: 'date' }), courseType: str({ enum: ['fixed', 'ongoing'] }), schedule, supply, prescribedQuantity: num(), note: str() }, ['doctorConfirmed']),
  }) },
  '/me/care/medications/{id}/adherence': { get: op({
    summary: 'How regularly one medication was taken', tags: T, errors: [404, ...consent], params: [id],
    description: 'Taken and scheduled doses over the last `days` (7 to 90, default 30), from the dose log.',
    ...{ params: [id, query('days', int({ minimum: 7, maximum: 90, default: 30 }))] },
  }) },
  '/me/care/medications/{id}/side-effects': { post: op({
    summary: 'Record a side effect of one medication', tags: T, status: 201, errors: [404, ...consent], params: [id],
    body: obj({ symptom: str({ maxLength: 120 }), severity: str({ enum: ['mild', 'moderate', 'severe'], default: 'mild' }), resolved: bool(), note: str({ maxLength: 300 }) }, ['symptom']),
  }) },
  '/me/care/appointments': {
    get: op({
      summary: 'List appointments', tags: T, errors: consent,
      params: [query('scope', str({ enum: ['upcoming', 'past'], default: 'upcoming' })), query('limit', int({ minimum: 1, maximum: 50, default: 20 }))],
    }),
    post: op({
      summary: 'Add an appointment', tags: T, status: 201, errors: [404, ...consent],
      description: 'Send `startsAt` for a booked visit, or `dueBy` (YYYY-MM-DD) for one that is not booked yet. Exactly one of the two.',
      body: obj({ title: str(), subtitle: str(), contactId: uuid(), startsAt: dateTime(), dueBy: str({ format: 'date' }), location: str(), reminders }),
    }),
  },
  '/me/care/appointments/{id}': {
    patch: op({
      summary: 'Reschedule or edit an appointment', tags: T, errors: [404, ...consent], params: [id],
      body: obj({ title: str(), subtitle: str(), contactId: uuid(), startsAt: dateTime(), dueBy: str({ format: 'date' }), location: str(), reminders }),
    }),
    delete: op({ summary: 'Cancel an appointment', tags: T, errors: [404, ...consent], params: [id] }),
  },
  '/me/care/contacts': {
    get: op({ summary: 'Care team (doctors, caregivers, others)', tags: T, errors: consent }),
    post: op({
      summary: 'Add a care-team contact', tags: T, status: 201, errors: consent,
      body: obj({ name: str(), role: str({ enum: ['doctor', 'caregiver', 'other'] }), specialty: str(), email: str({ format: 'email' }), phone: str() }, ['name', 'role']),
    }),
  },
  '/me/care/contacts/{id}': { delete: op({ summary: 'Remove a contact', tags: T, errors: [404, ...consent], params: [id] }) },
};

export const careSchemas = { Schedule: schedule, Supply: supply, DoseResponse: withStatus({ dose: obj() }) };
