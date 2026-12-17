import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config, producers, paths } from "./config.js";
import { handleMcpRequest } from "./mcp.js";
import { placesUsage, photoUri } from "./places.js";
import { ghlConfigured, ghlSummary } from "./ghl.js";
import { kvBackend } from "./kv.js";
import { searchBusinesses, submitConsumerRequest, submitBusinessListing, usingDemoData, coverageName } from "./tools.js";
import { demoServices } from "./demo-places.js";
import { startSession, poll as pollSession } from "./switch.js";
import { kaiChat, kaiEngineName } from "./kai-engine.js";
import { getBusiness } from "./kai-search.js";
import { businessChat, greeting } from "./business-kai.js";
import { submitBusinessRequest } from "./leads.js";
import path from "node:path";

const app = express();
app.set("trust proxy", 1); // Render sits behind a proxy
app.use(express.json({ limit: "100kb" }));

// ---------- health ----------
app.get("/health", async (_req, res) => {
  res.json({
    ok: true,
    google_key: Boolean(config.google.apiKey),
    search_source: usingDemoData() ? "demo" : "google",
    kai_engine: kaiEngineName(),
    coverage: coverageName(),
    ghl: ghlConfigured(),
    ghl_accounts: ghlSummary(),
    shared_store: kvBackend,
    host: process.env.VERCEL ? "vercel" : "server",
    mcp_tools: ["search_businesses", "handoff_to_business", "get_handoff_context", "get_business_profile", "submit_business_request", "request_human_followup"],
    places_usage: await placesUsage(),
    producers: producers.map((p) => p.id),
  });
});

// AI check: one tiny Gemini call per model, with timing (no secrets returned).
const diagLimiter = rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false });
app.get("/api/diag/ai", diagLimiter, async (_req, res) => {
  if (!config.gemini.apiKey) return res.json({ gemini: "no key" });
  const { probe } = await import("./gemini.js");
  const out = [];
  for (const model of [...new Set([config.gemini.model, config.gemini.fallbackModel, ...String(_req.query.models || "").split(",").filter(Boolean).slice(0, 3)])]) {
    out.push(await probe(model));
  }
  res.json({ gemini: out });
});

// ---------- MCP endpoint for GHL Voice AI ----------
function mcpAuth(req, res, next) {
  if (!config.mcpApiKey) return next();
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : req.query.key;
  if (token === config.mcpApiKey) return next();
  res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
}

app.post("/mcp", mcpAuth, async (req, res) => {
  try {
    await handleMcpRequest(req, res);
  } catch (err) {
    console.error("[mcp]", err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  }
});
app.all("/mcp", (_req, res) => {
  res.status(405).set("Allow", "POST").json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST (stateless Streamable HTTP)." },
    id: null,
  });
});

// ---------- website API ----------
const apiLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });

app.get("/api/search", apiLimiter, async (req, res) => {
  const q = z
    .object({
      service: z.string().min(2).max(60),
      location: z.string().max(80).optional(),
      need: z.string().max(200).optional(),
    })
    .safeParse(req.query);
  if (!q.success) return res.status(400).json({ error: "Enter a service and a city or ZIP." });
  try {
    res.json(await searchBusinesses({ ...q.data, limit: 10 }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const contactFields = {
  phone: z.string().max(30).optional().or(z.literal("")),
  email: z.string().email().max(120).optional().or(z.literal("")),
  website_hp: z.string().max(0).optional().or(z.literal("")), // honeypot, must stay empty
};
const hasContact = (d) => Boolean(d.phone || d.email);

const consumerSchema = z
  .object({
    name: z.string().min(1).max(80),
    service: z.string().min(2).max(60),
    location: z.string().min(2).max(80),
    details: z.string().max(1000).optional(),
    timing: z.string().max(80).optional(),
    ...contactFields,
  })
  .refine(hasContact, { message: "Add a phone number or email." });

const businessSchema = z
  .object({
    kind: z.enum(["list", "claim"]),
    business_name: z.string().min(2).max(120),
    owner_name: z.string().min(1).max(80),
    category: z.string().min(2).max(60),
    city: z.string().min(2).max(80),
    website: z.string().max(200).optional(),
    place_id: z.string().max(200).optional(),
    ...contactFields,
  })
  .refine(hasContact, { message: "Add a phone number or email." });

function formHandler(schema, fn) {
  return async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || "Check the form fields." });
    }
    try {
      res.json(await fn(parsed.data));
    } catch (err) {
      console.error("[form]", err.message);
      res.status(502).json({ error: "We couldn't save that right now. Please try again." });
    }
  };
}

// Automatic agent switch (SWITCH_MODE=website): the page registers when the
// visitor starts talking, then polls for a handoff assigned to it.
const sessionLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const pollLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });
app.post("/api/session", sessionLimiter, async (_req, res) => res.json(await startSession()));
app.get("/api/session/:id", pollLimiter, async (req, res) => {
  const out = await pollSession(req.params.id);
  res.status(out.ok ? 200 : 404).json(out);
});

// ---------- V1: Ask KAI, business profiles, Business KAI ----------
const chatLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });
const historySchema = z
  .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) }))
  .max(30)
  .optional();

