import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && value !== undefined && value !== "" ? n : fallback;
}

export const config = {
  port: num(process.env.PORT, 3000),
  publicUrl: process.env.PUBLIC_URL || "",

  // Optional shared secret for the MCP endpoint. Send it as
  // "Authorization: Bearer <key>" or as ?key=<key> on the MCP URL.
  mcpApiKey: process.env.MCP_API_KEY || "",

  // How the caller reaches the partner agent after a handoff:
  //  "website"  - the page swaps to the partner's voice widget automatically (works today)
  //  "transfer" - GHL Agent Transfer moves the live call (use if it works in the web widget)
  switchMode: process.env.SWITCH_MODE === "transfer" ? "transfer" : "website",
  // Seconds the page waits after a handoff so the Consumer KAI can finish speaking.
  switchDelaySeconds: num(process.env.SWITCH_DELAY_SECONDS, 12),

  google: {
    apiKey: process.env.GOOGLE_PLACES_API_KEY || "",
    // Hard stop so the demo can never run up a bill. Google's own quota cap
    // in the Cloud console should be set too.
    // Counts every billable call (search, details, photo).
    // Defaults keep a month near Google's free monthly calls (about $10 at most).
    dailyLimit: num(process.env.PLACES_DAILY_LIMIT, 150),
    monthlyLimit: num(process.env.PLACES_MONTHLY_LIMIT, 1500),
    cacheMinutes: num(process.env.PLACES_CACHE_MINUTES, 60),
    // Live search covers the whole country. The built-in demo listings (no
    // key set) only cover Central Indiana.
    coverageName: process.env.COVERAGE_NAME || "the United States",
    demoAreaName: "Central Indiana",
    // Used only by the voice agents when a caller gives no location.
    defaultCity: process.env.AREA_DEFAULT_CITY || "",
  },

  // Gemini powers Consumer KAI (Ask KAI) and the Business KAI chat when a key
  // is set. Flash-Lite with low thinking answers fast enough for chat (Google
  // no longer offers gemini-2.5-flash to new API keys).
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || "",
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    fallbackModel: process.env.GEMINI_FALLBACK_MODEL || "gemini-flash-lite-latest",
  },

  // Optional: Claude powers the KAI chat when a key is set. Without it the
  // chat uses the built-in rule-based engine.
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY || "",
    model: process.env.KAI_MODEL || "claude-opus-5-5",
  },

  // GHL sub-accounts are read in ghl.js (main CRM GHL_*, business BUSINESS_GHL_*).
  ghl: {
    baseUrl: "https://services.leadconnectorhq.com",
    version: "2021-07-28",
  },

  widgets: {
    consumer: process.env.WIDGET_ID_CONSUMER || "",
    plumber: process.env.WIDGET_ID_PLUMBER || "",
    roofing: process.env.WIDGET_ID_ROOFING || "",
    loaderUrl:
      process.env.WIDGET_LOADER_URL || "https://widgets.leadconnectorhq.com/loader.js",
    resourcesUrl:
      process.env.WIDGET_RESOURCES_URL ||
      "https://widgets.leadconnectorhq.com/chat-widget/loader.js",
  },
};

/**
 * GHL widgets for a KAI Pulse member's profile page.
 * key = producer.ghl_key || producer.widget (e.g. "plumber").
 *  voice: Voice AI widget, WIDGET_ID_<KEY>
 *  chat:  Conversation AI chat widget, CHAT_WIDGET_ID_<KEY>, else the
 *         sub-account wide CHAT_WIDGET_ID
 */
export function ghlWidgetsFor(producer) {
  const key = String(producer?.ghl_key || producer?.widget || "").toUpperCase().replace(/[^A-Z0-9]/g, "_");
  const env = (name) => (process.env[name] || "").trim();
  return {
    voice: key ? env(`WIDGET_ID_${key}`) : "",
    chat: (key && env(`CHAT_WIDGET_ID_${key}`)) || env("CHAT_WIDGET_ID"),
  };
}

// JSON imports (not fs reads) so serverless bundlers include the data.
import producersData from "../data/producers.json" with { type: "json" };
export const producers = producersData;

export const paths = {
  root,
  public: path.join(root, "public"),
};
