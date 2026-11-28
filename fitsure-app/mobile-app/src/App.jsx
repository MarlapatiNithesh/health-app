import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { isNative, toNative } from './native/nativeBridge';
import { enabledMetrics, hasHealthReport } from './utils/healthAccess';
import { MobileShell } from './components/layout/MobileShell';
import { HomeScreen } from './components/screens/HomeScreen';
import { RecordsScreen } from './components/screens/RecordsScreen';
import { MedicinesScreen } from './components/screens/MedicinesScreen';
import { MealsScreen } from './components/screens/MealsScreen';
import { VitalsScreen } from './components/screens/VitalsScreen';
import { MediBotScreen } from './components/screens/MediBotScreen';
import { MoreScreen } from './components/screens/MoreScreen';
import { ProfileScreen } from './components/screens/ProfileScreen';

// Sign-in journey
import LandingScreen from './components/screens/LandingScreen';
import { SignInScreen } from './components/screens/SignInScreen';
import { SignUpScreen } from './components/screens/SignUpScreen';
import ForgotPasswordScreen from './components/screens/ForgotPasswordScreen';
import { GoalScreen } from './components/screens/GoalScreen';
import { HealthAccessScreen } from './components/screens/HealthAccessScreen';

// Other full screens
import BaselineSetupScreen from './components/screens/BaselineSetupScreen';
import FoodOcrScannerScreen from './components/screens/FoodOcrScannerScreen';
import NutritionDashboardScreen from './components/screens/NutritionDashboardScreen';
import CalorieCounterScreen from './components/screens/CalorieCounterScreen';
import HydrationPacingScreen from './components/screens/HydrationPacingScreen';
import DeviceDiagnosticsScreen from './components/screens/DeviceDiagnosticsScreen';
import GuardianSetupScreen from './components/screens/GuardianSetupScreen';
import PhysicianDossierScreen from './components/screens/PhysicianDossierScreen';
import HealthAnalyticsDossierScreen from './components/screens/HealthAnalyticsDossierScreen';
import ClinicalAlarmsScreen from './components/screens/ClinicalAlarmsScreen';
import ClinicalSecurityScreen from './components/screens/ClinicalSecurityScreen';
import MetabolismScreen from './components/screens/MetabolismScreen';
import EmergencyCrisisScreen from './components/screens/EmergencyCrisisScreen';
import AddMedicineScreen from './components/screens/AddMedicineScreen';
import LogoutScreen from './components/screens/LogoutScreen';

