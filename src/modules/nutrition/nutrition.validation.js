import { z } from 'zod';
import { dateOnly } from '../../validation/schemas.js';
import { MEAL_PHOTO_URL_PREFIX } from './meal-photo.store.js';

const isoInstant = z.string().datetime({ offset: true }).transform((value) => new Date(value));
const grams = z.number().min(0).max(1000);
const text = (max) => z.string().trim().min(1).max(max);
const photoLink = z.string().trim().max(300).refine((v) => v.startsWith(MEAL_PHOTO_URL_PREFIX) && !v.includes('..'), 'Use the photo link returned by the meal scan');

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
  photoUrl: photoLink.optional(),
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
  photoUrl: photoLink.optional(),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const dayQuery = z.object({ date: dateOnly.optional() });

export const statsQuery = z.object({ days: z.coerce.number().int().min(7).max(31).default(7) });

export const historyQuery = z.object({ days: z.coerce.number().int().min(1).max(90).default(14) });

export const waterBody = z.object({
  glasses: z.number().min(0.5).max(20).optional(),
  ml: z.number().int().min(50).max(5000).optional(),
  recordedAt: isoInstant.optional(),
}).strict().refine((body) => (body.glasses == null) !== (body.ml == null), 'Send either glasses or ml');

export const barcodeBody = z.object({ code: z.string().regex(/^\d{8,14}$/, 'Barcode must be 8 to 14 digits') }).strict();

export const calculateBody = z.object({
  foods: z.array(z.object({ name: text(120), grams: z.number().min(1).max(3000) }).strict()).min(1).max(20),
}).strict();

export const dietPlanUpdateBody = z.object({
  mode: z.enum(['preset', 'manual', 'auto']).default('preset'),
  planKey: z.string().trim().min(1).max(40).nullable().optional(),
  dietaryPreference: z.enum(['veg', 'egg', 'non_veg']).optional(),
  calorieTarget: z.number().int().min(800).max(6000).nullable().optional(),
  waterTargetGlasses: z.number().int().min(4).max(24).nullable().optional(),
  macroTargets: z.object({
    proteinG: z.number().min(20).max(400),
    carbsG: z.number().min(20).max(800),
    fatG: z.number().min(10).max(250),
    fiberG: z.number().min(5).max(100).optional(),
  }).strict().nullable().optional(),
}).strict();
