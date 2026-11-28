import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, Loading, Page, Segmented, StatusBadge, SubHeader, useLoad,
} from '../ui/senior';

const SUGGESTIONS = ['I have a headache', 'I feel dizzy', 'What are my medicines for?', 'Is my blood pressure normal?'];
const CONCERN_LEVEL = { low: 'good', medium: 'watch', high: 'urgent' };

const optionParts = (o) => (o !== null && typeof o === 'object' ? { label: String(o.label ?? o.value), value: o.value ?? o.label } : { label: String(o), value: o });

const whenLabel = (iso) => {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? 'Today'
    : d.toDateString() === new Date(Date.now() - 86_400_000).toDateString() ? 'Yesterday'
      : new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(d);
  return `${day}, ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(d)}`;
};

function Bubble({ role, children }) {
  const mine = role === 'user';
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[88%] whitespace-pre-wrap rounded-3xl px-5 py-4 text-xl leading-snug ${mine ? 'bg-slate-900 text-white' : 'border-2 border-slate-300 bg-white text-slate-900'}`}>
        {!mine && <p className="mb-1 text-base font-extrabold text-[#365314]">MediBot</p>}
        {children}
      </div>
    </div>
  );
}

function ChatView({ initial }) {
  const [encounterId, setEncounterId] = useState(initial?.id ?? null);
  const [messages, setMessages] = useState(initial?.messages ?? []);
  const [question, setQuestion] = useState(null);
  const [risk, setRisk] = useState(initial?.riskLevel ?? 'low');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, question, sending]);

  const send = async (message, extra = {}) => {
    const clean = message.trim();
    if (!clean || sending) return;
    setError('');
    setSending(true);
    setQuestion(null);
    setMessages((m) => [...m, { role: 'user', content: clean }]);
    setText('');
    try {
      const res = await api.sendMediBotMessage({ encounterId: encounterId ?? undefined, message: clean, ...extra });
      setEncounterId(res.encounterId);
      setMessages((m) => [...m, { role: 'assistant', content: res.content }]);
      setQuestion(res.interactiveQuestion ?? null);
      setRisk(res.riskLevel ?? 'low');
    } catch (err) {
      setError(err.message || 'MediBot could not answer just now. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const options = question?.options ?? [];
  return (
    <div className="space-y-4">
      {risk === 'high' && (
        <div role="alert" className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-xl font-bold text-red-900">
          This may need a doctor soon. If you feel very unwell, press the red Help button now.
        </div>
      )}
      {messages.length === 0 && (
        <Card>
          <p className="text-xl font-bold">Hello. How can I help?</p>
          <p className="mt-1 text-lg text-slate-800">Ask about how you feel, your medicines or your test results. I am not a doctor, and I cannot replace one.</p>
          <div className="mt-3 space-y-2">
            {SUGGESTIONS.map((s) => <BigButton key={s} variant="secondary" onClick={() => send(s)}>{s}</BigButton>)}
          </div>
        </Card>
      )}
      <div className="space-y-3" aria-live="polite">
        {messages.map((m, i) => <Bubble key={i} role={m.role}>{m.content}</Bubble>)}
        {sending && <Bubble role="assistant">Thinking…</Bubble>}
      </div>

      {question && options.length > 0 && !sending && (
        <Card>
          <p className="text-xl font-bold">{question.question || question.title}</p>
          {question.scale && <p className="text-lg text-slate-700">{question.scale.minLabel} to {question.scale.maxLabel}</p>}
          <div className={`mt-3 grid gap-2 ${question.type === 'scale' ? 'grid-cols-5' : 'grid-cols-1'}`}>
            {options.map((o) => {
              const { label, value } = optionParts(o);
              return (
                <button key={label} type="button" onClick={() => send(label, { field: question.field, answerValue: value })}
                  className="min-h-[56px] rounded-2xl border-2 border-slate-400 bg-white px-2 text-xl font-bold">
                  {label}
                </button>
              );
            })}
          </div>
        </Card>
      )}

      <ErrorBox message={error} />
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-lg font-bold">Type your question</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={1000}
            className="w-full rounded-2xl border-2 border-slate-400 p-4 text-xl outline-none focus:border-[#4d7c0f]"
            placeholder="For example: my knee hurts when I walk"
          />
        </label>
        <BigButton type="submit" icon="send" disabled={sending || !text.trim()}>{sending ? 'Please wait…' : 'Send'}</BigButton>
      </form>
      <div ref={endRef} />
    </div>
  );
}

function PastChats({ onOpen }) {
  const { data, error, loading, reload } = useLoad(() => api.listMediBotChats());
  const [opening, setOpening] = useState(null);

  const open = async (id) => {
    setOpening(id);
    try { onOpen(await api.getMediBotChat(id)); } catch { /* the list stays; the member can tap again */ } finally { setOpening(null); }
  };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  if (data.items.length === 0) return <Empty icon="forum" title="No past chats yet" text="Your conversations with MediBot are kept here so you can read them again." />;
  return (
    <div className="space-y-3">
      {data.items.map((c) => (
        <Card key={c.id}>
          <p className="text-lg font-semibold text-slate-700">{whenLabel(c.startedAt)}</p>
          <p className="mt-1 text-2xl font-bold">{c.title}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <StatusBadge level={CONCERN_LEVEL[c.concern.level] ?? 'info'}>{c.concern.label}</StatusBadge>
            <StatusBadge level="info">{c.state.label}</StatusBadge>
          </div>
          <BigButton className="mt-3" variant="secondary" disabled={opening === c.id} onClick={() => open(c.id)}>{opening === c.id ? 'Opening…' : 'Read this chat'}</BigButton>
        </Card>
      ))}
    </div>
  );
}

export function MediBotScreen({ onBack }) {
  const [view, setView] = useState('chat');
  const [chat, setChat] = useState(null); // an opened past conversation
  const [chatKey, setChatKey] = useState(0);

  const openPast = (encounter) => {
    setChat({ id: encounter.id, riskLevel: encounter.riskLevel, messages: encounter.messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })) });
    setChatKey((k) => k + 1);
    setView('chat');
  };
  const startNew = () => { setChat(null); setChatKey((k) => k + 1); setView('chat'); };

  return (
    <Page>
      <SubHeader title="Ask MediBot" sub="Your health helper. It answers in plain words." onBack={onBack} />
      <Segmented value={view} onChange={setView} options={[{ value: 'chat', label: 'Chat' }, { value: 'past', label: 'Past chats' }]} />
      {view === 'chat' ? (
        <>
          {chat && <BigButton variant="secondary" icon="add_comment" onClick={startNew}>Start a new chat</BigButton>}
          <ChatView key={chatKey} initial={chat} />
        </>
      ) : <PastChats onOpen={openPast} />}
    </Page>
  );
}
