import {
  appointmentCreateBody, appointmentListQuery, appointmentUpdateBody, idParam, parse,
} from '../../validation/schemas.js';

export class AppointmentController {
  constructor(appointmentService) {
    this.appointments = appointmentService;
  }

  list = async (req, res) => {
    const query = parse(appointmentListQuery, req.query);
    res.json({ status: 'ok', ...(await this.appointments.listAppointments(req.memberId, query)) });
  };

  create = async (req, res) => {
    const body = parse(appointmentCreateBody, req.body);
    res.status(201).json({ status: 'ok', ...(await this.appointments.createAppointment(req.memberId, body)) });
  };

  update = async (req, res) => {
    const { id } = parse(idParam, req.params);
    const body = parse(appointmentUpdateBody, req.body);
    res.json({ status: 'ok', ...(await this.appointments.updateAppointment(req.memberId, id, body)) });
  };

  cancel = async (req, res) => {
    const { id } = parse(idParam, req.params);
    res.json({ status: 'ok', ...(await this.appointments.cancelAppointment(req.memberId, id)) });
  };
}
