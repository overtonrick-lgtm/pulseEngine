// Automatic agent switch on the website (SWITCH_MODE=website).
//
// The voice call runs in GHL's widget and the MCP call comes from GHL's
// servers, so the browser and the handoff can't be linked directly. Instead,
// each open KAI Pulse page registers a session when the visitor taps "Talk"
// and keeps polling. When a handoff happens, it is assigned to the active
// session that started talking most recently before it. That is reliable for
// demos and testers (one conversation at a time per few seconds); for public
// traffic the in-call Agent Transfer (SWITCH_MODE=transfer) is the right path.
import { randomUUID } from "node:crypto";

const sessions = new Map(); // id -> { id, started_at, last_seen, switch }
const ACTIVE_MS = 15_000; // a page that polled in the last 15s is active
const MAX_AGE_MS = 30 * 60_000;

function sweep() {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.last_seen > MAX_AGE_MS) sessions.delete(id);
}

export function startSession() {
  sweep();
  const now = Date.now();
  const s = { id: randomUUID(), started_at: now, last_seen: now, switch: null };
  sessions.set(s.id, s);
  return { session_id: s.id };
}

export function poll(id) {
  const s = sessions.get(id);
  if (!s) return { ok: false, error: "unknown session" };
  s.last_seen = Date.now();
  const sw = s.switch;
  if (sw && !sw.delivered) {
    sw.delivered = true;
    return { ok: true, switch: sw };
  }
  return { ok: true, switch: null };
}

/** Called after a successful handoff. Returns true if a page will switch. */
export function assignSwitch({ inquiry_id, widget, agent_name, producer_name }) {
  const now = Date.now();
  let target = null;
  for (const s of sessions.values()) {
    if (now - s.last_seen > ACTIVE_MS || s.switch) continue;
    if (s.started_at > now) continue;
    if (!target || s.started_at > target.started_at) target = s;
  }
  if (!target) return false;
  target.switch = { inquiry_id, widget, agent_name, producer_name, at: now, delivered: false };
  return true;
}
