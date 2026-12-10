// Consumer KAI: the conversational search behind "Ask KAI Anything".
//
// The browser keeps the conversation state and sends it back each turn, so
// the server stays stateless. Two engines produce the same response shape:
//  - rules  : built in, always available, deterministic
//  - claude : used when ANTHROPIC_API_KEY is set; falls back to rules on error
import { config } from "./config.js";
import { demoServiceKey, findLocation, demoServices } from "./demo-places.js";
import { runSearch, serviceLabel } from "./kai-search.js";

const EXAMPLE_CITIES = ["Indianapolis", "Carmel", "Fishers", "Greenwood"];

/** Clean up whatever the browser sent as state. */
export function cleanState(s = {}) {
  const str = (v, n = 60) => (typeof v === "string" ? v.slice(0, n) : "");
  return {
    service: str(s.service),
    location: str(s.location, 80),
    location_label: str(s.location_label, 80),
    sort: ["best", "rating", "reviews"].includes(s.sort) ? s.sort : "best",
    open_now: Boolean(s.open_now),
    members_only: Boolean(s.members_only),
    page: Math.min(Math.max(1, Number(s.page) || 1), 10),
  };
}

// ---------- shared reply pieces ----------

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function describeFilters(f) {
  const bits = [];
  if (f.members_only) bits.push("KAI Pulse businesses only");
  if (f.open_now) bits.push("open now or 24/7");
  if (f.sort === "rating") bits.push("highest rated first");
  if (f.sort === "reviews") bits.push("most reviewed first");
  return bits.length ? ` (${bits.join(", ")})` : "";
}

export function summarize(search, state) {
  const where = state.location_label || state.location;
  const label = search.service_label.toLowerCase();
  if (!search.total) {
    if (search.filters.members_only) {
      return `There's no KAI Pulse business for ${label} near ${where} yet. Want me to show all the options instead?`;
    }
    return `I couldn't find ${label} listings near ${where}. Try a nearby city or a different service.`;
  }
  const first = search.cards[0];
  let text = `Here ${search.total === 1 ? "is" : "are"} ${plural(search.total, `${label} option`, `${label} options`)} near ${where}${describeFilters(search.filters)}.`;
  if (first?.rating) {
    text += ` ${first.name} has ${first.rating} stars from ${plural(first.reviews, "review", "reviews")}.`;
  }
  const m = search.members_in_results;
  if (search.filters.members_only) {
    text += ` Tap "Talk to KAI" on a card to ask questions, request a quote or ask for an appointment.`;
  } else if (m) {
    text += ` ${m === 1 ? "One is a KAI Pulse business" : `${m} are KAI Pulse businesses`}: you can chat with ${m === 1 ? "its" : "their"} KAI to ask questions, request a quote or ask for an appointment.`;
  } else {
    text += " None of these are on KAI Pulse yet, so call them directly or visit their website.";
  }
  return text;
}

export function suggestionsFor(search, state) {
  const out = [];
  if (search?.has_more) out.push("Show me more");
  if (state.sort !== "rating") out.push("Highest rated");
  if (!state.open_now && search?.cards?.length) out.push("Open now or 24/7");
  if (!state.members_only && search?.members_in_results) out.push("Only KAI Pulse businesses");
  if (state.members_only || state.open_now || state.sort !== "best") out.push("Clear filters");
  const other = EXAMPLE_CITIES.find((c) => c !== state.location);
  if (other) out.push(`What about ${other}?`);
  return out.slice(0, 4);
}

// ---------- rule-based engine ----------

const RE = {
  more: /\b(more|other|others|else|next|see more|show more|keep going)\b/i,
  rating: /\b(highest|top|best|better|good)[- ]?(rated|ratings?|reviewed)?\b|\bmost stars\b|\bfive stars?\b/i,
  reviews: /\bmost (reviews|reviewed|popular)\b|\bpopular\b/i,
  openNow: /\b(open now|open today|right now|tonight|24\/7|24-7|emergency|urgent|asap|immediately)\b/i,
  members: /\b(kai pulse|kai businesses|kai business|members?|partners?|chat with|talk to (a|the)? ?business|quote|appointment)\b/i,
  clear: /\b(clear|reset|remove|all) (the )?(filters?|options|results)\b|\bshow (me )?all\b|\bshow everything\b/i,
  price: /\b(price|prices|cost|costs|how much|cheap|cheapest|expensive|rates?)\b/i,
  thanks: /^\s*(thanks|thank you|thx|great|perfect|ok|okay|cool|awesome)[.! ]*$/i,
  greet: /^\s*(hi|hello|hey|good (morning|afternoon|evening))[.! ]*$/i,
  person: /\b(real person|human|someone from kai|customer service|support)\b/i,
};

