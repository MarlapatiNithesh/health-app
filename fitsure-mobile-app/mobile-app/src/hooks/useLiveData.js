import { useCallback, useEffect, useRef, useState } from 'react';
import { DATA_CHANGED_EVENT } from '../services/api';

const REFRESH_MS = 15 * 60 * 1000;

/**
 * Loads data from the server for a screen and keeps it fresh.
 * It reloads when the screen opens, whenever anything is saved anywhere in the app
 * (a dose taken, a reading logged, a meal added), and when the phone comes back to the app.
 * `loader` returns the data; any request that fails leaves `error` set and keeps the last good data.
 */
export function useLiveData(loader, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const alive = useRef(true);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    try {
      const next = await loaderRef.current();
      if (alive.current && ticket === latest.current) {
        setData(next);
        setError(null);
      }
    } catch (err) {
      if (alive.current && ticket === latest.current) setError(err);
    } finally {
      if (alive.current && ticket === latest.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    setLoading(true);
    reload();
    const onChange = () => reload();
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    // Reload as soon as native health telemetry syncs or a BLE watch saves a reading to the database
    const onHealthSaved = (e) => {
      if (e?.detail?.databaseSync?.status === 'saved' || e?.detail?.status === 'ok') reload();
    };
    const onBleSaved = (e) => {
      const evt = e?.detail?.event;
      if (evt === 'saved' || evt === 'connectedDevice') reload();
    };
    window.addEventListener(DATA_CHANGED_EVENT, onChange);
    window.addEventListener('nativeHealthTelemetry', onHealthSaved);
    window.addEventListener('nativeBle', onBleSaved);
    document.addEventListener('visibilitychange', onVisible);
    // and a refresh every 15 minutes while the screen is open, so nothing stays old
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, REFRESH_MS);
    return () => {
      alive.current = false;
      window.removeEventListener(DATA_CHANGED_EVENT, onChange);
      window.removeEventListener('nativeHealthTelemetry', onHealthSaved);
      window.removeEventListener('nativeBle', onBleSaved);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error, reload };
}
