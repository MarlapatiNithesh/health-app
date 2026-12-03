import React, { useEffect, useRef, useState } from 'react';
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
import GuardianDashboardScreen from './components/screens/GuardianDashboardScreen';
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
import { NotificationCenterModal, isTodayOrActiveEmergency } from './components/screens/NotificationCenterModal';
import { HeadsUpNotificationBanner } from './components/notifications/HeadsUpNotificationBanner';
import { VoiceAlertModal } from './components/common/VoiceAlertModal';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { HealthPermissionsModal } from './components/common/HealthPermissionsModal';
import { AboutYouGate, aboutYouMissing, aboutYouSkipKey } from './components/common/AboutYouGate';
import { getHealthConsentStorageKeys, getHealthMemberId } from './utils/healthConsent';
import { api, DATA_CHANGED_EVENT, localDateKey, prefetchEndpoints } from './services/api';
import { TabActiveContext } from './hooks/useLiveData';
import { voiceAlertService } from './services/voiceAlertService';
import { toNative } from './native/nativeBridge';

export default function App() {
  const { isAuthenticated, member, token } = useAuth();
  const isGuardianAccount = member?.primaryRole === 'guardian';
  const [guardianMode, setGuardianMode] = useState(false);
  const [guardianPatientId, setGuardianPatientId] = useState(null);
  const [currentTab, setCurrentTab] = useState('today');
  // If user is already authenticated with a saved session, go straight to the dashboard tabs!
  const [activeScreen, setActiveScreen] = useState(() => (isAuthenticated ? null : 'landing'));

  // Sync activeScreen if user logs in or out
  useEffect(() => {
    if (isAuthenticated && (activeScreen === 'landing' || activeScreen === 'auth' || activeScreen === 'signup_dedicated')) {
      setActiveScreen(null);
    }
    if (isAuthenticated && isGuardianAccount) {
      setGuardianMode(true);
    }
    if (!isAuthenticated) {
      setGuardianMode(false);
    }
  }, [isAuthenticated, isGuardianAccount]);

  useEffect(() => {
    const openGuardian = (e) => {
      setGuardianPatientId(e?.detail?.patientId || null);
      setActiveScreen(null);
      setGuardianMode(true);
    };
    window.addEventListener('fitsure:open-guardian-mode', openGuardian);
    return () => window.removeEventListener('fitsure:open-guardian-mode', openGuardian);
  }, []);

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
  const inGuardianShell = isGuardianAccount || guardianMode;
  const needsGoal = !inGuardianShell && isAuthenticated && activeScreen === null && 'heightCm' in (member || {}) && !member?.goal;
  const needsAbout = !inGuardianShell && isAuthenticated && activeScreen === null && 'heightCm' in (member || {}) && aboutYouMissing(member) && !aboutSkipped;
  let healthConfigured = false;
  try { healthConfigured = localStorage.getItem(getHealthConsentStorageKeys(healthMemberId).configured) === 'true'; } catch { /* ignore */ }
  useEffect(() => {
    if (inGuardianShell || !isAuthenticated || !member || activeScreen !== null || needsAbout || needsGoal) return;
    try {
      if (localStorage.getItem(getHealthConsentStorageKeys(healthMemberId).configured) !== 'true') setShowHealthSetup(true);
    } catch {}
  }, [inGuardianShell, isAuthenticated, member, activeScreen, healthMemberId, needsAbout, needsGoal]);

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
  // a tab is built the first time it is opened and then only hidden (paused from background reload storms)
  const pane = (id, node) => ((openedTabs[id] || activeTabId === id)
    ? (
      <div key={id} className={activeTabId === id ? '' : 'hidden'}>
        <TabActiveContext.Provider value={activeTabId === id && activeScreen === null && !inGuardianShell}>
          {node}
        </TabActiveContext.Provider>
      </div>
    )
    : null);
  const [showOcrModal, setShowOcrModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showAddMedModal, setShowAddMedModal] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [guardianQuickAction, setGuardianQuickAction] = useState(null);
  const seenNotifIds = useRef(new Set());
  const firstNotifPoll = useRef(true);
  const [activeVoiceAlert, setActiveVoiceAlert] = useState(null); // { type, title, subtitle, notif }

  const isGuardianPush = (notif) => {
    const st = String(notif?.sourceType || '');
    const mt = String(notif?.metadata?.type || '');
    return st.startsWith('guardian_') || mt.startsWith('guardian_');
  };

  const routeGuardianNotification = (notif) => {
    const meta = notif?.metadata || {};
    const targetPatientId = meta.patientId || notif?.sourceRefId || null;
    const nType = String(meta.type || notif?.sourceType || '');
    if (targetPatientId) setGuardianPatientId(targetPatientId);
    setActiveScreen(null);
    setGuardianMode(true);
    setShowNotifications(false);
    if (nType === 'guardian_sos') {
      setGuardianQuickAction({ ts: Date.now(), type: 'sos', patientId: targetPatientId });
    } else if (nType === 'guardian_refill' || nType === 'guardian_low_medicine' || nType === 'guardian_watch') {
      setGuardianQuickAction({ ts: Date.now(), type: 'pharmacy', patientId: targetPatientId });
    } else {
      setGuardianQuickAction({ ts: Date.now(), type: 'alerts', patientId: targetPatientId });
    }
  };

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
    if (isGuardianPush(notif)) {
      routeGuardianNotification(notif);
      return;
    }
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
    if (isGuardianPush(notif)) {
      if (!String(notif.id || '').startsWith('test-') && !String(notif.id || '').startsWith('dose_')) {
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      }
      routeGuardianNotification(notif);
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      return;
    }
    const isTest = String(notif.id || '').startsWith('test-');
    const doseId = notif.doseId || notif.sourceRefId;
    try {
      if (!isTest && (notif.doseId || notif.sourceType === 'care_task') && doseId && /take|taken|mark|done|ले लिया|खा लिया/i.test(label || '')) {
        if (isMealNotif(notif)) {
          await api.completeCareMeal(doseId);
        } else {
          await api.takeCareDose(doseId);
          toNative('CANCEL_DOSE_ALARMS', { doseId });
        }
        if (!String(notif.id || '').startsWith('dose_')) {
          await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
        }
      } else if (!isTest && !String(notif.id || '').startsWith('dose_')) {
        await api.executeNotificationAction?.(notif.id, label);
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      }
    } catch (e) {
      console.warn('Notification action error:', e);
    } finally {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif.id, sourceRefId: doseId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-changed'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
    }
  };

  const resolveVoiceOutcome = async (notif, outcome) => {
    const isTest = String(notif?.id || '').startsWith('test-');
    const meal = isMealNotif(notif);
    const doseId = notif?.doseId || notif?.sourceRefId;
    try {
      if (!isTest && (notif?.doseId || notif?.sourceType === 'care_task') && doseId) {
        if (outcome === 'TAKE') {
          await (meal ? api.completeCareMeal(doseId) : api.takeCareDose(doseId));
          if (!meal) toNative('CANCEL_DOSE_ALARMS', { doseId });
        } else if (outcome === 'NOT_TAKEN' || outcome === 'SNOOZE') {
          await (meal ? api.snoozeCareMeal(doseId, 15) : api.snoozeCareDose(doseId, 15));
        } else if (outcome === 'SKIP') {
          await (meal ? api.skipCareMeal(doseId) : api.skipCareDose(doseId));
          if (!meal) toNative('CANCEL_DOSE_ALARMS', { doseId });
        }
      }
      if (!isTest && notif?.id && !String(notif.id).startsWith('dose_')) {
        await api.recordNotificationEngagement(notif.id, 'dismissed').catch(() => {});
      }
    } catch (e) {
      console.warn(`Voice ${outcome} failed:`, e);
    } finally {
      window.dispatchEvent(new CustomEvent('fitsure:dismiss-heads-up', { detail: { id: notif?.id, sourceRefId: doseId } }));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-changed'));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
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

  // Handle /verify-email?token=<code> links opened directly in the browser or webview
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search || '');
    const token = params.get('token');
    if (token && window.location.pathname.includes('verify-email')) {
      api.verifyEmail(token)
        .then(() => {
          if (typeof updateMemberProfile === 'function') updateMemberProfile({ emailVerified: true });
          window.history.replaceState({}, '', '/app/');
        })
        .catch(() => {});
    }
  }, []);

  // Live notification watcher: deduplicated bell badge + Expo native dose alarms + heads-up banner + bilingual voice readout
  useEffect(() => {
    if (!isAuthenticated || !member?.id || activeScreen !== null || needsAbout || needsGoal) {
      if (!isAuthenticated) {
        seenNotifIds.current.clear();
        firstNotifPoll.current = true;
        setUnreadNotifCount(0);
      }
      return undefined;
    }

    const storeKey = `fitsure_seen_notifs_${healthMemberId || member.id || 'me'}`;
    const loadSeenStore = () => {
      try {
        const raw = JSON.parse(localStorage.getItem(storeKey) || '{}');
        return {
          ids: Array.isArray(raw.ids) ? raw.ids : [],
          sem: raw.sem && typeof raw.sem === 'object' ? raw.sem : {},
        };
      } catch {
        return { ids: [], sem: {} };
      }
    };
    const saveSeenStore = (store) => {
      try {
        localStorage.setItem(storeKey, JSON.stringify({
          ids: store.ids.slice(-120),
          sem: store.sem,
        }));
      } catch {}
    };
    for (const id of loadSeenStore().ids) seenNotifIds.current.add(id);

    if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'default') {
      try { window.Notification.requestPermission().catch(() => {}); } catch {}
    }

    let cancelled = false;
    const checkAlerts = async () => {
      try {
        const [notifRes, careRes] = await Promise.all([
          api.getNotifications({ limit: 30 }).catch(() => ({ notifications: [] })),
          inGuardianShell ? Promise.resolve(null) : api.getCarePlan().catch(() => null),
        ]);
        if (cancelled) return;
        const itemsRaw = (notifRes?.notifications || []).filter(
          (n) => n.status !== 'suppressed' && n.status !== 'failed' && isTodayOrActiveEmergency(n)
        );
        // Isolate patient notifications from guardian-only notifications in each shell
        const items = itemsRaw.filter((n) => (inGuardianShell ? isGuardianPush(n) : !isGuardianPush(n)));
        const allMedItems = careRes?.medication?.items || [];
        const dueMeds = allMedItems.filter((d) => d.status === 'due' || d.status === 'overdue');
        const unreadRaw = items.filter((n) => n.status !== 'read' && n.status !== 'dismissed');

        // Collapse multiple reminders/escalations for the exact same entity -> strictly 1 notification per missing medicine/meal/alert
        const seenAlertKeys = new Set();
        const unreadDoseIds = new Set();
        const unreadUnique = [];
        for (const n of unreadRaw) {
          const isGuardian = isGuardianPush(n);
          let key = null;
          if (n.sourceType === 'care_task' && n.sourceRefId) {
            key = `care:${n.sourceRefId}`;
            unreadDoseIds.add(n.sourceRefId);
          } else if (isGuardian) {
            const m = n.metadata || {};
            key = `guardian:${m.patientId || n.sourceRefId || ''}:${m.doseId || m.mealTaskId || m.medicineName || m.subject || m.triggerKey || n.sourceType || n.id}`;
          }
          if (key) {
            if (seenAlertKeys.has(key)) continue;
            seenAlertKeys.add(key);
          }
          unreadUnique.push(n);
        }
        const uncoveredDueMeds = dueMeds.filter((d) => !unreadDoseIds.has(d.id));
        setUnreadNotifCount(unreadUnique.length + uncoveredDueMeds.length);

        if (allMedItems.length > 0 && typeof window !== 'undefined' && window.ReactNativeWebView) {
          try {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'SCHEDULE_DOSE_ALARMS',
              doses: allMedItems,
            }));
          } catch {}
        }

        const nowMs = Date.now();
        const store = loadSeenStore();
        const freshNotif = unreadUnique.find((n) => Boolean(n.id && !seenNotifIds.current.has(n.id)));
        const activeDoseNotificationExists = (doseId) => unreadUnique.some((n) => n.sourceRefId === doseId);
        const isSyntheticCoolingDown = (doseId) => {
          const ts = Number(store.sem[`dose:${doseId}`] || 0);
          return ts > 0 && (nowMs - ts) < 25 * 60_000;
        };
        const freshDueDose = dueMeds.find((d) => (
          d.id && !activeDoseNotificationExists(d.id) && !seenNotifIds.current.has(`dose_${d.id}`) && !isSyntheticCoolingDown(d.id)
        ));

        for (const n of items) if (n.id) seenNotifIds.current.add(n.id);
        for (const d of dueMeds) if (d.id) seenNotifIds.current.add(`dose_${d.id}`);
        store.ids = Array.from(seenNotifIds.current);

        const isVeryRecent = (iso) => iso && (nowMs - new Date(iso).getTime()) < 5 * 60_000;
        let dispatched = null;

        if (freshNotif && (!firstNotifPoll.current || freshNotif.priority === 'critical' || freshNotif.priority === 'high' || isVeryRecent(freshNotif.createdAt || freshNotif.created_at))) {
          if (freshNotif.sourceRefId) store.sem[`dose:${freshNotif.sourceRefId}`] = nowMs;
          dispatched = freshNotif;
        } else if (freshDueDose && (!firstNotifPoll.current || (freshDueDose.minutesOverdue ?? 99) <= 15)) {
          store.sem[`dose:${freshDueDose.id}`] = nowMs;
          const medName = freshDueDose.name || freshDueDose.title || 'Medicine';
          const medNote = freshDueDose.note || freshDueDose.instructions || '';
          dispatched = {
            id: `dose_${freshDueDose.id}`,
            category: 'medication_reminder',
            priority: 'high',
            title: `Time for ${medName}`,
            body: medNote ? `${medNote}. Tap Mark as taken once completed.` : `Time to take ${medName} with water.`,
            actionLabel: 'Take Now',
            doseId: freshDueDose.id,
            sourceType: 'care_task',
            sourceRefId: freshDueDose.id,
            metadata: { medication: medName, instructions: medNote, doseId: freshDueDose.id },
          };
        }

        if (dispatched) {
          const vs = voiceAlertService.getSettings();
          const isPreReminder = dispatched.metadata?.phase === 'pre_reminder';
          const guardianAlert = isGuardianPush(dispatched) || inGuardianShell;
          const isCritical =
            dispatched.priority === 'critical' ||
            dispatched.category === 'emergency_protocol' ||
            dispatched.category === 'safety_alert' ||
            dispatched.category === 'health_alert';
          const isVoiceWorthy =
            isCritical ||
            dispatched.priority === 'high' ||
            ['medication_reminder', 'chrono_regimen', 'emergency_protocol', 'safety_alert', 'health_alert', 'nutrition_reminder'].includes(dispatched.category);
          const willOpenVoiceModal = Boolean(!guardianAlert && vs.enabled && vs.autoPlayOnPush && isVoiceWorthy && !isPreReminder);
          const bannerPayload = willOpenVoiceModal ? { ...dispatched, __voiceHandledByModal: true } : dispatched;

          window.dispatchEvent(new CustomEvent('newLiveNotification', { detail: bannerPayload }));
          if (typeof window !== 'undefined' && 'Notification' in window && window.Notification.permission === 'granted') {
            try { new window.Notification(dispatched.title, { body: dispatched.body, tag: dispatched.sourceRefId ? `dose:${dispatched.sourceRefId}` : dispatched.id }); } catch {}
          }
          if (guardianAlert && vs.enabled && (isCritical || dispatched.priority === 'high' || dispatched.metadata?.spokenMessage)) {
            voiceAlertService.playChime('emergency');
            const spoken = dispatched.metadata?.spokenMessage || voiceAlertService.formatNotificationSpeech(dispatched);
            if (spoken) voiceAlertService.speak(spoken).catch(() => {});
          } else if (vs.enabled && isPreReminder) {
            voiceAlertService.playChime(voiceTypeForNotif(dispatched));
          } else if (willOpenVoiceModal) {
            openVoiceForNotification(dispatched);
          }
        }

        for (const [k, ts] of Object.entries(store.sem)) {
          if (nowMs - Number(ts) > 24 * 3600_000) delete store.sem[k];
        }
        saveSeenStore(store);
        firstNotifPoll.current = false;
      } catch {}
    };

    const initialTimer = setTimeout(checkAlerts, 800);
    const pollTimer = setInterval(checkAlerts, 20_000);
    // Real-time Server-Sent Events subscription so patient and guardian notifications arrive immediately
    const streamController = new AbortController();
    let reconnectTimer = null;
    const connectStream = () => {
      if (cancelled) return;
      api.subscribeNotificationStream({
        signal: streamController.signal,
        onNotification: (liveNotif) => {
          if (cancelled || !liveNotif?.id) return;
          if (inGuardianShell && !isGuardianPush(liveNotif)) return;
          if (seenNotifIds.current.has(liveNotif.id)) return;
          seenNotifIds.current.add(liveNotif.id);
          setUnreadNotifCount((c) => c + 1);
          window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));

          const vs = voiceAlertService.getSettings();
          const guardianAlert = isGuardianPush(liveNotif) || inGuardianShell;
          const isCritical = liveNotif.priority === 'critical' || liveNotif.category === 'emergency_protocol' || liveNotif.category === 'safety_alert';
          const willOpenModal = Boolean(!guardianAlert && vs.enabled && vs.autoPlayOnPush && (isCritical || liveNotif.priority === 'high' || ['medication_reminder', 'chrono_regimen', 'nutrition_reminder'].includes(liveNotif.category)));

          window.dispatchEvent(new CustomEvent('newLiveNotification', {
            detail: willOpenModal ? { ...liveNotif, __voiceHandledByModal: true } : liveNotif,
          }));
          if (guardianAlert && vs.enabled && (isCritical || liveNotif.priority === 'high' || liveNotif.metadata?.spokenMessage)) {
            voiceAlertService.playChime('emergency');
            const spoken = liveNotif.metadata?.spokenMessage || voiceAlertService.formatNotificationSpeech(liveNotif);
            if (spoken) voiceAlertService.speak(spoken).catch(() => {});
          } else if (willOpenModal) {
            openVoiceForNotification(liveNotif);
          }
        },
        onError: () => {
          if (!cancelled) reconnectTimer = setTimeout(connectStream, 5000);
        },
      }).then(() => {
        if (!cancelled) reconnectTimer = setTimeout(connectStream, 5000);
      });
    };
    connectStream();

    let careDebounce = null;
    const onCareChanged = () => {
      if (careDebounce) clearTimeout(careDebounce);
      careDebounce = setTimeout(() => { careDebounce = null; checkAlerts(); }, 250);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') onCareChanged();
    };
    // Silently warm core tab endpoints after Home finishes mounting so tab switches feel instant (<5ms)
    const prefetchTimer = inGuardianShell ? null : setTimeout(() => {
      if (cancelled) return;
      const today = localDateKey();
      void prefetchEndpoints([
        '/me/care/plan',
        '/me/vitals',
        `/me/records/day?date=${today}`,
        '/me/identity',
        '/me/guardians',
      ]);
    }, 600);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(DATA_CHANGED_EVENT, onCareChanged);
    window.addEventListener('fitsure:care-updated', onCareChanged);
    window.addEventListener('fitsure:notifications-changed', onCareChanged);
    window.addEventListener('fitsure:notifications-updated', onCareChanged);
    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      if (prefetchTimer) clearTimeout(prefetchTimer);
      if (careDebounce) clearTimeout(careDebounce);
      clearInterval(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      streamController.abort();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(DATA_CHANGED_EVENT, onCareChanged);
      window.removeEventListener('fitsure:care-updated', onCareChanged);
      window.removeEventListener('fitsure:notifications-changed', onCareChanged);
      window.removeEventListener('fitsure:notifications-updated', onCareChanged);
    };
  }, [isAuthenticated, member?.id, activeScreen, needsAbout, needsGoal, inGuardianShell]);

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
        if (!isAuthenticated && !localStorage.getItem('wellness_token')) {
          setActiveScreen('auth');
          break;
        }
        setActiveScreen(null);
        setCurrentTab(screenId === 'home' || screenId === 'dashboard' ? 'today' : screenId);
        break;
      case 'guardian_dashboard':
        if (!isAuthenticated) {
          setActiveScreen('auth');
          break;
        }
        setActiveScreen(null);
        setGuardianMode(true);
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
      ) : inGuardianShell ? (
        <>
          <GuardianDashboardScreen
            initialPatientId={guardianPatientId}
            quickAction={guardianQuickAction}
            onExitGuardianMode={() => setGuardianMode(false)}
            onOpenNotifications={() => setShowNotifications(true)}
            onOpenLogout={() => setShowLogoutModal(true)}
            unreadNotifCount={unreadNotifCount}
          />
          <HeadsUpNotificationBanner
            onOpenNotificationCenter={() => setShowNotifications(true)}
            onActionClick={handleNotificationAction}
            onVoiceClick={openVoiceForNotification}
          />
        </>
      ) : (
        <MobileShell
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          openSosModal={() => setShowSosModal(true)}
          openNotificationsModal={() => setShowNotifications(true)}
          onOpenGuardianMode={() => setGuardianMode(true)}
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
        onAddMedicine={() => {
          setShowOcrModal(false);
          handleOpenScreen('add_medicine');
        }}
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
        isGuardianMode={inGuardianShell}
        onClose={() => setShowNotifications(false)}
        onNavigateScreen={handleOpenScreen}
        onOpenSos={() => {
          if (inGuardianShell) {
            setGuardianQuickAction({ ts: Date.now(), type: 'sos' });
            setShowNotifications(false);
          } else {
            setShowSosModal(true);
          }
        }}
        onUnreadCountChange={(count) => setUnreadNotifCount(count)}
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
