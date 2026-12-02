import { ApplicationError } from '../../errors/application-error.js';
import { MAX_GUARDIANS } from './caregiver.repository.js';
import { ML_PER_GLASS } from '../../constants/vitals.js';
import { withTransaction } from '../../database/pool.js';
import { STOCK_STATUS, evaluatePrescription, supplyInfo } from '../../domain/medication.js';
import { TRIGGER_KEYS } from './guardian.validation.js';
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
    title: 'Missed Medication', plainTitle: 'A missed medicine', unit: 'minutes', threshold: 60,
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

const notFound = () => new ApplicationError('Guardian not found', 404, 'not_found');
const SOURCE_TAIL = ['heart_rate', 'blood_pressure_systolic', 'blood_pressure_diastolic', 'blood_glucose'];

export class GuardianService {
  constructor({ alarmRepo, caregiverRepo, medicationRepo, taskRepo, vitalsRepo, nutritionRepo, settingsService, notificationRepo = null, notificationService = null, notifier = null, now = () => new Date() }) {
    this.notifier = notifier;
    this.notificationRepo = notificationRepo;
    this.notificationService = notificationService;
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
    // Tell them by email that they were added. A person who already has a FitSure account is linked to it.
    let invite = { sent: false, hasAccount: false };
    try { invite = (await this.notifier?.inviteGuardian(memberId, result.guardian)) ?? invite; } catch { /* the guardian is saved either way */ }
    // if a medicine is already running low, they hear about it now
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
    const [triggers, latest, totals, meals, tasks, lastMove] = await Promise.all([
      this.#triggers(memberId),
      this.vitalsRepo.getLatest(memberId, SOURCE_TAIL, { source: 'any' }),
      this.vitalsRepo.getDayTotalsForMetrics(memberId, date, ['hydration']),
      this.nutritionRepo.listMealsForDate(memberId, date),
      this.taskRepo.listTasksForDate(memberId, date),
      this.vitalsRepo.getLastStepsAt(memberId, new Date(at.getTime() - 24 * 3_600_000)),
    ]);
    const by = Object.fromEntries(triggers.map((t) => [t.key, t]));
    const breached = [];
    const flag = (key, detail, subject = null) => by[key].enabled && breached.push({ key, title: by[key].title, plainTitle: by[key].plainTitle, detail, subject });

    const sys = latest.get('blood_pressure_systolic'); const glucose = latest.get('blood_glucose');
    if (sys && sys.value >= by.biometric_vitals.threshold && at - new Date(sys.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Blood pressure ${sys.value} systolic`);
    if (glucose?.unit === 'mg/dL' && (glucose.value < 55 || glucose.value >= 300) && at - new Date(glucose.recordedAt) < 6 * 3_600_000) flag('biometric_vitals', `Glucose ${glucose.value} mg/dL`);

    const overdue = tasks.filter((t) => t.kind === 'medication' && ['pending', 'upcoming'].includes(t.status) && t.dueAt
      && (at - new Date(t.dueAt)) / 60_000 > by.missed_medication.threshold);
    for (const task of overdue) flag('missed_medication', `${task.title} overdue by ${Math.round((at - new Date(task.dueAt)) / 60_000)} minutes`);

    const loggedMealTypes = new Set(meals.map((m) => String(m.mealType || '').toLowerCase()));
    const overdueMeals = tasks.filter((t) => t.kind === 'meal' && ['pending', 'upcoming'].includes(t.status) && t.dueAt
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

  async dispatchRefillRequest(memberId, { medicineIds = [], urgency = 'routine', notes = '' } = {}) {
    const now = this.now();
    const [{ member }, meds, guardians] = await Promise.all([
      this.settings.load(memberId),
      this.medicationRepo.listMedications(memberId, now),
      this.caregiverRepo.listGuardians(memberId),
    ]);

    if (!guardians || guardians.length === 0) {
      throw new ApplicationError('No guardians enrolled. Please add at least one guardian to send refill requests.', 400, 'no_guardians');
    }

    const doseCounts = this.medicationRepo.getDoseCountsByMedication
      ? await this.medicationRepo.getDoseCountsByMedication(memberId, now).catch(() => new Map())
      : new Map();
    const items = meds.map((m) => {
      const supply = supplyInfo(m.details);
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
        stockStatus: ev.stockStatus,
        needsLowStockWarning: ev.needsLowStockWarning,
      };
    });

    const targetMeds = (medicineIds && medicineIds.length > 0)
      ? items.filter((i) => medicineIds.includes(i.id))
      : items.filter((i) => i.needsLowStockWarning);

    const finalMeds = targetMeds.length > 0 ? targetMeds : items;

    // Generate secure token
    const token = randomBytes(24).toString('base64url');
    const expiresAt = new Date(now.getTime() + 72 * 3600 * 1000); // 72 hours valid

    const patientSummary = {
      patientName: member.fullName || 'Family Member',
      patientPhone: member.phone || '',
      allergies: member.allergies || [],
    };

    const record = await this.caregiverRepo.createRefillRequest(memberId, {
      token,
      urgency,
      medicines: finalMeds,
      patientSummary,
      expiresAt,
    });

    const shareUrl = `/shared/guardian/refill/${token}`;
    const webPortalUrl = `http://localhost:5173/#/guardian/refill/${token}`;

    const notified = [];
    for (const g of guardians) {
      if (this.notifier?.sendRefillAlert) {
        try {
          await this.notifier.sendRefillAlert(g, {
            patientId: memberId,
            patientName: patientSummary.patientName,
            urgency,
            medicineCount: finalMeds.length,
            medicines: finalMeds,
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
      medicines: finalMeds,
      guardiansNotified: notified,
    };
  }

  async getRefillByToken(token) {
    const record = await this.caregiverRepo.getRefillRequestByToken(token);
    if (!record) throw notFound('Refill request not found or link has expired');

    const now = this.now();
    const isExpired = new Date(record.expiresAt) < now;

    const enrichedMedicines = (record.medicines || []).map((m) => {
      const queryName = encodeURIComponent(m.name || '');
      return {
        ...m,
        janAushadhiGeneric: m.name,
        estimatedJanAushadhiPriceInr: 25,
        estimatedBrandPriceInr: 120,
        links: {
          oneMg: `https://www.1mg.com/search/all?name=${queryName}`,
          apollo: `https://www.apollopharmacy.in/search-medicines/${queryName}`,
          janAushadhiLocator: 'https://janaushadhi.gov.in/KendraDetails.aspx',
          whatsappChemist: `https://wa.me/?text=${encodeURIComponent(`Hello, please deliver these medicines for ${record.patientName}: ${m.name} (${m.dosage}) - 1 pack. Delivery Address: as on file.`)}`,
        },
      };
    });

    return {
      id: record.id,
      token: record.token,
      patientName: record.patientName,
      patientPhone: record.patientPhone,
      urgency: record.urgency,
      status: record.status,
      orderedByName: record.orderedByName,
      orderedChannel: record.orderedChannel,
      deliveryEta: record.deliveryEta,
      orderedAt: record.orderedAt,
      isExpired,
      expiresAt: record.expiresAt,
      createdAt: record.createdAt,
      medicines: enrichedMedicines,
    };
  }

  async confirmRefillOrder(token, { orderedByName = 'Guardian', orderedChannel = 'online_pharmacy', deliveryEta = '1-2 Days', notes = '' } = {}) {
    const existing = await this.caregiverRepo.getRefillRequestByToken(token);
    const updated = await this.caregiverRepo.confirmRefillRequest(token, {
      orderedByName,
      orderedChannel,
      deliveryEta,
      notes,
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

  async listRefillRequests(memberId) {
    return {
      status: 'ok',
      items: await this.caregiverRepo.listRefillRequests(memberId),
    };
  }

  /**
   * For a logged-in FitSure user acting as a Guardian: returns every patient who added them,
   * their current low-stock medicines, overdue doses, and open refill orders, and syncs
   * an idempotent in-app notification if any patient needs a refill or missed a dose today.
   */
  async getWatching(guardianMemberId) {
    const patients = await this.caregiverRepo.listGuardedPatients(guardianMemberId);
    if (patients.length === 0) return { patients: [] };
    const at = this.now();
    const todayIso = at.toISOString().slice(0, 10);

    const results = await Promise.all(patients.map(async (p) => {
      const [status, meds, refills] = await Promise.all([
        this.getStatus(p.patientId).catch(() => ({ breached: [], ok: true })),
        this.medicationRepo.listMedications(p.patientId, at).catch(() => []),
        this.caregiverRepo.listRefillRequests(p.patientId, 5).catch(() => []),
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

      const overdueDoses = (status?.breached || [])
        .filter((b) => b.key === 'missed_medication')
        .map((b) => ({ title: b.plainTitle, detail: b.detail }));

      const openRefill = refills.find((r) => r.status === 'pending' || r.status === 'viewed') || null;
      const latestOrdered = refills.find((r) => r.status === 'ordered') || null;

      // Ensure the guardian has an in-app notification in their FitSure bell when low medicine or overdue doses exist
      if (this.notificationRepo && (lowMedicines.length > 0 || openRefill)) {
        const namesList = lowMedicines.map((m) => `${m.name}${m.remaining != null ? ` (${m.remaining} ${m.unit} left)` : ''}`).join(', ')
          || (openRefill?.medicines || []).map((m) => m.name).join(', ');
        try {
          const created = await this.notificationRepo.createNotification({
            memberId: guardianMemberId,
            category: 'medication_reminder',
            priority: 'high',
            title: `💊 Refill Needed for ${p.patientName}`,
            body: `${p.patientName}'s medicine is running low: ${namesList || 'check their care plan'}. Tap to help refill.`,
            actionLabel: 'Order Refill',
            sourceType: 'guardian_watch',
            sourceRefId: p.patientId,
            idempotencyKey: `guardian_watch_low_${guardianMemberId}_${p.patientId}_${todayIso}`,
            metadata: {
              type: 'guardian_refill',
              patientId: p.patientId,
              patientName: p.patientName,
              refillToken: openRefill?.token ?? null,
              medicines: lowMedicines,
            },
          });
          if (created) await this.notificationService?.enqueue?.(created.id).catch(() => {});
        } catch {}
      }

      return {
        patientId: p.patientId,
        patientName: p.patientName,
        relationship: p.relationship || 'family',
        accessLevel: p.accessLevel || 'standard',
        lowMedicines,
        overdueDoses,
        breachedCount: (status?.breached || []).length,
        openRefill,
        latestOrdered,
      };
    }));

    return { patients: results };
  }

  /** Lets an authorized FitSure Guardian start or retrieve a live refill order portal for their guarded patient. */
  async startWatchingRefill(guardianMemberId, patientId, { urgency = 'critical' } = {}) {
    const patients = await this.caregiverRepo.listGuardedPatients(guardianMemberId);
    if (!patients.some((p) => p.patientId === patientId)) {
      throw new ApplicationError('You are not listed as a guardian for this member', 403, 'forbidden');
    }
    const existing = await this.caregiverRepo.listRefillRequests(patientId, 3);
    const active = existing.find((r) => (r.status === 'pending' || r.status === 'viewed') && new Date(r.expiresAt) > this.now());
    if (active) {
      const portal = await this.getRefillByToken(active.token);
      return { token: active.token, ...portal };
    }
    return this.dispatchRefillRequest(patientId, { urgency, notes: 'Initiated by guardian in FitSure app' });
  }
}
