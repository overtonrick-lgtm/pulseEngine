// Claude-powered turn for Consumer KAI. Loaded only when ANTHROPIC_API_KEY is
// set. Claude decides when to search; the search itself is our own code, so
// every business shown comes from the listings, never from the model.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { demoServices, findLocation } from "./demo-places.js";
import { runSearch } from "./kai-search.js";
import { summarize, suggestionsFor } from "./kai-engine.js";

const client = new Anthropic({ apiKey: config.anthropic.apiKey, timeout: 30_000, maxRetries: 1 });
const SERVICE_KEYS = demoServices.map((s) => s.key);

const tools = [
  {
    name: "search_businesses",
    description:
      "Search local businesses for a service near a city or ZIP code in the coverage area. " +
      "The results are shown to the person as cards on their screen. Call it again with changed " +
      "fields to refine (sort, open now, KAI Pulse businesses only, next page, another city or service).",
    input_schema: {
      type: "object",
      properties: {
        service: { type: "string", enum: SERVICE_KEYS, description: "Service key" },
        location: { type: "string", description: "City name or 5-digit ZIP code the person gave" },
        sort: { type: "string", enum: ["best", "rating", "reviews"], description: "best = overall match (default)" },
        open_now: { type: "boolean", description: "Only businesses open now or offering 24/7 service" },
        members_only: { type: "boolean", description: "Only KAI Pulse businesses (ones you can chat with)" },
        page: { type: "integer", minimum: 1, maximum: 10, description: "1 = first 4 results; 2 = first 8, and so on" },
      },
      required: ["service", "location"],
      additionalProperties: false,
    },
  },
];

function systemPrompt(state) {
  const services = demoServices.map((s) => `${s.key} (${s.label})`).join(", ");
  const current = state.service && state.location
    ? `On screen now: ${state.service} near ${state.location_label || state.location}, sort ${state.sort}, open_now ${state.open_now}, members_only ${state.members_only}, page ${state.page}.`
    : "No search is on screen yet.";
  return `You are KAI, the assistant on the KAI Pulse website by Kennect.AI. KAI Pulse connects people with local businesses in ${config.google.areaName}. People type or speak what they need; you find businesses for them and they choose who to contact.

How to help
- Work out the service and the city or ZIP. If either is missing, ask one short question. Do not guess a location from "near me".
- Search with search_businesses. For follow-ups ("highest rated", "who's open now", "what about Fishers", "show more", a different service), search again with the changed fields; keep the other fields as they are on screen.
- Results appear as cards under your message, with name, rating, phone and buttons. So keep your reply to one to three short sentences: what you found, one reason a top option stands out (rating, review count), and what the person can do next.
- KAI Pulse businesses have their own KAI. The person can tap "Talk to KAI" on the card to ask questions, request a quote or ask for an appointment. Other businesses can be called or visited directly.

Rules
- Only mention businesses, ratings and details from search results. Never invent them, and never quote prices.
- Never call a business "the best". The person chooses; KAI Pulse businesses are options, not ranked first.
- You do not book anything or contact businesses yourself.
- Places outside ${config.google.areaName} are not covered yet: say so and ask for a city or ZIP there.
- If the request is not for a local business or service, briefly say what you can help with.

Services you can search: ${services}.
${current}`;
}

function cleanHistory(history) {
  const msgs = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-12)) {
    const role = h?.role === "assistant" ? "assistant" : "user";
    const text = String(h?.text || "").slice(0, 1000).trim();
    if (!text) continue;
    if (!msgs.length && role === "assistant") continue; // must start with the user
    if (msgs.length && msgs.at(-1).role === role) msgs.at(-1).content += `\n${text}`;
    else msgs.push({ role, content: text });
  }
  if (msgs.length && msgs.at(-1).role === "user") msgs.pop(); // the new message follows
  return msgs;
}

async function runTool(input, state) {
  if (!SERVICE_KEYS.includes(input?.service)) return { error: "Unknown service. Use one of the listed service keys." };
  const loc = findLocation(String(input.location || ""));
  if (!loc) return { error: "No usable city or ZIP. Ask the person which city or ZIP to search near." };
  if (loc.outside) return { error: `${loc.outside} is outside ${config.google.areaName}. Ask for a city or ZIP there.` };
  const next = {
    ...state,
    service: input.service,
    location: loc.city,
    location_label: loc.label,
    sort: ["best", "rating", "reviews"].includes(input.sort) ? input.sort : "best",
    open_now: Boolean(input.open_now),
    members_only: Boolean(input.members_only),
    page: Math.min(Math.max(1, Number(input.page) || 1), 10),
  };
  const search = await runSearch(next);
  const brief = {
    total: search.total,
    shown_on_screen: search.cards.length,
    more_available: search.has_more,
    demo_listings: search.demo,
    results: search.cards.map((c) => ({
      name: c.name,
      rating: c.rating,
      reviews: c.reviews,
      city: c.city,
      kai_pulse_business: c.member,
      open_24_7: c.emergency,
      hours: c.hours,
    })),
  };
  return { next, search, brief };
}

export async function claudeTurn(message, state, history) {
  const messages = [...cleanHistory(history), { role: "user", content: String(message).slice(0, 1000) }];
  let search = null;
  let current = state;

  for (let i = 0; i < 4; i++) {
    const response = await client.beta.messages.create({
      model: config.anthropic.model,
      max_tokens: 16000,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(current),
      tools,
      messages,
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined this request");

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !toolUses.length) {
      const reply = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return {
        reply: reply || (search ? summarize(search, current) : "What do you need help with, and in which city or ZIP?"),
        state: current,
        search,
        suggestions: search ? suggestionsFor(search, current) : [],
      };
    }

    messages.push({ role: "assistant", content: response.content });
    const results = [];
    for (const t of toolUses) {
      const out = await runTool(t.input, current);
      if (out.search) {
        search = out.search;
        current = out.next;
      }
      results.push({
        type: "tool_result",
        tool_use_id: t.id,
        content: JSON.stringify(out.brief ?? { error: out.error }),
        ...(out.error ? { is_error: true } : {}),
      });
    }
    messages.push({ role: "user", content: results });
  }

  // Ran out of rounds: answer from what we have.
  return {
    reply: search ? summarize(search, current) : "Sorry, I didn't catch that. What do you need, and where?",
    state: current,
    search,
    suggestions: search ? suggestionsFor(search, current) : [],
  };
}
