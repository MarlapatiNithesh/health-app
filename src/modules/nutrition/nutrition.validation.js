import { z } from 'zod';
import { dateOnly } from '../../validation/schemas.js';

const isoInstant = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const grams = z.number().min(0).max(1000);
const text = (max) => z.string().trim().min(1).max(max);
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');

export const mealItem = z.object({
  name: text(120),
  grams: z.number().min(0).max(5000).optional(),
  calories: z.number().min(0).max(10000).optional(),
}).strict();

const mealFields = {
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  title: text(200),
  calories: z.number().min(0).max(10000),
  proteinG: grams.default(0),
  carbsG: grams.default(0),
  fatG: grams.default(0),
  fiberG: grams.default(0),
  sugarG: grams.default(0),
  sodiumMg: z.number().min(0).max(50000).default(0),
  glycemicIndex: z.number().int().min(0).max(110).nullable().optional(),
  items: z.array(mealItem).max(30).default([]),
  notes: z.string().trim().max(500).optional(),
};

export const mealCreateBody = z.object({
  ...mealFields,
  title: text(200).optional(),
  name: text(200).optional(),
  dishName: text(200).optional(),
  photoUrl: z.string().trim().max(1000).optional(),
  mealType: mealFields.mealType.optional(),
  source: z.enum(['manual', 'label_scan', 'barcode', 'food_photo', 'photo', 'camera']).default('manual'),
  loggedAt: isoInstant.optional(),
}).strict().superRefine((val, ctx) => {
  if (!val.title && !val.name && !val.dishName) {
    ctx.addIssue({ code: 'custom', path: ['title'], message: 'Meal title or name is required' });
  }
}).transform((val) => {
  val.title = val.title || val.name || val.dishName;
  return val;
});

export const mealUpdateBody = z.object({
  mealType: mealFields.mealType,
  title: mealFields.title,
  calories: mealFields.calories,
  proteinG: grams, carbsG: grams, fatG: grams, fiberG: grams, sugarG: grams,
  sodiumMg: z.number().min(0).max(50000),
  glycemicIndex: mealFields.glycemicIndex,
  items: z.array(mealItem).max(30),
  notes: mealFields.notes,
  photoUrl: z.string().trim().max(1000).optional(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const dayQuery = z.object({ date: dateOnly.optional() });

export const statsQuery = z.object({ days: z.coerce.number().int().min(7).max(31).default(7) });

export const waterBody = z.object({
  glasses: z.number().min(0.5).max(20).optional(),
  ml: z.number().int().min(50).max(5000).optional(),
  recordedAt: isoInstant.optional(),
}).strict().refine((body) => (body.glasses == null) !== (body.ml == null), 'Send either glasses or ml');

export const barcodeBody = z.object({ code: z.string().regex(/^\d{8,14}$/, 'Barcode must be 8 to 14 digits') }).strict();

export const baselineBody = z.object({
  bpTarget: z.enum(['normal', 'elevated', 'stage1']),
  glucoseBenchmark: z.enum(['normal', 'pre_diabetic', 'diabetic']),
  dietaryFrameworks: z.array(text(60)).max(10).default([]),
  allergies: z.array(text(60)).max(30).default([]),
  calorieTarget: z.number().int().min(800).max(6000).optional(),
  waterTargetGlasses: z.number().int().min(1).max(30).optional(),
  macroTargets: z.object({
    carbsG: z.number().min(0).max(1500), proteinG: z.number().min(0).max(600),
    fatG: z.number().min(0).max(600), fiberG: z.number().min(0).max(200),
  }).partial().strict().optional(),
}).strict();

export const mealWindow = z.object({
  start: clockTime, end: clockTime, reminderMinutesBefore: z.number().int().min(0).max(120).optional(),
  note: z.string().trim().max(120).optional(),
}).strict();

export const alarmSettingsBody = z.object({
  smartChimes: z.boolean(),
  medicationTones: z.record(z.string().uuid(), z.object({
    tone: z.enum(['high_priority', 'gentle', 'silent']), haptic: z.boolean().default(true),
  }).strict()),
  mealWindows: z.object({ breakfast: mealWindow, lunch: mealWindow, dinner: mealWindow }).partial().strict(),
  fastingStartsAt: clockTime,
  hydration: z.object({
    enabled: z.boolean(), everyMinutes: z.number().int().min(15).max(480),
    from: clockTime, to: clockTime,
  }).partial().strict(),
  glucoseAlarm: z.object({
    enabled: z.boolean(), highAbove: z.number().min(120).max(400), lowBelow: z.number().min(40).max(100),
    overrideSilent: z.boolean(),
  }).partial().strict(),
  escalation: z.object({
    enabled: z.boolean(), afterMinutes: z.number().int().min(5).max(240), caregiverContactId: z.string().uuid().nullable(),
  }).partial().strict(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one setting');

const trigger = z.object({
  enabled: z.boolean(),
  threshold: z.number().min(0).max(100000),
}).partial().strict().refine((value) => Object.keys(value).length > 0, 'Send enabled or threshold');

export const TRIGGER_KEYS = ['biometric_vitals', 'missed_medication', 'dehydration', 'excess_sugar', 'inactivity'];

export const guardianTriggersBody = z.object(Object.fromEntries(TRIGGER_KEYS.map((key) => [key, trigger]))).partial().strict()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one trigger');

export const guardianBody = z.object({
  contactId: z.string().uuid().optional(),
  name: text(200).optional(),
  phone: text(40).optional(),
  email: z.string().trim().email().max(254).optional(),
  relationship: text(60).optional(),
  accessLevel: z.enum(['primary', 'clinical', 'standard']).default('standard'),
  alertChannels: z.array(z.enum(['sms', 'call', 'email', 'push'])).min(1).max(4).default(['email']),
}).strict().refine((body) => body.contactId || (body.name && (body.phone || body.email)),
  'Pick an existing contact or send a name with a phone or email');

export const guardianUpdateBody = z.object({
  relationship: text(60), accessLevel: z.enum(['primary', 'clinical', 'standard']),
  alertChannels: z.array(z.enum(['sms', 'call', 'email', 'push'])).min(1).max(4),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const calculateBody = z.object({
  foods: z.array(z.object({ name: text(120), grams: z.number().min(1).max(3000) }).strict()).min(1).max(20),
}).strict();