async function rulesTurn(message, prev) {
  const text = String(message).trim();
  const s = { ...prev };
  const svc = demoServiceKey(text);
  const loc = findLocation(text);
  let changed = false;

  if (loc?.outside) {
    return {
      reply: `${loc.outside} is outside the area this version covers. KAI Pulse is starting in ${config.google.areaName}: try a city like Indianapolis, Carmel, Fishers or Anderson, or a ZIP code.`,
      state: s,
      search: null,
      suggestions: EXAMPLE_CITIES.map((c) => `Search in ${c}`),
    };
  }

  if (svc && svc !== s.service) {
    Object.assign(s, { service: svc, sort: "best", open_now: false, members_only: false, page: 1 });
    changed = true;
  }
  if (loc?.city && loc.city !== s.location) {
    Object.assign(s, { location: loc.city, location_label: loc.label, page: 1 });
    changed = true;
  }

  if (RE.clear.test(text)) {
    Object.assign(s, { sort: "best", open_now: false, members_only: false, page: 1 });
    changed = true;
  } else {
    if (RE.reviews.test(text)) { s.sort = "reviews"; s.page = 1; changed = true; }
    else if (RE.rating.test(text)) { s.sort = "rating"; s.page = 1; changed = true; }
    if (RE.openNow.test(text)) { s.open_now = true; s.page = 1; changed = true; }
    if (RE.members.test(text) && !svc) { s.members_only = true; s.page = 1; changed = true; }
    if (RE.more.test(text) && !svc && !loc) { s.page += 1; changed = true; }
  }

  if (RE.person.test(text)) {
    return {
      reply: "I can't put you through to a person from here yet. Each KAI Pulse business has its own KAI that passes your request to their team, and you can always call a business directly from its card.",
      state: s, search: null, suggestions: [],
    };
  }

  if (!s.service) {
    const hello = RE.greet.test(text) ? "Hi! " : "";
    return {
      reply: `${hello}What do you need help with? Tell me the service and your city, for example "a plumber in Carmel" or "a dog groomer near 46033".`,
      state: s,
      search: null,
      suggestions: ["Find a plumber near me", "Find a roofer near me", "Get a quote for new windows", "Book a dog groomer"],
    };
  }
  if (!s.location) {
    return {
      reply: `Sure, I can find ${serviceLabel(s.service).toLowerCase()} options. What city or ZIP code should I search near?`,
      state: s,
      search: null,
      suggestions: EXAMPLE_CITIES,
    };
  }

  if (!changed) {
    if (RE.price.test(text)) {
      return {
        reply: "I don't quote prices myself. KAI Pulse businesses list their typical price ranges on their profile, and their KAI can take a quote request for an exact price.",
        state: s, search: null, suggestions: ["Only KAI Pulse businesses"],
      };
    }
    if (RE.thanks.test(text)) {
      return { reply: "You're welcome! Ask me anytime if you need another pro.", state: s, search: null, suggestions: [] };
    }
    return {
      reply: `I'm still showing ${serviceLabel(s.service).toLowerCase()} options near ${s.location_label || s.location}. You can ask for the highest rated, who's open now, another city, or a different service.`,
      state: s, search: null, suggestions: suggestionsFor(null, s),
    };
  }

  const search = await runSearch(s);
  return { reply: summarize(search, s), state: s, search, suggestions: suggestionsFor(search, s) };
}

// ---------- entry point ----------

export function usingClaude() {
  return Boolean(config.anthropic.apiKey);
}

/**
 * One chat turn. history = [{ role: "user"|"assistant", text }] (earlier turns only).
 * Returns { reply, state, search|null, suggestions, engine }.
 */
export async function kaiChat({ message, state, history = [] }) {
  const prev = cleanState(state);
  if (usingClaude()) {
    try {
      const { claudeTurn } = await import("./kai-claude.js");
      return { ...(await claudeTurn(message, prev, history)), engine: "claude" };
    } catch (err) {
      console.error("[kai] Claude unavailable, using rules:", err.message);
    }
  }
  return { ...(await rulesTurn(message, prev)), engine: "rules" };
}

export const supportedServices = () => demoServices.map((s) => s.key);
