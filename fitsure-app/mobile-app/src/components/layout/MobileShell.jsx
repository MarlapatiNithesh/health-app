import React from 'react';
import { useAuth } from '../../context/AuthContext';

// Five big, labelled tabs. Words under every icon; nothing is hidden behind a symbol.
const TABS = [
  { id: 'today', label: 'Today', icon: 'home', match: ['today', 'home'] },
  { id: 'medicines', label: 'Medicines', icon: 'medication', match: ['medicines', 'care'] },
  { id: 'vitals', label: 'Health', icon: 'monitor_heart', match: ['vitals'] },
  { id: 'records', label: 'Records', icon: 'folder_shared', match: ['records'] },
  { id: 'more', label: 'More', icon: 'menu', match: ['more'] },
];

export function MobileShell({ currentTab, setCurrentTab, openSosModal, openNotificationsModal, children }) {
  const { member } = useAuth();
  const firstName = (member?.fullName || '').trim().split(/\s+/)[0];

  return (
    <div className="min-h-screen bg-[#ECEEF2] flex justify-center items-start p-0 sm:py-6 font-sans">
      <main className="w-full max-w-[430px] bg-white flex flex-col overflow-hidden relative shadow-2xl min-h-screen sm:min-h-0 sm:h-[874px] sm:max-h-[94vh] sm:rounded-[36px] sm:border-2 sm:border-slate-300">
        <header className="shrink-0 flex items-center justify-between gap-3 border-b-2 border-slate-200 bg-white px-4 py-3">
          <button type="button" onClick={() => setCurrentTab('more')} className="flex min-w-0 items-center gap-3 text-left" aria-label="Open my account">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#84cc16] text-xl font-extrabold text-[#132205]" aria-hidden="true">
              {(firstName[0] || '?').toUpperCase()}
            </span>
            <span className="truncate text-xl font-extrabold text-slate-900">{firstName || 'My account'}</span>
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={openNotificationsModal} aria-label="Reminders and messages" className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-slate-400">
              <span className="material-symbols-outlined text-[26px] text-slate-900" aria-hidden="true">notifications</span>
            </button>
            <button type="button" onClick={openSosModal} className="flex h-12 items-center gap-1.5 rounded-full bg-red-700 px-4 text-lg font-extrabold text-white">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">emergency</span>
              Help
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">{children}</div>

        <nav className="shrink-0 grid grid-cols-5 border-t-2 border-slate-200 bg-white pb-2" aria-label="Main">
          {TABS.map((tab) => {
            const active = tab.match.includes(currentTab);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCurrentTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[68px] flex-col items-center justify-center gap-0.5 ${active ? 'text-[#365314] bg-[#ecfccb]' : 'text-slate-700'}`}
              >
                <span className="material-symbols-outlined text-[30px]" aria-hidden="true">{tab.icon}</span>
                <span className={`text-[15px] ${active ? 'font-extrabold' : 'font-semibold'}`}>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </main>
    </div>
  );
}
