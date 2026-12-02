import { z } from 'zod';

const text = (max) => z.string().trim().min(1).max(max);

export const baselineBody = z.object({
  bpTarget: z.enum(['normal', 'elevated', 'stage1']),
  glucoseBenchmark: z.enum(['normal', 'pre_diabetic', 'diabetic']),
  dietaryFrameworks: z.array(text(60)).max(10).default([]),
  allergies: z.array(text(60)).max(30).default([]),
  calorieTarget: z.number().int().min(800).max(6000).optional(),
  waterTargetGlasses: z.number().int().min(1).max(30).optional(),
  activityLevel: z.enum(['sedentary', 'light', 'moderate', 'active', 'very_active']).optional(),
  goal: z.enum(['weight', 'weight_loss', 'weight_gain', 'maintenance', 'metabolic', 'cardio', 'longevity', 'balanced']).optional(),
  macroTargets: z.object({
    carbsG: z.number().min(0).max(1500), proteinG: z.number().min(0).max(600),
    fatG: z.number().min(0).max(600), fiberG: z.number().min(0).max(200),
  }).partial().strict().optional(),
}).strict();
