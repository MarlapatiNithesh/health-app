import PDFDocument from 'pdfkit';

const INK = '#1f2933'; const MUTED = '#6b7785'; const ACCENT = '#0b6e6e';
const show = (value, suffix = '') => (value == null ? 'no data' : `${value}${suffix}`);

function render(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'FitSure health report', Producer: 'FitSure' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

const heading = (doc, text) => { doc.moveDown(0.8).fontSize(13).fillColor(ACCENT).font('Helvetica-Bold').text(text).moveDown(0.2).fillColor(INK).font('Helvetica').fontSize(10); };
const line = (doc, label, value) => { doc.fillColor(MUTED).text(`${label}: `, { continued: true }).fillColor(INK).text(String(value)); };
const footer = (doc, text) => { doc.moveDown(1.2).fontSize(8).fillColor(MUTED).text(text, { align: 'left' }); };

function header(doc, title, name, subtitle) {
  doc.fontSize(20).fillColor(ACCENT).font('Helvetica-Bold').text('FitSure').fontSize(15).fillColor(INK).text(title);
  doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`${name}  |  ${subtitle}`).moveDown(0.5);
}

/** The analytics dossier as a PDF a member can hand to a doctor. Every number comes from `analytics`; missing data prints as "no data". */
export function renderAnalyticsPdf({ name, analytics: a }) {
  return render((doc) => {
    header(doc, 'Health analytics report', name, `${a.from} to ${a.to} (${a.days} days)`);
    const g = a.glucose;
    heading(doc, 'Glucose');
    line(doc, 'Readings', g.readings);
    line(doc, 'Time in range (70-180 mg/dL)', `${show(g.timeInRange.percent, '%')} (target above ${g.timeInRange.targetPercent}%)`);
    if (g.timeInRange.changeFromPreviousPeriod != null) line(doc, 'Change from previous period', `${g.timeInRange.changeFromPreviousPeriod > 0 ? '+' : ''}${g.timeInRange.changeFromPreviousPeriod} points`);
    line(doc, 'Below 70', `${g.distribution.below70.count} (${show(g.distribution.below70.percent, '%')})`);
    line(doc, '181 to 250', `${g.distribution.range181to250.count} (${show(g.distribution.range181to250.percent, '%')})`);
    line(doc, 'Above 250', `${g.distribution.above250.count} (${show(g.distribution.above250.percent, '%')})`);
    line(doc, 'Mean glucose', show(g.meanMgDl, ' mg/dL'));
    line(doc, 'Estimated HbA1c (GMI)', show(g.gmiPercent, '%'));
    line(doc, `Variability (CV, target under ${g.cvTargetPercent}%)`, show(g.variabilityCvPercent, '%'));

    if (g.agp.length) {
      heading(doc, '24-hour profile (mg/dL, percentiles)');
      doc.font('Courier').fontSize(9).fillColor(INK).text('Hour   n     P10   P25   P50   P75   P90');
      for (const h of g.agp) {
        doc.text(`${String(h.hour).padStart(2, '0')}:00  ${String(h.readings).padEnd(5)} ${String(h.p10).padEnd(5)} ${String(h.p25).padEnd(5)} ${String(h.p50).padEnd(5)} ${String(h.p75).padEnd(5)} ${h.p90}`);
      }
      doc.font('Helvetica').fontSize(10);
    }

    const bp = a.bloodPressure;
    heading(doc, 'Blood pressure and heart');
    line(doc, 'Readings', bp.readings);
    line(doc, 'Average', bp.average ? `${bp.average.systolic}/${bp.average.diastolic} mmHg` : 'no data');
    line(doc, 'Night-time dip', show(bp.nocturnalDipPercent, '%'));
    line(doc, 'Heart rate (average)', show(bp.restingHeartRate, ' bpm'));

    heading(doc, 'After meals');
    if (a.postprandial.byMeal.length === 0) doc.text('No meal had a glucose reading before it and within two hours after it.');
    for (const m of a.postprandial.byMeal) line(doc, `${m.mealType} (${m.meals} meals)`, `average rise ${show(m.averageRiseMgDl, ' mg/dL')}`);
    line(doc, 'Days with a meal logged', `${a.postprandial.daysWithMealLog} of ${a.days}`);

    footer(doc, 'Calculated from readings the member logged or synced. GMI is an estimate from average glucose and is not a laboratory HbA1c. This report is not a diagnosis.');
  });
}