// Modals
import { EmergencySosModal } from './components/modals/EmergencySosModal';
import { LogVitalsModal } from './components/modals/LogVitalsModal';
import { OcrScannerModal } from './components/modals/OcrScannerModal';
import { FhirPdfModal } from './components/modals/FhirPdfModal';
import { AddMedicineModal } from './components/modals/AddMedicineModal';
import { LogoutModal } from './components/modals/LogoutModal';
import { NotificationCenterModal } from './components/screens/NotificationCenterModal';
import { HeadsUpNotificationBanner } from './components/notifications/HeadsUpNotificationBanner';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { api } from './services/api';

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
  const { isAuthenticated, member, nativeTelemetry, signIn, refreshMember } = useAuth();

  // After signing in the member may still need to pick a goal and switch on health data.
  // 'checking' waits briefly for the phone to report; 'needed' shows the health screen; 'ok' goes on to Home.
  const [healthGate, setHealthGate] = useState('checking');
  const [currentTab, setCurrentTab] = useState('today');
  const [activeScreen, setActiveScreen] = useState(null);

  const [showSosModal, setShowSosModal] = useState(false);
  const [showLogVitals, setShowLogVitals] = useState(false);
  const [vitalsType, setVitalsType] = useState('glucose');
  const [showOcrModal, setShowOcrModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showAddMedModal, setShowAddMedModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);

  const memberId = member?.id ?? null;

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
      case 'dashboard':
        setActiveScreen(null);
        setCurrentTab('today');
        break;
      case 'records':
        setActiveScreen(null);
        setCurrentTab('records');
        break;
      case 'care':
      case 'medicines':
        setActiveScreen(null);
        setCurrentTab('medicines');
        break;
      case 'meals':
      case 'nutrition':
        setActiveScreen(null);
        setCurrentTab('meals');
        break;
      case 'vitals':
      case 'medibot':
      case 'more':
        setActiveScreen(null);
        setCurrentTab(screenId);
        break;
      case 'emergency_sos':
      case 'sos':
        setShowSosModal(true);
        break;
      case 'add_medicine_modal':
        setShowAddMedModal(true);
        break;
      case 'logout_modal':
      case 'logout':
        setShowLogoutModal(true);
        break;
      case 'ocr_modal':
        setShowOcrModal(true);
        break;
      case 'pdf_modal':
        setShowPdfModal(true);
        break;
      default:
        setActiveScreen(screenId);
        break;
    }
  };

  const handleOpenLogVitals = (type = 'glucose') => {
    setVitalsType(type);
    setShowLogVitals(true);
  };

  const back = () => setActiveScreen(null);

  const renderActiveScreen = () => {
    switch (activeScreen) {
      case 'health_access':
        return <HealthAccessScreen onContinue={() => { setHealthGate('ok'); back(); setCurrentTab('today'); }} />;
      case 'baseline_setup':
        return <BaselineSetupScreen onNavigateNext={back} onOpenScreen={handleOpenScreen} />;
      case 'food_ocr_scanner':
        return <FoodOcrScannerScreen onOpenScreen={handleOpenScreen} onMealLogged={() => setActiveScreen('nutrition_dashboard')} />;
      case 'nutrition_dashboard':
        return <NutritionDashboardScreen onOpenScreen={handleOpenScreen} onOpenScanner={() => setActiveScreen('food_ocr_scanner')} />;
      case 'calorie_counter':
        return <CalorieCounterScreen onOpenScreen={handleOpenScreen} />;
      case 'hydration_pacing':
        return <HydrationPacingScreen onOpenScreen={handleOpenScreen} onOpenSos={() => setShowSosModal(true)} />;
      case 'metabolism':
        return <MetabolismScreen onOpenScreen={handleOpenScreen} />;
      case 'device_diagnostics':
        return <DeviceDiagnosticsScreen onOpenScreen={handleOpenScreen} />;
      case 'guardian_setup':
        return <GuardianSetupScreen onOpenScreen={handleOpenScreen} onOpenSos={() => setShowSosModal(true)} />;
      case 'physician_dossier':
        return <PhysicianDossierScreen onOpenScreen={handleOpenScreen} onOpenSos={() => setShowSosModal(true)} />;
      case 'health_analytics':
        return <HealthAnalyticsDossierScreen onOpenScreen={handleOpenScreen} />;
      case 'clinical_alarms':
        return <ClinicalAlarmsScreen onOpenScreen={handleOpenScreen} />;
      case 'clinical_security':
        return <ClinicalSecurityScreen onOpenScreen={handleOpenScreen} onOpenLogout={() => setShowLogoutModal(true)} />;
      case 'emergency_crisis_screen':
        return <EmergencyCrisisScreen onBack={back} onOpenScreen={handleOpenScreen} />;
      case 'add_medicine_screen':
        return <AddMedicineScreen onBack={back} onOpenScreen={handleOpenScreen} onAddSuccess={() => { back(); setCurrentTab('medicines'); }} />;
      case 'logout_screen':
        return <LogoutScreen onBack={back} onOpenScreen={handleOpenScreen} />;
      case 'profile':
        return <ProfileScreen onBack={back} />;
      default:
        return null;
    }
  };

  // ── Signed out ────────────────────────────────────────────────
  if (!isAuthenticated) {
    return <ErrorBoundary><GuestFlow onSession={handleSession} /></ErrorBoundary>;
  }

  // ── Signed in, but setup is not finished ──────────────────────
  // goal === undefined means the profile has not loaded yet; null means the member has not chosen one.
  if (member && member.goal === undefined) {
    return <ErrorBoundary><Frame><p className="m-auto text-sm text-slate-400">Loading your account…</p></Frame></ErrorBoundary>;
  }
  if (member && !member.goal) {
    return (
      <ErrorBoundary>
        <Frame><GoalScreen initialName={member.fullName} onDone={() => refreshMember()} /></Frame>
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
  return (
    <ErrorBoundary>
      {activeScreen ? (
        <Frame>{renderActiveScreen()}</Frame>
      ) : (
        <MobileShell
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          openSosModal={() => setShowSosModal(true)}
          openNotificationsModal={() => setShowNotifications(true)}
        >
          {(currentTab === 'today' || currentTab === 'home') && (
            <HomeScreen
              openSosModal={() => setShowSosModal(true)}
              openNotificationsModal={() => setShowNotifications(true)}
              onOpenScreen={handleOpenScreen}
            />
          )}
          {currentTab === 'records' && (
            <RecordsScreen openOcrModal={() => setShowOcrModal(true)} openPdfModal={() => setShowPdfModal(true)} onOpenScreen={handleOpenScreen} />
          )}
          {(currentTab === 'care' || currentTab === 'medicines') && (
            <MedicinesScreen openAddMedModal={() => setShowAddMedModal(true)} onOpenScreen={handleOpenScreen} />
          )}
          {currentTab === 'meals' && (
            <MealsScreen onBack={() => setCurrentTab('today')} onOpenScreen={handleOpenScreen} />
          )}
          {currentTab === 'vitals' && (
            <VitalsScreen openLogVitals={handleOpenLogVitals} onOpenScreen={handleOpenScreen} />
          )}
          {currentTab === 'medibot' && (
            <MediBotScreen openSosModal={() => setShowSosModal(true)} openPdfModal={() => setShowPdfModal(true)} onOpenScreen={handleOpenScreen} />
          )}
          {currentTab === 'more' && (
            <MoreScreen openPdfModal={() => setShowPdfModal(true)} openLogoutModal={() => setShowLogoutModal(true)} onOpenScreen={handleOpenScreen} />
          )}

          <HeadsUpNotificationBanner
            onOpenNotificationCenter={() => setShowNotifications(true)}
            onActionClick={async (notif, label) => {
              try {
                await api.executeNotificationAction?.(notif.id, label);
              } catch (e) {
                console.warn('Action error:', e);
              }
            }}
          />
        </MobileShell>
      )}

      <EmergencySosModal isOpen={showSosModal} onClose={() => setShowSosModal(false)} />
      <LogVitalsModal isOpen={showLogVitals} initialType={vitalsType} onClose={() => setShowLogVitals(false)} />
      <OcrScannerModal isOpen={showOcrModal} onClose={() => setShowOcrModal(false)} onImportSuccess={() => setCurrentTab('medicines')} />
      <FhirPdfModal isOpen={showPdfModal} onClose={() => setShowPdfModal(false)} />
      <AddMedicineModal isOpen={showAddMedModal} onClose={() => setShowAddMedModal(false)} onAddSuccess={() => setCurrentTab('medicines')} />
      <LogoutModal isOpen={showLogoutModal} onClose={() => setShowLogoutModal(false)} />
      <NotificationCenterModal isOpen={showNotifications} onClose={() => setShowNotifications(false)} />
    </ErrorBoundary>
  );
}
