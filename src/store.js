// In-memory handoff store. Fine for a demo: if the service restarts, context is
// recovered from the GHL contact note (see getHandoffContext in tools.js).
const byId = new Map();
const byKey = new Map(); // `${producerId}|${contactKey}` -> inquiryId
const byContact = new Map(); // contactKey -> latest inquiryId

const TTL_MS = 24 * 60 * 60 * 1000;
const DEDUPE_MS = 24 * 60 * 60 * 1000;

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

function sweep() {
  const now = Date.now();
  for (const [id, rec] of byId) {
    if (now - rec.created_at > TTL_MS) byId.delete(id);
  }
}

export function findDuplicate(producerId, key) {
  sweep();
  const id = byKey.get(`${producerId}|${key}`);
  const rec = id && byId.get(id);
  if (rec && Date.now() - rec.created_at < DEDUPE_MS) return rec;
  return null;
}

export function saveInquiry(rec) {
  byId.set(rec.inquiry_id, rec);
  if (rec.contact_key) {
    byKey.set(`${rec.producer_id}|${rec.contact_key}`, rec.inquiry_id);
    byContact.set(rec.contact_key, rec.inquiry_id);
  }
  return rec;
}

export function getInquiry(id) {
  return byId.get(String(id || "").trim().toUpperCase()) ?? null;
}

export function getLatestForContact(key) {
  const id = byContact.get(key);
  return id ? byId.get(id) ?? null : null;
}

export function newInquiryId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `KP-${s}`;
}
