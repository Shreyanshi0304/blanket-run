import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const POLL_MS = 3000;

// Board state from GET /state, refreshed every few seconds while the tab is visible.
export function useBoard() {
  const [data, setData] = useState(null);
  const [lastOk, setLastOk] = useState(0);
  const [failed, setFailed] = useState(false);
  const [skew, setSkew] = useState(0);
  const inflight = useRef(null);

  // force: a write just happened, so don't reuse a poll that started before it.
  const refresh = useCallback((force = false) => {
    if (inflight.current) return force ? inflight.current.then(() => refresh()) : inflight.current;
    inflight.current = api('GET', '/state')
      .then((d) => {
        setSkew(Date.parse(d.serverTime) - Date.now());
        setData(d);
        setLastOk(Date.now());
        setFailed(false);
      })
      .catch(() => setFailed(true))
      .finally(() => {
        inflight.current = null;
      });
    return inflight.current;
  }, []);

  useEffect(() => {
    refresh();
    const id = setInterval(() => {
      if (!document.hidden) refresh();
    }, POLL_MS);
    const onVisible = () => !document.hidden && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return { data, refresh, lastOk, failed, skew };
}

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((title, body = '', kind = '') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [{ id, title, body, kind }, ...t].slice(0, 4));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'bad' ? 7000 : 4500);
  }, []);
  return { toasts, push };
}

// Ticks once a second so "updated 4s ago" and hold timers stay honest between polls.
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function useStoredState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage unavailable: keep in memory */
    }
  }, [key, value]);
  return [value, setValue];
}
