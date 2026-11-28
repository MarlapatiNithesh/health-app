import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { enabledMetrics } from '../../utils/healthAccess';
import { TEXT_SIZES, applyTextSize, getTextSize } from '../../utils/textSize';
import {
  BigButton, Card, Empty, ErrorBox, LabeledInput, Loading, Page, SectionTitle, Segmented, Sheet, Title, useLoad, useToast,
} from '../ui/senior';

const ROLE_WORDS = { doctor: 'Doctor', caregiver: 'Family or carer', other: 'Other' };
const METRIC_WORDS = { steps: 'Steps', heart_rate: 'Heart rate', distance: 'Distance' };

function AddContactSheet({ open, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState('caregiver');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Please type their name.');
    if (!phone.trim() && !email.trim()) return setError('Please add a phone number or an email so we can reach them.');
    setSaving(true);
    try {
      await api.createContact({
        name: name.trim(), role, ...(phone.trim() ? { phone: phone.trim() } : {}), ...(email.trim() ? { email: email.trim() } : {}),
      });
      setName(''); setPhone(''); setEmail('');
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not save. Please check the details and try again.');
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Sheet open={open} title="Add a person" onClose={onClose}>
      <div className="space-y-4">
        <LabeledInput label="Name" value={name} onChange={setName} />
        <Segmented value={role} onChange={setRole} options={[{ value: 'caregiver', label: 'Family or carer' }, { value: 'doctor', label: 'Doctor' }]} />
        <LabeledInput label="Phone number" value={phone} onChange={setPhone} type="tel" inputMode="tel" />
        <LabeledInput label="Email" hint="Emergency messages are sent to this email." value={email} onChange={setEmail} type="email" />
        <ErrorBox message={error} />
        <BigButton disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</BigButton>
      </div>
    </Sheet>
  );
}

function PeopleSection({ toast }) {
  const { data, error, loading, reload } = useLoad(() => api.listContacts());
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState(null);

  const remove = async (id) => {
    try {
      await api.deleteContact(id);
      toast('Removed.');
      setConfirmId(null);
      await reload();
    } catch (err) {
      toast(err.message || 'Could not remove.');
    }
  };

  return (
    <section className="space-y-3">
      <SectionTitle>My doctors and family</SectionTitle>
      <p className="text-lg text-slate-700">These people are told when you press the Help button.</p>
      {loading && !data ? <Loading /> : error && !data ? <ErrorBox message={error} onRetry={reload} /> : (
        data.items.length === 0 ? <Empty icon="group" title="Nobody added yet" text="Add a family member or your doctor." /> : data.items.map((c) => (
          <Card key={c.id}>
            <p className="text-2xl font-extrabold">{c.name}</p>
            <p className="text-lg text-slate-700">{ROLE_WORDS[c.role] ?? c.role}{c.specialty ? ` · ${c.specialty}` : ''}</p>
            <div className="mt-3 grid gap-2">
              {c.phone && <a href={`tel:${c.phone}`} className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border-2 border-slate-400 text-lg font-bold"><span className="material-symbols-outlined" aria-hidden="true">call</span>Call {c.phone}</a>}
              {confirmId === c.id ? (
                <div className="grid grid-cols-2 gap-2">
                  <BigButton variant="secondary" onClick={() => setConfirmId(null)}>Keep</BigButton>
                  <BigButton variant="danger" onClick={() => remove(c.id)}>Remove</BigButton>
                </div>
              ) : <button type="button" onClick={() => setConfirmId(c.id)} className="min-h-[48px] text-lg font-semibold text-red-800 underline">Remove this person</button>}
            </div>
          </Card>
        ))
      )}
      <BigButton variant="secondary" icon="person_add" onClick={() => setAdding(true)}>Add a person</BigButton>
      <AddContactSheet open={adding} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); toast('Saved.'); reload(); }} />
    </section>
  );
}

