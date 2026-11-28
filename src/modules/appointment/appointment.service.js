import { ApplicationError } from '../../errors/application-error.js';
import { logger } from '../../logger.js';
import { DEFAULT_REMINDER_MINUTES } from '../../constants/care.js';
import {
  dayOfMonth,
  localDate,
  localTime,
  monthName,
  monthShortUpper,
  reminderLabel,
  weekdayName,
} from '../../util/time.js';

const notFound = (what) => new ApplicationError(`${what} not found`, 404, 'not_found');

/** Doctor visits: booking, changing, cancelling and the reminders before each one. */
export class AppointmentService {
  constructor({ appointmentRepo, caregiverRepo, memberRepo, notificationRepo = null, now = () => new Date() }) {
    this.appointmentRepo = appointmentRepo;
    this.caregiverRepo = caregiverRepo;
    this.memberRepo = memberRepo;
    this.notificationRepo = notificationRepo;
    this.now = now;
  }

  async #context(memberId) {
    const member = await this.memberRepo.getHomeContext(memberId);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
    return { timeZone: member.timezone || 'UTC' };
  }

  async listAppointments(memberId, { scope, limit }) {
    const { timeZone } = await this.#context(memberId);
    const items = await this.listUpcoming(memberId, timeZone, this.now(), { scope, limit });
    return { scope, items };
  }

  async getNextAppointment(memberId, timeZone) {
    const [next] = await this.listUpcoming(memberId, timeZone, this.now(), { scope: 'upcoming', limit: 1 });
    return next ?? null;
  }

  async createAppointment(memberId, input) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const booked = Boolean(input.startsAt);

    if (booked && input.startsAt.getTime() <= now.getTime()) {
      throw new ApplicationError('Appointment must be in the future', 422, 'appointment_in_past');
    }
    if (!booked && input.dueBy < today) {
      throw new ApplicationError('The due date cannot be in the past', 422, 'due_by_in_past');
    }
    const contact = input.contactId ? await this.#requireContact(memberId, input.contactId) : null;
    const title = input.title ?? contact?.name;
    if (!title) {
      throw new ApplicationError('Validation failed', 422, 'validation_error',
        [{ field: 'title', message: 'Provide a title or choose a contact' }]);
    }

    const task = await this.appointmentRepo.createAppointment(memberId, {
      title,
      subtitle: input.subtitle ?? contact?.specialty ?? null,
      forDate: booked ? localDate(timeZone, input.startsAt) : input.dueBy,
      startsAt: input.startsAt ?? null,
      metadata: {
        contactId: contact?.id ?? null,
        location: input.location ?? null,
        reminders: booked ? input.reminders : [],
        unbooked: !booked,
        dueBy: booked ? null : input.dueBy,
      },
    });
    if (booked) await this.#scheduleReminders(memberId, task, timeZone, now);
    return { appointment: (await this.#appointmentDtos(memberId, [task], timeZone, now))[0] };
  }

  async updateAppointment(memberId, appointmentId, patch) {
    const { timeZone } = await this.#context(memberId);
    const now = this.now();
    const today = localDate(timeZone, now);
    const existing = await this.appointmentRepo.getAppointment(memberId, appointmentId);
    if (!existing) throw notFound('Appointment');
    const wasUnbooked = !existing.dueAt;

    if (patch.dueBy && !wasUnbooked) {
      throw new ApplicationError('A booked appointment cannot go back to "not booked"', 422, 'already_booked');
    }
    if (patch.dueBy && patch.dueBy < today) {
      throw new ApplicationError('The due date cannot be in the past', 422, 'due_by_in_past');
    }
    if (patch.startsAt && patch.startsAt.getTime() <= now.getTime()) {
      throw new ApplicationError('Appointment must be in the future', 422, 'appointment_in_past');
    }
    if (patch.contactId) await this.#requireContact(memberId, patch.contactId);

    const metadata = {};
    if (patch.contactId) metadata.contactId = patch.contactId;
    if (patch.location) metadata.location = patch.location;
    if (patch.reminders) metadata.reminders = patch.reminders;
    if (patch.dueBy) metadata.dueBy = patch.dueBy;
    if (wasUnbooked && patch.startsAt) {
      // Booking a "not booked yet" item turns it into a normal appointment.
      Object.assign(metadata, { unbooked: false, dueBy: null, reminders: patch.reminders ?? DEFAULT_REMINDER_MINUTES });
    }

    const task = await this.appointmentRepo.updateAppointment(memberId, appointmentId, {
      title: patch.title,
      subtitle: patch.subtitle,
      startsAt: patch.startsAt,
      forDate: patch.startsAt ? localDate(timeZone, patch.startsAt) : (patch.dueBy ?? null),
      metadata,
    });
    if (!task) throw new ApplicationError('This appointment can no longer be changed', 409, 'appointment_not_editable');

    if (task.dueAt && (patch.startsAt || patch.reminders)) {
      await this.appointmentRepo.suppressAppointmentReminders(memberId, appointmentId);
      await this.#scheduleReminders(memberId, task, timeZone, now);
    }
    return { appointment: (await this.#appointmentDtos(memberId, [task], timeZone, now))[0] };
  }

  async cancelAppointment(memberId, appointmentId) {
    const cancelled = await this.appointmentRepo.cancelAppointment(memberId, appointmentId);
    if (!cancelled) {
      const existing = await this.appointmentRepo.getAppointment(memberId, appointmentId);
      if (!existing) throw notFound('Appointment');
      // Cancelling twice (double tap, retry) is harmless; only a completed visit cannot be cancelled.
      if (existing.status === 'skipped') return { id: appointmentId, status: 'cancelled' };
      throw new ApplicationError('This appointment is already closed', 409, 'appointment_not_editable');
    }
    await this.appointmentRepo.suppressAppointmentReminders(memberId, appointmentId);
    return { id: appointmentId, status: 'cancelled' };
  }

  async listUpcoming(memberId, timeZone, now, { scope, limit }) {
    const tasks = await this.appointmentRepo.listAppointments(memberId, { scope, limit, now });
    return this.#appointmentDtos(memberId, tasks, timeZone, now);
  }

  async #appointmentDtos(memberId, tasks, timeZone, now) {
    const contactIds = [...new Set(tasks.map((t) => t.metadata?.contactId).filter(Boolean))];
    const contacts = new Map(
      (await this.caregiverRepo.getContactsByIds(memberId, contactIds)).map((c) => [c.id, c]),
    );

    return tasks.map((task) => {
      const booked = Boolean(task.dueAt);
      const startsAt = booked ? new Date(task.dueAt) : null;
      const dueByDay = new Date(`${task.forDate}T12:00:00Z`);
      const reminders = (task.metadata?.reminders ?? []).map((minutes) => ({
        minutesBefore: minutes,
        label: reminderLabel(minutes),
      }));
      const reminderSummary = reminders.length ? `Reminders: ${reminders.map((r) => r.label).join(', ')}` : null;
      const contact = contacts.get(task.metadata?.contactId) ?? null;

      let status = 'cancelled';
      if (task.status === 'done') status = 'completed';
      else if (task.status === 'upcoming') status = booked && startsAt < now ? 'past' : 'upcoming';

      return {
        id: task.id,
        title: task.title,
        subtitle: task.subtitle ?? null,
        displayTitle: task.subtitle ? `${task.title} · ${task.subtitle}` : task.title,
        booked,
        startsAt,
        date: booked ? localDate(timeZone, startsAt) : null,
        dueBy: booked ? null : task.forDate,
        month: booked ? monthShortUpper(startsAt, timeZone) : monthShortUpper(dueByDay, 'UTC'),
        day: booked ? dayOfMonth(startsAt, timeZone) : null,
        weekday: booked ? weekdayName(startsAt, timeZone) : null,
        time: booked ? localTime(startsAt, timeZone) : null,
        detail: booked
          ? [localTime(startsAt, timeZone), reminderSummary].filter(Boolean).join(' · ')
          : `Due by ${monthName(dueByDay, 'UTC')} · not booked yet`,
        location: task.metadata?.location ?? null,
        contact: contact
          ? { id: contact.id, name: contact.name, role: contact.role, specialty: contact.specialty }
          : null,
        reminders,
        reminderSummary,
        status,
      };
    });
  }

  async #scheduleReminders(memberId, task, timeZone, now) {
    if (!task.dueAt) return;
    const startsAt = new Date(task.dueAt);
    const label = task.subtitle ? `${task.title} · ${task.subtitle}` : task.title;
    for (const minutes of task.metadata?.reminders ?? []) {
      const scheduledAt = new Date(startsAt.getTime() - minutes * 60_000);
      if (scheduledAt <= now) continue;
      await this.#notify(memberId, {
        category: 'appointment_reminder',
        priority: 'normal',
        title: 'Upcoming appointment',
        body: `${label} · ${weekdayName(startsAt, timeZone)} ${localTime(startsAt, timeZone)}`,
        scheduledAt,
        expiresAt: startsAt,
        sourceType: 'appointment',
        sourceRefId: task.id,
        idempotencyKey: `appt:${task.id}:${minutes}:${startsAt.getTime()}`,
      });
    }
  }

  async #requireContact(memberId, contactId) {
    const [contact] = await this.caregiverRepo.getContactsByIds(memberId, [contactId]);
    if (!contact) throw notFound('Contact');
    return contact;
  }

  // Reminders are best-effort: a notification hiccup must never fail the request.
  async #notify(memberId, payload) {
    if (!this.notificationRepo) return;
    try {
      await this.notificationRepo.createNotification({ memberId, ...payload });
    } catch (err) {
      logger.warn('[care] notification scheduling failed', { err: err.message, category: payload.category });
    }
  }
}
