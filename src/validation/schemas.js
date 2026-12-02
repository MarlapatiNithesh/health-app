import { z } from 'zod';
import { ApplicationError } from '../errors/application-error.js';
import { INCLUDE_KEYS, DEFAULT_REMINDER_MINUTES, DEFAULT_SNOOZE_MINUTES } from '../constants/care.js';

export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (result.success) return result.data;
  throw new ApplicationError(
    'Validation failed',
    422,
    'validation_error',
    result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
  );
}

const uuid = z.string().uuid();
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');
const isoInstant = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const optionalText = (max) => z.string().trim().min(1).max(max).optional();

export const idParam = z.object({ id: uuid });

export const timelineQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(200).optional(),
  type: z.enum(['lab_report', 'imaging', 'discharge_summary', 'doctor_note', 'prescription', 'other']).optional(),
});

export const includeBody = z.object({
  include: z.array(z.enum(INCLUDE_KEYS)).min(1).max(INCLUDE_KEYS.length).default(INCLUDE_KEYS)
    .transform((keys) => [...new Set(keys)]),
});

export const includeQuery = z.object({
  include: z.string().optional().transform((value) => (value ? value.split(',') : undefined))
    .pipe(z.array(z.enum(INCLUDE_KEYS)).min(1).optional()),
});

const recipient = z.union([
  z.object({ contactId: uuid }).strict(),
  z.object({ name: z.string().trim().min(1).max(200), email: z.string().trim().email().max(254) }).strict(),
]);

export const shareCreateBody = z.object({
  recipients: z.array(recipient).min(1).max(5),
  include: includeBody.shape.include,
});

export const contactBody = z.object({
  name: z.string().trim().min(1).max(200),
  role: z.enum(['doctor', 'caregiver', 'other']),
  specialty: optionalText(120),
  email: z.string().trim().email().max(254).optional(),
  phone: optionalText(40),
});

const reminders = z.array(z.number().int().min(1).max(43200)).max(5)
  .transform((minutes) => [...new Set(minutes)].sort((a, b) => b - a));

/** A real calendar day: rejects 2026-13-01 and 2026-02-30 as well as bad formats. */
export const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'Not a real calendar date');

export const appointmentCreateBody = z.object({
  title: optionalText(200),
  subtitle: optionalText(200),
  contactId: uuid.optional(),
  startsAt: isoInstant.optional(),
  dueBy: dateOnly.optional(),
  location: optionalText(200),
  reminders: reminders.default(DEFAULT_REMINDER_MINUTES),
}).refine((value) => Boolean(value.startsAt) !== Boolean(value.dueBy), 'Provide either startsAt (booked) or dueBy (not booked yet)');

