import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, LabeledInput, Loading, Page, SectionTitle, Sheet, StatusBadge, SubHeader, useLoad, useToast,
} from '../ui/senior';

function AddGuardianSheet({ open, onClose, guardianIds, onAdded }) {
  const contacts = useLoad(() => api.listContacts());
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const add = async (payload) => {
    setError('');
    setSaving(true);
    try {
      await api.addGuardian({ accessLevel: 'standard', alertChannels: ['email'], ...payload });
      setName(''); setEmail(''); setRelationship('');
      onAdded();
    } catch (err) {
      setError(err.message || 'Could not add this person. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const candidates = (contacts.data?.items ?? []).filter((c) => !guardianIds.includes(c.id) && c.email);
  const addNew = () => {
    if (!name.trim()) return setError('Please type their name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setError('Please type a correct email address. Alerts are sent by email.');
    return add({ name: name.trim(), email: email.trim(), ...(relationship.trim() ? { relationship: relationship.trim() } : {}) });
  };

  return (
    <Sheet open={open} title="Add a guardian" onClose={onClose}>
      <div className="space-y-5">
        {candidates.length > 0 && (
          <section className="space-y-2">
            <p className="text-xl font-bold">Choose someone you already added</p>
            {candidates.map((c) => (
              <button key={c.id} type="button" disabled={saving} onClick={() => add({ contactId: c.id })}
                className="w-full rounded-2xl border-2 border-slate-400 p-4 text-left">
                <span className="block text-xl font-bold">{c.name}</span>
                <span className="block text-lg text-slate-700">{c.email}</span>
              </button>
            ))}
          </section>
        )}
        <section className="space-y-3">
          <p className="text-xl font-bold">Or add a new person</p>
          <LabeledInput label="Name" value={name} onChange={setName} />
          <LabeledInput label="Email" hint="They will be told by email." value={email} onChange={setEmail} type="email" />
          <LabeledInput label="How are they related to you? (optional)" value={relationship} onChange={setRelationship} placeholder="For example: daughter" />
          <ErrorBox message={error} />
          <BigButton disabled={saving} onClick={addNew}>{saving ? 'Saving…' : 'Add this guardian'}</BigButton>
        </section>
      </div>
    </Sheet>
  );
}

export function GuardiansScreen({ onBack }) {
  const guardians = useLoad(() => api.getGuardians());
  const status = useLoad(() => api.getGuardianStatus());
  const alerts = useLoad(() => api.getGuardianAlerts());
  const [adding, setAdding] = useState(false);
  const [confirmId, setConfirmId] = useState(null);
  const [toast, toastNode] = useToast();

  const reloadAll = () => { guardians.reload(); status.reload(); alerts.reload(); };

  const remove = async (id) => {
    try {
      await api.removeGuardian(id);
      toast('Guardian removed.');
      setConfirmId(null);
      reloadAll();
    } catch (err) {
      toast(err.message || 'Could not remove.');
    }
  };

  const toggle = async (trigger) => {
    try {
      await api.setGuardianTriggers({ [trigger.key]: { enabled: !trigger.enabled } });
      toast(trigger.enabled ? 'Switched off.' : 'Switched on.');
      guardians.reload();
    } catch (err) {
      toast(err.message || 'Could not change that.');
    }
  };

  const g = guardians.data;
  return (
    <Page>
      <SubHeader title="My guardians" sub="People who are told if something looks wrong." onBack={onBack} />

      {status.data && (
        <Card className={status.data.ok ? 'border-[#65a30d] bg-[#f7fee7]' : 'border-amber-400 bg-amber-50'}>
          {status.data.ok ? (
            <>
              <p className="text-2xl font-extrabold">All is well</p>
              <p className="text-lg text-slate-800">Nothing needs your guardians right now.</p>
            </>
          ) : (
            <>
              <p className="text-2xl font-extrabold">Please take a look</p>
              <ul className="mt-2 space-y-2">
                {status.data.breached.map((b) => (
                  <li key={b.key} className="text-lg text-slate-900"><strong>{b.plainTitle}.</strong> {b.detail}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <section className="space-y-3">
        <SectionTitle>Who is told</SectionTitle>
        {guardians.loading && !g ? <Loading /> : guardians.error && !g ? <ErrorBox message={guardians.error} onRetry={guardians.reload} /> : (
          <>
            {g.guardians.length === 0 ? (
              <Empty icon="shield_person" title="No guardians yet" text="Add a family member or friend. They get an email if one of your safety checks is triggered." />
            ) : g.guardians.map((p) => (
              <Card key={p.id}>
                <p className="text-2xl font-extrabold">{p.name}</p>
                <p className="text-lg text-slate-700">{[p.relationship, p.email].filter(Boolean).join(' · ')}</p>
                {confirmId === p.id ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <BigButton variant="secondary" onClick={() => setConfirmId(null)}>Keep</BigButton>
                    <BigButton variant="danger" onClick={() => remove(p.id)}>Remove</BigButton>
                  </div>
                ) : <button type="button" onClick={() => setConfirmId(p.id)} className="mt-2 min-h-[44px] text-lg font-semibold text-red-800 underline">Remove this guardian</button>}
              </Card>
            ))}
            {g.slots.used < g.slots.max
              ? <BigButton icon="person_add" onClick={() => setAdding(true)}>Add a guardian</BigButton>
              : <p className="text-lg text-slate-700">You have added the most guardians allowed ({g.slots.max}).</p>}
          </>
        )}
      </section>

      {g && (
        <section className="space-y-3">
          <SectionTitle>When are they told?</SectionTitle>
          {g.triggers.map((t) => (
            <Card key={t.key}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-2xl font-bold">{t.plainTitle}</p>
                  <p className="text-lg text-slate-800">{t.plainText}</p>
                </div>
                <StatusBadge level={t.enabled ? 'good' : 'skipped'}>{t.enabled ? 'On' : 'Off'}</StatusBadge>
              </div>
              <BigButton className="mt-3" variant="secondary" onClick={() => toggle(t)}>{t.enabled ? 'Switch off' : 'Switch on'}</BigButton>
            </Card>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <SectionTitle>Messages that were sent</SectionTitle>
        {alerts.loading && !alerts.data ? <Loading /> : alerts.error && !alerts.data ? <ErrorBox message={alerts.error} onRetry={alerts.reload} /> : (
          alerts.data.items.length === 0 ? (
            <Empty icon="mark_email_read" title="Nothing sent yet" text="If a guardian is ever told about you, it will be listed here with the day and time." />
          ) : alerts.data.items.map((a) => (
            <Card key={a.id}>
              <p className="text-lg font-semibold text-slate-700">{a.day}, {a.time}</p>
              <p className="text-2xl font-bold">{a.title}</p>
              {a.detail && <p className="text-lg text-slate-800">{a.detail}</p>}
              <ul className="mt-2 space-y-1">
                {a.told.map((t, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-lg">
                    <span className="font-semibold">{t.name}</span>
                    <StatusBadge level={t.delivered ? 'good' : 'watch'}>{t.label}</StatusBadge>
                  </li>
                ))}
              </ul>
            </Card>
          ))
        )}
      </section>

      <AddGuardianSheet open={adding} onClose={() => setAdding(false)} guardianIds={(g?.guardians ?? []).map((x) => x.id)} onAdded={() => { setAdding(false); toast('Guardian added.'); reloadAll(); }} />
      {toastNode}
    </Page>
  );
}
