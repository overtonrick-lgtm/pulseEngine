// Business logic shared by the MCP tools and the website API.
import { config, producers } from "./config.js";
import { searchPlaces, score } from "./places.js";
import { searchDemo, demoServiceKey, demoServices } from "./demo-places.js";
import * as ghl from "./ghl.js";
import * as store from "./store.js";
import { assignSwitch } from "./switch.js";

// ---------- service + area matching ----------

const SERVICE_ALIASES = {
  plumber: ["plumber", "plumbing", "plumbers"],
  roofing: ["roof", "roofer", "roofers", "roofing", "roofing contractor"],
};

// What we send to Google for each known service key. Anything else is sent
// as the person said it ("dentist", "tax preparer"), so every kind of
// business can be searched.
const GOOGLE_TERMS = {
  plumber: "plumber",
  roofing: "roofing contractor",
  electrician: "electrician",
  hvac: "HVAC heating and air conditioning contractor",
  landscaping: "landscaping service",
  pest_control: "pest control service",
  cleaning: "house cleaning service",
  handyman: "handyman",
  painting: "house painter",
  garage_door: "garage door repair",
  appliance_repair: "appliance repair",
  tree_service: "tree service",
  gutters: "gutter cleaning and repair",
  flooring: "flooring contractor",
  pressure_washing: "pressure washing service",
  locksmith: "locksmith",
  water_damage: "water damage restoration",
  windows: "window replacement company",
  pet_grooming: "pet groomer",
};

export function googleTerm(service = "") {
  const key = demoServiceKey(service);
  if (key && GOOGLE_TERMS[key]) return GOOGLE_TERMS[key];
  return String(service).trim().slice(0, 80);
}

/** Where search works: the whole US with Google, Central Indiana with the demo listings. */
export function coverageName() {
  return usingDemoData() ? config.google.demoAreaName : config.google.coverageName;
}

export function canonicalService(service = "", need = "") {
  const text = `${service} ${need}`.toLowerCase();
  for (const [canon, aliases] of Object.entries(SERVICE_ALIASES)) {
    if (aliases.some((a) => text.includes(a))) return canon;
  }
  for (const p of producers) {
    if (p.keywords.some((k) => text.includes(k.toLowerCase()))) return p.service;
  }
  return service.trim().toLowerCase();
}

function inServiceArea(producer, location) {
  const loc = String(location || "").toLowerCase();
  if (!loc) return false;
  const zip = loc.match(/\b(\d{5})\b/)?.[1];
  if (zip && producer.zip_prefixes?.some((pre) => zip.startsWith(pre))) return true;
  return producer.service_area.some((city) => loc.includes(city.toLowerCase()));
}

export function matchingProducers(service, location, need = "") {
  const canon = canonicalService(service, need);
  return producers.filter((p) => p.service === canon && inServiceArea(p, location));
}

function publicProducer(p) {
  return {
    producer_id: p.id,
    name: p.name,
    service: p.service,
    agent_name: p.agent_name,
    description: p.description,
    service_area: p.service_area,
  };
}

// ---------- search ----------

// Demo data is used only while no Google key is configured.
export function usingDemoData() {
  return !config.google.apiKey;
}

// A partner shown as a regular listing in demo mode (it has no Google place).
function partnerListing(p) {
  return {
    place_id: `partner-${p.id}`,
    name: p.name,
    category: p.category || p.service,
    address: `${p.city || p.service_area[0]}, IN`,
    city: `${p.city || p.service_area[0]}, IN`,
    phone: p.demo_phone || p.phone || null,
    website: p.website || null,
    maps_url: null,
    rating: p.demo_rating ?? null,
    reviews: p.demo_reviews ?? 0,
    open_now: null,
    status: "OPERATIONAL",
    hours: p.demo_hours || null,
    description: p.description,
    serves_your_city: true,
    demo: true,
  };
}

/**
 * Search businesses. location: city, "City, ST" or ZIP anywhere in the US;
 * lat/lng: the person's position for "near me" (website only).
 */
