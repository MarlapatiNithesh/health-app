import { ApplicationError } from '../../errors/application-error.js';
import { MAX_GUARDIANS } from './caregiver.repository.js';
import { ML_PER_GLASS } from '../../constants/vitals.js';
import { withTransaction } from '../../database/pool.js';
import { STOCK_STATUS, doseDto, evaluatePrescription, medicationDto, supplyInfo } from '../../domain/medication.js';
import { TRIGGER_KEYS } from './guardian.validation.js';
import { PharmacyFulfillmentService } from './pharmacy-fulfillment.service.js';
import { DEFAULT_MEAL_WINDOWS } from '../alarm/alarm.service.js';
import { firstName, friendlyDayLabel, localDate, localTime } from '../../util/time.js';
import { randomBytes } from 'node:crypto';

// What each automatic alert watches. `threshold` is the number the member can change.
export const TRIGGER_DEFINITIONS = Object.freeze({
  biometric_vitals: {
    title: 'Biometric Vitals', plainTitle: 'Blood pressure or blood sugar problem', unit: 'mmHg systolic', threshold: 160,
    text: (t) => `Systolic BP above ${t}, or a very high or low glucose reading`,
    plain: () => 'Tell my guardians if my blood pressure or blood sugar reaches a dangerous level.',
  },
  missed_medication: {
    title: 'Missed Medication', plainTitle: 'A missed medicine', unit: 'minutes', threshold: 120,
    text: (t) => `Dose overdue by more than ${t} minutes`,
    plain: (t) => `Tell my guardians if I have not taken a medicine ${t} minutes after it was due.`,
  },
  missed_meal: {
    title: 'Missed Meal', plainTitle: 'A missed meal', unit: 'minutes', threshold: 60,
    text: (t) => `Meal not logged within ${t} minutes of scheduled time`,
    plain: (t) => `Tell my guardians if I have not had a meal ${t} minutes after its scheduled time.`,
  },
  dehydration: {
    title: 'Severe Dehydration', plainTitle: 'Not drinking enough', unit: 'glasses', threshold: 4,
    text: (t) => `Fewer than ${t} glasses logged by 17:00`,
    plain: (t) => `Tell my guardians if I have had fewer than ${t} glasses of water by 5 in the afternoon.`,
  },
  excess_sugar: {
    title: 'Excessive Sugar Intake', plainTitle: 'Too much sugar', unit: 'g added sugar', threshold: 25,
    text: (t) => `More than ${t} g of sugar logged today`,
    plain: (t) => `Tell my guardians if I have eaten more than ${t} grams of sugar today.`,
  },
  low_medicine: {
    title: 'Medicine Running Low', plainTitle: 'A medicine is running out', unit: 'days left', threshold: 3,
    text: (t) => `A medicine has ${t} days or fewer of tablets left`,
    plain: (t) => `Tell my guardians when a medicine has ${t} days or fewer of tablets left, so they can help me refill it.`,
  },
  inactivity: {
    title: 'Inactivity / Sedentary', plainTitle: 'Not moving', unit: 'hours', threshold: 4,
    text: (t) => `No movement recorded for ${t} hours`,
    plain: (t) => `Tell my guardians if there has been no movement for ${t} hours.`,
  },
});

const notFound = (msg = 'Guardian not found') => new ApplicationError(msg, 404, 'not_found');
const SOURCE_TAIL = ['heart_rate', 'blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose', 'spo2'];

export class GuardianService {
  constructor({
    alarmRepo,
    caregiverRepo,
    medicationRepo,
    taskRepo,
    vitalsRepo,
    nutritionRepo,
    settingsService,
    dashboardService = null,
    nutritionService = null,
    notificationRepo = null,
    notificationService = null,
    recordsService = null,
    memberRepo = null,
    pharmacyFulfillment = null,
    appUrl = process.env.FRONTEND_URL || process.env.APP_URL || 'http://localhost:5173',
    notifier = null,
    now = () => new Date(),
  }) {
    this.notifier = notifier;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
    this.recordsService = recordsService;
    this.dashboardService = dashboardService;
    this.nutritionService = nutritionService;
    this.memberRepo = memberRepo;
    this.pharmacy = pharmacyFulfillment ?? new PharmacyFulfillmentService(caregiverRepo.pool);
    this.appUrl = String(appUrl).replace(/\/+$/, '');
    this.alarms = alarmRepo;
    this.caregiverRepo = caregiverRepo;
    this.medicationRepo = medicationRepo;
    this.taskRepo = taskRepo;
    this.vitalsRepo = vitalsRepo;
    this.nutritionRepo = nutritionRepo;
    this.settings = settingsService;
    this.now = now;
  }

