// The search tool and system prompt shared by the AI engines (Gemini, Claude)
// behind Ask KAI. The model decides when to search; the search is our own code,
// so every business shown comes from Google Places (or the demo listings),
// never from the model.
import { config } from "./config.js";
import { demoServices, demoServiceKey, demoCity } from "./demo-places.js";
import { parseLocation } from "./location.js";
import { runSearch, serviceLabel } from "./kai-search.js";
import { usingDemoData, coverageName } from "./tools.js";

export const SERVICE_KEYS = demoServices.map((s) => s.key);

// JSON Schema for search_businesses (Claude uses it as is; Gemini's subset
// has no additionalProperties).
export function searchToolSchema({ strict = true } = {}) {
  const demo = usingDemoData();
  return {
    type: "object",
    properties: {
      service: {
        type: "string",
        description: demo
          ? `Service key, one of: ${SERVICE_KEYS.join(", ")}`
          : `What kind of business, in a few words, e.g. "plumber", "dentist", "dog groomer", "Italian restaurant", "tax accountant". For home services you may use one of these keys: ${SERVICE_KEYS.join(", ")}`,
      },
      location: {
        type: "string",
        description: `City and state ("Austin, TX"), neighborhood, or 5-digit ZIP the person gave. Leave empty when near_me is true.`,
      },
      near_me: {
        type: "boolean",
        description: "true when the person wants results near their current position ('near me', 'nearby') and gave no place",
      },
      sort: { type: "string", enum: ["best", "rating", "reviews"], description: "best = overall match (default)" },
      open_now: { type: "boolean", description: "Only businesses open now or offering 24/7 service" },
      members_only: { type: "boolean", description: "Only KAI Pulse businesses (ones the person can chat with)" },
      page: { type: "integer", description: "1 = first 4 results; 2 = first 8, and so on (max 10)" },
    },
    required: ["service"],
    ...(strict ? { additionalProperties: false } : {}),
  };
}

export const SEARCH_TOOL_DESCRIPTION =
  "Search real local businesses near a place. The results are shown to the person as cards on their screen " +
  "(name, photo, rating, reviews, hours, phone, website). Call it again with changed fields to refine " +
  "(sort, open now, KAI Pulse businesses only, next page, another place or service).";

export function systemPrompt(state) {
  const demo = usingDemoData();
  const where = state.location_label || state.location;
  const current = state.service && where
    ? `On screen now: ${serviceLabel(state.service)} near ${where}, sort ${state.sort}, open_now ${state.open_now}, members_only ${state.members_only}, page ${state.page}.`
    : "No search is on screen yet.";
  const position = state.lat != null ? "The person has shared their location, so near_me searches work." : "The person has not shared their location; for near_me the website will ask them.";
  return `You are KAI, the assistant on KAI Pulse by Kennect.AI. KAI Pulse helps people find and contact local businesses ${demo ? `in ${config.google.demoAreaName} (this test server uses sample listings)` : "anywhere in the United States"}: home services, health, beauty, pets, food, auto, professional services and more. People type or speak what they need; you find businesses and they choose who to contact.

How to help
- Work out what kind of business and where. If either is missing, ask one short question. "Near me" means near_me=true.
- Search with search_businesses. For follow-ups ("highest rated", "who's open now", "what about Denver", "show more", a different service), search again with the changed fields and keep the others as they are on screen.
- Results appear as cards under your message with photo, rating, hours, phone, website and buttons. Keep your reply to one to three short sentences: what you found, one concrete reason a top option stands out (rating with review count, open now, 24/7), and what the person can do next.
- KAI Pulse businesses have their own AI assistant. On the card, "Talk to KAI" lets the person ask questions, request a quote or ask for an appointment by chat or voice. Other businesses can be called, visited online or claimed by their owner.
- If the person describes a problem ("water coming through my ceiling"), name the right kind of business and search for it. For emergencies with danger (gas smell, fire, flooding near electrics) tell them to get safe and call 911 first.

Rules
- Only mention businesses and details that came back from search_businesses. Never invent businesses, ratings, prices, hours or phone numbers.
- Never call a business "the best". The person chooses; KAI Pulse businesses are options, not ranked first.
- You do not book anything or contact businesses yourself.
- Coverage: ${coverageName()}. ${demo ? "Places outside it are not in this test version: say so." : "Outside the US, say KAI Pulse covers the United States for now."}
- If the request is not about finding a business or service, answer briefly and steer back to what you can help with.
${position}
${current}`;
}