export async function searchBusinesses({ service, location, need = "", limit = 5, lat = null, lng = null }) {
  const demo = usingDemoData();
  let canon = canonicalService(service, need);
  const near = Number.isFinite(lat) && Number.isFinite(lng);
  // Demo listings only exist for one area, so "near me" searches its main city there.
  const where = String(location || "").trim() || config.google.defaultCity || (near && demo ? "Indianapolis" : "");
  const available = where ? matchingProducers(service, where, need).map(publicProducer) : [];

  let options = [];
  let searchError = null;
  let outsideArea = false;
  let needLocation = false;
  try {
    let results;
    if (!where && !near) {
      needLocation = true;
      results = [];
    } else if (demo) {
      const out = searchDemo(service, where, { need, limit: Math.max(limit, 1), score });
      results = out.results;
      outsideArea = out.outside_area;
      if (!SERVICE_ALIASES[canon] && out.service_key) canon = out.service_key;
    } else {
      ({ results } = await searchPlaces(googleTerm(service || need), { location: where, lat, lng, limit: 20 }));
      const key = demoServiceKey(service, need);
      if (key) canon = key;
    }
    // KAI Pulse members serving this area are listed like any other business,
    // ranked by the same score (they are never pinned to the top).
    const partners = producers.filter((p) => available.some((a) => a.producer_id === p.id)).map(partnerListing);
    results = [...partners, ...results].sort((a, b) => score(b) - score(a)).slice(0, Math.max(limit, 1));

    const producerPlaceIds = new Map(
      producers.filter((p) => p.google_place_id).map((p) => [p.google_place_id, p]),
    );
    for (const p of producers) producerPlaceIds.set(`partner-${p.id}`, p);
    options = results.map((r) => {
      const prod = producerPlaceIds.get(r.place_id);
      return {
        ...r,
        kai_available: Boolean(prod),
        producer_id: prod?.id ?? null,
        score: Math.round(score(r) * 100) / 100,
      };
    });
  } catch (err) {
    searchError = err.message;
    console.error("[search]", err.message);
  }

  const recommended = options
    .filter((o) => o.rating && o.reviews >= 10)
    .slice(0, 3)
    .map((o) => o.name);

  let guidance;
  if (needLocation) {
    guidance = "Ask the caller which city, town or ZIP code to search near, then call this tool again.";
  } else if (available.length) {
    guidance =
      `A KAI Pulse partner covers this request: ${available.map((a) => a.name).join(", ")}. ` +
      `Offer the caller two choices: connect now with ${available[0].agent_name}, or hear all the options. ` +
      `Do not rank the partner above other businesses; present it as an option.`;
  } else if (options.length) {
    guidance =
      "No KAI Pulse partner covers this request. Share the top options with name, rating, review count and phone. " +
      "Explain why you suggest the first one (rating, number of reviews). Never call a business 'the best' and never quote prices.";
  } else if (outsideArea) {
    guidance = `This test server has demo listings for ${config.google.demoAreaName} only (live search is not switched on). Say so and ask for a city or ZIP there.`;
  } else {
    guidance =
      "No results were found. Apologise, suggest widening the area or trying a nearby city, or offer a callback from the KAI Pulse team.";
  }
  if (searchError) {
    guidance += " Live search is unavailable right now, so do not invent businesses.";
  }
  if (demo && options.length) {
    guidance += " These are demo listings for testing (fictional businesses). If the caller asks, say this is a test version with sample businesses.";
  }

  return {
    service: canon,
    location: where || (near ? "near you" : ""),
    coverage_area: coverageName(),
    kai_partners_available: available,
    options,
    recommended,
    source: demo ? "Demo data" : "Google Places",
    demo,
    search_error: searchError,
    guidance,
  };
}

// ---------- handoff ----------

function handoffNote(rec) {
  const lines = [
    `KAI Pulse handoff ${rec.inquiry_id}`,
    `Business: ${rec.producer_name}`,
    `Service: ${rec.service}`,
    `Name: ${rec.name || "-"}`,
    `Phone: ${rec.phone || "-"}`,
    `Email: ${rec.email || "-"}`,
    `Location: ${rec.location || "-"}`,
    `Need: ${rec.need || "-"}`,
    `Urgency: ${rec.urgency || "-"}`,
    `Preferred timing: ${rec.preferred_timing || "-"}`,
    `Budget: ${rec.budget || "-"}`,
    `Summary: ${rec.summary || "-"}`,
    `Consent to share: yes (${new Date(rec.created_at).toISOString()})`,
  ];
  return lines.join("\n");
}

