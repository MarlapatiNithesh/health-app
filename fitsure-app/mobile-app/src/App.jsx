import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { isNative, toNative } from './native/nativeBridge';
import { enabledMetrics, hasHealthReport } from './utils/healthAccess';
import { MobileShell } from './components/layout/MobileShell';
import { HomeScreen } from './components/screens/HomeScreen';
import { RecordsScreen } from './components/screens/RecordsScreen';
import { MedicinesScreen } from './components/screens/MedicinesScreen';
import { VitalsScreen } from './components/screens/VitalsScreen';
import { MoreScreen } from './components/screens/MoreScreen';
import { MealsScreen } from './components/screens/MealsScreen';
import { MediBotScreen } from './components/screens/MediBotScreen';
import { GuardiansScreen } from './components/screens/GuardiansScreen';

// Sign-in journey
import LandingScreen from './components/screens/LandingScreen';
import { SignInScreen } from './components/screens/SignInScreen';
import { SignUpScreen } from './components/screens/SignUpScreen';
import ForgotPasswordScreen from './components/screens/ForgotPasswordScreen';
import { GoalScreen } from './components/screens/GoalScreen';
import { AboutYouScreen } from './components/screens/AboutYouScreen';
import { HealthAccessScreen } from './components/screens/HealthAccessScreen';

// Modals
import { EmergencySosModal } from './components/modals/EmergencySosModal';
import { LogoutModal } from './components/modals/LogoutModal';
import { NotificationCenterModal } from './components/screens/NotificationCenterModal';
import { ErrorBoundary } from './components/common/ErrorBoundary';

const PHONE_FRAME = 'relative min-h-screen bg-[#ECEEF2] flex justify-center items-start p-0 sm:py-6';
const PHONE_SCREEN = 'w-full max-w-[430px] min-h-screen sm:min-h-0 sm:h-[874px] sm:max-h-[92vh] bg-white border-x border-[#e2e8f0] sm:border-2 sm:border-slate-300 sm:rounded-[36px] shadow-xl flex flex-col overflow-y-auto';

const Frame = ({ children }) => (
  <div className={PHONE_FRAME}><div className={PHONE_SCREEN}>{children}</div></div>
);

/** Signed-out screens: landing, sign in, sign up and the three-step password reset. */
function GuestFlow({ onSession }) {
  const [screen, setScreen] = useState('landing');
  const open = (id) => setScreen({ auth: 'signin', signup_dedicated: 'signup', forgot_password: 'forgot' }[id] ?? 'landing');

  if (screen === 'landing') {
    return (
      <div className="relative min-h-screen bg-[#f7fee7] flex justify-center items-center select-none">
        <LandingScreen onGetStarted={() => setScreen('signup')} onOpenScreen={open} />
      </div>
    );
  }
  return (
    <Frame>
      {screen === 'signin' && (
        <SignInScreen onSession={onSession} onForgot={() => setScreen('forgot')} onSignUp={() => setScreen('signup')} onBack={() => setScreen('landing')} />
      )}
      {screen === 'signup' && (
        <SignUpScreen onSession={onSession} onSignIn={() => setScreen('signin')} onBack={() => setScreen('landing')} />
      )}
      {screen === 'forgot' && (
        <ForgotPasswordScreen onDone={() => setScreen('signin')} onBack={() => setScreen('signin')} />
      )}
    </Frame>
  );
}

