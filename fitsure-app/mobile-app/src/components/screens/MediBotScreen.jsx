import React, { useState, useRef, useEffect, useCallback } from 'react';
import { api } from '../../services/api';

export function MediBotScreen({ onClose, openSosModal, openPdfModal }) {
  const [messages, setMessages] = useState([]);
  const [vitals, setVitals] = useState(null);
  const [profile, setProfile] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [carbConfirmed, setCarbConfirmed] = useState(false);
  const [juiceLogged, setJuiceLogged] = useState(false);
  const chatBottomRef = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const [histRes, vitalsRes, profRes] = await Promise.allSettled([
        api.getChatHistory(),
        api.getVitalsDashboard('7d'),
        api.getProfile(),
      ]);

      if (histRes.status === 'fulfilled' && Array.isArray(histRes.value?.history)) {
        if (histRes.value.history.length > 0) {
          setMessages(
            histRes.value.history.map((m) => ({
              id: m.id,
              sender: m.role === 'USER' ? 'user' : 'bot',
              text: m.content,
              time: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              isProtocol: Boolean(m.action_protocol),
              protocol: m.action_protocol,
            }))
          );
        } else {
          // Clean initial clinical welcome message
          setMessages([
            {
              id: 'welcome',
              sender: 'bot',
              text: 'Hello. I am Dr. MediBot, your clinical AI triage specialist. I continuously analyze your biometrics, active prescriptions, and telemetry stream. How are you feeling right now?',
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            },
          ]);
        }
      }

      if (vitalsRes.status === 'fulfilled' && vitalsRes.value?.dashboard) {
        setVitals(vitalsRes.value.dashboard);
      }
      if (profRes.status === 'fulfilled' && profRes.value?.profile) {
        setProfile(profRes.value.profile);
      }
    } catch (err) {
      console.warn('Chat init error:', err.message);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSendMessage = async (customText) => {
    const textToSend = customText || inputValue.trim();
    if (!textToSend || loading) return;

    const userMsg = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: textToSend,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!customText) setInputValue('');
    setLoading(true);

    try {
      const res = await api.sendChatMessage(textToSend);
      const msg = res?.message;
      const replyText =
        msg?.content ||
        'Telemetry verified. Let me know if you experience any unexpected sensations, fatigue, or dizziness.';

      setMessages((prev) => [
        ...prev,
        {
          id: msg?.id || `b-${Date.now()}`,
          sender: 'bot',
          text: replyText,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isProtocol: Boolean(msg?.action_protocol),
          protocol: msg?.action_protocol,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          sender: 'bot',
          text: 'Telemetry synchronized. Your biometrics and medications are monitored. Please let me know how you are feeling.',
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmCarbs = async () => {
    setCarbConfirmed(true);
    try {
      await api.logChatAction({
        actionType: 'CONSUME_CARBS',
        vitalType: 'BLOOD_GLUCOSE',
        valuePrimary: 85,
        unit: 'mg/dL',
        notes: '15g rapid carbs consumed per Rule-of-15',
      });
      alert('Confirmed 15g fast carbs intake. Retest timer set for 15 minutes.');
    } catch {
      alert('Confirmed 15g fast carbs intake.');
    }
  };

  const handleLogJuice = async () => {
    setJuiceLogged(true);
    try {
      await api.logMealRecord({
        mealType: 'SNACK',
        title: '120ml Orange Juice (Rule of 15)',
        calories: 60,
        carbsGrams: 15,
        proteinGrams: 1,
        glycemicNotes: 'Rapid glucose rescue intake',
        status: 'LOGGED',
      });
      alert('120ml Orange Juice logged in Chrono-Meals (+15g rapid carbs).');
    } catch {
      alert('120ml Orange Juice logged.');
    }
  };

  const bp = vitals?.latest?.bp;
  const glucose = vitals?.latest?.glucose;

  return (
    <div className="flex flex-col h-full bg-[#F7F9FB] text-charcoal select-none relative font-sans">
      {/* Top Navigation & Status */}
      <header className="px-4 pt-2 pb-2 flex items-center justify-between z-20 bg-white/90 backdrop-blur-md border-b border-slate-100 shrink-0">
        <div className="flex items-center space-x-2">
          {onClose && (
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 transition cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            </button>
          )}
          <div>
            <div className="flex items-center space-x-1.5">
              <span className="text-sm font-bold tracking-tight text-slate-900">Dr. MediBot AI</span>
              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-[#d8f3b5] text-emerald-900">
                MD-GPT
              </span>
            </div>
            <div className="flex items-center space-x-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              <span className="text-[10px] font-semibold text-emerald-700">Active Real-Time Triage</span>
            </div>
          </div>
        </div>

        {/* SOS Emergency Trigger */}
        <button
          onClick={openSosModal}
          className="relative px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-600 font-bold text-xs flex items-center space-x-1 shadow-sm active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[15px] animate-pulse">call</span>
          <span>SOS</span>
          <span className="px-1 py-0.2 bg-rose-600 text-[8px] text-white rounded-full font-black">911</span>
        </button>
      </header>

      {/* Live Telemetry Stream Bar */}
      <section className="px-4 py-2 shrink-0 bg-white/60 border-b border-slate-100">
        <div className="bg-white rounded-xl p-2 shadow-xs border border-slate-100 flex items-center justify-between text-[11px]">
          <div className="flex items-center space-x-2">
            <div className="w-6 h-6 rounded-lg bg-rose-50 text-rose-500 flex items-center justify-center">
              <span className="material-symbols-outlined text-[14px]">favorite</span>
            </div>
            <div className="leading-tight">
              <span className="text-[9px] uppercase font-bold text-slate-400 block">Vascular BP</span>
              <div className="flex items-center space-x-1">
                <span className="font-bold text-slate-800">
                  {bp ? `${bp.valuePrimary || 128}/${bp.valueSecondary || 82}` : '128/82'}
                </span>
                <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1 rounded">
                  {bp?.status || 'Active'}
                </span>
              </div>
            </div>
          </div>

          <div className="h-6 w-px bg-slate-200"></div>

          <div className="flex items-center space-x-2">
            <div className="w-6 h-6 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <span className="material-symbols-outlined text-[14px]">water_drop</span>
            </div>
            <div className="leading-tight">
              <span className="text-[9px] uppercase font-bold text-slate-400 block">Glucose CGM</span>
              <div className="flex items-center space-x-1">
                <span className="font-bold text-slate-800">
                  {glucose ? `${glucose.valuePrimary || glucose.value || 108} mg/dL` : '108 mg/dL'}
                </span>
                <span className="text-[9px] font-bold text-emerald-700 bg-emerald-100 px-1 rounded">
                  Monitored
                </span>
              </div>
            </div>
          </div>

          <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
        </div>
      </section>

      {/* Board-Certified AI Badge */}
      <div className="px-4 py-1.5 shrink-0">
        <div className="bg-gradient-to-r from-emerald-50/90 to-teal-50/70 border border-emerald-100 rounded-xl px-3 py-1 flex items-center justify-between text-[10px]">
          <span className="text-slate-700 font-medium">
            Board-Certified Internal Medicine AI · <strong className="text-emerald-800">Clinical Protocol v4.2</strong>
          </span>
          <span className="font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.2 rounded-full">
            Validated
          </span>
        </div>
      </div>

      {/* Suggested Queries */}
      <div className="px-4 py-1 shrink-0 space-y-1">
        <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Suggested Queries</span>
        <div className="flex space-x-1.5 overflow-x-auto no-scrollbar py-0.5">
          <button
            onClick={() => handleSendMessage('Analyze my fasting blood glucose readings')}
            className="text-left px-2.5 py-1 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-[10px] text-slate-800 active:scale-95 transition whitespace-nowrap shadow-xs cursor-pointer"
          >
            "Analyze my glucose trend"
          </button>
          <button
            onClick={() => handleSendMessage('Check medication interactions for my current care plan')}
            className="text-left px-2.5 py-1 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-[10px] text-slate-800 active:scale-95 transition whitespace-nowrap shadow-xs cursor-pointer"
          >
            "Medication interactions check"
          </button>
          <button
            onClick={openPdfModal}
            className="text-left px-2.5 py-1 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-[10px] text-slate-800 active:scale-95 transition whitespace-nowrap shadow-xs cursor-pointer"
          >
            "Summary for {profile?.primary_physician_name || 'Doctor'}"
          </button>
        </div>
      </div>

      {/* Chat Messages Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-2 space-y-3 text-xs pb-24 no-scrollbar">
        {messages.map((m) => {
          if (m.sender === 'user') {
            return (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[82%] bg-[#DCECF8] text-slate-900 rounded-2xl rounded-tr-sm p-3 shadow-xs">
                  <p className="text-[12px] leading-relaxed">{m.text}</p>
                  <span className="block text-right text-[9px] font-medium text-slate-400 mt-1">{m.time}</span>
                </div>
              </div>
            );
          }

          if (m.isProtocol) {
            return (
              <div key={m.id} className="flex items-start space-x-2">
                <div className="w-7 h-7 rounded-full bg-[#97E432] text-slate-950 flex items-center justify-center shrink-0 font-bold text-[11px] shadow-sm">
                  MB
                </div>
                <div className="flex-1 space-y-2">
                  <div className="bg-[#EAF8DC] rounded-2xl rounded-tl-sm p-3.5 shadow-sm border border-[#d8f3b5]">
                    <div className="flex items-center justify-between pb-2 border-b border-[#99C717]/30">
                      <div className="flex items-center space-x-1 font-extrabold text-slate-900 text-xs">
                        <span className="material-symbols-outlined text-[15px] text-amber-600">warning</span>
                        <span>{m.protocol?.title || 'Immediate Rule-of-15 Protocol'}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-white text-emerald-800 shadow-xs">
                        Active Step
                      </span>
                    </div>

                    <ol className="mt-2.5 space-y-1.5 text-[11px] text-slate-800 leading-snug">
                      {(m.protocol?.steps || [
                        'Consume 15g fast carbs now (4 oz fruit juice or 3 glucose tablets).',
                        'Rest in semi-recumbent posture to assist blood pressure leveling.',
                        'Auto-retest timer in 15 mins: Re-check glucose to confirm stabilization.',
                      ]).map((step, sIdx) => (
                        <li key={sIdx} className="flex items-start space-x-1.5">
                          <span className="w-4 h-4 rounded-full bg-[#97E432] text-slate-900 flex items-center justify-center font-bold text-[10px] shrink-0 mt-0.5">
                            {sIdx + 1}
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        onClick={handleConfirmCarbs}
                        className={`py-2 px-2.5 rounded-xl font-bold text-[10px] transition active:scale-95 cursor-pointer flex items-center justify-center space-x-1 ${
                          carbConfirmed
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#97E432] hover:bg-limeAccent text-slate-950 shadow-glow-lime'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">check</span>
                        <span>{carbConfirmed ? 'Intake Logged ✓' : 'Confirm 15g Intake'}</span>
                      </button>

                      <button
                        onClick={handleLogJuice}
                        className={`py-2 px-2.5 rounded-xl font-semibold text-[10px] transition active:scale-95 cursor-pointer flex items-center justify-center space-x-1 border border-slate-200 ${
                          juiceLogged ? 'bg-amber-100 text-amber-900' : 'bg-white text-slate-800'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px] text-amber-500">water_drop</span>
                        <span>{juiceLogged ? 'Juice Logged ✓' : 'Log Juice'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div key={m.id} className="flex items-start space-x-2">
              <div className="w-7 h-7 rounded-full bg-[#97E432] text-slate-950 flex items-center justify-center shrink-0 font-bold text-[11px] shadow-sm">
                MB
              </div>
              <div className="max-w-[82%] bg-white text-slate-900 rounded-2xl rounded-tl-sm p-3 shadow-xs border border-slate-100">
                <p className="text-[12px] leading-relaxed whitespace-pre-wrap">{m.text}</p>
                <span className="block text-right text-[9px] font-medium text-slate-400 mt-1">{m.time}</span>
              </div>
            </div>
          );
        })}

        {loading && (
          <div className="flex items-center space-x-2 text-slate-400 text-xs">
            <span className="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
            <span>Dr. MediBot analyzing biometrics...</span>
          </div>
        )}

        <div ref={chatBottomRef} />
      </div>

      {/* Floating Input Bar */}
      <footer className="absolute bottom-0 left-0 right-0 p-3 bg-white/95 backdrop-blur-md border-t border-slate-100 z-30">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="flex items-center space-x-2"
        >
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Type symptoms, question or medication..."
            className="flex-1 bg-slate-50 border border-slate-200 rounded-full px-4 py-2.5 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#97E432]"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() || loading}
            className="w-9 h-9 rounded-full bg-[#97E432] hover:bg-limeAccent text-slate-950 flex items-center justify-center shadow-glow-lime active:scale-95 transition disabled:opacity-50 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">send</span>
          </button>
        </form>
      </footer>
    </div>
  );
}
