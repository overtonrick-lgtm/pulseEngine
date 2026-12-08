import express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config, producers, paths } from "./config.js";
import { handleMcpRequest } from "./mcp.js";
import { placesUsage } from "./places.js";
import { ghlConfigured } from "./ghl.js";
import { searchBusinesses, submitConsumerRequest, submitBusinessListing, usingDemoData } from "./tools.js";
import { demoServices } from "./demo-places.js";
import { startSession, poll as pollSession } from "./switch.js";

const app = express();
app.set("trust proxy", 1); // Render sits behind a proxy
app.use(express.json({ limit: "100kb" }));

// ---------- health ----------
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    google_key: Boolean(config.google.apiKey),
    search_source: usingDemoData() ? "demo" : "google",
    ghl: ghlConfigured(),
    places_usage: placesUsage(),
    producers: producers.map((p) => p.id),
  });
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
app.post("/api/session", sessionLimiter, (_req, res) => res.json(startSession()));
app.get("/api/session/:id", pollLimiter, (req, res) => {
  const out = pollSession(req.params.id);
  res.status(out.ok ? 200 : 404).json(out);
});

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
    areaName: config.google.areaName,
    switchMode: config.switchMode,
    searchSource: usingDemoData() ? "demo" : "google",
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

app.listen(config.port, () => {
  console.log(`KAI Pulse service on :${config.port}`);
  console.log(`  website  /`);
  console.log(`  MCP      POST /mcp${config.mcpApiKey ? " (key required)" : ""}`);
  console.log(`  search   ${config.google.apiKey ? "Google Places" : "built-in demo listings (no GOOGLE_PLACES_API_KEY)"}`);
  console.log(`  ghl      ${ghlConfigured() ? "configured" : "dry run (no GHL_PRIVATE_TOKEN / GHL_LOCATION_ID)"}`);
});
