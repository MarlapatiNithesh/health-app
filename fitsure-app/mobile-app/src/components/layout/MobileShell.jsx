import React from 'react';
import { useAuth } from '../../context/AuthContext';

/**
 * FitSure Mobile Shell matching the exact Stitch design:
 * - iPhone-styled frame with top status bar
 * - Pinned Header with Patient Avatar (green pulse dot), Screen title, "FITSURE" badge, Notifications bell, and SOS button
 * - 5-item Bottom Navigation Dock with Elevated Center MediBot floating button
 */
export function MobileShell({
  currentTab,
  setCurrentTab,
  openSosModal,
  openNotificationsModal,
  children,
}) {
  const { member } = useAuth();
  const firstName = (member?.fullName || 'Anna').trim().split(/\s+/)[0];

  const getHeaderTitle = () => {
    switch (currentTab) {
      case 'today':
      case 'home':
        return 'Today';
      case 'medicines':
      case 'care':
        return 'Care Plan';
      case 'meals':
        return 'Food & Intake';
      case 'vitals':
        return 'Vitals';
      case 'records':
        return 'Health Records';
      case 'medibot':
        return 'Dr. MediBot';
      case 'more':
        return 'Profile';
      default:
        return 'Today';
    }
  };

  return (
    <div className="min-h-screen bg-[#ECEEF2] flex justify-center items-start p-0 sm:py-6 font-sans select-none">
      {/* Device Viewport Frame matching Stitch */}
      <main
        className="w-full max-w-[420px] bg-[#F8F9FA] min-h-screen sm:min-h-0 sm:h-[874px] sm:max-h-[92vh] sm:rounded-[44px] overflow-hidden shadow-2xl relative flex flex-col border-0 sm:border-4 sm:border-black"
        style={{ boxSizing: 'border-box' }}
      >
        {/* iOS Status Bar Simulation */}
        <div className="w-full pt-2.5 px-6 pb-1 flex justify-between items-center bg-transparent select-none z-30 shrink-0">
          <span className="text-[14px] font-semibold tracking-tight text-neutral-900">9:41</span>
          <div className="w-24 h-4 bg-black rounded-full mx-auto hidden sm:block"></div>
          <div className="flex items-center space-x-1.5 text-neutral-900">
            <span className="material-symbols-outlined text-[16px]">signal_cellular_4_bar</span>
            <span className="material-symbols-outlined text-[16px]">wifi</span>
            <span className="material-symbols-outlined text-[18px]">battery_full</span>
          </div>
        </div>

        {/* Global Header Bar with Patient Context & SOS Trigger */}
        <header className="px-4 py-2 border-b border-neutral-100 bg-white/90 backdrop-blur-md z-20 shrink-0 flex items-center justify-between">
          <div
            className="flex items-center space-x-2.5 cursor-pointer"
            onClick={() => setCurrentTab('more')}
            role="button"
            tabIndex={0}
            aria-label="View Profile"
          >
            <div className="relative">
              <div className="w-9 h-9 rounded-full bg-[#97E432] text-neutral-950 font-bold flex items-center justify-center ring-2 ring-emerald-500/30 text-sm">
                {(firstName[0] || 'A').toUpperCase()}
              </div>
              <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-[#97E432] border border-white rounded-full animate-pulse"></span>
            </div>
            <div className="flex flex-col">
              <div className="flex items-center space-x-1.5">
                <h1 className="text-sm font-bold text-neutral-900 leading-tight">{getHeaderTitle()}</h1>
                <span className="text-[9px] font-bold text-emerald-800 uppercase tracking-wide bg-emerald-50 px-1.5 py-0.5 rounded-full">
                  FITSURE
                </span>
              </div>
              <span className="text-[10px] text-neutral-500 leading-none">
                Connected · {firstName}
              </span>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={openNotificationsModal}
              aria-label="Notifications"
              className="w-8 h-8 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-700 flex items-center justify-center relative active:scale-95 transition"
            >
              <span className="material-symbols-outlined text-[18px]">notifications</span>
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 border border-white"></span>
            </button>
            <button
              type="button"
              onClick={openSosModal}
              aria-label="Emergency SOS"
              className="px-2.5 py-1 rounded-full bg-red-500 hover:bg-red-600 text-white font-bold text-[11px] shadow-sm flex items-center space-x-1 active:scale-95 transition animate-pulse"
            >
              <span className="material-symbols-outlined text-[14px]">emergency</span>
              <span>SOS</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content Viewport */}
        <div className="flex-1 overflow-y-auto relative [scrollbar-width:none]">
          {children}
        </div>

        {/* Pinned Interactive Bottom Navigation Dock with 5 tabs + elevated MediBot */}
        <div className="w-full bg-white/95 backdrop-blur-md border-t border-neutral-100/90 pt-1 pb-4 px-2 z-30 shrink-0 select-none">
          <nav className="flex items-center justify-around relative">
            {/* Tab 1: Today */}
            <button
              type="button"
              onClick={() => setCurrentTab('today')}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                currentTab === 'today' || currentTab === 'home'
                  ? 'text-emerald-800'
                  : 'text-neutral-400 hover:text-neutral-700'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">home</span>
              <span className={`text-[9px] mt-0.5 ${currentTab === 'today' || currentTab === 'home' ? 'font-bold' : 'font-medium'}`}>
                Today
              </span>
            </button>

            {/* Tab 2: Care / Meds */}
            <button
              type="button"
              onClick={() => setCurrentTab('medicines')}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                currentTab === 'medicines' || currentTab === 'care'
                  ? 'text-emerald-800'
                  : 'text-neutral-400 hover:text-neutral-700'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">medication</span>
              <span className={`text-[9px] mt-0.5 ${currentTab === 'medicines' || currentTab === 'care' ? 'font-bold' : 'font-medium'}`}>
                Care
              </span>
            </button>

            {/* Tab 3: MediBot (Center Floating Accent) */}
            <div className="flex-1 flex flex-col items-center -mt-5">
              <button
                type="button"
                onClick={() => setCurrentTab('medibot')}
                aria-label="MediBot Clinical Assistant"
                className="w-11 h-11 bg-[#97E432] hover:bg-[#83ce21] text-neutral-900 rounded-full shadow-[0_4px_16px_rgba(151,228,50,0.45)] flex items-center justify-center transition-transform active:scale-95 border-2 border-white"
              >
                <span className="material-symbols-outlined text-[24px]">smart_toy</span>
              </button>
              <span className="text-[9px] font-bold text-neutral-800 mt-0.5">MediBot</span>
            </div>

            {/* Tab 4: Intake / Meals */}
            <button
              type="button"
              onClick={() => setCurrentTab('meals')}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                currentTab === 'meals'
                  ? 'text-emerald-800'
                  : 'text-neutral-400 hover:text-neutral-700'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">restaurant</span>
              <span className={`text-[9px] mt-0.5 ${currentTab === 'meals' ? 'font-bold' : 'font-medium'}`}>
                Intake
              </span>
            </button>

            {/* Tab 5: Vitals / Health */}
            <button
              type="button"
              onClick={() => setCurrentTab('vitals')}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                currentTab === 'vitals'
                  ? 'text-emerald-800'
                  : 'text-neutral-400 hover:text-neutral-700'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">vital_signs</span>
              <span className={`text-[9px] mt-0.5 ${currentTab === 'vitals' ? 'font-bold' : 'font-medium'}`}>
                Vitals
              </span>
            </button>
          </nav>
          <div className="w-28 h-1 bg-neutral-900 rounded-full mx-auto mt-2"></div>
        </div>
      </main>
    </div>
  );
}
