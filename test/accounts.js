// Two GHL sub-accounts (KAI Pulse main CRM + business) and the Redis store,
// with GHL and Upstash mocked.
import assert from "node:assert/strict";

process.env.PORT = "3995";
process.env.GHL_PRIVATE_TOKEN = "tok-main";
process.env.GHL_LOCATION_ID = "loc_main";
process.env.BUSINESS_GHL_PRIVATE_TOKEN = "tok-biz";
process.env.BUSINESS_GHL_LOCATION_ID = "loc_biz";
process.env.UPSTASH_REDIS_REST_URL = "https://redis.test";
process.env.UPSTASH_REDIS_REST_TOKEN = "redis-token";
delete process.env.GOOGLE_PLACES_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const ghlCalls = [];
const redisData = new Map();
let n = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u === "https://redis.test") {
    assert.equal(init.headers.Authorization, "Bearer redis-token");
    const [cmd, key, val, ...opts] = JSON.parse(init.body);
    if (cmd === "GET") return Response.json({ result: redisData.get(key) ?? null });
    if (cmd === "SET") {
      if (opts.includes("NX") && redisData.has(key)) return Response.json({ result: null });
      redisData.set(key, val);
      return Response.json({ result: "OK" });
    }
    if (cmd === "INCR") {
      const v = Number(redisData.get(key) || 0) + 1;
      redisData.set(key, String(v));
      return Response.json({ result: v });
    }
    if (cmd === "EXPIRE") return Response.json({ result: 1 });
    return Response.json({ error: `unknown ${cmd}` }, { status: 400 });
  }
  if (u.startsWith("https://services.leadconnectorhq.com")) {
    const path = u.replace("https://services.leadconnectorhq.com", "");
    const body = init.body ? JSON.parse(init.body) : null;
    const token = init.headers.Authorization.replace("Bearer ", "");
    ghlCalls.push({ method: init.method, path, body, token });
    if (path === "/contacts/upsert") return Response.json({ new: true, contact: { id: `c_${token}` } });
    if (path.startsWith("/opportunities/pipelines")) {
      const loc = token === "tok-main" ? "main" : "biz";
      return Response.json({
        pipelines: [{ id: "other", name: "Sales", stages: [{ id: "x", name: "New" }] }, {
          id: `pipe_${loc}`,
          name: loc === "main" ? "KAI Pulse Leads" : "A - KAI Pulse Inquiries",
          stages: loc === "main"
            ? [{ id: "m_new", name: "New Lead" }, { id: "m_routed", name: "Routed to Business" }]
            : [{ id: "b_new", name: "New Inquiry" }, { id: "b_quote", name: "Quote Requested" }, { id: "b_appt", name: "Appointment Requested" }],
        }],
      });
    }
    if (path.startsWith("/opportunities/search")) return Response.json({ opportunities: [] });
    if (path === "/opportunities/") return Response.json({ opportunity: { id: `o_${++n}` } });
    return Response.json({ ok: true });
  }
  return realFetch(url, init);
};

const { submitBusinessRequest } = await import("../src/leads.js");
const { handoffToBusiness, getHandoffContext, submitConsumerRequest } = await import("../src/tools.js");
const { kvBackend } = await import("../src/kv.js");
assert.equal(kvBackend, "redis");

// Quote request: lead in the business sub-account, consumer copy in the main CRM
let out = await submitBusinessRequest({
  business_id: "kai-demo-plumbing", type: "quote", name: "Sam Lee", phone: "3175550123", details: "Water heater", consent: true,
});
assert.equal(out.ok, true);
const opps = ghlCalls.filter((c) => c.path === "/opportunities/");
assert.deepEqual(opps.map((c) => [c.body.locationId, c.body.pipelineId, c.body.pipelineStageId]).sort(), [["loc_biz", "pipe_biz", "b_quote"], ["loc_main", "pipe_main", "m_routed"]]);
const tagCalls = ghlCalls.filter((c) => /\/tags$/.test(c.path));
assert.ok(tagCalls.find((c) => c.token === "tok-biz").body.tags.includes("kai-quote-request"));
assert.ok(tagCalls.find((c) => c.token === "tok-main").body.tags.includes("routed:kai-demo-plumbing"));
console.log("✓ request: business sub-account gets the lead, main CRM gets the consumer");

// Website form: main CRM only
ghlCalls.length = 0;
await submitConsumerRequest({ name: "Ann", phone: "3175550124", service: "plumber", location: "Carmel" });
assert.ok(ghlCalls.length > 0 && ghlCalls.every((c) => c.token === "tok-main"));
console.log("✓ consumer form goes to the main CRM only");

// Voice handoff stored in Redis, picked up by the partner agent once
out = await handoffToBusiness({ producer_id: "kai-demo-roofing", consent: true, name: "Bo", phone: "3175550125", need: "Hail damage" });
assert.equal(out.ok, true);
assert.ok(redisData.has(`kaipulse:inq:${out.inquiry_id}`), "handoff saved in Redis");
let ctx = await getHandoffContext({ producer_id: "kai-demo-roofing" });
assert.equal(ctx.found, true);
assert.equal(ctx.context.inquiry_id, out.inquiry_id);
ctx = await getHandoffContext({ producer_id: "kai-demo-roofing" });
assert.equal(ctx.found, false, "claimed once");
const dup = await handoffToBusiness({ producer_id: "kai-demo-roofing", consent: true, name: "Bo", phone: "3175550125" });
assert.equal(dup.duplicate, true);
console.log("✓ handoffs, claims and duplicates live in Redis");

// Usage caps and /health
const { default: app } = await import("../src/server.js");
assert.equal(typeof app, "function", "server exports the Express app for Vercel");
await new Promise((r) => setTimeout(r, 300));
const health = await (await realFetch(`http://localhost:${process.env.PORT}/health`)).json();
assert.equal(health.shared_store, "redis");
assert.equal(health.ghl_accounts.main_crm.location_id, "loc_main");
assert.equal(health.ghl_accounts.business.location_id, "loc_biz");
assert.ok(!JSON.stringify(health).includes("tok-"), "no tokens in /health");
console.log("✓ /health shows both accounts and the Redis store, no secrets");

console.log("Account and store tests passed");
process.exit(0);