app.post("/api/kai/chat", chatLimiter, async (req, res) => {
  const parsed = z
    .object({ message: z.string().trim().min(1).max(500), state: z.record(z.any()).optional(), history: historySchema })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Type what you need help with." });
  try {
    res.json(await kaiChat(parsed.data));
  } catch (err) {
    console.error("[kai]", err);
    res.status(500).json({ error: "KAI couldn't answer just now. Please try again." });
  }
});

const profileLimiter = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: "draft-7", legacyHeaders: false });
app.get("/api/business/:id", profileLimiter, async (req, res) => {
  const b = await getBusiness(String(req.params.id).slice(0, 200));
  if (!b) return res.status(404).json({ error: "We couldn't find that business. Search again from the home page." });
  res.json({ business: b, kai: b.member ? greeting(b) : null });
});

// Google place photos, fetched server side so the API key never reaches the browser.
const photoLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false });
app.get("/api/photo", photoLimiter, async (req, res) => {
  try {
    const uri = await photoUri(String(req.query.ref || ""), Number(req.query.w) || 640);
    if (!uri) return res.status(404).end();
    res.set("Cache-Control", "public, max-age=3600").redirect(302, uri);
  } catch (err) {
    console.error("[photo]", err.message);
    res.status(502).end();
  }
});

app.post("/api/business/:id/chat", chatLimiter, async (req, res) => {
  const b = await getBusiness(req.params.id);
  if (!b?.member) return res.status(404).json({ error: "This business doesn't have a KAI yet." });
  const parsed = z.object({ message: z.string().trim().min(1).max(500), history: historySchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Type a question." });
  try {
    res.json(await businessChat(b, parsed.data));
  } catch (err) {
    console.error("[business-kai]", err);
    res.status(500).json({ error: "KAI couldn't answer just now. Please try again." });
  }
});

const leadSchema = z
  .object({
    type: z.enum(["quote", "appointment"]),
    name: z.string().trim().min(1).max(80),
    location: z.string().max(80).optional(),
    details: z.string().max(1000).optional(),
    preferred_time: z.string().max(120).optional(),
    consent: z.literal(true, { errorMap: () => ({ message: "Please agree to share your details with the business." }) }),
    transcript: historySchema,
    ...contactFields,
  })
  .refine(hasContact, { message: "Add a phone number or email." })
  .refine((d) => d.type !== "appointment" || d.preferred_time, { message: "Add a preferred day or time." });

app.post("/api/business/:id/request", apiLimiter, async (req, res) => {
  const parsed = leadSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Check the form fields." });
  const out = await submitBusinessRequest({ ...parsed.data, business_id: req.params.id });
  res.status(out.ok ? 200 : out.status || 400).json(out);
});

app.get("/business/:id", (_req, res) => res.sendFile(path.join(paths.public, "business.html")));

app.post("/api/forms/request", apiLimiter, formHandler(consumerSchema, submitConsumerRequest));
app.post("/api/forms/business", apiLimiter, formHandler(businessSchema, submitBusinessListing));

// Public runtime config for the website (widget ids, partner list).
app.get("/config.js", (_req, res) => {
  const cfg = {
    widgets: {
      consumer: config.widgets.consumer,
      plumber: config.widgets.plumber,
      roofing: config.widgets.roofing,
    },
    loaderUrl: config.widgets.loaderUrl,
    resourcesUrl: config.widgets.resourcesUrl,
    areaName: coverageName(),
    switchMode: config.switchMode,
    searchSource: usingDemoData() ? "demo" : "google",
    kaiEngine: kaiEngineName(),
    crm: ghlConfigured() ? "ghl" : "dry-run",
    services: demoServices,
    switchDelaySeconds: config.switchDelaySeconds,
    producers: producers.map((p) => ({
      id: p.id,
      name: p.name,
      service: p.service,
      agent_name: p.agent_name,
      widget: p.widget,
      description: p.description,
      service_area: p.service_area,
    })),
  };
  res.type("application/javascript").set("Cache-Control", "no-store");
  res.send(`window.KAI_CONFIG = ${JSON.stringify(cfg)};`);
});

app.use(express.static(paths.public, { extensions: ["html"] }));

// On Vercel the app runs as a function (default export below) and public/ is
// served by the CDN; locally and on other hosts it listens on PORT.
export default app;

if (!process.env.VERCEL) app.listen(config.port, () => {
  console.log(`KAI Pulse service on :${config.port}`);
  console.log(`  website  /`);
  console.log(`  MCP      POST /mcp${config.mcpApiKey ? " (key required)" : ""}`);
  console.log(`  search   ${config.google.apiKey ? "Google Places" : "built-in demo listings (no GOOGLE_PLACES_API_KEY)"}`);
  const engine = kaiEngineName();
  console.log(`  kai chat ${engine === "gemini" ? `Gemini (${config.gemini.model})` : engine === "claude" ? `Claude (${config.anthropic.model})` : "built-in rules (no GEMINI_API_KEY)"}`);
  console.log(`  coverage ${coverageName()}`);
  console.log(`  ghl      ${ghlConfigured() ? "configured" : "dry run (no GHL_PRIVATE_TOKEN / GHL_LOCATION_ID)"}`);
  console.log(`  store    ${kvBackend}`);
});