export default function App() {
  const { isAuthenticated, member, nativeTelemetry, signIn, refreshMember, profileError, logout } = useAuth();

  // After signing in the member may still need to pick a goal and switch on health data.
  // 'checking' waits briefly for the phone to report; 'needed' shows the health screen; 'ok' goes on to Home.
  const [healthGate, setHealthGate] = useState('checking');
  const [skippedAbout, setSkippedAbout] = useState(false);
  const [currentTab, setCurrentTab] = useState('today');
  const [activeScreen, setActiveScreen] = useState(null);

  const [showSosModal, setShowSosModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);

  const memberId = member?.id ?? null;

  useEffect(() => { setSkippedAbout(false); }, [memberId]);

  // Re-check health access every time a member signs in (including a restored session).
  useEffect(() => {
    if (!isAuthenticated) { setHealthGate('checking'); return undefined; }
    if (!isNative) { setHealthGate('ok'); return undefined; }
    setHealthGate('checking');
    toNative('REQUEST_NATIVE_TELEMETRY');
    const giveUp = setTimeout(() => setHealthGate((g) => (g === 'checking' ? 'needed' : g)), 3000);
    return () => clearTimeout(giveUp);
  }, [isAuthenticated, memberId]);

  useEffect(() => {
    if (healthGate !== 'checking' || !hasHealthReport(nativeTelemetry)) return;
    setHealthGate(enabledMetrics(nativeTelemetry).length > 0 ? 'ok' : 'needed');
  }, [healthGate, nativeTelemetry]);

  const handleSession = useCallback((response) => signIn(response), [signIn]);

  const handleOpenScreen = (screenId) => {
    switch (screenId) {
      case 'home':
      case 'today':
        setActiveScreen(null);
        setCurrentTab('today');
        break;
      case 'care':
      case 'medicines':
        setActiveScreen(null);
        setCurrentTab('medicines');
        break;
      case 'meals':
      case 'medibot':
      case 'records':
      case 'vitals':
      case 'more':
        setActiveScreen(null);
        setCurrentTab(screenId);
        break;
      case 'sos':
      case 'emergency_sos':
        setShowSosModal(true);
        break;
      case 'logout':
      case 'logout_modal':
        setShowLogoutModal(true);
        break;
      default:
        setActiveScreen(screenId);
        break;
    }
  };

  const back = () => setActiveScreen(null);

  // ── Signed out ────────────────────────────────────────────────
  if (!isAuthenticated) {
    return <ErrorBoundary><GuestFlow onSession={handleSession} /></ErrorBoundary>;
  }

  // ── Signed in, but setup is not finished ──────────────────────
  // goal === undefined means the profile has not loaded yet; null means the member has not chosen one.
  if (member && member.goal === undefined) {
    return (
      <ErrorBoundary>
        <Frame>
          <div className="m-auto flex w-full max-w-sm flex-col items-center gap-4 px-6 text-center">
            {profileError ? (
              <>
                <p className="text-xl font-bold text-slate-800">We could not load your account</p>
                <p className="text-base text-slate-600">{profileError}</p>
                <button type="button" onClick={() => refreshMember().catch(() => {})} className="w-full rounded-2xl bg-sky-600 px-6 py-4 text-lg font-bold text-white">Try again</button>
                <button type="button" onClick={logout} className="w-full rounded-2xl border border-slate-300 px-6 py-4 text-lg font-semibold text-slate-700">Sign out</button>
              </>
            ) : (
              <p className="text-base text-slate-500">Loading your account…</p>
            )}
          </div>
        </Frame>
      </ErrorBoundary>
    );
  }
  if (member && !member.goal) {
    return (
      <ErrorBoundary>
        <Frame><GoalScreen initialName={member.fullName} onDone={() => refreshMember()} /></Frame>
      </ErrorBoundary>
    );
  }
  // Step 2: body details. Saved on the server when the member continues, so a restart resumes here.
  const aboutDone = member && member.gender && member.bloodGroup && member.heightCm && member.weightKg;
  if (member && !aboutDone && !skippedAbout) {
    return (
      <ErrorBoundary>
        <Frame><AboutYouScreen member={member} onDone={() => refreshMember()} onSkip={() => setSkippedAbout(true)} /></Frame>
      </ErrorBoundary>
    );
  }
  if (healthGate === 'checking') {
    return <ErrorBoundary><Frame><p className="m-auto text-sm text-slate-400">Checking your health access…</p></Frame></ErrorBoundary>;
  }
  if (healthGate === 'needed') {
    return <ErrorBoundary><Frame><HealthAccessScreen onContinue={() => setHealthGate('ok')} /></Frame></ErrorBoundary>;
  }

  // ── Main app ──────────────────────────────────────────────────
  if (activeScreen === 'health_access') {
    return (
      <ErrorBoundary>
        <Frame><HealthAccessScreen onContinue={() => { setHealthGate('ok'); back(); }} /></Frame>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <MobileShell
        currentTab={currentTab}
        setCurrentTab={(tab) => { setActiveScreen(null); setCurrentTab(tab); }}
        openSosModal={() => setShowSosModal(true)}
        openNotificationsModal={() => setShowNotifications(true)}
      >
        {activeScreen === 'guardians' && <GuardiansScreen onBack={back} />}
        {!activeScreen && (currentTab === 'today' || currentTab === 'home') && (
          <HomeScreen onOpenScreen={handleOpenScreen} />
        )}
        {!activeScreen && (currentTab === 'medicines' || currentTab === 'care') && (
          <MedicinesScreen onOpenScreen={handleOpenScreen} />
        )}
        {!activeScreen && currentTab === 'medibot' && (
          <MediBotScreen onBack={() => setCurrentTab('today')} />
        )}
        {!activeScreen && currentTab === 'meals' && (
          <MealsScreen onBack={() => setCurrentTab('today')} />
        )}
        {!activeScreen && currentTab === 'vitals' && <VitalsScreen />}
        {!activeScreen && currentTab === 'records' && <RecordsScreen />}
        {!activeScreen && currentTab === 'more' && (
          <MoreScreen openLogoutModal={() => setShowLogoutModal(true)} onOpenScreen={handleOpenScreen} />
        )}
      </MobileShell>

      <EmergencySosModal isOpen={showSosModal} onClose={() => setShowSosModal(false)} />
      <LogoutModal isOpen={showLogoutModal} onClose={() => setShowLogoutModal(false)} />
      <NotificationCenterModal isOpen={showNotifications} onClose={() => setShowNotifications(false)} />
    </ErrorBoundary>
  );
}
