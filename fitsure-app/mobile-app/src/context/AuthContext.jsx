import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
import { toNative, isNative } from '../native/nativeBridge';
import {
  clearSession, getAccessToken, getStoredMember, saveMember, saveSession,
} from '../services/session';

const AuthContext = createContext(null);

const initialTelemetry = () => {
  if (typeof window !== 'undefined' && window.__LATEST_HEALTH_TELEMETRY__) {
    const t = window.__LATEST_HEALTH_TELEMETRY__;
    return { ...t, liveSteps: t.liveSteps || t.today?.steps || 0 };
  }
  return {
    batteryLevel: null,
    liveSteps: 0,
    platform: typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '') ? 'android' : 'ios',
    isNativeApp: isNative,
    permissionGranted: null,
  };
};

/** Folds a telemetry message from the native shell into the state the screens read. */
const mergeTelemetry = (prev, data) => {
  const steps = data.today?.steps ?? data.health?.steps?.today ?? (typeof data.liveSteps === 'number' ? data.liveSteps : undefined);
  const sleep = data.today?.sleepMinutes ?? data.health?.sleep?.durationMinutes;
  const battery = typeof data.batteryLevel === 'number' && data.batteryLevel >= 0 ? data.batteryLevel
    : typeof data.battery === 'number' && data.battery >= 0 ? data.battery : prev.batteryLevel;
  return {
    ...prev,
    ...data,
    batteryLevel: battery,
    liveSteps: typeof steps === 'number' ? steps : prev.liveSteps,
    sleepMinutes: typeof sleep === 'number' ? sleep : prev.sleepMinutes,
    platform: data.platform || prev.platform,
    healthAuthorized: data.status === 'ok' || data.healthAuthorized || prev.healthAuthorized,
    permissionGranted: data.status !== 'permission_denied' && (data.permissionGranted !== undefined ? data.permissionGranted : prev.permissionGranted),
    isNativeApp: data.isNativeApp || prev.isNativeApp,
    healthStatus: data.status,
    healthReason: data.reason,
    today: data.today || prev.today,
    history: data.history || prev.history,
  };
};

export function AuthProvider({ children }) {
  const [token, setToken] = useState(getAccessToken);
  const [member, setMember] = useState(getStoredMember);
  const [nativeTelemetry, setNativeTelemetry] = useState(initialTelemetry);
  const [profileError, setProfileError] = useState('');

  // Live health telemetry pushed by the native shell.
  useEffect(() => {
    const handle = (data) => {
      if (!data) return;
      window.__LATEST_HEALTH_TELEMETRY__ = data;
      setNativeTelemetry((prev) => mergeTelemetry(prev, data));
    };
    window.onNativeHealthTelemetry = handle;
    const onEvent = (e) => { if (e?.detail) handle(e.detail); };
    window.addEventListener('nativeHealthTelemetry', onEvent);
    if (window.__LATEST_HEALTH_TELEMETRY__) handle(window.__LATEST_HEALTH_TELEMETRY__);
    toNative('REQUEST_NATIVE_TELEMETRY');
    return () => window.removeEventListener('nativeHealthTelemetry', onEvent);
  }, []);

  const endSession = useCallback(() => {
    clearSession();
    setToken('');
    setMember(null);
    toNative('LOGOUT');
  }, []);

  // The API client clears the session and raises this when a refresh fails (expired or revoked).
  useEffect(() => {
    window.addEventListener('auth:expired', endSession);
    return () => window.removeEventListener('auth:expired', endSession);
  }, [endSession]);

  /** Loads the signed-in member's profile (name, goal, ...) and keeps it cached. */
  const refreshMember = useCallback(async () => {
    try {
      const profile = await api.getProfile();
      setMember(profile);
      saveMember(profile);
      setProfileError('');
      return profile;
    } catch (err) {
      setProfileError(err?.message || 'We could not load your account.');
      throw err;
    }
  }, []);

  // On app start with a saved session, confirm it and load the profile once.
  useEffect(() => {
    if (!getAccessToken()) return;
    refreshMember().catch(() => { /* a dead session is handled by the auth:expired event */ });
  }, [refreshMember]);

  /** Stores a new session from any sign-in or sign-up response, then loads the full profile. */
  const signIn = useCallback(async ({ accessToken, refreshToken, member: basic }) => {
    saveSession({ accessToken, refreshToken, member: basic });
    setToken(accessToken);
    setMember(basic);
    toNative('LOGIN_SUCCESS', { token: accessToken, memberId: basic?.id });
    try {
      return await refreshMember();
    } catch {
      return basic;
    }
  }, [refreshMember]);

  const updateMemberProfile = async (updates) => {
    await api.updateProfile(updates);
    return refreshMember();
  };

  const requestHealthPermissions = () => toNative('REQUEST_HEALTH_PERMISSIONS', { memberId: member?.id });

  return (
    <AuthContext.Provider
      value={{
        token,
        member,
        isAuthenticated: Boolean(token),
        signIn,
        logout: endSession,
        refreshMember,
        profileError,
        updateMemberProfile,
        nativeTelemetry,
        requestHealthPermissions,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