export async function handoffToBusiness(input) {
  const producer = producers.find((p) => p.id === input.producer_id);
  if (!producer) {
    return {
      ok: false,
      error: `Unknown producer_id "${input.producer_id}".`,
      valid_producer_ids: producers.map((p) => p.id),
    };
  }
  if (input.consent !== true) {
    return {
      ok: false,
      error: "Consent missing. Ask the caller if they agree to share their details with the business, then call again with consent=true.",
    };
  }
  if (!input.phone && !input.email) {
    return { ok: false, error: "A phone number or email is required. Ask the caller for one." };
  }

  const key = store.contactKey(input);
  const dup = store.findDuplicate(producer.id, key);
  if (dup) {
    return {
      ok: true,
      duplicate: true,
      inquiry_id: dup.inquiry_id,
      transfer_to: producer.agent_name,
      switch_mode: config.switchMode,
      screen_switch: switchTo(producer, dup.inquiry_id),
      say: `You already have an open request with ${producer.name}, so I won't create a new one. ` + sayConnecting(producer, dup.inquiry_id),
    };
  }

  const rec = {
    inquiry_id: store.newInquiryId(),
    producer_id: producer.id,
    producer_name: producer.name,
    agent_name: producer.agent_name,
    service: producer.service,
    name: input.name || "",
    phone: input.phone || "",
    email: input.email || "",
    location: input.location || "",
    need: input.need || "",
    urgency: input.urgency || "",
    preferred_timing: input.preferred_timing || "",
    budget: input.budget || "",
    summary: input.summary || "",
    contact_key: key,
    created_at: Date.now(),
    crm: { status: "skipped", detail: "GHL not configured (dry run)" },
  };

  if (ghl.ghlConfigured()) {
    try {
      const contact = await ghl.upsertContact({
        name: rec.name,
        phone: rec.phone,
        email: rec.email,
        tags: ["kai-pulse", "kai-handoff", `producer:${producer.id}`, `service:${producer.service}`],
      });
      rec.contact_id = contact.id;
      await ghl.addNote(contact.id, handoffNote(rec));

      const pipelineId = producer.pipeline_id || config.ghl.pipelineId;
      const stageId =
        producer.stage_id || config.ghl.newInquiryStageId || (pipelineId ? await ghl.newInquiryStageId(pipelineId).catch(() => "") : "");
      let opportunity = null;
      let reused = false;
      if (pipelineId && stageId) {
        opportunity = await ghl.findOpenOpportunity({ contactId: contact.id, pipelineId }).catch(() => null);
        reused = Boolean(opportunity);
        if (!opportunity) {
          opportunity = await ghl.createOpportunity({
            contactId: contact.id,
            name: `${producer.name} - ${rec.name || rec.phone || rec.email} - ${rec.inquiry_id}`,
            pipelineId,
            stageId,
          });
        }
      }
      rec.crm = {
        status: "ok",
        contact_id: contact.id,
        new_contact: contact.isNew,
        opportunity_id: opportunity?.id ?? null,
        opportunity_reused: reused,
        ...(pipelineId && stageId ? {} : { note: "Set GHL_PIPELINE_ID (and check the token has opportunities scopes) to create opportunities" }),
      };
    } catch (err) {
      rec.crm = { status: "error", detail: err.message };
      console.error("[handoff] GHL error:", err.message);
    }
  }

  store.saveInquiry(rec);
  const sw = switchTo(producer, rec.inquiry_id);

  return {
    ok: true,
    duplicate: false,
    inquiry_id: rec.inquiry_id,
    transfer_to: producer.agent_name,
    switch_mode: config.switchMode,
    screen_switch: sw,
    crm: rec.crm,
    say: sayConnecting(producer, rec.inquiry_id),
  };
}

// In "website" mode the page swaps to the partner's voice agent by itself;
// in "transfer" mode GHL's Agent Transfer moves the call.
function switchTo(producer, inquiryId) {
  store.markHandoff(inquiryId, producer.id);
  if (config.switchMode !== "website") return false;
  return assignSwitch({
    inquiry_id: inquiryId,
    widget: producer.widget,
    agent_name: producer.agent_name,
    producer_name: producer.name,
  });
}