/** The physician dossier as a PDF. */
export function renderDossierPdf({ dossier: d }) {
  return render((doc) => {
    header(doc, 'Clinical dossier', d.patient.name, `${d.patient.memberCode}${d.patient.age != null ? `  |  ${d.patient.age} years` : ''}`);
    line(doc, 'Blood group', show(d.patient.bloodGroup));
    line(doc, 'BMI', show(d.patient.bmi));
    line(doc, 'Primary doctor', d.patient.primaryDoctor ? `${d.patient.primaryDoctor.name}${d.patient.primaryDoctor.specialty ? `, ${d.patient.primaryDoctor.specialty}` : ''}` : 'not set');

    heading(doc, 'Allergies');
    doc.text(d.allergies.length ? d.allergies.map((x) => `${x.name}${x.severity ? ` (${x.severity})` : ''}`).join(', ') : 'None recorded');
    heading(doc, 'Conditions');
    doc.text(d.conditions.length ? d.conditions.map((x) => x.name).join(', ') : 'None recorded');
    heading(doc, 'Medications');
    if (!d.medications.length) doc.text('None recorded');
    for (const m of d.medications) doc.text(`${m.name}${m.dose ? ` ${m.dose}` : ''}${m.frequency ? `, ${m.frequency}` : ''}`);

    heading(doc, 'Last 30 days');
    const bp = d.vitals30Day.bloodPressure;
    line(doc, 'Blood pressure', bp ? `${bp.systolic}/${bp.diastolic} mmHg from ${bp.readings} readings` : 'no data');
    const a1c = d.vitals30Day.hba1c;
    line(doc, 'HbA1c', a1c ? `${a1c.value}${a1c.unit ?? '%'}${a1c.previous != null ? ` (previous ${a1c.previous})` : ''}` : 'no data');
    line(doc, 'Medication adherence (90 days)', d.adherence90Day ? `${d.adherence90Day.percent}% of ${d.adherence90Day.total} doses` : 'no data');

    if (d.history) {
      heading(doc, 'History');
      const list = (items, fmt) => (items.length ? items.map(fmt).join('; ') : 'None recorded');
      line(doc, 'Surgical', list(d.history.surgical, (x) => `${x.title}${x.occurredYear ? ` (${x.occurredYear})` : ''}`));
      line(doc, 'Family', list(d.history.family, (x) => `${x.relation}: ${x.title}`));
      line(doc, 'Immunizations', list(d.history.immunizations, (x) => `${x.title}${x.occurredYear ? ` (${x.occurredYear})` : ''}`));
      const s = d.history.social;
      line(doc, 'Lifestyle', [s.tobacco && `tobacco: ${s.tobacco}`, s.alcoholUnitsPerWeek != null && `alcohol: ${s.alcoholUnitsPerWeek} units/week`, s.occupation].filter(Boolean).join(', ') || 'None recorded');
    }

    heading(doc, 'Summary of findings');
    if (!d.synthesis.findings.length) doc.text('Not enough data for a summary.');
    for (const f of d.synthesis.findings) doc.text(`${f.title}: ${f.text}`);
    footer(doc, 'Findings are generated by fixed rules from the data above, not by an AI model, and are not a diagnosis.');
  });
}

