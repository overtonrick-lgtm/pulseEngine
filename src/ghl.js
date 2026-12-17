// Minimal GoHighLevel API v2 client (Private Integration Tokens), for several
// sub-accounts:
//  - platform: the KAI Pulse main CRM. Every consumer who reaches KAI Pulse
//    becomes a contact here (GHL_PRIVATE_TOKEN, GHL_LOCATION_ID, ...).
//  - business: the sub-account of a KAI Pulse member, where its AI agents live
//    and where its leads go. Shared default BUSINESS_GHL_* or per business
//    GHL_<KEY>_* (KEY = producer.ghl_key, e.g. PLUMBER). Falls back to the
//    platform account when no business account is set.
// Docs: https://marketplace.gohighlevel.com/docs/
import { config } from "./config.js";

const env = (name) => (process.env[name] || "").trim();

function makeAccount(label, prefix) {
  const token = env(`${prefix}PRIVATE_TOKEN`);
  const locationId = env(`${prefix}LOCATION_ID`);
  if (!token || !locationId) return null;
  return {
    label,
    token,
    locationId,
    pipelineId: env(`${prefix}PIPELINE_ID`),
    newInquiryStageId: env(`${prefix}STAGE_NEW_INQUIRY_ID`),
  };
}

/** KAI Pulse main CRM, or null. */
export function platformAccount() {
  return makeAccount("kai-pulse", "GHL_");
}