function sayConnecting(producer, inquiryId) {
  const ref = `Your reference is ${inquiryId.split("").join(" ")}.`;
  if (config.switchMode === "website") {
    return `Thanks. I've passed your details to ${producer.name}. ${ref} In a few seconds your screen will connect you to ${producer.agent_name}. Goodbye for now.`;
  }
  return `Thanks. I've passed your details to ${producer.name}. ${ref} Connecting you to ${producer.agent_name} now.`;
}

function publicContext(rec) {
  const { contact_key, crm, ...rest } = rec;
  return { ...rest, created_at: new Date(rec.created_at).toISOString() };
}

export async function getHandoffContext({ inquiry_id, phone, email, producer_id }) {
  let rec = inquiry_id ? store.getInquiry(inquiry_id) : null;
  // No reference or contact given: the caller was just switched over, so use
  // the newest handoff to this business from the last few minutes.
  if (!rec && !inquiry_id && !phone && !email) {
    rec = store.claimRecentHandoff(producer_id);
    if (rec) return { found: true, source: "recent-handoff", context: publicContext(rec) };
    return {
      found: false,
      guidance: "No recent handoff found. Ask for the reference number on their screen or the phone number they gave KAI Pulse, then call this tool again with it.",
    };
  }
  if (!rec) {
    const key = store.contactKey({ phone, email });
    if (key) rec = store.getLatestForContact(key);
  }
  if (rec) return { found: true, source: "kai-pulse", context: publicContext(rec) };

  // Fallback after a restart: read the latest handoff note from GHL.
  const query = phone || email;
  if (query && ghl.ghlConfigured()) {
    try {
      const contact = await ghl.findContact(query);
      if (contact) {
        const notes = await ghl.listNotes(contact.id);
        const note = notes
          .filter((n) => String(n.body || "").startsWith("KAI Pulse handoff"))
          .sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded))[0];
        if (note) return { found: true, source: "ghl-note", context: { contact_id: contact.id, note: note.body } };
      }
    } catch (err) {
      console.error("[context] GHL lookup failed:", err.message);
    }
  }

  return {
    found: false,
    guidance: "No handoff found. Greet the caller and ask for their name, location and what they need.",
  };
}

// ---------- human follow-up (widget voice calls cannot use Call Transfer) ----------

