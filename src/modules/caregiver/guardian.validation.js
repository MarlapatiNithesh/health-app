import { z } from 'zod';

const text = (max) => z.string().trim().min(1).max(max);

const trigger = z.object({
  enabled: z.boolean(),
  threshold: z.number().min(0).max(100000),
}).partial().strict().refine((value) => Object.keys(value).length > 0, 'Send enabled or threshold');

export const TRIGGER_KEYS = ['biometric_vitals', 'missed_medication', 'missed_meal', 'dehydration', 'excess_sugar', 'inactivity', 'low_medicine'];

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
