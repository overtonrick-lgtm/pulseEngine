// Automatic agent switch on the website (SWITCH_MODE=website).
//
// The voice call runs in GHL's widget and the MCP call comes from GHL's
// servers, so the browser and the handoff can't be linked directly. Instead,
// each open KAI Pulse page registers a session when the visitor taps "Talk"
// and keeps polling. When a handoff happens, it is assigned to the active
// session that started talking most recently before it. That is reliable for
// demos and testers (one conversation at a time per few seconds); for public
// traffic the in-call Agent Transfer (SWITCH_MODE=transfer) is the right path.
// Sessions live in kv.js so this works across serverless instances.
import { randomUUID } from "node:crypto";
import * as kv from "./kv.js";

const ACTIVE_MS = 15_000; // a page that polled in the last 15s is active
const MAX_AGE_SEC = 30 * 60;

export async function startSession() {
  const now = Date.now();
  const s = { id: randomUUID(), started_at: now, last_seen: now, switch: null };
  await kv.set(`sess:${s.id}`, s, MAX_AGE_SEC);
  const index = ((await kv.get("sessions")) || []).filter((x) => now - x.started_at < MAX_AGE_SEC * 1000);
  index.push({ id: s.id, started_at: now });
  await kv.set("sessions", index.slice(-200), MAX_AGE_SEC);
  return { session_id: s.id };
}

export async function poll(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) return { ok: false, error: "unknown session" };
  const s = await kv.get(`sess:${id}`);
  if (!s) return { ok: false, error: "unknown session" };
  s.last_seen = Date.now();
  const sw = s.switch;
  let out = null;
  if (sw && !sw.delivered) {
    sw.delivered = true;
    out = sw;
  }
  await kv.set(`sess:${id}`, s, MAX_AGE_SEC);
  return { ok: true, switch: out };
}

/** Called after a successful handoff. Returns true if a page will switch. */
export async function assignSwitch({ inquiry_id, widget, agent_name, producer_name }) {
  const now = Date.now();
  const index = (await kv.get("sessions")) || [];
  // Newest first: the page that started talking most recently wins.
  for (const { id } of [...index].sort((a, b) => b.started_at - a.started_at)) {
    const s = await kv.get(`sess:${id}`);
    if (!s || s.switch || now - s.last_seen > ACTIVE_MS || s.started_at > now) continue;
    s.switch = { inquiry_id, widget, agent_name, producer_name, at: now, delivered: false };
    await kv.set(`sess:${id}`, s, MAX_AGE_SEC);
    return true;
  }
  return false;
}