export const appointmentUpdateBody = z.object({
  title: optionalText(200),
  subtitle: optionalText(200),
  contactId: uuid.optional(),
  startsAt: isoInstant.optional(),
  dueBy: dateOnly.optional(),
  location: optionalText(200),
  reminders: reminders.optional(),
}).refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const appointmentListQuery = z.object({
  scope: z.enum(['upcoming', 'past']).default('upcoming'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const takeDoseBody = z.object({ takenAt: isoInstant.optional() });

export const snoozeBody = z.object({
  minutes: z.number().int().min(1).max(180).default(DEFAULT_SNOOZE_MINUTES),
});

const scheduleEntry = z.object({ time: clockTime, note: optionalText(120) });
const schedule = z.array(scheduleEntry).min(1).max(8)
  .refine((entries) => new Set(entries.map((e) => e.time)).size === entries.length, 'Dose times must be unique');
const supply = z.object({
  remaining: z.number().min(0).max(100000),
  perDose: z.number().positive().max(100).optional(),
  unit: optionalText(30),
});

export const medicationCreateBody = z.object({
  name: z.string().trim().min(1).max(200),
  dose: optionalText(60),
  frequency: optionalText(60),
  route: z.enum(['oral', 'sublingual', 'topical', 'iv', 'im', 'inhaled', 'other']).optional(),
  rxnormCode: optionalText(40),
  startedAt: isoInstant.optional(),
  startedOn: dateOnly.optional(),
  durationDays: z.coerce.number().int().min(1).max(365).optional(),
  courseType: z.enum(['fixed', 'ongoing', 'unconfirmed']).optional(),
  durationConfirmed: z.boolean().optional(),
  prescribedQuantity: z.coerce.number().min(0).max(100000).optional(),
  schedule,
  supply: supply.optional(),
  purpose: optionalText(120),
  endsOn: dateOnly.optional(),
});

export const medicationUpdateBody = z.object({
  schedule: schedule.optional(),
  supply: supply.partial().optional(),
  purpose: optionalText(120),
  endsOn: dateOnly.optional(),
  durationDays: z.coerce.number().int().min(1).max(365).optional(),
  courseType: z.enum(['fixed', 'ongoing', 'unconfirmed']).optional(),
  durationConfirmed: z.boolean().optional(),
  prescribedQuantity: z.coerce.number().min(0).max(100000).optional(),
}).refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update');

export const medicationContinuationBody = z.object({
  decision: z.enum(['end_as_prescribed', 'doctor_advised_continue', 'consult_doctor']),
  note: optionalText(300),
});

export const medicationRenewBody = z.object({
  doctorConfirmed: z.literal(true),
  durationDays: z.coerce.number().int().min(1).max(365).optional(),
  endsOn: dateOnly.optional(),
  startedOn: dateOnly.optional(),
  startedAt: isoInstant.optional(),
  courseType: z.enum(['fixed', 'ongoing']).optional(),
  frequency: optionalText(60),
  schedule: schedule.optional(),
  supply: supply.partial().optional(),
  prescribedQuantity: z.coerce.number().min(0).max(100000).optional(),
  note: optionalText(300),
}).refine(
  (value) => value.durationDays != null || value.endsOn != null || value.courseType === 'ongoing',
  'Please provide a prescription duration, end date, or confirm ongoing doctor advice',
);

export const historyDaysQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
});

export const vitalsHistoryQuery = z.object({
  metric: z.enum(['blood_pressure', 'blood_glucose', 'weight', 'heart_rate', 'spo2']),
  days: z.coerce.number().int().min(1).max(90).default(30),
});

export const vitalsSeriesQuery = z.object({
  metric: z.enum(['steps', 'calories', 'distance', 'sleep', 'hydration', 'heart_rate', 'blood_glucose', 'spo2']),
  range: z.enum(['D', 'W', 'M', '3M', 'Y']).default('W'),
  date: dateOnly.optional(),
});

export const adherenceQuery = z.object({
  days: z.coerce.number().int().min(7).max(90).default(30),
});

export const sideEffectBody = z.object({
  symptom: z.string().trim().min(1).max(120),
  severity: z.enum(['mild', 'moderate', 'severe']).default('mild'),
  resolved: z.boolean().default(false),
  note: optionalText(300),
});

export const documentMetaBody = z.object({
  title: optionalText(200),
  documentDate: dateOnly.optional(),
});

export const batchRefillBody = z.object({
  medicationIds: z.array(uuid).min(1).max(10).transform((ids) => [...new Set(ids)]),
});

const slug = z.string().regex(/^[a-z0-9_]{1,40}$/, 'Use lowercase letters, digits and underscores');

const READING_BOUNDS = {
  glucose: { 'mg/dL': [20, 600], 'mmol/L': [1.1, 33.3] },
  weight: { kg: [1, 500], lb: [2, 1100] },
};
const readingAt = isoInstant.optional();

export const readingBody = z.discriminatedUnion('metric', [
  z.object({
    metric: z.literal('blood_pressure'),
    systolic: z.number().int().min(50).max(300),
    diastolic: z.number().int().min(20).max(200),
    recordedAt: readingAt,
  }),
  z.object({
    metric: z.literal('blood_glucose'),
    value: z.number(),
    unit: z.enum(['mg/dL', 'mmol/L']).default('mg/dL'),
    context: z.enum(['fasting', 'after_meal', 'other']).optional(),
    recordedAt: readingAt,
  }),
  z.object({
    metric: z.literal('weight'),
    value: z.number(),
    unit: z.enum(['kg', 'lb']).default('kg'),
    recordedAt: readingAt,
  }),
  z.object({ metric: z.literal('heart_rate'), value: z.number().int().min(20).max(260), recordedAt: readingAt }),
  z.object({ metric: z.literal('spo2'), value: z.number().min(50).max(100), recordedAt: readingAt }),
  z.object({
    metric: z.enum(['active_minutes', 'walk']),
    value: z.number().min(1).max(1440),
    unit: z.enum(['min', 'minutes']).default('min').optional(),
    recordedAt: readingAt,
  }),
]).superRefine((reading, ctx) => {
  if (reading.metric === 'blood_pressure' && reading.systolic <= reading.diastolic) {
    ctx.addIssue({ code: 'custom', path: ['systolic'], message: 'Systolic must be higher than diastolic' });
  }
  const bounds = reading.metric === 'blood_glucose' ? READING_BOUNDS.glucose[reading.unit]
    : reading.metric === 'weight' ? READING_BOUNDS.weight[reading.unit] : null;
  if (bounds && (reading.value < bounds[0] || reading.value > bounds[1])) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: `Value must be between ${bounds[0]} and ${bounds[1]} ${reading.unit}` });
  }
});

