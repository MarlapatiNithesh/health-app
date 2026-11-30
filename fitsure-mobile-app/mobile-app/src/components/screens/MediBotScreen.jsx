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

export function MediBotScreen({ openSosModal }) {
  const [encounterId, setEncounterId] = useState(() => { try { return localStorage.getItem(KEY) || null; } catch { return null; } });
  const [messages, setMessages] = useState([]);
  const [question, setQuestion] = useState(null);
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
    .map((m) => ({ id: m.id, role: m.role, text: m.content, file: m.meta?.attachment?.name ?? null }));

  const open = async (id) => {
    setHistory(null); setError(''); setQuestion(null);
    try { setMessages(toMessages(await api.getEncounter(id))); remember(id); } catch { remember(null); setMessages([]); }
  };
  useEffect(() => { if (encounterId && messages.length === 0) open(encounterId); /* eslint-disable-next-line */ }, []);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, busy, question]);

  const newChat = () => { remember(null); setMessages([]); setQuestion(null); setFile(null); setInput(''); setError(''); setHistory(null); };
  const showHistory = async () => { setHistory([]); try { setHistory((await api.listEncounters())?.encounters ?? []); } catch { setHistory([]); } };
  const push = (m) => setMessages((prev) => [...prev, m]);

  const send = async (custom) => {
    const text = (custom ?? input).trim();
    if ((!text && !file) || busy) return;
    setError(''); setQuestion(null);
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
              push({ id: data?.messageId ?? `b-${Date.now()}`, role: 'assistant', text: data?.content ?? data?.message ?? '', risk: data?.riskLevel });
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
            {messages.map((m) => (m.role === 'user' ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl rounded-br-md bg-neutral-200/70 px-3.5 py-2 text-xs text-neutral-900 leading-relaxed">
                  {m.file && <p className="text-[10px] font-bold text-neutral-500 mb-0.5 flex items-center gap-1"><span className="material-symbols-outlined text-[13px]">attach_file</span>{m.file}</p>}
                  <Words text={m.text} />
                </div>
              </div>
            ) : (
              <div key={m.id} className={`text-xs text-neutral-800 leading-relaxed space-y-2 ${m.risk === 'high' || m.risk === 'emergency' ? 'border-l-4 border-red-400 pl-3' : ''}`}>
                <Words text={m.text} />
              </div>
            )))}

            {busy && <p className="text-[11px] text-neutral-400 animate-pulse">{progress || 'Thinking…'}</p>}

            {/* the question MediBot asked back, as buttons */}
            {question && !busy && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-neutral-900">{question.question || question.title}</p>
                <div className="flex flex-wrap gap-1.5">
                  {(question.options ?? []).map((o) => <button key={String(o)} type="button" onClick={() => send(String(o))} className="px-3.5 py-1.5 rounded-full bg-white border border-slate-300 text-xs font-semibold text-neutral-800 cursor-pointer">{String(o)}</button>)}
                </div>
              </div>
            )}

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
