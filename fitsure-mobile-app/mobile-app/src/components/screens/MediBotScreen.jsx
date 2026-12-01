import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { pickMedia } from '../../native/nativeMedia';

// Dr. MediBot: a calm, simple chat. Your words sit in a soft bubble on the right; the answer is plain text, no box,
// and the next things you may want to ask appear underneath as small buttons. Chats are saved on the server.
const KEY = 'fitsure:medibot-chat';
const START = ['Explain my medicines', 'My sugar is high, what should I do?', 'What should I eat today?', 'I have a headache'];
const FOLLOW_UPS = ['Tell me more', 'What should I do now?', 'Should I see a doctor?'];
const dayName = (iso) => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
const hour = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

// **bold**, "- " lists and paragraphs, nothing else
function Words({ text }) {
  const blocks = String(text ?? '').split(/\n{2,}/);
  return blocks.map((block, i) => {
    const lines = block.split('\n');
    const list = lines.every((l) => /^\s*([-•*]|\d+\.)\s+/.test(l));
    const inline = (t) => t.split(/(\*\*[^*]+\*\*)/g).map((part, j) => (/^\*\*[^*]+\*\*$/.test(part) ? <strong key={j} className="font-bold text-neutral-900">{part.slice(2, -2)}</strong> : part));
    return list ? (
      <ul key={i} className="list-disc pl-4 space-y-0.5">{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-•*]|\d+\.)\s+/, ''))}</li>)}</ul>
    ) : (
      <p key={i}>{lines.map((l, j) => <React.Fragment key={j}>{j > 0 && <br />}{inline(l)}</React.Fragment>)}</p>
    );
  });
}