function keyOf(producer) {
  return String(producer?.ghl_key || producer?.widget || "").toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

/** The sub-account a member's leads go to (falls back to the main CRM), or null. */
export function businessAccount(producer) {
  const key = keyOf(producer);
  return (
    (key && makeAccount(`business:${producer.id}`, `GHL_${key}_`)) ||
    makeAccount("business", "BUSINESS_GHL_") ||
    platformAccount()
  );
}

/** Where consumer-only records (forms, KAI Pulse follow-ups) go. */
export function consumerAccount() {
  return platformAccount() || makeAccount("business", "BUSINESS_GHL_");
}

export function ghlConfigured() {
  return Boolean(consumerAccount());
}

/** What is connected, without secrets (for /health and the test lab). */
export function ghlSummary() {
  const p = platformAccount();
  const b = makeAccount("business", "BUSINESS_GHL_");
  return {
    main_crm: p ? { location_id: p.locationId, pipeline: Boolean(p.pipelineId) } : null,
    business: b ? { location_id: b.locationId, pipeline: Boolean(b.pipelineId) } : p ? "same as main CRM" : null,
  };
}

export function sameAccount(a, b) {
  return Boolean(a && b && a.locationId === b.locationId);
}

async function call(acct, method, path, body) {
  const res = await fetch(`${config.ghl.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${acct.token}`,
      Version: config.ghl.version,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg = json?.message || json?.error || text;
    const err = new Error(`GHL (${acct.label}) ${method} ${path} failed (${res.status}): ${String(msg).slice(0, 300)}`);
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function splitName(full = "") {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: undefined, lastName: undefined };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") || undefined };
}

/** Create or update a contact (GHL dedupes on email/phone per location settings). */
export async function upsertContact(acct, { name, phone, email, tags = [], source = "KAI Pulse" }) {
  const { firstName, lastName } = splitName(name);
  const data = await call(acct, "POST", "/contacts/upsert", {
    locationId: acct.locationId,
    firstName,
    lastName,
    name: name || undefined,
    phone: phone || undefined,
    email: email || undefined,
    source,
  });
  const contact = data?.contact;
  if (!contact?.id) throw new Error("GHL upsert returned no contact id");
  if (tags.length) await call(acct, "POST", `/contacts/${contact.id}/tags`, { tags });
  return { id: contact.id, isNew: Boolean(data?.new) };
}

export async function addNote(acct, contactId, body) {
  return call(acct, "POST", `/contacts/${contactId}/notes`, { body });
}

export async function listNotes(acct, contactId) {
  const data = await call(acct, "GET", `/contacts/${contactId}/notes`);
  return data?.notes ?? [];
}

export async function findContact(acct, query) {
  const data = await call(acct, "POST", "/contacts/search", { locationId: acct.locationId, pageLimit: 1, query });
  return data?.contacts?.[0] ?? null;
}

export async function findOpenOpportunity(acct, { contactId, pipelineId }) {
  const params = new URLSearchParams({
    location_id: acct.locationId,
    contact_id: contactId,
    pipeline_id: pipelineId,
    status: "open",
  });
  const data = await call(acct, "GET", `/opportunities/search?${params}`);
  return data?.opportunities?.[0] ?? null;
}

export async function createOpportunity(acct, { contactId, name, pipelineId, stageId }) {
  const data = await call(acct, "POST", "/opportunities/", {
    locationId: acct.locationId,
    pipelineId,
    pipelineStageId: stageId,
    contactId,
    name,
    status: "open",
    source: "KAI Pulse",
  });
  return data?.opportunity ?? data;
}

export async function moveOpportunity(acct, opportunityId, stageId) {
  return call(acct, "PUT", `/opportunities/${opportunityId}`, { pipelineStageId: stageId });
}

// Pipeline stages, looked up once per sub-account and pipeline.
const stageCache = new Map();
async function pipelineStages(acct, pipelineId) {
  const key = `${acct.locationId}|${pipelineId}`;
  if (stageCache.has(key)) return stageCache.get(key);
  const data = await call(acct, "GET", `/opportunities/pipelines?locationId=${encodeURIComponent(acct.locationId)}`);
  const pipeline = (data?.pipelines || []).find((p) => p.id === pipelineId);
  const stages = pipeline?.stages || [];
  if (!stages.length) throw new Error(`Pipeline ${pipelineId} has no stages`);
  stageCache.set(key, stages);
  return stages;
}

/**
 * Stage id in the account's pipeline: the first stage whose name matches `re`,
 * else the configured new-inquiry stage, else "New ..." or the first stage.
 */
export async function stageFor(acct, re) {
  if (!acct.pipelineId) return null;
  let stages;
  try {
    stages = await pipelineStages(acct, acct.pipelineId);
  } catch (err) {
    if (acct.newInquiryStageId) return acct.newInquiryStageId;
    throw err;
  }
  return (
    (re && stages.find((s) => re.test(s.name))?.id) ||
    acct.newInquiryStageId ||
    (stages.find((s) => /^new/i.test(s.name)) || stages[0]).id
  );
}

/**
 * Contact + tags + note (+ opportunity when the account has a pipeline).
 * stage: regex for the stage name. moveExisting: move an open opportunity
 * of this contact to that stage (else it is left where it is).
 */
export async function recordContact(acct, { name, phone, email, tags, source, note, opportunityName, stage, moveExisting = false }) {
  const contact = await upsertContact(acct, { name, phone, email, tags, source });
  if (note) await addNote(acct, contact.id, note);
  let opportunity = null;
  let reused = false;
  const stageId = opportunityName ? await stageFor(acct, stage).catch(() => null) : null;
  if (stageId) {
    opportunity = await findOpenOpportunity(acct, { contactId: contact.id, pipelineId: acct.pipelineId }).catch(() => null);
    reused = Boolean(opportunity);
    if (opportunity && moveExisting) {
      await moveOpportunity(acct, opportunity.id, stageId).catch((e) => console.error("[ghl] move stage:", e.message));
    } else if (!opportunity) {
      opportunity = await createOpportunity(acct, { contactId: contact.id, name: opportunityName, pipelineId: acct.pipelineId, stageId });
    }
  }
  return {
    location_id: acct.locationId,
    contact_id: contact.id,
    new_contact: contact.isNew,
    opportunity_id: opportunity?.id ?? null,
    opportunity_reused: reused,
  };
}