  async #triggers(memberId) {
    const stored = (await this.alarms.getAlarmSettings(memberId))?.guardianTriggers ?? {};
    return TRIGGER_KEYS.map((key) => {
      const def = TRIGGER_DEFINITIONS[key];
      const threshold = stored[key]?.threshold ?? def.threshold;
      return {
        key, title: def.title, plainTitle: def.plainTitle, description: def.text(threshold), plainText: def.plain(threshold),
        enabled: stored[key]?.enabled ?? true, threshold, unit: def.unit,
      };
    });
  }

  async get(memberId) {
    const [guardians, triggers] = await Promise.all([this.caregiverRepo.listGuardians(memberId), this.#triggers(memberId)]);
    return {
      guardians,
      slots: { used: guardians.length, max: MAX_GUARDIANS },
      armed: guardians.length > 0,
      triggers,
      activeTriggerCount: triggers.filter((t) => t.enabled).length,
    };
  }

  async enrol(memberId, body) {
    if (body.contactId) {
      const [contact] = await this.caregiverRepo.getContactsByIds(memberId, [body.contactId]);
      if (!contact) throw new ApplicationError('Contact not found', 404, 'not_found');
      if (!contact.email && !contact.phone) throw new ApplicationError('The contact needs a phone number or email to be a guardian', 422, 'invalid_input');
    }
    const result = await withTransaction(this.caregiverRepo.pool, (client) => this.caregiverRepo.enrolGuardian(memberId, body, client));
    if (result.full) throw new ApplicationError(`You can have up to ${MAX_GUARDIANS} guardians`, 409, 'guardian_limit');
    if (!result.guardian) throw new ApplicationError('Contact not found', 404, 'not_found');

    let invite = { sent: false, hasAccount: Boolean(result.linkedMemberId), inviteToken: result.inviteToken ?? null };
    try {
      const res = await this.notifier?.inviteGuardian(memberId, result.guardian, { inviteToken: result.inviteToken });
      if (res) invite = { ...invite, ...res };
    } catch { /* saved either way */ }
    try { await this.notifier?.afterEnrol?.(memberId); } catch { /* ignore notification errors */ }
    return { guardian: result.guardian, invite };
  }

  async update(memberId, id, patch) {
    const guardian = await this.caregiverRepo.updateGuardian(memberId, id, patch);
    if (!guardian) throw notFound();
    return { guardian };
  }

  async remove(memberId, id) {
    if (!(await this.caregiverRepo.unenrolGuardian(memberId, id))) throw notFound();
    return { id, removed: true };
  }

  async acceptInvite(guardianMemberId, token) {
    if (!token || typeof token !== 'string') throw new ApplicationError('Invite token required', 422, 'invalid_input');
    const accepted = await this.caregiverRepo.acceptGuardianInvite(guardianMemberId, token.trim());
    if (!accepted) throw notFound('Invite link is invalid or already revoked');
    return { link: accepted };
  }

  /** Alerts that were sent, with who was told and whether it got through, in plain words. */
  async listAlerts(memberId, limit = 20) {
    const [{ timeZone }, rows, guardians] = await Promise.all([
      this.settings.load(memberId), this.caregiverRepo.listGuardianAlerts(memberId, limit), this.caregiverRepo.listGuardians(memberId),
    ]);
    const today = localDate(timeZone, this.now());
    const names = new Map(guardians.map((g) => [g.id, g.name]));
    const outcome = {
      sent: 'Message sent', not_configured: 'Could not be sent', failed: 'Could not be sent', no_email: 'No email address saved',
    };
    return {
      items: rows.map((row) => {
        const at = new Date(row.sentAt);
        const day = localDate(timeZone, at);
        return {
          ...row,
          title: TRIGGER_DEFINITIONS[row.triggerKey]?.plainTitle ?? 'Safety alert',
          day: friendlyDayLabel(day, today),
          time: localTime(at, timeZone),
          told: (row.recipients ?? []).map((r) => ({
            name: names.get(r.guardianId) ?? 'A guardian', channel: r.channel, delivered: r.status === 'sent', label: outcome[r.status] ?? 'Could not be sent',
          })),
        };
      }),
    };
  }

  async setTriggers(memberId, patch) {
    const stored = (await this.alarms.getAlarmSettings(memberId))?.guardianTriggers ?? {};
    const next = { ...stored };
    for (const [key, value] of Object.entries(patch)) next[key] = { ...(stored[key] ?? {}), ...value };
    await this.alarms.saveAlarmSettings(memberId, { guardianTriggers: next });
    return { triggers: await this.#triggers(memberId) };
  }

  /** Which enabled triggers are breached right now, from the member's own data. */
  async getStatus(memberId) {
    const { timeZone } = await this.settings.load(memberId);
    const at = this.now();
    const date = localDate(timeZone, at);
    await this.medicationRepo.ensureDoses(memberId, date, date, timeZone);
    const meds = await this.medicationRepo.listMedications(memberId, at);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at));
    const [triggers, latest, totals, meals, tasks, lastMove, loginWindow] = await Promise.all([
      this.#triggers(memberId),
      this.vitalsRepo.getLatest(memberId, SOURCE_TAIL, { source: 'any' }),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['hydration']),
      this.nutritionRepo.listMealsForDate(memberId, date),
      this.taskRepo.listTasksForDate(memberId, date),
      this.vitalsRepo.getLastStepsAt(memberId, new Date(at.getTime() - 24 * 3_600_000)),
      this.caregiverRepo.pool.query(
        `SELECT last_login_at AS "lastLoginAt", created_at AS "createdAt" FROM members WHERE id = $1`,
        [memberId],
      ).then((r) => r.rows[0] ?? null).catch(() => null),
    ]);
    const loginAt = loginWindow?.lastLoginAt ? new Date(loginWindow.lastLoginAt) : null;
    const loginSameDay = Boolean(loginAt && localDate(timeZone, loginAt) === date);
    const by = Object.fromEntries(triggers.map((t) => [t.key, t]));
    const breached = [];
    const flag = (key, detail, subject = null) => by[key].enabled && breached.push({ key, title: by[key].title, plainTitle: by[key].plainTitle, detail, subject });

    const sys = latest.get('blood_pressure_systolic'); const glucose = latest.get('blood_glucose'); const spo2 = latest.get('spo2');
    if (sys && sys.value >= by.biometric_vitals.threshold && at - new Date(sys.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Blood pressure ${sys.value} systolic`, 'bp');
    if (glucose?.unit === 'mg/dL' && (glucose.value < 55 || glucose.value >= 300) && at - new Date(glucose.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Glucose ${glucose.value} mg/dL`, 'glucose');
    if (spo2 && spo2.value < 90 && at - new Date(spo2.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Low SpO2 ${spo2.value}%`, 'spo2');

    const overdue = tasks.filter((t) => t.kind === 'medication' && ['pending', 'upcoming'].includes(t.status) && t.dueAt
      && (!loginSameDay || new Date(t.dueAt) >= loginAt)
      && (at - new Date(t.dueAt)) / 60_000 >= by.missed_medication.threshold);
    for (const task of overdue) flag('missed_medication', `${task.title} overdue by ${Math.round((at - new Date(task.dueAt)) / 60_000)} minutes`, task.id);

    const loggedMealTypes = new Set(meals.map((m) => String(m.mealType || '').toLowerCase()));
    const overdueMeals = tasks.filter((t) => t.kind === 'meal' && ['pending', 'upcoming'].includes(t.status) && t.dueAt
      && (!loginSameDay || new Date(t.dueAt) >= loginAt)
      && !loggedMealTypes.has(String(t.metadata?.mealType || '').toLowerCase())
      && (at - new Date(t.dueAt)) / 60_000 >= by.missed_meal.threshold);
    for (const mealTask of overdueMeals) flag('missed_meal', `${mealTask.title} not logged for ${Math.round((at - new Date(mealTask.dueAt)) / 60_000)} minutes`, mealTask.metadata?.mealType || mealTask.title);

    const doseCounts = this.medicationRepo.getDoseCountsByMedication
      ? await this.medicationRepo.getDoseCountsByMedication(memberId, at).catch(() => new Map())
      : new Map();
    for (const med of meds) {
      const counts = doseCounts.get(med.id) ?? null;
      const ev = evaluatePrescription(med, {
        takenDosesCount: counts?.taken ?? 0,
        timeZone,
        now: at,
      });
      if (!ev.reminderEligible || med.details?.noCount) continue;
      if (ev.stockStatus === STOCK_STATUS.INSUFFICIENT_FOR_COURSE) {
        flag(
          'low_medicine',
          `${med.name} supply (${ev.availableQuantity} ${med.details?.supply?.unit || 'units'}) may not cover the remaining ${ev.requiredRemainingQuantity} prescribed doses`,
          med.name,
        );
        continue;
      }
      const supply = supplyInfo(med.details);
      if (ev.courseType !== 'fixed' && supply.daysLeft != null && supply.daysLeft <= by.low_medicine.threshold) {
        flag('low_medicine', `${med.name} has ${supply.daysLeft <= 0 ? 'run out' : `about ${supply.daysLeft} ${supply.daysLeft === 1 ? 'day' : 'days'} of tablets left`}`, med.name);
      }
    }

    const glasses = (totals.hydration ?? 0) / ML_PER_GLASS;
    if (hour >= 17 && glasses < by.dehydration.threshold) flag('dehydration', `${Math.round(glasses * 10) / 10} glasses logged`);

    const sugar = meals.reduce((sum, meal) => sum + meal.sugarG, 0);
    if (sugar > by.excess_sugar.threshold) flag('excess_sugar', `${Math.round(sugar)} g of sugar logged today`);

    const moved = lastMove ? new Date(lastMove) : null;
    if (moved && (at - moved) / 3_600_000 >= by.inactivity.threshold) flag('inactivity', `No movement since ${localTime(moved, timeZone)}`);

    return { checkedAt: at, breached, ok: breached.length === 0 };
  }

  /** The message a guardian would receive, written from the member's real data. */
  async preview(memberId) {
    const { timeZone, member } = await this.settings.load(memberId);
    const at = this.now();
    const date = localDate(timeZone, at);
    await this.medicationRepo.ensureDoses(memberId, date, date, timeZone);
    const [tasks, latest] = await Promise.all([
      this.taskRepo.listTasksForDate(memberId, date),
      this.vitalsRepo.getLatest(memberId, SOURCE_TAIL, { source: 'any' }),
    ]);
    const dose = tasks.filter((t) => t.kind === 'medication' && t.dueAt && ['pending', 'upcoming'].includes(t.status) && new Date(t.dueAt) <= at)
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0]
      ?? tasks.filter((t) => t.kind === 'medication' && t.dueAt).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0] ?? null;

    const vitals = [];
    const hr = latest.get('heart_rate'); const sys = latest.get('blood_pressure_systolic'); const dia = latest.get('blood_pressure_diastolic');
    if (hr) vitals.push(`HR ${Math.round(hr.value)} bpm`);
    if (sys && dia) vitals.push(`BP ${Math.round(sys.value)}/${Math.round(dia.value)}`);
    const name = firstName(member.fullName);
    const overdue = dose && at > new Date(dose.dueAt) ? Math.round((at - new Date(dose.dueAt)) / 60_000) : null;
    const headline = dose
      ? `${name}'s ${localTime(new Date(dose.dueAt), timeZone)} ${dose.title} ${overdue ? `is overdue by ${overdue}m` : 'is scheduled'}.`
      : `${name} has no medication scheduled today.`;
    return {
      simulation: true,
      title: 'FitSure SafeLink Alert',
      message: vitals.length ? `${headline} Vitals: ${vitals.join(', ')}.` : headline,
      actions: ['1-Tap Call', 'Acknowledge'],
    };
  }

  // ── Guardian Medicine Status & Refill Ordering ─────────────────────────────

  async dispatchRefillRequest(memberId, { medicineIds = [], urgency = 'routine', notes = '', items: customItems = [], orderedByGuardianId = null } = {}) {
    const now = this.now();
    const [{ member }, meds, guardians, defaultAddress, latestRx] = await Promise.all([
      this.settings.load(memberId),
      this.medicationRepo.listMedications(memberId, now),
      this.caregiverRepo.listGuardians(memberId),
      this.caregiverRepo.getDefaultAddress(memberId).catch(() => null),
      this.pharmacy.getLatestPatientPrescription(memberId),
    ]);

    if (!guardians || guardians.length === 0) {
      throw new ApplicationError('No guardians enrolled. Please add at least one guardian to send refill requests.', 400, 'no_guardians');
    }

    const qtyByMedId = new Map(
      (customItems || []).filter((i) => i.medicationId).map((i) => [i.medicationId, i]),
    );
    const doseCounts = this.medicationRepo.getDoseCountsByMedication
      ? await this.medicationRepo.getDoseCountsByMedication(memberId, now).catch(() => new Map())
      : new Map();
    const items = meds.map((m) => {
      const supply = supplyInfo(m.details);
      const override = qtyByMedId.get(m.id);
      const ev = evaluatePrescription(m, { takenDosesCount: doseCounts.get(m.id)?.taken ?? 0, now });
      return {
        id: m.id,
        name: m.name,
        dosage: m.dosage || m.dose || '',
        instructions: m.instructions || m.details?.purpose || '',
        remaining: supply?.remaining ?? null,
        daysLeft: supply?.daysLeft ?? null,
        unit: supply?.unit || 'tablet',
        dailyRate: supply?.perDose ?? null,
        packQuantity: override?.packQuantity ?? 1,
        unitsPerPack: override?.unitsPerPack ?? 10,
        useGenericSubstitute: Boolean(override?.useGenericSubstitute),
        stockStatus: ev.stockStatus,
        needsLowStockWarning: ev.needsLowStockWarning,
      };
    });

    const targetMeds = (medicineIds && medicineIds.length > 0)
      ? items.filter((i) => medicineIds.includes(i.id))
      : items.filter((i) => i.needsLowStockWarning);

    const selectedMeds = targetMeds.length > 0 ? targetMeds : items;
    const patientName = member.fullName || 'Family Member';
    const enrichedMeds = await this.pharmacy.enrichMedicines(selectedMeds, {
      patientName,
      address: defaultAddress,
      prescriptionUrl: latestRx?.fileUrl ?? null,
    });

    const estimatedTotalInr = enrichedMeds.reduce((sum, m) => {
      const unitPrice = m.useGenericSubstitute
        ? (m.estimatedJanAushadhiPriceInr ?? m.estimatedBrandPriceInr ?? 0)
        : (m.estimatedBrandPriceInr ?? m.estimatedJanAushadhiPriceInr ?? 0);
      return sum + Number(unitPrice) * Number(m.packQuantity || 1);
    }, 0);

    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(now.getTime() + 72 * 3600 * 1000);

    const patientSummary = {
      patientName,
      patientPhone: defaultAddress?.recipientPhone || member.phone || '',
      allergies: member.allergies || [],
      notes: notes || '',
    };

    const record = await this.caregiverRepo.createRefillRequest(memberId, {
      token,
      urgency,
      medicines: enrichedMeds,
      patientSummary,
      expiresAt,
      deliveryAddressSnapshot: defaultAddress ?? {},
      prescriptionDocumentId: latestRx?.id ?? null,
      orderedByGuardianId,
      estimatedTotalInr: estimatedTotalInr > 0 ? Math.round(estimatedTotalInr * 100) / 100 : null,
    });

    const shareUrl = `/shared/guardian/refill/${token}`;
    const webPortalUrl = `${this.appUrl}/#/guardian/refill/${token}`;

    const notified = [];
    for (const g of guardians) {
      if (this.notifier?.sendRefillAlert) {
        try {
          await this.notifier.sendRefillAlert(g, {
            patientId: memberId,
            patientName,
            urgency,
            medicineCount: enrichedMeds.length,
            medicines: enrichedMeds,
            refillToken: token,
            refillUrl: webPortalUrl,
          });
          notified.push({ name: g.name, channel: 'sent' });
        } catch {
          notified.push({ name: g.name, channel: 'failed' });
        }
      } else {
        notified.push({ name: g.name, channel: g.phone ? 'sms' : 'email' });
      }
    }

    return {
      status: 'ok',
      refillId: record.id,
      token,
      shareUrl,
      webPortalUrl,
      urgency,
      expiresAt,
      deliveryAddress: defaultAddress,
      prescription: latestRx,
      estimatedTotalInr: record.estimatedTotalInr ?? null,
      medicines: enrichedMeds,
      guardiansNotified: notified,
    };
  }

  async getRefillByToken(token) {
    const record = await this.caregiverRepo.getRefillRequestByToken(token);
    if (!record) throw notFound('Refill request not found or link has expired');

    const now = this.now();
    const isExpired = new Date(record.expiresAt) < now;
    const address = (record.deliveryAddressSnapshot && Object.keys(record.deliveryAddressSnapshot).length > 0)
      ? record.deliveryAddressSnapshot
      : await this.caregiverRepo.getDefaultAddress(record.patientId).catch(() => null);
    const latestRx = await this.pharmacy.getLatestPatientPrescription(record.patientId);
    const preferredStores = await this.caregiverRepo.listPreferredPharmacies(record.patientId).catch(() => []);

    const enrichedMedicines = await this.pharmacy.enrichMedicines(record.medicines || [], {
      patientName: record.patientName,
      address,
      prescriptionUrl: latestRx?.fileUrl ?? null,
    });

    const favoriteChemist = preferredStores.find((s) => s.isFavorite) ?? preferredStores[0] ?? null;

    return {
      id: record.id,
      patientId: record.patientId,
      token: record.token,
      patientName: record.patientName,
      patientPhone: address?.recipientPhone || record.patientPhone,
      urgency: record.urgency,
      status: record.status,
      orderedByName: record.orderedByName,
      orderedChannel: record.orderedChannel,
      deliveryEta: record.deliveryEta,
      orderedAt: record.orderedAt,
      deliveredAt: record.deliveredAt,
      restockedAt: record.restockedAt,
      isExpired,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      deliveryAddress: address,
      prescription: latestRx,
      preferredStores,
      requiresPrescription: enrichedMedicines.some((m) => m.requiresPrescription),
      teleOrderBlocked: enrichedMedicines.some((m) => m.teleOrderBlocked),
      basketLinks: {
        whatsappBasket: this.pharmacy.buildBasketWhatsAppUrl(
          favoriteChemist?.whatsappNumber || favoriteChemist?.phone || null,
          { patientName: record.patientName, address, medicines: enrichedMedicines, prescriptionUrl: latestRx?.fileUrl ?? null },
        ),
        clipboardText: this.pharmacy.buildClipboardBasket({
          patientName: record.patientName,
          address,
          medicines: enrichedMedicines,
        }),
        oneMgSearchUrl: enrichedMedicines[0]?.links?.oneMg || 'https://www.1mg.com',
        apolloSearchUrl: enrichedMedicines[0]?.links?.apollo || 'https://www.apollopharmacy.in',
        janAushadhiLocator: 'https://janaushadhi.gov.in/KendraDetails.aspx',
      },
      medicines: enrichedMedicines,
    };
  }

  async confirmRefillOrder(token, {
    orderedByName = 'Guardian',
    orderedChannel = 'online_pharmacy',
    deliveryEta = '1-2 Days',
    notes = '',
    pharmacySnapshot = null,
    orderedByGuardianId = null,
    estimatedTotalInr = null,
  } = {}) {
    const existing = await this.caregiverRepo.getRefillRequestByToken(token);
    const updated = await this.caregiverRepo.confirmRefillRequest(token, {
      orderedByName,
      orderedChannel,
      deliveryEta,
      notes,
      pharmacySnapshot,
      orderedByGuardianId,
      estimatedTotalInr,
    });
    if (!updated) throw notFound('Refill request not found or already confirmed');

    if (existing?.patientId && this.notificationRepo) {
      try {
        const created = await this.notificationRepo.createNotification({
          memberId: existing.patientId,
          category: 'medication_reminder',
          priority: 'high',
          title: `✅ Refill Ordered by ${orderedByName}`,
          body: `${orderedByName} placed your medicine refill via ${String(orderedChannel).replaceAll('_', ' ')}. Estimated arrival: ${deliveryEta}.`,
          actionLabel: 'View Care',
          sourceType: 'guardian_refill',
          sourceRefId: existing.patientId,
          idempotencyKey: `guardian_refill_ordered_${updated.id}`,
          metadata: { type: 'guardian_refill_confirmed', refillId: updated.id, orderedByName, orderedChannel, deliveryEta },
        });
        if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
      } catch {}
    }

    return {
      status: 'ok',
      message: 'Refill order confirmed successfully. The patient has been notified.',
      ...updated,
    };
  }

  /** Marks an order delivered and automatically increments remaining tablet/unit stock on the patient's medications. */
  async markRefillDelivered(tokenOrId, { guardianMemberId = null, byId = false } = {}) {
    const delivered = await this.caregiverRepo.markRefillDelivered(tokenOrId, { byId, guardianMemberId });
    if (!delivered) throw notFound('Refill order not found or already delivered');

    if (delivered.patientId && this.notificationRepo) {
      const restockSummary = delivered.restocked.length
        ? delivered.restocked.map((r) => `${r.name} (+${r.addedUnits})`).join(', ')
        : 'Medicine supply updated';
      try {
        const created = await this.notificationRepo.createNotification({
          memberId: delivered.patientId,
          category: 'medication_reminder',
          priority: 'normal',
          title: '📦 Medicine Delivery Confirmed & Restocked',
          body: `Your refill was marked delivered: ${restockSummary}. Tap Medicines if you want to adjust the tablet count.`,
          actionLabel: 'View Medicines',
          sourceType: 'guardian_refill',
          sourceRefId: delivered.patientId,
          idempotencyKey: `guardian_refill_delivered_${delivered.id}`,
          metadata: { type: 'guardian_refill_delivered', refillId: delivered.id, restocked: delivered.restocked },
        });
        if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
      } catch {}
    }

    return { status: 'ok', delivered };
  }

  async listRefillRequests(memberId) {
    return {
      status: 'ok',
      items: await this.caregiverRepo.listRefillRequests(memberId),
    };
  }

  // ── Guardian Mode: Multi-Patient Watch & Strict Patient-Only Views ─────────

  async getWatching(guardianMemberId) {
    const patients = await this.caregiverRepo.listGuardedPatients(guardianMemberId);
    if (patients.length === 0) return { patients: [] };
    const at = this.now();
    const todayIso = at.toISOString().slice(0, 10);

    const results = await Promise.all(patients.map(async (p) => {
      const [status, meds, refills, acks, defaultAddress] = await Promise.all([
        this.getStatus(p.patientId).catch(() => ({ breached: [], ok: true })),
        this.medicationRepo.listMedications(p.patientId, at).catch(() => []),
        this.caregiverRepo.listRefillRequests(p.patientId, 5).catch(() => []),
        this.caregiverRepo.listRecentAcknowledgements(p.patientId, 12).catch(() => []),
        this.caregiverRepo.getDefaultAddress(p.patientId).catch(() => null),
      ]);

      const lowMedicines = meds
        .filter((m) => m.details?.noCount !== true)
        .map((m) => {
          const s = supplyInfo(m.details);
          const ev = evaluatePrescription(m, { now: at });
          return {
            id: m.id,
            name: m.name,
            dosage: m.dose || '',
            remaining: s.remaining,
            daysLeft: s.daysLeft,
            unit: s.unit || 'tablet',
            stockStatus: ev.stockStatus,
            needsLowStockWarning: ev.needsLowStockWarning,
          };
        })
        .filter((m) => m.needsLowStockWarning);

      const breached = status?.breached || [];
      const overdueDoses = breached.filter((b) => b.key === 'missed_medication').map((b) => ({ title: b.plainTitle, detail: b.detail, subject: b.subject }));
      const missedMeals = breached.filter((b) => b.key === 'missed_meal').map((b) => ({ title: b.plainTitle, detail: b.detail, subject: b.subject }));
      const vitalAlerts = breached.filter((b) => b.key === 'biometric_vitals').map((b) => ({ title: b.plainTitle, detail: b.detail }));

      const openRefill = refills.find((r) => r.status === 'pending' || r.status === 'viewed') || null;
      const latestOrdered = refills.find((r) => r.status === 'ordered') || null;

      if (this.notificationRepo && lowMedicines.length > 0) {
        for (const lm of lowMedicines) {
          const triggerSub = `low_medicine:${lm.name}`;
          try {
            const created = await this.notificationRepo.createNotification({
              memberId: guardianMemberId,
              category: 'medication_reminder',
              priority: 'high',
              title: `💊 Refill Needed — Low Stock: ${lm.name} (${p.patientName})`,
              body: `${p.patientName}: ${lm.name} has ${lm.daysLeft <= 0 ? 'run out' : `about ${lm.daysLeft} day${lm.daysLeft === 1 ? '' : 's'} left`} (${lm.remaining ?? '?'} ${lm.unit}).`,
              actionLabel: 'Order Refill',
              sourceType: 'guardian_alert',
              sourceRefId: p.patientId,
              idempotencyKey: `guardian_alert_${guardianMemberId}_${p.patientId}_${triggerSub}_${todayIso}`,
              metadata: {
                type: 'guardian_refill',
                patientId: p.patientId,
                patientName: p.patientName,
                triggerKey: 'low_medicine',
                medicineName: lm.name,
                subject: lm.name,
                refillToken: openRefill?.token ?? null,
              },
            });
            if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
          } catch {}
        }
      }

      return {
        patientId: p.patientId,
        patientName: p.patientName,
        patientPhone: defaultAddress?.recipientPhone || p.patientPhone || null,
        bloodGroup: p.bloodGroup ?? null,
        relationship: p.relationship || 'family',
        accessLevel: p.accessLevel || 'clinical',
        lowMedicines,
        overdueDoses,
        missedMeals,
        vitalAlerts,
        breachedCount: breached.length,
        acknowledgements: acks,
        hasDeliveryAddress: Boolean(defaultAddress),
        openRefill,
        latestOrdered,
      };
    }));

    return { patients: results };
  }

  /**
   * Complete Patient-Only Guardian Dashboard payload for a specific patient.
   * Contains 100% guarded-patient data and zero personal data about the guardian himself.
   */
  async getPatientOverview(guardianMemberId, patientId) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link) throw new ApplicationError('You are not listed as an active guardian for this patient', 403, 'forbidden');

    await this.caregiverRepo.logGuardianAccess(patientId, guardianMemberId, 'patient_overview', patientId, 'view');

    // Use the exact same timezone & settings lookup as Patient Dashboard / Nutrition / Care Plan
    const [settingsCtx, storedAlarm] = await Promise.all([
      this.settings.load(patientId).catch(() => null),
      this.alarms.getAlarmSettings(patientId).catch(() => null),
    ]);
    const timeZone = settingsCtx?.timeZone || link.timezone || 'UTC';
    const at = this.now();
    const today = localDate(timeZone, at);

    const { fastingStartsAt: _ignoredFasting, ...savedMealWindows } = storedAlarm?.mealWindows ?? {};
    const mealWindows = { ...DEFAULT_MEAL_WINDOWS, ...savedMealWindows };
    await Promise.all([
      this.medicationRepo.ensureDoses(patientId, today, today, timeZone),
      this.taskRepo.ensureMealTasks?.(patientId, today, timeZone, mealWindows)?.catch(() => {}) ?? Promise.resolve(),
    ]);

    const canSeeClinical = link.accessLevel === 'clinical' || link.accessLevel === 'primary';

    const [
      status,
      dosesRaw,
      medsRaw,
      mealsLogged,
      tasksToday,
      latestVitalsMap,
      refills,
      acks,
      addresses,
      pharmacies,
      careTeam,
      latestSos,
      clinicalSummary,
      hydrationTotals,
      waterTargetGlasses,
      medicalFlags,
      patientDashboard,
      patientNutritionDay,
      prescriptionDocs,
    ] = await Promise.all([
      this.getStatus(patientId).catch(() => ({ breached: [], ok: true })),
      this.medicationRepo.listDoses(patientId, today).catch(() => []),
      this.medicationRepo.listMedications(patientId, at).catch(() => []),
      this.nutritionRepo.listMealsForDate(patientId, today).catch(() => []),
      this.taskRepo.listTasksForDate(patientId, today).catch(() => []),
      this.vitalsRepo.getLatest(patientId, SOURCE_TAIL, { source: 'any' }).catch(() => new Map()),
      this.caregiverRepo.listRefillRequests(patientId, 10).catch(() => []),
      this.caregiverRepo.listRecentAcknowledgements(patientId, 24).catch(() => []),
      this.caregiverRepo.listAddresses(patientId).catch(() => []),
      this.caregiverRepo.listPreferredPharmacies(patientId).catch(() => []),
      this.caregiverRepo.listContacts(patientId).catch(() => []),
      this.caregiverRepo.pool.query(
        `SELECT id, kind, symptom, location, vitals, created_at AS "createdAt"
           FROM emergency_events WHERE member_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [patientId],
      ).then((r) => r.rows[0] ?? null).catch(() => null),
      canSeeClinical && this.recordsService?.buildSummary
        ? this.recordsService.buildSummary(patientId).catch(() => null)
        : Promise.resolve(null),
      this.vitalsRepo.getDayTotalsForMetrics(patientId, today, ['hydration']).catch(() => ({})),
      this.nutritionRepo.getWaterTargetGlasses?.(patientId).catch(() => null) ?? Promise.resolve(null),
      this.caregiverRepo.pool.query(
        `SELECT record_type AS "recordType", name
           FROM clinical_records
          WHERE patient_id = $1 AND status = 'active' AND deleted_at IS NULL
            AND record_type IN ('condition', 'allergy')
          ORDER BY name`,
        [patientId],
      ).then((r) => r.rows).catch(() => []),
      this.dashboardService?.getToday
        ? this.dashboardService.getToday(patientId).catch(() => null)
        : Promise.resolve(null),
      this.nutritionService?.getDay
        ? this.nutritionService.getDay(patientId, today).catch(() => null)
        : Promise.resolve(null),
      canSeeClinical
        ? this.caregiverRepo.pool.query(
          `SELECT id AS "documentId",
                  COALESCE(title, original_filename) AS title,
                  COALESCE(document_date, (uploaded_at AT TIME ZONE $2)::date)::text AS date,
                  meta -> 'reading' AS reading,
                  error_code AS "errorCode"
             FROM health_documents
            WHERE patient_id = $1
              AND deleted_at IS NULL
              AND (doc_type = 'prescription' OR (doc_type <> 'lab_report' AND meta ? 'reading'))
            ORDER BY uploaded_at DESC
            LIMIT 10`,
          [patientId, timeZone],
        ).then((r) => r.rows).catch(() => [])
        : Promise.resolve([]),
    ]);

    const doses = dosesRaw.map((d) => doseDto(d, { timeZone, now: at }));
    const medications = medsRaw.map((m) => medicationDto(m, { now: at }));
    const mealTasks = tasksToday.filter((t) => t.kind === 'meal');

    const vitals = {};
    for (const [k, v] of latestVitalsMap.entries()) {
      vitals[k] = { value: v.value, unit: v.unit, recordedAt: v.recordedAt };
    }
    if (!vitals.heart_rate && patientDashboard?.heartRate?.bpm != null) {
      vitals.heart_rate = { value: patientDashboard.heartRate.bpm, unit: 'bpm', recordedAt: patientDashboard.heartRate.at };
    }

    const lowStockMeds = medications.filter((m) => m.tracksStock && m.supply?.daysLeft != null && m.supply.daysLeft <= 7);
    const takenDoses = doses.filter((d) => d.status === 'taken');
    const missedDoses = doses.filter((d) => d.status === 'due');
    const upcomingDoses = doses.filter((d) => d.status === 'upcoming' || d.status === 'snoozed');
    const skippedDoses = doses.filter((d) => d.status === 'skipped');

    const missedMealThreshold = storedAlarm?.guardianTriggers?.missed_meal?.threshold ?? 60;
    const nutritionByType = new Map(
      (patientNutritionDay?.sections || []).map((sec) => [String(sec.mealType || '').toLowerCase(), sec]),
    );

    const mealSlotStatus = (slot) => {
      const sec = nutritionByType.get(slot);
      const secMeals = sec?.meals?.length ? sec.meals : mealsLogged.filter((m) => String(m.mealType || '').toLowerCase() === slot);
      const task = mealTasks.find((t) =>
        String(t.metadata?.mealType || '').toLowerCase() === slot
        || String(t.title || '').toLowerCase().includes(slot),
      );
      const scheduledTime = task?.dueAt ? localTime(new Date(task.dueAt), timeZone) : (mealWindows[slot]?.start ?? null);
      if (secMeals.length > 0) {
        const totalCals = Math.round(secMeals.reduce((sum, m) => sum + Number(m.calories || 0), 0));
        return {
          slot,
          status: 'logged',
          title: secMeals.map((m) => m.title).filter(Boolean).join(', ') || slot,
          calories: totalCals,
          scheduledTime,
          loggedAt: secMeals[secMeals.length - 1]?.loggedAt ?? null,
        };
      }
      if (task?.status === 'done') {
        return {
          slot,
          status: 'logged',
          title: task.title || slot,
          calories: null,
          scheduledTime,
          loggedAt: task.completedAt ?? null,
        };
      }
      if (task) {
        const dueMs = task.dueAt ? new Date(task.dueAt).getTime() : null;
        const minsOver = dueMs != null ? Math.floor((at.getTime() - dueMs) / 60000) : 0;
        const isMissed = task.status !== 'skipped' && dueMs != null && minsOver >= missedMealThreshold;
        const isUpcoming = dueMs != null && minsOver < 0;
        return {
          slot,
          status: task.status === 'skipped' ? 'skipped' : (isMissed ? 'missed' : (isUpcoming ? 'upcoming' : 'pending')),
          title: task.title || slot,
          scheduledTime,
          dueAt: task.dueAt ?? null,
          minutesOverdue: minsOver > 0 ? minsOver : 0,
        };
      }
      return { slot, status: 'unscheduled', title: slot, scheduledTime };
    };

    const mealSlots = {
      breakfast: mealSlotStatus('breakfast'),
      lunch: mealSlotStatus('lunch'),
      dinner: mealSlotStatus('dinner'),
      snack: mealSlotStatus('snack'),
    };
    const loggedMealsCount = Object.values(mealSlots).filter((m) => m.status === 'logged').length;
    const missedMealsCount = Object.values(mealSlots).filter((m) => m.status === 'missed').length;
    const fallbackGlasses = Math.round(((hydrationTotals?.hydration ?? 0) / ML_PER_GLASS) * 10) / 10;
    const hydrationSummary = patientNutritionDay?.water
      ? {
        glasses: patientNutritionDay.water.glasses ?? fallbackGlasses,
        targetGlasses: patientNutritionDay.water.targetGlasses ?? waterTargetGlasses ?? 8,
        ml: patientNutritionDay.water.ml ?? Math.round(hydrationTotals?.hydration ?? 0),
        targetMl: patientNutritionDay.water.targetMl ?? ((waterTargetGlasses ?? 8) * ML_PER_GLASS),
      }
      : {
        glasses: fallbackGlasses,
        targetGlasses: waterTargetGlasses ?? 8,
        ml: Math.round(hydrationTotals?.hydration ?? 0),
        targetMl: (waterTargetGlasses ?? 8) * ML_PER_GLASS,
      };

    const breached = status.breached || [];
    const todayStatus = breached.length > 0
      ? 'attention'
      : (missedDoses.length > 0 || missedMealsCount > 0 || lowStockMeds.length > 0 ? 'watch' : 'all_clear');
    const todayStatusLabel = todayStatus === 'attention'
      ? 'Needs attention now'
      : (todayStatus === 'watch' ? 'Keep an eye on today' : 'All good today');

    const allergies = medicalFlags.filter((r) => r.recordType === 'allergy').map((r) => r.name);
    const conditions = medicalFlags.filter((r) => r.recordType === 'condition').map((r) => r.name);
    const pendingPrescriptions = canSeeClinical
      ? (prescriptionDocs || [])
        .map((rx) => {
          const reading = rx.reading || {};
          const meds = Array.isArray(reading.medicines) ? reading.medicines : [];
          const pendingMedicines = meds.filter((m) => !m.status || m.status === 'prescribed');
          const unclear = Array.isArray(reading.unclear) ? reading.unclear : (
            rx.errorCode === 'vision_key_missing'
              ? ['Handwritten medicines were not extracted automatically yet; awaiting patient confirmation in Care.']
              : []
          );
          return {
            documentId: rx.documentId ?? null,
            title: rx.title || [reading.clinic, reading.doctorName].filter(Boolean).join(' · ') || 'Uploaded Prescription',
            date: rx.date ?? null,
            doctorName: reading.doctorName ?? null,
            clinic: reading.clinic ?? null,
            pendingMedicines,
            unclear,
          };
        })
        .filter((rx) => rx.pendingMedicines.length > 0 || rx.unclear.length > 0)
      : [];

    return {
      patient: {
        id: link.patientId,
        name: link.patientName,
        phone: addresses[0]?.recipientPhone || link.patientPhone || null,
        email: link.patientEmail ?? null,
        bloodGroup: link.bloodGroup ?? null,
        dob: link.dob ?? null,
        gender: link.gender ?? null,
        allergies,
        conditions,
        relationship: link.relationship || 'family',
        accessLevel: link.accessLevel,
        timezone: timeZone,
      },
      todaySummary: {
        date: today,
        timeZone,
        status: todayStatus,
        statusLabel: todayStatusLabel,
        meds: {
          taken: takenDoses.length,
          missed: missedDoses.length,
          upcoming: upcomingDoses.length,
          skipped: skippedDoses.length,
          total: doses.length,
          takenItems: takenDoses.slice(0, 6).map((d) => ({ id: d.id, name: d.name, time: d.takenTime || d.time })),
          missedItems: missedDoses.slice(0, 6).map((d) => ({ id: d.id, name: d.name, time: d.time, minutesOverdue: d.minutesOverdue })),
          upcomingItems: upcomingDoses.slice(0, 6).map((d) => ({ id: d.id, name: d.name, time: d.time })),
        },
        meals: {
          ...mealSlots,
          loggedCount: loggedMealsCount,
          missedCount: missedMealsCount,
        },
        hydration: hydrationSummary,
        nutrition: patientNutritionDay?.energy
          ? {
            consumedKcal: Math.round(patientNutritionDay.energy.consumedKcal ?? 0),
            targetKcal: patientNutritionDay.energy.targetKcal ?? null,
            remainingKcal: patientNutritionDay.energy.remainingKcal ?? null,
            percent: patientNutritionDay.energy.percent ?? null,
          }
          : null,
        activity: patientDashboard?.recentActivity ?? null,
        essentials: patientDashboard?.essentials
          ? { done: patientDashboard.essentials.done, total: patientDashboard.essentials.total }
          : null,
        nextAppointment: patientDashboard?.appointment ?? null,
        lowStockCount: lowStockMeds.length,
        breachedCount: breached.length,
      },
      alerts: {
        breached,
        ok: status.ok,
        acknowledgements: acks,
        latestSos,
      },
      medications: {
        items: medications,
        lowStock: lowStockMeds,
        doses,
        pendingPrescriptions,
        adherence: {
          taken: takenDoses.length,
          total: doses.length,
        },
      },
      meals: {
        tasks: mealTasks,
        logged: canSeeClinical ? mealsLogged : [],
      },
      vitals: canSeeClinical ? vitals : {},
      clinicalSummary,
      refills,
      addresses,
      pharmacies,
      doctors: careTeam.filter((c) => c.role === 'doctor'),
    };
  }

  async acknowledgePatientAlert(guardianMemberId, patientId, { alertKey, note = null }) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link) throw new ApplicationError('Not authorized for this patient', 403, 'forbidden');

    const guardianName = await this.memberRepo?.getMemberName?.(guardianMemberId).catch(() => null);
    const ack = await this.caregiverRepo.acknowledgeAlert(patientId, guardianMemberId, guardianName || 'Guardian', alertKey, note);

    if (this.notificationRepo) {
      try {
        const created = await this.notificationRepo.createNotification({
          memberId: patientId,
          category: 'safety_alert',
          priority: 'high',
          title: `🛡️ ${guardianName || 'Your Guardian'} is checking on you`,
          body: note || 'Your guardian acknowledged the alert and is reaching out.',
          actionLabel: 'View Care',
          sourceType: 'guardian_ack',
          sourceRefId: patientId,
          idempotencyKey: `guardian_ack_${ack.id}`,
          metadata: { type: 'guardian_acknowledged', alertKey, guardianMemberId, guardianName: guardianName || 'Guardian' },
        });
        if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
      } catch {}
    }

    return { acknowledgement: ack };
  }

  async assistedTakeDose(guardianMemberId, patientId, doseId) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link || !['primary', 'clinical'].includes(link.accessLevel)) {
      throw new ApplicationError('Clinical or Primary guardian permission required', 403, 'forbidden');
    }
    const existing = await this.medicationRepo.getDose(patientId, doseId);
    if (!existing) throw notFound('Dose not found');

    const guardianName = await this.memberRepo?.getMemberName?.(guardianMemberId).catch(() => null);
    const { dose, transitioned } = await this.medicationRepo.takeDose(patientId, doseId, this.now());
    await this.medicationRepo.suppressDoseReminders(patientId, doseId);
    await this.caregiverRepo.logGuardianAccess(patientId, guardianMemberId, 'dose', doseId, 'assisted_take');

    if (transitioned && this.notificationRepo) {
      const created = await this.notificationRepo.createNotification({
        memberId: patientId,
        category: 'medication_reminder',
        priority: 'normal',
        title: `💊 ${existing.title} marked taken by ${guardianName || 'Guardian'}`,
        body: `${guardianName || 'Your guardian'} checked in and recorded this dose as taken.`,
        actionLabel: 'View Medicines',
        sourceType: 'guardian_assisted_dose',
        sourceRefId: doseId,
        idempotencyKey: `guardian_assisted_dose_${doseId}`,
        metadata: { type: 'guardian_assisted_dose', doseId, guardianMemberId },
      }).catch(() => null);
      if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
    }

    return { status: 'ok', dose, transitioned };
  }

  async assistedCompleteMeal(guardianMemberId, patientId, mealTaskId) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link || !['primary', 'clinical'].includes(link.accessLevel)) {
      throw new ApplicationError('Clinical or Primary guardian permission required', 403, 'forbidden');
    }
    if (!this.taskRepo) throw notFound('Meal task not found');
    const existing = await this.taskRepo.getTask(patientId, mealTaskId);
    if (!existing || existing.kind !== 'meal') throw notFound('Meal task not found');

    const meal = await this.taskRepo.completeMealTask(patientId, mealTaskId, this.now());
    await this.caregiverRepo.logGuardianAccess(patientId, guardianMemberId, 'meal_task', mealTaskId, 'assisted_complete');
    return { status: 'ok', meal };
  }

  // ── Patient Delivery Addresses & Nearby Pharmacies ─────────────────────────

  async listAddresses(memberId) {
    return { items: await this.caregiverRepo.listAddresses(memberId) };
  }

  async addAddress(memberId, data) {
    const address = await this.caregiverRepo.createAddress(memberId, data);
    return { address };
  }

  async removeAddress(memberId, addressId) {
    if (!(await this.caregiverRepo.deleteAddress(memberId, addressId))) throw notFound('Address not found');
    return { id: addressId, deleted: true };
  }

  async addPatientAddressAsGuardian(guardianMemberId, patientId, data) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link || !['primary', 'clinical'].includes(link.accessLevel)) {
      throw new ApplicationError('Not authorized to manage patient delivery addresses', 403, 'forbidden');
    }
    const address = await this.caregiverRepo.createAddress(patientId, data);
    await this.caregiverRepo.logGuardianAccess(patientId, guardianMemberId, 'address', address.id, 'create');
    return { address };
  }

  async discoverNearbyPharmacies(guardianMemberId, patientId, { lat = null, lng = null, pincode = null } = {}) {
    let targetMemberId = guardianMemberId;
    if (patientId && patientId !== guardianMemberId) {
      const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
      if (!link) throw new ApplicationError('Not authorized for this patient', 403, 'forbidden');
      targetMemberId = patientId;
    }

    const [preferredStores, defaultAddr] = await Promise.all([
      this.caregiverRepo.listPreferredPharmacies(targetMemberId),
      this.caregiverRepo.getDefaultAddress(targetMemberId),
    ]);

    const resolvedLat = lat ?? defaultAddr?.lat ?? null;
    const resolvedLng = lng ?? defaultAddr?.lng ?? null;
    const resolvedPin = pincode ?? defaultAddr?.pincode ?? null;

    return this.pharmacy.discoverNearbyStores({
      preferredStores,
      lat: resolvedLat,
      lng: resolvedLng,
      pincode: resolvedPin,
    });
  }

  async savePatientPharmacy(guardianMemberId, patientId, store) {
    let targetPatientId = guardianMemberId;
    if (patientId && patientId !== guardianMemberId) {
      const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
      if (!link) throw new ApplicationError('Not authorized for this patient', 403, 'forbidden');
      targetPatientId = patientId;
    }
    const saved = await this.caregiverRepo.savePreferredPharmacy(targetPatientId, store);
    return { pharmacy: saved };
  }

  /** Lets an authorized FitSure Guardian start or retrieve a live refill order portal for their guarded patient. */
  async startWatchingRefill(guardianMemberId, patientId, { urgency = 'critical', medicineIds = [], items = [] } = {}) {
    const link = await this.caregiverRepo.getGuardianLink(guardianMemberId, patientId);
    if (!link) {
      throw new ApplicationError('You are not listed as a guardian for this member', 403, 'forbidden');
    }
    if ((!medicineIds || medicineIds.length === 0) && (!items || items.length === 0)) {
      const existing = await this.caregiverRepo.listRefillRequests(patientId, 3);
      const active = existing.find((r) => (r.status === 'pending' || r.status === 'viewed') && new Date(r.expiresAt) > this.now());
      if (active) {
        const portal = await this.getRefillByToken(active.token);
        return { token: active.token, ...portal };
      }
    }
    const dispatched = await this.dispatchRefillRequest(patientId, {
      urgency,
      medicineIds,
      items,
      orderedByGuardianId: guardianMemberId,
      notes: 'Initiated by guardian in FitSure Guardian Mode',
    });
    const portal = await this.getRefillByToken(dispatched.token);
    return { ...dispatched, ...portal };
  }
}