/** The range summary of a member's records as a PDF to download or give to a doctor: prescription history first. */
export function renderRecordsSummaryPdf({ summary: s }) {
  const FOOD = { before_meal: 'before food', after_meal: 'after food', with_food: 'with food', empty_stomach: 'on an empty stomach' };
  const STATE = { taking: 'taking', stopped: 'not taking', not_taking: 'not taking', course_over: 'course over', prescribed: 'not confirmed' };
  const doctor = (name) => `Dr ${String(name).replace(/^dr\.?\s+/i, '')}`;
  return render((doc) => {
    const who = [s.patient?.name, s.patient?.age, s.patient?.sex].filter(Boolean).join(', ');
    header(doc, 'Prescription history', who || 'Patient', `${s.from} to ${s.to} (${s.days} days)`);

    if (s.highlights?.length) {
      heading(doc, 'Key points');
      for (const h of s.highlights) doc.text(`• ${h}`);
    }

    heading(doc, 'Prescriptions, newest first');
    if (!s.prescriptions.length) doc.text('No prescriptions were added in this period.');
    for (const p of s.prescriptions) {
      doc.font('Helvetica-Bold').text(`${p.date}${p.time ? ` ${p.time}` : ''}${p.printedDate && p.printedDate !== p.date ? ` (written ${p.printedDate})` : ''}   ${[p.doctor && doctor(p.doctor), p.clinic].filter(Boolean).join(', ')}`).font('Helvetica');
      if (p.complaints.length) line(doc, 'Problem', p.complaints.join('; '));
      if (p.diagnoses.length) line(doc, 'Diagnosis', p.diagnoses.join('; '));
      const v = p.vitals ?? {};
      const vit = [['Pulse', v.pulse], ['BP', v.bp], ['SpO2', v.spo2], ['Temp', v.temperatureText], ['Weight', v.weightKg]].filter(([, x]) => x).map(([k, x]) => `${k} ${x}`);
      if (vit.length) line(doc, 'Vitals written', vit.join(', '));
      for (const m of p.medicines) {
        doc.text(`  • ${[m.name, m.strength].filter(Boolean).join(' ')}${m.timesPerDay ? `, ${m.timesPerDay} a day` : ''}${m.durationDays ? ` for ${m.durationDays} days` : ''}${FOOD[m.mealRule] ? `, ${FOOD[m.mealRule]}` : ''}${m.instructions ? `, ${m.instructions}` : ''}   [${STATE[m.status] ?? m.status}]`);
      }
      if (p.testsAdvised.length) line(doc, 'Tests advised', p.testsAdvised.join(', '));
      if (p.advice.length || p.plan) line(doc, 'Advice', [...p.advice, p.plan].filter(Boolean).join('; '));
      if (p.followUp) line(doc, 'Follow-up', p.followUp);
      doc.moveDown(0.5);
    }

    heading(doc, 'Medicines taken now');
    if (!s.medicinesNow.length) doc.text('none');
    for (const m of s.medicinesNow) {
      doc.font('Helvetica-Bold').text([m.name, m.dose].filter(Boolean).join(' '), { continued: true }).font('Helvetica')
        .text(`   ${m.frequency ?? ''}${m.times.length ? ` (${m.times.join(', ')})` : ''}${m.food ? `, ${m.food}` : ''}${m.endsOn ? `, until ${m.endsOn}` : ''}`);
    }
    if (s.adherence) line(doc, 'Doses taken', `${s.adherence.taken} of ${s.adherence.total} (${s.adherence.percent}%)`);

    const act = s.activity;
    if (act && (act.body.weightKg || act.bloodPressure || act.water || act.steps || act.heartRate || act.sleep || act.glucose || act.oxygen || act.nutrition)) {
      heading(doc, 'Body, activity and food');
      if (act.body.weightKg || act.body.heightCm) line(doc, 'Body', [act.body.heightCm && `${act.body.heightCm} cm`, act.body.weightKg && `${act.body.weightKg} kg`, act.body.bmi && `BMI ${act.body.bmi}`, act.body.bloodGroup && `blood group ${act.body.bloodGroup}`].filter(Boolean).join(', '));
      if (act.steps) line(doc, 'Steps', `${act.steps.averagePerDay} a day on average (${act.steps.total} in ${act.steps.daysWithData} days, best day ${act.steps.bestDay})`);
      if (act.heartRate) line(doc, 'Heart rate', `average ${act.heartRate.average}, from ${act.heartRate.lowest} to ${act.heartRate.highest} bpm`);
      if (act.sleep) line(doc, 'Sleep', `about ${act.sleep.averageHours} hours`);
      if (act.glucose) line(doc, 'Blood sugar', `average ${act.glucose.average}, from ${act.glucose.lowest} to ${act.glucose.highest}`);
      if (act.bloodPressure) line(doc, 'Blood pressure', `average ${act.bloodPressure.systolic}/${act.bloodPressure.diastolic} mmHg (${act.bloodPressure.readings} readings)`);
      if (act.water) line(doc, 'Water', `about ${act.water.glassesPerDay} glasses a day`);
      if (act.oxygen) line(doc, 'Oxygen', `average ${act.oxygen.average}%, lowest ${act.oxygen.lowest}%`);
      if (act.nutrition) line(doc, 'Food', `${act.nutrition.meals} meals on ${act.nutrition.daysLogged} days, about ${act.nutrition.averageCaloriesPerDay} kcal a day (protein ${act.nutrition.averageProteinG} g, carbs ${act.nutrition.averageCarbsG} g, fat ${act.nutrition.averageFatG} g)`);
    }

    heading(doc, 'Conditions');
    doc.text(s.conditions.active.length ? s.conditions.active.map((c) => `${c.name}${c.since ? ` (since ${c.since})` : ''}`).join('\n') : 'none saved');

    if (s.labReports.length) {
      heading(doc, 'Lab results');
      for (const r of s.labReports) {
        doc.font('Helvetica-Bold').text(`${r.date}  ${r.title}${r.printedDate && r.printedDate !== r.date ? `  (report dated ${r.printedDate})` : ''}`).font('Helvetica');
        for (const x of r.results) {
          const flag = x.status === 'in_range' || !x.statusLabel ? '' : `   ${x.statusLabel.toUpperCase()}`;
          doc.text(`  ${x.name}: ${x.value ?? 'no value'} ${x.unit ?? ''}${x.target ? `   (${x.target})` : ''}${x.previous ? `   before: ${x.previous}` : ''}${flag}`);
        }
        doc.moveDown(0.3);
      }
    }
    footer(doc, `Made ${s.generatedAt.slice(0, 10)} with FitSure. Values were read from the papers the patient uploaded. They are not a diagnosis and should be checked by a doctor.`);
  });
}
