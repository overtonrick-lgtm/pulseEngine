// Minimal GoHighLevel API v2 client (Private Integration Token).
// Docs: https://marketplace.gohighlevel.com/docs/
import { config } from "./config.js";

export function ghlConfigured() {
  return Boolean(config.ghl.token && config.ghl.locationId);
}

async function call(method, path, body) {
  const res = await fetch(`${config.ghl.baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.ghl.token}`,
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
    const err = new Error(`GHL ${method} ${path} failed (${res.status}): ${String(msg).slice(0, 300)}`);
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
export async function upsertContact({ name, phone, email, tags = [], source = "KAI Pulse" }) {
  const { firstName, lastName } = splitName(name);
  const data = await call("POST", "/contacts/upsert", {
    locationId: config.ghl.locationId,
    firstName,
    lastName,
    name: name || undefined,
    phone: phone || undefined,
    email: email || undefined,
    source,
  });
  const contact = data?.contact;
  if (!contact?.id) throw new Error("GHL upsert returned no contact id");
  if (tags.length) {
    await call("POST", `/contacts/${contact.id}/tags`, { tags });
  }
  return { id: contact.id, isNew: Boolean(data?.new) };
}

export async function addNote(contactId, body) {
  return call("POST", `/contacts/${contactId}/notes`, { body });
}

export async function listNotes(contactId) {
  const data = await call("GET", `/contacts/${contactId}/notes`);
  return data?.notes ?? [];
}

export async function findContact(query) {
  const data = await call("POST", "/contacts/search", {
    locationId: config.ghl.locationId,
    pageLimit: 1,
    query,
  });
  return data?.contacts?.[0] ?? null;
}

export async function findOpenOpportunity({ contactId, pipelineId }) {
  const params = new URLSearchParams({
    location_id: config.ghl.locationId,
    contact_id: contactId,
    pipeline_id: pipelineId,
    status: "open",
  });
  const data = await call("GET", `/opportunities/search?${params}`);
  return data?.opportunities?.[0] ?? null;
}

export async function createOpportunity({ contactId, name, pipelineId, stageId }) {
  const data = await call("POST", "/opportunities/", {
    locationId: config.ghl.locationId,
    pipelineId,
    pipelineStageId: stageId,
    contactId,
    name,
    status: "open",
    source: "KAI Pulse",
  });
  return data?.opportunity ?? data;
}

// Pipeline stages, looked up once per pipeline.
const stageCache = new Map();
async function pipelineStages(pipelineId) {
  if (stageCache.has(pipelineId)) return stageCache.get(pipelineId);
  const data = await call("GET", `/opportunities/pipelines?locationId=${encodeURIComponent(config.ghl.locationId)}`);
  const pipeline = (data?.pipelines || []).find((p) => p.id === pipelineId);
  const stages = pipeline?.stages || [];
  if (!stages.length) throw new Error(`Pipeline ${pipelineId} has no stages`);
  stageCache.set(pipelineId, stages);
  return stages;
}

/** Id of the first stage whose name matches `re`; null if none matches. */
export async function stageIdByName(pipelineId, re) {
  const stages = await pipelineStages(pipelineId);
  return stages.find((s) => re.test(s.name))?.id ?? null;
}

// When GHL_STAGE_NEW_INQUIRY_ID is not set, use the pipeline's stage named
// "New Inquiry" (or its first stage).
export async function newInquiryStageId(pipelineId) {
  const stages = await pipelineStages(pipelineId);
  return (stages.find((s) => /new\s*inquiry/i.test(s.name)) || stages[0]).id;
}

export async function moveOpportunity(opportunityId, stageId) {
  return call("PUT", `/opportunities/${opportunityId}`, { pipelineStageId: stageId });
}
