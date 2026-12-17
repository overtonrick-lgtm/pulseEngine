// Where KAI Pulse records go in GoHighLevel.
//
//   Consumer reaches KAI Pulse ───────────────► KAI Pulse main CRM (platform)
//   Consumer sends a request to a member ─────► member's sub-account (business)
//                                         └───► KAI Pulse main CRM too, tagged
//                                               routed:<business>
// With only one account configured, everything goes to that account.
import * as ghl from "./ghl.js";

/**
 * A lead for a KAI Pulse member.
 * lead: { name, phone, email, note, tags (business side), consumerTags,
 *         opportunityName, stage (regex), moveExisting, source }
 * Returns { status: "ok"|"error"|"skipped", business, platform, detail? }.
 * The business side must succeed; the main CRM copy is best effort.
 */
export async function deliverLead(producer, lead) {
  const biz = ghl.businessAccount(producer);
  const plat = ghl.platformAccount();
  if (!biz && !plat) return { status: "skipped", detail: "GHL not configured (dry run)" };

  const both = Boolean(biz && plat && !ghl.sameAccount(biz, plat));
  const businessJob = biz
    ? ghl.recordContact(biz, {
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        tags: lead.tags,
        source: lead.source,
        note: lead.note,
        opportunityName: lead.opportunityName,
        stage: lead.stage,
        moveExisting: lead.moveExisting,
      })
    : null;
  const platformJob = both
    ? ghl.recordContact(plat, {
        name: lead.name,
        phone: lead.phone,
        email: lead.email,
        tags: ["kai-pulse", "kai-pulse-consumer", `routed:${producer.id}`, ...(lead.consumerTags || [])],
        source: lead.source,
        note: `${lead.note}\n\nRouted to: ${producer.name} (KAI Pulse member sub-account ${biz.locationId})`,
        opportunityName: lead.opportunityName,
        stage: /routed|sent|business/i,
        moveExisting: true,
      })
    : null;

  const [b, p] = await Promise.allSettled([businessJob, platformJob]);
  if (b.status === "rejected") {
    console.error("[crm] business sub-account:", b.reason.message);
    return { status: "error", detail: b.reason.message };
  }
  if (p.status === "rejected") console.error("[crm] main CRM copy failed:", p.reason.message);
  const out = { status: "ok", business: b.value, ...(b.value ? { contact_id: b.value.contact_id, opportunity_id: b.value.opportunity_id } : {}) };
  if (both) out.platform = p.status === "fulfilled" ? p.value : { error: p.reason.message };
  return out;
}

/** A consumer record for KAI Pulse itself (website forms, follow-ups, sign-ups). */
export async function recordConsumer({ name, phone, email, tags, note, source = "KAI Pulse website" }) {
  const acct = ghl.consumerAccount();
  if (!acct) return { status: "skipped" };
  const r = await ghl.recordContact(acct, { name, phone, email, tags, note, source });
  return { status: "ok", ...r };
}

/** Find the latest KAI Pulse handoff note for a phone or email (business account first). */
export async function findHandoffNote(producer, query) {
  const accounts = [producer ? ghl.businessAccount(producer) : null, ghl.platformAccount()].filter(Boolean);
  const seen = new Set();
  for (const acct of accounts) {
    if (seen.has(acct.locationId)) continue;
    seen.add(acct.locationId);
    const contact = await ghl.findContact(acct, query);
    if (!contact) continue;
    const notes = await ghl.listNotes(acct, contact.id);
    const note = notes
      .filter((n) => String(n.body || "").startsWith("KAI Pulse handoff"))
      .sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded))[0];
    if (note) return { contact_id: contact.id, note: note.body };
  }
  return null;
}