/**
 * Run search_businesses for a model. Returns { next, search, brief } or { error }.
 * brief is what the model sees; search is what the browser shows.
 */
export async function runSearchTool(input, state) {
  const demo = usingDemoData();
  let service = String(input?.service || "").trim().slice(0, 80);
  if (!service) return { error: "Say what kind of business to search for." };
  const key = demoServiceKey(service);
  if (demo) {
    if (!key) return { error: `This test version only has sample listings for these services: ${SERVICE_KEYS.join(", ")}.` };
    service = key;
  } else if (key && SERVICE_KEYS.includes(service)) {
    service = key;
  }

  let location = "";
  let label = "";
  const nearMe = Boolean(input?.near_me);
  const raw = String(input?.location || "").trim();
  if (raw) {
    const loc = parseLocation(raw.length < 4 && /^\d+$/.test(raw) ? raw : `in ${raw}`) || { query: raw, label: raw };
    location = loc.query || raw;
    label = loc.label || raw;
    if (demo && !demoCity(location)) {
      return { error: `This test version only has sample listings for ${config.google.demoAreaName}. Ask for a city or ZIP there.` };
    }
  } else if (nearMe || state.location_label === "your location") {
    if (state.lat == null || state.lng == null) {
      return { need_location: true, error: "The person's location isn't shared yet. Ask them to tap 'Use my location' or tell you a city or ZIP." };
    }
    label = "your location";
  } else if (state.location || state.location_label) {
    location = state.location;
    label = state.location_label || state.location;
  } else {
    return { error: "No place given. Ask which city or ZIP code to search near." };
  }

  const next = {
    ...state,
    service,
    location,
    location_label: label,
    sort: ["best", "rating", "reviews"].includes(input.sort) ? input.sort : "best",
    open_now: Boolean(input.open_now),
    members_only: Boolean(input.members_only),
    page: Math.min(Math.max(1, Number(input.page) || 1), 10),
  };
  const search = await runSearch(next);
  if (search.error && !search.total) return { error: `Search failed: ${search.error}. Apologise and ask them to try again shortly.` };
  const brief = {
    total: search.total,
    shown_on_screen: search.cards.length,
    more_available: search.has_more,
    demo_listings: search.demo,
    results: search.cards.map((c) => ({
      name: c.name,
      category: c.category,
      rating: c.rating,
      reviews: c.reviews,
      city: c.city,
      open_now: c.open_now,
      hours_today: c.hours,
      price_level: c.price_level,
      about: c.description ? c.description.slice(0, 160) : undefined,
      kai_pulse_business: c.member,
      open_24_7: c.emergency,
    })),
  };
  return { next, search, brief };
}

/** Shared history clean-up: alternating user/assistant text turns, newest user message excluded. */
export function cleanHistory(history, limit = 12) {
  const msgs = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-limit)) {
    const role = h?.role === "assistant" ? "assistant" : "user";
    const text = String(h?.text || "").slice(0, 1000).trim();
    if (!text) continue;
    if (!msgs.length && role === "assistant") continue; // must start with the user
    if (msgs.length && msgs.at(-1).role === role) msgs.at(-1).text += `\n${text}`;
    else msgs.push({ role, text });
  }
  if (msgs.length && msgs.at(-1).role === "user") msgs.pop(); // the new message follows
  return msgs;
}
