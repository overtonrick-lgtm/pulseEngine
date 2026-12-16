// Business KAI: the chat on a KAI Pulse business's profile page. It answers
// from the business's own profile (services, hours, area, published price
// ranges, FAQs) and steers to the three actions: Request a Quote, Schedule an
// Appointment, Call Business. With GEMINI_API_KEY (or ANTHROPIC_API_KEY) set,
// the AI writes the answer from the same profile; otherwise built-in rules do.
import { config } from "./config.js";

const QUICK = ["What services do you offer?", "What are your hours?", "How much does it cost?", "Do you serve my area?"];

function list(items) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Which button the message is asking for, if any. */
export function intentAction(text) {
  const t = text.toLowerCase();
  if (/\b(appointment|book|booking|schedule|visit|come out|available|availability|when can)\b/.test(t)) return "appointment";
  if (/\b(quote|estimate|bid)\b/.test(t)) return "quote";
  if (/\b(call|phone|number|talk to (a|someone|somebody)|person|human)\b/.test(t)) return "call";
  return null;
}

function faqMatch(b, t) {
  const words = (s) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) || []);
  const asked = words(t);
  let best = null;
  let bestScore = 0;
  for (const f of b.faqs || []) {
    const score = [...words(f.q)].filter((w) => asked.has(w)).length;
    if (score > bestScore) { best = f; bestScore = score; }
  }
  return bestScore >= 2 ? best : null;
}

function rulesAnswer(b, message) {
  const t = message.toLowerCase();
  const action = intentAction(message);
  const faq = faqMatch(b, t);
  if (faq) return { reply: faq.a, action };
  if (/\b(what happens next|next step|what now|how long until|when will (they|you) (call|contact))\b/.test(t)) {
    return {
      reply: `The ${b.name} team gets your request with this chat and contacts you by phone or email, usually within one business day. Nothing is booked until they confirm with you.`,
      action: null,
    };
  }

  if (action === "appointment") {
    return {
      reply: `I can send ${b.name} an appointment request with your preferred day and time. I can't confirm a time myself; the team will contact you to confirm. Tap "Schedule an Appointment" to start.`,
      action,
    };
  }
  if (action === "quote") {
    return {
      reply: `Happy to help with a quote. Tap "Request a Quote", tell us what you need, and ${b.name} will get back to you with a price.`,
      action,
    };
  }
  if (action === "call") {
    return { reply: b.phone ? `You can call ${b.name} at ${b.phone}. ${b.hours ? `Hours: ${b.hours}.` : ""}`.trim() : "Phone details aren't listed yet.", action };
  }
  if (/\b(price|prices|cost|costs|how much|charge|fee|fees|rate|rates|expensive|cheap)\b/.test(t)) {
    if (b.prices?.length) {
      // Only the items the person asked about, when the question names one.
      const asked = new Set(t.match(/[a-z]{4,}/g) || []);
      const named = b.prices.filter((p) => (p.item.toLowerCase().match(/[a-z]{4,}/g) || []).some((w) => asked.has(w)));
      const lines = (named.length ? named : b.prices).map((p) => `${p.item}: typically ${p.range}`);
      return { reply: `${lines.join(". ")}. Final price after an inspection or a quote.`, action: "quote" };
    }
    return { reply: "Prices depend on the job. Request a quote and the team will send you one.", action: "quote" };
  }
  if (/\b(hours?|open|close|closed|weekend|saturday|sunday|today|tonight)\b/.test(t)) {
    return { reply: b.hours ? `Hours: ${b.hours}.${b.emergency ? " Emergency service is available 24/7." : ""}` : "Hours aren't listed yet.", action: null };
  }
  if (/\b(emergency|urgent|flood|flooding|burst|gas)\b/.test(t)) {
    return {
      reply: `${b.emergency ? `${b.name} offers 24/7 emergency service.` : `${b.name} doesn't list 24/7 emergency service.`} If water is flooding, shut off the main water valve. If you smell gas, leave the house and call 911 or the gas company first.`,
      action: "call",
    };
  }
  if (/\b(area|serve|service area|cities|city|come to|located|location|where|near|zip)\b/.test(t)) {
    return { reply: b.service_area?.length ? `${b.name} serves ${list(b.service_area)}.` : `${b.name} is based in ${b.city}.`, action: null };
  }
  if (/\b(service|services|offer|do you|can you|fix|repair|install|help with)\b/.test(t)) {
    return {
      reply: b.services?.length ? `${b.name} offers ${list(b.services.map((s) => s.toLowerCase()))}.` : b.about,
      action: null,
    };
  }
  if (/\b(licensed|insured|insurance|warranty|guarantee)\b/.test(t)) {
    return { reply: "Good question for the team. Request a quote or call, and they'll confirm their licensing, insurance and warranty.", action: null };
  }
  if (/^\s*(hi|hello|hey)\b/.test(t)) {
    return { reply: `Hi! I'm the KAI for ${b.name}. What can I help you with?`, action: null };
  }
  return {
    reply: `I can answer questions about ${b.name}'s services, hours, prices and service area, or help you request a quote or an appointment.`,
    action: null,
  };
}

