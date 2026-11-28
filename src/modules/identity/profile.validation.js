import { z } from 'zod';
import { dateOnly } from '../../validation/schemas.js';

const text = (max) => z.string().trim().min(1).max(max);

export const identityBody = z.object({
  organDonor: z.boolean().nullable(),
  residence: text(200).nullable(),
  insuranceProvider: text(120).nullable(),
  insurancePlan: text(120).nullable(),
  insuranceGroup: text(60).nullable(),
  copayAmount: z.number().min(0).max(100000).nullable(),
  social: z.object({
    tobacco: z.enum(['never', 'former', 'current']),
    alcoholUnitsPerWeek: z.number().min(0).max(200),
    occupation: text(120),
    sleepHoursAverage: z.number().min(0).max(24),
  }).partial().strict(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const historyBody = z.object({
  kind: z.enum(['surgical', 'family', 'immunization']),
  title: text(200),
  detail: text(500).optional(),
  relation: text(60).optional(),
  occurredOn: dateOnly.optional(),
  occurredYear: z.number().int().min(1900).max(2200).optional(),
}).strict().refine((body) => body.kind !== 'family' || body.relation, { path: ['relation'], message: 'Family history needs the relative (e.g. Father)' });

export const historyQuery = z.object({ kind: z.enum(['surgical', 'family', 'immunization']).optional() });

export const dossierQuery = z.object({ detail: z.enum(['clinical', 'concise']).default('clinical') });

export const analyticsQuery = z.object({
  days: z.coerce.number().int().refine((n) => [7, 14, 30, 90].includes(n), 'Use 7, 14, 30 or 90').default(14),
});

export const settingsPrefsBody = z.object({
  biometricLock: z.boolean(),
  realTimeSync: z.boolean(),
  glucoseAlerts: z.enum(['off', 'push', 'push_haptic']),
  autoDispatch: z.boolean(),
  medicationChimes: z.boolean(),
  morningBriefing: z.object({ enabled: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).partial().strict(),
  microNudges: z.boolean(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one setting');

export const calibrateBody = z.object({
  meterValue: z.number().min(20).max(600),
  unit: z.enum(['mg/dL', 'mmol/L']).default('mg/dL'),
}).strict();
