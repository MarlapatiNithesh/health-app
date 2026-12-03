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
  accessLevel: z.enum(['primary', 'clinical', 'standard']).default('clinical'),
  alertChannels: z.array(z.enum(['sms', 'call', 'email', 'push', 'whatsapp'])).min(1).max(5).default(['email', 'push']),
}).strict().refine((body) => body.contactId || (body.name && (body.phone || body.email)),
  'Pick an existing contact or send a name with a phone or email');

export const guardianUpdateBody = z.object({
  relationship: text(60),
  accessLevel: z.enum(['primary', 'clinical', 'standard']),
  alertChannels: z.array(z.enum(['sms', 'call', 'email', 'push', 'whatsapp'])).min(1).max(5),
  status: z.enum(['active', 'paused']),
}).partial().strict().refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export const addressBody = z.object({
  label: text(60).default('Home'),
  recipientName: text(120),
  recipientPhone: text(30),
  line1: text(240),
  line2: z.string().trim().max(240).optional().nullable(),
  landmark: z.string().trim().max(160).optional().nullable(),
  city: text(100),
  state: text(100),
  pincode: z.string().trim().regex(/^[0-9A-Za-z -]{4,12}$/, 'Valid pincode required'),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  deliveryInstructions: z.string().trim().max(300).optional().nullable(),
  isDefault: z.boolean().default(true),
}).strict();

export const preferredPharmacyBody = z.object({
  storeName: text(180),
  storeType: z.enum(['local_chemist', 'apollo', 'jan_aushadhi', 'other']).default('local_chemist'),
  phone: z.string().trim().max(30).optional().nullable(),
  whatsappNumber: z.string().trim().max(30).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  pincode: z.string().trim().max(16).optional().nullable(),
  lat: z.number().min(-90).max(90).optional().nullable(),
  lng: z.number().min(-180).max(180).optional().nullable(),
  isFavorite: z.boolean().default(true),
  externalPlaceId: z.string().trim().max(160).optional().nullable(),
}).strict();

export const acknowledgeAlertBody = z.object({
  alertKey: text(120),
  note: z.string().trim().max(300).optional(),
}).strict();
