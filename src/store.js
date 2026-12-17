// Handoff store (shared across server instances through kv.js). If a record
// is gone, context is recovered from the GHL contact note (see
// getHandoffContext in tools.js).
import * as kv from "./kv.js";

const TTL_SEC = 24 * 60 * 60; // records and duplicate check: 24 hours
const RECENT_SEC = 5 * 60; // a handoff waits 5 minutes for the partner agent

export function normPhone(phone) {
  if (!phone) return "";
  const digits = String(phone).replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

export function contactKey({ phone, email }) {
  const p = normPhone(phone);
  if (p) return `p:${p}`;
  if (email) return `e:${String(email).trim().toLowerCase()}`;
  return "";
}

export async function findDuplicate(producerId, key) {
  if (!key) return null;
  const id = await kv.get(`dup:${producerId}|${key}`);
  return id ? getInquiry(id) : null;
}

export async function saveInquiry(rec) {
  await kv.set(`inq:${rec.inquiry_id}`, rec, TTL_SEC);
  if (rec.contact_key) {
    await kv.set(`dup:${rec.producer_id}|${rec.contact_key}`, rec.inquiry_id, TTL_SEC);
    await kv.set(`contact:${rec.contact_key}`, rec.inquiry_id, TTL_SEC);
  }
  return rec;
}

export async function getInquiry(id) {
  return kv.get(`inq:${String(id || "").trim().toUpperCase()}`);
}

export async function getLatestForContact(key) {
  const id = await kv.get(`contact:${key}`);
  return id ? getInquiry(id) : null;
}

// Handoffs waiting to be picked up by the partner agent. When the partner
// agent calls get_handoff_context with no reference, it gets the newest
// handoff for its business from the last few minutes (each one only once).
export async function markHandoff(inquiryId, producerId) {
  const now = Date.now();
  const list = ((await kv.get("recent")) || []).filter((h) => now - h.at < RECENT_SEC * 1000 && h.inquiry_id !== inquiryId);
  list.push({ inquiry_id: inquiryId, producer_id: producerId, at: now });
  await kv.set("recent", list.slice(-50), RECENT_SEC);
}

export async function claimRecentHandoff(producerId) {
  const now = Date.now();
  const list = (await kv.get("recent")) || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const h = list[i];
    if (now - h.at > RECENT_SEC * 1000) break;
    if (producerId && h.producer_id !== producerId) continue;
    // Each handoff is handed out once, even with several instances.
    if (!(await kv.setOnce(`claimed:${h.inquiry_id}`, 1, RECENT_SEC))) continue;
    return getInquiry(h.inquiry_id);
  }
  return null;
}

export function newInquiryId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `KP-${s}`;
}
