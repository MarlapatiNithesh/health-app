import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { DATA_CHANGED_EVENT } from '../services/api';

const REFRESH_MS = 15 * 60 * 1000;
export const TabActiveContext = createContext(true);

const screenCache = new Map();
const SCREEN_CACHE_PREFIX = 'fitsure_screen_v1:';

const scopeForKey = (cacheKey) => {
  if (!cacheKey) return null;
  let tokenSlice = 'anon';
  try { tokenSlice = (localStorage.getItem('wellness_token') || '').slice(-16) || 'anon'; } catch {}
  return `${tokenSlice}:${cacheKey}`;
};

function readScreenCache(cacheKey) {
  const k = scopeForKey(cacheKey);
  if (!k) return undefined;
  if (screenCache.has(k)) return screenCache.get(k);
  try {
    const raw = sessionStorage.getItem(`${SCREEN_CACHE_PREFIX}${k}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    screenCache.set(k, parsed);
    return parsed;
  } catch {
    return undefined;
  }
}

function writeScreenCache(cacheKey, value) {
  const k = scopeForKey(cacheKey);
  if (!k || value == null) return;
  screenCache.set(k, value);
  try {
    sessionStorage.setItem(`${SCREEN_CACHE_PREFIX}${k}`, JSON.stringify(value));
  } catch {}
}

/**
 * Loads data from the server for a screen and keeps it fresh using stale-while-revalidate.
 * Hidden tabs mark themselves dirty instead of storming the backend on every save, and reload
 * automatically as soon as the user switches back to them.
 */
export function useLiveData(loader, deps = [], options = {}) {
  const cacheKey = typeof options === 'string' ? options : (options?.cacheKey || null);
  const initialFn = typeof options === 'object' ? options?.initialData : null;
  const isActive = useContext(TabActiveContext);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  const initialSnapshot = (() => {
    const cached = readScreenCache(cacheKey);
    if (cached !== undefined) return cached;
    return typeof initialFn === 'function' ? initialFn() : null;
  })();
  const [data, setData] = useState(initialSnapshot);
  const [loading, setLoading] = useState(initialSnapshot == null);
  const [error, setError] = useState(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const cacheKeyRef = useRef(cacheKey);
  cacheKeyRef.current = cacheKey;
  const alive = useRef(true);
  const latest = useRef(0);
  const hasDataRef = useRef(initialSnapshot != null);
  const dirtyRef = useRef(false);
  const eventTimerRef = useRef(null);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await loaderRef.current();
      if (alive.current && ticket === latest.current) {
        hasDataRef.current = next != null;
        if (next != null && cacheKeyRef.current) writeScreenCache(cacheKeyRef.current, next);
        dirtyRef.current = false;
        setData(next);
        setError(null);
      }
    } catch (err) {
      if (alive.current && ticket === latest.current) setError(err);
    } finally {
      if (alive.current && ticket === latest.current) setLoading(false);
    }
  }, []);

  const scheduleActiveReload = useCallback(() => {
    if (!isActiveRef.current) {
      dirtyRef.current = true;
      return;
    }
    if (eventTimerRef.current) clearTimeout(eventTimerRef.current);
    eventTimerRef.current = setTimeout(() => {
      eventTimerRef.current = null;
      if (alive.current) reload();
    }, 90);
  }, [reload]);

  useEffect(() => {
    if (isActive && dirtyRef.current) {
      dirtyRef.current = false;
      reload();
    }
  }, [isActive, reload]);

  useEffect(() => {
    alive.current = true;
    const cached = readScreenCache(cacheKey);
    if (cached !== undefined) {
      hasDataRef.current = true;
      setData(cached);
      setLoading(false);
    } else if (typeof initialFn === 'function') {
      const snap = initialFn();
      if (snap != null) {
        hasDataRef.current = true;
        setData(snap);
        setLoading(false);
      } else if (!hasDataRef.current) {
        setLoading(true);
      }
    } else if (!hasDataRef.current) {
      setLoading(true);
    }

    reload();
    const onChange = () => scheduleActiveReload();
    const onVisible = () => {
      if (document.visibilityState === 'visible') scheduleActiveReload();
    };
    const onHealthSaved = (e) => {
      if (e?.detail?.databaseSync?.status === 'saved' || e?.detail?.status === 'ok') scheduleActiveReload();
    };
    const onBleSaved = (e) => {
      const evt = e?.detail?.event;
      if (evt === 'saved' || evt === 'connectedDevice') scheduleActiveReload();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChange);
    window.addEventListener('nativeHealthTelemetry', onHealthSaved);
    window.addEventListener('nativeBle', onBleSaved);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && isActiveRef.current) reload();
    }, REFRESH_MS);
    return () => {
      alive.current = false;
      if (eventTimerRef.current) clearTimeout(eventTimerRef.current);
      window.removeEventListener(DATA_CHANGED_EVENT, onChange);
      window.removeEventListener('nativeHealthTelemetry', onHealthSaved);
      window.removeEventListener('nativeBle', onBleSaved);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, setData, loading, error, reload };
}
