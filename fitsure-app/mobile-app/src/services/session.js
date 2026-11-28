// Stores the signed-in session and renews the access token when it expires.
// Access tokens last about an hour; the refresh token lasts weeks. One refresh runs at a time,
// so many requests failing together never cause a refresh storm or a sign-in loop.

const ACCESS_KEY = 'wellness_token';
const REFRESH_KEY = 'wellness_refresh_token';
const MEMBER_KEY = 'wellness_member';

const read = (key) => {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
};
const write = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
  } catch { /* storage unavailable: the session just won't persist */ }
};

export const getAccessToken = () => read(ACCESS_KEY);
export const getRefreshToken = () => read(REFRESH_KEY);

export function getStoredMember() {
  try { return JSON.parse(read(MEMBER_KEY) || 'null'); } catch { return null; }
}

export function saveSession({ accessToken, refreshToken, member }) {
  write(ACCESS_KEY, accessToken);
  if (refreshToken) write(REFRESH_KEY, refreshToken);
  if (member) write(MEMBER_KEY, JSON.stringify(member));
}

export function saveMember(member) {
  write(MEMBER_KEY, member ? JSON.stringify(member) : '');
}

export function clearSession() {
  write(ACCESS_KEY, '');
  write(REFRESH_KEY, '');
  write(MEMBER_KEY, '');
}

let inFlight = null;

/** Exchanges the refresh token for a new pair. Resolves true on success; on failure the session is cleared. */
export function refreshSession() {
  if (inFlight) return inFlight;
  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.resolve(false);

  inFlight = (async () => {
    try {
      const response = await fetch('/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) throw new Error(`refresh failed (${response.status})`);
      const data = await response.json();
      write(ACCESS_KEY, data.accessToken);
      if (data.refreshToken) write(REFRESH_KEY, data.refreshToken);
      return true;
    } catch {
      clearSession();
      window.dispatchEvent(new Event('auth:expired'));
      return false;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}