function MedicalIdSection() {
  const { data, error, loading, reload } = useLoad(() => api.getEmergency());
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  const id = data.medicalId;
  const rows = [
    ['Blood group', id.patient.bloodGroup],
    ['Health conditions', id.conditions.join(', ')],
    ['Medicines', id.medications.join(', ')],
    ['Allergies', id.allergies.length ? id.allergies.join(', ') : 'None recorded'],
  ];
  return (
    <section className="space-y-3">
      <SectionTitle>My medical ID</SectionTitle>
      <p className="text-lg text-slate-700">This is what helpers see if you press Help.</p>
      <Card>
        <dl className="space-y-3">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="text-base font-semibold text-slate-700">{k}</dt>
              <dd className="text-xl font-bold">{v || 'Not added yet'}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}

export function MoreScreen({ openLogoutModal, onOpenScreen }) {
  const { member, nativeTelemetry } = useAuth();
  const identity = useLoad(() => api.getIdentity());
  const devices = useLoad(() => api.listDevices());
  const [size, setSize] = useState(getTextSize);
  const [toast, toastNode] = useToast();
  const sharing = enabledMetrics(nativeTelemetry);
  const me = identity.data?.identity;

  return (
    <Page>
      <Title>More</Title>

      <Card>
        <p className="text-[28px] font-extrabold">{me?.name || member?.fullName || 'My account'}</p>
        {me && (
          <p className="mt-1 text-xl text-slate-800">
            {[me.age != null ? `${me.age} years old` : null, me.bloodGroup ? `Blood group ${me.bloodGroup}` : null].filter(Boolean).join(' · ')}
          </p>
        )}
        {member?.email && <p className="text-lg text-slate-700">{member.email}</p>}
      </Card>

      <section className="space-y-3">
        <SectionTitle>Text size</SectionTitle>
        <Segmented value={size} onChange={(v) => { setSize(v); applyTextSize(v); }} options={TEXT_SIZES.map((s) => ({ value: s.value, label: s.label }))} />
        <p className="text-lg text-slate-700">Choose the size that is easiest for you to read.</p>
      </section>

      <section className="space-y-3">
        <SectionTitle>Safety</SectionTitle>
        <BigButton variant="secondary" icon="shield_person" onClick={() => onOpenScreen?.('guardians')}>My guardians and safety alerts</BigButton>
        <BigButton variant="secondary" icon="smart_toy" onClick={() => onOpenScreen?.('medibot')}>Ask MediBot a question</BigButton>
        <BigButton variant="secondary" icon="restaurant" onClick={() => onOpenScreen?.('meals')}>Meals and water</BigButton>
      </section>

      <PeopleSection toast={toast} />
      <MedicalIdSection />

      <section className="space-y-3">
        <SectionTitle>Health data from my phone</SectionTitle>
        <Card>
          {sharing.length === 0 ? (
            <p className="text-lg text-slate-800">Not shared yet. Turn on steps, heart rate and distance in your phone's Health settings.</p>
          ) : (
            <p className="text-lg text-slate-800">Sharing: <strong>{sharing.map((m) => METRIC_WORDS[m] ?? m).join(', ')}</strong></p>
          )}
          <BigButton className="mt-3" variant="secondary" icon="settings" onClick={() => onOpenScreen?.('health_access')}>Change what I share</BigButton>
        </Card>
        {devices.data?.items?.length > 0 && (
          <Card>
            <p className="mb-2 text-xl font-bold">My watch and devices</p>
            <ul className="space-y-2">
              {devices.data.items.map((d) => (
                <li key={d.id} className="text-lg text-slate-800">{d.model || d.provider} — {d.status === 'connected' || d.status === 'syncing' ? 'connected' : 'not connected'}</li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle>My account</SectionTitle>
        <BigButton variant="dark" icon="logout" onClick={openLogoutModal}>Sign out</BigButton>
      </section>
      {toastNode}
    </Page>
  );
}
