// Quote and appointment requests sent from a KAI Pulse business's profile
// page (Business KAI chat). Each one becomes a GHL contact with tags, a note
// with the request and chat transcript, and an opportunity in the pipeline
// at "Quote Requested" or "Appointment Requested".
import { producers } from "./config.js";
import * as crm from "./crm.js";
import * as store from "./store.js";

const STAGE = {
  quote: /quote\s*requested/i,
  appointment: /appointment\s*requested/i,
};

function noteFor(rec, transcript) {
  const lines = [
    `KAI Pulse ${rec.type === "quote" ? "quote request" : "appointment request"} ${rec.inquiry_id}`,
    `Business: ${rec.producer_name}`,
    `Service: ${rec.service}`,
    `Name: ${rec.name || "-"}`,
    `Phone: ${rec.phone || "-"}`,
    `Email: ${rec.email || "-"}`,
    `Location: ${rec.location || "-"}`,
    `Details: ${rec.need || "-"}`,
    ...(rec.type === "appointment" ? [`Preferred day/time: ${rec.preferred_timing || "-"}`, "Status: requested, not confirmed"] : []),
    `Source: ${rec.source}`,
    ...(rec.agent_summary ? [`Agent summary: ${rec.agent_summary}`] : []),
    `Consent to share: yes (${new Date(rec.created_at).toISOString()})`,
  ];
  if (transcript?.length) {
    lines.push("", "Chat transcript:");
    for (const m of transcript.slice(-20)) lines.push(`${m.role === "assistant" ? "KAI" : "Customer"}: ${String(m.text).slice(0, 500)}`);
  }
  return lines.join("\n");
}

/**
 * input: { business_id, type: "quote"|"appointment", name, phone, email,
 *          location, details, preferred_time, consent, transcript,
 *          source?, summary? }  (source/summary come from the voice and chat agents via MCP)
 */
export async function submitBusinessRequest(input) {
  const producer = producers.find((p) => p.id === input.business_id);
  if (!producer) return { ok: false, status: 404, error: "This business isn't on KAI Pulse yet, so call it directly." };
  if (!["quote", "appointment"].includes(input.type)) return { ok: false, status: 400, error: 'type must be "quote" or "appointment".' };
  if (!input.name) return { ok: false, status: 400, error: "The customer's name is required." };
  if (!input.phone && !input.email) return { ok: false, status: 400, error: "A phone number or email is required." };
  if (input.consent !== true) return { ok: false, status: 400, error: "Please agree to share your details with the business." };

  const rec = {
    inquiry_id: store.newInquiryId(),
    type: input.type,
    producer_id: producer.id,
    producer_name: producer.name,
    agent_name: producer.agent_name,
    service: producer.service,
    name: input.name,
    phone: input.phone || "",
    email: input.email || "",
    location: input.location || "",
    need: input.details || "",
    preferred_timing: input.preferred_time || "",
    summary: `${input.type === "quote" ? "Quote" : "Appointment"} request: ${input.details || "-"}`,
    source: input.source || "Business KAI chat on the KAI Pulse website",
    agent_summary: input.summary || "",
    contact_key: store.contactKey(input),
    created_at: Date.now(),
    crm: { status: "skipped", detail: "GHL not configured (dry run)" },
  };

  rec.crm = await crm.deliverLead(producer, {
    name: rec.name,
    phone: rec.phone,
    email: rec.email,
    tags: ["kai-pulse", "kai-lead", `kai-${rec.type}-request`, `producer:${producer.id}`, `service:${producer.service}`],
    consumerTags: [`kai-${rec.type}-request`],
    source: input.source ? `KAI Pulse ${input.source}` : "KAI Pulse website",
    note: noteFor(rec, input.transcript),
    opportunityName: `${producer.name} - ${rec.name} - ${rec.type} - ${rec.inquiry_id}`,
    stage: STAGE[rec.type],
    moveExisting: true,
  });
  if (rec.crm.contact_id) rec.contact_id = rec.crm.contact_id;
  if (rec.crm.status === "skipped") console.log("[lead dry run]", noteFor(rec, input.transcript));

  if (rec.crm.status === "error") {
    return { ok: false, status: 502, error: "We couldn't send your request right now. Please try again or call the business." };
  }
  await store.saveInquiry(rec);
  const message =
    rec.type === "quote"
      ? `Thanks, ${rec.name.split(" ")[0]}. Your quote request went to ${producer.name}. They'll contact you with a price.`
      : `Thanks, ${rec.name.split(" ")[0]}. Your appointment request went to ${producer.name}. It isn't confirmed yet: the team will contact you to confirm a time.`;
  return {
    ok: true,
    reference: rec.inquiry_id,
    message,
    dry_run: rec.crm.status === "skipped",
  };
}
