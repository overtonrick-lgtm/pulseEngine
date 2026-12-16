// Consumer KAI: the conversational search behind "Ask KAI Anything".
//
// The browser keeps the conversation state and sends it back each turn, so
// the server stays stateless. Two engines produce the same response shape:
//  - rules  : built in, always available, deterministic
//  - gemini : used when GEMINI_API_KEY is set (Google Gemini)
//  - claude : used when ANTHROPIC_API_KEY is set and Gemini is not
// The AI engines fall back to rules on any error.
import { config } from "./config.js";
import { demoServiceKey, demoCity, demoServices } from "./demo-places.js";
import { parseLocation } from "./location.js";
import { runSearch, serviceLabel } from "./kai-search.js";
import { usingDemoData, coverageName } from "./tools.js";

const LIVE_CITIES = ["Austin, TX", "Denver, CO", "Chicago, IL", "Miami, FL"];
const DEMO_CITIES = ["Indianapolis", "Carmel", "Fishers", "Greenwood"];
export const exampleCities = () => (usingDemoData() ? DEMO_CITIES : LIVE_CITIES);

const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Clean up whatever the browser sent as state. */
export function cleanState(s = {}) {
  const str = (v, n = 60) => (typeof v === "string" ? v.slice(0, n) : "");
  return {
    service: str(s.service),
    location: str(s.location, 80),
    location_label: str(s.location_label, 80),
    // The person's position, sent by the browser only after they allow it.
    lat: num(s.lat, 15, 72),
    lng: num(s.lng, -180, -60),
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
  const where = state.location_label === "your location" ? "you" : state.location_label || state.location;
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
  const other = exampleCities().find((c) => c !== state.location && c !== state.location_label);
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
  const svc = demoServiceKey(text) || (usingDemoData() ? null : freeService(text));
  let loc = parseLocation(text);
  let changed = false;

  if (loc?.near_me) {
    if (s.lat != null && s.lng != null) loc = { query: "", label: "your location", near: true };
    else if (s.location) loc = null; // keep the place already on screen
    else {
      if (svc) Object.assign(s, { service: svc, sort: "best", open_now: false, members_only: false, page: 1 });
      return {
        reply: `Sure. Where should I search? Tap "Use my location", or tell me a city or ZIP code.`,
        state: s,
        search: null,
        need_location: true,
        suggestions: exampleCities(),
      };
    }
  }

  if (loc && !loc.near && usingDemoData() && !demoCity(loc.query)) {
    return {
      reply: `This test version only has sample listings for ${config.google.demoAreaName}. Try a city like Indianapolis, Carmel or Fishers, or a ZIP code there.`,
      state: s,
      search: null,
      suggestions: DEMO_CITIES.map((c) => `Search in ${c}`),
    };
  }

  if (svc && svc !== s.service) {
    Object.assign(s, { service: svc, sort: "best", open_now: false, members_only: false, page: 1 });
    changed = true;
  }
  if (loc?.near) {
    if (s.location || s.location_label !== "your location") changed = true;
    Object.assign(s, { location: "", location_label: "your location", page: 1 });
  } else if (loc?.query && loc.query !== s.location) {
    Object.assign(s, { location: loc.query, location_label: loc.label, page: 1 });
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
      reply: `${hello}What do you need help with? Tell me the service and your city, for example "a plumber in ${exampleCities()[0]}" or "a dog groomer near me".`,
      state: s,
      search: null,
      suggestions: ["Find a plumber near me", "Find a roofer near me", "Get a quote for new windows", "Book a dog groomer"],
    };
  }
  if (!s.location && s.location_label !== "your location") {
    return {
      reply: `Sure, I can find ${serviceLabel(s.service).toLowerCase()} options. What city or ZIP code should I search near? You can also tap "Use my location".`,
      state: s,
      search: null,
      need_location: true,
      suggestions: exampleCities(),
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

// "I need a dentist in Austin" -> "dentist" (live search can find any business).
function freeService(text) {
  const t = String(text).toLowerCase().replace(/[?.!]/g, " ");
  const m = t.match(/\b(?:need|find|finding|looking for|look for|want|get|book|recommend|suggest|search for|show me|any|best|good|top|cheap|affordable|local)\s+(?:me\s+)?(?:a|an|some|the|good|best|top|local|reliable|cheap)?\s*([a-z][a-z &'-]{2,40}?)(?=\s+(?:in|near|around|at|for|who|that|open|close|nearby|to)\b|\s*$)/);
  const raw = m?.[1] || (/^[a-z][a-z &'-]{2,30}\s+(?:in|near)\b/.test(t) ? t.split(/\s+(?:in|near)\b/)[0] : "");
  const svc = raw.replace(/\b(me|please|someone|somebody|place|places|company|companies)\b/g, "").replace(/\s+/g, " ").trim();
  if (!svc || /^(help|it|this|that|one|something|anything)$/.test(svc)) return null;
  return svc.slice(0, 50);
}

// ---------- entry point ----------

export function usingClaude() {
  return Boolean(config.anthropic.apiKey);
}

export function usingGemini() {
  return Boolean(config.gemini.apiKey);
}

/** Which engine answers Ask KAI: "gemini", "claude" or "rules". */
export function kaiEngineName() {
  return usingGemini() ? "gemini" : usingClaude() ? "claude" : "rules";
}

/**
 * One chat turn. history = [{ role: "user"|"assistant", text }] (earlier turns only).
 * Returns { reply, state, search|null, suggestions, engine }.
 */
export async function kaiChat({ message, state, history = [] }) {
  const prev = cleanState(state);
  if (usingGemini()) {
    try {
      const { geminiTurn } = await import("./kai-gemini.js");
      return { ...(await geminiTurn(message, prev, history)), engine: "gemini" };
    } catch (err) {
      console.error("[kai] Gemini unavailable, falling back:", err.message);
    }
  }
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