function businessSystem(b) {
  const profile = {
    name: b.name, category: b.category, about: b.about, services: b.services, hours: b.hours,
    emergency_24_7: b.emergency, service_area: b.service_area, phone: b.phone,
    published_price_ranges: b.prices, faqs: b.faqs, years_in_business: b.years_in_business,
  };
  const system = `You are the KAI assistant for ${b.name}, a business on KAI Pulse by Kennect.AI. You chat with people on the business's profile page.

Answer only from this profile. If something isn't in it, say the team can answer and suggest a quote request or a call.
${JSON.stringify(profile)}

The page shows three buttons under the chat: "Request a Quote", "Schedule an Appointment" and "Call Business". Point people to the right one when they want a price, a visit or a person.
Rules
- Share price ranges only as listed, always as "typically", with the final price after an inspection or quote. Never invent prices.
- You cannot book or confirm appointments. Requests go to the team, who confirm directly.
- For active flooding say to shut off the main water valve; for a gas smell, leave the house and call 911 or the gas company.
- Reply in one to three short sentences.`;
  return system;
}

function textHistory(history, message) {
  const msgs = [];
  for (const h of (Array.isArray(history) ? history : []).slice(-10)) {
    const role = h?.role === "assistant" ? "assistant" : "user";
    const text = String(h?.text || "").slice(0, 1000).trim();
    if (!text || (!msgs.length && role === "assistant")) continue;
    if (msgs.length && msgs.at(-1).role === role) msgs.at(-1).content += `\n${text}`;
    else msgs.push({ role, content: text });
  }
  if (msgs.length && msgs.at(-1).role === "user") msgs.pop();
  msgs.push({ role: "user", content: String(message).slice(0, 1000) });
  return msgs;
}

async function geminiAnswer(b, message, history) {
  const { generate } = await import("./gemini.js");
  const contents = textHistory(history, message).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  const out = await generate({ system: businessSystem(b), contents, temperature: 0.3, maxTokens: 1024 });
  if (!out.text) throw new Error(`Empty reply (${out.finish})`);
  return { reply: out.text, action: intentAction(message) };
}

async function claudeAnswer(b, message, history) {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: config.anthropic.apiKey, timeout: 30_000, maxRetries: 1 });
  const system = businessSystem(b);
  const msgs = textHistory(history, message);

  const response = await client.beta.messages.create({
    model: config.anthropic.model,
    max_tokens: 16000,
    output_config: { effort: "low" },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    messages: msgs,
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined this request");
  const reply = response.content.filter((x) => x.type === "text").map((x) => x.text).join("\n").trim();
  if (!reply) throw new Error("Empty reply");
  return { reply, action: intentAction(message) };
}

export async function businessChat(b, { message, history }) {
  if (config.gemini.apiKey) {
    try {
      return { ...(await geminiAnswer(b, message, history)), quick_replies: QUICK, engine: "gemini" };
    } catch (err) {
      console.error("[business-kai] Gemini unavailable, falling back:", err.message);
    }
  }
  if (config.anthropic.apiKey) {
    try {
      return { ...(await claudeAnswer(b, message, history)), quick_replies: QUICK, engine: "claude" };
    } catch (err) {
      console.error("[business-kai] Claude unavailable, using rules:", err.message);
    }
  }
  return { ...rulesAnswer(b, message), quick_replies: QUICK, engine: "rules" };
}

export function greeting(b) {
  return {
    reply: `Hi! I'm the KAI for ${b.name}. Ask me about services, hours, prices or the area we serve, or request a quote or an appointment.`,
    quick_replies: QUICK,
  };
}