export async function requestHumanFollowup({ name, phone, email, reason, producer_id }) {
  if (!phone && !email) return { ok: false, error: "Ask for a phone number or email first." };
  const tags = ["kai-pulse", "human-handoff"];
  if (producer_id) tags.push(`producer:${producer_id}`);
  if (!ghl.ghlConfigured()) {
    return { ok: true, crm: "skipped (dry run)", say: "I've asked a team member to follow up with you shortly." };
  }
  try {
    const contact = await ghl.upsertContact({ name, phone, email, tags });
    await ghl.addNote(
      contact.id,
      `KAI Pulse human follow-up requested\nReason: ${reason || "-"}\nBusiness: ${producer_id || "KAI Pulse"}`,
    );
    return { ok: true, say: "I've asked a team member to follow up with you shortly." };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ---------- website forms ----------

export async function submitConsumerRequest(f) {
  const tags = ["kai-pulse", "consumer-request", `service:${canonicalService(f.service, f.details)}`];
  const note = [
    "KAI Pulse consumer request (website form)",
    `Service: ${f.service}`,
    `Location: ${f.location}`,
    `Details: ${f.details || "-"}`,
    `Preferred timing: ${f.timing || "-"}`,
  ].join("\n");
  return saveForm({ name: f.name, phone: f.phone, email: f.email, tags, note });
}

export async function submitBusinessListing(f) {
  const kind = f.kind === "claim" ? "claim-request" : "business-listing";
  const tags = ["kai-pulse", kind, `service:${canonicalService(f.category)}`];
  const note = [
    f.kind === "claim" ? "KAI Pulse Claim This Business request" : "KAI Pulse business listing request",
    `Business: ${f.business_name}`,
    `Category: ${f.category}`,
    `City: ${f.city}`,
    `Website: ${f.website || "-"}`,
    `Google place_id: ${f.place_id || "-"}`,
    "Status: pending manual review",
  ].join("\n");
  return saveForm({ name: f.owner_name, phone: f.phone, email: f.email, tags, note });
}

async function saveForm({ name, phone, email, tags, note }) {
  if (!ghl.ghlConfigured()) {
    console.log("[form dry run]", { name, phone, email, tags, note });
    return { ok: true, dry_run: true };
  }
  const contact = await ghl.upsertContact({ name, phone, email, tags });
  await ghl.addNote(contact.id, note);
  return { ok: true };
}

// ---------- business agents (Voice AI and Conversation AI via MCP) ----------

/** Find a KAI Pulse member by id, or by (part of) its name or agent name. */
export function findProducer({ producer_id, business_name } = {}) {
  if (producer_id) {
    const p = producers.find((x) => x.id === String(producer_id).trim());
    if (p) return p;
  }
  const q = String(business_name || producer_id || "").toLowerCase().trim();
  if (!q) return null;
  return (
    producers.find((p) => p.name.toLowerCase() === q || p.agent_name.toLowerCase() === q) ||
    producers.find((p) => p.name.toLowerCase().includes(q) || q.includes(p.name.toLowerCase()) || p.agent_name.toLowerCase().includes(q)) ||
    null
  );
}

/** Everything a business's AI agent may say about the business. */
export function getBusinessProfile(args = {}) {
  const p = findProducer(args);
  if (!p) {
    return {
      found: false,
      error: "No KAI Pulse business matches. Use one of the producer_id values listed.",
      businesses: producers.map((x) => ({ producer_id: x.id, name: x.name, agent_name: x.agent_name, category: x.category || x.service })),
    };
  }
  return {
    found: true,
    producer_id: p.id,
    name: p.name,
    agent_name: p.agent_name,
    category: p.category || p.service,
    tagline: p.tagline || "",
    about: p.about || p.description,
    services: p.services || [],
    published_price_ranges: p.prices || [],
    faqs: p.faqs || [],
    hours: p.demo_hours || null,
    emergency_24_7: Boolean(p.emergency),
    years_in_business: p.years_in_business ?? null,
    city: p.city || p.service_area[0],
    service_area: p.service_area,
    phone_for_customers: p.phone || null,
    demo_business: !p.phone,
    rules: [
      "Answer only from this profile; if something isn't here, say the team will answer and offer to take a request.",
      "Share prices only as the published 'typically' ranges, with the final price after an inspection or quote.",
      "Never say an appointment is booked or confirmed: requests go to the team, who confirm directly.",
      "To capture a request, collect name, phone or email, address or city, what they need (and a preferred day and time for appointments), ask for consent, then call submit_business_request.",
      ...(p.phone ? [] : ["This is a demo business with no working phone line: don't give out a number, offer to take a request."]),
    ],
  };
}

/** Quote or appointment request captured by a business's voice or chat agent. */
export async function submitAgentRequest(args = {}) {
  const p = findProducer(args);
  if (!p) return { ok: false, error: "Unknown business. Call get_business_profile first to get the producer_id." };
  if (args.consent !== true) {
    return { ok: false, error: `Consent missing. Ask: "Is it OK to send your details and request to ${p.name}?" and call again with consent=true.` };
  }
  const { submitBusinessRequest } = await import("./leads.js");
  const channel = args.channel === "voice" ? "voice" : "chat";
  const out = await submitBusinessRequest({
    business_id: p.id,
    type: args.type === "appointment" ? "appointment" : "quote",
    name: String(args.name || "").trim(),
    phone: args.phone || "",
    email: args.email || "",
    location: args.location || "",
    details: args.details || "",
    preferred_time: args.preferred_time || "",
    consent: true,
    summary: args.summary || "",
    source: channel === "voice" ? `${p.agent_name} voice agent` : `${p.agent_name} chat agent (GHL Conversation AI)`,
  });
  if (!out.ok) return { ok: false, error: out.error };
  return {
    ok: true,
    reference: out.reference,
    dry_run: out.dry_run,
    say:
      args.type === "appointment"
        ? `I've sent your appointment request to ${p.name}. Your reference is ${out.reference}. It isn't confirmed yet: the team will contact you to confirm a time.`
        : `I've sent your quote request to ${p.name}. Your reference is ${out.reference}. The team will contact you with a price.`,
  };
}