function parseClinicalConsultationMessage(text) {
  if (!text) return { introText: '', sections: {} };

  let raw = text
    .replace(/###\s*Follow-up & Feedback Questions:[\s\S]*$/i, '')
    .replace(/^🎯\s*Primary Focus:.*$/im, '')
    .replace(/Was this consultation helpful for you\?[\s\S]*$/i, '')
    .replace(/Is there anything else concerning you[\s\S]*$/i, '')
    .trim();

  const sections = {};

  const impressionMatch = raw.match(/###\s*🩺?\s*Clinical Impression & Differential Considerations([\s\S]*?)(?=###|$)/i);
  if (impressionMatch) {
    sections.clinicalImpression = impressionMatch[1].trim();
    raw = raw.replace(impressionMatch[0], '');
  }

  const careMatch = raw.match(/###\s*🩹?\s*Practical At-Home Care & Supportive Relief([\s\S]*?)(?=###|$)/i);
  if (careMatch) {
    sections.atHomeCare = careMatch[1].trim();
    raw = raw.replace(careMatch[0], '');
  }

  const redFlagMatch = raw.match(/###\s*⚠️?\s*Red Flag Warning Signs[^\n]*([\s\S]*?)(?=###|$)/i);
  if (redFlagMatch) {
    sections.redFlags = redFlagMatch[1].trim();
    raw = raw.replace(redFlagMatch[0], '');
  }

  const nextStepsMatch = raw.match(/###\s*📋?\s*Recommended Next Clinical Steps([\s\S]*?)(?=###|$)/i);
  if (nextStepsMatch) {
    sections.nextSteps = nextStepsMatch[1].trim();
    raw = raw.replace(nextStepsMatch[0], '');
  }

  const medMatch = raw.match(/###\s*💊?\s*(?:Validated Medication|Approved Over-The-Counter|Medication Guidance)[\s\S]*?(?=###|$)/i);
  if (medMatch) {
    sections.medicationGuidance = medMatch[0].replace(/###\s*💊?[^\n]*\n?/, '').trim();
    raw = raw.replace(medMatch[0], '');
  }

  const dossierMatch = raw.match(/###\s*👨‍⚕️?\s*(?:Physician Clinical Dossier|Physician Dossier)[\s\S]*?(?=###|$)/i);
  if (dossierMatch) {
    sections.physicianDossier = dossierMatch[0].replace(/###\s*👨‍⚕️?[^\n]*\n?/, '').trim();
    raw = raw.replace(dossierMatch[0], '');
  }

  const introText = raw
    .replace(/^###.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { introText, sections };
}

function CollapsibleCard({
  title,
  icon,
  badgeText,
  badgeBg = 'bg-slate-200',
  badgeTextCol = 'text-slate-900',
  borderCol = 'border-slate-200',
  headerBg = 'bg-slate-50',
  defaultOpen = false,
  children,
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className={`rounded-2xl border ${borderCol} overflow-hidden shadow-xs transition-all duration-200 my-1.5`}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`w-full flex items-center justify-between p-3 ${headerBg} text-left transition hover:brightness-95 cursor-pointer select-none`}
      >
        <span className="text-xs font-bold flex items-center gap-2 text-neutral-900">
          <span className="material-symbols-outlined text-[18px] text-neutral-700">{icon}</span>
          <span>{title}</span>
        </span>
        <div className="flex items-center gap-1.5">
          {badgeText && (
            <span className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold ${badgeBg} ${badgeTextCol}`}>
              {badgeText}
            </span>
          )}
          <span
            className="material-symbols-outlined text-[18px] text-neutral-500 transition-transform duration-200"
            style={{ transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
          >
            expand_more
          </span>
        </div>
      </button>
      {isOpen && <div className="p-3 pt-2 text-xs text-neutral-800 leading-relaxed bg-white border-t border-slate-100">{children}</div>}
    </div>
  );
}

export function MediBotScreen({ openSosModal }) {
  const [encounterId, setEncounterId] = useState(() => { try { return localStorage.getItem(KEY) || null; } catch { return null; } });
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState(null);
  const [selectedChips, setSelectedChips] = useState([]);
  const [feedbackByMsg, setFeedbackByMsg] = useState({});
  const [input, setInput] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState(null); // null = closed
  const bottom = useRef(null);

  const remember = (id) => { setEncounterId(id); try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch { /* ignore */ } };
  const toMessages = (enc) => (enc?.messages ?? [])
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      id: m.id,
      role: m.role,
      text: m.content,
      file: m.meta?.attachment?.name ?? null,
      isComplete: Boolean(m.meta?.isComplete || m.meta?.assessmentComplete),
      meta: m.meta || null,
    }));

  const open = async (id) => {
    setHistory(null); setError(''); setQuestion(null); setSelectedChips([]);
    try {
      const enc = await api.getEncounter(id);
      const list = toMessages(enc);
      setMessages(list);
      const lastBot = [...list].reverse().find((m) => m.role === 'assistant');
      if (lastBot && !lastBot.isComplete) {
        setQuestion(lastBot.meta?.interactiveQuestions?.[0] ?? lastBot.meta?.interactiveQuestion ?? null);
      }
      remember(id);
    } catch { remember(null); setMessages([]); }
  };
  useEffect(() => { if (encounterId && messages.length === 0) open(encounterId); /* eslint-disable-next-line */ }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy, question]);

  const newChat = () => { remember(null); setMessages([]); setQuestion(null); setSelectedChips([]); setFile(null); setInput(''); setError(''); setHistory(null); };
  const showHistory = async () => { setHistory([]); try { setHistory((await api.listEncounters())?.encounters ?? []); } catch { setHistory([]); } };
  const push = (m) => setMessages((prev) => [...prev, m]);

  const sendFeedback = async (msgId, rating) => {
    if (!msgId || feedbackByMsg[msgId] === rating) return;
    setFeedbackByMsg((prev) => ({ ...prev, [msgId]: rating }));
    try {
      await api.submitChatFeedback({ messageId: msgId, encounterId, rating });
    } catch { /* non-blocking feedback */ }
  };

  const send = async (custom) => {
    const text = (custom ?? input).trim();
    if ((!text && !file) || busy) return;
    setError(''); setQuestion(null); setSelectedChips([]);
    const sharing = file;
    push({ id: `u-${Date.now()}`, role: 'user', text: text || 'Please explain this file.', file: sharing?.name ?? null });
    setInput(''); setFile(null); setBusy(true); setProgress('');
    try {
      if (sharing) {
        const res = await api.chatAttachment(sharing, text, encounterId);
        if (res?.encounterId) remember(res.encounterId);
        push({ id: res?.messageId ?? `b-${Date.now()}`, role: 'assistant', text: res?.content ?? '' });
      } else {
        await new Promise((resolve) => {
          api.chatTriageStream({
            message: text,
            encounterId,
            onProgress: (m) => setProgress(String(m || '')),
            onComplete: (data) => {
              if (data?.encounterId) remember(data.encounterId);
              push({
                id: data?.messageId ?? `b-${Date.now()}`,
                role: 'assistant',
                text: data?.content ?? data?.message ?? '',
                risk: data?.riskLevel,
                isComplete: Boolean(data?.isComplete),
              });
              setQuestion(data?.interactiveQuestions?.[0] ?? data?.interactiveQuestion ?? null);
              resolve();
            },
            onError: (e) => { setError(e?.message || 'MediBot could not answer. Please try again.'); resolve(); },
          });
        });
      }
    } catch (err) {
      setError(err?.message || 'MediBot could not answer. Please try again.');
    } finally {
      setBusy(false); setProgress('');
    }
  };

  const attach = async () => {
    try { const picked = await pickMedia('file'); if (picked) setFile(picked); } catch (err) { setError(err?.message || 'Could not open the file.'); }
  };

  const last = messages[messages.length - 1];
  const showFollowUps = !busy && !question && last?.role === 'assistant';

  return (
    <div className="flex flex-col select-none text-charcoal bg-appBg px-4 pt-2 pb-24" style={{ height: 'calc(100vh - 128px)', minHeight: 420 }}>
      {/* A quiet title; two small round buttons */}
      <div className="flex items-center justify-between shrink-0 pb-2">
        <h2 className="text-sm font-bold text-neutral-900">Dr. MediBot</h2>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={showHistory} aria-label="Earlier chats" className="w-9 h-9 rounded-full bg-white border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer">
            <span className="material-symbols-outlined text-[18px]">history</span>
          </button>
          <button type="button" onClick={newChat} aria-label="New chat" className="w-9 h-9 rounded-full bg-[#97E432] text-neutral-950 flex items-center justify-center shadow-xs cursor-pointer">
            <span className="material-symbols-outlined text-[20px]">edit_square</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
        {messages.length === 0 && !busy ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-2 pb-6">
            <div className="w-12 h-12 rounded-2xl bg-[#97E432] flex items-center justify-center mb-3"><span className="material-symbols-outlined text-[26px] text-neutral-950">smart_toy</span></div>
            <p className="text-sm font-bold text-neutral-900">How can I help you today?</p>
            <p className="text-[11px] text-neutral-500 mt-1 mb-4 max-w-[260px] leading-snug">Ask about your health or medicines, or share a photo or file.</p>
            <div className="w-full space-y-1.5">
              {START.map((s) => <button key={s} type="button" onClick={() => send(s)} className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-neutral-800 cursor-pointer">{s}</button>)}
            </div>
          </div>
        ) : (
          <div className="space-y-4 pb-2">
            {messages.map((m) => {
              if (m.role === 'user') {
                return (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[82%] rounded-2xl rounded-br-md bg-neutral-200/70 px-3.5 py-2 text-xs text-neutral-900 leading-relaxed">
                      {m.file && <p className="text-[10px] font-bold text-neutral-500 mb-0.5 flex items-center gap-1"><span className="material-symbols-outlined text-[13px]">attach_file</span>{m.file}</p>}
                      <Words text={m.text} />
                    </div>
                  </div>
                );
              }

              // Assistant message
              const parsed = parseClinicalConsultationMessage(m.text);
              const hasSections = Object.keys(parsed.sections).length > 0;

              return (
                <div key={m.id} className={`text-xs text-neutral-800 leading-relaxed space-y-2 ${m.risk === 'high' || m.risk === 'emergency' ? 'border-l-4 border-red-400 pl-3' : ''}`}>
                  {hasSections ? (
                    <div className="space-y-2">
                      {parsed.introText && (
                        <div className="text-xs text-neutral-800 leading-relaxed mb-2">
                          <Words text={parsed.introText} />
                        </div>
                      )}

                      {parsed.sections.clinicalImpression && (
                        <CollapsibleCard
                          title="Clinical Impression & Differentials"
                          icon="stethoscope"
                          badgeText="Impression"
                          badgeBg="bg-blue-100"
                          badgeTextCol="text-blue-900"
                          borderCol="border-blue-200"
                          headerBg="bg-blue-50/70"
                          defaultOpen={true}
                        >
                          <Words text={parsed.sections.clinicalImpression} />
                        </CollapsibleCard>
                      )}

                      {parsed.sections.atHomeCare && (
                        <CollapsibleCard
                          title="Practical At-Home Care & Supportive Relief"
                          icon="healing"
                          badgeText="Self-Care"
                          badgeBg="bg-teal-100"
                          badgeTextCol="text-teal-900"
                          borderCol="border-teal-200"
                          headerBg="bg-teal-50/70"
                          defaultOpen={false}
                        >
                          <Words text={parsed.sections.atHomeCare} />
                        </CollapsibleCard>
                      )}

                      {parsed.sections.redFlags && (
                        <CollapsibleCard
                          title="Red Flag Warning Signs"
                          icon="warning"
                          badgeText="Emergency Warning"
                          badgeBg="bg-red-100"
                          badgeTextCol="text-red-900"
                          borderCol="border-red-200"
                          headerBg="bg-red-50/70"
                          defaultOpen={false}
                        >
                          <div className="text-red-900 font-medium">
                            <Words text={parsed.sections.redFlags} />
                          </div>
                        </CollapsibleCard>
                      )}

                      {parsed.sections.nextSteps && (
                        <CollapsibleCard
                          title="Recommended Next Clinical Steps"
                          icon="checklist"
                          badgeText="Next Action"
                          badgeBg="bg-indigo-100"
                          badgeTextCol="text-indigo-900"
                          borderCol="border-indigo-200"
                          headerBg="bg-indigo-50/70"
                          defaultOpen={false}
                        >
                          <Words text={parsed.sections.nextSteps} />
                        </CollapsibleCard>
                      )}

                      {parsed.sections.medicationGuidance && (
                        <CollapsibleCard
                          title="Validated Medication Guidance (CDSCO List O & Jan Aushadhi)"
                          icon="medication"
                          badgeText="Formulary Approved"
                          badgeBg="bg-emerald-100"
                          badgeTextCol="text-emerald-900"
                          borderCol="border-emerald-200"
                          headerBg="bg-emerald-50/70"
                          defaultOpen={false}
                        >
                          <Words text={parsed.sections.medicationGuidance} />
                        </CollapsibleCard>
                      )}

                      {parsed.sections.physicianDossier && (
                        <CollapsibleCard
                          title="Physician Clinical Dossier (Prescription Required)"
                          icon="clinical_notes"
                          badgeText="Schedule H / Rx"
                          badgeBg="bg-amber-100"
                          badgeTextCol="text-amber-900"
                          borderCol="border-amber-200"
                          headerBg="bg-amber-50/70"
                          defaultOpen={false}
                        >
                          <Words text={parsed.sections.physicianDossier} />
                        </CollapsibleCard>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-[10px] text-neutral-400">Helpful?</span>
                        <button
                          type="button"
                          onClick={() => sendFeedback(m.id, 'thumbs_up')}
                          aria-label="Helpful"
                          className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${feedbackByMsg[m.id] === 'thumbs_up' ? 'bg-emerald-100 border-emerald-400 text-emerald-900 font-bold' : 'bg-white border-slate-200 text-neutral-600'}`}
                        >
                          👍
                        </button>
                        <button
                          type="button"
                          onClick={() => sendFeedback(m.id, 'thumbs_down')}
                          aria-label="Needs improvement"
                          className={`px-2 py-0.5 rounded-full border text-[11px] cursor-pointer ${feedbackByMsg[m.id] === 'thumbs_down' ? 'bg-red-100 border-red-400 text-red-900 font-bold' : 'bg-white border-slate-200 text-neutral-600'}`}
                        >
                          👎
                        </button>
                      </div>
                    </div>
                  ) : (
                    <Words text={m.text} />
                  )}
                </div>
              );
            })}

            {busy && <p className="text-[11px] text-neutral-400 animate-pulse">{progress || 'Thinking…'}</p>}

            {/* the question MediBot asked back, as buttons */}
            {question && !busy && (() => {
              const isMulti = Boolean(question.allow_multiple || question.type === 'multi_choice' || question.question_type === 'multi_choice');
              const opts = question.options ?? [];
              return (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-neutral-900">{question.question || question.title}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {opts.map((o) => {
                      const label = String(o);
                      const active = isMulti && selectedChips.includes(label);
                      return (
                        <button
                          key={label}
                          type="button"
                          onClick={() => {
                            if (!isMulti) {
                              send(label);
                              return;
                            }
                            if (/^none\b/i.test(label)) {
                              send(label);
                              return;
                            }
                            setSelectedChips((prev) => (prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]));
                          }}
                          className={`px-3.5 py-1.5 rounded-full border text-xs font-semibold cursor-pointer ${active ? 'bg-[#97E432] border-[#7cc81f] text-neutral-950' : 'bg-white border-slate-300 text-neutral-800'}`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                  {isMulti && selectedChips.length > 0 && (
                    <button
                      type="button"
                      onClick={() => send(selectedChips.join(', '))}
                      className="px-4 py-1.5 rounded-full bg-neutral-900 text-white text-xs font-bold cursor-pointer"
                    >
                      Continue ({selectedChips.length})
                    </button>
                  )}
                </div>
              );
            })()}

            {/* what to ask next */}
            {showFollowUps && (
              <div className="space-y-1.5 pt-1">
                {FOLLOW_UPS.map((f) => (
                  <button key={f} type="button" onClick={() => send(f)} className="w-full flex items-center justify-between text-left px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs text-neutral-700 cursor-pointer">
                    <span>{f}</span><span className="text-neutral-300">›</span>
                  </button>
                ))}
              </div>
            )}
            {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}
            <div ref={bottom} />
          </div>
        )}
      </div>

      {/* One rounded box: share a file, write, send */}
      <div className="shrink-0 pt-2">
        {file && (
          <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl px-3 py-1.5 mb-1.5">
            <span className="text-[11px] font-semibold text-neutral-800 truncate flex items-center gap-1"><span className="material-symbols-outlined text-[14px]">attach_file</span>{file.name}</span>
            <button type="button" onClick={() => setFile(null)} className="text-neutral-400 text-xs cursor-pointer">✕</button>
          </div>
        )}
        <div className="flex items-end gap-1.5 bg-white border border-slate-300 rounded-3xl pl-1.5 pr-1.5 py-1.5 shadow-sm focus-within:border-[#7cc81f]">
          <button type="button" onClick={attach} aria-label="Share a file" className="w-9 h-9 rounded-full text-slate-500 flex items-center justify-center shrink-0 cursor-pointer">
            <span className="material-symbols-outlined text-[22px]">add_circle</span>
          </button>
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={file ? 'Ask about this file' : 'Ask MediBot'}
            className="flex-1 min-w-0 py-2 text-xs text-neutral-900 bg-transparent focus:outline-none resize-none max-h-24"
          />
          <button type="button" onClick={() => send()} disabled={busy || (!input.trim() && !file)} aria-label="Send" className="w-9 h-9 rounded-full bg-[#97E432] text-neutral-950 flex items-center justify-center shrink-0 disabled:opacity-35 cursor-pointer">
            <span className="material-symbols-outlined text-[20px]">arrow_upward</span>
          </button>
        </div>
        <p className="text-[9px] text-neutral-400 text-center mt-1.5">MediBot does not replace your doctor. <button type="button" onClick={openSosModal} className="font-bold text-red-600 cursor-pointer">Emergency? Tap SOS</button></p>
      </div>

      {history && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center" onClick={() => setHistory(null)}>
          <div className="bg-white w-full max-w-md rounded-t-3xl p-4 max-h-[75vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-2.5 border-b border-neutral-100">
              <h3 className="text-sm font-bold text-neutral-900">Your chats</h3>
              <button type="button" onClick={() => setHistory(null)} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 cursor-pointer">✕</button>
            </div>
            <div className="overflow-y-auto py-2 space-y-1.5">
              {history.length === 0 && <p className="text-xs text-neutral-500 text-center py-6">No earlier chats yet.</p>}
              {history.map((h) => (
                <button key={h.id} type="button" onClick={() => open(h.id)} className={`w-full text-left rounded-xl border px-3 py-2.5 cursor-pointer ${h.id === encounterId ? 'bg-lime-50 border-lime-300' : 'bg-neutral-50 border-neutral-100'}`}>
                  <p className="text-xs font-bold text-neutral-900 truncate">{h.summary || h.symptomState?.primarySymptom || (h.intent ? String(h.intent).replace(/_/g, ' ') : 'Chat')}</p>
                  <p className="text-[10px] text-neutral-500">{dayName(h.startedAt ?? h.createdAt)} · {hour(h.startedAt ?? h.createdAt)}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
