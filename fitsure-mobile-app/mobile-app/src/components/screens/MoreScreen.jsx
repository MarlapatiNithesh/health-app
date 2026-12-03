import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { useDialog } from '../common/AppDialog';
import { pickMedia } from '../../native/nativeMedia';
import { voiceAlertService, VOICE_SETTINGS_EVENT } from '../../services/voiceAlertService';

const bmiNote = (b) => (b == null ? '' : b < 18.5 ? 'Below healthy range' : b < 25 ? 'Healthy range' : b < 30 ? 'Above healthy range' : 'Well above healthy range');
const initials = (n) => String(n || 'F').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const GENDERS = [['male', 'Male'], ['female', 'Female'], ['other', 'Other']];
const BLOODS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const chip = (on) => `rounded-xl border px-2 py-2 text-xs font-bold cursor-pointer ${on ? 'border-[#97E432] bg-lime-50 text-neutral-900' : 'border-neutral-200 bg-white text-neutral-600'}`;
const card = 'bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100';
const input = 'w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs font-semibold text-neutral-900 outline-none focus:border-[#97E432]';

// More: my profile (photo, body), my doctors, my watch, my caregiver, my summary and sign out. Everything is the member's own saved data.
export function MoreScreen({ openPdfModal, openLogoutModal, onOpenScreen }) {
  const { member, updateMemberProfile, setMemberAvatar } = useAuth();
  const { confirm, notify } = useDialog();
  const { data, loading, reload } = useLiveData(async () => {
    const [hub, devices, guardians, watchingRes] = await Promise.all([
      api.getIdentityHub().catch(() => null),
      api.getDevices().catch(() => null),
      api.getGuardians().catch(() => null),
      api.getGuardedPatients().catch(() => null),
    ]);
    return { hub, devices: devices?.items ?? [], guardians, watching: watchingRes?.patients ?? [] };
  }, [], { cacheKey: 'more_identity_hub' });

  const [busy, setBusy] = useState('');
  const [photoMenu, setPhotoMenu] = useState(false);
  const [body, setBody] = useState(null); // { gender, bloodGroup, dob, heightCm, weightKg } while editing
  const [allergy, setAllergy] = useState(null); // text while adding
  const [adding, setAdding] = useState(false);
  const [g, setG] = useState({ name: '', relationship: '', email: '', phone: '' });
  const [verifyCode, setVerifyCode] = useState('');
  const [verifySent, setVerifySent] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const avatarSrc = typeof member?.avatarUrl === 'string'
    ? member.avatarUrl.replace(/^\/v1(?=\/shared\/)/, '')
    : '';
  const [avatarBroken, setAvatarBroken] = useState(false);
  useEffect(() => { setAvatarBroken(false); }, [avatarSrc]);
  const [voiceSettings, setVoiceSettings] = useState(() => voiceAlertService.getSettings());

  useEffect(() => {
    const sync = (e) => setVoiceSettings(e?.detail || voiceAlertService.getSettings());
    window.addEventListener(VOICE_SETTINGS_EVENT, sync);
    window.addEventListener('fitsure:voice-settings', sync);
    return () => {
      window.removeEventListener(VOICE_SETTINGS_EVENT, sync);
      window.removeEventListener('fitsure:voice-settings', sync);
    };
  }, []);

  const updateVoiceSetting = (patch) => {
    const next = voiceAlertService.saveSettings(patch);
    setVoiceSettings(next);
  };

  const triggerTestPushAndVoice = () => {
    const isHi = voiceSettings.language === 'hi';
    const testNotif = {
      id: `test-push-${Date.now()}`,
      category: 'medication_reminder',
      priority: 'high',
      title: isHi ? 'Metformin 500mg लेने का समय' : 'Time for Metformin 500mg',
      body: isHi ? 'नाश्ते के बाद पानी के साथ 1 गोली लें' : 'Take 1 tablet after breakfast with water',
      actionLabel: isHi ? 'दवाई ले ली' : 'Mark as taken',
      createdAt: new Date().toISOString(),
    };
    window.dispatchEvent(new CustomEvent('newLiveNotification', { detail: testNotif }));
    window.dispatchEvent(new CustomEvent('fitsure:trigger-voice-alert', { detail: testNotif }));
  };

  const hub = data?.hub;
  const id = hub?.identity;
  const devices = data?.devices ?? [];
  const allergies = hub?.cards?.allergyAlert?.items ?? [];
  const doctors = hub?.cards?.careTeam?.doctors ?? [];
  const guardians = data?.guardians?.guardians ?? [];
  const watchingPatients = data?.watching ?? [];
  const lowOn = (data?.guardians?.triggers ?? []).find((t) => t.key === 'low_medicine')?.enabled ?? true;
  const name = id?.name || member?.fullName || 'Your profile';

  const choosePhoto = async (kind) => {
    setPhotoMenu(false);
    let file;
    try { file = await pickMedia(kind); } catch (err) {
      notify({ title: 'Could not open it', message: err.code === 'denied' ? 'Please allow the camera for FitSure in your phone settings.' : (err.message || 'Please try again.') });
      return;
    }
    if (!file) return;
    setBusy('photo');
    try {
      const r = await api.uploadAvatar(file);
      if (r?.avatarUrl) setMemberAvatar(r.avatarUrl);
      reload?.();
    } catch (err) {
      notify({ title: 'Photo not saved', message: err.message || 'Please try again.' });
    } finally { setBusy(''); }
  };

  const saveBody = async () => {
    const h = Number(body.heightCm); const w = Number(body.weightKg);
    if (!(h >= 50 && h <= 260) || !(w >= 10 && w <= 400)) { notify({ title: 'Check the numbers', message: 'Height is in cm (for example 170) and weight in kg (for example 68).' }); return; }
    if (body.dob && (Number.isNaN(Date.parse(body.dob)) || new Date(body.dob) > new Date())) { notify({ title: 'Check the birth date', message: 'Choose a date in the past.' }); return; }
    setBusy('body');
    try {
      await updateMemberProfile({ heightCm: h, weightKg: w, ...(body.gender ? { gender: body.gender } : {}), ...(body.bloodGroup ? { bloodGroup: body.bloodGroup } : {}), ...(body.dob ? { dob: body.dob } : {}) });
      setBody(null); reload?.();
    } catch (err) {
      notify({ title: 'Not saved', message: err.message || 'Please try again.' });
    } finally { setBusy(''); }
  };

  const saveAllergy = async () => {
    const substance = (allergy || '').trim();
    if (!substance) { setAllergy(null); return; }
    setBusy('allergy');
    try { await api.recordAllergy(member.id, { substance }); setAllergy(null); reload?.(); } catch (err) {
      notify({ title: 'Allergy not saved', message: err.message || 'Please try again.' });
    } finally { setBusy(''); }
  };

  const addCaregiver = async () => {
    const cleanEmail = g.email.trim();
    const cleanPhone = g.phone.trim();
    if (!g.name.trim() || (!cleanEmail && !cleanPhone)) {
      notify({ title: 'Add name & phone or email', message: 'Enter at least a mobile number or email address for alerts & linking.' });
      return;
    }
    if (cleanEmail && !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      notify({ title: 'Invalid email', message: 'Check the email format or leave it blank if using phone.' });
      return;
    }
    setBusy('guardian');
    try {
      const res = await api.addGuardian({
        name: g.name.trim(),
        ...(cleanEmail ? { email: cleanEmail } : {}),
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        ...(g.relationship.trim() ? { relationship: g.relationship.trim() } : {}),
        accessLevel: 'clinical',
        alertChannels: ['email', 'push'],
      });
      setG({ name: '', relationship: '', email: '', phone: '' }); setAdding(false); reload?.();
      const who = g.name.trim();
      notify({ title: `${who} added`, message: res?.invite?.hasAccount
        ? `${who} already uses FitSure, so this is linked to their Guardian Mode account.`
        : `${who} is saved. Ask them to sign up on FitSure as a Guardian with that phone or email.` });
    } catch (err) {
      notify({ title: 'Caregiver not saved', message: err.message || 'Please try again.' });
    } finally { setBusy(''); }
  };

  const removeCaregiver = async (c) => {
    const yes = await confirm({ title: `Remove ${c.name}?`, message: 'They will no longer get alerts about you.', confirmLabel: 'Yes, remove', cancelLabel: 'Keep', danger: true });
    if (!yes) return;
    try { await api.removeGuardian(c.id); reload?.(); } catch (err) { notify({ title: 'Not removed', message: err.message || 'Please try again.' }); }
  };

  const toggleLow = async () => { try { await api.setGuardianTriggers({ low_medicine: { enabled: !lowOn } }); reload?.(); } catch { /* stays as it was */ } };

  const missing = !loading && hub && (!id?.bloodGroup || !id?.heightCm || !id?.weightKg || !id?.age);
  const openBody = () => setBody({ gender: member?.gender || '', bloodGroup: id?.bloodGroup || '', dob: id?.dob ? String(id.dob).slice(0, 10) : '', heightCm: id?.heightCm ?? '', weightKg: id?.weightKg ?? '' });
  const facts = [
    ['Age', id?.age != null ? `${id.age} yrs` : '—'],
    ['Blood', id?.bloodGroup || '—'],
    ['Height', id?.heightCm ? `${Math.round(id.heightCm)} cm` : '—'],
    ['Weight', id?.weightKg ? `${Math.round(id.weightKg * 10) / 10} kg` : '—'],
  ];

  return (
    <div className="p-4 space-y-3 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {/* Profile */}
      <div className={`${card} space-y-3`}>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => setPhotoMenu((v) => !v)} className="relative shrink-0 cursor-pointer" aria-label="Change photo">
            {avatarSrc && !avatarBroken ? (
              <img alt="Profile" src={avatarSrc} onError={() => setAvatarBroken(true)} className="w-16 h-16 rounded-full object-cover border-2 border-[#97E432]" />
            ) : (
              <span className="w-16 h-16 rounded-full bg-[#97E432] text-neutral-950 font-black text-lg flex items-center justify-center">{initials(name)}</span>
            )}
            <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-neutral-900 text-white flex items-center justify-center border-2 border-white">
              <span className="material-symbols-outlined text-[13px]">{busy === 'photo' ? 'progress_activity' : 'photo_camera'}</span>
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold text-neutral-900 truncate">{name}</h3>
            <p className="text-[10px] text-neutral-500">{id?.memberCode ? `Member ${id.memberCode}` : loading ? 'Loading…' : ''}</p>
            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
              <p className="text-[10px] text-neutral-500 truncate">{member?.email || ''}</p>
              {member?.email && (
                member?.emailVerified ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold">Verified</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy === 'verify-email'}
                    onClick={async () => {
                      setBusy('verify-email');
                      setVerifyError('');
                      try {
                        const r = await api.sendMyVerificationCode();
                        if (r?.alreadyVerified) {
                          updateMemberProfile({ emailVerified: true });
                          reload?.();
                          notify({ title: 'Already verified', message: 'Your email is already verified.' });
                          return;
                        }
                        if (r?.sent) {
                          setVerifySent(true);
                          notify({ title: 'Code sent', message: `We emailed a 6-digit verification code to ${member.email}. Enter it below.` });
                        } else {
                          const msg = r?.message || 'Could not deliver verification email. Check BREVO_SMTP_USER / BREVO_API_KEY in .env.';
                          setVerifyError(msg);
                          notify({ title: 'Email not sent', message: msg });
                        }
                      } catch (err) {
                        const msg = err.message || 'Please try again.';
                        setVerifyError(msg);
                        notify({ title: 'Could not send', message: msg });
                      } finally {
                        setBusy('');
                      }
                    }}
                    className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[9px] font-bold cursor-pointer hover:bg-limeSoft transition"
                  >
                    {busy === 'verify-email' ? 'Sending…' : 'Verify email'}
                  </button>
                )
              )}
            </div>
            {verifyError && !member?.emailVerified && (
              <div className="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[10px] text-amber-900 leading-snug">
                <span className="font-bold">Email delivery blocked: </span>{verifyError}
              </div>
            )}
            {(verifySent || verifyError) && !member?.emailVerified && (
              <div className="flex items-center gap-1.5 mt-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  className="flex-1 min-w-0 rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-[10px] font-semibold"
                />
                <button
                  type="button"
                  disabled={!verifyCode.trim() || busy === 'confirm-verify'}
                  onClick={async () => {
                    setBusy('confirm-verify');
                    try {
                      await api.verifyEmail(verifyCode.trim());
                      updateMemberProfile({ emailVerified: true });
                      setVerifySent(false);
                      setVerifyError('');
                      setVerifyCode('');
                      reload?.();
                      notify({ title: 'Email verified', message: 'Your email is now verified to receive alerts cleanly.' });
                    } catch (err) {
                      notify({ title: 'Invalid code', message: err.message || 'Please check your verification email link.' });
                    } finally {
                      setBusy('');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#97E432] text-neutral-950 text-[10px] font-bold cursor-pointer"
                >
                  Confirm
                </button>
              </div>
            )}
          </div>
        </div>
        {photoMenu && (
          <div className="flex gap-2">
            <button type="button" onClick={() => choosePhoto('camera')} className="flex-1 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer">Take a photo</button>
            <button type="button" onClick={() => choosePhoto('gallery')} className="flex-1 py-2 rounded-xl bg-neutral-100 text-neutral-800 text-xs font-bold cursor-pointer">From gallery</button>
          </div>
        )}

        <div className="grid grid-cols-4 gap-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="rounded-xl bg-neutral-50 border border-neutral-100 py-1.5 text-center">
              <p className="text-[9px] font-semibold text-neutral-400">{k}</p>
              <p className="text-xs font-bold text-neutral-900">{v}</p>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between rounded-xl bg-lime-50 border border-lime-100 px-3 py-2">
          <div>
            <p className="text-[10px] font-semibold text-neutral-500">Body mass index</p>
            <p className="text-sm font-black text-neutral-900">{id?.bmi ?? '—'} <span className="text-[10px] font-semibold text-neutral-500">{bmiNote(id?.bmi)}</span></p>
          </div>
          {!body && <button type="button" onClick={openBody} className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-bold cursor-pointer">{missing ? 'Add details' : 'Update'}</button>}
        </div>

        {body && (
          <div className="space-y-2.5">
            <div>
              <p className="text-[10px] font-semibold text-neutral-500 mb-1">Gender</p>
              <div className="grid grid-cols-3 gap-1.5">{GENDERS.map(([k, l]) => <button key={k} type="button" onClick={() => setBody({ ...body, gender: k })} className={chip(body.gender === k)}>{l}</button>)}</div>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-neutral-500 mb-1">Blood group</p>
              <div className="grid grid-cols-4 gap-1.5">{BLOODS.map((b) => <button key={b} type="button" onClick={() => setBody({ ...body, bloodGroup: b })} className={chip(body.bloodGroup === b)}>{b}</button>)}</div>
            </div>
            <label className="block text-[10px] font-semibold text-neutral-500">Date of birth
              <input className={input} type="date" max={new Date().toISOString().slice(0, 10)} value={body.dob} onChange={(e) => setBody({ ...body, dob: e.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] font-semibold text-neutral-500">Height (cm)
                <input className={input} inputMode="decimal" value={body.heightCm} onChange={(e) => setBody({ ...body, heightCm: e.target.value })} />
              </label>
              <label className="text-[10px] font-semibold text-neutral-500">Weight (kg)
                <input className={input} inputMode="decimal" value={body.weightKg} onChange={(e) => setBody({ ...body, weightKg: e.target.value })} />
              </label>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setBody(null)} className="flex-1 py-2 rounded-xl bg-neutral-100 text-neutral-700 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="button" disabled={busy === 'body'} onClick={saveBody} className="flex-1 py-2 rounded-xl bg-[#97E432] text-neutral-950 text-xs font-bold cursor-pointer disabled:opacity-50">{busy === 'body' ? 'Saving…' : 'Save'}</button>
            </div>
            <p className="text-[10px] text-neutral-400">Your weight is kept as a history, so you can see how it changes.</p>
          </div>
        )}
      </div>

      {/* Allergies and doctors */}
      <div className={`${card} space-y-2`}>
        <h4 className="text-xs font-bold text-neutral-900">Allergies</h4>
        {allergies.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {allergies.map((a) => <span key={a} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-100">{a}</span>)}
          </div>
        ) : allergy === null && <p className="text-[11px] text-neutral-500">No allergies saved.</p>}
        {allergy === null ? (
          <button type="button" onClick={() => setAllergy('')} className="text-[11px] font-bold text-neutral-700 underline cursor-pointer">+ Add an allergy</button>
        ) : (
          <div className="flex gap-2">
            <input className={input} autoFocus placeholder="For example penicillin" value={allergy} onChange={(e) => setAllergy(e.target.value)} />
            <button type="button" disabled={busy === 'allergy'} onClick={saveAllergy} className="px-3 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50">Save</button>
          </div>
        )}
        <h4 className="text-xs font-bold text-neutral-900 pt-1">My doctors</h4>
        {doctors.length > 0 ? doctors.map((d) => (
          <p key={d.id} className="text-[11px] text-neutral-700 font-semibold">{d.name}{d.specialty ? ` · ${d.specialty}` : ''}</p>
        )) : <p className="text-[11px] text-neutral-500">No doctor yet. Doctors on your uploaded prescriptions appear here.</p>}
      </div>

      {/* Watch */}
      <div className={`${card} space-y-1.5`}>
        <h4 className="text-xs font-bold text-neutral-900">My watch</h4>
        {devices.length > 0 ? devices.map((d, i) => (
          <div key={d.id ?? i} className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-2 min-w-0 text-neutral-800 font-semibold"><span className="material-symbols-outlined text-[16px]">watch</span><span className="truncate">{d.model || d.name || 'Watch'}</span></span>
            <span className="text-[10px] text-neutral-500 shrink-0">{d.status === 'connected' ? 'Connected' : 'Not connected'}</span>
          </div>
        )) : <p className="text-[11px] text-neutral-500">No watch yet. Connect one in Vitals › Device Sync.</p>}
      </div>

      {/* Caregiver */}
      <div className={`${card} space-y-2`}>
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-neutral-900">Caregiver / Guardian</h4>
          {!adding && guardians.length < (data?.guardians?.slots?.max ?? 3) && (
            <button type="button" onClick={() => setAdding(true)} className="px-2.5 py-1 rounded-lg bg-[#97E432] text-neutral-950 text-[11px] font-bold cursor-pointer">+ Add</button>
          )}
        </div>
        {guardians.map((c) => (
          <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-neutral-50 border border-neutral-100 px-3 py-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="text-xs font-bold text-neutral-900 truncate">{c.name}{c.relationship ? ` · ${c.relationship}` : ''}</p>
                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${c.linked ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                  {c.linked ? 'Linked ✓' : 'Waiting for signup'}
                </span>
                {c.email && (
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${c.emailVerified ? 'bg-lime-100 text-emerald-900' : 'bg-neutral-200 text-neutral-600'}`}>
                    {c.emailVerified ? 'Email verified' : 'Email unverified'}
                  </span>
                )}
              </div>
              <p className="text-[10px] text-neutral-500 truncate">{[c.email, c.phone].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" onClick={() => removeCaregiver(c)} aria-label={`Remove ${c.name}`} className="w-7 h-7 rounded-full bg-white border border-neutral-200 text-neutral-500 flex items-center justify-center shrink-0 cursor-pointer"><span className="material-symbols-outlined text-[15px]">close</span></button>
          </div>
        ))}
        {guardians.length === 0 && !adding && <p className="text-[11px] text-neutral-500 leading-snug">Add someone who looks after you. They get an email when a medicine is running low or a dose is missed.</p>}
        {adding && (
          <div className="space-y-2">
            <input className={input} placeholder="Name" value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} />
            <input className={input} placeholder="Relationship (son, wife, nurse…)" value={g.relationship} onChange={(e) => setG({ ...g, relationship: e.target.value })} />
            <input className={input} placeholder="Email (alerts are sent here)" inputMode="email" autoCapitalize="none" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} />
            <input className={input} placeholder="Phone number (optional)" inputMode="tel" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} />
            <div className="flex gap-2">
              <button type="button" onClick={() => setAdding(false)} className="flex-1 py-2 rounded-xl bg-neutral-100 text-neutral-700 text-xs font-bold cursor-pointer">Cancel</button>
              <button type="button" disabled={busy === 'guardian'} onClick={addCaregiver} className="flex-1 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50">{busy === 'guardian' ? 'Saving…' : 'Save caregiver'}</button>
            </div>
          </div>
        )}
        {guardians.length > 0 && (
          <button type="button" onClick={toggleLow} className="w-full flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2 cursor-pointer text-left">
            <span className="text-[11px] font-semibold text-neutral-800">Tell them when my medicine is running low</span>
            <span className={`w-9 h-5 rounded-full p-0.5 transition ${lowOn ? 'bg-[#97E432]' : 'bg-neutral-300'}`}><span className={`block w-4 h-4 rounded-full bg-white transition ${lowOn ? 'translate-x-4' : ''}`} /></span>
          </button>
        )}
        {typeof onOpenScreen === 'function' && (
          <button
            type="button"
            onClick={() => onOpenScreen('guardian_setup')}
            className="w-full py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-neutral-800 font-bold text-xs flex items-center justify-between px-3 hover:bg-neutral-100 transition cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-emerald-700">shield_person</span>
              <span>CloseOne Guardian Rules &amp; Delivery Address</span>
            </span>
            <span className="material-symbols-outlined text-[16px] text-neutral-400">chevron_right</span>
          </button>
        )}
      </div>

      {/* People I Guard (dual Patient + Guardian support) */}
      {watchingPatients.length > 0 && (
        <div className={`${card} space-y-2 border-emerald-200 bg-limeSoft/40`}>
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-xs font-bold text-neutral-900">People You Guard</h4>
              <p className="text-[10px] text-neutral-600">Switch to Guardian Mode anytime without losing your own profile</p>
            </div>
            {typeof onOpenScreen === 'function' && (
              <button
                type="button"
                onClick={() => onOpenScreen('guardian_dashboard')}
                className="px-3 py-1.5 rounded-xl bg-[#1b3306] text-[#cbf492] text-[11px] font-bold cursor-pointer shrink-0"
              >
                Open Guardian Mode
              </button>
            )}
          </div>
          {watchingPatients.map((p) => (
            <div key={p.patientId} className="rounded-xl bg-white border border-emerald-100 px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-neutral-900 truncate">{p.patientName}</p>
                <p className="text-[10px] text-neutral-500 truncate">{p.relationship || 'Guardian link active'}</p>
              </div>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">Linked ✓</span>
            </div>
          ))}
        </div>
      )}

      {/* Voice & Push Notification Settings */}
      <div className={`${card} space-y-2.5`}>
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-xs font-bold text-neutral-900">Voice &amp; Push Notifications</h4>
            <p className="text-[10px] text-neutral-500">Spoken medicine alerts on homepage &amp; voice replies</p>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-limeSoft text-emerald-900">
            {voiceSettings.language === 'hi' ? 'हिंदी' : 'English'}
          </span>
        </div>

        {/* Language Selector: English / Hindi */}
        <div>
          <p className="text-[10px] font-semibold text-neutral-500 mb-1">Voice Language</p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => updateVoiceSetting({ language: 'en' })}
              className={chip(voiceSettings.language === 'en')}
            >
              English (India)
            </button>
            <button
              type="button"
              onClick={() => updateVoiceSetting({ language: 'hi' })}
              className={chip(voiceSettings.language === 'hi')}
            >
              हिंदी (Hindi)
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => updateVoiceSetting({ enabled: !voiceSettings.enabled })}
          className="w-full flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2 cursor-pointer text-left"
        >
          <div>
            <span className="text-[11px] font-semibold text-neutral-800 block">Spoken voice notifications</span>
            <span className="text-[10px] text-neutral-400">Chime + voice instructions when alerts arrive</span>
          </div>
          <span className={`w-9 h-5 rounded-full p-0.5 transition shrink-0 ${voiceSettings.enabled ? 'bg-[#97E432]' : 'bg-neutral-300'}`}>
            <span className={`block w-4 h-4 rounded-full bg-white transition ${voiceSettings.enabled ? 'translate-x-4' : ''}`} />
          </span>
        </button>

        <button
          type="button"
          onClick={() => updateVoiceSetting({ autoPlayOnPush: !voiceSettings.autoPlayOnPush })}
          className="w-full flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2 cursor-pointer text-left"
        >
          <div>
            <span className="text-[11px] font-semibold text-neutral-800 block">Auto-pop on homepage</span>
            <span className="text-[10px] text-neutral-400">Pop live banner &amp; voice prompt automatically</span>
          </div>
          <span className={`w-9 h-5 rounded-full p-0.5 transition shrink-0 ${voiceSettings.autoPlayOnPush ? 'bg-[#97E432]' : 'bg-neutral-300'}`}>
            <span className={`block w-4 h-4 rounded-full bg-white transition ${voiceSettings.autoPlayOnPush ? 'translate-x-4' : ''}`} />
          </span>
        </button>

        <button
          type="button"
          onClick={() => updateVoiceSetting({ autoListen: !voiceSettings.autoListen })}
          className="w-full flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2 cursor-pointer text-left"
        >
          <div>
            <span className="text-[11px] font-semibold text-neutral-800 block">Auto-listen for reply (8s)</span>
            <span className="text-[10px] text-neutral-400">Say &ldquo;Taken&rdquo; / &ldquo;ले लिया&rdquo; or &ldquo;Snooze&rdquo;</span>
          </div>
          <span className={`w-9 h-5 rounded-full p-0.5 transition shrink-0 ${voiceSettings.autoListen ? 'bg-[#97E432]' : 'bg-neutral-300'}`}>
            <span className={`block w-4 h-4 rounded-full bg-white transition ${voiceSettings.autoListen ? 'translate-x-4' : ''}`} />
          </span>
        </button>

        <button
          type="button"
          onClick={triggerTestPushAndVoice}
          className="w-full py-2 rounded-xl bg-limeSoft border border-limeBright/40 text-emerald-950 font-bold text-xs flex items-center justify-center gap-1.5 hover:bg-lime-100 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">volume_up</span>
          <span>{voiceSettings.language === 'hi' ? 'पुश + आवाज़ अलर्ट टेस्ट करें' : 'Test Push + Voice Notification'}</span>
        </button>

        {typeof onOpenScreen === 'function' && (
          <button
            type="button"
            onClick={() => onOpenScreen('clinical_alarms')}
            className="w-full py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-neutral-800 font-bold text-xs flex items-center justify-between px-3 hover:bg-neutral-100 active:scale-98 transition cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <span className="material-symbols-outlined text-[16px] text-emerald-700">schedule</span>
              <span>Meal, Sleep &amp; 1-Hr Guardian Schedule</span>
            </span>
            <span className="material-symbols-outlined text-[16px] text-neutral-400">chevron_right</span>
          </button>
        )}
      </div>

      <div className="space-y-1.5 pt-1">
        <button onClick={openPdfModal} className="w-full py-2.5 bg-neutral-900 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm active:scale-95 transition cursor-pointer">
          <span className="material-symbols-outlined text-[16px]">description</span><span>My health summary (PDF)</span>
        </button>
        <button onClick={openLogoutModal} className="w-full py-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-rose-100 active:scale-95 transition cursor-pointer">
          <span className="material-symbols-outlined text-[16px]">logout</span><span>Sign out</span>
        </button>
      </div>
    </div>
  );
}
