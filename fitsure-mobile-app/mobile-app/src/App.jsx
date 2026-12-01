import React, { useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { AuthScreen } from './components/screens/AuthScreen';
import { MobileShell } from './components/layout/MobileShell';
import { HomeScreen } from './components/screens/HomeScreen';
import { RecordsScreen } from './components/screens/RecordsScreen';
import { CareScreen } from './components/screens/CareScreen';
import { VitalsScreen } from './components/screens/VitalsScreen';
import { MediBotScreen } from './components/screens/MediBotScreen';
import { MoreScreen } from './components/screens/MoreScreen';

// All 28 Stitch Dedicated Screens
import LandingScreen from './components/screens/LandingScreen';
import SignupFlow from './components/screens/SignupFlow';
import { GoalGate } from './components/common/GoalGate';
import CaresyncSignupScreen from './components/screens/CaresyncSignupScreen';
import ForgotPasswordScreen from './components/screens/ForgotPasswordScreen';
import BaselineSetupScreen from './components/screens/BaselineSetupScreen';
import WearableSyncScreen from './components/screens/WearableSyncScreen';
import LaunchTransitionScreen from './components/screens/LaunchTransitionScreen';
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
import { ProfileScreen } from './components/screens/ProfileScreen';

// Modals
import { EmergencySosModal } from './components/modals/EmergencySosModal';
import { LogVitalsModal } from './components/modals/LogVitalsModal';
import { OcrScannerModal } from './components/modals/OcrScannerModal';
import { FhirPdfModal } from './components/modals/FhirPdfModal';
import { AddMedicineModal } from './components/modals/AddMedicineModal';
import { LogoutModal } from './components/modals/LogoutModal';
import { NotificationCenterModal } from './components/screens/NotificationCenterModal';
import { HeadsUpNotificationBanner } from './components/notifications/HeadsUpNotificationBanner';
import { VoiceAlertModal } from './components/common/VoiceAlertModal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { HealthPermissionsModal } from './components/common/HealthPermissionsModal';
import { AboutYouGate, aboutYouMissing, aboutYouSkipKey } from './components/common/AboutYouGate';
import { getHealthConsentStorageKeys, getHealthMemberId } from './utils/healthConsent';
import { api, DATA_CHANGED_EVENT } from './services/api';
import { voiceAlertService } from './services/voiceAlertService';

export default function App() {
  const { isAuthenticated, member, token } = useAuth();
  const [currentTab, setCurrentTab] = useState('today');
  // If user is already authenticated with a saved session, go straight to the dashboard tabs!
  const [activeScreen, setActiveScreen] = useState(() => (isAuthenticated ? null : 'landing'));

  // Sync activeScreen if user logs in or out
  useEffect(() => {
    if (isAuthenticated && (activeScreen === 'landing' || activeScreen === 'auth' || activeScreen === 'signup_dedicated')) {
      setActiveScreen(null);
    }
  }, [isAuthenticated]);

  // A login that has ended (expired for good, signed out, account removed) goes back to sign-in
  useEffect(() => {
    if (!isAuthenticated && activeScreen === null) setActiveScreen('auth');
  }, [isAuthenticated, activeScreen]);

  // Health access: after sign-up (or the first time an existing member opens the app) the person chooses
  // which phone health types to share, then the phone shows its own permission sheet for exactly those.
  const [showHealthSetup, setShowHealthSetup] = useState(false);
  const [scannerMeal, setScannerMeal] = useState(null); // which meal the scanner opens for (breakfast, lunch...)
  const healthMemberId = getHealthMemberId(member);
  // Getting started continues where the person left off: the body details come before the health sheet, and come back after closing the app
  const [aboutSkipped, setAboutSkipped] = useState(false);
  useEffect(() => { try { setAboutSkipped(localStorage.getItem(aboutYouSkipKey(healthMemberId)) === 'true'); } catch { setAboutSkipped(false); } }, [healthMemberId]);
  const needsGoal = isAuthenticated && activeScreen === null && 'heightCm' in (member || {}) && !member?.goal;
  const needsAbout = isAuthenticated && activeScreen === null && 'heightCm' in (member || {}) && aboutYouMissing(member) && !aboutSkipped;
  let healthConfigured = false;
  try { healthConfigured = localStorage.getItem(getHealthConsentStorageKeys(healthMemberId).configured) === 'true'; } catch { /* ignore */ }
  useEffect(() => {
    if (!isAuthenticated || !member || activeScreen !== null || needsAbout || needsGoal) return;
    try {
      if (localStorage.getItem(getHealthConsentStorageKeys(healthMemberId).configured) !== 'true') setShowHealthSetup(true);
    } catch {}
  }, [isAuthenticated, member, activeScreen, healthMemberId, needsAbout, needsGoal]);

  // Home (or any screen) can ask for the health sheet again when sharing is off: signed-up members are reminded, not forced
  useEffect(() => {
    const open = () => setShowHealthSetup(true);
    window.addEventListener('fitsure:open-health-permissions', open);
    return () => window.removeEventListener('fitsure:open-health-permissions', open);
  }, []);

  // Modals state
  const [showSosModal, setShowSosModal] = useState(false);
  const [showLogVitals, setShowLogVitals] = useState(false);
  const [vitalsType, setVitalsType] = useState('glucose');
  const activeTabId = currentTab === 'home' ? 'today' : currentTab;
  const [openedTabs, setOpenedTabs] = useState({ today: true });
  useEffect(() => { setOpenedTabs((v) => (v[activeTabId] ? v : { ...v, [activeTabId]: true })); }, [activeTabId]);
  // a tab is built the first time it is opened and then only hidden
  const pane = (id, node) => ((openedTabs[id] || activeTabId === id)
    ? <div key={id} className={activeTabId === id ? '' : 'hidden'}>{node}</div>
    : null);
  const [showOcrModal, setShowOcrModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showAddMedModal, setShowAddMedModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [activeVoiceAlert, setActiveVoiceAlert] = useState(null); // { type, title, subtitle, notif }

  const voiceTypeForNotif = (notif) => {
    const cat = notif?.category || '';
    if (notif?.priority === 'critical' || cat === 'emergency_protocol' || cat === 'safety_alert' || cat === 'health_alert') {
      return 'emergency';
    }
    if (cat === 'nutrition_reminder' || cat === 'hydration_reminder') {
      return 'meal';
    }
    return 'medicine';
  };

  const openVoiceForNotification = (notif) => {
    if (!notif) return;
    setActiveVoiceAlert({
      type: voiceTypeForNotif(notif),
      title: notif.title || 'Medicine Reminder',
      subtitle: notif.body || '',
      notif,
    });
  };

  const isMealNotif = (notif) =>
    notif?.metadata?.taskKind === 'meal' || notif?.category === 'nutrition_reminder';

  const handleNotificationAction = async (notif, label) => {
    if (!notif) return;
    const isTest = String(notif.id || '').startsWith('test-');
    try {
      if (!isTest && notif.sourceType === 'care_task' && notif.sourceRefId && /take|taken|mark|done|ले लिया|खा लिया/i.test(label || '')) {
        if (isMealNotif(notif)) {
          await api.completeCareMeal(notif.sourceRefId);
        } else {
          await api.takeCareDose(notif.sourceRefId);
        }
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      } else if (!isTest) {
        await api.executeNotificationAction?.(notif.id, label);
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      }
    } catch (e) {
      console.warn('Notification action error:', e);
    } finally {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: notif.sourceRefId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    }
  };

  const resolveVoiceOutcome = async (notif, outcome) => {
    const isTest = String(notif?.id || '').startsWith('test-');
    const meal = isMealNotif(notif);
    try {
      if (!isTest && notif?.sourceType === 'care_task' && notif?.sourceRefId) {
        if (outcome === 'TAKE') {
          await (meal ? api.completeCareMeal(notif.sourceRefId) : api.takeCareDose(notif.sourceRefId));
        } else if (outcome === 'NOT_TAKEN' || outcome === 'SNOOZE') {
          await (meal ? api.snoozeCareMeal(notif.sourceRefId, 15) : api.snoozeCareDose(notif.sourceRefId, 15));
        } else if (outcome === 'SKIP') {
          await (meal ? api.skipCareMeal(notif.sourceRefId) : api.skipCareDose(notif.sourceRefId));
        }
      }
      if (!isTest && notif?.id) {
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      }
    } catch (e) {
      console.warn(`Voice ${outcome} failed:`, e);
    } finally {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif?.id, sourceRefId: notif?.sourceRefId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
    }
  };

  // Listen for manual/test voice triggers (e.g. from MoreScreen settings)
  useEffect(() => {
    const onTriggerVoice = (e) => {
      if (e?.detail) openVoiceForNotification(e.detail);
    };
    window.addEventListener('fitsure:trigger-voice-alert', onTriggerVoice);
    return () => window.removeEventListener('fitsure:trigger-voice-alert', onTriggerVoice);
  }, []);

  // Live homepage & app-wide notification watcher (polls every 20s and auto-pops banner + voice)
  useEffect(() => {
    if (!isAuthenticated || !member?.id || activeScreen !== null || needsAbout || needsGoal) return;

    const storageKey = `fitsure:seen_notif_ids:${member.id}`;
    const readSeenIds = () => {
      try {
        const raw = localStorage.getItem(storageKey);
        return raw ? new Set(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    };
    const saveSeenIds = (set) => {
      try {
        localStorage.setItem(storageKey, JSON.stringify([...set].slice(-100)));
      } catch {}
    };

    // Request browser notification permission softly once if available
    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'default') {
      try { window.Notification.requestPermission().catch(() => {}); } catch {}
    }

    let cancelled = false;

    const checkNotifications = async () => {
      try {
        const res = await api.getNotifications({ limit: 20 });
        if (cancelled) return;
        const list = res?.notifications || [];
        const unread = list.filter((n) => n.status !== 'read' && n.status !== 'dismissed' && n.status !== 'suppressed');
        setUnreadNotifCount(unread.length);

        let seen = readSeenIds();
        const isFirstSeed = seen === null;
        if (isFirstSeed) seen = new Set();

        const nowMs = Date.now();
        // On first load, only pop unread items created within the last 10 minutes; mark older ones seen
        const freshUnread = [];
        for (const n of unread) {
          if (seen.has(n.id)) continue;
          const createdMs = Date.parse(n.createdAt || n.created_at || '') || nowMs;
          const ageMs = nowMs - createdMs;
          if (isFirstSeed && ageMs > 10 * 60_000) {
            seen.add(n.id);
          } else {
            freshUnread.push(n);
          }
        }

        if (freshUnread.length > 0) {
          freshUnread.forEach((n) => seen.add(n.id));
          saveSeenIds(seen);

          const latest = freshUnread[0];
          // 1. Pop the FitSure homepage heads-up banner
          window.dispatchEvent(new CustomEvent('newLiveNotification', { detail: latest }));

          // 2. Browser OS notification if granted
          if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
            try {
              new window.Notification(latest.title, { body: latest.body });
            } catch {}
          }

          // 3. Auto-open Voice Alert (chime + Hindi/English voice + 8s listener) when enabled
          // Pre-reminders (T-15m) play a gentle chime on the banner without interrupting with the full modal
          const vs = voiceAlertService.getSettings();
          const isPreReminder = latest.metadata?.phase === 'pre_reminder';
          const isVoiceWorthy =
            latest.priority === 'critical' ||
            latest.priority === 'high' ||
            ['medication_reminder', 'chrono_regimen', 'emergency_protocol', 'safety_alert', 'health_alert', 'nutrition_reminder'].includes(latest.category);

          if (vs.enabled && isPreReminder) {
            voiceAlertService.playChime(voiceTypeForNotif(latest));
          } else if (vs.enabled && vs.autoPlayOnPush && isVoiceWorthy) {
            openVoiceForNotification(latest);
          }
        } else if (isFirstSeed) {
          saveSeenIds(seen);
        }
      } catch {
        // silent network retry next tick
      }
    };

    const initialTimer = setTimeout(checkNotifications, 1500);
    const pollTimer = setInterval(checkNotifications, 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkNotifications();
    };
    const onDataChanged = () => checkNotifications();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(DATA_CHANGED_EVENT, onDataChanged);
    window.addEventListener('fitsure:notifications-updated', onDataChanged);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(DATA_CHANGED_EVENT, onDataChanged);
      window.removeEventListener('fitsure:notifications-updated', onDataChanged);
    };
  }, [isAuthenticated, member?.id, activeScreen, needsAbout, needsGoal]);

  // Screen routing handler
  const handleOpenScreen = (screenId) => {
    switch (screenId) {
      case 'home':
      case 'today':
      case 'dashboard':
      case 'records':
      case 'care':
      case 'vitals':
      case 'medibot':
      case 'more':
        // These tabs show the member's own data, so they need a real signed-in session.
        if (!isAuthenticated) {
          setActiveScreen('auth');
          break;
        }
        setActiveScreen(null);
        setCurrentTab(screenId === 'home' || screenId === 'dashboard' ? 'today' : screenId);
        break;
      case 'add_medicine':
        setShowAddMedModal(true);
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
        // "food_ocr_scanner:lunch" opens the scanner for lunch
        if (typeof screenId === 'string' && screenId.startsWith('food_ocr_scanner')) {
          setScannerMeal(screenId.split(':')[1] || null);
          setActiveScreen('food_ocr_scanner');
        } else {
          setActiveScreen(screenId);
        }
        break;
    }
  };

  const handleOpenLogVitals = (type = 'glucose') => {
    setVitalsType(type);
    setShowLogVitals(true);
  };

  // Render standalone Stitch screens when selected
  const renderActiveScreen = () => {
    switch (activeScreen) {
      case 'landing':
        return (
          <LandingScreen
            onGetStarted={() => setActiveScreen('signup_dedicated')}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'signup_dedicated':
        return (
          <SignupFlow onOpenScreen={handleOpenScreen} />
        );
      case 'signup_caresync':
        return (
          <CaresyncSignupScreen
            onNavigateNext={() => setActiveScreen('baseline_setup')}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'forgot_password':
        return (
          <ForgotPasswordScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'baseline_setup':
        return (
          <BaselineSetupScreen
            onNavigateNext={() => setActiveScreen('wearable_sync')}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'wearable_sync':
        return (
          <WearableSyncScreen
            onNavigateNext={() => setActiveScreen('launch_transition')}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'launch_transition':
        return (
          <LaunchTransitionScreen
            onLaunchDashboard={() => {
              setActiveScreen(null);
              setCurrentTab('today');
            }}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'food_ocr_scanner':
        return (
          <FoodOcrScannerScreen
            key={scannerMeal || 'auto'}
            initialMealType={scannerMeal}
            onOpenScreen={handleOpenScreen}
            onMealLogged={() => setActiveScreen('nutrition_dashboard')}
          />
        );
      case 'nutrition_dashboard':
        return (
          <NutritionDashboardScreen
            onOpenScreen={handleOpenScreen}
            onOpenScanner={() => setActiveScreen('food_ocr_scanner')}
          />
        );
      case 'meal_history':
        return (
          <NutritionDashboardScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'calorie_counter':
        return (
          <CalorieCounterScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'hydration_pacing':
        return (
          <HydrationPacingScreen
            onOpenScreen={handleOpenScreen}
            onOpenSos={() => setShowSosModal(true)}
          />
        );
      case 'metabolism':
        return (
          <MetabolismScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'device_diagnostics':
        return (
          <DeviceDiagnosticsScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'guardian_setup':
        return (
          <GuardianSetupScreen
            onOpenScreen={handleOpenScreen}
            onOpenSos={() => setShowSosModal(true)}
          />
        );
      case 'physician_dossier':
        return (
          <PhysicianDossierScreen
            onOpenScreen={handleOpenScreen}
            onOpenSos={() => setShowSosModal(true)}
          />
        );
      case 'health_analytics':
        return (
          <HealthAnalyticsDossierScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'clinical_alarms':
        return (
          <ClinicalAlarmsScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'clinical_security':
        return (
          <ClinicalSecurityScreen
            onOpenScreen={handleOpenScreen}
            onOpenLogout={() => setShowLogoutModal(true)}
          />
        );
      case 'emergency_crisis_screen':
        return (
          <EmergencyCrisisScreen
            onBack={() => setActiveScreen(null)}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'add_medicine_screen':
        return (
          <AddMedicineScreen
            onBack={() => setActiveScreen(null)}
            onOpenScreen={handleOpenScreen}
            onAddSuccess={() => {
              setActiveScreen(null);
              setCurrentTab('care');
            }}
          />
        );
      case 'logout_screen':
        return (
          <LogoutScreen
            onBack={() => setActiveScreen(null)}
            onOpenScreen={handleOpenScreen}
          />
        );
      case 'profile':
        return (
          <ProfileScreen
            onBack={() => setActiveScreen(null)}
          />
        );
      case 'auth':
        return (
          <AuthScreen
            onOpenScreen={handleOpenScreen}
          />
        );
      default:
        return null;
    }
  };

  return (
    <ErrorBoundary>
      {activeScreen ? (
        activeScreen === 'landing' ? (
          <div className="relative min-h-screen bg-[#f7fee7] flex justify-center items-center select-none">
            <LandingScreen
              onGetStarted={() => setActiveScreen('signup_dedicated')}
              onOpenScreen={handleOpenScreen}
            />
          </div>
        ) : (
          <div className="relative min-h-screen bg-[#ECEEF2] flex justify-center items-start p-0 sm:py-6">
            <div className="w-full max-w-[430px] min-h-screen sm:min-h-0 sm:h-[874px] sm:max-h-[92vh] bg-white border-x border-[#e2e8f0] sm:border-2 sm:border-slate-300 sm:rounded-[36px] shadow-xl flex flex-col overflow-y-auto">
              {renderActiveScreen()}
            </div>
          </div>
        )
      ) : (
        <MobileShell
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          openSosModal={() => setShowSosModal(true)}
          openNotificationsModal={() => setShowNotifications(true)}
          unreadNotifCount={unreadNotifCount}
        >
          {/* The tabs stay alive once opened (hidden, not removed), so coming back shows what you left and nothing is fetched again
              unless something changed. Screens refresh themselves when their data changes. */}
          {pane('today', (
            <HomeScreen
              openLogVitals={handleOpenLogVitals}
              openSosModal={() => setShowSosModal(true)}
              openOcrModal={() => setShowOcrModal(true)}
              openPdfModal={() => setShowPdfModal(true)}
              openNotificationsModal={() => setShowNotifications(true)}
              navigateToTab={(tab) => setCurrentTab(tab)}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {pane('records', (
            <RecordsScreen
              openOcrModal={() => setShowOcrModal(true)}
              openPdfModal={() => setShowPdfModal(true)}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {pane('care', (
            <CareScreen
              openAddMedModal={() => setShowAddMedModal(true)}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {pane('vitals', (
            <VitalsScreen
              openLogVitals={handleOpenLogVitals}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {pane('medibot', (
            <MediBotScreen
              openSosModal={() => setShowSosModal(true)}
              openPdfModal={() => setShowPdfModal(true)}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {pane('more', (
            <MoreScreen
              openPdfModal={() => setShowPdfModal(true)}
              openLogoutModal={() => setShowLogoutModal(true)}
              onOpenScreen={handleOpenScreen}
            />
          ))}

          {/* System Heads-Up Notification Banner */}
          <HeadsUpNotificationBanner
            onOpenNotificationCenter={() => setShowNotifications(true)}
            onActionClick={handleNotificationAction}
            onVoiceClick={openVoiceForNotification}
          />
        </MobileShell>
      )}

      {!needsAbout && needsGoal && <GoalGate />}
      {needsAbout && <AboutYouGate onSkip={() => { try { localStorage.setItem(aboutYouSkipKey(healthMemberId), 'true'); } catch { /* kept for this visit only */ } setAboutSkipped(true); }} />}

      {/* Global Modals */}
      <HealthPermissionsModal
        isOpen={showHealthSetup}
        isSignupFlow={!healthConfigured}
        memberId={healthMemberId}
        authToken={token}
        onGranted={() => setShowHealthSetup(false)}
        onClose={() => setShowHealthSetup(false)}
      />

      <EmergencySosModal
        isOpen={showSosModal}
        onClose={() => setShowSosModal(false)}
      />

      <LogVitalsModal
        isOpen={showLogVitals}
        initialType={vitalsType}
        onClose={() => setShowLogVitals(false)}
      />

      <OcrScannerModal
        isOpen={showOcrModal}
        onClose={() => setShowOcrModal(false)}
      />

      <FhirPdfModal
        isOpen={showPdfModal}
        onClose={() => setShowPdfModal(false)}
      />

      <AddMedicineModal
        isOpen={showAddMedModal}
        onClose={() => setShowAddMedModal(false)}
        onAddSuccess={() => setCurrentTab('care')}
      />

      <LogoutModal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
      />

      <NotificationCenterModal
        isOpen={showNotifications}
        onClose={() => setShowNotifications(false)}
        onVoiceTrigger={openVoiceForNotification}
      />

      {activeVoiceAlert && (
        <VoiceAlertModal
          isOpen={Boolean(activeVoiceAlert)}
          type={activeVoiceAlert.type}
          title={activeVoiceAlert.title}
          subtitle={activeVoiceAlert.subtitle}
          data={activeVoiceAlert.notif}
          onTake={(notif) => resolveVoiceOutcome(notif, 'TAKE')}
          onNotTaken={(notif) => resolveVoiceOutcome(notif, 'NOT_TAKEN')}
          onSnooze={(notif) => resolveVoiceOutcome(notif, 'SNOOZE')}
          onSkip={(notif) => resolveVoiceOutcome(notif, 'SKIP')}
          onSos={() => {
            setActiveVoiceAlert(null);
            setShowSosModal(true);
          }}
          onClose={() => setActiveVoiceAlert(null)}
        />
      )}
    </ErrorBoundary>
  );
}