export const readingsQuery = z.object({
  metric: z.enum(['blood_pressure', 'blood_glucose', 'weight', 'heart_rate', 'spo2', 'active_minutes', 'walk']),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(200).optional(),
});

export const insightAcceptBody = z.object({ key: slug });

const planItem = z.object({
  key: slug,
  kind: z.enum(['metric_log', 'activity']),
  metric: z.enum(['blood_glucose', 'blood_pressure_systolic', 'weight', 'active_minutes', 'walk', 'steps', 'hydration', 'heart_rate', 'spo2']),
  title: z.string().trim().min(1).max(80),
  subtitle: optionalText(120),
  dueTime: clockTime.optional(),
  staleAfterHours: z.number().int().min(1).max(720).optional(),
  target: z.number().positive().max(100000).optional(),
  unit: optionalText(20),
}).strict();

const protocol = z.object({
  key: slug,
  title: z.string().trim().min(1).max(80),
  subtitle: optionalText(120),
  steps: z.array(z.object({
    text: z.string().trim().min(1).max(300),
    timerMinutes: z.number().int().min(1).max(120).optional(),
  }).strict()).min(1).max(10),
  warning: z.object({ title: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(300) }).strict().nullable().default(null),
}).strict();

export const careSettingsBody = z.object({
  goals: z.object({
    steps: z.number().int().min(1000).max(50000),
    sleepHours: z.number().min(3).max(14),
    activeMinutes: z.number().int().min(0).max(600),
  }).partial().strict().optional(),
  dailyPlan: z.array(planItem).max(12).optional(),
  missedDose: z.object({
    enabled: z.boolean(),
    repeatEveryMinutes: z.number().int().min(1).max(120),
    repeatForMinutes: z.number().int().min(5).max(720),
    notifyCaregiverAfterMinutes: z.number().int().min(1).max(720).nullable(),
    caregiverContactId: uuid.nullable(),
  }).partial().strict().optional(),
  emergencyNumber: z.string().regex(/^\+?[0-9]{2,15}$/, 'Digits only, optionally starting with +').optional(),
  emergencyProtocols: z.array(protocol).max(10).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Provide at least one setting')
  .refine((value) => !value.missedDose?.repeatEveryMinutes || !value.missedDose?.repeatForMinutes
    || value.missedDose.repeatForMinutes >= value.missedDose.repeatEveryMinutes,
  'repeatForMinutes must be at least repeatEveryMinutes');

export const emergencyAlertBody = z.object({
  kind: z.enum(['sos', 'caregiver_alert']).default('sos'),
  symptom: slug.optional(),
  contactIds: z.array(uuid).min(1).max(5).optional(),
  location: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyMeters: z.number().min(0).max(100000).optional(),
  }).strict().optional(),
  note: optionalText(300),
});

export const emergencyListQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) });

export const searchQuery = z.object({
  q: z.string().trim().min(1).max(100),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const askBody = z.object({ question: z.string().trim().min(2).max(300) });

export const oauthStateBody = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(500), redirectUri: z.string().url().max(500).optional(), acceptTerms: z.boolean().optional() });

export const encounterCreateBody = z.object({
  patientId: uuid.optional(),
  intent: z.enum(['symptom', 'medication_query', 'record_query', 'general']).optional(),
  riskLevel: z.enum(['low', 'medium', 'high']).optional(),
  modelVersion: z.string().max(60).optional(),
  summary: z.string().max(1000).optional(),
  chiefComplaint: z.string().max(500).optional(),
  symptoms: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
  symptomState: z.record(z.string(), z.unknown())
    .refine((value) => JSON.stringify(value).length <= 10_000, 'Symptom state is too large').optional(),
});
