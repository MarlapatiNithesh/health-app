import { z } from 'zod';

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');

export const mealWindow = z.object({
  start: clockTime, end: clockTime, reminderMinutesBefore: z.number().int().min(0).max(120).optional(),
  note: z.string().trim().max(120).optional(),
}).strict();

export const alarmSettingsBody = z.object({
  smartChimes: z.boolean(),
  medicationTones: z.record(z.string().uuid(), z.object({
    tone: z.enum(['high_priority', 'gentle', 'silent']), haptic: z.boolean().default(true),
  }).strict()),
  mealWindows: z.object({ breakfast: mealWindow, lunch: mealWindow, snack: mealWindow, dinner: mealWindow }).partial().strict(),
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
  sleepSchedule: z.object({
    enabled: z.boolean(),
    fastingStartsAt: clockTime,
    bedtime: clockTime,
    wakeTime: clockTime,
    quietHoursEnabled: z.boolean(),
  }).partial().strict(),
  preReminderMinutes: z.number().int().min(0).max(60),
  missedMealEscalation: z.object({
    enabled: z.boolean(),
    afterMinutes: z.number().int().min(15).max(240),
  }).partial().strict(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one setting');
