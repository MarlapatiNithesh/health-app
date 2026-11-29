// A few seconds of memory for the Home answer, one entry per member. Any save by that member clears it at once.
const TTL_MS = 4000;
const entries = new Map();

export const todayCache = {
  get(memberId) {
    const e = entries.get(memberId);
    if (!e) return null;
    if (Date.now() - e.at > TTL_MS) { entries.delete(memberId); return null; }
    return e.body;
  },
  set(memberId, body) {
    if (entries.size > 5000) entries.clear(); // never grows without limit
    entries.set(memberId, { at: Date.now(), body });
  },
  clear(memberId) { entries.delete(memberId); },
};
