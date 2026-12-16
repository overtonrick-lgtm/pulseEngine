// Quote and appointment requests sent from a KAI Pulse business's profile
// page (Business KAI chat). Each one becomes a GHL contact with tags, a note
// with the request and chat transcript, and an opportunity in the pipeline
// at "Quote Requested" or "Appointment Requested".
import { config, producers } from "./config.js";
import * as ghl from "./ghl.js";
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

  if (ghl.ghlConfigured()) {
    try {
      const contact = await ghl.upsertContact({
        name: rec.name,
        phone: rec.phone,
        email: rec.email,
        tags: ["kai-pulse", "kai-lead", `kai-${rec.type}-request`, `producer:${producer.id}`, `service:${producer.service}`],
        source: input.source ? `KAI Pulse ${input.source}` : "KAI Pulse website",
      });
      await ghl.addNote(contact.id, noteFor(rec, input.transcript));

      const pipelineId = producer.pipeline_id || config.ghl.pipelineId;
      let opportunity = null;
      let stageId = null;
      if (pipelineId) {
        stageId =
          (await ghl.stageIdByName(pipelineId, STAGE[rec.type]).catch(() => null)) ||
          producer.stage_id || config.ghl.newInquiryStageId ||
          (await ghl.newInquiryStageId(pipelineId).catch(() => null));
      }
      if (pipelineId && stageId) {
        opportunity = await ghl.findOpenOpportunity({ contactId: contact.id, pipelineId }).catch(() => null);
        if (opportunity) {
          await ghl.moveOpportunity(opportunity.id, stageId).catch((e) => console.error("[lead] move stage:", e.message));
        } else {
          opportunity = await ghl.createOpportunity({
            contactId: contact.id,
            name: `${producer.name} - ${rec.name} - ${rec.type} - ${rec.inquiry_id}`,
            pipelineId,
            stageId,
          });
        }
      }
      rec.contact_id = contact.id;
      rec.crm = { status: "ok", contact_id: contact.id, opportunity_id: opportunity?.id ?? null };
    } catch (err) {
      rec.crm = { status: "error", detail: err.message };
      console.error("[lead] GHL error:", err.message);
    }
  } else {
    console.log("[lead dry run]", noteFor(rec, input.transcript));
  }

  if (rec.crm.status === "error") {
    return { ok: false, status: 502, error: "We couldn't send your request right now. Please try again or call the business." };
  }
  store.saveInquiry(rec);
  const message =
    rec.type === "quote"
      ? `Thanks, ${rec.name.split(" ")[0]}. Your quote request went to ${producer.name}. They'll contact you with a price.`
      : `Thanks, ${rec.name.split(" ")[0]}. Your appointment request went to ${producer.name}. It isn't confirmed yet: the team will contact you to confirm a time.`;
  return {
    ok: true,
    reference: rec.inquiry_id,
    message,
    dry_run: !ghl.ghlConfigured(),
  };
}
